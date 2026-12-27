import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DraftJournal } from "../herdr-app/mods/chat/drafts.js";
import { fitQuota, quotaWindows } from "../herdr-app/mods/chat/quota.js";
import { claudeUsageLimits, limitsOf } from "../host/providers/claude/mapper.ts";
import { piModelEffortLevels } from "../host/providers/pi/adapter.ts";
import { codexWindows } from "../extension/herdr-chat-quota.ts";
import { QuotaRefresh } from "../extension/quota-refresh.ts";
import { deploy } from "../install/deploy.ts";
import { bindExit } from "../install/keys.ts";
import { patchLayout, restoreLayout } from "../install/layout.ts";
import { chatNewMenu, chatTabs } from "../install/mods.ts";
import { showChat, shelved, switchPane, tuiRuns } from "../bin/terminal-pane.mjs";
import { shellCommand } from "../bin/shell-chat.mjs";
import { configure, editProfile, startupFiles } from "../install/shell-profile.ts";
import { returnShellTarget } from "../herdr-app/mods/chat/shell-target.js";

const storage = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
};

test("hot reload restores the last edit from two independent conversations", () => {
  const disk = storage();
  const a = new DraftJournal(disk, "c-a"), b = new DraftJournal(disk, "c-b");
  a.save({ text: "abc" });
  b.save({ text: "unsent in the other tab" });
  const draft = {
    text: "Open /skill:test\nAnother line é 👋  ", images: [{ path: "C:/a file.png", label: "Pasted image" }],
    tokens: [{ range: { start: 5, end: 16 }, token: { id: "skill:test", text: "/skill:test" } }],
  };
  a.save(draft); // no timer, close or final blur between the keystroke and reload
  for (let reload = 0; reload < 2; ++reload) {
    assert.deepEqual(new DraftJournal(disk, "c-a").recover(), { ...draft, interrupted: false });
    assert.equal(new DraftJournal(disk, "c-b").recover().text, "unsent in the other tab");
  }
  a.save({ text: "" });
  assert.equal(new DraftJournal(disk, "c-a").recover().text, "");
  assert.equal(new DraftJournal(disk, "c-b").recover().text, "unsent in the other tab");
});

test("restore an unacknowledged send without erasing newer typing or double-restoring", () => {
  const disk = storage();
  const old = new DraftJournal(disk, "c-a");
  old.sending("queued", { text: "Waiting for agent  ", images: [{ path: "/tmp/file.png" }] });
  old.sending("ok", { text: "Delivered" });
  old.save({ text: "new text" });
  old.sent("ok");
  const first = new DraftJournal(disk, "c-a").recover();
  assert.equal(first.text, "new text\n\nWaiting for agent  ");
  assert.equal(first.images.length, 1);
  assert.ok(first.interrupted);
  old.sent("queued"); // a late callback must not remove the restored text
  assert.deepEqual(new DraftJournal(disk, "c-a").recover(), { ...first, interrupted: false });
});

test("quota bars use live Claude and Pi numbers, including fractional depletion", () => {
  const model = { provider: "openai-codex", id: "sample" };
  const capturedAt = Date.now();
  const state = { model, statuses: [] };
  const publish = (v, usedPercent, modelId = model.id) => {
    const windows = [300, 10080].map((windowMinutes) => ({ usedPercent, windowMinutes }));
    state.statuses.unshift({ key: `herdr-chat.subscription.v${v}`, spans: [{ text: JSON.stringify({ ...model, model: modelId, capturedAt, windows }) }] });
  };
  publish(1, 30);
  publish(2, 40.3);
  let shown = fitQuota(quotaWindows(state, "pi", capturedAt), 400).shown;
  assert.deepEqual(shown.map((w) => [w.label, w.remainingPercent]), [["5h", 59.7], ["week", 59.7]]);
  publish(2, 40.5);
  shown = fitQuota(quotaWindows(state, "pi", capturedAt + 1000), 400).shown;
  assert.equal(shown[0].remainingPercent, 59.5);
  assert.deepEqual(quotaWindows({ ...state, model: { ...model, id: "other" } }, "pi", capturedAt), []);
  assert.deepEqual(quotaWindows(state, "pi", capturedAt + 660_000), []);
  const limits = claudeUsageLimits({ rate_limits_available: true, rate_limits: { five_hour: { utilization: 50, utilization_precise: 50.7 } } });
  assert.equal(quotaWindows({ limits }, "claude", capturedAt)[0].remainingPercent, 49.3);
  const pushed = limitsOf({ unifiedWindows: { five_hour: { utilization: 0.51 } } });
  assert.equal(quotaWindows({ limits: pushed }, "claude", capturedAt)[0].remainingPercent, 49);
  assert.deepEqual(quotaWindows({}, "devin", capturedAt), []);
});

test("Pi uses selected Codex model's subscription bucket and supported effort levels", () => {
  const windows = codexWindows({ rate_limit: { primary_window: { used_percent: 1 } }, additional_rate_limits: [
    { metered_feature: "codex_spark", rate_limit: { primary_window: { used_percent: 2.5, reset_after_seconds: 10 } } },
  ] }, { id: "gpt-codex-spark" }, 2000);
  assert.deepEqual(windows, [{ usedPercent: 2.5, windowMinutes: 300, resetsAt: 12000 }]);
  assert.ok(piModelEffortLevels({ reasoning: true, thinkingLevelMap: { max: 42 } }).includes("max"));
  assert.ok(!piModelEffortLevels({ reasoning: true, thinkingLevelMap: { xhigh: null } }).includes("xhigh"));
  assert.deepEqual(piModelEffortLevels({ reasoning: false }), []);
});

test("quota fallback coalesces activity, polls before idle interval, and stops", async () => {
  const { setTimeout: sleep } = await import("node:timers/promises");
  let n = 0, inflight = 0;
  let twice;
  const polled = new Promise((resolve) => { twice = resolve; });
  const refresh = new QuotaRefresh(async () => {
    assert.equal(inflight++, 0);
    ++n;
    if (n === 2) twice();
    await sleep(10);
    --inflight;
  }, 30, 10_000);
  const watchdog = setTimeout(() => twice(), 1000);
  try {
    refresh.activity(true);
    for (let i = 0; i < 20; i++) refresh.request();
    await polled;
    assert.equal(n, 2);
    refresh.stop();
    await sleep(70);
    assert.equal(n, 2);
  } finally { clearTimeout(watchdog); refresh.stop(); }
});

test("deploy replaces mod code in place but leaves Herdr-generated and personal files alone", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "herdr-chat-ui-test-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const source = join(root, "source"), target = join(root, "target");
  await mkdir(source); await mkdir(target);
  await writeFile(join(source, "main.js"), "new");
  await writeFile(join(target, "main.js"), "old");
  await writeFile(join(target, "jsconfig.json"), "generated");
  deploy(source, target);
  assert.equal(await readFile(join(target, "main.js"), "utf8"), "new");
  assert.equal(await readFile(join(target, "jsconfig.json"), "utf8"), "generated");
});

test("Ctrl+D is a chat-only install binding, can be disabled, and never overrides a user's binding", () => {
  const keys = { global: {}, terminal: { "ctrl-d": "terminal" } };
  const original = structuredClone(keys);
  const record = bindExit(keys, {}, {});
  assert.equal(keys["mod:chat"]["ctrl-d"], "chat.exit-focused");
  assert.deepEqual(keys.global, original.global);
  assert.deepEqual(keys.terminal, original.terminal);
  bindExit(keys, record, { exitChat: null });
  assert.deepEqual(keys, original);
  keys["mod:chat"] = { "ctrl-d": { command: "pane.focus", args: { pane: "p-example" } } };
  const custom = structuredClone(keys);
  assert.deepEqual(bindExit(keys, {}, {}), {});
  assert.deepEqual(keys, custom);
});

test("install enables direct chat in supported shipped tab bars, leaves custom tabs and undoes the changes", () => {
  const layout = { type: "row", children: ["sheet-tabs", "tabs", "my-tabs"].map((mod) => ({ content: { mod, props: { keep: true } } })) };
  const original = structuredClone(layout);
  const r = patchLayout(layout, { agents: false, menu: false, commands: true, tabs: { "chat-sheet-tabs": true } });
  assert.equal(r.tabsChanged, true);
  assert.deepEqual(layout.children.map((x) => x.content.mod), ["chat-sheet-tabs", "tabs", "my-tabs"]);
  assert.equal(restoreLayout(layout, undefined, r.floatingAdded), true);
  assert.deepEqual(layout, original);
  assert.equal(chatTabs("tabs", { "main.js": "// newer tabs" }).ok, false);
  const source = 'const startAgent = agent => run("tab.new", { space: space?.id, argv: agent.run });';
  const menu = chatNewMenu({ "main.js": source });
  assert.equal(menu.ok, true);
  const patched = menu.files["main.js"].replace(/^import .* from "herdr";$/m, "");
  const call = new Function("space", "run", "agent", "herdrChatShared", `${patched}\nstartAgent(agent);`);
  const pi = { key: "pi", run: ["pi"] };
  const cli = { key: "else", run: ["something"] };
  const results = [];
  const run = (...args) => results.push(args);
  const unset = () => undefined;
  call({ id: "local" }, run, pi, unset);
  call({ id: "local" }, run, pi, (key) => key === "herdr-chat.launch-mode" ? "terminal" : undefined);
  call({ id: "remote", machine: "remote" }, run, pi, unset);
  call({ id: "local" }, run, cli, unset);
  assert.deepEqual(results, [["new-chat.pi"], ["tab.new", { space: "local", argv: pi.run }],
    ["tab.new", { space: "remote", argv: pi.run }], ["tab.new", { space: "local", argv: cli.run }]]);
});

test("macOS profile install appends one scoped hook and uninstall restores the user's file", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "herdr-chat-shell-profile-"));
  t.after(() => rm(home, { force: true, recursive: true }));
  const zdotdir = join(home, "zsh config");
  await mkdir(zdotdir);
  const profile = join(zdotdir, ".zshrc");
  const before = "# Keep this comment\nalias x='example'";
  await writeFile(profile, before, { mode: 0o600 });
  const options = { home, zdotdir, shell: "/bin/zsh" };
  assert.deepEqual(startupFiles(options), [profile]);
  assert.match(configure(options, true)[0], /configured; open a new Herdr terminal/);
  const installed = await readFile(profile, "utf8");
  assert.ok(installed.startsWith(before));
  assert.equal(installed.match(/>>> Herdr Chat UI >>>/g).length, 1);
  assert.match(configure(options, true)[0], /already configured/);
  assert.equal(await readFile(profile, "utf8"), installed);
  assert.match(installed, /XDG_CONFIG_HOME/);
  const old = installed.replaceAll('${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app', '$HOME/.config/herdr-app');
  assert.equal(editProfile(old, true), installed, "upgrade the stock loader without duplicating the block");
  assert.equal(editProfile(old, false), before, "uninstall also removes the older unedited loader");
  if (process.platform !== "win32") assert.equal((await stat(profile)).mode & 0o777, 0o600);
  configure(options, false);
  assert.equal(await readFile(profile, "utf8"), before);
  assert.throws(() => editProfile("# >>> Herdr Chat UI >>>\necho custom", false), /was edited/);
});

test("return to shell never chooses a terminal still running an agent", () => {
  const leaf = (id, terminal, hidden = false) => ({ id, hidden, content: { terminal } });
  const tabs = [
    { id: "first", root: leaf("old-shell", "t1") },
    { id: "tui", root: leaf("previous-agent", "t2") },
    { id: "chat", root: { children: [leaf("other-agent", "t3"), leaf("hidden-shell", "t4", true)] } },
  ];
  const terminal = (address, program, extra) => ({ address, program, state: "live", ...extra });
  const terminals = [terminal("t1", { shell: true }), terminal("t2", { agent: true }, { status: "idle" }),
    terminal("t3", { shell: true }, { status: "idle" }), terminal("t4", { shell: true })];
  const opts = { tab: "chat", origin: "previous-agent" };
  assert.deepEqual(returnShellTarget(tabs, terminals, opts), { tab: "first", pane: "old-shell" });
  assert.equal(returnShellTarget(tabs, terminals.slice(1), opts), null, "open a new shell instead of returning to a TUI");
});

test("shell launch requires a local terminal and controller, and keeps the encoded cwd", () => {
  const status = { floats: { "new-chat-commands": {} } };
  const cwd = join(tmpdir(), "project A: café");
  assert.equal(shellCommand("pi", "t12", cwd, status), `new-chat.shell-live:pi:t12:${encodeURIComponent(cwd)}`);
  assert.equal(shellCommand("pi", "t12", cwd, status, "terminal"), null);
  assert.equal(shellCommand("pi", "t12", cwd, status, "chat"), `new-chat.shell-live:pi:t12:${encodeURIComponent(cwd)}`);
  assert.equal(shellCommand("pi", "remote/t12", cwd, status), null);
  assert.equal(shellCommand("pi", "t12", cwd, {}), null);
});

test("in-place shell handoff keeps the pane and Windows cwd, and returns to the same shell", () => {
  const pane = { id: "p1", type: "block", size: { weight: 2 }, content: { terminal: "t1" } };
  const tab = { id: "tab", root: pane };
  const doc = { spaces: [{ id: "space", tabs: [tab] }] };
  const cwd = "C:\\Users\\Example Name\\repo";
  switchPane(doc, { action: "open", tab: "tab", pane: "p1", terminal: "t1", provider: "devin", cwd });
  assert.equal(pane.content.props.cwd, cwd);
  assert.equal(tab.root.children[1].hidden, true);
  switchPane(doc, { action: "return", tab: "tab", pane: "p1", chat: pane.content.props.chat });
  assert.deepEqual(pane.content, { terminal: "t1" });
  assert.deepEqual(pane.size, { weight: 2 });
  assert.equal(tab.root.children.length, 1);
});

test("a chat's pane becomes the agent's terminal UI and the chat again, in the same place", () => {
  const chat = { mod: "chat", props: { chat: "c-1", provider: "claude", shellReturn: { terminal: "t1", shelf: "p9" } } };
  const make = () => ({ spaces: [{ id: "space", tabs: [{ id: "tab", root: { id: "root", type: "row", children: [
    { id: "p1", type: "block", size: { weight: 3 }, content: structuredClone(chat) },
    { id: "p2", type: "block", size: { weight: 1 }, content: { terminal: "t2" } },
    { id: "host", type: "block", hidden: true, content: { terminal: "t3" } },
  ] } }] }] });
  const open = (doc) => switchPane(doc, { action: "tui", tab: "tab", pane: "p1", chat: "c-1", terminal: "t7", argv: ["claude"] });
  const visible = (n) => n.hidden ? [] : n.children ? n.children.flatMap(visible) : [[n.id, n.content.terminal ?? n.content.mod]];

  const doc = make(), root = doc.spaces[0].tabs[0].root;
  open(doc);
  assert.deepEqual(visible(root), [["p1", "t7"], ["p2", "t2"]], "the terminal UI has the chat's pane");
  assert.deepEqual(root.children[0].size, { weight: 3 });
  assert.deepEqual(shelved(doc).map(({ chat, terminal, argv }) => [chat, terminal, argv]), [["c-1", "t7", ["claude"]]]);
  assert.deepEqual(showChat(doc, shelved(doc)[0]), { chat: "c-1", terminal: "t7", tab: "tab", pane: "p1" });
  assert.deepEqual(doc, make(), "back exactly as it was");

  // The terminal UI ended by itself: Herdr has removed its pane.
  const ended = make(), box = () => ended.spaces[0].tabs[0].root.children[0];
  open(ended);
  box().children = box().children.filter((n) => n.hidden);
  showChat(ended, shelved(ended)[0]);
  assert.deepEqual(ended, make());

  // The person split the terminal UI's pane meanwhile: the new pane stays.
  const split = make();
  open(split);
  split.spaces[0].tabs[0].root.children[0].children.push({ id: "p5", type: "block", content: { terminal: "t8" } });
  showChat(split, shelved(split)[0]);
  assert.deepEqual(visible(split.spaces[0].tabs[0].root), [["p1", "chat"], ["p5", "t8"], ["p2", "t2"]]);

  assert.throws(() => switchPane(make(), { action: "tui", tab: "tab", pane: "p2", chat: "c-1", terminal: "t7" }), /no longer shows the chat/);
});

test("a shell restored at the terminal UI's address after a core restart isn't the terminal UI", () => {
  const argv = ["claude", "--resume", "id"];
  assert.equal(tuiRuns({ state: "live", argv }, argv), true);
  assert.equal(tuiRuns({ state: "live", argv: ["/bin/zsh", "-l"] }, argv), false);
  assert.equal(tuiRuns({ state: "live", argv: ["bash", "my-claude"] }, ["bash", "my-claude"]), true, "the person's own `tui` program can be a script");
  assert.equal(tuiRuns({ state: "finished", argv }, argv), false);
  assert.equal(tuiRuns(undefined, argv), false);
});
