// The chat's own toolbar when the layout does not draw a chat-aware pane header.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { launchModeSwitch } from "./launch-mode.js";
import { icon, providerIcon, spinner, tildePath } from "./util.js";

export function inChatHeader(chat, t) {
  const s = chat.store.state;
  const name = chat.providerName();
  const cwd = s.cwd || chat.cwd || "";
  return h_flex().id("chat-pane-toolbar").h(32).w_full().flex_none().px(10).gap(8).items_center()
    .bg(t.background).border_b_1().border_color(t.border).text_size(12)
    .child(providerIcon(chat.providerId(), 14))
    .child(div().max_w(180).truncate().font_medium().child(name))
    .child(div().flex_1().min_w(0).truncate().text_color(t.dim)
      .when(Boolean(cwd), (e) => e.tooltip(cwd)).child(cwd ? tildePath(cwd, chat.homeDir) : ""))
    .when(Boolean(s.dialog), (e) => e.child(div().flex_none().text_color(t.blocked).child("Needs you")))
    .when(!s.dialog && chat.working(), (e) => e.child(spinner(12, t.working)))
    .child(launchModeSwitch(t, "chat-launch-mode"))
    .when(s.capabilities?.tui !== false, (e) => e.child(h_flex().id("chat-open-terminal").h(22).px(6).gap(5).items_center()
      .flex_none().rounded(4).cursor_pointer().text_color(t.muted).hover((a) => a.bg(t.hover).text_color(t.foreground))
      .tooltip(`Continue this session in ${name}'s terminal UI`)
      .on_click((_e, cx) => chat.shortcut("tui", cx))
      .child(icon("terminal", 13)).child("Terminal")));
}
