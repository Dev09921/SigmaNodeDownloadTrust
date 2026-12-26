import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { downloadFile } from './download.js';
import { inspectFile } from './inspect.js';
import { findEvidence, type EvidenceRecord } from './evidence.js';
import { findMicrosoftStoreDownload } from './microsoft-store.js';

export interface VerifyRequest {
  downloadUrl: string;
  softwareName?: string;
  version?: string;
  platform?: string;
  architecture?: string;
}

function safeUrl(input: string): string {
  try {
    const url = new URL(input);
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

const normalized = (value?: string) => value?.toLowerCase().trim();
const fingerprint = (value?: string) => value?.replace(/[^a-fA-F0-9]/g, '').toLowerCase();
function sourceMatches(record: string, url: string): boolean {
  try {
    const candidate = new URL(url);
    if (candidate.protocol !== 'https:') return false;
    if (!record.includes('://')) return candidate.hostname === normalized(record);
    const official = new URL(record);
    if (official.protocol !== 'https:' || candidate.origin !== official.origin) return false;
    return candidate.pathname === official.pathname && candidate.search === official.search;
  } catch {
    return false;
  }
}

export async function verifyInstaller(input: VerifyRequest, db: DatabaseSync, signal: AbortSignal) {
  const reportId = randomUUID();
  const began = Date.now();
  await mkdir('run/downloads', {recursive:true, mode:0o700});
  const directory = await mkdtemp(join('run/downloads', 'installer-'));
  const filePath = join(directory, 'artifact');
  try {
    const downloaded = await downloadFile(input.downloadUrl, filePath, {
      signal, maxBytes: config.downloadMaxBytes, timeoutMs: Math.min(config.timeoutMs, 105000),
    });
    const inspection = await inspectFile(filePath, downloaded.finalUrl, signal);
    const detectedVersion = inspection.version || input.version;
    const detectedPlatform = inspection.platform;
    const detectedArchitecture = inspection.architecture || input.architecture;
    const softwareName = input.softwareName || inspection.product || inspection.packageName;
    const storeDownload = inspection.format === 'exe'
      ? await findMicrosoftStoreDownload(input.downloadUrl, downloaded.finalUrl, signal)
      : undefined;
    const storeProduct = storeDownload && {
      id: storeDownload.productId,
      name: storeDownload.productName,
      publisher: storeDownload.publisher,
      url: 'https://apps.microsoft.com/detail/' + storeDownload.productId,
    };
    let evidence: Awaited<ReturnType<typeof findEvidence>>;
    try {
      if (storeDownload && storeProduct) {
        const officialDownload = new URL('https://get.microsoft.com/installer/download/' + storeProduct.id);
        // Match the Microsoft Store website's download variant.
        if (new URL(downloaded.finalUrl).searchParams.get('cid') === 'website_cta_psi') {
          officialDownload.searchParams.set('cid', 'website_cta_psi');
        }
        evidence = {
          status: 'partial', details: ['Microsoft Store catalog verified: ' + storeDownload.catalogUrl],
          records: [{
            type: 'source', value: officialDownload.href, sourceUrl: storeProduct.url, artifactUrl: officialDownload.href,
            softwareName: 'Microsoft Store Installer', fileName: storeProduct.name + ' Installer.exe',
            platform: 'windows', channel: 'Microsoft Store', verifiedAt: new Date().toISOString(),
          }],
        };
      } else {
        evidence = await findEvidence({
          softwareName, version: detectedVersion, platform: detectedPlatform,
          architecture: detectedArchitecture, packageName: inspection.packageName,
          originalUrl: input.downloadUrl, finalUrl: downloaded.finalUrl, sha256: downloaded.sha256,
          signatureNames: inspection.signature.signers.flatMap(s => s.name ? [s.name] : []),
        }, {
          ...config.openrouter, cacheTtlHours: config.cacheTtlHours, signal, database: db,
        });
      }
    } catch {
      evidence = {records: [], details: ['Official evidence discovery unavailable.'], status: 'unavailable'};
    }
    const sources = evidence.records.filter(record => record.type === 'source');
    const officialArtifact = sources.find(record => record.artifactUrl && record.fileName);
    const sha256 = downloaded.sha256.toLowerCase();
    let storeReference: { wholeFile: 'match' | 'different'; signedContent?: 'match' | 'different' } | undefined;
    // An independently published, exact download link can supply the official
    // reference when the publisher does not publish a checksum manifest.
    if (officialArtifact?.artifactUrl && !evidence.records.some(record => record.type === 'hash')
        && config.timeoutMs - (Date.now() - began) > 18000) {
      try {
        const referenceFile = join(directory, 'reference');
        const reference = await downloadFile(officialArtifact.artifactUrl, referenceFile, {
          signal, maxBytes: config.downloadMaxBytes,
          timeoutMs: Math.min(20000, config.timeoutMs - (Date.now() - began) - 3000),
        });
        const validReference = storeProduct
          ? reference.redirects.length === 0 && reference.finalUrl === officialArtifact.artifactUrl
          : [officialArtifact.artifactUrl, ...reference.redirects].every(url => new URL(url).protocol === 'https:');
        if (validReference) {
          const sameFile = reference.sha256.toLowerCase() === sha256;
          if (storeProduct) storeReference = {wholeFile: sameFile ? 'match' : 'different'};
          if (sameFile) {
            if (storeReference && inspection.signature.authenticodeSha256) storeReference.signedContent = 'match';
            evidence.records.push({
              ...officialArtifact, type: 'hash', value: reference.sha256.toLowerCase(),
              version: detectedVersion, platform: detectedPlatform, architecture: detectedArchitecture,
              verifiedAt: new Date().toISOString(),
            });
            evidence.details.push('Downloaded the independently published official artifact and compared its SHA-256.');
          } else {
            evidence.details.push('The official reference download has different bytes. Its exact version and build need independent confirmation.');
            if (storeProduct && inspection.signature.status === 'valid') {
              const official = await inspectFile(referenceFile, reference.finalUrl, signal);
              if (official.signature.status === 'valid') {
                const observedDigest = inspection.signature.authenticodeSha256;
                if (storeReference && observedDigest && official.signature.authenticodeSha256) {
                  storeReference.signedContent = observedDigest === official.signature.authenticodeSha256 ? 'match' : 'different';
                }
                for (const signer of official.signature.signers) {
                  const value = fingerprint(signer.fingerprint);
                  if (value?.length === 64) evidence.records.push({...officialArtifact, type: 'signer', value});
                }
              }
            }
          }
        }
      } catch {
        evidence.details.push('Official reference download was unavailable within the verification budget.');
      }
    }
    const knownMatchingHash = evidence.records.find(record => record.type === 'hash' && fingerprint(record.value) === sha256);
    if (knownMatchingHash && inspection.signature.status === 'valid') {
      const publishedSigners: EvidenceRecord[] = inspection.signature.signers.flatMap(signer => {
        const value = fingerprint(signer.fingerprint);
        return value?.length === 64 ? [{...knownMatchingHash, type: 'signer' as const, value}] : [];
      });
      for (const signer of publishedSigners) {
        if (!evidence.records.some(record => record.type === 'signer' && fingerprint(record.value) === signer.value)) {
          evidence.records.push(signer);
        }
      }
    }
    const sourceFor = (url: string) => sources.some(r => sourceMatches(r.value, url));
    const hops = [input.downloadUrl, ...downloaded.redirects, downloaded.finalUrl];
    const exactPublishedRedirect = Boolean(knownMatchingHash && sources.some(record =>
      record.artifactUrl && sourceMatches(record.artifactUrl, input.downloadUrl)) &&
      hops.every(url => new URL(url).protocol === 'https:'));
    const officialStoreRoute = storeProduct && hops.every(url => safeUrl(url) ===
      'https://get.microsoft.com/installer/download/' + storeProduct.id);
    const sourceStatus = officialStoreRoute || (sourceFor(input.downloadUrl) && hops.every(sourceFor)) || exactPublishedRedirect
      ? 'verified' : sources.length ? 'unconfirmed_channel' : 'unknown';
    const signerRecords = evidence.records.filter(record => record.type === 'signer');
    const signerMatches = inspection.signature.signers.filter(s =>
      fingerprint(s.fingerprint)?.length === 64 &&
      signerRecords.some(r => fingerprint(r.value) === fingerprint(s.fingerprint)));
    const publisherStatus = inspection.signature.status === 'invalid' || inspection.signature.status === 'unsigned'
      ? inspection.signature.status
      : inspection.signature.status === 'valid' && inspection.signature.signers.length > 0 &&
        signerMatches.length === inspection.signature.signers.length ? 'verified' : 'unknown';
    const versionConflict = Boolean(input.version && inspection.version && input.version !== inspection.version);
    const platformConflict = Boolean(input.platform && detectedPlatform !== 'unknown' && input.platform !== detectedPlatform);
    const architectureConflict = Boolean(input.architecture && inspection.architecture &&
      normalized(input.architecture) !== normalized(inspection.architecture));
    const compatibleHashes = evidence.records.filter(record => record.type === 'hash' &&
      ((!record.version && !detectedVersion) || Boolean(record.version && detectedVersion && normalized(record.version) === normalized(detectedVersion))) &&
      normalized(record.platform) === normalized(detectedPlatform) &&
      (!record.architecture || !detectedArchitecture || normalized(record.architecture) === normalized(detectedArchitecture)));
    const matchingHashes = compatibleHashes.filter(record => fingerprint(record.value) === downloaded.sha256.toLowerCase());
    const exactHashes = compatibleHashes.filter(record => (sourceMatches(record.artifactUrl || '', downloaded.finalUrl) ||
      sourceMatches(record.artifactUrl || '', input.downloadUrl)) &&
      Boolean(record.architecture && detectedArchitecture && normalized(record.architecture) === normalized(detectedArchitecture)));
    const integrityStatus = matchingHashes.length && !versionConflict && !platformConflict && !architectureConflict ? 'verified'
      : exactHashes.length && !matchingHashes.length ? 'mismatch' : 'unknown';
    const overall = publisherStatus === 'invalid' || integrityStatus === 'mismatch' || versionConflict || platformConflict || architectureConflict
      ? 'anomaly' : sourceStatus === 'verified' && publisherStatus === 'verified' && integrityStatus === 'verified'
        ? 'verified' : 'inconclusive';
    return {
      reportId,
      checkedAt: new Date().toISOString(),
      durationMs: Date.now() - began,
      overall,
      storeProduct,
      input: {...input, downloadUrl: safeUrl(input.downloadUrl)},
      artifact: {
        format: inspection.format, platform: detectedPlatform, product: inspection.product,
        version: inspection.version, versionCode: inspection.versionCode, architecture: inspection.architecture, binaryArchitecture: inspection.binaryArchitecture, packageName: inspection.packageName,
        sha256: downloaded.sha256, sizeBytes: downloaded.sizeBytes,
      },
      checks: {
        source: {status: sourceStatus, originalUrl: safeUrl(input.downloadUrl), finalUrl: safeUrl(downloaded.finalUrl),
          redirects: downloaded.redirects.map(safeUrl), officialRecords: sources},
        signature: inspection.signature,
        officialPublisher: {status: publisherStatus, matchedSigners: signerMatches, officialRecords: signerRecords},
        fileIntegrity: {status: integrityStatus, matchedRecords: matchingHashes, officialRecords: compatibleHashes, storeReference},
        metadata: {
          status: versionConflict || platformConflict || architectureConflict ? 'mismatch' : 'observed',
          versionConflict, platformConflict, architectureConflict,
        },
      },
      evidence,
      notes: [...inspection.details, 'Authenticity verification; malware scanning is outside the scope.'],
    };
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
}
