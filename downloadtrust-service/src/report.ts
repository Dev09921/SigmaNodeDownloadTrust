import type { EvidenceRecord } from './evidence.js';
import type { verifyInstaller } from './verify.js';

type VerificationReport = Awaited<ReturnType<typeof verifyInstaller>>;

function publicUrl(value: string): string {
  try {
    const url = new URL(value);
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

function publicRecord(record: EvidenceRecord) {
  return {
    ...record,
    value: record.type === 'source' && record.value.startsWith('https://') ? publicUrl(record.value) : record.value,
    sourceUrl: publicUrl(record.sourceUrl),
    artifactUrl: record.artifactUrl ? publicUrl(record.artifactUrl) : undefined,
  };
}

export function publicReport(report: VerificationReport) {
  const { source, signature, officialPublisher, fileIntegrity, metadata } = report.checks;
  return {
    reportId: report.reportId,
    checkedAt: report.checkedAt,
    durationMs: report.durationMs,
    overall: report.overall,
    storeProduct: report.storeProduct,
    input: report.input,
    artifact: report.artifact,
    checks: {
      source: {...source, officialRecords: source.officialRecords.map(publicRecord)},
      signature: {
        status: signature.status,
        signers: signature.signers,
        schemes: signature.schemes,
        trust: signature.trust,
        cryptographicStatus: signature.cryptographicStatus,
      },
      officialPublisher: {...officialPublisher, officialRecords: officialPublisher.officialRecords.map(publicRecord)},
      fileIntegrity: {...fileIntegrity, matchedRecords: fileIntegrity.matchedRecords.map(publicRecord),
        officialRecords: fileIntegrity.officialRecords.map(publicRecord)},
      metadata,
    },
    evidence: { status: report.evidence.status, records: report.evidence.records.map(publicRecord) },
  };
}
