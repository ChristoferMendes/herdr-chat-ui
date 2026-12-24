// What the adapters share to build a /usage report (types.ts `AccountUsage`): labels only, no agent of its own.

/** A usage window's length as the chat shows it: "5h", "week", "3d"; `id` when the agent gives no length. */
export function windowLabel(mins: number | undefined, id: string): string {
  if (!mins || mins <= 0) return id;
  if (mins < 24 * 60) return `${Math.round(mins / 60)}h`;
  return mins === 7 * 24 * 60 ? "week" : `${Math.round(mins / (24 * 60))}d`;
}

/** An id as words: "self_serve_business" → "Self Serve Business". */
export const words = (id: string): string => id.split(/[_\-\s]+/).filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");

/** The plan an agent names by id ("plus", "pro"), null when it doesn't know it. */
export function planName(id: unknown): string | null {
  return typeof id === "string" && id && id !== "unknown" ? words(id) : null;
}

const ACCOUNTS: Record<string, string> = { "openai-codex": "Codex", anthropic: "Claude", "google-antigravity": "Antigravity", "github-copilot": "GitHub Copilot" };

/** The account behind a model provider's id, for an agent that signs in to several. */
export const accountName = (provider: string): string => ACCOUNTS[provider] ?? words(provider);

/** An amount in a currency's own notation ("$3.20"); the bare number and code for one Intl doesn't know. */
export function amount(value: number, currency: unknown): string {
  const code = typeof currency === "string" && currency ? currency.toUpperCase() : "USD";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(value);
  } catch {
    return `${value.toFixed(2)} ${code}`;
  }
}
