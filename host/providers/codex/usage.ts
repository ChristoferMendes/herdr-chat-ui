// Codex's `account/rateLimits/read` and `account/usage/read` answers as the chat's /usage report (types.ts `AccountUsage`).
import type { AccountUsage, UsageWindow } from "../types.ts";
import { planName, windowLabel, words } from "../usage.ts";
import { num, str } from "../../tools.ts";

type Rec = Record<string, any>;

/** A bucket's windows; `scope` for one that isn't the account's own (a model with its own limit). */
function windows(bucket: Rec, scope?: string): UsageWindow[] {
  return ["primary", "secondary"].flatMap((id) => {
    const w: Rec | null | undefined = bucket[id];
    const usedPercent = num(w?.usedPercent);
    if (!w || usedPercent === undefined) return [];
    const resetsAt = num(w.resetsAt);
    return [{
      id: scope ? `${bucket.limitId}:${id}` : id, label: windowLabel(num(w.windowDurationMins), id), usedPercent,
      resetsAt: resetsAt === undefined ? null : resetsAt * 1000, ...(scope ? { scope } : {}),
    }];
  });
}

/** The saved resets: how many, and when the first of them goes away. */
function resets(x: Rec | null | undefined): AccountUsage["resets"] {
  const available = num(x?.availableCount);
  if (available === undefined) return undefined;
  const ends = (Array.isArray(x!.credits) ? x!.credits as Rec[] : [])
    .flatMap((c) => (c?.status === "available" && num(c.expiresAt) ? [num(c.expiresAt)! * 1000] : []));
  return { available, expiresAt: ends.length ? Math.min(...ends) : null };
}

function credits(own: Rec): AccountUsage["credits"] {
  const cap: Rec | null | undefined = own.individualLimit;
  if (cap && str(cap.limit) && cap.limit !== "unlimited") {
    const left = num(cap.remainingPercent);
    return { label: "Spend limit", value: `${cap.used} of ${cap.limit}`, usedPercent: left === undefined ? null : 100 - left };
  }
  if (own.credits?.unlimited) return { label: "Credits", value: "Unlimited", usedPercent: null };
  return own.credits?.hasCredits && str(own.credits.balance) ? { label: "Credits", value: String(own.credits.balance), usedPercent: null } : undefined;
}

/** Null when the account has no limits (an API key). `tokens`: the account/usage/read answer, null when Codex has none. */
export function codexAccount(limits: Rec, tokens: Rec | null): AccountUsage | null {
  const own: Rec | null | undefined = limits?.rateLimits;
  if (!own) return null;
  const others = Object.entries((limits.rateLimitsByLimitId ?? {}) as Record<string, Rec>).filter(([id, b]) => b && id !== (own.limitId ?? "codex"));
  const saved = resets(limits.rateLimitResetCredits);
  const paid = credits(own);
  const daily = (Array.isArray(tokens?.dailyUsageBuckets) ? tokens!.dailyUsageBuckets as Rec[] : [])
    .flatMap((d) => (str(d?.startDate) && num(d.tokens) !== undefined ? [{ date: String(d.startDate).slice(0, 10), tokens: num(d.tokens)! }] : []))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(-30);
  return {
    name: "Codex", plan: planName(own.planType),
    windows: [...windows(own), ...others.flatMap(([id, b]) => windows({ ...b, limitId: id }, str(b.limitName) || words(id)))],
    ...(saved ? { resets: saved } : {}), ...(paid ? { credits: paid } : {}), ...(daily.length ? { daily } : {}),
  };
}
