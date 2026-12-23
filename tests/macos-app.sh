#!/usr/bin/env bash
# Prüft das fertige App-Paket unter macOS (nur für die CI: legt eine Datei im Datenordner von ProjectDeck an):
# 1. Das ganze Paket ist signiert. Fehlt das, meldet macOS nach dem Herunterladen „beschädigt“.
# 2. Nach einem Update kommt das Fenster nach vorne, obwohl Tauri im Hintergrund neu startet (`open -g`).
# Aufruf: bash tests/macos-app.sh <Pfad zu ProjectDeck.app>
set -euo pipefail

[ "${CI:-}" = true ] || { echo 'Nur für die CI gedacht.'; exit 1; }
app=$(cd "$1" && pwd)
data="$HOME/Library/Application Support/io.github.moon-xaxa.projectdeck"

codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv "$app" 2>&1 | grep -q '^Signature=adhoc'
echo 'ok      Paket vollständig signiert'

front() { lsappinfo info -only name "$(lsappinfo front)"; }
start() { open -n -g "$app"; }
stop() {
  pkill -f "$app/Contents/MacOS/" || true
  for _ in $(seq 1 20); do pgrep -f "$app/Contents/MacOS/" >/dev/null || return 0; sleep 0.25; done
  echo 'FEHLER  Programm endet nicht'; exit 1
}
trap 'pkill -f "$app/Contents/MacOS/" || true' EXIT

is_front() { case "$(front)" in *ProjectDeck*) return 0;; esac; return 1; }

# Start im Hintergrund, dann sofort den Finder nach vorne: Das Programmgerüst holt sich beim Start selbst einmal nach
# vorne (hier in der CI erlaubt macOS das, sonst nicht immer). Erfolg: ProjectDeck kommt danach von selbst zurück.
comes_back() {
  open -a Finder
  start
  for _ in $(seq 1 200); do is_front && break; sleep 0.05; done
  is_front || { echo 'FEHLER  Programm erscheint nicht'; exit 1; }
  open -a Finder
  for _ in $(seq 1 20); do is_front || break; sleep 0.05; done
  if is_front; then stop; return 2; fi         # Finder kam nicht nach vorne: sagt nichts aus
  for _ in $(seq 1 20); do
    if is_front; then stop; return 0; fi
    sleep 0.25
  done
  stop
  return 1
}

mkdir -p "$data"
ok=
for _ in 1 2 3; do       # kommt der Finder zu spät, zählt der Versuch nicht
  echo '0.0.1' > "$data/last-version"
  if comes_back; then ok=1; break; fi
done
[ -n "$ok" ] || { echo "FEHLER  nach einem Update nicht vorne, sondern: $(front)"; exit 1; }
[ "$(cat "$data/last-version")" != '0.0.1' ] || { echo 'FEHLER  Version nicht gemerkt'; exit 1; }
echo 'ok      nach einem Update vorne'

# Gegenprobe: ohne Update drängelt sich das Programm nicht vor
code=0
comes_back || code=$?
[ "$code" = 1 ] || { echo "FEHLER  Gegenprobe ohne Update (Ergebnis $code)"; exit 1; }
echo 'ok      ohne Update bleibt der Finder vorne'
