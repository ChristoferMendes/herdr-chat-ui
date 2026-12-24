// The /usage panel: the account's limits, when each starts over, the free resets left, and this
// session's own numbers. One panel for every agent, drawn from the host's `usage_report`
// (protocol.md "The /usage panel"): what an agent doesn't report isn't drawn. It opens where the pickers
// do, above the composer, and takes the keyboard: ↑↓ scroll, R refreshes, Esc closes.

import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import * as base from "gpui-base"; // ScrollHandle: Herdr 0.1.15+, so looked up, not imported
import { alpha, count, icon, money, dayMonth, plural, providerIcon, resetTime, spinner } from "./util.js";
import { quotaColor, quotaResetIn, quotaTrack } from "./chrome.js";
import { limitTitle, quotaWindows } from "./quota.js";

const PAD = 14;
const GAP = 10;
const NARROW = 440; // below this the tiles stack
const DAY = 86_400_000;
const BARS = 30;

const percent = (n) => `${Math.round(n * 10) / 10}%`;
const left = (w) => Math.max(0, Math.min(100, 100 - w.usedPercent));

/** The days up to the last one reported, the ones without a report as 0: a gap in use shows as a gap. */
export function dailyBars(daily, max = BARS) {
  if (!daily?.length) return [];
  const by = new Map(daily.map((d) => [d.date, d.tokens]));
  const last = Date.parse(daily.at(-1).date), first = Date.parse(daily[0].date);
  if (!Number.isFinite(last) || !Number.isFinite(first)) return [];
  const n = Math.min(max, Math.round((last - first) / DAY) + 1);
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(last - (n - 1 - i) * DAY).toISOString().slice(0, 10);
    return { date, tokens: by.get(date) ?? 0 };
  });
}

/** What the free resets row says; null when the agent doesn't report any count. */
export function resetsText(resets, now) {
  if (!resets) return null;
  if (!resets.available) return { title: "No free resets available", detail: null };
  const ends = resets.expiresAt > now ? `${resets.available > 1 ? "The first expires" : "Expires"} in ${quotaResetIn(resets.expiresAt, now)} (${resetTime(resets.expiresAt, now)})` : null;
  return { title: `${plural(resets.available, "free reset")} available`, detail: ends };
}

export function sessionTotals(models) {
  const sum = (k) => (models ?? []).reduce((n, m) => n + (m[k] ?? 0), 0);
  const [input, output, cached] = [sum("input") + sum("cacheWrite"), sum("output"), sum("cacheRead")];
  return { input, output, cached, total: input + output + cached };
}

function dayName(date) {
  const d = new Date(`${date}T12:00:00`);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  return dayMonth(d);
}

export class UsagePanel {
  // v: the chat view (main.js).
  constructor(v, cx) {
    this.v = v;
    this.kind = "usage";
    this.focusHandle = cx.focus_handle();
    this.scroll = base.ScrollHandle?.new() ?? null;
    this.report = null;
    this.error = null;
    this.loading = false;
    this.at = 0; // the section ↑↓ scrolled to
    this.sections = 0;
  }

  get isOpen() {
    return this.v.picker === this;
  }

  // ---- as a picker (main.js drives whichever is open)
  items() { return []; }
  wheel() { return false; }
  choose() {}
  tab() {}
  focus() { this.focusHandle.focus(); }
  move(d) {
    this.at = Math.max(0, Math.min(this.sections - 1, this.at + d));
    this.scroll?.scroll_to_item(this.at);
  }

  opened(cx) {
    this.at = 0;
    this.scroll?.scroll_to_item(0);
    this.load(cx);
    // The countdowns move while it shows, and a window that starts over is read again.
    cx.spawn(async (cx) => {
      while (this.isOpen) {
        await cx.sleep(15_000);
        if (!this.isOpen) return;
        const now = Date.now(), r = this.report;
        if (r?.accounts.some((a) => a.windows.some((w) => w.resetsAt && w.resetsAt > r.at && w.resetsAt <= now))) this.load(cx);
        cx.notify();
      }
    });
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    const provider = this.v.providerId();
    cx.spawn(async (cx) => {
      try {
        const report = await this.v.req("usage_report", {}, cx, { timeout: 45_000 });
        this.report = { ...report, provider };
        this.error = report.error;
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      this.v.debug.mark();
      cx.notify();
    });
  }

  /** The accounts to draw: the report's, and until the first one comes, the limits the footer already shows. */
  accounts(now) {
    if (this.report?.provider === this.v.providerId()) return this.report.accounts;
    const windows = quotaWindows(this.v.store.state, this.v.providerId(), now);
    return windows.length ? [{ name: this.v.providerName(), plan: null, windows }] : [];
  }

  dump() {
    const now = Date.now();
    const s = this.v.store.state;
    return {
      height: Math.round(this.scroll?.content_size().height ?? 0), loading: this.loading, error: this.error, note: this.report?.note ?? null,
      accounts: this.accounts(now).map((a) => ({
        name: a.name, plan: a.plan, windows: a.windows.map((w) => [[w.scope, limitTitle(w.label)].filter(Boolean).join(" · "), percent(left(w)), w.resetsAt ? quotaResetIn(w.resetsAt, now) : null]),
        resets: resetsText(a.resets, now), credits: a.credits?.value ?? null, days: dailyBars(a.daily).length,
      })),
      session: { ...sessionTotals(this.report?.session?.models), context: s.usage?.percent ?? null },
    };
  }

  // ---- drawing

  view(t, actions, o) {
    const now = Date.now();
    const v = this.v;
    const W = o.width - 2 - 2 * PAD; // the content, inside the card's border and padding
    const accounts = this.accounts(now);
    // The agent's own account needs no heading; one signed in to somebody else's does (Pi on a Codex plan).
    const own = accounts.length === 1 && v.providerName().includes(accounts[0].name) ? accounts[0] : null;
    const known = this.report?.provider === v.providerId();
    const button = (id, name, tip, onClick) => div().id(id).flex_none().p(4).rounded(6).cursor_pointer().text_color(t.dim).tooltip(tip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(icon(name, 12.5));
    const readAt = Math.min(this.report?.at ?? now, ...accounts.map((a) => a.at ?? Infinity));
    const age = this.loading ? "Updating…" : known ? (now - readAt < 60_000 ? "Updated just now" : `Updated ${quotaResetIn(now, readAt)} ago`) : "";
    const header = h_flex().flex_none().h(42).px(PAD).gap(8).items_center().border_b_1().border_color(t.border)
      .child(providerIcon(v.providerId(), 15))
      .child(div().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(`${v.providerName()} usage`))
      .when(Boolean(own?.plan), (e) => e.child(pill(own.plan, t)))
      .child(div().flex_1())
      .child(div().flex_none().text_size(11).text_color(t.dim).child(age))
      .child(this.loading ? div().flex_none().p(4).child(spinner(12.5, t.dim)) : button("usage-refresh", "rotate", "Refresh (R)", (cx) => v.control("usage:refresh", cx)))
      .child(button("usage-close", "x", "Close (Esc)", (cx) => actions("herdrchat_escape", cx)));

    const sections = [];
    for (const a of accounts) sections.push(...this.account(a, a !== own, W, now, t));
    if (this.error) {
      sections.push(message(t, icon("alert", 13).text_color(t.ansi3), accounts.length ? `These may be out of date: ${this.error}` : `Couldn't read the limits: ${this.error}`));
    } else if (known && this.report.note && !accounts.length) sections.push(message(t, icon("info", 13).text_color(t.dim), this.report.note));
    else if (!accounts.length) sections.push(message(t, spinner(12.5, t.dim), "Reading the account's limits…"));
    sections.push(this.session(W, t));
    this.sections = sections.length;

    let body = v_flex().id("usage-body").max_h(Math.max(140, o.height - 44)).overflow_y_scroll().px(PAD).py(PAD).gap(PAD);
    if (this.scroll) body = body.track_scroll(this.scroll);
    return v_flex().id("usage-card").w_full().rounded(12).border_1().border_color(t.border).bg(t.popover).shadow_md().overflow_hidden()
      .key_context("HerdrChatMenu").track_focus(this.focusHandle)
      .on_action("herdrchat_escape", (_e, cx) => actions("herdrchat_escape", cx))
      .on_key_down((e, cx) => {
        if (e.modifiers.platform || e.modifiers.control || e.modifiers.alt) return;
        if (e.key === "r") v.control("usage:refresh", cx);
        else if (e.key === "up" || e.key === "down") actions(`herdrchat_${e.key}`, cx);
        else return;
        cx.stop_propagation();
      })
      .on_mouse_down_out((_e, cx) => o.onOutside(cx))
      .child(header)
      // The bar shows whenever there is more below: a short pane cuts the panel between two sections.
      .child(div().relative().child(body.children(sections.map((s) => s.flex_none())))
        .child(Scrollbar.vertical("usage-body").mode("always").absolute().inset_0()));
  }

  /** One account, as sections in the order they matter: how much is left, the free resets, then the rest. */
  account(a, heading, W, now, t) {
    const out = [];
    const main = a.windows.filter((w) => !w.scope), scoped = a.windows.filter((w) => w.scope);
    if (main.length || heading) {
      const stack = W < NARROW;
      const w = stack ? W : (W - GAP * (Math.max(1, main.length) - 1)) / Math.max(1, main.length);
      out.push(v_flex().gap(8)
        .when(heading, (e) => e.child(h_flex().gap(7).items_center().child(title(`${a.name} account`, t)).when(Boolean(a.plan), (x) => x.child(pill(a.plan, t)))))
        .when(main.length > 0, (e) => e.child((stack ? v_flex() : h_flex()).gap(GAP).children(main.map((x) => limitTile(x, w, now, t))))));
    }
    const resets = resetsText(a.resets, now);
    if (resets) out.push(resetsRow(resets, a.resets.available > 0, t));
    if (scoped.length) out.push(v_flex().gap(7).child(title("Separate limits", t)).children(scoped.map((x) => meterRow({
      label: `${x.scope} · ${limitTitle(x.label).toLowerCase()}`, fill: left(x), color: quotaColor(left(x), t), value: `${percent(left(x))} left`,
      tip: x.resetsAt > now ? `Resets in ${quotaResetIn(x.resetsAt, now)} (${resetTime(x.resetsAt, now)})` : null,
    }, W, t))));
    if (a.credits) {
      out.push(v_flex().gap(6)
        .child(h_flex().justify_between().gap(GAP).child(title(a.credits.label, t)).child(div().text_size(12).text_color(t.foreground).child(a.credits.value)))
        .when(a.credits.usedPercent != null, (e) => e.child(quotaTrack(Math.max(0, 100 - a.credits.usedPercent), quotaColor(100 - a.credits.usedPercent, t), W, 5))));
    }
    if (a.breakdown?.length > 1) out.push(v_flex().gap(7).child(title("This week's use went to", t)).children(a.breakdown.slice(0, 5).map((x) => meterRow({
      label: x.label, fill: Math.min(100, x.percent), color: t.accent, value: percent(x.percent),
    }, W, t))));
    const bars = dailyBars(a.daily, W < NARROW ? 14 : BARS);
    if (bars.length > 1) out.push(dailyChart(bars, W, t));
    return out;
  }

  /** This chat's own numbers: every agent has some. */
  session(W, t) {
    const s = this.v.store.state;
    const known = this.report?.provider === this.v.providerId();
    const models = known ? this.report.session.models : [];
    const sum = sessionTotals(models);
    const u = s.usage;
    const stats = [];
    if (u?.percent != null) stats.push(["Context", percent(u.percent), u.contextTokens != null && u.contextWindow ? `${count(u.contextTokens)} of ${count(u.contextWindow)} tokens` : "of the model's window"]);
    if (sum.total) stats.push(["Tokens", count(sum.total), [`${count(sum.input)} in`, `${count(sum.output)} out`, sum.cached && `${count(sum.cached)} cached`].filter(Boolean).join(" · ")]);
    if (u?.cost != null && this.v.costShown()) stats.push(["Cost", money(u.cost), "as the agent reports it"]);
    const names = models.filter((m) => m.model);
    return v_flex().gap(8).pt(PAD).border_t_1().border_color(t.border)
      .child(title("This session", t))
      .child(stats.length ? h_flex().gap(GAP).items_start().children(stats.map(([label, value, detail]) => v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(11).text_color(t.dim).child(label))
        .child(div().text_size(17).font_semibold().text_color(t.foreground).child(value))
        .child(div().text_size(11).truncate().text_color(t.muted).child(detail))))
        : div().text_size(12).text_color(t.dim).child("Nothing used yet."))
      .when(names.length > 1, (e) => e.child(v_flex().gap(7).pt(4).children(names.map((m) => {
        const n = sessionTotals([m]).total;
        return meterRow({ label: m.model.split("/").slice(1).join("/") || m.model, fill: (n / sum.total) * 100, color: t.accent, value: count(n) }, W, t);
      }))));
  }
}

const title = (text, t) => div().text_size(12).font_semibold().text_color(t.muted).child(text);

const pill = (text, t) => div().flex_none().px(7).py(1).rounded(6).text_size(10.5).font_semibold().bg(alpha(t.accent, 0.16)).text_color(t.foreground).child(text);

const message = (t, mark, text) => h_flex().gap(8).items_start().text_size(12).text_color(t.muted).child(div().flex_none().pt(2).child(mark)).child(div().flex_1().min_w(0).child(text));

/** A limit: what is left in large, the bar, what is used and when it starts over. */
function limitTile(w, width, now, t) {
  const rest = left(w);
  const color = quotaColor(rest, t);
  const state = rest <= 0 ? "Limit reached" : rest < 20 ? "Running low" : null;
  return v_flex().w(width).flex_none().p(12).gap(8).rounded(10).border_1().border_color(state ? alpha(color, 0.5) : t.border).bg(alpha(t.foreground, 0.03))
    .child(h_flex().h(16).justify_between().items_center().gap(6)
      .child(div().text_size(12).text_color(t.muted).child(limitTitle(w.label)))
      .when(Boolean(state), (e) => e.child(h_flex().gap(4).items_center().text_size(11).text_color(t.foreground).child(icon("alert", 11).text_color(color)).child(state))))
    .child(h_flex().items_end().gap(5)
      .child(div().text_size(24).line_height(1.15).font_semibold().text_color(t.foreground).child(percent(rest)))
      .child(div().pb(3).text_size(12).line_height(1.3).text_color(t.muted).child("left"))
      .child(div().flex_1())
      .child(div().pb(3).text_size(11.5).line_height(1.3).text_color(t.dim).child(`${percent(w.usedPercent)} used`)))
    .child(quotaTrack(rest, color, width - 26, 7, `usage-fill-${w.id ?? w.label}`))
    .child(h_flex().items_center().gap(5).text_size(11.5).text_color(t.muted)
      .child(icon("clock", 11).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().child(w.resetsAt == null ? "No reset time reported" : w.resetsAt > now ? `Resets in ${quotaResetIn(w.resetsAt, now)}` : "Has just reset"))
      .when(w.resetsAt > now, (e) => e.child(div().flex_none().text_color(t.dim).child(resetTime(w.resetsAt, now)))));
}

function resetsRow({ title: text, detail }, some, t) {
  return h_flex().id("usage-resets").px(12).py(9).gap(9).items_center().rounded(10).border_1()
    .border_color(some ? alpha(t.ansi2, 0.45) : t.border).bg(some ? alpha(t.ansi2, 0.10) : alpha(t.foreground, 0.03))
    .child(icon("rotate", 13).text_color(some ? t.ansi2 : t.dim))
    .child(div().flex_none().text_size(12.5).text_color(some ? t.foreground : t.muted).when(some, (e) => e.font_semibold()).child(text))
    .when(Boolean(detail), (e) => e.child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(detail)));
}

/** One line: a name, a bar, a value. */
function meterRow({ label, fill, color, value, tip }, W, t) {
  const name = Math.min(210, W * 0.42), end = 74;
  const row = h_flex().id(`usage-row-${label}`).h(18).gap(GAP).items_center().text_size(12)
    .child(div().w(name).flex_none().truncate().text_color(t.foreground).child(label))
    .child(quotaTrack(Math.max(0, fill), color, W - name - end - 2 * GAP, 5))
    .child(div().w(end).flex_none().text_right().text_color(t.muted).child(value));
  return tip ? row.tooltip(tip) : row;
}

/** Tokens per day: one hue, the last day at full strength, each day's number in its tooltip. */
function dailyChart(bars, W, t) {
  const H = 46, gap = 3;
  const peak = Math.max(...bars.map((b) => b.tokens));
  const w = (W - gap * (bars.length - 1)) / bars.length;
  const last = bars.at(-1);
  return v_flex().gap(7)
    .child(h_flex().justify_between().gap(GAP).child(title("Tokens per day", t))
      .child(div().text_size(11.5).text_color(t.muted).child(`${dayName(last.date)} ${count(last.tokens)} · peak ${count(peak)}`)))
    .child(h_flex().h(H).items_end().gap(gap).children(bars.map((b, i) => div().id(`usage-day-${b.date}`).w(w).h(H).flex_none().flex().flex_col().justify_end()
      .tooltip(`${dayName(b.date)}: ${count(b.tokens)} tokens`).hover((s) => s.bg(alpha(t.foreground, 0.06)))
      .child(div().w(w).h(b.tokens ? Math.max(2, (b.tokens / peak) * H) : 1).rounded_t(Math.min(3, w / 3)).bg(b.tokens ? alpha(t.accent, i === bars.length - 1 ? 1 : 0.55) : alpha(t.foreground, 0.12))))))
    .child(h_flex().justify_between().text_size(10.5).text_color(t.dim).child(dayName(bars[0].date)).child(dayName(last.date)));
}
