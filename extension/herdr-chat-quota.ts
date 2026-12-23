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
type Pi = { on(event: string, callback: (event: { model?: Model }, ctx: Ctx) => void): void };
type Rec = Record<string, unknown>;
const object = (x: unknown): Rec => (x && typeof x === "object" && !Array.isArray(x) ? x as Rec : {});
const num = (x: unknown) => typeof x === "number" && Number.isFinite(x) ? x : undefined;
const provider = "openai-codex";
const statusKey = "herdr-chat.subscription.v2";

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
  const limit = object((exact ?? (matches.length === 1 ? matches[0] : undefined))?.rate_limit ?? root.rate_limit);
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

export default function quotaExtension(pi: Pi): void {
  if (process.env.HERDR_CHAT_HOST !== "1") return;
  let ctx: Ctx | undefined;
  let model: Model | undefined;
  let refresh: QuotaRefresh | undefined;
  let controller: AbortController | undefined;
  let active = false;
  const stop = () => {
    refresh?.stop();
    refresh = undefined;
    controller?.abort();
    ctx?.ui?.setStatus?.(statusKey, undefined);
  };
  const start = (next: Ctx, nextModel = next.model) => {
    stop();
    ctx = next;
    model = nextModel;
    if (ctx.mode !== "rpc" || model?.provider !== provider || !ctx.ui?.setStatus) return;
    const selected = model;
    const poll = new QuotaRefresh(async () => {
      const auth = await next.modelRegistry?.getProviderAuth?.(provider);
      if (refresh !== poll) return;
      const token = auth?.auth?.apiKey;
      const id = token && accountId(token);
      if (!id) { next.ui?.setStatus?.(statusKey, undefined); return 300_000; }
      controller = new AbortController();
      const response = await fetch("https://chatgpt.com/backend-api/wham/usage", {
        redirect: "error", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        headers: { Authorization: `Bearer ${token}`, "ChatGPT-Account-Id": id, Accept: "application/json" },
      });
      if (refresh !== poll) return;
      if (response.status === 429) {
        const header = response.headers.get("retry-after");
        const ms = header && !/^\d+$/.test(header) ? Date.parse(header) - Date.now() : Number(header) * 1000;
        return Number.isFinite(ms) ? Math.max(60_000, ms) : 60_000;
      }
      if (response.status === 401 || response.status === 403) {
        next.ui?.setStatus?.(statusKey, undefined);
        return 300_000;
      }
      if (!response.ok) return 60_000;
      const payload: unknown = await response.json();
      if (refresh !== poll) return;
      const capturedAt = Date.now();
      const windows = codexWindows(payload, selected, capturedAt);
      next.ui?.setStatus?.(statusKey, windows.length ? JSON.stringify({ provider, model: selected.id, capturedAt, windows }) : undefined);
    });
    refresh = poll;
    poll.activity(active);
  };
  pi.on("session_start", (_ev, next) => { active = false; start(next); });
  pi.on("model_select", (ev, next) => start(next, ev.model ?? next.model));
  pi.on("agent_start", () => { active = true; refresh?.activity(true); });
  pi.on("message_end", () => refresh?.request());
  pi.on("agent_end", () => { active = false; refresh?.activity(false); });
  pi.on("session_shutdown", stop);
}
