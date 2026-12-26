import { validatePublicUrl } from './download.js';
import type { VerifyRequest } from './verify.js';

export function parseRequest(body: unknown): VerifyRequest {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('JSON object required');
  const fields = body as Record<string, unknown>;
  function optionalText(name: string, maxLength: number) {
    const value = fields[name];
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || value.length > maxLength || /[\u0000-\u001f\u007f]/u.test(value)) {
      throw new Error('Invalid ' + name);
    }
    return value.trim() || undefined;
  }
  const {downloadUrl} = fields;
  if (typeof downloadUrl !== 'string' || downloadUrl.length > 4096) throw new Error('downloadUrl is required');
  validatePublicUrl(downloadUrl);
  const platform = optionalText('platform',20);
  if (platform && !['windows','android','macos'].includes(platform)) throw new Error('Invalid platform');
  return {downloadUrl, softwareName:optionalText('softwareName',160), version:optionalText('version',80),
    platform, architecture:optionalText('architecture',40)};
}
