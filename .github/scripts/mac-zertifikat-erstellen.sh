#!/usr/bin/env bash
# Erstellt ein selbst signiertes Zertifikat zum Signieren des Mac-Programms und gibt seinen Fingerabdruck aus.
# Die CI macht das bei jedem Lauf neu (nur zum Testen). Für Releases gibt es genau eines, das nie ersetzt wird:
# Mit einem neuen fragt macOS alle Nutzer wieder nach dem Ordnerzugriff.
# Aufruf: bash .github/scripts/mac-zertifikat-erstellen.sh <Ziel.p12>
set -euo pipefail

target=$1
[ ! -e "$target" ] || { echo "Gibt es schon: $target" >&2; exit 1; }
umask 077
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

cat > "$dir/cert.cnf" <<'EOF'
[req]
distinguished_name = name
x509_extensions = extensions
prompt = no
[name]
CN = ProjectDeck
[extensions]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
EOF

openssl req -x509 -newkey rsa:3072 -nodes -sha256 -days 7300 -config "$dir/cert.cnf" \
  -keyout "$dir/key.pem" -out "$dir/cert.pem" 2> "$dir/log" || { cat "$dir/log" >&2; exit 1; }
# Ältere Verschlüsselung, weil macOS die neue von OpenSSL nicht überall lesen kann. Zum Passwort: mac-zertifikat.sh
openssl pkcs12 -export -inkey "$dir/key.pem" -in "$dir/cert.pem" -name ProjectDeck -out "$dir/cert.p12" \
  -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 -passout pass:projectdeck
cp "$dir/cert.p12" "$target"

openssl x509 -in "$dir/cert.pem" -noout -fingerprint -sha1 | sed 's/.*=//' | tr -d ':'
