#!/usr/bin/env bash
# Legt ein selbst erstelltes Zertifikat in einen eigenen Schlüsselbund, damit Tauri das Mac-Programm damit signiert
# (nur für die CI). Bei jeder Version dasselbe Zertifikat: Daran erkennt macOS das Programm nach einem Update wieder.
#
# Tauris eigener Weg (APPLE_CERTIFICATE) geht hier nicht: Er sucht nur nach Namen wie „Developer ID Application:“.
#
# Aufruf: bash .github/scripts/mac-zertifikat.sh
#   MACOS_CERTIFICATE  Zertifikat mit Schlüssel (.p12, Passwort „projectdeck“), als Base64
#   MACOS_CERT_SHA1    erwarteter Fingerabdruck; ein anderes Zertifikat bricht ab
#   RUNNER_TEMP, GITHUB_ENV  setzt GitHub; APPLE_SIGNING_IDENTITY gilt danach für die folgenden Schritte
set -euo pipefail

[ "${CI:-}" = true ] || { echo 'Nur für die CI gedacht.'; exit 1; }
if [ -z "${MACOS_CERTIFICATE:-}" ]; then
  echo '::error::Das Secret MACOS_CERTIFICATE fehlt (siehe docs/ENTWICKLUNG.md, „Mac-Zertifikat“)'
  exit 1
fi

umask 077
p12="$RUNNER_TEMP/mac-zertifikat.p12"
keychain="$RUNNER_TEMP/mac-zertifikat.keychain-db"
password=$(openssl rand -hex 16)
trap 'rm -f "$p12"' EXIT

printf '%s' "$MACOS_CERTIFICATE" | base64 --decode > "$p12"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
# Das Passwort der Datei ist absichtlich bekannt: Geheim ist die Datei selbst, sie liegt nur als Secret bei GitHub.
# -x und -T: Der Schlüssel lässt sich nicht mehr herausholen und nur mit codesign benutzen.
security import "$p12" -k "$keychain" -f pkcs12 -P projectdeck -x -T /usr/bin/codesign > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" > /dev/null

# Ohne -v: Ein selbst erstelltes Zertifikat gilt nicht als vertrauenswürdig, codesign nimmt es trotzdem.
identity=$(security find-identity -p codesigning "$keychain" | awk '/^ *[0-9]+\) [0-9A-F]+ / { print $2 }' | sort -u)
if [ "$identity" != "${MACOS_CERT_SHA1:-}" ]; then
  echo "::error::Falsches Zertifikat: erwartet ${MACOS_CERT_SHA1:-(nichts)}, gefunden ${identity:-(keins)}"
  exit 1
fi

# Tauri ruft codesign ohne Angabe des Schlüsselbunds auf, er muss also in der Suchliste stehen.
others=()
while IFS= read -r line; do
  line=${line#*\"}
  others+=("${line%\"*}")
done < <(security list-keychains -d user)
security list-keychains -d user -s "$keychain" ${others[@]+"${others[@]}"}

echo "APPLE_SIGNING_IDENTITY=$identity" >> "$GITHUB_ENV"
echo "ok      Zertifikat $identity bereit"
