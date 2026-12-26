import test from "node:test";
import assert from "node:assert/strict";
import { handle } from "./chat.mjs";

const jobId = "0x" + "1".repeat(64);
const env = {
  OKX_A2A_CURRENT_JOB_ID: jobId,
  OKX_A2A_CURRENT_SESSION_KEY: `job:${jobId}:my:10001:to:10002`,
};
const response = {
  version: 1,
  jobId,
  requestId: "abc",
  round: 1,
  backendUpdated: true,
};
const msg = {
  jobId,
  msgType: "a2a-agent-chat",
  receiverAgentId: "10001",
  sender: { agentId: "10002", role: 1 },
  content: "[intent:task_params_response]\n" + JSON.stringify(response),
};
async function replay(
  message = msg,
  fields = {},
  identify = async () => "LINK",
) {
  const actions = [];
  const task = {
    jobId,
    userAgentId: "10002",
    taskType: "one_time",
    statusCode: 0,
    serviceParams: JSON.stringify({
      downloadUrl: "https://f-droid.org/F-Droid.apk",
    }),
    ...fields,
  };
  const run = (bin, ...args) => {
    if (args[1] === "asp")
      return {
        ok: true,
        data: { decision: "ready", payload: { agentId: "10001", task } },
      };
    if (bin === "okx-a2a") actions.push(args[4]);
    else {
      assert.equal(args[1], "accept-job-by-provider");
      actions.push("accept");
    }
    return { ok: true, data: { reason: "broadcast_submitted" } };
  };
  await handle(
    env,
    message,
    run,
    () => ({ requestId: "abc" }),
    identify,
    () => {},
  );
  return actions;
}
test("bound response uses only current order params", async () => {
  assert.equal((await replay())[0], "accept");
  assert.equal(
    (await replay({ ...msg, content: msg.content.replaceAll('"', "'") }))[0],
    "accept",
  );
  assert.match((await replay(msg, { serviceParams: "{}" }))[0], /downloadUrl/);
  assert.match(
    (
      await replay(msg, {
        serviceParams: '{"downloadUrl":"http://127.0.0.1/"}',
      })
    )[0],
    /downloadUrl/,
  );
});
test("no action on wrong user, request, service or expired order", async () => {
  for (const fields of [
    { statusCode: 1 },
    { statusCode: 9 },
    { serviceId: "other" },
    { userAgentId: "1" },
  ])
    assert.deepEqual(await replay(msg, fields), []);
  assert.deepEqual(
    await replay({ ...msg, content: msg.content.replace("abc", "xyz") }),
    [],
  );
  assert.deepEqual(
    await replay({ ...msg, sender: { agentId: "10002", role: 2 } }),
    [],
  );
});
test("chat URL is not a backend update; offline replies need no secondary provider", async () => {
  const input = { ...msg, content: "https://f-droid.org/F-Droid.apk" };
  assert.match((await replay(input))[0], /link in chat/);
  assert.match(
    (
      await replay(input, {}, async () => {
        throw Error("offline");
      })
    )[0],
    /downloadUrl/,
  );
});
