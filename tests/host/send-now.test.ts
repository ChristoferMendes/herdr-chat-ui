// A message sent at any moment while the agent works, through the real host: it reaches the agent as soon as the
// agent can read it, without losing the work (Claude Code moves its command to the background, Devin and omp take
// messages mid-run), and `mode: "now"` / `queue_now` interrupt the run for it, on every agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { Host, ROOT, idle, sleep, startHost } from "./harness.ts";
import { startClaude } from "../fake-claude/host.ts";
import { codexHost } from "../fake-codex/host.ts";
import { devinHost } from "../fake-devin/host.ts";

const LONG = {
  prompts: [{
    match: "^long", once: false,
    steps: [
      { assistant: { text: "Running the long build.", tools: [{ name: "bash", args: { command: "make build" } }] } },
      { tool: { name: "bash", until: "abort", every: 100, tick: "compiling unit {n}\n" } },
      { assistant: { text: "unreachable" } },
    ],
  }],
};
const running = (x: any) => x.items.some((i: any) => i.kind === "tool" && i.status === "running");
const said = (re: RegExp) => (x: any) => x.items.some((i: any) => i.kind === "assistant" && re.test(i.text) && !i.streaming);
const answered = (re: RegExp) => (x: any) => idle(x) && said(re)(x);
const users = (c: any) => c.items.filter((i: any) => i.kind === "user").map((i: any) => i.text);
const notices = (c: any) => c.items.filter((i: any) => i.kind === "notice" && i.level !== "info").map((i: any) => i.text);
const states = (h: Host) => h.statuses.map((s) => s.replace(/\(.*/, "")).filter((s, i, a) => s !== a[i - 1]);
const EMPTY = { steering: [], followUp: [] };

async function pi(name: string): Promise<Host> {
  const h = await startHost({ name, scenario: LONG, speed: 1 });
  await h.client.waitFor(idle, 10_000);
  await h.client.req("send", { text: "long build" });
  await h.client.waitFor(running, 5000, "tool running");
  return h;
}

test("now (pi): the run is interrupted for it, with the steers not read yet before it; the follow-ups wait for its run", async () => {
  const h = await pi("now-pi");
  try {
    const c = h.client;
    await c.req("send", { text: "use port 8080" });
    await c.req("send", { text: "then deploy", mode: "followUp" });
    await c.waitFor((x) => x.state.queue.steering.length === 1 && x.state.queue.followUp.length === 1, 2000, "one in each lane");
    assert.equal((await c.req("send", { text: "what are you doing?", mode: "now" })).disposition, "queued");
    await c.waitFor(answered(/^ok: then deploy/), 10_000, "both answered");
    assert.deepEqual(users(c), ["long build", "use port 8080\n\nwhat are you doing?", "then deploy"], "each once, in order");
    assert.ok(said(/^ok: use port 8080\n\nwhat are you doing\?/)(c));
    assert.equal(c.items.find((i: any) => i.kind === "tool").status, "error", "the command was stopped");
    assert.deepEqual(c.state.queue, EMPTY);
    assert.equal(c.state.editorText ?? null, null, "nothing came back to the composer");
    assert.deepEqual(notices(c), []);
    await h.waitStatus(/^done/);
    assert.deepEqual(states(h), ["idle", "working", "done"], "one stretch of work, no idle in between");
    h.artifact("now-pi");
  } finally {
    await h.stop();
  }
});

test("queue_now (pi): Send now on a waiting steer, then on a held follow-up", async () => {
  const h = await pi("now-row");
  try {
    const c = h.client;
    await c.req("send", { text: "long, but first this" });
    await c.waitFor((x) => x.state.queue.steering.length === 1, 2000, "steer waiting");
    await c.req("queue_now", { message: c.state.queue.steeringIds[0] });
    await c.waitFor((x) => users(x).includes("long, but first this") && x.items.filter((i: any) => i.kind === "tool").length === 2 && running(x), 8000, "it started a new run");
    await c.req("send", { text: "after all", mode: "followUp" });
    await c.waitFor((x) => x.state.queue.followUp.length === 1, 2000, "held");
    const id = c.state.queue.followUpIds[0];
    await c.req("queue_now", { message: id });
    await c.waitFor(answered(/^ok: after all/), 8000, "answered");
    assert.deepEqual(users(c), ["long build", "long, but first this", "after all"]);
    await assert.rejects(c.req("queue_now", { message: id }), /no longer queued/);
    // With the agent idle, now is just a send.
    await c.req("send", { text: "hello", mode: "now" });
    await c.waitFor(answered(/^ok: hello/), 5000);
  } finally {
    await h.stop();
  }
});

test("now (pi): a subagent's report never interrupts, and isn't lost when the person does", async () => {
  const h = await pi("now-report");
  try {
    const c = h.client;
    await c.req("send", { text: "tests are green", mode: "now", from: "t7 review", source: "external" });
    await c.waitFor((x) => x.state.queue.steering.length === 1, 2000, "it waits as a steer");
    await sleep(300);
    assert.ok(running(c), "the command goes on");
    await c.req("send", { text: "stop, look at this", mode: "now" });
    await c.waitFor(answered(/^ok: tests are green/), 10_000, "the report is read after");
    const seen = c.items.filter((i: any) => i.kind === "user").map((i: any) => [i.text, i.from ?? null]);
    assert.deepEqual(seen, [["long build", null], ["stop, look at this", null], ["tests are green", "t7 review"]]);
  } finally {
    await h.stop();
  }
});

const build = (n: number) => ({ tool: "Bash", ask: false, input: { command: "make build", description: "Build" }, task: { lines: Array.from({ length: n }, (_, i) => `compiling unit ${i + 1}`), everyMs: 400 } });

test("claude: a message mid-command is read at once: the command goes on in the background, nothing is stopped", async () => {
  const h = await startClaude({ name: "now-claude-bg", speed: 1, scenario: { turns: [{ match: "Build", steps: [build(20), { text: "Read: {steers}" }] }] } });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: "Build it" });
    await c.waitFor((x) => x.items.some((i: any) => i.kind === "tool" && /unit 2/.test(i.output)), 8000, "building");
    // A report from a subagent waits for the command, as before.
    await c.req("send", { text: "report", from: "t7 review", source: "external" });
    await sleep(600);
    assert.equal(h.controls("background_tasks").length, 0);
    const t0 = Date.now();
    await c.req("send", { text: "use port 8080" });
    await c.waitFor(said(/^Read: .*use port 8080/s), 5000, "read");
    assert.ok(Date.now() - t0 < 3000, `read after ${Date.now() - t0} ms: the command had 6 s to go`);
    assert.equal(c.items.find((i: any) => i.kind === "tool").status, "done");
    assert.equal(h.controls("interrupt").length, 0);
    assert.equal(h.controls("background_tasks").length, 1);
    await c.waitFor(idle, 5000);
    assert.deepEqual(c.state.queue, EMPTY);
    h.artifact("now-claude-background");
  } finally {
    await h.stop();
  }
});

test("now (claude): interrupts the command and is answered", async () => {
  const h = await startClaude({ name: "now-claude", speed: 1, scenario: { turns: [{ match: "Build", once: false, steps: [build(40), { text: "Built." }] }] } });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: "Build it" });
    await c.waitFor(running, 5000, "building");
    await c.req("send", { text: "what is this?", mode: "now" });
    await c.waitFor(answered(/^ok: what is this\?/), 8000, "answered");
    assert.equal(h.controls("interrupt").length, 1);
    assert.deepEqual(users(c), ["Build it", "what is this?"]);
    assert.deepEqual(notices(c), []);
    assert.ok(!said(/^Built/)(c));
  } finally {
    await h.stop();
  }
});

test("now (claude): asked while a slow stop is on, it shows as on its way, and Esc gives it back unsent", async () => {
  const h = await startClaude({ name: "now-claude-esc", speed: 1, scenario: { ignoreInterrupt: true, turns: [{ match: "Build", steps: [build(6), { text: "Built." }] }] } });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: "Build it" });
    await c.waitFor(running, 5000, "building");
    await c.req("send", { text: "one", mode: "now" });
    await c.req("send", { text: "two" });
    await c.waitFor((x) => x.state.queue.now === "one\n\ntwo", 2000, "on its way, with what was sent after it");
    assert.deepEqual((await c.req("abort")).restored, ["one\n\ntwo"]);
    await c.waitFor(idle, 8000, "idle");
    await sleep(300);
    assert.deepEqual(users(c), ["Build it"]);
    assert.deepEqual(c.state.queue, EMPTY);
  } finally {
    await h.stop();
  }
});

test("now (codex): the turn is interrupted, and the steer Codex hadn't read goes with the message, once", async () => {
  const h = await codexHost({ name: "now-codex", scenario: { prompts: [{ match: "^build", steps: [{ command: "make build", output: ["compiling\n"], until: "interrupt" }, { text: "Built." }] }] } });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: "build it" });
    await c.waitFor(running, 5000, "building");
    await c.req("send", { text: "use port 8080" });
    await c.waitFor((x) => x.state.queue.steering.length === 1, 3000, "steer waiting");
    await c.req("send", { text: "and stop", mode: "now" });
    await c.waitFor((x) => idle(x) && users(x).length === 2, 10_000, "answered");
    assert.deepEqual(users(c), ["build it", "use port 8080\n\nand stop"]);
    assert.deepEqual(c.state.queue, EMPTY);
    assert.deepEqual(notices(c), []);
  } finally {
    await h.stop();
  }
});

test("devin: a message mid-run is a prompt beside the running one: answered at once below it, the command's result still lands on its card", async () => {
  const h = await devinHost({ name: "now-devin" });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: "build it" });
    await c.waitFor(running, 5000, "building");
    assert.equal((await c.req("send", { text: "use port 8080" })).disposition, "queued");
    await c.waitFor(answered(/Noted: use port 8080/), 5000, "answered");
    const seen = c.items.filter((i: any) => i.kind !== "notice").map((i: any) => (i.kind === "tool" ? "tool" : `${i.kind}:${i.text}`));
    assert.deepEqual(seen, ["user:build it", "assistant:Building.", "tool", "user:use port 8080", "assistant:Noted: use port 8080"]);
    assert.equal(h.requests("session/cancel").length, 0);
    await c.waitFor((x) => /built/.test(x.items.find((i: any) => i.kind === "tool").output), 3000, "the result, after the turn");
    assert.equal(c.items.filter((i: any) => i.kind === "tool").length, 1);
    assert.equal(c.items.find((i: any) => i.kind === "tool").status, "done");
    assert.deepEqual(notices(c), []);
    // Interrupted for one: the run stops, then it is answered.
    await c.req("send", { text: "slow one" });
    await c.waitFor((x) => x.state.phase === "working", 3000);
    await c.req("send", { text: "never mind", mode: "now" });
    await c.waitFor(answered(/Echo: never mind/), 5000, "answered");
    assert.equal(h.requests("session/cancel").length, 1);
  } finally {
    await h.stop();
  }
});

test("devin: a version that takes no prompt mid-run holds it until the run ends, and still takes one now", async () => {
  const h = await devinHost({ name: "now-devin-old", noMidTurn: true });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    assert.equal(c.state.capabilities.steer, false);
    await c.req("send", { text: "slow one" });
    await c.waitFor((x) => x.state.phase === "working", 3000);
    await c.req("send", { text: "first" });
    await c.waitFor((x) => x.state.queue.followUp.length === 1, 2000, "held");
    await c.req("queue_now", { message: c.state.queue.followUpIds[0] });
    await c.waitFor(answered(/Echo: first/), 5000, "answered now");
  } finally {
    await h.stop();
  }
});

test("omp: a message mid-run goes in through _session/steering; now interrupts", async () => {
  const fake = join(ROOT, "tests", "fake-omp", "fake-omp.mjs");
  chmodSync(fake, 0o755);
  const h = new Host({ name: "now-omp", provider: "omp", agent: fake });
  h.opts.env = { HOME: join(h.dir, "home"), PI_CODING_AGENT_DIR: "", XDG_DATA_HOME: "" };
  await h.start();
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    await c.req("send", { text: "WORK" });
    await c.waitFor(running, 5000, "working");
    await c.req("send", { text: "use port 8080" });
    await c.waitFor(answered(/^Read: use port 8080/), 5000, "read in the run");
    assert.deepEqual(users(c), ["WORK", "use port 8080"]);
    await c.req("send", { text: "WORK again" });
    await c.waitFor((x) => x.state.phase === "working" && users(x).length === 3, 5000, "working");
    await c.req("send", { text: "ECHO: stop", mode: "now" });
    await c.waitFor(answered(/^ok: stop/), 5000, "answered now");
    assert.deepEqual(notices(c), []);
  } finally {
    await h.stop();
  }
});
