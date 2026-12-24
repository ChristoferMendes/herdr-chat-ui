// What sits around the composer (visual-v2.md §1, §4): the footer row's
// controls (model/effort chip, the subscription limits,
// extension status chips with their "+N" popover), the widget trays, the queue
// lanes, the plan strip, and the empty state's title.
// Extension-agnostic: statuses and widgets are shown by key, as sent.

import { div } from "gpui-kit";
import { v_flex, h_flex, HoverCard, Popover } from "gpui-base";
import { alpha, icon, money, providerIcon, resetTime, spans, spansText, spinner } from "./util.js";
import { withKey } from "./shortcuts.js";
import { planProgress, planSteps } from "./cards.js";
import { fitQuota, isQuotaStatus, limitTitle, QUOTA_BAR_GAP, QUOTA_BAR_WIDTH, QUOTA_PADDING, QUOTA_WINDOW_GAP, quotaWindows } from "./quota.js";

const STATUS_MAX = 28;
// A text chip's width estimate (px), its text cut at `max` characters.
const chipW = (text, max = Infinity) => Math.min(max, [...text].length) * 6.3 + 18;
// Match the Pi footer's thresholds for remaining quota.
export const quotaColor = (remaining, t) => remaining >= 50 ? t.ansi2 : remaining >= 20 ? t.ansi3 : t.ansi1;

// The footer's reserve right of its left-hand chips (the gap before the send button): the limits
// and the statuses both fit inside what it leaves.
const FOOTER_RESERVE = 40;

function limitsTip(limits, account, now) {
  const rows = limits.map((l) => `${l.label}: ${l.remainingPercent}% remaining, ${100 - l.remainingPercent}% used${l.resetsAt ? `, resets ${resetTime(l.resetsAt, now)}` : ""}`);
  return [`${account} subscription quota`, ...rows].join(" · ");
}

export function quotaTrack(remaining, color, width, height, motionId) {
  return div().w(width).h(height).rounded(height / 2).bg(alpha(color, 0.20)).overflow_hidden().flex_none()
    .child(div().h_full().w(width * remaining / 100).rounded(height / 2).bg(color)
      .when(Boolean(motionId), (e) => e.id(motionId).transition("width", { duration: 200, easing: "ease-out" })));
}

function quotaMeter(window, fit, t) {
  const { remainingPercent, label } = window;
  const key = window.id ?? label;
  const color = quotaColor(remainingPercent, t);
  return h_flex().id(`quota-window-${key}`).items_center().gap(QUOTA_BAR_GAP).flex_none()
    .when(fit.labels, (e) => e.child(div().text_color(t.dim).child(label)))
    .child(quotaTrack(remainingPercent, color, fit.barWidth ?? QUOTA_BAR_WIDTH, 5, `quota-fill-${key}`))
    .when(fit.values, (e) => e.child(div().text_color(color).child(`${remainingPercent}%`)));
}

function chipEl(id, t, { tip, onClick, active } = {}) {
  let el = h_flex().id(id).h(28).px(8).gap(6).items_center().rounded(8).text_size(12).text_color(active ? t.foreground : t.muted)
    .flex_none();
  if (onClick) el = el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(onClick);
  if (active) el = el.bg(t.hover);
  if (tip) el = el.tooltip(tip);
  return el;
}

function surface(t) {
  return v_flex().p(4).gap(1).rounded(10).border_1().border_color(t.border).bg(t.popover).shadow_md();
}

export function quotaResetIn(resetsAt, now) {
  const minutes = Math.floor((resetsAt - now) / 60_000);
  if (minutes < 1) return "< 1m";
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function quotaCard(limits, account, now, t) {
  return surface(t).p(12).gap(10)
    .child(h_flex().gap(7).items_center().text_size(12).font_semibold().text_color(t.foreground)
      .child(icon("circle-half", 14).text_color(t.accent)).child(`${account} subscription quota`))
    .children(limits.map(({ label, remainingPercent, usedPercent, resetsAt }, i) => {
      const color = quotaColor(remainingPercent, t);
      return v_flex().gap(5).when(i > 0, (e) => e.pt(9).border_t_1().border_color(t.border))
        .child(h_flex().justify_between().items_center().gap(10).text_size(12)
          .child(div().text_color(t.foreground).child(limitTitle(label)))
          .child(h_flex().items_center().gap(4).flex_none()
            .child(div().text_color(color).font_semibold().child(`${remainingPercent}%`))
            .child(div().text_size(11).text_color(t.muted).child("remaining"))))
        .child(quotaTrack(remainingPercent, color, 218, 6))
        .child(h_flex().justify_between().items_center().gap(6).text_size(11).text_color(t.muted)
          .child(div().child(`${usedPercent}% used`))
          .when(Boolean(resetsAt), (e) => e.child(div().child(`Resets in ${quotaResetIn(resetsAt, now)}`))))
        .when(Boolean(resetsAt), (e) => e.child(h_flex().items_center().gap(5).text_size(11).text_color(t.dim)
          .child(icon("clock", 11).text_color(t.dim)).child(resetTime(resetsAt, now))));
    }));
}

// The composer footer's controls, left to right. `v` is the view (main.js).
// `width`: the room left of the send button. Narrow columns get narrower
// chips, never an overlap with the button (the row also clips):
// The model name shortens before its effort does. Permission mode becomes an icon
// in narrow panes, and the quota chip fits as many windows as it can.
export function footerTier(width) {
  return width < 200 ? "xs" : width < 300 ? "sm" : width < 520 ? "md" : "full";
}

export function footerControls(v, t, { width }) {
  const s = v.store.state;
  const caps = s.capabilities ?? null;
  const tier = footerTier(width);
  v.footerTier = tier;
  const drawn = []; // the chips drawn, by name (the dump: footerChips)
  const tiny = width < 150;
  const left = [];
  const model = v.liveModel();
  const name = model?.name ?? model?.id ?? "Model";
  const provider = v.providerId();
  const small = width < 300;
  const effort = (caps?.thinkingLevels?.length ?? 0) > 1 && s.thinking
    ? (s.thinking === "xhigh" ? "XHigh" : s.thinking[0].toUpperCase() + s.thinking.slice(1)) : "";
  const label = small ? shortModel(name) : name;
  const nameMax = tiny ? 0 : tier === "xs" ? 70 : tier === "sm" ? 95 : tier === "md" ? 120 : 180;
  const modelTip = withKey(`${v.providerName()}${model ? ` · ${name} (${model.provider}/${model.id})` : ""}${effort ? ` · Effort: ${effort}` : ""} · /model`, "model");
  left.push(chipEl("chip-model", t, { tip: modelTip, onClick: (_e, cx) => v.control("chip:model", cx) }).when(tiny, (e) => e.px(6))
    .child(providerIcon(provider, 13))
    .when(!tiny, (e) => e.child(div().max_w(nameMax).truncate().child(label)))
    .when(Boolean(effort), (e) => e.child(div().flex_none().text_color(t.dim).child(effort)))
    .when(!small, (e) => e.child(icon("chevron-down", 11).text_color(t.dim))));
  drawn.push("model");
  let chipsW = (tiny ? 25 : 35 + Math.min(label.length * 6.5, nameMax)) + (effort ? 6 + effort.length * 6.5 : 0) + (small ? 0 : 17);
  const modes = caps?.permissionModes ?? [];
  if (modes.length) {
    const m = modes.find((x) => x.id === s.permissionMode);
    const label = m?.label ?? s.permissionMode ?? "mode";
    // Leave room for the account's quota before spelling out the permission mode.
    const iconOnly = tier !== "full";
    left.push(chipEl("chip-permission", t, { tip: withKey(withKey(`${label}: ${m?.description ?? "Permission mode"} · click to change`, "mode"), "cycleMode"), onClick: (_e, cx) => v.control("chip:permission", cx) })
      .when(iconOnly, (e) => e.px(6)).child(icon("shield", 12.5))
      .when(!iconOnly, (e) => e.child(div().max_w(120).truncate().child(label)).child(icon("chevron-down", 11).text_color(t.dim))));
    chipsW += iconOnly ? 27 : 54 + Math.min(label.length * 6.5, 120);
    drawn.push("permission");
  }
  const now = Date.now();
  const limits = v.limitsShown() ? quotaWindows(s, provider, now) : [];
  const fit = fitQuota(limits, width - chipsW - (tiny ? 6 : FOOTER_RESERVE));
  v.footerLimits = null;
  if (fit) {
    const account = provider !== "pi" ? v.providerName() : model?.provider === "anthropic" ? "Claude" : "Codex";
    const tip = limitsTip(limits, account, now);
    left.push(HoverCard.new("quota-details").anchor("bottom_left").open_delay(350).close_delay(150)
      .trigger(chipEl("chip-limits", t, { onClick: (_e, cx) => v.control("chip:usage", cx) }).accessibility_label(tip).px(QUOTA_PADDING).gap(QUOTA_WINDOW_GAP).text_size(11.5)
        .on_hover((hovered, cx) => { if (hovered) cx.notify(); })
        .children(fit.shown.map((w) => quotaMeter(w, fit, t))))
      .content(quotaCard(limits, account, now, t)));
    chipsW += fit.width;
    drawn.push("limits");
    const text = fit.labels ? fit.shown.map((w) => fit.values ? `${w.label} ${w.remainingPercent}%` : w.label).join(" · ") : "";
    v.footerLimits = { text, tip };
  }
  const cost = v.costShown() && tier === "full" ? s.usage?.cost : null;
  if (cost != null && chipW(money(cost)) <= width - chipsW - FOOTER_RESERVE) {
    left.push(chipEl("chip-cost", t, { tip: `${money(cost)} this session` }).text_size(11.5).text_color(t.dim).child(money(cost)));
    chipsW += chipW(money(cost));
    drawn.push("cost");
  }
  v.footerChips = drawn;
  // Statuses: as many chips as fit, then "+N".
  let room = small ? 0 : Math.max(0, width - chipsW - FOOTER_RESERVE);
  const list = caps?.extensionUi === false ? [] : v.visibleStatuses();
  const shown = [];
  for (const x of list) {
    const w = chipW(x.text, STATUS_MAX);
    if (w > room && shown.length < list.length) break;
    room -= w + 4;
    shown.push(x);
  }
  const extra = list.length - shown.length + (caps?.extensionUi === false ? 0 : v.hiddenStatuses().length);
  v.footerStatuses = { shown: shown.map((x) => x.key), extra }; // (the dump)
  const right = [];
  const chips = shown.map((x) => {
    const short = [...x.text].length > STATUS_MAX ? [...x.text].slice(0, STATUS_MAX - 1).join("") + "…" : x.text;
    return chipEl(`status-${x.key}`, t, { tip: `${x.key}: ${x.text}` }).px(6).text_size(11.5).cursor_pointer().hover((st) => st.bg(t.hover))
      .child(spans(short === x.text ? x.spans : [{ text: short }], t, t.dim));
  });
  if (extra > 0) chips.push(chipEl("status-more", t, { tip: "All extension statuses", active: v.statusesOpen }).px(6).text_size(11.5)
    .cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.foreground)).child(`+${extra}`));
  // The chips are the popover's trigger: a click on any lists them all (and hides some).
  if (chips.length) {
    right.push(Popover.new("statuses").anchor("bottom_right").open(Boolean(v.statusesOpen))
      .on_open_change((open, cx) => v.setStatusesOpen(open, cx))
      .trigger(h_flex().id("statuses").gap(2).items_center().children(chips))
      .content(statusesPopover(v, t)));
  }
  return h_flex().flex_1().min_w(0).gap(2).items_center().overflow_hidden()
    .children(left)
    .child(div().flex_1().min_w(tiny ? 2 : 8))
    .children(right);
}

// "Claude Haiku 4.5" → "Haiku 4.5"; "GPT-5.6 Luna" → "GPT-5.6 Luna" (no vendor word to drop).
function shortModel(name) {
  return String(name).replace(/^(Claude|Anthropic|OpenAI|Google)\s+/i, "");
}

function statusesPopover(v, t) {
  const all = v.store.state.statuses.filter((x) => !isQuotaStatus(x.key) && spansText(x.spans).trim());
  const hidden = new Set(v.hiddenStatuses().map((x) => x.key));
  const rows = all.filter((x) => v.showHidden || !hidden.has(x.key)).map((x) => {
    const off = hidden.has(x.key);
    return h_flex().id(`st-row-${x.key}`).min_h(30).px(8).py(4).gap(10).items_start().rounded(7).hover((s) => s.bg(t.hover))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().text_size(11).text_color(t.dim).child(x.key))
        .child(div().text_size(12).opacity(off ? 0.5 : 1).child(spans(x.spans, t, t.foreground))))
      .child(div().id(`st-hide-${x.key}`).mt(2).p(3).rounded(5).cursor_pointer().text_color(t.dim).hover((s) => s.text_color(t.foreground).bg(t.raised))
        .tooltip(off ? "Show in the footer" : "Hide from the footer")
        .on_click((_e, cx) => v.control(`status:${off ? "show" : "hide"}:${x.key}`, cx)).child(icon(off ? "eye" : "eye-off", 12)));
  });
  return surface(t).w(340).max_h(360)
    .child(div().px(8).pt(4).pb(2).text_size(11).text_color(t.dim).child("Extension status"))
    .children(rows)
    .when(hidden.size > 0, (e) => e.child(h_flex().id("st-show-hidden").h(28).px(8).items_center().rounded(7).cursor_pointer().text_size(11.5).text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => v.control("status:toggle-hidden", cx))
      .child(v.showHidden ? "Hide the hidden ones" : `Show hidden (${hidden.size})`)));
}

// A widget's summary: its first line that says something (not only
// box-drawing, dashes or blanks).
const DECOR = /^[\s\u2500-\u259f\-=_~*·•.:|+#]*$/;
const RULED = /^[\u2500-\u259f\-=_~]{2,}.*[\u2500-\u259f\-=_~]{2,}$/; // "── queue ──": a heading rule
export function widgetSummary(w) {
  const line = w.lines.map((l) => spansText(l).trim()).find((x) => x && !DECOR.test(x) && !RULED.test(x));
  return line ?? w.key;
}

// Widgets (setWidget). All closed: one quiet line of their summaries.
// One open: a tray, each widget a row (summary, key dim) that opens to its lines.
export function widgetTray(v, list, t) {
  if (!list.length) return null;
  if (!list.some((w) => v.widgetOpen(w.key))) {
    return h_flex().w_full().h(22).px(6).gap(6).items_center().text_size(11.5).text_color(t.dim)
      .children(list.map((w, i) => h_flex().id(`widget-${w.key}`).min_w(0).gap(5).items_center().px(4).rounded(5).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.muted)).tooltip(`${w.key} · click to open`)
        .on_click((_e, cx) => v.control(`widget:${w.key}`, cx))
        .child(icon("chevron-right", 10)).child(div().min_w(0).truncate().child(widgetSummary(w)))));
  }
  return v_flex().w_full().rounded(10).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
    .children(list.map((w, i) => {
      const open = v.widgetOpen(w.key);
      return v_flex().when(i > 0, (e) => e.border_t_1().border_color(alpha(t.border, 0.6)))
        .child(h_flex().id(`widget-${w.key}`).h(28).px(10).gap(8).items_center().cursor_pointer().text_size(12)
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => v.control(`widget:${w.key}`, cx))
          .child(icon(open ? "chevron-down" : "chevron-right", 11).text_color(t.dim))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(open ? "" : widgetSummary(w)))
          .child(div().flex_none().text_size(10.5).text_color(t.dim).child(w.key)))
        .when(open, (e) => e.child(v_flex().px(10).pb(8).pl(29).gap(1).text_size(12).children(w.lines.map((l) => spans(l, t, t.muted)))));
    }));
}

// Queued steers and follow-ups: [label, text]. A subagent's report (an
// `hc send`, queue.steeringFrom / followUpFrom, set by the host) says so:
// "Report from t7 review".
export function queueLabels(s) {
  const label = (k, x, from) => (from ? [`Report from ${from}`, x.trim()] : [k, x]);
  return [...(s.queue.now ? [["Now", s.queue.now]] : []), ...s.queue.steering.map((x, i) => label("Steer", x, s.queue.steeringFrom?.[i])),
    ...s.queue.followUp.map((x, i) => label("Follow-up", x, s.queue.followUpFrom?.[i]))];
}

// What the agent is busy with: the title of the command (or other tool) it waits on, or null.
export function busyWith(items) {
  const it = items.findLast((i) => i.kind === "tool" && !i.parent && (i.status === "running" || i.status === "pending"));
  return it?.title || null;
}

// The message the person would send now with nothing typed: the newest of theirs that waits for the agent.
// `any`: a follow-up too (always so for an agent that takes nothing mid-run: Enter put it there).
export function waitingId(s, any = false) {
  const q = s.queue ?? {};
  const own = (ids, from) => (ids ?? []).filter((id, i) => id && !from?.[i]).at(-1) ?? null;
  return own(q.steeringIds, q.steeringFrom) ?? (any || s.capabilities?.steer === false ? own(q.followUpIds, q.followUpFrom) : null);
}

// The two lanes just above the composer (protocol v3.2), each first in,
// first out: steering (blue, the agent's next step), then the follow-ups
// (yellow, after this run). "Send now" on the person's own rows interrupts the
// agent for it; the message it is stopping for has a row of its own on top. A row the host can take back (queue.*Removable)
// opens for editing on a click, and has ⇄ (to the other lane) and ×.
// A report's row says who sent it.
export function queueChips(v, s, t) {
  const q = s.queue ?? {};
  const busy = busyWith(v.store.items);
  const lane = (kind, texts, ids, removable, from, color, iconName, title, when) => {
    if (!texts?.length) return null;
    const rows = texts.map((x, i) => {
      const id = ids?.[i] ?? null;
      const can = Boolean(id && removable?.[i]);
      // ⇄ to the steering lane only for an agent that takes steers.
      const movable = can && (kind === "steer" || s.capabilities?.steer !== false);
      const who = from?.[i] ?? null;
      const text = x.trim();
      const btn = (name, tip, what) => div().id(`queued-${name}-${kind}-${i}`).flex_none().p(3).rounded(5).cursor_pointer().text_color(t.dim)
        .hover((st) => st.text_color(t.foreground).bg(t.hover)).tooltip(tip)
        .on_click((_e, cx) => { cx.stop_propagation(); v.control(`queue:${what}:${id}`, cx); })
        .child(icon(name === "move" ? "arrow-left-right" : "x", 11.5));
      return h_flex().id(`queued-${kind}-${i}`).min_h(26).pl(10).pr(4).gap(6).items_center().text_size(12)
        .when(i > 0, (e) => e.border_t_1().border_color(alpha(color, 0.18)))
        .when(can, (e) => e.cursor_pointer().hover((st) => st.bg(alpha(color, 0.1))).tooltip("Click to edit it in the composer")
          .on_click((_e, cx) => v.control(`queue:edit:${id}`, cx)))
        .when(Boolean(who), (e) => e.child(div().flex_none().text_color(t.dim).child(`Report from ${who}`)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(text))
        .when(Boolean(id) && !who, (e) => e.child(div().id(`queued-now-${kind}-${i}`).flex_none().px(7).py(2).rounded(5).cursor_pointer()
          .text_size(11).font_medium().text_color(color).bg(alpha(color, 0.12)).hover((st) => st.bg(alpha(color, 0.24)))
          .tooltip("Interrupt the agent, so it reads this now")
          .on_click((_e, cx) => { cx.stop_propagation(); v.control(`queue:now:${id}`, cx); }).child("Send now")))
        .when(movable, (e) => e.child(btn("move",
          kind === "steer" ? "Leave it for after this run" : "Send it at the agent's next step", "move")))
        .when(can, (e) => e.child(btn("remove", "Remove from the queue", "remove")));
    });
    return v_flex().w_full().rounded(10).border_1().border_color(alpha(color, 0.35)).bg(alpha(color, 0.07)).overflow_hidden()
      .child(h_flex().h(22).px(10).gap(6).items_center().text_size(11).text_color(color)
        .child(icon(iconName, 11)).child(div().flex_none().child(texts.length > 1 ? `${title} · ${texts.length}` : title))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(when)))
      .children(rows);
  };
  const steer = lane("steer", q.steering, q.steeringIds, q.steeringRemovable, q.steeringFrom, t.ansi4, "corner-up-right", "On its way", busy ? `after ${busy}` : "at the agent's next step");
  const follow = lane("followUp", q.followUp, q.followUpIds, q.followUpRemovable, q.followUpFrom, t.ansi3, "clock", "Follow-up", "after this run");
  const now = q.now ? h_flex().id("queued-now").w_full().min_h(28).px(10).gap(6).items_center().rounded(10).border_1().border_color(alpha(t.accent, 0.45)).bg(alpha(t.accent, 0.1)).text_size(12)
    .child(spinner(11, t.accent)).child(div().flex_none().text_size(11).text_color(t.accent).child("Sending now"))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(q.now.trim())) : null;
  const all = [now, steer, follow].filter(Boolean);
  return all.length ? v_flex().w_full().gap(6).children(all) : null;
}

// The plan strip, right above the composer: "2/5", a progress bar and the
// current step. A click opens the full list above it; another closes it.
export function planStrip(v, s, t) {
  const plan = s.plan;
  if (!plan?.steps?.length) return null;
  const { done, total, current } = planProgress(plan);
  const finished = done === total;
  const open = v.planOpen;
  const BAR = 56;
  const head = h_flex().id("plan-strip").h(28).px(10).gap(8).items_center().text_size(12).cursor_pointer()
    .hover((st) => st.bg(t.hover)).tooltip(open ? "Hide the steps" : "Show every step")
    .on_click((_e, cx) => v.control("plan", cx))
    .child(icon(finished ? "circle-check" : "list-checks", 12).text_color(finished ? t.ansi2 : t.dim))
    .child(div().flex_none().text_color(t.muted).child(finished ? `${total}/${total} done` : `${done}/${total}`))
    .child(div().flex_none().w(BAR).h(4).rounded(2).bg(alpha(t.muted, 0.2))
      .child(div().h_full().rounded(2).w(Math.round((BAR * done) / total)).bg(finished ? t.ansi2 : t.accent)))
    .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(finished ? "" : current ?? ""))
    .child(icon(open ? "chevron-down" : "chevron-up", 11).text_color(t.dim));
  return v_flex().w_full().rounded(10).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
    .when(open, (e) => e.child(div().id("plan-steps").max_h(240).overflow_y_scroll().px(12).py(10).border_b_1().border_color(alpha(t.border, 0.6))
      .child(planSteps(plan, t))))
    .child(head);
}

// The branch of the chat's folder (host git.ts, state.git), right of the hint
// line under the composer; a detached HEAD shows its commit. A click copies it.
export function branchChip(v, t, { width }) {
  const g = v.store.state.git;
  const name = g?.name ?? null;
  v.branchShown = name;
  if (!name) return null;
  return h_flex().id("branch").flex_none().max_w(Math.max(60, Math.round(width * 0.45))).min_w(0).h(16).px(4).gap(4).items_center()
    .rounded(4).text_size(11).text_color(t.dim).cursor_pointer().hover((st) => st.bg(t.hover).text_color(t.muted))
    .on_click((_e, cx) => v.control("branch", cx))
    .child(icon(g.detached ? "git-commit" : "git-branch", 11))
    .child(div().min_w(0).truncate().child(name));
}

// A new chat: the agent's name and the folder it runs in.
export function emptyState(v, t) {
  const s = v.store.state;
  const cwd = (s.cwd || v.cwd || "").replace(v.homeDir, "~");
  return v_flex().items_center().gap(6).pb(20)
    .child(h_flex().gap(10).items_center().text_color(t.foreground)
      .child(providerIcon(v.providerId(), 26))
      .child(div().text_size(28).font_semibold().child(v.providerName())))
    .child(div().h(18).max_w_full().truncate().text_size(12.5).text_color(t.dim).child(cwd));
}
