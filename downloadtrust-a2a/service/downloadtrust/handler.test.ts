import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import handler from "./handler.ts";

await mkdir("run", { recursive: true, mode: 0o700 });
const dir = await mkdtemp(resolve("run/demo-"));
process.env.A2A_TEST_DB = resolve(dir, "test.sqlite");
const ctx = {
  task: {
    agentId: "10001",
    serviceId: "demo",
    jobId: "demo-1",
    flow: "provider-one-time",
  },
  async saveFile(name: string, content: string | Uint8Array) {
    const path = resolve(dir, name);
    await writeFile(path, content);
    return path;
  },
} as Parameters<typeof handler.execute>[0];

test("reject missing URL and invalid platform", async () => {
  await assert.rejects(handler.execute(ctx, {}), /downloadUrl is required/);
  await assert.rejects(
    handler.execute(ctx, {
      downloadUrl: "https://f-droid.org/F-Droid.apk",
      platform: "linux",
    }),
    /Invalid platform/,
  );
});
test(
  "deliver JSON once per job and reject changed inputs",
  { skip: process.env.TEST_APK !== "1" },
  async () => {
    const input = {
      downloadUrl: "https://f-droid.org/F-Droid.apk",
      softwareName: "F-Droid",
      platform: "android",
    };
    const out = await handler.execute(ctx, input);
    assert.ok(out && out.type === "file");
    const report = JSON.parse(await readFile(out.path, "utf8"));
    console.log(
      out,
      report.overall,
      report.durationMs,
      report.artifact.platform,
    );
    assert.equal(report.artifact.platform, "android");
    assert.ok(report.checks.fileIntegrity);
    assert.deepEqual(await handler.execute(ctx, input), out);
    await assert.rejects(
      handler.execute(ctx, { ...input, version: "1" }),
      /Task input changed/,
    );
  },
);
