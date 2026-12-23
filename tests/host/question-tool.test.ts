import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { startClaude } from "../fake-claude/host.ts";
import { codexHost } from "../fake-codex/host.ts";
import { Host, ROOT, idle, startHost } from "./harness.ts";
import { QUESTION_ENV, QUESTION_SERVER } from "../../host/question-bridge.ts";
import questionExtension from "../../extension/herdr-chat-question.ts";

const input = { questions: [
  { question: "Which format?", options: [{ label: "Text" }, { label: "JSON" }] },
  { question: "What title?" },
] };

function mcp(spec: { command: string; args: string[]; env: Record<string, string> }) {
  const p = spawn(spec.command, spec.args, { env: { ...process.env, ...spec.env }, stdio: ["pipe", "pipe", "ignore"] });
  const pending = new Map<number, (r: any) => void>();
  let id = 0;
  const lines = createInterface({ input: p.stdout });
  lines.on("line", (line) => {
    const r = JSON.parse(line);
    pending.get(r.id)?.(r);
    pending.delete(r.id);
  });
  const send = (method: string, params = {}) => new Promise<any>((resolve, reject) => {
    const n = ++id;
    const timer = setTimeout(() => { pending.delete(n); reject(new Error(`${method} timed out`)); }, 9000);
    pending.set(n, (r) => { clearTimeout(timer); if (r.error) reject(new Error(r.error.message)); else resolve(r.result); });
    p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
  });
  return { send, close: () => { p.stdin.end(); lines.close(); p.kill(); } };
}

test("Pi: an installed terminal-only ask_question does not collide with Chat UI during load or reload", (t) => {
  const oldHost = process.env.HERDR_CHAT_HOST;
  const oldUrl = process.env[QUESTION_ENV];
  process.env.HERDR_CHAT_HOST = "1";
  process.env[QUESTION_ENV] = "http://127.0.0.1:3/abc";
  t.after(() => {
    if (oldHost === undefined) delete process.env.HERDR_CHAT_HOST; else process.env.HERDR_CHAT_HOST = oldHost;
    if (oldUrl === undefined) delete process.env[QUESTION_ENV]; else process.env[QUESTION_ENV] = oldUrl;
  });
  const tools: { name: string; sourceInfo?: { path: string } }[] = [
    { name: "ask_question", sourceInfo: { path: "C:\\node_modules\\@henryqw\\pi-ask-question\\extensions\\ask-question.ts" } },
    { name: "read" },
  ];
  let active = ["ask_question", "read"];
  const hooks: ((event: unknown, ctx: { mode: string }) => void)[] = [];
  questionExtension({
    on: (_event, fn) => { hooks.push(fn as typeof hooks[number]); }, getAllTools: () => tools,
    getActiveTools: () => active, setActiveTools: (names) => { active = names; },
    registerTool: (def) => {
      const tool = def as typeof tools[number];
      assert.ok(!tools.some((t) => t.name === tool.name), `${tool.name} conflicts`);
      tools.push(tool);
      active.push(tool.name);
    },
  });
  hooks[0]!(null, { mode: "tui" });
  assert.deepEqual(active, ["ask_question", "read"], "don't change the terminal tool");
  hooks[0]!(null, { mode: "rpc" });
  hooks[0]!(null, { mode: "rpc" });
  assert.deepEqual(tools.map((tool) => tool.name), ["ask_question", "read", "herdr_ask_question"]);
  assert.deepEqual(active, ["read", "herdr_ask_question"]);
});

test("Pi: ask_question while a turn is running, answer choices and free text without sending a prompt", async () => {
  const h = await startHost({ name: "pi-question-bridge", scenario: { default: [{ askQuestion: input }] } });
  try {
    const c = h.client;
    await c.waitFor(idle, 10000);
    await c.req("send", { text: "Please ask" });
    await c.waitFor((x) => x.state.dialog?.method === "questions", 5000);
    const d = c.state.dialog;
    assert.deepEqual(d.questions.map((q: any) => [q.id, q.question]), [["q1", "Which format?"], ["q2", "What title?"]]);
    await c.req("dialog_answer", { dialog: d.id, answers: { q1: "JSON", q2: "My report" } });
    await c.waitFor((x) => idle(x) && x.items.some((i) => i.kind === "assistant" && i.text.includes("My report")), 5000);
    assert.equal(c.state.dialog, null);
    assert.equal(h.piCommands().filter((r) => r.type === "prompt").length, 1);
  } finally { await h.stop(); }
});

async function checkTool(h: Host, spec: Parameters<typeof mcp>[0]) {
  const p = mcp(spec);
  try {
    const c = h.client;
    await c.waitFor(idle, 10000);
    const url = spec.env[QUESTION_ENV]!;
    const no = await fetch(url, { method: "POST", headers: { origin: "http://example.test", "content-type": "application/json" }, body: "{}" });
    assert.equal(no.status, 404, "a browser cannot open a question");
    assert.deepEqual((await p.send("initialize", { protocolVersion: "2025-03-26" })).capabilities.tools, {});
    assert.deepEqual((await p.send("tools/list")).tools.map((t: any) => t.name), ["ask_question"]);
    const pending = p.send("tools/call", { name: "ask_question", arguments: input });
    // Observe errors even if the assertion below fails before we await pending.
    void pending.catch(() => {});
    await c.waitFor((x) => x.state.dialog?.method === "questions", 5000);
    const d = c.state.dialog;
    await c.req("dialog_answer", { dialog: d.id, cancelled: true });
    assert.match((await pending).content[0].text, /dismissed/);
    await c.waitFor((x) => x.state.dialog === null, 2000);
  } finally { p.close(); await h.stop(); }
}

test("Claude Code: an additional stdio MCP server can ask and be dismissed", async () => {
  const h = await startClaude({ name: "claude-question-bridge" });
  const argv: string[] = h.inputs()[0].argv;
  const config = JSON.parse(readFileSync(argv[argv.indexOf("--mcp-config") + 1]!, "utf8"));
  await checkTool(h, config.mcpServers[QUESTION_SERVER]);
});

test("Codex: per-process MCP configuration supplies a question tool without changing collaboration mode", async () => {
  const h = await codexHost({ name: "codex-question-bridge" });
  const argv: string[] = h.codexMessages()[0].argv;
  const cfg = (key: string) => JSON.parse(argv.find((a) => a.startsWith(`mcp_servers.${QUESTION_SERVER}.${key}=`))!.split("=").slice(1).join("="));
  await checkTool(h, { command: cfg("command"), args: cfg("args"), env: { [QUESTION_ENV]: cfg(`env.${QUESTION_ENV}`) } });
});

test("Devin (ACP): session MCP spec supplies the same question form", async () => {
  const h = new Host({ name: "devin-question-bridge", provider: "devin", agent: join(ROOT, "tests/fake-devin/fake-devin.mjs") });
  const log = join(h.dir, "devin-questions.jsonl");
  h.opts.env = { HOME: h.dir, FAKE_DEVIN_LOG: log };
  await h.start();
  const m = readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.method === "session/new");
  const spec = m.params.mcpServers.find((s: any) => s.name === QUESTION_SERVER);
  await checkTool(h, { ...spec, env: Object.fromEntries(spec.env.map((x: any) => [x.name, x.value])) });
});
