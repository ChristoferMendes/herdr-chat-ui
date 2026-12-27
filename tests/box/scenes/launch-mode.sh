#!/usr/bin/env bash
# Start on the stock Herdr layout and run the installer. Its chat header must
# be there without any manual layout edits. Test the + menu, launcher and shell hook.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
. /home/box/live/env
S=/home/box/live/launch-mode
by() { app status | jq -r "$1"; }
wait_for() { for _ in $(seq 100); do "$@" && return 0; sleep .1; done; return 1; }
fail() { app shot /home/box/out/fail.png >/dev/null || true; echo "FAIL: $*"; exit 1; }
mode_is() { [ "$(jq -r '.["herdr-chat.launch-mode"]' "$HERDR_APP_HOME/shared.json")" = "$1" ]; }
native_header() {
  jq -e --arg p "$1" '.["chat.native-header." + $p].view as $view | $view != null and $view == .["chat.header." + $p].view' \
    "$HERDR_APP_HOME/shared.json" >/dev/null
}
other_tab() { [ "$(by '.tab')" != "$1" ]; }
active_terminal() { app ls | jq -er '.spaces[] | select(.active) | .tabs[] | select(.active) | .terminals[0].terminal'; }
chat_in_pane() {
  for f in "$STATE"/debug/c-*.json; do
    [ -f "$f" ] || continue
    jq -e --arg pane "$1" '.place.pane == $pane and .connection.status == "connected"' "$f" >/dev/null && return 0
  done
  return 1
}
case ${1:?setup, play or check} in
  setup)
    bash "$REPO/tests/box/scenes/launch-and-return.sh" setup
    mkdir -p "$S"
    rm "$BASE/chat-ui-bin/pi"
    printf '#!/usr/bin/env bash\nif [ "$1" = --mode ]; then exec node %q "$@"; fi\nprintf "\\nPI TERMINAL UI\\n"\nread -r line\n' \
      "$REPO/tests/fake-pi/fake-pi.mjs" >"$BASE/chat-ui-bin/pi"
    chmod +x "$BASE/chat-ui-bin/pi"
    printf -v init 'export PATH=%q:"$PATH" HERDR_APP_HOME=%q; exec bash --rcfile %q -i' \
      "$BASE/chat-ui-bin" "$HERDR_APP_HOME" "$BASE/shell-profile/.bashrc"
    app type "$init"; app key Return
    app do new-chat.pi >/dev/null
    wait_for other_tab "$(< /home/box/live/return-tab)"
    by '.tab' >"$S/chat-tab"
    by '.focused_pane' >"$S/chat-pane"
    wait_for chat_in_pane "$(<"$S/chat-pane")"
    ;;
  play)
    wait_for native_header "$(<"$S/chat-pane")" || fail "the native header didn't replace the chat's fallback toolbar"
    app click 1130 62
    wait_for mode_is terminal || fail "clicking the switch did not select Terminal"
    [ "$(by '.tab')" = "$(<"$S/chat-tab")" ] && chat_in_pane "$(<"$S/chat-pane")" || fail "changing the default replaced the open chat"
    app shot /home/box/out/1-switch.png >/dev/null
    app do mod.open --name chat-new-menu >/dev/null
    # Claude Code is the first installed agent in the box's native + menu.
    sleep .4; app key 1
    wait_for other_tab "$(<"$S/chat-tab")" || fail "Claude Code did not open from the + menu"
    app wait "$(active_terminal)" 'claude: an e2e stand-in' 5 || fail "Claude Code did not start in a terminal from the + menu"
    app shot /home/box/out/2-terminal.png >/dev/null
    touch "$S/played"
    ;;
  check)
    [ -f "$S/played" ] || fail "the switch and + menu did not open an agent in Terminal mode"
    app restart
    tab=$(by '.tab')
    app do mod.open --name new-chat >/dev/null
    sleep .4; app key p
    wait_for other_tab "$tab" || fail "the launcher did not open Pi after restart"
    app wait "$(active_terminal)" 'PI TERMINAL UI' 5 || fail "the launcher did not keep Terminal mode after restart"
    app do pane.focus --terminal "$SHELL_T" >/dev/null
    sleep .3; app type pi; app key Return
    app wait "$SHELL_T" 'PI TERMINAL UI' 5 || fail "a bare Pi command ignored Terminal mode"
    app type q; app key Return
    app click 1200 62
    wait_for mode_is chat || fail "the terminal header could not switch back to Chat"
    app type pi; app key Return
    wait_for chat_in_pane "$(< /home/box/live/return-pane)" || fail "a bare Pi command did not open Chat again"
    echo 'The default survives restart, applies to new agents, and can be changed back without closing the original chat.'
    ;;
esac
