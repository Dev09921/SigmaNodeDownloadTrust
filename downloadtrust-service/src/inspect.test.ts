import { deepEqual, equal, match } from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { ZIP_INSPECT } from './inspect-archive.js';
import type { Inspection } from './inspect.js';

// Model ZIP central directory metadata without creating large archive entries.
const simulatedZip = [
  'import sys, zipfile',
  'from types import SimpleNamespace',
  'manifest = SimpleNamespace(filename="AndroidManifest.xml", file_size=1, is_dir=lambda: False)',
  'payload = SimpleNamespace(filename="assets/data", file_size=int(sys.argv.pop()), is_dir=lambda: False)',
  'class Archive:',
  '    def __init__(self, path): pass',
  '    def __enter__(self): return self',
  '    def __exit__(self, *args): pass',
  '    def infolist(self): return [manifest, payload]',
  'zipfile.ZipFile = Archive',
  ZIP_INSPECT,
].join('\n');

function identifySimulatedApk(expandedBytes: number): unknown {
  const output = execFileSync('python3', [
    '-I', '-c', simulatedZip, 'sample.apk', tmpdir(), String(expandedBytes - 1),
  ], { encoding: 'utf8' });
  return JSON.parse(output);
}

test('identifies an APK whose expanded size exceeds the previous 1 GiB limit', () => {
  deepEqual(identifySimulatedApk(1_352_548_749), { format: 'apk' });
});

test('preserves the APK format when the expanded size exceeds the inspection limit', () => {
  deepEqual(identifySimulatedApk(2 * 1024 ** 3 + 1), {
    format: 'apk',
    inspectionLimit: 'APK expanded size exceeds the inspection limit of 2 GiB',
  });
});

test('retains Android package metadata from aapt output when aapt exits with an error', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'downloadtrust-apk-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'fixture');
  execFileSync('python3', [
    '-I', '-c',
    'import sys, zipfile\nwith zipfile.ZipFile(sys.argv[1], "w") as archive: archive.writestr("AndroidManifest.xml", "<manifest/>")',
    fixture,
  ]);
  await writeFile(join(directory, 'aapt'), [
    '#!/bin/sh',
    'printf "%s\\n" "package: name=\'example.apk\' versionCode=\'42\' versionName=\'1.2.3\'"',
    'printf "%s\\n" "ERROR: resource table could not be read" >&2',
    'exit 1',
    '',
  ].join('\n'), { mode: 0o700 });
  await writeFile(join(directory, 'apksigner'), '#!/bin/sh\nprintf "%s\\n" "Verifies"\n', { mode: 0o700 });

  const runner = [
    'const { inspectFile } = await import(process.argv[1]);',
    'const inspection = await inspectFile(process.argv[2], "https://example.com/fixture.apk", AbortSignal.timeout(10_000));',
    'console.log(JSON.stringify(inspection));',
  ].join('\n');
  const output = execFileSync(process.execPath, [
    '--input-type=module', '-e', runner, new URL('./inspect.js', import.meta.url).href, fixture,
  ], {
    encoding: 'utf8',
    env: { ...process.env, PATH: [directory, process.env.PATH].filter(Boolean).join(delimiter) },
  });
  const inspection: Inspection = JSON.parse(output);
  equal(inspection.platform, 'android');
  equal(inspection.format, 'apk');
  equal(inspection.packageName, 'example.apk');
  equal(inspection.version, '1.2.3');
  equal(inspection.versionCode, '42');
  equal(inspection.signature.status, 'valid');
  match(inspection.details.join('\n'), /APK package metadata: partial/);
});

