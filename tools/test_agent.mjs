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
const TOOLS = ["get_building", "show_sample", "draw_rooms", "change_numbers", "set_building", "set_view", "set_surface", "furnish", "take_to", "undo"];
// of the front agent; the drawings specialist has website_get_reading alone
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
    getReading: note("getReading", {
      on_screen: { from_a_drawing: true, to_check: 12, check_first: [{ floor: "Ground floor", what: "Inside wall", length_m: 4.2, why: "Two lines side by side" }] },
      upload_panel: { state: "reading", doing_now: "Step 3", spent_usd: 0.4, warnings: ["The scale could not be measured reliably"], is_the_building_on_screen: false },
    }),
    showSample: note("showSample", { sample: "Studio" }),
    changeNumbers: note("changeNumbers", { levels: [{ height_m: 3.2 }] }),
    setBuilding: note("setBuilding", { building: { name: "Studio" } }),
    setView: note("setView", { view: { roof_on: false } }),
    setSurface: note("setSurface", { ok: true, side: "floor", surface: "Oak boards", rooms: ["201 Open office"] }),
    furnish: note("furnish", { ok: true, room: "201 Open office", thing: "Desk", done: 4, now: 4 }),
    takeTo: note("takeTo", { ok: true, to: "201 Open office", floor: "First floor", metres: 19 }),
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
  assert.deepEqual(stub.calls, [["getState", {}], ["setView", { roof: false }]]);
  assert.equal(model.results(1)[0].status, "succeeded");
  assert.equal(model.results(2).at(-1).status, "succeeded");
  assert.match(out.text, /roof is off/);
});

test("one changed number is sent alone, not the whole building", async () => {
  const stub = stubPage();
  globalThis.ModelShop = { page: stub.page };
  const changes = [{ at: "levels.0.height", to: 3.2 }];
  const model = new ScriptedModel([{ tool: "website_get_building", arguments: { numbers: true } }, { tool: "website_change_numbers", arguments: { changes } }, { text: "The ground floor is 3.20 m high." }]);
  const { ctx } = await setup(model);
  await runAgent(ctx, ctx.frontMan, "Make the ground floor 3.2 m high", null, []);
  assert.deepEqual(stub.calls, [["getState", { numbers: true }], ["changeNumbers", changes]]);
});

test("a question about the drawing goes to the drawings specialist, which only reads", async () => {
  const stub = stubPage();
  globalThis.ModelShop = { page: stub.page };
  const question = "What should I check first in this drawing?";
  const model = new ScriptedModel([
    { tool: "drawing_reader", arguments: { request: question } }, // the front agent hands over
    { tool: "website_get_reading" },                              // the specialist reads the page
    { text: "First the 4.20 m inside wall on the ground floor. 12 to check in all." },
    { text: "Start with the 4.20 m inside wall on the ground floor; 12 parts need a look." },
  ]);
  const { ctx } = await setup(model);
  const out = await runAgent(ctx, ctx.frontMan, question, null, []);
  assert.deepEqual(stub.calls, [["getReading"]]);
  const [front, specialist] = model.calls.map((c) => c.messages[0].content);
  assert.match(front, /call drawing_reader once/);
  assert.match(specialist, /drawings specialist/);
  assert.ok(model.calls[1].messages.some((m) => m.role === "user" && m.content.includes(question)), "the specialist did not get the question");
  const seen = model.results(2)[0].result; // progress, warnings and what to check first
  assert.equal(seen.upload_panel.state, "reading");
  assert.match(seen.upload_panel.warnings[0], /scale/);
  assert.equal(seen.on_screen.check_first[0].length_m, 4.2);
  assert.match(model.calls[3].messages.at(-1).content, /12 to check/, "the front agent did not get the specialist's answer");
  assert.match(out.text, /4\.20 m inside wall/);
  const size = specialist.length + JSON.stringify(model.calls[1].tools).length;
  assert.ok(size <= CALL_BUDGET, `the specialist's calls send ${size} characters, more than ${CALL_BUDGET}`);
});

test("asked to read a drawing, no agent has anything to start it with", async () => {
  const stub = stubPage();
  globalThis.ModelShop = { page: stub.page };
  const fetched = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("an action went to the network"); };
  try {
    const model = new ScriptedModel([
      { tool: "drawing_reader", arguments: { request: "Read all the floors now" } },
      { tool: "website_start_reading" }, // what a wrong model would try
      { text: "Only you can start it, with the Read button." },
      { text: "Only you can start it, with the Read button." },
    ]);
    const { ctx } = await setup(model);
    await runAgent(ctx, ctx.frontMan, "Read all the floors now", null, []);
    assert.deepEqual(stub.calls, []);
    assert.match(model.calls[2].messages.at(-1).content, /unknown tool/);
    for (const [i, call] of model.calls.entries()) { // the list of tools is the whole of what an agent can do, and the specialist can only read
      const names = call.tools.map((t) => t.function.name).filter((n) => n.startsWith("website_")).sort(), front = i === 0 || i === 3;
      assert.deepEqual(names, (front ? TOOLS : ["get_reading"]).map((n) => `website_${n}`).sort());
    }
    for (const i of [0, 1]) assert.match(model.calls[i].messages[0].content, /cannot[^.]*start/i);
  } finally { globalThis.fetch = fetched; }
});

test("arguments outside the schema never reach the page", async () => {
  const stub = stubPage();
  globalThis.ModelShop = { page: stub.page };
  const { ctx, tool } = await setup(new ScriptedModel([]));
  await assert.rejects(dispatchToolCall(ctx, tool("set_view"), { floors: 0 }, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("show_sample"), {}, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("set_surface"), { room: "201", side: "door", surface: "oak" }, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("furnish"), { room: "201", thing: "" }, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("take_to"), {}, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("change_numbers"), { changes: [{ at: "levels.0.height", to: "3.2" }] }, null, []), /(Invalid|Missing) arguments/);
  await assert.rejects(dispatchToolCall(ctx, tool("set_building"), { building: { name: "a house" } }, null, []), /(Invalid|Missing) arguments/);
  assert.deepEqual(stub.calls, []);
});

test("a thing of the visitor's own is waited for, and only then is it said to be done", async () => {
  const said = [], hear = globalThis.dispatchEvent;
  globalThis.dispatchEvent = (e) => said.push(e.detail);
  try {
    let open;
    globalThis.ModelShop = { page: { furnish: ({ thing }) => new Promise((done) => { open = () => done(thing === "my mug" ? { ok: true, thing, done: 2 } : { ok: false, reason: "no size" }); }) } };
    const { ctx, tool } = await setup(new ScriptedModel([]));
    for (const thing of ["my mug", "my lamp"]) {
      const receipt = dispatchToolCall(ctx, tool("furnish"), { room: "201", thing, count: 2 }, null, []);
      while (!open) await new Promise((r) => setTimeout(r));
      assert.equal(said.length, thing === "my mug" ? 0 : 1);
      open(); open = undefined;
      assert.equal((await receipt).result.ok, thing === "my mug");
    }
    assert.deepEqual(said, ["put 2 my mugs into 201"]);
  } finally { globalThis.dispatchEvent = hear; }
});

test("away from the Buildings page every action refuses with a reason", async () => {
  delete globalThis.ModelShop;
  const { ctx, tool } = await setup(new ScriptedModel([]));
  const receipt = await dispatchToolCall(ctx, tool("get_building"), {}, null, []);
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.result.ok, false);
  assert.match(receipt.result.reason, /Buildings page is not open/);
});

test("asked on another page, an action opens the Buildings page first and then does its work", async () => {
  delete globalThis.ModelShop;
  const { ctx, tool } = await setup(new ScriptedModel([])), heard = [];
  globalThis.dispatchEvent = (event) => {
    heard.push(event.type === "modelshop:done" ? event.detail : event.type);
    if (event.type !== "modelshop:open") return true;
    setTimeout(() => { globalThis.ModelShop = { page: { setView: () => ({ view: { roof_on: false } }) } }; }, 50); // the page comes a moment later
    return false; // the header took the call
  };
  try {
    const receipt = await dispatchToolCall(ctx, tool("set_view"), { roof: false }, null, []);
    assert.deepEqual(receipt.result, { view: { roof_on: false } });
    assert.deepEqual(heard, ["modelshop:open", "opened Buildings", "took the roof off"]);
  } finally { delete globalThis.dispatchEvent; delete globalThis.ModelShop; }
});
