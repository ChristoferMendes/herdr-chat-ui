#!/usr/bin/env bash
# Use the actual installer in the isolated Herdr home, then open from the +
# menu and from a bare shell command. Ctrl+D should return to the same shell.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
. /home/box/live/env
by() { app status | jq -r "$1"; }
wait_for() { for _ in $(seq 120); do "$@" && return 0; sleep .1; done; return 1; }
tab_is() { [ "$(by '.tab')" = "$1" ]; }
shell_ready() {
  app status | jq -e --arg pane "$1" '.focused_pane == $pane and .agent == null' >/dev/null
}
chat_tab() { [ "$(by '.tab')" != "$1" ] && ready_chat; }
ready_chat() {
  for f in "$STATE"/debug/c-*.json; do
    [ -f "$f" ] || continue
    jq -e '.connection.status == "connected"' "$f" >/dev/null 2>&1 && return 0
  done
  return 1
}
case ${1:?setup, play or check} in
  setup)
    mkdir -p "$BASE/chat-ui-bin"
    ln -sf "$REPO/tests/fake-pi/fake-pi.mjs" "$BASE/chat-ui-bin/pi"
    # The box installed a development build, not an upstream user install.
    # Let the real installer update just these isolated mod copies.
    for m in chat chat-agents chat-side chat-menu new-chat personal-chat-pane; do
      [ ! -d "$HERDR_APP_HOME/mods/$m" ] || touch "$HERDR_APP_HOME/mods/$m/.herdr-chat"
    done
    jq -n --arg pi "$BASE/chat-ui-bin/pi" '{programs:{pi:{run:[$pi]}}}' >"$HERDR_APP_HOME/programs.json"
    (cd "$REPO"; PATH="$BASE/chat-ui-bin:$PATH" ./install.sh --no-subagents)
    l=$(by '.layout')
    jq -e '.. | objects | select(.mod? == "chat-sheet-tabs" or .mod? == "chat-tabs")' "$HERDR_APP_HOME/layouts/$l.json" >/dev/null
    jq -e '.["mod:chat"]["ctrl-d"] == "chat.exit-focused" and .terminal["ctrl-d"] != "chat.exit-focused"' "$HERDR_APP_HOME/keys.json" >/dev/null
    app do pane.focus --terminal "$SHELL_T" >/dev/null
    by '.tab' >/home/box/live/return-tab
    by '.focused_pane' >/home/box/live/return-pane
    ;;
  play)
    tab=$(< /home/box/live/return-tab)
    # Open the exact mod selected by the installed tab bar's + button.
    app do mod.open --name chat-new-menu >/dev/null
    for _ in $(seq 30); do
      app key 1
      tab_is "$tab" || break
      sleep .15
    done
    wait_for chat_tab "$tab" || { echo 'FAIL: the agent in the + menu did not start in Chat UI'; exit 1; }
    app key d Control_L
    wait_for tab_is "$tab" || { echo 'FAIL: Ctrl+D did not return from the chat tab'; exit 1; }
    rm -f "$STATE"/debug/c-*.json # the next check is about the in-pane launch only
    sleep .3
    # The box uses /bin/sh. Use one of the supported interactive shells.
    case ${CHAT_UI_TEST_SHELL:-bash} in
      bash) app type 'exec bash --noprofile --norc -i' ;;
      zsh) app type 'exec zsh -fi' ;;
      *) exit 2 ;;
    esac
    app key Return; sleep .4
    printf -v init 'export PATH=%q:"$PATH" HERDR_APP_HOME=%q; . %q' "$BASE/chat-ui-bin" "$HERDR_APP_HOME" "$STATE/Enable-ShellChat.sh"
    app type "$init"; app key Return; sleep .4
    app type pi; app key Return
    wait_for ready_chat || { echo 'FAIL: the bare shell command did not become a chat'; exit 1; }
    app key d Control_L
    ;;
  check)
    tab=$(< /home/box/live/return-tab)
    wait_for tab_is "$tab"
    wait_for shell_ready "$(< /home/box/live/return-pane)"
    # The pane ID doesn't change in an in-place handoff. Let the keyboard
    # follow the terminal after Herdr has painted the new pane content.
    sleep .25
    app type 'printf "\nchat-ui-shell-restored-%s\n" "$HC_TERMINAL_ID"'; app key Return
    # This text is printed by the command, not merely echoed as input.
    app wait "$SHELL_T" "chat-ui-shell-restored-$SHELL_T" 5
    echo 'Ctrl+D returned both launches to the original terminal.'
    ;;
esac
