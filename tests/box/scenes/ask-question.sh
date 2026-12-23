#!/usr/bin/env bash
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
eq() { [ "$(app dbg "$1" 2>/dev/null || true)" = "$2" ]; }
wait_eq() { for _ in $(seq 120); do eq "$@" && return 0; sleep .1; done; return 1; }
case ${1:?setup, play or check} in
  setup)
    app chat ask-question pi >/dev/null
    wait_eq 'd["connection"]["status"]' connected
    ;;
  play)
    app do chat.focus >/dev/null
    app type 'Ask before proceeding'; app key Return
    wait_eq 'd["dialog"]["method"]' questions
    app key 2
    app key Return
    ;;
  check)
    wait_eq 'd["phase"]' idle
    transcript=$(app dbg 'd["sessionFile"]')
    jq -es 'any(.[] | .message?.content[]? | .text? | fromjson? | .answers[]?; .answer == "JSON")' "$transcript" >/dev/null
    echo 'Pi question opened as a card; the keyboard selection reached the tool.'
    ;;
esac
