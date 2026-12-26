#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
base="${VERIFY_BASE_URL:-http://127.0.0.1:8080}"
node --input-type=module - "$base" "${1:-}" <<'NODE'
import assert from 'node:assert/strict';
const base = process.argv[2];
const large = process.argv[3] === '--large';
assert.ok(!process.argv[3] || large, 'Usage: ./scripts/smoke-test.sh [--large]');
function verify(body) {
  return fetch(base + '/api/verify', {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify(body), signal:AbortSignal.timeout(175000),
  });
}
const health = await fetch(base + '/healthz', {signal: AbortSignal.timeout(5000)});
assert.equal(health.status, 200);
assert.equal((await health.json()).paymentMode, 'local', 'Smoke test uses local mode');
const invalid = await verify({});
assert.equal(invalid.status,400);
const missing = await verify({downloadUrl:'https://www.python.org/ftp/python/3.13.1/downloadtrust-missing-installer.exe'});
assert.equal(missing.status,422);
const {error} = await missing.json();
assert.equal(error.reason,'DOWNLOAD_HTTP_STATUS');
assert.equal(error.upstreamStatus,404);

const fixtures = [
  {format:'exe', fullyVerified:true, input:{softwareName:'Notepad++', platform:'windows', version:'8.9.9.1', architecture:'x64', downloadUrl:'https://github.com/notepad-plus-plus/notepad-plus-plus/releases/download/v8.9.9.1/npp.8.9.9.1.Installer.x64.exe'}},
  {format:'msi', input:{softwareName:'Node.js', platform:'windows', version:'22.17.0', downloadUrl:'https://nodejs.org/dist/v22.17.0/node-v22.17.0-x64.msi'}},
  {format:'apk', fullyVerified:true, input:{softwareName:'F-Droid', platform:'android', downloadUrl:'https://f-droid.org/F-Droid.apk'}},
  {format:'dmg', input:{softwareName:'VLC', platform:'macos', version:'3.0.24', architecture:'arm64', downloadUrl:'https://download.videolan.org/vlc/3.0.24/macosx/vlc-3.0.24-arm64.dmg'}},
  {format:'pkg', input:{softwareName:'Python', platform:'macos', version:'3.13.1', downloadUrl:'https://www.python.org/ftp/python/3.13.1/python-3.13.1-macos11.pkg'}},
];
if (large) {
  fixtures.push({format:'apk', largeApk:true, input:{softwareName:'OKX', platform:'android', downloadUrl:'https://static.okx.com/upgradeapp/godownload.apk'}});
}
for (const {format, input, fullyVerified, largeApk} of fixtures) {
  const response = await verify(input);
  const report = await response.json();
  assert.equal(response.status,200,input.softwareName + ' ' + JSON.stringify(report.error));
  assert.equal(report.artifact.format,format);
  assert.equal(report.artifact.platform,input.platform);
  assert.match(report.artifact.sha256,/^[0-9a-f]{64}$/);
  assert.ok(report.durationMs < 180000);
  if (fullyVerified) {
    assert.equal(report.checks.signature.status,'valid');
    assert.equal(report.overall,'verified');
  }
  if (largeApk) {
    assert.ok(report.artifact.sizeBytes > 500 * 1024 * 1024, 'OKX fixture must exceed the previous download cap');
    assert.equal(report.artifact.packageName,'com.okinc.okex.gp');
    assert.equal(report.checks.signature.status,'valid');
    assert.equal(report.checks.officialPublisher.status,'verified');
  }
  console.log(input.softwareName, format, report.overall, report.durationMs + 'ms');
}
NODE
