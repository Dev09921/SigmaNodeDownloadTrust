import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { open, mkdtemp, link, copyFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZIP_INSPECT, PLIST_INSPECT } from './inspect-archive.js';
import { extractAuthenticodeContent } from './inspect-authenticode.js';

export interface Signer {
  name?: string;
  fingerprint?: string;
}

export interface Signature {
  status: 'valid' | 'invalid' | 'unsigned' | 'unknown';
  signers: Signer[];
  details: string[];
  schemes?: Record<string, boolean>;
  trust?: 'trusted' | 'unknown';
  cryptographicStatus?: 'valid' | 'invalid' | 'unknown';
  authenticodeSha256?: string;
}

export interface Inspection {
  format: string;
  platform: 'windows' | 'android' | 'macos' | 'unknown';
  product?: string;
  version?: string;
  architecture?: string;
  binaryArchitecture?: string;
  packageName?: string;
  versionCode?: string;
  signature: Signature;
  details: string[];
}

interface ToolResult {
  code: number | null;
  output: string;
  problem?: string;
}

const TOOL_OUTPUT_LIMIT = 256 * 1024;
const CA_FILE = '/etc/ssl/certs/ca-certificates.crt';
const LOCAL_CA_FILE = fileURLToPath(new URL('../tools/ca-bundle.pem', import.meta.url));

function runTool(command: string, args: string[], signal: AbortSignal, timeout = 25_000): Promise<ToolResult> {
  signal.throwIfAborted();
  return new Promise((resolveResult) => {
    const addressLimit = command === 'apksigner' ? '4294967296' : '1610612736';
    const limits = ['--as=' + addressLimit, '--cpu=' + Math.ceil(timeout / 1000), '--fsize=1073741824', '--core=0', '--'];
    const child = spawn('prlimit', [...limits, command, ...args], {
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, LANG: 'C', LC_ALL: 'C', JAVA_TOOL_OPTIONS: '-Xmx512m' },
    });
    const chunks: Buffer[] = [];
    let length = 0;
    let problem: string | undefined;
    const kill = (reason: string) => {
      problem ??= reason;
      if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    };
    const collect = (chunk: Buffer) => {
      if (length + chunk.length > TOOL_OUTPUT_LIMIT) {
        kill('tool output limit exceeded');
        return;
      }
      chunks.push(chunk);
      length += chunk.length;
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.once('error', (error: NodeJS.ErrnoException) => {
      problem ??= error.code === 'ENOENT' ? 'tool unavailable' : 'unable to start tool';
    });
    const onAbort = () => kill('inspection cancelled');
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
    const timer = setTimeout(() => kill('tool time limit exceeded'), timeout);
    child.once('close', (code) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      const output = Buffer.concat(chunks).toString('utf8');
      if (code === 127 && /failed to execute.*No such file or directory/i.test(output)) problem ??= 'tool unavailable';
      resolveResult({ code, output, problem });
    });
  });
}

function signature(status: Signature['status'] = 'unknown', ...details: string[]): Signature {
  return { status, signers: [], details };
}

function clean(value?: string): string | undefined {
  return value?.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 300) || undefined;
}

function selectedLines(output: string, pattern: RegExp, max = 15): string[] {
  return output.split(/\r?\n/).map((line) => line.trim()).filter((line) => pattern.test(line))
    .slice(0, max).map((line) => clean(line) ?? '');
}

function normalizedFingerprint(value: string): string {
  return value.replace(/:/g, '').toLowerCase();
}

async function readWindowsMetadata(file: string, result: Inspection, signal: AbortSignal): Promise<void> {
  if (result.format === 'msi') {
    const [properties, summary] = await Promise.all([
      runTool('msiinfo', ['export', file, 'Property'], signal),
      runTool('msiinfo', ['suminfo', file], signal),
    ]);
    if (properties.code === 0 && !properties.problem) {
      for (const line of properties.output.split(/\r?\n/)) {
        const [key, value] = line.split('\t');
        if (key === 'ProductName') result.product = clean(value);
        if (key === 'ProductVersion') result.version = clean(value);
      }
    } else {
      result.details.push('MSI package metadata: ' + (properties.problem ?? 'unavailable'));
    }
    const template = /^Template:\s*([^;\r\n]+)/im.exec(summary.output)?.[1]?.trim().toLowerCase();
    if (summary.code === 0 && !summary.problem && template) {
      const architectures: Record<string, string> = { intel: 'x86', x64: 'x64', arm64: 'arm64', arm: 'arm' };
      result.architecture = architectures[template];
    }
    return;
  }
  const [metadata, fileType] = await Promise.all([
    runTool('exiftool', ['-j', '-ProductName', '-ProductVersion', '-FileVersion', '-ProductVersionNumber', '-FileVersionNumber', file], signal),
    runTool('file', ['-b', file], signal),
  ]);
  if (fileType.code === 0 && !fileType.problem && /installer|self-extracting|installshield/i.test(fileType.output)) {
    result.details.push('PE installer wrapper detected: ' + clean(fileType.output));
  }
  if (metadata.code !== 0 || metadata.problem) return;
  try {
    const record = JSON.parse(metadata.output)[0];
    result.product = typeof record.ProductName === 'string' ? clean(record.ProductName) : undefined;
    // Exiftool JSON can coerce strings such as "8.991" to numeric values.
    // Prefer a dotted version string or the PE fixed version number.
    const versions = [record.ProductVersion, record.FileVersion, record.ProductVersionNumber, record.FileVersionNumber];
    const version = versions.find((value) => typeof value === 'string' && /^\d+(?:\.\d+){2,}/.test(value))
      ?? versions.find((value) => typeof value === 'string');
    if (typeof version === 'string') result.version = clean(version);
  } catch {
    result.details.push('Windows version metadata unavailable');
  }
}

async function windowsSignature(file: string, scratch: string, signal: AbortSignal): Promise<Signature> {
  // Prevent certificate-supplied distribution point URLs from initiating requests.
  const caFile = process.env.CODE_SIGN_CA_FILE || (existsSync(LOCAL_CA_FILE) ? LOCAL_CA_FILE : CA_FILE);
  const tsaCaFile = process.env.CODE_SIGN_TSA_CA_FILE || CA_FILE;
  const verifyArgs = ['verify', '-CAfile', caFile, '-TSA-CAfile', tsaCaFile, '-ignore-cdp', '-in', file];
  const verify = await runTool('osslsigncode', verifyArgs, signal);
  if (verify.problem) return signature('unknown', 'Authenticode: ' + verify.problem);
  const output = verify.output;
  const evidence = selectedLines(output, /^(?:Signature verification:|Timestamp verification:|Current message digest|Calculated message digest|Signing time:|Timestamp time:|Timestamp:|Timestamp is not available|Error:|Number of verified signatures:)/i);
  let status: Signature['status'] = 'unknown';
  if (verify.code === 0 && /^Signature verification:\s*ok\s*$/im.test(output)) status = 'valid';
  else if (/^(?:No signature found|No signature found in file)\.?\s*$/im.test(output)) status = 'unsigned';
  else if (/message digest mismatch|bad signature|signature digest mismatch|digest comparison failed|calculated message digest.*MISMATCH/i.test(output)) status = 'invalid';
  const result: Signature = { status, signers: [], details: evidence, trust: status === 'valid' ? 'trusted' : 'unknown', cryptographicStatus: status === 'valid' ? 'valid' : status === 'invalid' ? 'invalid' : 'unknown' };
  if (!evidence.length) result.details.push(status === 'unsigned' ? 'No embedded Authenticode signature was found' : 'Authenticode verification was inconclusive');
  if (status === 'unknown') result.details.push('Certificate trust, timestamp, catalog signature or signature format could not be fully verified');
  result.details.push('Trust anchors: ' + (caFile === CA_FILE ? 'Ubuntu CA bundle' : 'configured code-signing CA bundle') + '. Windows-native policy and online revocation were not assessed.');

  // A PKCS#7 container can have unrelated certificates. Include only verified
  // leaf signer fingerprints accepted by osslsigncode.
  if (status === 'unsigned') return result;
  const certificateFile = join(scratch, 'signature.pem');
  const extracted = await runTool('osslsigncode', ['extract-signature', '-pem', '-in', file, '-out', certificateFile], signal);
  if (extracted.code !== 0 || extracted.problem) {
    result.details.push('Unable to extract signer certificates');
    return result;
  }
  // Independently authenticate the primary signature when the local CA/CRL
  // policy cannot establish trust. Check the signed digest against the file
  // digest computed by osslsigncode before accepting the signer certificate.
  const contentFile = join(scratch, 'signed-content.der');
  const signedDigest = await extractAuthenticodeContent(certificateFile, contentFile);
  const currentDigest = /^Current message digest\s*:\s*([\da-f]+)\s*$/im.exec(output)?.[1].toLowerCase();
  const computedDigest = /^Calculated message digest\s*:\s*([\da-f]+)\s*$/im.exec(output)?.[1].toLowerCase();
  const singleSignature = /^Number of verified signatures:\s*1\s*$/im.test(output);
  if (signedDigest && signedDigest === currentDigest && signedDigest === computedDigest && singleSignature && status !== 'invalid') {
    const signerFile = join(scratch, 'verified-signers.pem');
    const cryptographic = await runTool('openssl', ['smime', '-verify', '-inform', 'PEM', '-in', certificateFile, '-noverify', '-binary', '-content', contentFile, '-signer', signerFile, '-out', '/dev/null'], signal);
    if (cryptographic.code === 0 && !cryptographic.problem) {
      result.cryptographicStatus = 'valid';
      result.status = 'valid';
      if (signedDigest.length === 64) result.authenticodeSha256 = signedDigest;
      const signerStats = await stat(signerFile);
      if (signerStats.size <= TOOL_OUTPUT_LIMIT) {
        const pems = (await readFile(signerFile, 'utf8')).match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
        for (const pem of pems) {
          try {
            const signer = new X509Certificate(pem);
            result.signers.push({ name: clean(signer.subject.replace(/\n/g, ', ')), fingerprint: normalizedFingerprint(signer.fingerprint256) });
          } catch { continue; }
        }
      }
      result.details.push('Primary Authenticode signature and file digest independently verified with OpenSSL and osslsigncode');
      if (result.trust === 'unknown') result.details.push('Certificate trust, timestamp and revocation remain inconclusive');
      if (result.signers.length) return result;
    }
  }
  const certificates = await runTool('openssl', ['pkcs7', '-inform', 'PEM', '-in', certificateFile, '-print_certs'], signal);
  if (certificates.code !== 0 || certificates.problem) {
    result.details.push('Unable to parse signer certificates');
    return result;
  }
  const pems = certificates.output.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  const candidates: X509Certificate[] = [];
  for (const pem of pems) {
    try {
      const certificate = new X509Certificate(pem);
      if (!certificate.ca) candidates.push(certificate);
    } catch {
      continue;
    }
  }
  if (candidates.length > 6) {
    result.details.push('Certificate count exceeds signer identification limit');
    return result;
  }
  if (status !== 'valid') {
    const signerSection = /^Signer's certificate:\s*\n([\s\S]*?)^Message digest algorithm:/m.exec(output)?.[1] ?? '';
    const serials = [...signerSection.matchAll(/^\s*Serial\s*:\s*([\da-f]+)\s*$/gim)].map((match) => match[1].toLowerCase().replace(/^0+/, ''));
    for (const serial of new Set(serials)) {
      const matches = candidates.filter(certificate => certificate.serialNumber.toLowerCase().replace(/^0+/, '') === serial);
      if (matches.length === 1) result.signers.push({ name: clean(matches[0].subject.replace(/\n/g, ', ')), fingerprint: normalizedFingerprint(matches[0].fingerprint256) });
    }
    if (result.signers.length) result.details.push('Signer certificate fingerprints were extracted; signature trust remains unverified');
    return result;
  }
  for (const certificate of candidates) {
    signal.throwIfAborted();
    const fingerprint = normalizedFingerprint(certificate.fingerprint256);
    const match = await runTool('osslsigncode', [...verifyArgs, '-require-leaf-hash', 'sha256:' + fingerprint], signal, 10_000);
    if (match.code === 0 && !match.problem && /^Signature verification:\s*ok\s*$/im.test(match.output)) {
      result.signers.push({ name: clean(certificate.subject.replace(/\n/g, ', ')), fingerprint });
    }
  }
  if (!result.signers.length) result.details.push('No signer certificate fingerprint could be verified');
  return result;
}

async function inspectAndroid(file: string, signal: AbortSignal): Promise<Inspection> {
  const [verify, metadata] = await Promise.all([
    runTool('apksigner', ['verify', '--verbose', '--print-certs', file], signal, 35_000),
    runTool('aapt', ['dump', 'badging', file], signal),
  ]);
  signal.throwIfAborted();
  const result: Inspection = { platform: 'android', format: 'apk', signature: signature(), details: [] };
  if (verify.problem) {
    result.signature.details.push('APK verifier: ' + verify.problem);
  } else {
    let status: Signature['status'] = 'unknown';
    if (verify.code === 0 && /^Verifies\s*$/m.test(verify.output)) status = 'valid';
    else if (/ERROR: No JAR signatures|ERROR: No signatures found/i.test(verify.output)) status = 'unsigned';
    else if (/DOES NOT VERIFY|signature did not verify|digest mismatch/i.test(verify.output)) status = 'invalid';
    const signers = new Map<string, Signer>();
    const schemes: Record<string, boolean> = {};
    for (const line of verify.output.split(/\r?\n/)) {
      const dn = /^Signer #(\d+) certificate DN:\s*(.+)$/.exec(line);
      const fingerprint = /^Signer #(\d+) certificate SHA-256 digest:\s*([\da-f:]+)$/i.exec(line);
      const scheme = /^Verified using (v[1-4](?:\.\d+)?) scheme .*:\s*(true|false)$/i.exec(line);
      if (dn) signers.set(dn[1], { ...signers.get(dn[1]), name: clean(dn[2]) });
      if (fingerprint && normalizedFingerprint(fingerprint[2]).length === 64) {
        signers.set(fingerprint[1], { ...signers.get(fingerprint[1]), fingerprint: normalizedFingerprint(fingerprint[2]) });
      }
      if (scheme) schemes[scheme[1]] = scheme[2].toLowerCase() === 'true';
    }
    result.signature = {
      status, signers: [...signers.values()], schemes,
      details: selectedLines(verify.output, /^(?:ERROR:|WARNING:|DOES NOT VERIFY|Verifies$|Verified using|Number of signers)/i),
    };
    result.signature.details.push('APK signature is evaluated independently of publisher identity and authorized signing-key rotation');
    if (!schemes.v4) result.signature.details.push('APK v4 signature may require a separate .idsig file');
  }
  const packageLine = metadata.output.split(/\r?\n/).find((line) => line.startsWith('package:'));
  if (packageLine) {
    result.packageName = clean(/\bname='([^']+)'/.exec(packageLine)?.[1]);
    result.version = clean(/\bversionName='([^']*)'/.exec(packageLine)?.[1]);
    result.versionCode = clean(/\bversionCode='([^']*)'/.exec(packageLine)?.[1]);
    result.product = clean(/^application-label:'([^']+)'/m.exec(metadata.output)?.[1]);
    const nativeLine = /^native-code:\s*(.*)$/m.exec(metadata.output)?.[1];
    if (nativeLine) {
      result.architecture = [...nativeLine.matchAll(/'([^']+)'/g)].map((match) => match[1]).join(', ') || undefined;
    }
  }
  if (metadata.code !== 0 || metadata.problem || !result.packageName) {
    const availability = result.packageName ? 'partial; package information was read before the metadata tool stopped' : 'unavailable';
    result.details.push('APK package metadata: ' + (metadata.problem ? availability + ' (' + metadata.problem + ')' : availability));
  }
  return result;
}

async function inspectMacOS(file: string, format: string, scratch: string, signal: AbortSignal): Promise<Inspection> {
  const result: Inspection = { platform: 'macos', format, signature: signature(), details: [] };
  let input = file;
  let executable: string | undefined;
  if (format !== 'app') {
    input = join(scratch, 'installer.' + format);
    try {
      await link(file, input);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
      await copyFile(file, input);
    }
  } else {
    const metadata = await runTool('python3', ['-I', '-c', PLIST_INSPECT, input], signal);
    if (metadata.code === 0 && !metadata.problem) {
      try {
        const record = JSON.parse(metadata.output);
        result.product = clean(record.CFBundleDisplayName ?? record.CFBundleName);
        result.packageName = clean(record.CFBundleIdentifier);
        result.version = clean(record.CFBundleShortVersionString ?? record.CFBundleVersion);
        if (typeof record.executable === 'string') executable = record.executable;
      } catch {
        result.details.push('APP property list could not be parsed');
      }
    }
  }
  // The Linux rcodesign verifier currently accepts Mach-O executables only.
  // For PKG/DMG, collect the format-specific signature metadata it supports.
  const target = executable ?? input;
  const info = await runTool('rcodesign', ['-C', '/dev/null', 'print-signature-info', target], signal);
  signal.throwIfAborted();
  if (executable) {
    const [verify, cms, architecture] = await Promise.all([
      runTool('rcodesign', ['-C', '/dev/null', 'verify', executable], signal, 35_000),
      runTool('rcodesign', ['-C', '/dev/null', 'extract', 'cms-info', executable], signal),
      runTool('file', ['-b', executable], signal),
    ]);
    signal.throwIfAborted();
    if (verify.problem) result.signature.details.push('Apple main executable signature verifier: ' + verify.problem);
    else if (verify.code === 0 && /no problems detected!/.test(verify.output)) result.signature.details.push('Main executable: experimental rcodesign checks found no problems');
    else result.signature.details.push('Main executable: cross-platform verification was inconclusive');
    if (cms.code === 0 && !cms.problem) {
      result.signature.details.push(...selectedLines(cms.output, /^(?:certificate #0:|signer #\d+: signature valid:|signer #\d+: signing time:|signer #\d+: time-stamp token present:)/));
    }
    if (architecture.code === 0 && !architecture.problem) {
      const architectures = [...new Set(architecture.output.match(/\b(?:x86_64|arm64e?|i386)\b/g) ?? [])];
      result.architecture = architectures.length ? architectures.join(', ') : undefined;
    }
  } else if (format === 'app') {
    result.signature.details.push('APP main executable was not identifiable');
  }
  if (info.problem) result.signature.details.push('Apple signature metadata: ' + info.problem);
  else if (info.code === 0) {
    result.signature.details.push(...selectedLines(info.output, /^(?:identifier:|team_name:|team_id:|apple_team_id:|apple_certificate_profile:|code_signature_size:|checksum_verifies:|slot:|- slot:|cms:|- subject:)/i, 20));
    // Display the declared Developer ID certificate as unverified metadata.
    const subject = /^\s*- subject:\s*['"]?(CN=Developer ID (?:Application|Installer):[^\r\n]+)$/m.exec(info.output)?.[1];
    if (subject) result.signature.signers.push({ name: clean(subject.replace(/['"]$/, '')) });
  } else {
    result.signature.details.push('Apple signature metadata could not be read');
  }
  result.signature.details.push('Apple native code-signing policy, notarization and Gatekeeper require a macOS verification node');
  return result;
}

async function identifyFile(file: string): Promise<{format: string; architecture?: string}> {
  const descriptor = await open(file, 'r');
  try {
    const header = Buffer.alloc(64);
    const { bytesRead } = await descriptor.read(header, 0, header.length, 0);
    if (bytesRead >= 64 && header.toString('ascii', 0, 2) === 'MZ') {
      const offset = header.readUInt32LE(60);
      const pe = Buffer.alloc(24);
      const data = await descriptor.read(pe, 0, pe.length, offset);
      if (data.bytesRead === pe.length && pe.subarray(0, 4).equals(Buffer.from([80, 69, 0, 0]))) {
        const machine = pe.readUInt16LE(4);
        const architectures: Record<number, string> = { 0x14c: 'x86', 0x8664: 'x64', 0xaa64: 'arm64', 0x1c4: 'arm' };
        const characteristics = pe.readUInt16LE(22);
        return { format: (characteristics & 0x2000) !== 0 ? 'dll' : 'exe', architecture: architectures[machine] };
      }
    }
    if (bytesRead >= 8 && header.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) return { format: 'compound' };
    if (bytesRead >= 4 && header.subarray(0, 4).equals(Buffer.from('504b0304', 'hex'))) return { format: 'zip' };
    if (bytesRead >= 4 && header.toString('ascii', 0, 4) === 'xar!') return { format: 'pkg' };
    const stats = await descriptor.stat();
    if (stats.size >= 512) {
      const trailer = Buffer.alloc(4);
      await descriptor.read(trailer, 0, trailer.length, stats.size - 512);
      if (trailer.toString('ascii') === 'koly') return { format: 'dmg' };
    }
    return { format: 'unknown' };
  } finally {
    await descriptor.close();
  }
}

export async function inspectFile(filePath: string, finalUrl: string, signal: AbortSignal): Promise<Inspection> {
  signal.throwIfAborted();
  const file = resolve(filePath);
  const identification = await identifyFile(file);
  const scratch = await mkdtemp(join(tmpdir(), 'downloadtrust-inspect-'));
  try {
    let { format } = identification;
    if (format === 'compound') {
      // Compound storage is shared by many formats. Confirm the MSI table when available.
      const tables = await runTool('msiinfo', ['tables', file], signal);
      if (tables.code === 0 && !tables.problem && /^Property\s*$/m.test(tables.output)) format = 'msi';
      else if (/\.msi$/i.test(new URL(finalUrl).pathname) && tables.problem === 'tool unavailable') format = 'msi';
    }
    if (format === 'exe' || format === 'dll' || format === 'msi') {
      const result: Inspection = {
        platform: 'windows', format, binaryArchitecture: identification.architecture,
        architecture: format === 'dll' ? identification.architecture : undefined,
        signature: signature(), details: [],
      };
      if (format === 'exe' && identification.architecture) {
        result.details.push('PE executable architecture: ' + identification.architecture + '. Installer target architecture remains unconfirmed because an EXE can be a wrapper.');
      }
      await Promise.all([
        windowsSignature(file, scratch, signal).then((value) => { result.signature = value; }),
        readWindowsMetadata(file, result, signal),
      ]);
      signal.throwIfAborted();
      return result;
    }
    if (format === 'zip') {
      const zip = await runTool('python3', ['-I', '-c', ZIP_INSPECT, file, scratch], signal, 35_000);
      signal.throwIfAborted();
      if (zip.code === 0 && !zip.problem) {
        let record: {format?: string; path?: string; inspectionLimit?: string} = {};
        try { record = JSON.parse(zip.output); } catch { /* malformed metadata */ }
        if (record.format === 'apk') {
          if (record.inspectionLimit) {
            return {platform: 'android', format: 'apk', signature: signature('unknown', record.inspectionLimit), details: []};
          }
          return await inspectAndroid(file, signal);
        }
        if (record.format === 'app' && record.path) return await inspectMacOS(record.path, 'app', scratch, signal);
      }
      return { platform: 'unknown', format: 'zip', signature: signature('unknown', 'No supported APK or Apple app bundle could be inspected'), details: [zip.problem ?? (zip.code === 0 ? 'Unsupported ZIP contents' : 'ZIP inspection failed or exceeded resource limits')] };
    }
    if (format === 'pkg' || format === 'dmg') return await inspectMacOS(file, format, scratch, signal);
    return { platform: 'unknown', format, signature: signature('unknown', 'Unsupported or unrecognized installer format'), details: [] };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

