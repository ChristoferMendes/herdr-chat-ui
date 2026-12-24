// Pi sends quotas over its RPC status API. Claude Code and Codex use native limits.
const PI_QUOTA_KEYS = ["herdr-chat.subscription.v2", "herdr-chat.subscription.v1"];
export const isQuotaStatus = (key) => PI_QUOTA_KEYS.includes(key);
export const QUOTA_BAR_WIDTH = 38;
export const QUOTA_BAR_GAP = 5;
export const QUOTA_WINDOW_GAP = 12;
export const QUOTA_PADDING = 6;
const MAX_AGE = 10 * 60_000; // The Pi extension refreshes every five minutes.

function windowLabel(minutes) {
  if (!Number.isSafeInteger(minutes) || minutes <= 0) return null;
  if (minutes === 10080) return "week";
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function piWindows({ model, statuses }, now) {
  if (!model) return [];
  for (const key of PI_QUOTA_KEYS) {
    const status = statuses?.find((s) => s.key === key);
    if (!status) continue;
    try {
      const { provider, model: id, capturedAt, windows } = JSON.parse(status.spans.map((s) => s.text).join(""));
      if (provider !== model.provider || id !== model.id || !Number.isFinite(capturedAt) ||
          capturedAt > now || now - capturedAt > MAX_AGE || !Array.isArray(windows)) continue;
      return windows.slice(0, 2).map((w) => w && ({ ...w, label: windowLabel(w.windowMinutes) }));
    } catch { /* try legacy status */ }
  }
  return [];
}

/** A window's label as words: "5h" → "5-hour limit". Labels are the host's (host/providers/usage.ts windowLabel). */
export function limitTitle(label) {
  const m = /^(\d+)([hd])$/.exec(label ?? "");
  if (label === "week" || label === "7d") return "Weekly limit";
  return m ? `${m[1]}-${m[2] === "h" ? "hour" : "day"} limit` : label;
}

export function quotaWindows(state, agent, now) {
  const windows = agent === "pi" ? piWindows(state, now) : state.limits ?? [];
  return windows.flatMap((w) => {
    if (!w || typeof w.label !== "string" || !w.label || !Number.isFinite(w.usedPercent) ||
        (w.resetsAt != null && (!Number.isFinite(w.resetsAt) || w.resetsAt <= now))) return [];
    const usedPercent = Math.max(0, Math.min(100, w.usedPercent));
    return [{ ...w, usedPercent: Math.round(usedPercent * 10) / 10, remainingPercent: Math.round((100 - usedPercent) * 10) / 10 }];
  });
}

// Keep both bars as long as they fit, dropping the percentages before dropping
// a window. Even the bare bar keeps the tooltip with all the account's limits.
export function fitQuota(limits, room) {
  if (!limits.length) return null;
  const most = limits.reduce((a, b) => b.usedPercent > a.usedPercent ? b : a);
  const short = limits.find((w) => w.label === "5h");
  const week = limits.find((w) => w.label === "week" || w.label === "7d");
  const pair = short && week ? [short, week] : limits.slice(0, 2);
  const groups = pair.length > 1 ? [pair, [most]] : [pair];
  for (const shown of groups) {
    const bars = shown.length * QUOTA_BAR_WIDTH + (shown.length - 1) * QUOTA_WINDOW_GAP + 2 * QUOTA_PADDING;
    const labels = shown.reduce((sum, w) => sum + QUOTA_BAR_GAP + Array.from(w.label).length * 6.3, 0);
    const values = shown.reduce((sum, w) => sum + QUOTA_BAR_GAP + `${w.remainingPercent}%`.length * 6.3, 0);
    if (bars + labels + values <= room) return { shown, width: bars + labels + values, labels: true, values: true };
    if (bars + labels <= room) return { shown, width: bars + labels, labels: true, values: false };
  }
  const barWidth = 24;
  const bare = barWidth + 2 * QUOTA_PADDING;
  return bare <= room ? { shown: [most], width: bare, barWidth, labels: false, values: false } : null;
}
