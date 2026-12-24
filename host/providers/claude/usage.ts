// Claude Code's `get_usage` answer as the chat's /usage report (types.ts `AccountUsage`).
import type { AccountUsage, UsageWindow } from "../types.ts";
import { amount, planName, words } from "../usage.ts";
import { num, str } from "../../tools.ts";

type Rec = Record<string, any>;

const LENGTHS: Record<string, string> = { five_hour: "5h", seven_day: "week" };
/** What the narrower weekly windows count, where the id alone doesn't say it. */
const SCOPES: Record<string, string> = { oauth_apps: "Connected apps" };

/** `five_hour`, `seven_day`, and the windows inside them (`seven_day_opus`): the account's own first. */
function windows(limits: Rec): UsageWindow[] {
  const out: UsageWindow[] = [];
  for (const [id, w] of Object.entries(limits)) {
    const m = /^(five_hour|seven_day)(?:_(.+))?$/.exec(id);
    const usedPercent = num(w?.utilization_precise) ?? num(w?.utilization);
    if (!m || usedPercent === undefined) continue;
    const reset = Date.parse(str(w.resets_at) ?? "");
    out.push({
      id, label: LENGTHS[m[1]!]!, usedPercent, resetsAt: Number.isFinite(reset) ? reset : null,
      ...(m[2] ? { scope: SCOPES[m[2]] ?? words(m[2]) } : {}),
    });
  }
  return out.sort((a, b) => Number(Boolean(a.scope)) - Number(Boolean(b.scope)) || a.id.localeCompare(b.id));
}

/** Pay-as-you-go past the plan's limits, when the person turned it on. */
function extraUsage(x: Rec | null | undefined): AccountUsage["credits"] {
  if (!x?.is_enabled) return undefined;
  const unit = 10 ** (num(x.decimal_places) ?? 2);
  const used = (num(x.used_credits) ?? 0) / unit;
  const limit = num(x.monthly_limit);
  return {
    label: "Extra usage",
    value: limit === undefined ? `${amount(used, x.currency)} this month` : `${amount(used, x.currency)} of ${amount(limit / unit, x.currency)} this month`,
    usedPercent: num(x.utilization) ?? (limit ? (used / (limit / unit)) * 100 : null),
  };
}

/** Null when the account has no subscription limits (an API key, Bedrock, Vertex). */
export function claudeAccount(r: Rec): AccountUsage | null {
  if (r?.rate_limits_available !== true || !r.rate_limits) return null;
  const credits = extraUsage(r.rate_limits.extra_usage);
  const rows: Rec[] = Array.isArray(r.rate_limits.seven_day_breakdown?.rows) ? r.rate_limits.seven_day_breakdown.rows : [];
  const breakdown = rows
    .flatMap((x) => (str(x?.display_name) && (num(x.percent) ?? 0) > 0 ? [{ label: String(x.display_name), percent: num(x.percent)! }] : []))
    .sort((a, b) => b.percent - a.percent);
  return {
    name: "Claude", plan: planName(r.subscription_type), windows: windows(r.rate_limits),
    ...(credits ? { credits } : {}), ...(breakdown.length ? { breakdown } : {}),
  };
}
