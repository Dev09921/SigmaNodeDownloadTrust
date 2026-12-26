import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { open, unlink } from 'node:fs/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

interface DownloadOptions {
  signal: AbortSignal;
  maxBytes: number;
  timeoutMs: number;
}

interface DownloadMetadata {
  finalUrl: string;
  redirects: string[];
  contentType?: string;
}

export interface DownloadErrorDetails {
  upstreamStatus?: number;
  declaredSizeBytes?: number;
  maxSizeBytes?: number;
}

export class DownloadError extends Error {
  constructor(readonly reason: string, message: string, readonly details: DownloadErrorDetails = {}) {
    super(message);
  }
}

const MAX_REDIRECTS = 8;
const MAX_URL_LENGTH = 8192;
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

// Addresses assigned for internal networks or special purposes must never
// become destinations of a request made on behalf of a caller.
const blockedIPv4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedIPv4.addSubnet(address, prefix, 'ipv4');
}

const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');
const blockedIPv6 = new BlockList();
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  blockedIPv6.addSubnet(address, prefix, 'ipv6');
}

function publicAddress(address: string, family: number): boolean {
  if (family === 4 && isIP(address) === 4) {
    return !blockedIPv4.check(address, 'ipv4');
  }
  if (family === 6 && isIP(address) === 6) {
    return globalIPv6.check(address, 'ipv6') && !blockedIPv6.check(address, 'ipv6');
  }
  return false;
}

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '');
}

export function validatePublicUrl(value: string): URL {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH || /[\x00-\x20\x7f]/.test(value)) {
    throw new Error('Invalid download URL');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid download URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Download URL must use HTTP or HTTPS');
  }
  if (url.username || url.password) {
    throw new Error('Download URL must not contain credentials');
  }
  // WHATWG URL normalizes an explicitly specified default port to an empty string.
  if (url.port) {
    throw new Error('Download URL must use the standard HTTP or HTTPS port');
  }

  const hostname = hostnameOf(url);
  const family = isIP(hostname);
  if (family) {
    if (!publicAddress(hostname, family)) {
      throw new Error('Download destination must be a public IP address');
    }
  } else {
    const normalizedHost = hostname.toLowerCase().replace(/\.$/, '');
    if (!normalizedHost.includes('.') || normalizedHost === 'localhost' ||
        /\.(?:localhost|local|internal|home\.arpa|test|invalid|example|onion)$/.test(normalizedHost)) {
      throw new Error('Download destination must be a public hostname');
    }
  }
  url.hash = '';
  return url;
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}

async function resolvePublic(url: URL, signal: AbortSignal): Promise<LookupAddress[]> {
  signal.throwIfAborted();
  const hostname = hostnameOf(url);
  const family = isIP(hostname);
  const addresses = family
    ? [{ address: hostname, family }]
    : await withAbort(lookup(hostname, { all: true, order: 'verbatim' }), signal);

  if (!addresses.length || addresses.some(({ address, family }) => !publicAddress(address, family))) {
    throw new DownloadError('DOWNLOAD_DESTINATION_BLOCKED', 'The download hostname resolves to a non-public address.');
  }
  return addresses;
}

async function requestPublic(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const addresses = await resolvePublic(url, signal);
  signal.throwIfAborted();
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'GET',
      agent: false,
      signal,
      headers: {
        'User-Agent': 'Sigma-Node-DownloadTrust/1.0',
        'Accept': '*/*',
        'Accept-Encoding': 'identity',
      },
      // Reuse the validated DNS answer when establishing the connection.
      // The original hostname remains in the Host header and TLS verification.
      lookup(_hostname, options, callback) {
        if (options.all) {
          callback(null, addresses);
        } else {
          const selected = addresses.find(({ family }) => family === options.family) ?? addresses[0];
          callback(null, selected.address, selected.family);
        }
      },
    }, resolve);
    req.on('error', reject);
    req.end();
  });
}

function deadline(options: DownloadOptions): AbortSignal {
  if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes <= 0 ||
      !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error('Invalid download limits');
  }
  return AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs)]);
}

async function openResponse(value: string, maxBytes: number, signal: AbortSignal):
  Promise<DownloadMetadata & { response: IncomingMessage }> {
  let url = validatePublicUrl(value);
  const redirects: string[] = [];
  const visited = new Set<string>();

  for (;;) {
    if (visited.has(url.href)) throw new DownloadError('DOWNLOAD_REDIRECT', 'The download link redirects in a loop.');
    visited.add(url.href);

    const response = await requestPublic(url, signal);
    try {
      const status = response.statusCode ?? 0;
      if (redirectStatuses.has(status)) {
        const location = response.headers.location;
        if (!location || redirects.length >= MAX_REDIRECTS) {
          throw new DownloadError('DOWNLOAD_REDIRECT', 'The download server returned a missing redirect destination or too many redirects.');
        }
        try {
          url = validatePublicUrl(new URL(location, url).href);
        } catch {
          throw new DownloadError('DOWNLOAD_REDIRECT', 'The download link redirects to an invalid or non-public destination.');
        }
        redirects.push(url.href);
        response.destroy();
        continue;
      }
      if (status !== 200) {
        throw new DownloadError('DOWNLOAD_HTTP_STATUS', `The download server returned HTTP ${status}.`, {upstreamStatus:status});
      }

      const encoding = response.headers['content-encoding'];
      if (encoding && encoding.toLowerCase() !== 'identity') {
        throw new DownloadError('DOWNLOAD_ENCODING', 'The download server returned an unsupported content encoding.');
      }
      const declaredLength = response.headers['content-length'];
      if (declaredLength !== undefined) {
        const declaredSizeBytes = Number(declaredLength);
        if (!/^\d+$/.test(declaredLength) || !Number.isSafeInteger(declaredSizeBytes)) {
          throw new DownloadError('DOWNLOAD_INVALID_CONTENT_LENGTH', 'The download server returned an invalid Content-Length header.');
        }
        if (declaredSizeBytes > maxBytes) {
          throw new DownloadError('DOWNLOAD_TOO_LARGE',
            `The download server declared ${declaredSizeBytes} bytes, exceeding the ${maxBytes}-byte download limit.`,
            {declaredSizeBytes, maxSizeBytes:maxBytes});
        }
      }

      return {
        response,
        finalUrl: url.href,
        redirects,
        contentType: response.headers['content-type'],
      };
    } catch (error) {
      response.destroy();
      throw error;
    }
  }
}

export async function fetchPublic(url: string, options: DownloadOptions):
  Promise<DownloadMetadata & { body: Buffer }> {
  const signal = deadline(options);
  const { response, ...metadata } = await openResponse(url, options.maxBytes, signal);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      signal.throwIfAborted();
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > options.maxBytes) throw new Error(`Response exceeds size limit (${options.maxBytes} bytes)`);
      chunks.push(bytes);
    }
    signal.throwIfAborted();
    return { ...metadata, body: Buffer.concat(chunks, size) };
  } finally {
    response.destroy();
  }
}

function describeDownloadError(error: unknown, signal: AbortSignal): DownloadError {
  if (error instanceof DownloadError) return error;
  if (signal.aborted) return new DownloadError('DOWNLOAD_TIMEOUT', 'The installer download exceeded its time limit.');
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new DownloadError('DOWNLOAD_DNS', 'The download hostname could not be resolved.');
  }
  if (code === 'HPE_INVALID_CONTENT_LENGTH' || code === 'HPE_UNEXPECTED_CONTENT_LENGTH') {
    return new DownloadError('DOWNLOAD_INVALID_CONTENT_LENGTH', 'The download server returned an invalid Content-Length header.');
  }
  return new DownloadError('DOWNLOAD_CONNECTION', 'The connection to the download server failed.');
}

export async function downloadFile(url: string, filePath: string, options: DownloadOptions):
  Promise<DownloadMetadata & { sha256: string; sizeBytes: number }> {
  const signal = deadline(options);
  const { response, ...metadata } = await openResponse(url, options.maxBytes, signal)
    .catch((error: unknown) => { throw describeDownloadError(error, signal); });
  const hash = createHash('sha256');
  let sizeBytes = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      sizeBytes += chunk.length;
      if (sizeBytes > options.maxBytes) {
        callback(new DownloadError('DOWNLOAD_TOO_LARGE', `The file exceeds the download limit (${options.maxBytes} bytes).`,
          {maxSizeBytes:options.maxBytes}));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  let file;
  try {
    file = await open(filePath, 'wx', 0o600);
    await pipeline(response, meter, file.createWriteStream(), { signal });
    if (sizeBytes === 0) throw new DownloadError('DOWNLOAD_EMPTY', 'The download server returned an empty file.');
    return { ...metadata, sha256: hash.digest('hex'), sizeBytes };
  } catch (error) {
    if (file) {
      await file.close().catch(() => undefined);
      await unlink(filePath).catch(() => undefined);
    }
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (error instanceof DownloadError || signal.aborted || code === 'ECONNRESET' || code === 'ERR_STREAM_PREMATURE_CLOSE') {
      throw describeDownloadError(error, signal);
    }
    throw error;
  } finally {
    response.destroy();
  }
}
