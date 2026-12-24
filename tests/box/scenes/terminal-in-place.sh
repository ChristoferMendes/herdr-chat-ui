#!/usr/bin/env bash
# Terminal in the pane header: the chat's session goes on in the agent's own
# terminal UI in the same pane (no dialog), and Chat brings the chat back there.
#   tests/box/box scene <item> tests/box/scenes/terminal-in-place.sh --run after
# The chat sits left of a shell, so a pane that lost its place or size shows.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
. /home/box/live/env
S=/home/box/live/tui-scene
until_() { for _ in $(seq "${2:-80}"); do eval "$1" && return 0; sleep .1; done; return 1; }
fail() { app shot /home/box/out/fail.png >/dev/null 2>&1 || true; echo "FAIL $*"; exit 1; }
rpc() { printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"hello","params":{"generation":1}}' "$1" | hc connect | jq -c 'select(.id==2).result'; }
# The chat's tab in the layout document: its visible panes, "<id> <what it shows>".
visible() { rpc '{"jsonrpc":"2.0","id":2,"method":"doc.get","params":{"name":"herdr-app"}}' | jq -r --arg t "$(cat $S/tab)" \
  'def v: if .hidden then empty elif .children then (.children[]|v) else "\(.id) \(.content.mod // .content.terminal)" end; .value.spaces[].tabs[]|select(.id==$t).root|v'; }
tui() { rpc '{"jsonrpc":"2.0","id":2,"method":"terminal.list","params":{"all":true}}' | jq -r --arg c "$(cat $S/chat)" \
  '[.terminals[]|select(.state=="live" and .labels["herdr-chat.tui"]==$c)][0].address // empty'; }
chat_ready() { [ "$(app dbg '[d["connection"]["status"], d["phase"]] == ["connected", "idle"]')" = true ] || [ "$(app dbg '[d["connection"]["status"], d["phase"]] == ["connected", "idle"]')" = True ]; }
in_place() { [ "$(visible | head -1)" = "$(cat $S/pane) $1" ]; }
shown_tui() { T=$(tui); [ -n "$T" ] && in_place "$T"; }
# The header's switch (Terminal, and Chat in its place), at the pane's right end. Before it was one, the
# buttons that show with the pointer pushed it 95 px to the left.
X=725; grep -q 'toggle(' "$HERDR_APP_HOME/mods/personal-chat-pane/main.js" || X=608
switch() { app sequence "[[\"move\",560,300,$X,62,12],[\"sleep\",0.3],[\"click\",$X,62]]"; }
case ${1:?setup, play, check or crop} in
  setup)
    mkdir -p $S
    cat >$S/tui <<'SH'
#!/usr/bin/env bash
# A stand-in for the agent's own terminal UI: says its arguments, echoes lines; "busy" reports a run; "q" quits.
printf '\n  PI TERMINAL UI\n  %s\n\n' "$*"
printf '\e]7501;state=idle:app=pi\e\\'
while printf '  > '; read -r line; do
  [ "$line" != q ] || exit 0
  [ "$line" != busy ] || printf '\e]7501;state=working:app=pi\e\\'
  printf '  said: %s\n' "$line"
done
SH
    chmod +x $S/tui
    jq --arg t $S/tui '.pi.tui=[$t]' "$STATE/settings.json" >$S/s.json && cp $S/s.json "$STATE/settings.json"
    [ -f "$HERDR_APP_HOME/layouts/tui-scene.json" ] || { app do layout.clone '{"name":"main","as":"tui-scene"}' >/dev/null; sleep .5; }
    l="$HERDR_APP_HOME/layouts/tui-scene.json"
    jq '(..|objects|select(.header?.content?.mod=="sheet-pane").header) |= {content:{mod:"personal-chat-pane"},height:32}' "$l" >$S/l.json && cp $S/l.json "$l"
    # As install.sh: new-chat's always-on block, the chat's agents list.
    node "$REPO/install/layout.ts" install "$HERDR_APP_HOME" --app "$APP" >/dev/null
    sleep 1
    app chat tools session >$S/chat
    until_ chat_ready
    app do chat.focus >/dev/null; sleep .3
    app type "look around"; app key Return
    until_ 'chat_ready && [ "$(app dbg "len(d[\"items\"])")" -gt 3 ]'
    app dbg 'd["place"]["tab"]' >$S/tab; app dbg 'd["place"]["pane"]' >$S/pane; app dbg 'd["sessionFile"]' >$S/session
    until_ '[ "$(app dbg "d[\"hostHidden\"]")" = true ]'
    app do pane.split "{\"direction\":\"right\",\"pane\":\"$(cat $S/pane)\"}" >/dev/null; sleep 1
    app do pane.focus "{\"pane\":\"$(cat $S/pane)\"}" >/dev/null; sleep 1
    app do chat.focus >/dev/null; app type "a draft"; sleep .5
    app shot /home/box/out/1-chat.png >/dev/null
    ;;
  play)
    switch; sleep 3
    app shot /home/box/out/2-terminal.png >/dev/null
    app type "hello from the terminal"; app key Return; sleep .7
    tui >$S/first; hc read "$(cat $S/first)" >$S/screen 2>/dev/null || true
    visible >$S/visible-tui; app status >$S/status-tui
    switch; sleep 4
    app shot /home/box/out/3-chat.png >/dev/null
    ;;
  check)
    first=$(cat $S/first)
    [ -n "$first" ] || fail "Terminal opened no terminal UI"
    [ "$(head -1 $S/visible-tui)" = "$(cat $S/pane) $first" ] || fail "the terminal UI isn't in the chat's pane: $(tr '\n' ';' <$S/visible-tui)"
    grep -q -- "--session $(cat $S/session)" <(tr -d '\n' <$S/screen) || fail "the terminal UI isn't on the chat's session: $(cat $S/screen)"
    grep -q "said: hello from the terminal" $S/screen || fail "typing right after the click didn't reach the terminal"
    until_ 'in_place chat && chat_ready' || fail "Chat didn't bring the chat back in its pane: $(visible | tr '\n' ';') $(app dbg 'd["phase"]')"
    [ -z "$(tui)" ] || fail "the terminal UI still runs behind the chat"
    [ "$(app dbg 'd["sessionFile"]')" = "$(cat $S/session)" ] || fail "the chat came back on another session"
    [ "$(app dbg 'd["composer"]["text"]')" = "a draft" ] || fail "the draft is gone: $(app dbg 'd["composer"]["text"]')"
    # Quitting the terminal UI itself comes back too, to the same place and size.
    w=$(app dbg 'd["width"]')
    switch; until_ shown_tui || fail "Terminal didn't open a second time"
    sleep 1; app type q; app key Return
    until_ 'in_place chat && chat_ready' || fail "quitting the terminal UI didn't bring the chat back: $(visible | tr '\n' ';')"
    sleep 1; [ "$(visible | wc -l)" = 2 ] || fail "the split changed: $(visible | tr '\n' ';')"
    [ "$(app dbg 'd["width"]')" = "$w" ] || fail "the chat's width changed: $w, now $(app dbg 'd["width"]')"
    # While the agent works there, Chat asks once before it stops the run.
    switch; until_ shown_tui || fail "Terminal didn't open a third time"
    sleep 1; app type busy; app key Return; sleep 1
    switch; sleep 1; shown_tui || fail "Chat stopped a run without asking"
    app shot /home/box/out/4-asks.png >/dev/null
    app click 725 62; until_ 'in_place chat && chat_ready' || fail "the second click didn't bring the chat back"
    [ "$(app status | jq -r .focused_pane)" = "$(cat $S/pane)" ] || fail "the chat doesn't have the keyboard"
    echo "ok: the session moves between the chat and the terminal in one pane"
    ;;
  crop) echo '1012:776:268:40' ;;
esac
