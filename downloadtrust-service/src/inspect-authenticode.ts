import { readFile, stat, writeFile } from 'node:fs/promises';

interface DerValue {
  tag: number;
  start: number;
  end: number;
}

function derValue(data: Buffer, offset: number, limit = data.length): DerValue {
  if (offset + 2 > limit) throw new Error('truncated DER');
  const tag = data[offset];
  let start = offset + 2;
  let size = data[offset + 1];
  if (size & 0x80) {
    const lengthBytes = size & 0x7f;
    if (lengthBytes < 1 || lengthBytes > 4 || start + lengthBytes > limit) throw new Error('unsupported DER length');
    size = 0;
    for (let index = 0; index < lengthBytes; index++) size = size * 256 + data[start++];
  }
  if (start + size > limit) throw new Error('truncated DER value');
  return { tag, start, end: start + size };
}

function derChildren(data: Buffer, parent: DerValue): DerValue[] {
  const children: DerValue[] = [];
  let offset = parent.start;
  while (offset < parent.end) {
    const child = derValue(data, offset, parent.end);
    children.push(child);
    if (children.length > 16) throw new Error('unexpected DER structure');
    offset = child.end;
  }
  return children;
}

function hasOid(data: Buffer, value: DerValue, hex: string): boolean {
  return value?.tag === 6 && data.subarray(value.start, value.end).equals(Buffer.from(hex, 'hex'));
}

// Authenticode's older PKCS#7 encoding embeds an ASN.1 SEQUENCE rather than
// CMS's OCTET STRING. OpenSSL needs the SEQUENCE content as its detached input
// for independent signature verification. Also check its signed file digest.
export async function extractAuthenticodeContent(pemFile: string, outputFile: string): Promise<string | undefined> {
  try {
    const info = await stat(pemFile);
    if (info.size > 2 * 1024 * 1024) return undefined;
    const pem = await readFile(pemFile, 'utf8');
    const base64 = /-----BEGIN PKCS7-----\s*([\s\S]*?)-----END PKCS7-----/.exec(pem)?.[1];
    if (!base64) return undefined;
    const der = Buffer.from(base64.replace(/\s/g, ''), 'base64');
    const root = derValue(der, 0);
    const envelope = derChildren(der, root);
    if (root.tag !== 0x30 || root.end !== der.length || envelope.length !== 2 ||
      !hasOid(der, envelope[0], '2a864886f70d010702') || envelope[1].tag !== 0xa0) return undefined;
    const [signedData] = derChildren(der, envelope[1]);
    if (signedData.tag !== 0x30) return undefined;
    const fields = derChildren(der, signedData);
    if (fields.length < 4 || fields[0].tag !== 0x02 || fields[1].tag !== 0x31 || fields[2].tag !== 0x30) return undefined;
    const content = derChildren(der, fields[2]);
    if (content.length !== 2 || !hasOid(der, content[0], '2b060104018237020104') || content[1].tag !== 0xa0) return undefined;
    const [sequence] = derChildren(der, content[1]);
    if (sequence.tag !== 0x30) return undefined;
    const indirectData = derChildren(der, sequence);
    if (indirectData.length !== 2 || indirectData[1].tag !== 0x30) return undefined;
    const digestInfo = derChildren(der, indirectData[1]);
    if (digestInfo.length !== 2 || digestInfo[1].tag !== 4) return undefined;
    const digest = der.subarray(digestInfo[1].start, digestInfo[1].end).toString('hex');
    if (![40, 64, 96, 128].includes(digest.length)) return undefined;
    await writeFile(outputFile, der.subarray(sequence.start, sequence.end), { mode: 0o600 });
    return digest;
  } catch {
    return undefined;
  }
}

