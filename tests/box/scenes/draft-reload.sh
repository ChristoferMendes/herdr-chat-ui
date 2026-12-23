#!/usr/bin/env bash
# Two real tabs, real input, real mod reload in the isolated Herdr window.
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
. /home/box/live/env
live=/home/box/live
until_() { for _ in $(seq 100); do "$@" && return 0; sleep 0.1; done; return 1; }
eq() { [ "$(app dbg "$1" 2>/dev/null || true)" = "$2" ]; }
select_tab() {
  app do tab.select --id "$1" >/dev/null
  printf '%s\n' "$2" >"$live/chat"
  until_ eq 'd["connection"]["status"]' connected
}
case ${1:?setup, play or check} in
  setup)
    for slot in a b; do
      chat=$(app chat tools "draft-$slot")
      until_ eq 'd["connection"]["status"]' connected
      tab=$(app status | jq -r '.tab')
      printf '%s %s\n' "$tab" "$chat" >"$live/draft-$slot"
    done
    ;;
  play)
    read -r tabA chatA <"$live/draft-a"
    read -r tabB chatB <"$live/draft-b"
    select_tab "$tabA" "$chatA"
    app do chat.focus >/dev/null
    app type 'First tab draft'
    until_ eq 'd["composer"]["text"]' 'First tab draft'
    select_tab "$tabB" "$chatB"
    app do chat.focus >/dev/null
    app type 'Second tab draft'
    until_ eq 'd["composer"]["text"]' 'Second tab draft'
    # Change a debug-only field so check proves the view really reloaded.
    python3 - "$HERDR_APP_HOME/mods/chat/main.js" <<'PY'
import os, sys
from pathlib import Path
p = Path(sys.argv[1])
text = p.read_text()
assert text.count('composer: { text:') == 1
staged = p.with_name('.draft-test-reload')
staged.write_text(text.replace('composer: { text:', 'composer: { testReload: true, text:'))
os.replace(staged, p)
PY
    ;;
  check)
    read -r tabA chatA <"$live/draft-a"
    read -r tabB chatB <"$live/draft-b"
    select_tab "$tabB" "$chatB"
    until_ eq 'd["composer"].get("testReload")' true || { echo 'FAIL: the chat mod did not reload'; exit 1; }
    until_ eq 'd["composer"]["text"]' 'Second tab draft' || { echo 'FAIL: active draft was lost'; exit 1; }
    select_tab "$tabA" "$chatA"
    until_ eq 'd["composer"].get("testReload")' true || { echo 'FAIL: the other tab did not reload'; exit 1; }
    until_ eq 'd["composer"]["text"]' 'First tab draft' || { echo 'FAIL: background draft was lost or replaced'; exit 1; }
    echo 'Both drafts survived hot reload in separate tabs.'
    ;;
esac
