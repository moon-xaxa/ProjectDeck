//! Datenmodell: Inhalt von dashboard.json (Einstellungen + Metadaten je Projekt).
//! Die Metadaten bleiben als JSON-Objekte erhalten, wie sie gespeichert wurden; erst beim Lesen
//! (meta.rs) werden ungültige Werte durch Standardwerte ersetzt.

use crate::paths;
use crate::util::{eq_ic, field, has_key, ps_str};
use serde_json::{json, Map, Value};

pub const DATA_VERSION: i64 = 2;
pub const MAX_CATEGORIES: usize = 50;
pub const MAX_SCAN_ROOTS: usize = 30;
pub const MAX_MANUAL_PATHS: usize = 500;

/// Feste Farbpalette für Kategorien
pub const PALETTE: [&str; 8] = ["#e0a84f", "#e07b5a", "#d58aa0", "#b48ec9", "#8fa6c9", "#7fb3a3", "#a8b86a", "#c9a27e"];

#[derive(Clone, Debug)]
pub struct Category {
    pub name: String,
    pub color: String,
}

impl Category {
    pub fn to_json(&self) -> Value {
        json!({ "name": self.name, "color": self.color })
    }
}

#[derive(Clone, Debug, Default)]
pub struct Model {
    pub scan_roots: Vec<String>,
    pub manual_paths: Vec<String>,
    pub hidden_paths: Vec<String>,
    pub categories: Vec<Category>,
    /// Pfad -> gespeicherte Metadaten (JSON-Objekt), in Einfügereihenfolge
    pub projects: Vec<(String, Value)>,
}

/// Position eines Pfads in einer Liste (Groß-/Kleinschreibung je nach System).
pub fn find_in(list: &[String], p: &str) -> Option<usize> {
    list.iter().position(|e| paths::same(e, p))
}

/// Liste von Pfaden aus JSON übernehmen: nur vollständige Pfade, ohne Doppelte.
fn path_list(raw: Option<&Value>, target: &mut Vec<String>) {
    let Some(Value::Array(items)) = raw else { return };
    for p in items {
        let Some(s) = p.as_str() else { continue };
        let Some(n) = paths::norm_or_none(s) else { continue };
        if find_in(target, &n).is_none() {
            target.push(n);
        }
    }
}

impl Model {
    /// Leeres Modell; der Standard-Scan-Ordner ist vorausgewählt (falls es einen gibt).
    pub fn empty(default_root: Option<&str>) -> Model {
        Model { scan_roots: default_root.map(|r| vec![r.to_string()]).unwrap_or_default(), ..Default::default() }
    }

    /// ConvertTo-Model: aus gelesenem JSON (dashboard.json oder Import). Fehler bei falschem Aufbau,
    /// einzelne ungültige Einträge fallen still weg.
    pub fn from_json(obj: &Value, default_root: Option<&str>) -> Result<Model, String> {
        let mut model = Model::empty(default_root);
        if !obj.is_object() {
            return Err("Kein JSON-Objekt".into());
        }
        match field(obj, "projects") {
            None => {}
            Some(Value::Object(p)) => {
                for (k, v) in p {
                    if let (Some(n), true) = (paths::norm_or_none(k), v.is_object()) {
                        model.set_project(&n, v.clone());
                    }
                }
            }
            Some(_) => return Err("Feld \"projects\" ist kein Objekt".into()),
        }
        if let Some(s @ Value::Object(_)) = field(obj, "settings") {
            if has_key(s, "scanRoots") {
                model.scan_roots.clear(); // leere Liste ist erlaubt
                path_list(field(s, "scanRoots"), &mut model.scan_roots);
            }
            path_list(field(s, "manualPaths"), &mut model.manual_paths);
            path_list(field(s, "hiddenPaths"), &mut model.hidden_paths);
            if let Some(Value::Array(cats)) = field(s, "categories") {
                for c in cats {
                    let name = ps_str(field(c, "name")).trim().to_string();
                    let color = ps_str(field(c, "color")).to_lowercase();
                    if name.is_empty() || crate::util::ulen(&name) > 40 {
                        continue;
                    }
                    if model.find_category(&name).is_some() {
                        continue;
                    }
                    let color = if PALETTE.contains(&color.as_str()) { color } else { PALETTE[0].to_string() };
                    model.categories.push(Category { name, color });
                    if model.categories.len() >= MAX_CATEGORIES {
                        break;
                    }
                }
            }
        }
        Ok(model)
    }

    /// Inhalt von dashboard.json (auch für den Export); Projekte nach Pfad sortiert.
    pub fn doc(&self) -> Value {
        let mut sorted: Vec<&(String, Value)> = self.projects.iter().collect();
        sorted.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()).then_with(|| a.0.cmp(&b.0)));
        let mut projects = Map::new();
        for (k, v) in sorted {
            projects.insert(k.clone(), v.clone());
        }
        json!({
            "version": DATA_VERSION,
            "settings": {
                "scanRoots": self.scan_roots,
                "manualPaths": self.manual_paths,
                "hiddenPaths": self.hidden_paths,
                "categories": self.categories.iter().map(Category::to_json).collect::<Vec<_>>(),
            },
            "projects": projects,
        })
    }

    /// Einstellungen für das Fenster
    pub fn settings_view(&self, default_root: Option<&str>) -> Value {
        json!({
            "scanRoots": self.scan_roots,
            "manualPaths": self.manual_paths,
            "hiddenPaths": self.hidden_paths,
            "categories": self.categories.iter().map(Category::to_json).collect::<Vec<_>>(),
            "palette": PALETTE,
            "defaultScanRoot": default_root,
        })
    }

    pub fn find_category(&self, name: &str) -> Option<&Category> {
        let n = name.trim();
        if n.is_empty() {
            return None;
        }
        self.categories.iter().find(|c| eq_ic(&c.name, n))
    }

    fn project_index(&self, id: &str) -> Option<usize> {
        self.projects.iter().position(|(k, _)| paths::same(k, id))
    }

    pub fn project(&self, id: &str) -> Option<&Value> {
        self.project_index(id).map(|i| &self.projects[i].1)
    }

    /// Wert setzen; ein vorhandener Eintrag behält seinen Schlüssel (wie ein Dictionary ohne Groß-/Kleinschreibung).
    pub fn set_project(&mut self, id: &str, v: Value) {
        match self.project_index(id) {
            Some(i) => self.projects[i].1 = v,
            None => self.projects.push((id.to_string(), v)),
        }
    }

    pub fn remove_project(&mut self, id: &str) -> Option<Value> {
        self.project_index(id).map(|i| self.projects.remove(i).1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn broken_input() {
        assert!(Model::from_json(&json!([1, 2]), None).is_err());
        assert!(Model::from_json(&json!({ "projects": [] }), None).is_err());
    }

    #[test]
    fn categories_are_cleaned() {
        let m = Model::from_json(
            &json!({ "settings": { "categories": [
                { "name": "Import", "color": "#7fb3a3" },
                { "name": "import", "color": "#e0a84f" },
                { "name": "Falsche Farbe", "color": "rot" },
                { "name": "  ", "color": "#7fb3a3" },
            ] } }),
            None,
        )
        .unwrap();
        let names: Vec<_> = m.categories.iter().map(|c| (c.name.as_str(), c.color.as_str())).collect();
        assert_eq!(names, vec![("Import", "#7fb3a3"), ("Falsche Farbe", "#e0a84f")]);
    }

    #[test]
    fn default_root_only_without_scan_roots() {
        let m = Model::from_json(&json!({ "settings": {} }), Some("/x")).unwrap();
        assert_eq!(m.scan_roots, vec!["/x".to_string()]);
        let m = Model::from_json(&json!({ "settings": { "scanRoots": [] } }), Some("/x")).unwrap();
        assert!(m.scan_roots.is_empty());
    }
}
