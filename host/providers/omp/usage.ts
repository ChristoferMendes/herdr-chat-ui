// `omp usage --json` as the chat's /usage report (types.ts `AccountUsage`): omp signs in to several accounts and
// reports each. `--redact` leaves out who they belong to, and only numbers and plan names are read here.
import type { AccountUsage } from "../types.ts";
import { accountName, planName, windowLabel, words } from "../usage.ts";
import { num, str } from "../../tools.ts";

type Rec = Record<string, any>;

export const OMP_USAGE_ARGS = ["usage", "--json", "--redact"];

export function ompAccounts(out: string): AccountUsage[] {
  const reports: Rec[] = JSON.parse(out)?.reports ?? [];
  return reports.flatMap((r) => {
    const windows = (Array.isArray(r?.limits) ? r.limits as Rec[] : []).flatMap((l) => {
      const used = num(l?.amount?.usedFraction);
      if (used === undefined) return [];
      const ms = num(l.window?.durationMs);
      const scope = str(l.scope?.modelId) || (str(l.scope?.tier) && words(l.scope.tier));
      return [{
        id: String(l.id), label: windowLabel(ms && ms / 60_000, str(l.window?.label) || str(l.label) || String(l.id)),
        usedPercent: Math.round(used * 1000) / 10, resetsAt: num(l.window?.resetsAt) ?? null, ...(scope ? { scope } : {}),
      }];
    });
    const available = num(r?.resetCredits?.availableCount);
    if (!windows.length && available === undefined) return [];
    return [{
      name: accountName(String(r.provider ?? "")), plan: planName(r.metadata?.planType), windows,
      ...(available === undefined ? {} : { resets: { available, expiresAt: null } }),
    }];
  });
}
