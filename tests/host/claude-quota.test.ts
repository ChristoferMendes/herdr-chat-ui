import assert from "node:assert/strict";
import { test } from "node:test";
import { startClaude } from "../fake-claude/host.ts";
import { idle } from "./harness.ts";

test("Claude's detached quota initializes both bars; a native event updates them mid-turn", async () => {
  const h = await startClaude({ name: "claude-live-quota", speed: 2, scenario: {
    usage: { rate_limits_available: true, rate_limits: { five_hour: { utilization_precise: 39.9 }, seven_day: { utilization: 46 } } },
    turns: [{ steps: [
      { emit: { type: "rate_limit_event", rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.405 }, seven_day: { utilization: 0.461 } } } } },
      { sleep: 1500 }, { text: "finished" },
    ] }],
  } });
  try {
    const c = h.client;
    await c.waitFor((x) => idle(x) && x.state.limits?.[0]?.usedPercent === 39.9, 5000, "idle with limits before any turn");
    assert.deepEqual(c.state.limits.map((w: any) => [w.label, w.usedPercent]), [["5h", 39.9], ["week", 46]]);
    assert.equal(h.controls("get_usage")[0].request.detached, true);
    await c.req("send", { text: "hello" });
    await c.waitFor((x) => !idle(x) && x.state.limits?.[0]?.usedPercent === 40.5, 5000, "depleted quota during the run");
    assert.equal(c.state.limits[1].usedPercent, 46.1);
    assert.equal(h.controls("get_usage").length, 1, "native update did not wait for another poll");
  } finally { await h.stop(); }
});
