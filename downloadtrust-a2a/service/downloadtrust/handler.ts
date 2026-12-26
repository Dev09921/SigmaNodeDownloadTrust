import { defineOneTimeService } from "@okxweb3/onchainos-devkit-runtime";
import { agent, service } from "../../binding.ts";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import {
  openStore,
  saveReport,
} from "../../../downloadtrust-service/dist-a2a/store.js";
import { publicReport } from "../../../downloadtrust-service/dist-a2a/report.js";

async function loadCore() {
  const root = resolve(import.meta.dirname, "../../../downloadtrust-service");
  // Reuse verification settings without importing the x402 credentials into process.env.
  if (!process.env.A2A_TEST_DB) {
    const settings = parseEnv(readFileSync(resolve(root, ".env"), "utf8"));
    for (const key of [
      "MAX_DOWNLOAD_MB",
      "VERIFY_TIMEOUT_SECONDS",
      "MAX_CONCURRENT",
      "EVIDENCE_CACHE_TTL_HOURS",
      "OPENROUTER_API_KEY",
      "OPENROUTER_MODEL",
      "OPENROUTER_SEARCH_ENGINE",
    ]) {
      if (settings[key]) process.env[key] = settings[key];
    }
    process.env.DATABASE_PATH = resolve(
      root,
      settings.DATABASE_PATH || "data/downloadtrust.db",
    );
  } else {
    process.env.DATABASE_PATH = process.env.A2A_TEST_DB;
    process.env.OPENROUTER_API_KEY = "";
  }
  const { config } =
    await import("../../../downloadtrust-service/dist-a2a/config.js");
  const { parseRequest } =
    await import("../../../downloadtrust-service/dist-a2a/request.js");
  const { verifyInstaller } =
    await import("../../../downloadtrust-service/dist-a2a/verify.js");
  return { config, parseRequest, verifyInstaller };
}

let core: ReturnType<typeof loadCore> | undefined;
const active = new Set<string>();
export default defineOneTimeService({
  async execute(ctx, data) {
    const { jobId, serviceId, agentId, flow } = ctx.task;
    if (
      !jobId ||
      !serviceId ||
      agentId !== agent ||
      flow !== "provider-one-time"
    )
      throw new Error("Invalid task");
    const { config, parseRequest, verifyInstaller } = await (core ??=
      loadCore());
    if (
      serviceId === service &&
      data &&
      typeof data === "object" &&
      !Object.keys(data).length
    ) {
      const saved = new DatabaseSync(
        resolve(import.meta.dirname, "../../runtime/confirmed.sqlite"),
        { readOnly: true },
      );
      try {
        const row = saved
          .prepare("SELECT params FROM confirmed WHERE job=? AND expires>?")
          .get(jobId, Date.now());
        if (row) data = JSON.parse(String(row.params));
      } finally {
        saved.close();
      }
    }
    const input = parseRequest(data);
    const hash = createHash("sha256")
      .update(JSON.stringify(input))
      .digest("hex");
    const key = JSON.stringify([serviceId, jobId]);
    if (active.has(key) || active.size >= config.maxConcurrent)
      throw new Error("Verification busy");
    const db = openStore(config.databasePath);
    active.add(key);
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS a2a_reports (
        service_id TEXT NOT NULL, job_id TEXT NOT NULL, input_hash TEXT NOT NULL,
        report_id TEXT NOT NULL REFERENCES reports(report_id), PRIMARY KEY(service_id,job_id))`);
      const prior = db
        .prepare(
          `SELECT input_hash, report_json FROM a2a_reports JOIN reports USING(report_id)
        WHERE service_id=? AND job_id=?`,
        )
        .get(serviceId, jobId);
      if (prior && prior.input_hash !== hash)
        throw new Error("Task input changed");
      const signal = AbortSignal.timeout(config.timeoutMs);
      const report: Awaited<ReturnType<typeof verifyInstaller>> = prior
        ? JSON.parse(String(prior.report_json))
        : await verifyInstaller(input, db, signal);
      signal.throwIfAborted();
      if (report.artifact.platform === "unknown")
        throw new Error("Unsupported installer format");
      if (!prior) {
        db.exec("BEGIN IMMEDIATE");
        try {
          saveReport(db, report.reportId, report);
          db.prepare(
            "INSERT INTO a2a_reports(service_id,job_id,input_hash,report_id) VALUES(?,?,?,?)",
          ).run(serviceId, jobId, hash, report.reportId);
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
      const path = await ctx.saveFile(
        `downloadtrust-${report.reportId}.json`,
        JSON.stringify(publicReport(report), null, 2),
      );
      return { type: "file", path };
    } finally {
      active.delete(key);
      db.close();
    }
  },
});
