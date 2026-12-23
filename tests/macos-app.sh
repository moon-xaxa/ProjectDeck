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

mkdir -p "$data"
echo '0.0.1' > "$data/last-version"
start
ok=
for _ in $(seq 1 40); do
  case "$(front)" in *ProjectDeck*) ok=1; break;; esac
  sleep 0.5
done
[ -n "$ok" ] || { echo "FEHLER  nach dem Update nicht vorne, sondern: $(front)"; exit 1; }
echo 'ok      nach einem Update vorne'
stop

# Gegenprobe: ohne Update bleibt ein Start im Hintergrund auch im Hintergrund
open -a Finder
start
sleep 5
pgrep -f "$app/Contents/MacOS/" >/dev/null || { echo 'FEHLER  Programm läuft nicht'; exit 1; }
case "$(front)" in *ProjectDeck*) echo 'FEHLER  drängelt sich ohne Update vor'; exit 1;; esac
echo 'ok      ohne Update im Hintergrund'
