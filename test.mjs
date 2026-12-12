import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRunner, ValidationError} from "./graph.mjs";

const run = createRunner();
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)));

test("preserves the original two-task API fixture", async () => {
  assert.deepEqual(await run(read("./public/sample.json")), read("./expected.json"));
});

test("retrieves exact source lines and sends missing evidence to review", async () => {
  const {results} = await run({tasks:["launch","cost"].map(query => ({kind:"evidence", query, text:"Build ready\nLaunch Friday"}))});
  assert.deepEqual(results[0].result, [{line:2, quote:"Launch Friday", score:1}]);
  assert.equal(results[1].accepted, false);
});

test("full 100-task queue completes", async () => {
  assert.equal((await run({tasks:Array(100).fill({kind:"sum", values:[]})})).results.length, 100);
});

test("invalid queues and tasks fail before execution", async () => {
  const bad = [[], Array(101).fill({}), [null], [{kind:"sum", values:[0.1]}], [{kind:"evidence", query:"", text:"x"}], [{kind:"words", text: 1}], [{kind:"summary", text:"   "}]];
  for (const tasks of bad) await assert.rejects(run({tasks}), ValidationError);
});

test("model-enabled and model-free paths", async () => {
  const payload = {tasks:[{kind:"summary", text:"A release shipped."}]};
  await assert.rejects(run(payload), /model-enabled/);
  assert.equal((await createRunner(async () => "A release shipped.")(payload)).results[0].accepted, true);
  assert.equal((await createRunner(async () => "x".repeat(1501))(payload)).results[0].accepted, false);
});

test("any changed summary needs human review, even if plausible", async () => {
  const task = {kind:"summary", text:"Maya owes $40 by Friday. Do not pay early."};
  for (const output of [" ", "Maya owes $40.", "Maya owes $400 by Friday. Do not pay early.",
    "Maya owes $40 by Friday. Pay early.", "Ben owes $40 by Friday.", "Maya owes $40 by Monday."]) {
    const {results} = await createRunner(async () => output)({tasks:[task]});
    assert.equal(results[0].accepted, false);
  }
});
