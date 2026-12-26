import 'dotenv/config';
import { resolve } from 'node:path';

function positiveInteger(name: string, fallback: number, maximum: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(name + ' must be a positive integer no greater than ' + maximum);
  }
  return value;
}

const mode = process.env.SERVICE_MODE ?? 'local';
if (mode !== 'local' && mode !== 'x402') throw new Error('Invalid SERVICE_MODE');
const host = process.env.HOST || '127.0.0.1';
if (mode === 'local' && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
  throw new Error('Local testing mode must listen on loopback');
}
const price = process.env.PAYMENT_PRICE || '0.10';
if (!/^\d+(?:\.\d{1,6})?$/.test(price) || Number(price) <= 0) {
  throw new Error('PAYMENT_PRICE must be a positive USD amount');
}
const network = process.env.PAYMENT_NETWORK || 'eip155:1952';
if (!['eip155:196', 'eip155:1952'].includes(network)) throw new Error('Invalid PAYMENT_NETWORK');

export const config = {
  mode,
  host,
  port: positiveInteger('PORT', 8080, 65535),
  databasePath: resolve(process.env.DATABASE_PATH || 'data/downloadtrust.db'),
  downloadMaxBytes: positiveInteger('MAX_DOWNLOAD_MB', 500, 2048) * 1024 * 1024,
  timeoutMs: positiveInteger('VERIFY_TIMEOUT_SECONDS', 150, 165) * 1000,
  maxConcurrent: positiveInteger('MAX_CONCURRENT', 2, 10),
  cacheTtlHours: positiveInteger('EVIDENCE_CACHE_TTL_HOURS', 168, 8760),
  openrouter: {
    apiKey: process.env.OPENROUTER_API_KEY?.trim() || undefined,
    model: process.env.OPENROUTER_MODEL || 'openai/gpt-4.1-mini',
    searchEngine: process.env.OPENROUTER_SEARCH_ENGINE || 'parallel',
  },
  payment: {
    price: '$' + price,
    network,
    payTo: process.env.PAY_TO_ADDRESS?.trim(),
    apiKey: process.env.OKX_API_KEY?.trim(),
    secretKey: process.env.OKX_SECRET_KEY?.trim(),
    passphrase: process.env.OKX_PASSPHRASE?.trim(),
  }
};
