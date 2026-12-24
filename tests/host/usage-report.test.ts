// /usage through the real host: the account's usage as each agent reports it (`usage_report`), in one shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { Host, idle, ROOT } from "./harness.ts";
import { startClaude } from "../fake-claude/host.ts";
import { codexHost } from "../fake-codex/host.ts";
import { codexUsage } from "../../extension/herdr-chat-quota.ts";

const H5 = 1796040000, WEEK = 1796061600; // epoch seconds
const iso = (s: number) => new Date(s * 1000).toISOString();
const answered = (text: RegExp) => (x: any) => idle(x) && x.items.some((i: any) => i.kind === "assistant" && text.test(i.text) && !i.streaming);
const listed = (c: any) => c.state.commands.filter((x: any) => x.name === "usage").map((x: any) => [x.source, x.handler]);

test("claude: plan, windows (a model's own too), extra usage and what the week went to; the session's tokens per model", async () => {
  const h = await startClaude({ name: "claude-usage", speed: 4, scenario: {
    usage: {
      subscription_type: "max", rate_limits_available: true,
      rate_limits: {
        seven_day_opus: { utilization: 91, resets_at: iso(WEEK) }, five_hour: { utilization: 12, utilization_precise: 12.4, resets_at: iso(H5) },
        seven_day: { utilization: 46, resets_at: iso(WEEK) }, seven_day_sonnet: null,
        extra_usage: { is_enabled: true, monthly_limit: 5000, used_credits: 320, utilization: 6.4, currency: "USD", decimal_places: 2 },
        seven_day_breakdown: { rows: [{ key: "chat", display_name: "Claude", percent: 20 }, { key: "code", display_name: "Claude Code", percent: 80 }, { key: "x", display_name: "Other", percent: 0 }] },
      },
    },
    turns: [{ steps: [{ text: "finished" }] }],
  } });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    assert.deepEqual(listed(c), [["builtin", "client"]]);
    await c.req("send", { text: "hello" });
    await c.waitFor(answered(/finished/), 10_000);
    const r = await c.req("usage_report");
    assert.deepEqual(r.accounts, [{
      name: "Claude", plan: "Max",
      windows: [
        { id: "five_hour", label: "5h", usedPercent: 12.4, resetsAt: H5 * 1000 },
        { id: "seven_day", label: "week", usedPercent: 46, resetsAt: WEEK * 1000 },
        { id: "seven_day_opus", label: "week", usedPercent: 91, resetsAt: WEEK * 1000, scope: "Opus" },
      ],
      credits: { label: "Extra usage", value: "$3.20 of $50.00 this month", usedPercent: 6.4 },
      breakdown: [{ label: "Claude Code", percent: 80 }, { label: "Claude", percent: 20 }],
    }]);
    assert.equal(r.error, null);
    assert.equal(r.session.models.length, 1);
    assert.ok(r.session.models[0].output > 0 && r.session.models[0].cacheRead > 0);
  } finally { await h.stop(); }
});

test("codex: free resets and when the first expires, another model's own limit, tokens per day", async () => {
  const own = { limitId: "codex", limitName: null, planType: "plus", credits: { hasCredits: false, unlimited: false, balance: "0" }, primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: H5 }, secondary: { usedPercent: 76, windowDurationMins: 10080, resetsAt: WEEK } };
  const h = await codexHost({ name: "cx-usage", scenario: {
    rateLimits: {
      rateLimits: own, accountId: "acct-secret",
      rateLimitsByLimitId: { codex: own, codex_mini: { limitName: "Mini", primary: { usedPercent: 30, windowDurationMins: 300, resetsAt: H5 }, secondary: null } },
      rateLimitResetCredits: { availableCount: 2, credits: [{ id: "a", status: "available", expiresAt: WEEK + 500 }, { id: "b", status: "available", expiresAt: WEEK }, { id: "c", status: "redeemed", expiresAt: H5 }] },
    },
    accountUsage: { summary: {}, dailyUsageBuckets: [{ startDate: "2026-12-02", tokens: 20 }, { startDate: "2026-12-01", tokens: 10 }] },
  } });
  try {
    const c = h.client;
    await c.waitFor(idle, 10_000);
    const r = await c.req("usage_report");
    assert.deepEqual(r.accounts, [{
      name: "Codex", plan: "Plus",
      windows: [
        { id: "primary", label: "5h", usedPercent: 0, resetsAt: H5 * 1000 }, { id: "secondary", label: "week", usedPercent: 76, resetsAt: WEEK * 1000 },
        { id: "codex_mini:primary", label: "5h", usedPercent: 30, resetsAt: H5 * 1000, scope: "Mini" },
      ],
      resets: { available: 2, expiresAt: WEEK * 1000 },
      daily: [{ date: "2026-12-01", tokens: 10 }, { date: "2026-12-02", tokens: 20 }],
    }]);
    assert.ok(!JSON.stringify(r).includes("acct-secret"), "no account id reaches the chat");
  } finally { await h.stop(); }
});

test("codex without a subscription login: the error is said, the session's numbers still come", async () => {
  const h = await codexHost({ name: "cx-usage-none", scenario: {} });
  try {
    await h.client.waitFor(idle, 10_000);
    const r = await h.client.req("usage_report");
    assert.deepEqual([r.accounts, r.session.models], [[], []]);
    assert.match(r.error, /authentication required/);
  } finally { await h.stop(); }
});

test("pi: the chat's extension reads it on its own command, which is neither listed nor sent to the model", async () => {
  const account = { name: "Codex", plan: "Plus", at: 1, windows: [{ id: "codex:300", label: "5h", usedPercent: 5, resetsAt: H5 * 1000 }], resets: { available: 1, expiresAt: null } };
  const commands = [{ name: "herdr-chat-usage", description: "", source: "extension" }, { name: "mine", description: "", source: "extension" }];
  const h = new Host({ name: "pi-usage", scenario: {
    commands, extensionCommands: { "herdr-chat-usage": [{ ui: { method: "setStatus", statusKey: "herdr-chat.usage.v1", statusText: JSON.stringify(account) } }] },
  } });
  try {
    await h.start();
    const c = h.client;
    await c.waitFor((x) => idle(x) && x.state.commands.some((y: any) => y.name === "mine"), 10_000);
    assert.ok(!c.state.commands.some((x: any) => x.name === "herdr-chat-usage"));
    const r = await c.req("usage_report");
    assert.deepEqual(r.accounts, [account]);
    assert.deepEqual([c.state.statuses, c.items], [[], []], "it leaves no trace in the chat");
  } finally { await h.stop(); }
});

test("pi without the extension: nothing is sent to the model, and the panel says why there are no limits", async () => {
  const h = new Host({ name: "pi-usage-none", scenario: { commands: [] } });
  try {
    await h.start();
    await h.client.waitFor(idle, 10_000);
    const r = await h.client.req("usage_report");
    assert.deepEqual([r.accounts, r.error], [[], null]);
    assert.match(r.note, /^Pi reports limits for/);
    assert.equal(h.client.items.length, 0);
  } finally { await h.stop(); }
});

test("pi's extension: ChatGPT's usage answer as a report, with the saved resets' expiry", () => {
  const now = H5 * 1000 - 1000;
  const window = (used_percent: number, limit_window_seconds: number, reset_at: number) => ({ used_percent, limit_window_seconds, reset_at });
  const r = codexUsage({
    plan_type: "pro", email: "someone@example.com", account_id: "acct-secret", rate_limit: { primary_window: window(10, 18000, H5), secondary_window: window(50, 604800, WEEK) },
    additional_rate_limits: [{ limit_name: "Mini", metered_feature: "codex_mini", rate_limit: { primary_window: window(3, 18000, H5) } }],
    rate_limit_reset_credits: { available_count: 1 }, credits: { has_credits: true, unlimited: false, balance: "12.5" },
  }, { credits: [{ status: "available", expires_at: iso(WEEK) }] }, now);
  assert.deepEqual(r, {
    name: "Codex", plan: "Pro", at: now,
    windows: [
      { id: "codex:300", label: "5h", usedPercent: 10, resetsAt: H5 * 1000 }, { id: "codex:10080", label: "week", usedPercent: 50, resetsAt: WEEK * 1000 },
      { id: "Mini:300", label: "5h", usedPercent: 3, resetsAt: H5 * 1000, scope: "Mini" },
    ],
    resets: { available: 1, expiresAt: WEEK * 1000 }, credits: { label: "Credits", value: "12.5", usedPercent: null },
  });
});

const acp = async (provider: string, env: Record<string, string> = {}) => {
  const agent = join(ROOT, "tests", `fake-${provider}`, `fake-${provider}.mjs`);
  chmodSync(agent, 0o755);
  const h = new Host({ name: `${provider}-usage`, provider, agent });
  h.opts.env = { HOME: join(h.dir, "home"), PI_CODING_AGENT_DIR: "", XDG_DATA_HOME: "", ...env };
  await h.start();
  await h.client.waitFor(idle, 10_000);
  return h;
};

test("omp: every login's limits from `omp usage`, without who they belong to", async () => {
  const limit = (id: string, usedFraction: number, durationMs: number, scope = {}) => ({ id, label: id, scope, window: { id, durationMs, resetsAt: WEEK * 1000 }, amount: { usedFraction, unit: "percent" } });
  const h = await acp("omp", { FAKE_OMP_USAGE: JSON.stringify({ reports: [
    { provider: "openai-codex", limits: [limit("p", 0.123, 18_000_000)], resetCredits: { availableCount: 0 }, metadata: { planType: "plus", email: "someone@example.com" } },
    { provider: "anthropic", limits: [limit("w", 0.5, 604_800_000, { tier: "opus" })], metadata: {} },
  ] }) });
  try {
    const r = await h.client.req("usage_report");
    assert.deepEqual(r.accounts, [
      { name: "Codex", plan: "Plus", windows: [{ id: "p", label: "5h", usedPercent: 12.3, resetsAt: WEEK * 1000 }], resets: { available: 0, expiresAt: null } },
      { name: "Claude", plan: null, windows: [{ id: "w", label: "week", usedPercent: 50, resetsAt: WEEK * 1000, scope: "Opus" }] },
    ]);
  } finally { await h.stop(); }
});

test("devin: it reports no limits, and says so; the context is still there", async () => {
  const h = await acp("devin");
  try {
    const r = await h.client.req("usage_report");
    assert.deepEqual([r.accounts, r.note, r.error], [[], "Devin doesn't report its account's limits to the chat.", null]);
  } finally { await h.stop(); }
});
