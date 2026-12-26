import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Keep marketplace IDs in a local .env.binding, never in the public source.
const binding = process.env.NODE_TEST_CONTEXT
  ? { A2A_AGENT_ID: "10001", A2A_SERVICE_ID: "test-service" }
  : parseEnv(readFileSync(new URL("./.env.binding", import.meta.url), "utf8"));

export const agent = binding.A2A_AGENT_ID ?? "";
export const service = binding.A2A_SERVICE_ID ?? "";
if (!agent || !service)
  throw new Error("Missing A2A_AGENT_ID or A2A_SERVICE_ID");
