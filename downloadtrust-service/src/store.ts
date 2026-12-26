import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openStore(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS evidence_cache (
      cache_key TEXT PRIMARY KEY,
      evidence_json TEXT NOT NULL,
      verified_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reports (
      report_id TEXT PRIMARY KEY,
      report_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  return db;
}

export function saveReport(db: DatabaseSync, reportId: string, report: unknown): void {
  db.prepare(`
    INSERT INTO reports(report_id, report_json, created_at)
    VALUES (?, ?, ?)
    ON CONFLICT(report_id) DO UPDATE SET report_json = excluded.report_json
  `).run(reportId, JSON.stringify(report), new Date().toISOString());
}

export function readEvidenceCache<T>(db: DatabaseSync, key: string, ttlHours: number): T | undefined {
  if (!Number.isFinite(ttlHours) || ttlHours <= 0) return;
  const row = db.prepare(`
    SELECT evidence_json, verified_at FROM evidence_cache WHERE cache_key = ?
  `).get(key) as { evidence_json: string; verified_at: string } | undefined;
  if (!row) return;

  const age = Date.now() - Date.parse(row.verified_at);
  if (!Number.isFinite(age) || age < 0 || age > ttlHours * 3_600_000) return;
  try {
    return JSON.parse(row.evidence_json) as T;
  } catch {
    return;
  }
}

export function writeEvidenceCache(db: DatabaseSync, key: string, verifiedEvidence: unknown): void {
  db.prepare(`
    INSERT INTO evidence_cache(cache_key, evidence_json, verified_at)
    VALUES (?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      evidence_json = excluded.evidence_json,
      verified_at = excluded.verified_at
  `).run(key, JSON.stringify(verifiedEvidence), new Date().toISOString());
}
