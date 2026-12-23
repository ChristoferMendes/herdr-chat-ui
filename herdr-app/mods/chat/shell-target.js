export function visibleLeaves(node) {
  if (!node || node.hidden) return [];
  return node.children ? node.children.flatMap(visibleLeaves) : [node];
}

// Returning from Chat UI is not /tui. A terminal running an agent (or
// something else like an editor) isn't a shell we can return the user to.
export function returnShellTarget(tabs, terminals, { tab, origin, host }) {
  const shells = new Set(terminals.filter((t) => t.state === "live" && t.program?.shell === true && !t.program.agent
    && !t.status && !t.labels?.["herdr-chat.chat"] && t.address !== host).map((t) => t.address));
  const matches = (tabs ?? []).map((t) => ({ tab: t.id,
    panes: visibleLeaves(t.root).filter((p) => shells.has(p.content?.terminal)).map((p) => p.id) }));
  const from = origin && matches.find((t) => t.panes.includes(origin));
  if (from) return { tab: from.tab, pane: origin };
  const index = matches.findIndex((t) => t.tab === tab);
  const order = index < 0 ? matches : [matches[index], ...matches.slice(0, index).reverse(), ...matches.slice(index + 1)];
  const candidate = order.find((t) => t.panes.length);
  return candidate ? { tab: candidate.tab, pane: candidate.panes[0] } : null;
}
