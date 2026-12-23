// Exchange a visible shell and a chat in one core document write. Keep the
// original shell alive in a hidden leaf; never split or use the clipboard.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const PROVIDERS = new Set(['pi', 'claude', 'codex', 'agy', 'omp', 'devin']);
const id = (prefix) => prefix + randomUUID().replace(/-/g, '');
const nodes = function* (root) {
  if (!root) return;
  yield root;
  for (const child of root.children ?? []) yield* nodes(child);
};
const tabs = (doc) => doc?.spaces?.flatMap((space) => space.tabs.map((tab) => ({ space, tab }))) ?? [];
const sameIds = (a, b) => a.length === b.size && a.every((key) => b.has(key));

export function inStep(doc, expected) {
  const all = tabs(doc);
  const leaves = all.flatMap(({ tab }) => [...nodes(tab.root)].filter((n) => n.content).map((n) => n.id));
  return sameIds(all.map(({ tab }) => tab.id), new Set(expected.tabs)) && sameIds(leaves, new Set(expected.panes));
}

export function switchPane(doc, request, ownedHosts = new Set()) {
  const target = tabs(doc).find(({ tab }) => tab.id === request.tab);
  if (!target) throw new Error('The tab is no longer open.');
  const { tab, space } = target;
  const all = [...nodes(tab.root)];
  const pane = all.find((n) => n.id === request.pane && !n.hidden);
  if (!pane?.content) throw new Error('The panel is no longer visible.');
  if (request.action === 'open') {
    if (!PROVIDERS.has(request.provider) || pane.content.terminal !== request.terminal) throw new Error('The shell changed before the chat could open.');
    const shelf = id('p');
    const shell = { id: shelf, type: 'block', hidden: true, content: pane.content };
    // Keep the old id and size for the chat: focus, framing and split geometry stay put.
    pane.content = { mod: 'chat', props: { chat: id('c-').slice(0, 14), provider: request.provider, cwd: request.cwd,
      shellReturn: { terminal: request.terminal, shelf, pane: pane.id, tab: tab.id, space: space.id,
        ...(Number.isFinite(request.probeAt) ? { probeAt: request.probeAt } : {}) } } };
    if (!Array.isArray(tab.root.children)) tab.root = { id: id('s'), type: 'row', children: [tab.root] };
    tab.root.children.push(shell);
  } else {
    const saved = pane.content.props?.shellReturn;
    if (pane.content.mod !== 'chat' || pane.content.props.chat !== request.chat || !saved) throw new Error('This chat has no original shell.');
    const shell = all.find((n) => n.id === saved.shelf && n.hidden && n.content?.terminal === saved.terminal);
    const parent = shell && all.find((n) => n.children?.includes(shell));
    if (!parent) throw new Error('The original shell is no longer running.');
    pane.content = shell.content;
    // Removing a hidden host via pane.close redistributes its weight to a
    // neighbor. Remove it here without touching any other node's size.
    for (const n of all) {
      if (n.children) n.children = n.children.filter((child) => child !== shell && !ownedHosts.has(child.content?.terminal));
    }
  }
}

async function main([hc, raw]) {
  const request = JSON.parse(raw);
  if (!request || !['open', 'return'].includes(request.action)) throw new Error('Unknown pane action.');
  const child = spawn(hc, ['connect'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let seq = 0, stderr = '';
  const waiting = new Map();
  const fail = (e) => { for (const { reject } of waiting.values()) reject(e); waiting.clear(); };
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.on('close', () => fail(new Error(stderr.trim() || 'Herdr Core disconnected.')));
  const lines = createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const next = waiting.get(msg.id);
    if (!next) return;
    waiting.delete(msg.id);
    if (msg.error) next.reject(Object.assign(new Error(msg.error.message), { kind: msg.error.data?.kind }));
    else next.resolve(msg.result);
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const timeout = setTimeout(() => { fail(new Error('Herdr Core did not respond.')); child.kill(); }, 3500);
  const detached = new Map();
  let committed = false;
  try {
    await rpc('hello', { generation: 1 });
    for (let attempt = 0; attempt < 9; attempt++) {
      const { value, version } = await rpc('doc.get', { name: 'herdr-app' });
      if (inStep(value, request.expected)) {
        const matches = request.action === 'return' ? (await rpc('terminal.list', {
          all: true, labels: { 'herdr-chat.chat': request.chat, 'herdr-chat.role': 'host' }
        })).terminals.filter((t) => !t.parent) : [];
        switchPane(value, request, new Set(matches.map((t) => t.address)));
        // No layout labels on the old host after the atomic swap, so the app
        // can't auto-adopt it while it winds down on its pane watcher.
        for (const t of matches) {
          if (t.state !== 'live' || t.labels?.['herdr.tab'] !== request.tab || detached.has(t.address)) continue;
          const labels = Object.fromEntries(['herdr.space','herdr.tab'].filter((k) => t.labels[k]).map((k) => [k, t.labels[k]]));
          await rpc('terminal.label', { terminal: t.address, labels: { 'herdr.space': '', 'herdr.tab': '' } });
          detached.set(t.address, labels);
        }
        try { await rpc('doc.set', { name: 'herdr-app', value, version }); committed = true; return; }
        catch (e) { if (e.kind !== 'conflict') throw e; }
      }
      await sleep(90);
    }
    throw new Error('The layout is changing. Try again once it has settled.');
  } finally {
    if (!committed && !child.killed) {
      for (const [terminal, labels] of detached) {
        await rpc('terminal.label', { terminal, labels }).catch(() => {});
      }
    }
    clearTimeout(timeout);
    lines.close();
    child.stdin.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
