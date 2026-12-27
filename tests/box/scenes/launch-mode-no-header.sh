#!/usr/bin/env bash
# A layout can omit its pane header even though Chat UI is installed. The chat
# should still have its own switch and a Terminal button with a way back.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
. /home/box/live/env
S=/home/box/live/no-header
wait_for() { for _ in $(seq 100); do "$@" && return 0; sleep .1; done; return 1; }
fail() { app shot /home/box/out/fail.png >/dev/null || true; echo "FAIL: $*"; exit 1; }
chat() { jq -er "$1" "$STATE/debug/$(<"$S/chat").json" 2>/dev/null; }
ready() { chat '.phase == "idle" and .connection.status == "connected"' >/dev/null; }
answered() { chat 'any(.items[]; .kind == "assistant") and .phase == "idle"' >/dev/null; }
mode_is_terminal() { jq -e '.["herdr-chat.launch-mode"] == "terminal"' "$HERDR_APP_HOME/shared.json" >/dev/null; }
dialog_open() { app status | jq -e '.overlays | index("layout") != null' >/dev/null; }
dialog_closed() { ! dialog_open; }
case ${1:?setup, play or check} in
  setup)
    bash "$REPO/tests/box/scenes/launch-and-return.sh" setup
    mkdir -p "$S"
    rm "$BASE/chat-ui-bin/pi"
    printf '#!/usr/bin/env bash\nif [ "$1" = --mode ]; then exec node %q "$@"; fi\nprintf "\\nPI TERMINAL UI\\n"\nread -r line\n' \
      "$REPO/tests/fake-pi/fake-pi.mjs" >"$BASE/chat-ui-bin/pi"
    chmod +x "$BASE/chat-ui-bin/pi"
    jq --arg pi "$BASE/chat-ui-bin/pi" '.pi += {command:$pi,tui:[$pi]}' "$STATE/settings.json" >"$S/settings.json"
    cp "$S/settings.json" "$STATE/settings.json"
    layout="$HERDR_APP_HOME/layouts/$(app status | jq -r '.layout').json"
    jq 'del(.. | objects | select(.content?.tab == "active").content.pane.header)' "$layout" >"$S/layout.json"
    cp "$S/layout.json" "$layout"
    id="c-$(openssl rand -hex 4)"
    printf '%s\n' "$id" >"$S/chat"
    app do tab.new --mod chat --props "$(jq -nc --arg chat "$id" --arg cwd "$PROJ" '{chat:$chat,cwd:$cwd,provider:"pi"}')" >/dev/null
    wait_for ready
    app do chat.focus >/dev/null; app type 'look around'; app key Return
    wait_for answered
    app status | jq -er '.focused_pane' >"$S/pane"
    ;;
  play)
    app click 1130 62
    wait_for mode_is_terminal || fail "the chat didn't draw a working launch switch without a pane header"
    app shot /home/box/out/1-switch.png >/dev/null
    app click 1220 62
    wait_for dialog_open || fail "Terminal didn't open a dialog with a way back"
    tui=$(chat '.handoff.terminal')
    app wait "$tui" 'PI TERMINAL UI' 5 || fail "the dialog didn't contain Pi's terminal"
    app shot /home/box/out/2-terminal.png >/dev/null
    app do chat.termbar:quit >/dev/null
    wait_for dialog_closed || fail "the terminal dialog didn't close"
    touch "$S/played"
    ;;
  check)
    [ -f "$S/played" ] || fail "the no-header flow did not finish"
    wait_for answered || fail "returning from Terminal did not restore the chat"
    [ "$(chat '.place.pane')" = "$(<"$S/pane")" ] || fail "the chat moved to a different pane"
    echo 'The launch switch and Terminal work without a layout header, and the chat is still in the original pane.'
    ;;
esac
