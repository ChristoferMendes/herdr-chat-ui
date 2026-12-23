// Model families are not always the account serving them (e.g. Gemini on OpenRouter).
import { RELEASE_DATES } from "./model-dates.js";

const FAMILIES = [
  ["openai", /^(?:openai|gpt|chatgpt|codex|o[1-9])(?:-|$)/],
  ["claude", /^(?:claude|anthropic|opus|sonnet|haiku|fable)(?:-|$)/],
  ["gemini", /^(?:gemini|google|gemma|nano-banana)(?:-|$)/],
  ["grok", /^(?:grok|xai|x-ai)(?:-|$)/],
  ["deepseek", /^deepseek(?:-|$)/],
  ["qwen", /^(?:qwen\d*|qwq|qvq|alibaba|dashscope)(?:-|$)/],
  ["mistral", /^(?:mistral|mixtral|ministral|codestral|devstral|magistral|pixtral)(?:-|$)/],
  ["meta", /^(?:meta|llama\d*)(?:-|$)/],
  ["kimi", /^(?:kimi|moonshot(?:ai)?)(?:-|$)/],
  ["minimax", /^minimax(?:-|$)/],
  ["zai", /^(?:glm|zai|z-ai|zhipu)(?:-|$)/],
  ["cohere", /^(?:cohere|command)(?:-|$)/],
];

const SHIPPED_MARKS = new Set(["grok", "kimi"]);
const MONO_MARKS = new Set(["openai", "grok", "kimi", "zai"]);

export function modelKey(value) {
  return String(value ?? "").trim().toLowerCase().split("/").at(-1)
    .replace(/^(?:(?:us|eu|apac|global)\.)?(?:anthropic|amazon|deepseek|google|meta|mistral|openai|cohere|moonshot|qwen)\./, "")
    .replace(/-v\d+:\d+$/, "")
    .replace(/:(?:free|extended|thinking|online|nitro)$/, "")
    .replace(/\s*[[(].*$/, "")
    .trim().replace(/\s+/g, "-").replace(/(\d)\.(?=\d)/g, "$1-");
}

export function modelFamily(model) {
  const namespaces = String(model.id ?? "").split("/").slice(0, -1);
  for (const value of [model.id, ...namespaces, model.name, model.provider]) {
    const tag = FAMILIES.find(([, pattern]) => pattern.test(modelKey(value)));
    if (tag) return tag[0];
  }
  return null;
}

function markFor(family) {
  if (!family) return null;
  const path = SHIPPED_MARKS.has(family) ? `icons/${family}.svg` : `mods/chat/icons/models/${family}.svg`;
  return { path, monochrome: MONO_MARKS.has(family) };
}

function isoDate(value) {
  const ymd = String(value ?? "").match(/^(20\d\d)-?(\d\d)-?(\d\d)(?:$|T)/);
  if (!ymd) return "";
  const iso = `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : "";
}

function catalogDate(key) {
  return Object.hasOwn(RELEASE_DATES, key) ? RELEASE_DATES[key] : "";
}

export function modelRelease(model, family = modelFamily(model)) {
  const key = modelKey(model.id);
  let label = modelKey(model.name);
  if (family === "claude" && /^(?:opus|sonnet|haiku|fable)-\d/.test(label)) label = `claude-${label}`;
  const snapshot = key.match(/(?:^|-)(20\d\d-?\d\d-?\d\d)(?=-|$)/)?.[1];
  return isoDate(model.releaseDate ?? model.release_date ?? model.releasedAt)
    || catalogDate(key) || isoDate(snapshot) || catalogDate(label)
    || catalogDate(key.replace(/-latest$/, "")) || catalogDate(label.replace(/-latest$/, ""));
}

// No date from either source: put versioned IDs ahead of unversioned aliases,
// and compare major/minor/patch numerically (6.10 is newer than 6.9).
function version(model) {
  for (const value of [model.id, model.name]) {
    const v = modelKey(value).match(/(?:^|[a-z-])v?(\d{1,2})(?:-(\d{1,2}))?(?:-(\d{1,2}))?(?=-|$)/);
    if (v) return [Number(v[1]), Number(v[2] ?? 0), Number(v[3] ?? 0)];
  }
  return [-1, 0, 0];
}

export function modelRows(models, current, prefs, fallbackLevels = [], liveEffort = null) {
  return (Array.isArray(models) ? models : []).map((m) => {
    const family = modelFamily(m);
    const date = modelRelease(m, family);
    const value = `${m.provider}/${m.id}`;
    const active = current?.provider === m.provider && current?.id === m.id;
    const saved = prefs?.efforts?.[value];
    const reported = Array.isArray(m.thinkingLevels);
    const levels = reported ? m.thinkingLevels : m.reasoning ? fallbackLevels : [];
    const effort = typeof saved === "string" && (levels.includes(saved) || (!reported && m.reasoning)) ? saved : null;
    return {
      value, label: m.name || m.id,
      date, mark: markFor(family), version: version(m), current: active, m,
      pinned: prefs?.pinned.has(value) ?? false, archived: prefs?.archived.has(value) ?? false,
      levels, effort, shownEffort: effort ?? (active ? liveEffort : null),
    };
  }).sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    return b.version[0] - a.version[0] || b.version[1] - a.version[1] || b.version[2] - a.version[2]
      || Number(Boolean(b.m.enabled)) - Number(Boolean(a.m.enabled));
  });
}
