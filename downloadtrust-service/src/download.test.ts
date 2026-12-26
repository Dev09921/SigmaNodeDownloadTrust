import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { DownloadError, downloadFile } from './download.js';

const limit = 8;
// HTTPS is mocked below. An IP literal prevents even a DNS lookup.
const testUrl = 'https://1.1.1.1/installer';

function mockUpstream(t: TestContext, statusCode: number, headers: Record<string, string>, chunks: string[]) {
  const request = t.mock.method(https, 'request', (_url: URL, _options: https.RequestOptions, callback: (response: Readable) => void) => {
    const response = Object.assign(Readable.from(chunks.map(chunk => Buffer.from(chunk))), { statusCode, headers });
    return Object.assign(new EventEmitter(), { end: () => callback(response) });
  });
  syncBuiltinESMExports();
  t.after(() => {
    request.mock.restore();
    syncBuiltinESMExports();
  });
}

async function temporaryFile(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'downloadtrust-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, file: join(directory, 'artifact') };
}

function download(file: string) {
  return downloadFile(testUrl, file, { maxBytes: limit, timeoutMs: 1000, signal: new AbortController().signal });
}

test('rejects a declared size above the cap with both byte counts before creating a file', async t => {
  mockUpstream(t, 200, { 'content-length': '9' }, []);
  const { directory, file } = await temporaryFile(t);
  await assert.rejects(download(file), error => {
    assert.ok(error instanceof DownloadError);
    assert.equal(error.reason, 'DOWNLOAD_TOO_LARGE');
    assert.deepEqual(error.details, { declaredSizeBytes: 9, maxSizeBytes: limit });
    return true;
  });
  assert.deepEqual(await readdir(directory), []);
});

test('accepts a download exactly at the configured cap', async t => {
  mockUpstream(t, 200, { 'content-length': '8' }, ['1234', '5678']);
  const { file } = await temporaryFile(t);
  const result = await download(file);
  assert.equal(result.sizeBytes, limit);
  assert.equal(result.sha256, createHash('sha256').update('12345678').digest('hex'));
  assert.equal(await readFile(file, 'utf8'), '12345678');
});

test('cleans a partial file when an undeclared response grows past the cap', async t => {
  mockUpstream(t, 200, {}, ['1234', '56789']);
  const { directory, file } = await temporaryFile(t);
  await assert.rejects(download(file), error => {
    assert.ok(error instanceof DownloadError);
    assert.equal(error.reason, 'DOWNLOAD_TOO_LARGE');
    assert.deepEqual(error.details, { maxSizeBytes: limit });
    return true;
  });
  assert.deepEqual(await readdir(directory), []);
});

test('preserves the upstream HTTP status when download is unavailable', async t => {
  mockUpstream(t, 404, {}, []);
  const { directory, file } = await temporaryFile(t);
  await assert.rejects(download(file), error => {
    assert.ok(error instanceof DownloadError);
    assert.equal(error.reason, 'DOWNLOAD_HTTP_STATUS');
    assert.deepEqual(error.details, { upstreamStatus: 404 });
    return true;
  });
  assert.deepEqual(await readdir(directory), []);
});

