// Checks that the assistant's network, manifest and actions (public/) work together, with the real browser
// runtime and a scripted model in place of an LLM, so nothing is sent anywhere and nothing is paid for.
// Run: node --test tools/test_agent.mjs   (after building the network; see public/model_shop.hocon)
// The page object itself (app/buildings/page.tsx) is checked by app/buildings/page.test.tsx.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../public/runtime/actions.js";
import { AgentNetwork } from "../public/runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../public/runtime/runner.js";
import { TraceBus } from "../public/runtime/trace.js";
import { registerActions } from "../public/site-actions.js";

const BASE = "http://127.0.0.1:8080";
const NETWORK = "model_shop";
const TOOLS = ["get_building", "show_sample", "set_building", "set_view", "undo"];
const CALL_BUDGET = 16000; // most characters of system prompt plus tool definitions per model call (the skill's limit)
const json = async (name) => JSON.parse(await readFile(new URL(`../public/${name}`, import.meta.url), "utf8"));

/** Replays tool calls and a last answer, and keeps what the runtime sent on each call. */
class ScriptedModel {
  constructor(steps) { this.steps = steps; this.calls = []; }
  async chat(request) {
    this.calls.push({ tools: [...(request.tools ?? [])], messages: [...(request.messages ?? [])] });
    const step = this.steps[this.calls.length - 1];
    if (!step) throw new Error("The scripted model ran out of steps.");
    return step.tool
      ? { content: "", toolCalls: [{ id: `call-${this.calls.length}`, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.arguments ?? {}) } }] }
      : { content: step.text, toolCalls: [] };
  }
  results(i) { return this.calls[i].messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content)); }
}

/** A stand-in for the Buildings page's object that records every call. */
function stubPage() {
  const calls = [];
  const note = (name, answer) => (...args) => { calls.push([name, ...args]); return answer; };
  return { calls, page: {
    getState: note("getState", { building: { name: "Studio" }, view: { roof_on: true, floors_shown: 1, floors: 1 } }),
    showSample: note("showSample", { sample: "Studio" }),
    setBuilding: note("setBuilding", { building: { name: "Studio" } }),
    setView: note("setView", { view: { roof_on: false } }),
    undo: note("undo", { ok: false, reason: "nothing to undo" }),
  } };
}

async function setup(model) {
  const network = new AgentNetwork(await json(`${NETWORK}.network.json`), NETWORK);
  const registry = new ActionRegistry();
  await registerActions({ register: registry.register.bind(registry, { base: BASE, network: NETWORK }) });
  const ctx = {
    network, manifest: await json("agent-manifest.json"), actions: registry, baseOrigin: BASE, displayOrigin: new URL(BASE).host,
    trace: new TraceBus(), isTop: true, frontMan: network.findFrontMan(), history: [], llm: model, confirmWebsiteActions: async () => true,
  };
  const table = await buildToolTable(ctx, network.getAgentSpec(ctx.frontMan), [], null);
  return { ctx, tool: (name) => table.toolByName.get(`website_${name}`) };
}

test("the front agent gets every page action, within the per-call size budget", async () => {
  const stub = stubPage();
  globalThis.ModelShop = { page: stub.page };
  const model = new ScriptedModel([{ text: "Hello." }]);
  const { ctx } = await setup(model);
  await runAgent(ctx, ctx.frontMan, "What can you do?", null, []);
  const offered = model.calls[0].tools.map((t) => t.function.name);
  for (const name of TOOLS) assert.ok(offered.includes(`website_${name}`), `website_${name} is not offered`);
  const size = model.calls[0].messages[0].content.length + JSON.stringify(model.calls[0].tools).length;
  assert.ok(size <= CALL_BUDGET, `each model call sends ${size} characters, more than ${CALL_BUDGET}`);
});

test("a turn reads the building, lifts the roof, and the page gets exactly that", async () => {
  const stub = stubPage();
  globalThis.ModelShop = { page: stub.page };
  const model = new ScriptedModel([
    { tool: "website_get_building" },
    { tool: "website_set_view", arguments: { roof: false } },
    { text: "The roof is off." },
  ]);
  const { ctx } = await setup(model);
  const out = await runAgent(ctx, ctx.frontMan, "Lift the roof", null, []);
  assert.deepEqual(stub.calls, [["getState"], ["setView", { roof: false }]]);
  assert.equal(model.results(1)[0].status, "succeeded");
  assert.equal(model.results(2).at(-1).status, "succeeded");
  assert.match(out.text, /roof is off/);
});

test("arguments outside the schema never reach the page", async () => {
  const stub = stubPage();
  globalThis.ModelShop = { page: stub.page };
  const { ctx, tool } = await setup(new ScriptedModel([]));
  await assert.rejects(dispatchToolCall(ctx, tool("set_view"), { floors: 0 }, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("show_sample"), {}, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("set_building"), { building: { name: "a house" } }, null, []), /(Invalid|Missing) arguments/);
  assert.deepEqual(stub.calls, []);
});

test("away from the Buildings page every action refuses with a reason", async () => {
  delete globalThis.ModelShop;
  const { ctx, tool } = await setup(new ScriptedModel([]));
  const receipt = await dispatchToolCall(ctx, tool("get_building"), {}, null, []);
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.ok, false);
  assert.match(receipt.result.reason, /Buildings page is not open/);
});
