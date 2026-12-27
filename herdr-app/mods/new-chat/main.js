// new-chat: the "New chat with…" launcher, and the commands that open chats.
//
// As an overlay (`mod.open:new-chat`, the "open" key: cmd-i): the agents that are
// installed (Pi, Claude Code, Codex, Antigravity, omp, Devin: knownAgents; until it answers, its last
// answer, else every one), then Terminal. Agents open as chat or in their own terminal UI,
// according to the launch switch. The Terminal row always opens a plain shell. Keys:
// p / c / x / a / o / d / t pick (the launcher has no text field, so letters are always picks),
// 1–7 the rows as numbered on screen, ↑↓ move, Enter opens the selected one (the last
// choice, kept in <appHome>/data/herdr-chat/launcher.json), Esc closes. The dialog
// fits its rows. Its commands: `new-chat.pick:<id>` (a row on screen), `new-chat.enter`.
//
// As the layout's empty floating block (props {role: "commands"},
// install/layout.ts): always on screen at no size, so it takes the commands a
// key or another mod runs while no launcher is open:
// - `new-chat.open`: the launcher (as mod.open:new-chat; again: closes it);
// - `new-chat.pi`, `new-chat.claude`, `new-chat.codex`, `new-chat.agy`, `new-chat.omp`, `new-chat.devin`: start that agent in a new tab
//   (chat or terminal, according to the same switch); `new-chat.terminal`: a shell tab;
// - `new-chat.continue:<terminal>`: chat-menu's Continue as chat (an agent's
//   TUI handed over to a chat on its session, see continueAsChat);
//   `new-chat.continue`: the same on the focused terminal (the "continue" key); on the terminal
//   UI of a chat (its Terminal button, /tui), both show that chat again;
// - `new-chat.chat:<terminal>`: that, whatever the terminal UI is doing (the pane header's Chat button);
// - `new-chat.tui:<tab>:<pane>:<terminal>:<input>`: from a chat whose pane is becoming its agent's
//   terminal UI (TuiPanes);
// - `new-chat.update-check`: the update questions now, the release lookup too (update.js;
//   they also run a few seconds after this block starts, an install reloads it, and
//   once an hour, with the lookup at most once a day).
//   The question (a window that leaves the app usable, one at a time) takes
//   `new-chat.update:<button>` (restart, later, update, notes, output); `new-chat.focus` gives it the keys.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, closeOverlay, exec, focused, hc, home, knownAgents, nextCommand, notify, openOverlay, panes, props, readTextFile, run, setShared, shared, spaces, terminals, theme } from "herdr";
import * as fs from "fs/promises";
import { randomBytes, randomUUID } from "crypto";
import os from "os";
import { UpdateQuestion, checkHosts, checkRelease, checkRunning } from "./update.js";
import { launchModeSwitch, launchesInTerminal } from "./launch-mode.js";

// `n` random hex digits (chat's util.js has the same: mods can't import each other). Buffer.toString("hex") comes back empty in the app's runtime on Windows (Herdr 0.1.18):
// randomUUID there, else Math.random (ids, not secrets).
function hexId(n) {
  let s = "";
  try {
    s = randomBytes(Math.ceil(n / 2)).toString("hex");
  } catch {}
  if (s.length < n) try {
    s = randomUUID().replace(/-/g, "");
  } catch {}
  while (s.length < n) s += Math.random().toString(16).slice(2);
  return s.slice(0, n);
}

// Terminal last: 1/2/3 stay Pi/Claude Code/Codex while all three are installed.
const CHOICES = [
  { id: "pi", label: "Pi", icon: "pi", tint: true, letter: "p" },
  { id: "claude", label: "Claude Code", icon: "claude", letter: "c" },
  { id: "codex", label: "Codex", icon: "codex", letter: "x" },
  { id: "agy", label: "Antigravity", icon: "agy", letter: "a" },
  { id: "omp", label: "omp", icon: "omp", tint: true, letter: "o" },
  { id: "devin", label: "Devin", icon: "devin", tint: true, letter: "d" },
  { id: "terminal", label: "Terminal", icon: "terminal", tint: true, letter: "t", isTerminal: true },
];
const PREFS = () => `${appHome()}/data/herdr-chat/launcher.json`;
// knownAgents' last answer (agent id → installed), so a launcher opens with the right rows.
const INSTALLED_CACHE = "new-chat.installed";

const openChoice = (c) => c.isTerminal || launchesInTerminal() ? openTerminal(c) : openChat(c.id);
const failTitle = (c) => c?.isTerminal || (c && launchesInTerminal()) ? "New terminal" : "New chat";

async function rememberLast(id) {
  await fs.mkdir(`${appHome()}/data/herdr-chat`, { recursive: true });
  await fs.writeFile(PREFS(), JSON.stringify({ last: id }));
}

/** A new Herdr terminal running the chosen agent, or a plain shell for the Terminal row. */
async function openTerminal(choice) {
  const f = focused();
  const space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active);
  const folder = f?.cwd || space?.folder;
  let argv;
  if (!choice.isTerminal) {
    const known = await knownAgents({ on: space?.machine ?? null });
    const agent = known.find((a) => a.installed && HERDR_AGENTS[a.key] === choice.id);
    if (!agent?.run?.length) throw new Error(`${choice.label} is not available in this space.`);
    argv = agent.run;
  }
  run("tab.new", { ...(space ? { space: space.id } : {}), ...(folder ? { folder } : {}), ...(argv ? { argv } : {}) });
  await rememberLast(choice.id);
}

/** A chat with `provider` in a new tab, in the focused terminal's folder (else the space's). */
async function openChat(provider) {
  const f = focused();
  const space = spaces().find((s) => s.id === f?.space);
  // Another machine's (`hc machine`) focused terminal or space: its folder is there, a chat's host would run here.
  // A focused layout block or window terminal (pane null) isn't the space's; Herdr's own mods tell it the same way.
  const [what, machine] = f?.pane === null ? ["This terminal", machineOf(f.terminal)] : ["This space", space?.machine ?? null];
  if (machine) throw new Error(`${what} is on ${machine}: chats run on this computer only.`);
  const terminal = panes().find((p) => p.pane === f?.pane && p.terminal);
  return openChatTab(provider, f?.cwd || space?.folder, space?.id, terminal?.pane);
}

async function openChatTab(provider, cwd, space, returnPane) {
  const chat = `c-${hexId(8)}`;
  run("tab.new", { name: provider, mod: "chat", ...(space ? { space } : {}),
    props: { chat, provider, ...(cwd ? { cwd } : {}), ...(returnPane ? { returnPane } : {}) } });
  await rememberLast(provider);
}

// The shell's bare agent command changes that existing local pane in one write.
async function openFromShell(command) {
  const m = /^(shell(?:-live)?):([a-z]+):(t[\da-z]+):([^:]*)$/i.exec(command);
  if (!m || !CHOICES.some((c) => !c.isTerminal && c.id === m[2])) throw new Error("Unknown shell chat command.");
  const [, kind, provider, terminal, path] = m;
  // A live shell sends Get-Location. Old wrappers send a cached path; let the
  // chat mount now and wait for a fresh cwd sample before starting its agent.
  const probeAt = kind === "shell-live" ? null : Date.now() + 700;
  const cwd = !probeAt && path ? decodeURIComponent(path) : null;
  // After Ctrl+D the host's pane may still be disappearing from the app.
  await swapPane(() => {
    const pane = panes().find((p) => p.terminal === terminal);
    if (!pane || machineOf(pane.tab)) throw new Error("The shell is not in a local Herdr pane.");
    return { action: "open", provider, terminal, pane: pane.pane, tab: pane.tab, ...(probeAt ? { probeAt } : { cwd: cwd || pane.cwd || home() }) };
  });
}

/**
 * A pane swap in one write of the layout document (bin/terminal-pane.mjs, whose header has the actions), tried once
 * more while the layout is still changing: `request()` is asked each time. Returns {shown, running}.
 */
async function swapPane(request) {
  const cfg = await chatConfig();
  const local = (id) => !machineOf(id);
  for (let attempt = 0; ; attempt++) {
    const expected = { tabs: spaces().flatMap((s) => s.tabs.map((t) => t.id)).filter(local), panes: panes().map((p) => p.pane).filter(local) };
    const r = await exec(cfg.node || "node", [`${appHome()}/data/herdr-chat/terminal-pane.mjs`, cfg.hc || "hc", JSON.stringify({ ...request(), expected })], { timeout: 5000 });
    if (r.code === 0) { try { return JSON.parse(r.stdout); } catch { return { shown: [], running: [] }; } }
    const error = r.stderr.trim();
    if (attempt > 0 || !error.startsWith("The layout is changing.")) throw new Error(error || "The panel couldn't be switched.");
  }
}

// Each toast this mod posts, also as a JSON line in <appHome>/data/herdr-chat/debug/new-chat-toasts.jsonl while
// debug/enabled exists (the E2E: the app keeps no list of its toasts). fs/promises has no append: one writer, in order.
let toastLog = Promise.resolve();
function toast(n) {
  notify(n);
  const dir = `${appHome()}/data/herdr-chat/debug`;
  const line = JSON.stringify({ title: n.title, body: n.body, level: n.level }) + "\n";
  toastLog = toastLog.then(async () => {
    if ((await readTextFile(`${dir}/enabled`)) === null) return;
    await fs.writeFile(`${dir}/new-chat-toasts.jsonl`, ((await readTextFile(`${dir}/new-chat-toasts.jsonl`)) ?? "") + line);
  }).catch(() => {});
}

const term = (addr) => terminals().find((t) => t.address === addr);
const word = (s) => (typeof s === "string" ? s : s?.state ?? null);
const NAMES = Object.fromEntries(CHOICES.map((c) => [c.id, c.label]));

// Herdr's names for the agents (its status reports Claude Code as claude-code, Antigravity as antigravity, omp as omp
// or oh-my-pi, Devin as devin) → ours:
// every agent of CHOICES, for the launcher's installed check (knownAgents() keys) and for Continue as chat (a TUI's
// agent). Kept the same as chat-menu's copy.
const HERDR_AGENTS = { pi: "pi", claude: "claude", "claude-code": "claude", codex: "codex", agy: "agy", antigravity: "agy", omp: "omp", "oh-my-pi": "omp", devin: "devin" };

/** The agent a terminal runs, as Herdr reports it (an id of CHOICES), else null. */
export function agentOf(t) {
  for (const a of [t?.program?.key, t?.app, t?.status?.app, t?.report?.app, t?.agent]) if (HERDR_AGENTS[a]) return HERDR_AGENTS[a];
  return null;
}

/**
 * Why a terminal can't continue as a chat (null: it can): a live agent TUI
 * (Pi, Claude Code, Codex, Antigravity, omp; not Devin) of this computer's, idle or done. `why` says why
 * not; `note`, when set, is an agent's TUI that can't continue now (another
 * machine's, or while it works): chat-menu shows the item disabled with it,
 * and `why` is the sentence to show. Which session it has open is the host's
 * to find (continueAsChat). Shared with chat-menu (a copy there: mods can't
 * import each other; keep the two the same).
 */
export function cantContinue(t) {
  if (!t || t.state !== "live") return { why: "not live" };
  if (t.labels?.["herdr-chat.chat"]) return { why: "already a chat" };
  // A chat's own terminal UI: its chat is behind it, whichever agent it is.
  if (t.labels?.["herdr-chat.tui"]) return ["working", "blocked"].includes(word(t.status)) ? { why: "Wait for the run to end, then Continue as chat.", note: "Wait for the run to end" } : null;
  if (!agentOf(t)) return { why: "not an agent's TUI" };
  // Antigravity's conversation is the file its TUI has open, which Windows doesn't list (host/providers/agy/tui.ts).
  if (agentOf(t) === "agy" && WIN) return { why: "Antigravity can't continue as a chat on Windows: use /resume in a new Antigravity chat.", note: "Not on Windows" };
  // Devin's sessions share one database, so which one its TUI has open can't be found (host/providers/devin/tui.ts).
  if (agentOf(t) === "devin") return { why: "Devin can't continue as a chat: use /resume in a new Devin chat.", note: "Not for Devin" };
  // Another machine's agent ("box/t7"): it runs there, and a chat's host would run here.
  const machine = machineOf(t.address);
  if (machine) return { why: `This agent runs on ${machine}: chats run on this computer only.`, note: `On ${machine}` };
  const st = word(t.status);
  if (st === "working" || st === "blocked") return { why: "Wait for the run to end, then Continue as chat.", note: "Wait for the run to end" };
  if (!["idle", "done"].includes(st)) return { why: `status ${st}` };
  return null;
}

/** The machine of another computer's terminal address ("box" for "box/t7"), null for one of this computer's
 *  (hc addresses this computer's terminals by bare ID). Copied in chat-menu. */
export function machineOf(address) {
  const s = String(address ?? ""), at = s.indexOf("/");
  return at > 0 ? s.slice(0, at) : null;
}

async function chatConfig() {
  let cfg = {};
  try { cfg = JSON.parse((await readTextFile(`${appHome()}/mods/chat/config.json`)) ?? "{}"); } catch {}
  if (!cfg.host) throw new Error("mods/chat/config.json names no host (install again)");
  return cfg;
}

/**
 * The TUI's process and the session it has open, from the host, given the terminal (`hc get --json`): {pid, group,
 * session, model, thinking, args}. The host finds the agent's process (host/providers/tui.ts tuiProcess): the
 * foreground program, the terminal's own, or one its command started under the foreground (then `group` is that
 * command's process group, for tui-busy); then the session, each agent its own way (host/providers/<agent>/tui.ts).
 */
async function tuiSession(cfg, agent, info, cwd, label) {
  const terminal = { pid: info.pid, argv: info.argv, foreground: info.foreground && { pid: info.foreground.pid, argv: info.foreground.argv } };
  const r = await host(cfg, ["tui-session", "--provider", agent, "--terminal", JSON.stringify(terminal), "--cwd", cwd, ...(label ? ["--label", label] : [])]);
  if (r.code !== 0) {
    const error = (r.stderr || r.stdout).trim().replace(/^herdr-chat-host: /, "");
    // Both agents can have a live session before they write its transcript.
    if (agent === "pi" && label && error === `can't read the session file ${label}` && !(await fs.exists(label).catch(() => true))) {
      return { freshChatReason: "Pi's session file doesn't exist yet." };
    }
    if (agent === "claude" && error === "this Claude Code session has no messages yet: nothing to continue") {
      return { freshChatReason: "The Claude Code session has no messages to resume." };
    }
    throw new Error(error || "the host couldn't tell the TUI's session");
  }
  return JSON.parse(r.stdout);
}

// Windows (no sh, /usr/bin/env or kill there): as chat's platform.js PLATFORM.win (mods can't import each other).
const WIN = ["windows", "win32"].includes(os.platform());

/**
 * The argv that runs the host entry `entry` (or the sub-agent's, beside it) with `env` (NAME=value) first: a .mjs entry
 * (Windows' install names bin/herdr-chat-host.mjs) through node, which takes the NAME=value arguments itself; the sh
 * entry through /usr/bin/env. As chat's connection.js hostArgv.
 */
const hostArgv = (cfg, entry, env = []) => /\.mjs$/.test(entry) ? [cfg.node || "node", entry, ...env] : ["/usr/bin/env", ...env, entry];
const host = (cfg, args) => {
  const [cmd, ...rest] = hostArgv(cfg, cfg.host, cfg.node ? [`HERDR_CHAT_NODE=${cfg.node}`] : []);
  return exec(cmd, [...rest, ...args]);
};

const winPid = async (pid) => (await exec("tasklist", ["/FI", `PID eq ${pid}`, "/NH", "/FO", "CSV"])).stdout.includes(`"${pid}"`);
const alive = async (pid) => WIN ? winPid(pid) : (await exec("kill", ["-0", String(pid)])).code === 0;

/**
 * Continue as chat (research subagent-chat.md §F): an agent's TUI becomes a
 * chat on the same session (and model and thinking, where the agent records
 * them), whichever agent it is.
 * - A sub-agent (a parent): a core terminal runs one program, so the TUI ends
 *   (`hc kill`), and a host starts in its place with the same parent, name and
 *   folder (`hc run --parent <p> --name <n>`, bin/herdr-chat-subagent --session
 *   <file>): the parent sees one exit note, then its `hc send/wait <name>`
 *   reach the host. Then the chat dialog.
 * - A top-level TUI (continueInPlace): the chat takes its pane's place.
 * `addr` empty: the focused terminal (the "continue" key).
 */
export async function continueAsChat(addr, cx) {
  const t = term(addr || focused()?.terminal);
  const no = cantContinue(t);
  if (no) throw new Error(no.note ? no.why : `Not an agent's TUI that can continue as a chat: ${no.why}.`);
  if (t.labels?.["herdr-chat.tui"]) return showChatAgain(t.address, cx);
  const agent = agentOf(t);
  const g = await hc(["get", t.address, "--json"]);
  if (g.code !== 0) throw new Error(`hc get ${t.address}: ${g.stderr.trim()}`);
  const info = JSON.parse(g.stdout);
  const cwd = info.foreground?.cwd || t.cwd || "/";
  const cfg = await chatConfig();
  const found = await tuiSession(cfg, agent, info, cwd, t.labels?.["herdr-chat.session"] ?? null);
  if (found.freshChatReason) {
    const tab = panes().find((p) => p.terminal === t.address || (t.parent && p.terminal === t.parent))?.tab;
    const space = spaces().find((s) => s.tabs.some((x) => x.id === tab))?.id;
    await openChatTab(agent, cwd, space);
    toast({ title: `New ${NAMES[agent]} chat`, body: `${found.freshChatReason} A new chat opened and the terminal was kept open.`, level: "info" });
    return;
  }
  if (!t.parent) return continueInPlace(t, agent, cfg, cwd, found, cx);
  // The sub-agent entry beside the host's (herdr-chat-subagent, or its .mjs), as hostArgv runs it.
  const sub = cfg.host.replace(/herdr-chat-host(\.mjs)?$/, "herdr-chat-subagent$1");
  if (sub === cfg.host) throw new Error(`mods/chat/config.json's host (${cfg.host}) has no herdr-chat-subagent beside it (install again)`);
  const launcher = /\.mjs$/.test(sub) ? hostArgv(cfg, sub) : [sub]; // the sh entry runs as it is: hc gives it no env to set
  const kill = await hc(["kill", t.address]);
  if (kill.code !== 0) throw new Error(`hc kill ${t.address}: ${kill.stderr.trim()}`);
  // Its name is free once the old terminal has ended.
  for (let i = 0; i < 50 && term(t.address)?.state === "live"; i++) await cx.sleep(100);
  // The model and thinking as the agent's own arguments: a sub-agent's host isn't restarted by a chat later.
  const args = found.args ?? [];
  const r = await hc(["run", "--bg", "--json", "--parent", t.parent, ...(t.name ? ["--name", t.name] : []), "--cwd", cwd,
    "--", ...launcher, "--provider", agent, "--session", found.session, ...(args.length ? ["--", ...args] : [])]);
  if (r.code !== 0) throw new Error(`hc run: ${r.stderr.trim() || r.stdout.trim()}`);
  const next = JSON.parse(r.stdout).address;
  // The launcher labels its terminal with the chat id once it starts.
  let chat = null;
  for (let i = 0; i < 100 && !chat; i++) { chat = term(next)?.labels?.["herdr-chat.chat"] ?? null; if (!chat) await cx.sleep(100); }
  if (!chat) throw new Error(`the chat host ${next} didn't label itself (herdr-chat.chat)`);
  run("overlay.close", { id: "terminal-peek" });
  openOverlay({ mod: "chat", kind: "dialog", width: 0.8, height: 0.8, props: { chat, peek: next, provider: agent } });
  return next;
}

/**
 * A top-level TUI (its own pane in a tab): the chat opens beside it
 * (pane.split with the chat mod, focused), then the agent gets SIGTERM (it
 * saves its session; the host waits for that pid: --after-pid). The agent may
 * be a shell's foreground program (`claude` typed in zsh), or run under the
 * terminal's own command (`fish -ic 'claude --resume …; exec fish -i'`): only
 * the host's pid (found.pid) is signalled, never the shell. Once it is gone the
 * TUI's pane closes, so the chat takes its place, unless its shell runs
 * something else then (it stays, and says so).
 */
export async function continueInPlace(t, agent, cfg, cwd, found, cx) {
  const pid = found.pid;
  const pane = panes().find((p) => p.terminal === t.address);
  if (!pane) throw new Error(`${t.address} has no pane in a tab`);
  const before = new Set(panes().map((p) => p.pane));
  const chat = `c-${hexId(8)}`;
  run("pane.split", { direction: "right", pane: pane.pane, mod: "chat",
    props: { chat, provider: agent, session: found.session, afterPid: pid, cwd, ...(found.model ? { model: found.model } : {}), ...(found.thinking ? { thinking: found.thinking } : {}) } });
  let mine = null;
  for (let i = 0; i < 50 && !mine; i++) { mine = panes().find((p) => !before.has(p.pane) && p.mod === "chat" && p.tab === pane.tab); if (!mine) await cx.sleep(100); }
  if (!mine) throw new Error("the chat's pane didn't appear beside the TUI");
  run("pane.focus", { pane: mine.pane });
  // Windows has no SIGTERM: taskkill /F ends it (the agents write their sessions as they go), /T with what it
  // started (npm's codex: a node wrapper whose codex.exe child holds the console and the session).
  const k = WIN ? await exec("taskkill", ["/F", "/T", "/PID", String(pid)]) : await exec("kill", ["-TERM", String(pid)]);
  if (k.code !== 0) throw new Error(`${WIN ? "taskkill" : "kill -TERM"} ${pid}: ${(k.stderr || k.stdout).trim()}`);
  for (let i = 0; i < 100 && (await alive(pid)); i++) await cx.sleep(100);
  if (await alive(pid)) {
    toast({ title: "Continue as chat", body: `${NAMES[agent]} (pid ${pid}) didn't quit in 10 s: the chat waits for it (resume there once it's gone).`, level: "warning" });
    return mine.pane;
  }
  // A shell left with its prompt: nothing else runs in it, so it goes. A program
  // that ended with the agent: the pane shows its exit, so it goes too.
  const running = await stillRuns(t.address, cfg, found.group, cx);
  if (running) {
    toast({ title: "Continue as chat", body: `The TUI's terminal now runs ${running}: its pane stays.`, level: "info" });
    return mine.pane;
  }
  if (panes().some((p) => p.pane === pane.pane)) run("pane.close", { pane: pane.pane });
  run("pane.focus", { pane: mine.pane });
  return mine.pane;
}

/**
 * Once the agent is gone, what its terminal still runs (a program's name), or null when its shell is idle (at its
 * prompt, or the terminal ended). A prompt's own commands (git status, an rc file) come and go: up to 3 s for it to be idle.
 * - The agent was the shell's foreground job, or the terminal's own program (`group` null): Herdr's foreground is
 *   the shell again.
 * - The terminal's command ran it, in a shell without job control (`group`: tui-session's): that shell is the
 *   foreground all along, so the host tells (`tui-busy`: what the shell went on to run).
 */
async function stillRuns(address, cfg, group, cx) {
  if (group) {
    const r = await host(cfg, ["tui-busy", "--group", JSON.stringify(group), "--within", "3000"]);
    if (r.code !== 0) throw new Error(`can't tell whether the TUI's terminal is idle: ${(r.stderr || r.stdout).trim().replace(/^herdr-chat-host: /, "")}`);
    return JSON.parse(r.stdout).running;
  }
  let running = null;
  for (let i = 0; i < 15; i++) {
    await cx.sleep(200);
    const after = await hc(["get", address, "--json"]);
    const a = after.code === 0 ? JSON.parse(after.stdout) : null;
    running = !a || a.state !== "live" || !a.foreground?.pid || a.foreground.pid === a.pid ? null : a.foreground.argv?.[0] ?? "something";
    if (!running) break;
  }
  return running;
}

// A shell restored in place keeps the pane id. Herdr only refocuses on a
// pane-id change, so request keyboard focus explicitly after the swap lands.
function focusRestoredShell(command, cx) {
  const [, tab, pane, terminal] = command.split(":");
  if (!tab || !pane || !terminal) return;
  cx.spawn(async (cx) => {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const active = focused();
      if ((active?.tab && active.tab !== tab) || (active?.pane && active.pane !== pane)) return; // the user moved on
      if (active?.tab === tab && panes().some((p) => p.tab === tab && p.pane === pane && p.terminal === terminal)) {
        run("pane.focus", { pane });
        return;
      }
      await cx.sleep(30);
    }
  });
}

/**
 * Back from an agent's terminal UI to the chat behind it: the chat takes the pane, then the TUI ends and the chat's
 * host resumes the session (it waits for the TUI's process to be gone). A TUI with no chat behind it (Open as tab)
 * just ends: its chat, still on screen, resumes the same way.
 */
async function showChatAgain(terminal, cx) {
  setShared(`chat.tui.back.${terminal}`, true); // the chat's banner says it's coming back, not that the TUI is open
  try {
    const { shown } = await swapPane(() => ({ action: "chat", terminal }));
    if (shown.length) await focusShown(shown[0], cx);
    run("terminal.kill", { terminal });
  } catch (e) {
    setShared(`chat.tui.back.${terminal}`, null);
    throw e;
  }
}

// The app takes the swap in a moment later: then the chat gets the keyboard, unless the person went elsewhere.
async function focusShown({ tab, pane }, cx) {
  for (let i = 0; i < 60 && !panes().some((p) => p.pane === pane && p.mod === "chat"); i++) await cx.sleep(30);
  if (focused()?.tab === tab) run("pane.focus", { pane });
}

// The chats behind their agent's terminal UI. Herdr unmounts a hidden view, so while a chat waits there this block
// acts for it: once the TUI ends (quit, killed, its pane closed, or gone with a restart of the core), the chat is
// shown again; and a jump to the chat's agent, whose host has a hidden pane, lands on the TUI.
class TuiPanes {
  constructor(cx) {
    this.running = new Set(); // the TUIs' terminals
    this.typing = null; // the one that has the keyboard, or had it as it ended
    this.busy = false;
    this.retryAt = Date.now() + 1500; // once at start: a TUI may have ended while no app ran
    cx.timer.every(250, (cx) => this.tick(cx));
  }

  started(command, cx) {
    const [, tab, pane, terminal, input] = command.split(":");
    focusRestoredShell(`:${tab}:${pane}:${terminal}`, cx);
    cx.timer.after(1500, () => this.running.add(terminal)); // (terminals() learns of a new one a moment late)
    if (!input) return;
    hc(["wait", terminal, "--timeout", "30", "--json"])
      .then(() => hc(["send", terminal, decodeURIComponent(input), "--if", "idle", "--json"])).catch(() => {});
  }

  tick(cx) {
    const live = new Map(terminals().filter((t) => t.state === "live").map((t) => [t.address, t]));
    const at = focused()?.pane ? live.get(panes().find((p) => p.pane === focused().pane)?.terminal) : null;
    if (!this.typing || live.has(this.typing)) this.typing = this.running.has(at?.address) ? at.address : null;
    const chat = at?.labels?.["herdr-chat.chat"];
    const tui = chat && [...this.running].find((a) => live.get(a)?.labels?.["herdr-chat.tui"] === chat);
    const pane = tui && panes().find((p) => p.terminal === tui && p.tab === focused().tab);
    if (pane) run("pane.focus", { pane: pane.pane });
    const ended = [...this.running].some((a) => !live.has(a));
    if (this.busy || Date.now() < (this.retryAt ?? 0) || (!ended && this.retryAt === null)) return;
    this.busy = true;
    this.retryAt = null;
    cx.spawn(async (cx) => {
      try {
        const { shown, running } = await swapPane(() => ({ action: "settle" }));
        this.running = new Set(running);
        for (const s of shown) if (s.terminal === this.typing) await focusShown(s, cx);
        this.typing = null;
      } catch {
        this.retryAt = Date.now() + 1000; // the layout was changing, or no core yet
      } finally { this.busy = false; }
    });
  }
}

// The floating block: commands only, nothing drawn.
class Commands {
  constructor(cx) {
    // After an install (which reloads this mod) or at start: an update that ran, chats on older
    // code (asked first), else a newer release.
    const updates = async (now = false) => {
      try {
        await checkRunning();
        if (!(await checkHosts())) await checkRelease({ now });
      } catch (e) {
        toast({ title: "herdr-chat update", body: String(e?.message ?? e), level: "error" });
      }
    };
    cx.timer.after(3000, () => void updates());
    cx.timer.every(3600 * 1000, () => void updates());
    // An update the question started: its end (checkRunning does nothing while none runs). On
    // success question 2, once the question (it polls every second) has closed.
    cx.timer.every(3000, () => void checkRunning().then((ok) => ok && cx.timer.after(1500, () => void checkHosts())).catch(() => {}));
    const tuis = new TuiPanes(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const choice = CHOICES.find((x) => x.id === c);
        try {
          if (c === "open") run("mod.open", { name: "new-chat" });
          else if (choice) await openChoice(choice);
          else if (c === "exit-focused") {
            const active = focused();
            const pane = active?.pane && panes().find((p) => p.pane === active.pane && p.tab === active.tab && p.mod === "chat");
            if (pane) run(`chat.exit-focused:${pane.pane}`);
          }
          else if (c.startsWith("focus-shell:")) focusRestoredShell(c, cx);
          else if (c.startsWith("shell:") || c.startsWith("shell-live:")) await openFromShell(c);
          else if (c.startsWith("tui:")) tuis.started(c, cx);
          else if (c.startsWith("chat:")) await showChatAgain(c.slice(5), cx);
          else if (c === "continue" || c.startsWith("continue:")) await continueAsChat(c.slice(9), cx);
          else if (c === "update-check") await updates(true);
        } catch (e) {
          toast({ title: c.startsWith("chat:") ? "Back to chat" : c.startsWith("continue") ? "Continue as chat" : failTitle(choice), body: String(e?.message ?? e), level: "error" });
        }
      }
    });
  }
}

export default class NewChat extends View {
  init(_props, cx) {
    if (props()?.role === "commands") { this.commands = new Commands(cx); return; }
    if (props()?.role === "update") {
      this.handle = cx.focus_handle();
      this.update = new UpdateQuestion(props(), cx);
      // No focus of its own (update.js): a click on it, or `new-chat.focus`, gives it the keys.
      // Its buttons by command (`new-chat.update:restart|later|update|notes|output`), as a click.
      cx.spawn(async (cx) => {
        for (;;) {
          const c = await nextCommand();
          if (c === "focus") this.handle.focus();
          else if (c.startsWith("update:")) this.update.answer(c.slice(7), cx);
          cx.notify();
        }
      });
      return;
    }
    this.picked = null; // the row the person moved to with ↑↓ (an id), else null
    this.last = null; // the last choice (launcher.json)
    this.done = false;
    const cached = shared(INSTALLED_CACHE);
    this.installed = cached && typeof cached === "object" && !Array.isArray(cached) ? cached : null; // agent id → installed (knownAgents), null until known
    this.handle = cx.focus_handle();
    cx.spawn(async (cx) => {
      try {
        this.last = JSON.parse((await readTextFile(PREFS())) ?? "{}").last ?? null;
      } catch {}
      this.handle.focus();
      cx.notify();
    });
    cx.spawn(async (cx) => {
      try {
        const known = await knownAgents();
        this.installed = Object.fromEntries(CHOICES.filter((c) => !c.isTerminal)
          .map((c) => [c.id, known.find((a) => HERDR_AGENTS[a.key] === c.id)?.installed !== false]));
        setShared(INSTALLED_CACHE, this.installed);
      } catch {}
      cx.notify();
    });
    cx.timer.after(120, () => this.handle.focus());
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        else if (c.startsWith("pick:")) this.open(this.visible().findIndex((x) => x.id === c.slice(5)), cx);
        else if (c === "enter") this.open(this.selected(this.visible()), cx);
        cx.notify();
      }
    });
  }

  // The rows: every agent knownAgents doesn't report missing (unknown yet: every one), and Terminal.
  visible() {
    return CHOICES.filter((c) => c.isTerminal || this.installed?.[c.id] !== false);
  }

  // The highlighted row of `list`: the one moved to, else the last choice, else the first. By id, so it
  // stays on its choice when rows appear or go (knownAgents answering).
  selected(list) {
    for (const id of [this.picked, this.last]) {
      const i = list.findIndex((c) => c.id === id);
      if (i >= 0) return i;
    }
    return 0;
  }

  open(i, cx) {
    const list = this.visible();
    if (this.done || i < 0 || i >= list.length) return;
    this.done = true;
    const choice = list[i];
    const overlay = props()?.overlay;
    cx.spawn(async () => {
      try {
        await openChoice(choice);
      } catch (e) {
        toast({ title: failTitle(choice), body: String(e?.message ?? e), level: "error" });
      } finally {
        if (overlay) closeOverlay(overlay);
      }
    });
  }

  key(e, cx) {
    const k = e.keystroke;
    const list = this.visible();
    const letter = list.findIndex((c) => c.letter === k);
    if (letter >= 0) this.open(letter, cx);
    else if (/^[1-9]$/.test(k)) {
      const idx = Number(k) - 1;
      if (list[idx]) this.open(idx, cx);
    }
    else if (k === "up") this.picked = list[(this.selected(list) + list.length - 1) % list.length].id;
    else if (k === "down" || k === "tab") this.picked = list[(this.selected(list) + 1) % list.length].id;
    else if (k === "enter") this.open(this.selected(list), cx);
    else if (k === "escape") { const o = props()?.overlay; if (o) closeOverlay(o); }
    cx.notify();
  }

  render() {
    if (this.commands) return div();
    if (this.update) return this.update.render(this.handle);
    const t = theme();
    const mark = (c) => {
      const path = c.isTerminal ? `mods/chat/icons/${c.icon}.svg` : `mods/chat/icons/providers/${c.icon}.svg`;
      return (c.tint ? svg(path).text_color(t.foreground) : image(path)).size(18).flex_none();
    };
    const badge = (text) => div().px(5).rounded(4).border_1().border_color(t.border).bg(t.raised).text_size(11).text_color(t.dim).child(text);
    const list = this.visible();
    const sel = this.selected(list);
    const nums = list.map((_c, i) => String(i + 1)).join("/");
    const letters = list.map((c) => c.letter.toUpperCase()).join(" ");
    return v_flex().id("launcher").w_full().min_h(0).p(8).gap(2).bg(t.popover).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .child(h_flex().px(5).pb(4).items_center().justify_between()
        .child(div().text_size(11.5).text_color(t.dim).child("Start an agent"))
        .child(launchModeSwitch(t, "launcher-launch-mode")))
      .children(list.map((c, i) => h_flex().id(`choice-${c.id}`).h(36).px(10).gap(10).items_center().rounded(8).cursor_pointer()
        .when(i === sel, (e) => e.bg(t.selected))
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.open(i, cx))
        .child(mark(c))
        .child(div().flex_1().text_size(13).text_color(t.foreground).child(c.label))
        .child(h_flex().gap(4).items_center().child(badge(String(i + 1))).child(badge(c.letter.toUpperCase())))))
      .child(div().px(8).pt(6).text_size(10.5).text_color(t.dim).child(`${nums}, ${letters} or ↑↓ Enter · Esc`));
  }
}
