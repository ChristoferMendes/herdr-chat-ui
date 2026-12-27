import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { setShared, shared } from "herdr";

// Herdr persists shared values in shared.json, also read by the optional shell hooks.
const KEY = "herdr-chat.launch-mode";
export const launchesInTerminal = () => shared(KEY) === "terminal";
export const nativeHeaderKey = (pane) => `chat.native-header.${pane}`;

export function launchModeSwitch(t, id) {
  const terminal = launchesInTerminal();
  const label = `Default: ${terminal ? "Terminal" : "Chat"}`;
  return h_flex().id(id).h(22).px(5).gap(6).items_center().flex_none().rounded(4)
    .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
    .accessibility_label(label).tooltip("Choose where new agents open. Existing sessions stay open as they are.")
    .on_click((_e, cx) => {
      cx.stop_propagation();
      setShared(KEY, launchesInTerminal() ? "chat" : "terminal");
    })
    .child(div().w(26).h(14).p(2).flex().rounded(7).bg(terminal ? t.accent : t.hover)
      .when(terminal, (e) => e.justify_end())
      .child(div().size(10).rounded(5).bg(terminal ? t.accent_foreground : t.muted)))
    .child(label);
}
