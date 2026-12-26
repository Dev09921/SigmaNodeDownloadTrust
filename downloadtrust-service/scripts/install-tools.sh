#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
sudo apt-get update
sudo apt-get install -y --no-install-recommends osslsigncode apksigner aapt default-jre-headless libimage-exiftool-perl msitools curl ca-certificates python3 openssl
version=0.29.0
case "$(uname -m)" in
  aarch64|arm64) arch=aarch64 ;;
  x86_64) arch=x86_64 ;;
  *) echo "No prebuilt rcodesign package is available for this architecture." >&2; exit 1 ;;
esac
name="apple-codesign-$version-$arch-unknown-linux-musl"
base="https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/$version"
mkdir -p tools
cd tools
curl --fail --location --retry 2 --max-time 120 "$base/$name.tar.gz" -o "$name.tar.gz"
curl --fail --location --retry 2 --max-time 30 "$base/$name.tar.gz.sha256" -o "$name.tar.gz.sha256"
expected=$(tr -d '[:space:]' < "$name.tar.gz.sha256")
actual=$(sha256sum "$name.tar.gz" | cut -d ' ' -f1)
[[ "$expected" =~ ^[a-fA-F0-9]{64}$ && "$expected" == "$actual" ]]
tar -xzf "$name.tar.gz"
ln -sfn "$name/rcodesign" rcodesign
./rcodesign --version

mkdir -p certificates
curl --fail --location --max-time 30 https://secure.globalsign.com/cacert/codesigningrootr45.crt -o certificates/globalsign-code-signing-r45.der
fingerprint=$(openssl x509 -inform DER -in certificates/globalsign-code-signing-r45.der -noout -fingerprint -sha256 | cut -d= -f2 | tr '[:upper:]' '[:lower:]')
[[ "$fingerprint" == "7b:9d:55:3e:1c:92:cb:6e:88:03:e1:37:f4:f2:87:d4:36:37:57:f5:d4:4b:37:d5:2f:9f:ca:22:fb:97:df:86" ]]
openssl x509 -inform DER -in certificates/globalsign-code-signing-r45.der -out certificates/globalsign-code-signing-r45.pem
cat /etc/ssl/certs/ca-certificates.crt certificates/globalsign-code-signing-r45.pem > ca-bundle.pem
