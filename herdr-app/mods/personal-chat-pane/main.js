// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "personal-chat-pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, terminals, theme, home, layout, setShared, shared } from "herdr";
import { launchModeSwitch, nativeHeaderKey } from "./launch-mode.js";

const CHAT_AGENTS = new Set(["pi", "claude", "codex", "agy", "omp", "devin"]);
const COLORED = new Set(["claude", "codex", "agy"]);

// Match the first visible tab frame, including the active child of a stack.
function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export default class Pane extends View {
  init() {
    this.hovered = false;
    this.confirm = 0;
    this.drawn = false;
    this.ack = null;
    this.owner = `${Date.now()}-${Math.random()}`;
  }

  // A layout entry is not proof that Herdr actually drew this header. A fresh
  // chat view keeps its own toolbar until this header has a nonzero size.
  reportHeader(pane, view, cx) {
    const layoutName = shared("layout");
    const current = this.ack;
    if (view ? current?.view === view && current.layout === layoutName : !current) return;
    const key = nativeHeaderKey(pane);
    const next = view ? { key, view, layout: layoutName, owner: this.owner } : null;
    this.ack = next;
    cx.timer.after(0, () => {
      if (this.ack !== next) return;
      if (next) setShared(key, next);
      else if (shared(key)?.owner === this.owner) setShared(key, null);
    });
  }

  close() {
    const key = this.ack?.key;
    this.ack = null;
    if (key && shared(key)?.owner === this.owner) setShared(key, null);
  }

  me() {
    return panes().find((p) => p.pane === props()?.pane);
  }

  button(t, id, icon, command, args) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/personal-chat-pane/${icon}.svg`).size(14));
  }

  // Terminal (a chat's pane) and Chat (its agent's terminal UI, in the same pane): one switch, in one place.
  toggle(t, pane, id, icon, label, tip, onClick, color = t.muted) {
    return h_flex().id(`ph-${id}-${pane}`).h(22).px(6).gap(5).items_center().rounded(4).flex_none()
      .text_color(color).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(svg(`mods/chat/icons/${icon}.svg`).size(13)).child(label);
  }

  // Going back ends the terminal UI: at once when it's idle, on a second click while it works.
  backToChat(terminal, busy, cx) {
    if (busy && Date.now() - this.confirm > 4000) {
      this.confirm = Date.now();
      cx.timer.after(4100, (cx) => cx.notify());
      return cx.notify();
    }
    this.confirm = 0;
    run(`new-chat.chat:${terminal}`);
  }

  render(cx) {
    const t = theme();
    const p = this.me();
    if (!p) return div();
    const pane = p.pane;
    const isChat = p.mod === "chat";
    const chat = isChat ? shared(`chat.header.${pane}`) : null;
    const name = chat?.name || p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = chat && CHAT_AGENTS.has(chat.provider)
      ? icon({ icon: `mods/chat/icons/providers/${chat.provider}.svg`, tint: !COLORED.has(chat.provider) }, 14, t.foreground)
      : icon(p.program, 14, t.dim);
    const st = chat?.status ?? p.status;
    const cwd = chat?.cwd || folder(p.cwd);
    const tui = Boolean(p.terminal && terminals().find((x) => x.address === p.terminal)?.labels?.["herdr-chat.tui"]);
    const busy = st === "working" || st === "blocked";
    const asking = tui && busy && Date.now() - this.confirm < 4000;
    const header = paneFrame(layout())?.header;
    const bottom = header?.position === "bottom";
    const showsChatControls = isChat && header?.reveal !== "hover";
    this.reportHeader(pane, showsChatControls && this.drawn ? chat?.view : null, cx);
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .when(bottom, el => el.border_t(1))
      .when(!bottom, el => el.border_b(1))
      .border_color(t.border)
      .text_size(12)
      .on_size_change((size, cx) => {
        const drawn = size.width > 0 && size.height > 0;
        if (this.drawn !== drawn) { this.drawn = drawn; cx.notify(); }
      })
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).when(Boolean(cwd), (el) => el.tooltip(cwd)).child(cwd))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
        .child(this.button(t, `ph-x-${pane}`, "close", isChat ? `chat.pane-exit:${pane}` : "pane.close", isChat ? undefined : { pane })))
      // Keep both controls at the end so the hover buttons don't move them.
      .when((showsChatControls || Boolean(p.terminal)) && !p.tab?.includes("/"), el => el.child(launchModeSwitch(t, `ph-launch-mode-${pane}`)))
      .when(showsChatControls && Boolean(chat?.tui), (el) => el.child(this.toggle(t, pane, "tui", "terminal", "Terminal", `Continue this session in ${chat.name}'s terminal UI`,
        () => { run("pane.focus", { pane }); run(`chat.pane-tui:${pane}`); })))
      .when(tui, (el) => el.child(this.toggle(t, pane, "chat", "message", asking ? "Stop the run and go back?" : "Chat", "Continue this session in the chat",
        (cx) => this.backToChat(p.terminal, busy, cx), asking ? t.blocked : t.muted)));
  }
}
