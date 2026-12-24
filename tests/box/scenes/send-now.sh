#!/usr/bin/env bash
# A message at any moment while the agent works. Claude Code: Enter mid-command, and it reads the message at once
# (the command goes on in the background); Ctrl+Enter interrupts for one. Pi, which reads one only after its
# command: it waits on a row that says so, and a second Enter sends it now.
#   tests/box/box scene <item> tests/box/scenes/send-now.sh --run after
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
until_() { for _ in $(seq "${2:-150}"); do eval "$1" && return 0; sleep 0.1; done; return 1; }
idle_() { [ "$(app dbg 'd["connection"]["status"]')" = connected ] && [ "$(app dbg 'd["phase"]')" = idle ]; }
running() { [ "$(app dbg 'sum(i["kind"] == "tool" and i.get("status") == "running" for i in d["items"])')" = 1 ]; }
# The message is in the conversation, with an answer under it.
answered() { [ "$(app dbg "[i[\"kind\"] for i in d[\"items\"]][-1:] == [\"assistant\"] and [i[\"text\"] for i in d[\"items\"] if i[\"kind\"] == \"user\"][-1] == \"$1\"")" = true ]; }
fail() { app shot /home/box/out/fail.png >/dev/null 2>&1 || true; echo "FAIL $*"; exit 1; }
S=/home/box/live/send-now
case ${1:?setup, play, check or crop} in
  setup)
    . /home/box/live/env
    mkdir -p $S
    python3 - "$REPO/tests/e2e/claude/send-now.json" "$REPO/tests/fake-pi/scenarios/send-now.json" <<'PY'
import json, sys
build = {"tool": "Bash", "ask": False, "input": {"command": "npm run build", "description": "Build the app"},
  "task": {"lines": [f"compiling module {i} of 60" for i in range(1, 61)], "everyMs": 1000}}
json.dump({"turns": [{"match": "^Build", "once": False, "steps": [{"text": "I'll build it."}, build, {"text": "Got it: {steers}. The build goes on in the background."}]},
  {"match": "doing", "steps": [{"text": "I was building the app; I stopped to answer you."}]}]}, open(sys.argv[1], "w"))
json.dump({"prompts": [{"match": "^Build", "steps": [{"assistant": {"text": "I'll build it.", "tools": [{"name": "bash", "args": {"command": "npm run build"}}]}},
    {"tool": {"name": "bash", "until": "abort", "every": 400, "tick": "compiling module {n} of 60\n"}}]},
  {"match": "8080", "steps": [{"assistant": {"text": "Port 8080 it is."}}]}]}, open(sys.argv[2], "w"))
PY
    DEV_DIR=/home/box/live "$REPO/tests/e2e/dev-ctl.sh" openc send-now claude >/dev/null
    until_ idle_
    app do chat.focus >/dev/null; sleep 0.5
    ;;
  play)
    . /home/box/live/env
    app type "Build the app"; app key Return
    until_ running; sleep 1.2
    app type "Use port 8080"; sleep 0.4; app key Return
    until_ 'answered "Use port 8080"' 60 && echo yes >$S/read || echo no >$S/read
    until_ idle_ 30 || true
    app shot /home/box/out/1-read.png >/dev/null
    app type "Build it again"; app key Return
    until_ running; sleep 1
    app type "What are you doing?"; sleep 0.4; app key Return Control_L
    until_ 'answered "What are you doing?"' 60 && echo yes >$S/now || echo no >$S/now
    until_ idle_ 30 || true; sleep 0.5
    app shot /home/box/out/2-now.png >/dev/null
    DEV_DIR=/home/box/live "$REPO/tests/e2e/dev-ctl.sh" open send-now >/dev/null
    until_ idle_
    app do chat.focus >/dev/null; sleep 0.5
    app type "Build the app"; app key Return
    until_ running; sleep 1
    app type "Use port 8080"; sleep 0.4; app key Return; app key Return # a double press isn't "now"
    sleep 1.2
    app dbg '{"queue": d["queue"], "hint": d.get("hint"), "running": sum(i["kind"] == "tool" and i.get("status") == "running" for i in d["items"])}' >$S/lane.json
    app shot /home/box/out/3-lane.png >/dev/null
    app key Return
    until_ 'answered "Use port 8080"' 60 && echo yes >$S/again || echo no >$S/again
    until_ idle_ 30 || true; sleep 0.5
    app shot /home/box/out/4-again.png >/dev/null
    app dbg '{"users": [i["text"] for i in d["items"] if i["kind"] == "user"], "queue": d["queue"], "draft": d["composer"]["text"]}' >$S/end.json
    ;;
  check)
    [ "$(cat $S/read)" = yes ] || fail "Claude Code didn't read a message sent during its command until the command ended"
    [ "$(cat $S/now)" = yes ] || fail "Ctrl+Enter didn't interrupt Claude Code for the message"
    python3 - <<'PY' || fail "the waiting message's row is wrong: $(cat $S/lane.json)"
import json
l = json.load(open("/home/box/live/send-now/lane.json"))
assert l["queue"]["steering"] == ["Use port 8080"] and l["running"] == 1, l
assert "again sends it now" in (l["hint"] or ""), l
PY
    [ "$(cat $S/again)" = yes ] || fail "a second Enter didn't send the waiting message now"
    python3 - <<'PY' || fail "the end isn't clean: $(cat $S/end.json)"
import json
e = json.load(open("/home/box/live/send-now/end.json"))
assert e == {"users": ["Build the app", "Use port 8080"], "queue": {"steering": [], "followUp": []}, "draft": ""}, e
PY
    echo "ok: a message reaches the agent mid-command, and Ctrl+Enter or a second Enter interrupts for it"
    ;;
  crop) echo '900:640:330:140' ;;
esac
