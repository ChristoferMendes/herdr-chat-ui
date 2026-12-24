#!/usr/bin/env bash
# /usage: a panel with the account's limits, when they reset, the free resets left and the session's own
# numbers, over the composer; R reads it again and Esc closes it. The footer's limits open it too.
#   tests/box/box scene <item> tests/box/scenes/usage-panel.sh --run after
set -euo pipefail
app() { /opt/box/app.sh "$@"; }
until_() { for _ in $(seq 150); do eval "$1" && return 0; sleep 0.1; done; return 1; }
idle_() { [ "$(app dbg 'd["connection"]["status"]')" = connected ] && [ "$(app dbg 'd["phase"]')" = idle ]; }
fail() { app shot /home/box/out/fail.png >/dev/null 2>&1 || true; echo "FAIL $*"; exit 1; }
case ${1:?setup, play, check or crop} in
  setup)
    . /home/box/live/env
    python3 - "$REPO/tests/e2e/codex/usage.json" <<'PY'
import datetime, json, sys, time
now = int(time.time())
own = {"limitId": "codex", "limitName": None, "planType": "plus", "credits": {"hasCredits": True, "unlimited": False, "balance": "120"},
  "primary": {"usedPercent": 28, "windowDurationMins": 300, "resetsAt": now + 8090}, "secondary": {"usedPercent": 83, "windowDurationMins": 10080, "resetsAt": now + 200000}}
mini = {"limitId": "codex_mini", "limitName": "GPT Mini", "primary": {"usedPercent": 6, "windowDurationMins": 300, "resetsAt": now + 9000}, "secondary": None}
day = lambda i: (datetime.date.today() - datetime.timedelta(days=i)).isoformat()
json.dump({
  "rateLimits": {"rateLimits": own, "rateLimitsByLimitId": {"codex": own, "codex_mini": mini},
    "rateLimitResetCredits": {"availableCount": 2, "credits": [{"id": "a", "status": "available", "expiresAt": now + 500000}, {"id": "b", "status": "available", "expiresAt": now + 900000}]}},
  "accountUsage": {"summary": {}, "dailyUsageBuckets": [{"startDate": day(i), "tokens": (i * 7919) % 97 * 1300000 + 400000} for i in range(29, -1, -1) if i % 6 != 2]},
  "prompts": [{"match": "look around", "steps": [{"text": "Done looking."}]}],
}, open(sys.argv[1], "w"))
PY
    DEV_DIR=/home/box/live "$REPO/tests/e2e/dev-ctl.sh" openc usage codex >/dev/null
    until_ idle_
    app do chat.focus >/dev/null; sleep 0.5
    app type "look around"; app key Return
    until_ 'idle_ && [ "$(app dbg "len(d[\"items\"])")" -gt 1 ]'
    app move 900 300 900 300; sleep 0.5
    ;;
  play)
    app type "/usage"; sleep 0.6; app key Return
    sleep 2
    app shot /home/box/out/panel.png >/dev/null
    app key r; sleep 1.2
    app dbg 'd["picker"] or {}' >/home/box/live/usage-open.json # after a second read: the first one's height is from before it was laid out
    app key Down; app key Down; app key Down; app key Down; app key Down; sleep 1
    app shot /home/box/out/scrolled.png >/dev/null
    app key Escape; sleep 0.6
    app sequence '[["move",900,300,690,758,20],["sleep",0.3],["click",690,758],["sleep",0.8]]' # the footer's limits open it too
    app dbg '(d["picker"] or {}).get("kind")' >/home/box/live/usage-chip
    app key Escape; sleep 0.6
    app type "back to typing"; sleep 0.4
    ;;
  check)
    python3 - <<'PY' || fail "the usage panel is missing or incomplete: $(head -c 1500 /home/box/live/usage-open.json)"
import json
u = json.load(open("/home/box/live/usage-open.json"))["usage"]
a = u["accounts"][0]
assert (a["name"], a["plan"]) == ("Codex", "Plus"), a
assert [w[:2] for w in a["windows"]] == [["5-hour limit", "72%"], ["Weekly limit", "17%"], ["GPT Mini · 5-hour limit", "94%"]], a["windows"]
assert all(w[2] for w in a["windows"]), "a limit doesn't say when it resets"
assert a["resets"]["title"] == "2 free resets available" and "5d" in a["resets"]["detail"], a["resets"]
assert a["credits"] == "120" and a["days"] == 30, a
assert 300 < u["height"] < 620, f"the panel is {u['height']} px tall: its cards are stretched or empty"
assert u["error"] is None and not u["loading"], u
PY
    [ "$(cat /home/box/live/usage-chip)" = usage ] || fail "a click on the footer's limits didn't open the panel"
    [ "$(app dbg 'd["picker"]')" = null ] || fail "Esc left the panel open"
    [ "$(app dbg 'd["composer"]["text"]')" = "back to typing" ] || fail "the keyboard didn't go back to the composer: $(app dbg 'd["composer"]["text"]')"
    echo "ok: the panel shows limits, resets, free resets and the session, and gives the keyboard back"
    ;;
  crop) echo '900:640:330:140' ;;
esac
