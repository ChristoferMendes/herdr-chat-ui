import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { Picker, follow } from "./menus.js";
import { icon } from "./util.js";
import { modelRows } from "./models.js";

const tabLabel = (p) => p.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function effortMeter(it, level, width, t) {
  const count = it.levels.length;
  const first = it.levels[0] === "off" ? 1 : 0;
  const step = width / (count - first);
  const fill = Math.max(0, it.levels.indexOf(level) + 1 - first);
  return div().relative().w(width).h(6).rounded(3).bg(t.input).overflow_hidden().flex_none()
    .child(div().id(`model-effort-fill-${it.value}`).h_full().w(fill * step).bg(t.accent)
      .transition("width", { duration: 170, easing: "ease-out" }))
    .children(Array.from({ length: count - first - 1 }, (_, i) =>
      div().absolute().top(0).bottom(0).left((i + 1) * step).w(1).bg(t.popover)));
}

function button(id, t, text, run, { glyph, tip, active = false, disabled = false } = {}) {
  let b = h_flex().id(id).h(22).flex_none().px(5).gap(4).items_center().rounded(5).text_size(11)
    .text_color(active ? t.accent : t.muted);
  if (active) b = b.bg(t.raised);
  if (tip) b = b.tooltip(tip);
  if (!disabled) b = b.cursor_pointer().hover((s) => s.bg(t.raised).text_color(t.foreground));
  // This lives inside a row that otherwise selects the model.
  b = b.on_click((_e, cx) => { cx.stop_propagation(); if (!disabled) run(cx); });
  if (glyph) b = b.child(icon(glyph, 12));
  if (text) b = b.child(text);
  return b;
}

export class ModelPicker extends Picker {
  constructor(models, preference, choose, change, { hint, showEffort = false, onError, width }) {
    super("model", "Model", [], choose, { hint, selectFirst: true });
    this.preference = preference;
    this.showEffortOnLoad = showEffort;
    this.change = change;
    this.onError = onError;
    this.width = width;
    this.archivedView = false;
    this.expandedEffort = null;
    this.saving = null;
    this.effortQueue = new Map();
    this.chooseAfterSave = null;
    this.setModels(models);
  }

  setModels(models, cx) {
    const selected = this.providers?.[this.scopes?.index ?? 0] ?? null;
    this.models = models;
    const providers = [...new Set(models.map((m) => m.provider))].sort();
    this.providers = [null, ...providers];
    this.scopes = providers.length > 1 ? {
      labels: ["All", ...providers.map(tabLabel)], index: Math.max(0, this.providers.indexOf(selected)),
      onChange: (_i, cx) => { this.expandedEffort = null; this.refresh(cx); },
    } : null;
    this.refresh(cx);
    if (this.showEffortOnLoad) {
      const current = this.items().findIndex((it) => it.current && it.levels.length > 1);
      if (current >= 0) {
        this.showEffortOnLoad = false;
        this.sel = current;
        this.expandedEffort = this.items()[current].value;
        follow(this, 10);
      }
    }
  }

  refresh(cx) {
    const { current, prefs, levels, effort } = this.preference();
    const provider = this.providers[this.scopes?.index ?? 0];
    const rows = modelRows(this.models, current, prefs, levels, effort).filter((it) => !provider || it.m.provider === provider);
    this.archivedCount = rows.filter((it) => it.archived).length;
    this.empty = this.archivedView ? "No archived models" : "No active models";
    this.setItems(rows.filter((it) => it.archived === this.archivedView), {}, cx);
    cx?.notify();
  }

  showArchived(archived, cx) {
    if (this.archivedView === archived) return;
    this.archivedView = archived;
    this.expandedEffort = null;
    this.stale = true;
    this.refresh(cx);
  }

  toolbar(t) {
    return h_flex().px(4).gap(4).items_center()
      .child(button("model-active", t, "Models", (cx) => this.showArchived(false, cx), { active: !this.archivedView }))
      .child(button("model-archived", t, `Archived (${this.archivedCount})`, (cx) => this.showArchived(true, cx), { glyph: "archive", active: this.archivedView }));
  }

  choose(i, cx) {
    if (this.archivedView) return;
    if (this.saving === "effort") {
      this.chooseAfterSave = this.items()[i ?? this.sel]?.value ?? null;
      return;
    }
    if (!this.saving) super.choose(i, cx);
  }

  shownEffort(it) {
    return this.effortQueue.get(it.value)?.level ?? it.shownEffort;
  }

  stepEffort(delta, cx) {
    const it = this.items()[this.sel];
    if (this.archivedView || !it || it.levels.length < 2) return;
    const at = it.levels.indexOf(this.shownEffort(it));
    const next = Math.max(0, Math.min(it.levels.length - 1, at + delta));
    if (next !== at) this.setEffort(it, it.levels[next], cx);
  }

  toggleEffort(it, cx) {
    if (this.saving === "preference" || it.levels.length < 2) return;
    const row = this.items().findIndex((x) => x.value === it.value);
    if (row >= 0) this.sel = row;
    this.expandedEffort = this.expandedEffort === it.value ? null : it.value;
    cx.notify();
  }

  // Draw the new level immediately. Fast key repeats update the pending target
  // while a save is in flight, rather than restarting the animation on each reply.
  setEffort(it, level, cx, { collapse = false } = {}) {
    if (this.saving === "preference" || it.archived || !it.levels.includes(level)) return;
    if (collapse) this.expandedEffort = null;
    this.effortQueue.set(it.value, { it, level });
    cx.notify();
    if (this.saving === "effort") return;
    this.saving = "effort";
    cx.spawn(async (cx) => {
      let failed = false;
      try {
        while (this.effortQueue.size) {
          const [key, pending] = this.effortQueue.entries().next().value;
          try { await this.change(pending.it, "effort", pending.level, cx); }
          catch (e) { failed = true; this.onError(e, cx); }
          const latest = this.effortQueue.get(key);
          this.effortQueue.delete(key);
          // Revisit a row if another arrow changed the level while its save was running.
          if (latest !== pending) this.effortQueue.set(key, latest);
          this.refresh(cx);
        }
      } finally {
        this.saving = null;
        const picked = this.chooseAfterSave;
        this.chooseAfterSave = null;
        const row = !failed && !this.archivedView && this.items().find((it) => it.value === picked);
        if (row) this.onChoose(row, cx);
        cx.notify();
      }
    });
  }

  saveRow(it, kind, value, cx) {
    if (this.saving) return;
    this.saving = "preference";
    cx.spawn(async (cx) => {
      try { await this.change(it, kind, value, cx); }
      catch (e) { this.onError(e, cx); }
      finally { this.saving = null; this.refresh(cx); }
    });
    cx.notify();
  }

  rowEnd(it, i, t) {
    const controls = h_flex().flex_none().items_center().gap(2);
    if (it.archived) return controls.child(button(`model-restore-${i}`, t, null, (cx) => this.saveRow(it, "archive", false, cx),
      { glyph: "archive-restore", tip: "Restore model", disabled: this.saving }));
    if (it.levels.length > 1) {
      const level = this.shownEffort(it);
      const compact = this.width() < 360;
      controls.child(button(`model-effort-${i}`, t, null, (cx) => this.toggleEffort(it, cx),
        { tip: `Effort: ${level ?? "default"} · ← decrease · → increase`, active: this.expandedEffort === it.value, disabled: this.saving === "preference" })
        .w(compact ? 48 : 126).gap(6).child(effortMeter(it, level, compact ? 38 : 54, t))
        .when(!compact, (e) => e.child(div().flex_1().truncate().child(level ?? "Effort")).child(icon("chevron-down", 8))));
    }
    return controls
      .child(button(`model-pin-${i}`, t, null, (cx) => this.saveRow(it, "pin", !it.pinned, cx),
        { glyph: "pin", tip: it.pinned ? "Unpin model" : "Pin model", active: it.pinned, disabled: this.saving }))
      .child(button(`model-archive-${i}`, t, null, (cx) => this.saveRow(it, "archive", true, cx),
        { glyph: "archive", tip: "Archive model", disabled: this.saving }));
  }

  belowRow(it, i, t) {
    if (it.archived || it.value !== this.expandedEffort || it.levels.length < 2) return null;
    return h_flex().px(12).py(3).gap(3).flex_wrap().items_center().rounded(5).bg(t.surface)
      .child(div().px(3).text_size(11).text_color(t.dim).child("Effort"))
      .children(it.levels.map((level) => button(`model-level-${i}-${level}`, t, level, (cx) => this.setEffort(it, level, cx, { collapse: true }),
        { active: this.shownEffort(it) === level, disabled: this.saving === "preference" })));
  }

  // Uses the same handlers as the controls; useful for checking the picker without moving the pointer.
  control(action, cx) {
    if (action === "archived") return this.showArchived(!this.archivedView, cx);
    const [kind, index, level] = action.split(":");
    const it = this.items()[Number(index)];
    if (!it) return;
    if (kind === "effort") return this.toggleEffort(it, cx);
    if (kind === "level") return this.setEffort(it, level, cx, { collapse: true });
    if (kind === "pin" && !it.archived) return this.saveRow(it, "pin", !it.pinned, cx);
    if (kind === "archive") return this.saveRow(it, "archive", !it.archived, cx);
  }
}
