#!/usr/bin/env bash
# Prüft die Signatur des fertigen App-Pakets unter macOS (nur für die CI):
# 1. Das ganze Paket ist signiert. Fehlt das, meldet macOS nach dem Herunterladen „beschädigt“.
# 2. Signiert ist es mit dem erwarteten Zertifikat, und eine spätere Version damit gilt für macOS als dasselbe Programm.
#    Diese Bedingung („designated requirement“) merkt sich macOS zusammen mit der Erlaubnis für die Ordner.
# Aufruf: bash tests/macos-signatur.sh <Pfad zu ProjectDeck.app> <Fingerabdruck des Zertifikats>
set -euo pipefail

[ "${CI:-}" = true ] || { echo 'Nur für die CI gedacht.'; exit 1; }
app=$1
identity=$2
[ -n "$identity" ] || { echo 'FEHLER  kein Fingerabdruck angegeben'; exit 1; }

codesign --verify --deep --strict --verbose=2 "$app"
echo 'ok      Paket vollständig signiert'

requirement=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^.*designated => //p')
echo "        $requirement"
printf '%s' "$requirement" | grep -qi "H\"$identity\"" || { echo 'FEHLER  nicht mit dem erwarteten Zertifikat signiert'; exit 1; }
echo 'ok      mit dem erwarteten Zertifikat signiert'

# „Update“: Kopie mit anderer Version, neu signiert
copy=$(mktemp -d)
trap 'rm -rf "$copy"' EXIT
cp -R "$app" "$copy/"
next="$copy/$(basename "$app")"
/usr/libexec/PlistBuddy -c 'Set :CFBundleShortVersionString 999.0.0' "$next/Contents/Info.plist"
codesign --force --options runtime -s "$identity" "$next"
codesign --verify --strict -R "=$requirement" "$next" || { echo 'FEHLER  neue Version gilt als anderes Programm'; exit 1; }
echo 'ok      neue Version gilt als dasselbe Programm'

# Gegenprobe: wie bisher ohne Zertifikat signiert
codesign --force --options runtime -s - "$next"
if codesign --verify --strict -R "=$requirement" "$next" 2>/dev/null; then
  echo 'FEHLER  Gegenprobe: ohne Zertifikat gilt es auch als dasselbe Programm'; exit 1
fi
echo 'ok      ohne Zertifikat gilt es als anderes Programm'
