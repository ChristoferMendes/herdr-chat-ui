// Loaded by Chat UI's Pi RPC process only. Pi owns authentication; the chat
// receives just numbers via setStatus, never the credential or account ID.
import { QuotaRefresh } from "./quota-refresh.ts";

type Model = { provider?: string; id?: string; name?: string };
type Ctx = {
  mode?: string;
  model?: Model;
  ui?: { setStatus?: (key: string, value: string | undefined) => void };
  modelRegistry?: { getProviderAuth?: (provider: string) => Promise<{ auth?: { apiKey?: string } } | undefined> };
};
type Pi = {
  on(event: string, callback: (event: { model?: Model }, ctx: Ctx) => void): void;
  registerCommand?(name: string, command: { description: string; handler: (args: string, ctx: Ctx) => Promise<void> }): void;
};
type Rec = Record<string, unknown>;
const object = (x: unknown): Rec => (x && typeof x === "object" && !Array.isArray(x) ? x as Rec : {});
const num = (x: unknown) => typeof x === "number" && Number.isFinite(x) ? x : undefined;
const provider = "openai-codex";
const statusKey = "herdr-chat.subscription.v2";
// The whole account for the chat's /usage (host/providers/types.ts AccountUsage), and the command that reads it now.
const usageKey = "herdr-chat.usage.v1";
const usageCommand = "herdr-chat-usage";
const usageUrl = "https://chatgpt.com/backend-api/wham/usage";
const resetsUrl = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits";

function accountId(token: string): string | undefined {
  try {
    const payload = object(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")));
    const id = object(payload["https://api.openai.com/auth"]).chatgpt_account_id ?? payload["https://api.openai.com/auth.chatgpt_account_id"];
    return typeof id === "string" && id && !/[\r\n]/.test(id) ? id : undefined;
  } catch { return undefined; }
}

export function codexWindows(payload: unknown, model: Model, now: number) {
  const root = object(payload);
  const key = (x: unknown) => typeof x === "string" ? x.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") : "";
  const keys = [key(model.id), key(model.name)].flatMap((k) => k ? [k, k.includes("codex-") ? k.slice(k.indexOf("codex-")) : k] : []);
  const buckets = Array.isArray(root.additional_rate_limits) ? root.additional_rate_limits.map(object) : [];
  const bucketKeys = (b: Rec) => [key(b.metered_feature), key(b.limit_name)].filter(Boolean);
  const exact = buckets.find((b) => bucketKeys(b).some((id) => keys.includes(id)));
  const variants = keys.flatMap((k) => /(?:^|-)codex-(.+)$/.exec(k)?.[1] ?? []);
  const matches = buckets.filter((b) => bucketKeys(b).some((id) => variants.some((v) => `-${id}-`.includes(`-${v}-`))));
  return windowsOf((exact ?? (matches.length === 1 ? matches[0] : undefined))?.rate_limit ?? root.rate_limit, now);
}

function windowsOf(rateLimit: unknown, now: number) {
  const limit = object(rateLimit);
  return [limit.primary_window, limit.secondary_window].flatMap((w, i) => {
    const raw = object(w);
    const percent = num(raw.used_percent);
    if (percent === undefined) return [];
    const seconds = num(raw.limit_window_seconds);
    const reset = num(raw.reset_at);
    const relative = num(raw.reset_after_seconds);
    return [{ usedPercent: Math.max(0, Math.min(100, percent)),
      windowMinutes: seconds && seconds > 0 ? Math.ceil(seconds / 60) : num(raw.window_minutes) ?? (i ? 10080 : 300),
      ...(reset && reset > 0 ? { resetsAt: reset >= 1e12 ? reset : reset * 1000 }
        : relative !== undefined && relative >= 0 ? { resetsAt: now + relative * 1000 } : {}) }];
  });
}

const words = (id: string) => id.split(/[_\-\s]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
const label = (minutes: number) => minutes === 10080 ? "week" : minutes % 1440 === 0 ? `${minutes / 1440}d` : `${Math.round(minutes / 60)}h`;

/** The usage answer as the chat's /usage report. `resets`: the saved resets' own answer, when there are any. */
export function codexUsage(payload: unknown, resets: unknown, now: number) {
  const root = object(payload);
  const buckets = Array.isArray(root.additional_rate_limits) ? root.additional_rate_limits.map(object) : [];
  const windows = [{ scope: "", limit: root.rate_limit }, ...buckets.map((b) => ({ scope: String(b.limit_name || words(String(b.metered_feature ?? ""))), limit: b.rate_limit }))]
    .flatMap(({ scope, limit }) => windowsOf(limit, now).map((w) => ({
      id: `${scope || "codex"}:${w.windowMinutes}`, label: label(w.windowMinutes), usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null, ...(scope ? { scope } : {}),
    })));
  const available = num(object(root.rate_limit_reset_credits).available_count);
  const list = object(resets).credits;
  const ends = (Array.isArray(list) ? list.map(object) : []).filter((c) => c.status === "available")
    .map((c) => typeof c.expires_at === "string" ? Date.parse(c.expires_at) : (num(c.expires_at) ?? NaN) * 1000).filter((t) => t > now);
  const credits = object(root.credits);
  const plan = typeof root.plan_type === "string" && root.plan_type !== "unknown" ? words(root.plan_type) : null;
  return {
    name: "Codex", plan, windows, at: now,
    ...(available === undefined ? {} : { resets: { available, expiresAt: ends.length ? Math.min(...ends) : null } }),
    ...(credits.unlimited === true ? { credits: { label: "Credits", value: "Unlimited", usedPercent: null } }
      : credits.has_credits === true && credits.balance != null ? { credits: { label: "Credits", value: String(credits.balance), usedPercent: null } } : {}),
  };
}

export default function quotaExtension(pi: Pi): void {
  if (process.env.HERDR_CHAT_HOST !== "1") return;
  let ctx: Ctx | undefined;
  let model: Model | undefined;
  let refresh: QuotaRefresh | undefined;
  let controller: AbortController | undefined;
  let active = false;
  let readNow: (() => Promise<number | void>) | undefined;
  const stop = () => {
    refresh?.stop();
    refresh = undefined;
    controller?.abort();
    readNow = undefined;
    ctx?.ui?.setStatus?.(statusKey, undefined);
    ctx?.ui?.setStatus?.(usageKey, undefined);
  };
  const start = (next: Ctx, nextModel = next.model) => {
    stop();
    ctx = next;
    model = nextModel;
    if (ctx.mode !== "rpc" || model?.provider !== provider || !ctx.ui?.setStatus) return;
    const selected = model;
    const { signal } = controller = new AbortController();
    const read = async () => {
      const auth = await next.modelRegistry?.getProviderAuth?.(provider);
      if (refresh !== poll) return;
      const token = auth?.auth?.apiKey;
      const id = token && accountId(token);
      const clear = () => { next.ui?.setStatus?.(statusKey, undefined); next.ui?.setStatus?.(usageKey, undefined); };
      if (!id) { clear(); return 300_000; }
      const get = (url: string) => fetch(url, {
        redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
        headers: { Authorization: `Bearer ${token}`, "ChatGPT-Account-Id": id, Accept: "application/json" },
      });
      const response = await get(usageUrl);
      if (refresh !== poll) return;
      if (response.status === 429) {
        const header = response.headers.get("retry-after");
        const ms = header && !/^\d+$/.test(header) ? Date.parse(header) - Date.now() : Number(header) * 1000;
        return Number.isFinite(ms) ? Math.max(60_000, ms) : 60_000;
      }
      if (response.status === 401 || response.status === 403) {
        clear();
        return 300_000;
      }
      if (!response.ok) return 60_000;
      const payload: unknown = await response.json();
      if (refresh !== poll) return;
      const capturedAt = Date.now();
      const windows = codexWindows(payload, selected, capturedAt);
      next.ui?.setStatus?.(statusKey, windows.length ? JSON.stringify({ provider, model: selected.id, capturedAt, windows }) : undefined);
      // When the saved resets expire is in an answer of its own, asked for only while there are any.
      const saved = num(object(object(payload).rate_limit_reset_credits).available_count) ?? 0;
      const resets: unknown = saved > 0 ? await get(resetsUrl).then((r) => r.ok ? r.json() : null).catch(() => null) : null;
      if (refresh === poll) next.ui?.setStatus?.(usageKey, JSON.stringify(codexUsage(payload, resets, capturedAt)));
    };
    const poll = new QuotaRefresh(read);
    readNow = read;
    refresh = poll;
    poll.activity(active);
  };
  pi.registerCommand?.(usageCommand, {
    description: "Read the account's usage for the chat's /usage",
    handler: async () => { await readNow?.().catch(() => {}); }, // a failed read leaves the last one, with its time
  });
  pi.on("session_start", (_ev, next) => { active = false; start(next); });
  pi.on("model_select", (ev, next) => start(next, ev.model ?? next.model));
  pi.on("agent_start", () => { active = true; refresh?.activity(true); });
  pi.on("message_end", () => refresh?.request());
  pi.on("agent_end", () => { active = false; refresh?.activity(false); });
  pi.on("session_shutdown", stop);
}
