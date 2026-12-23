// Rate-limit fallback reads, not usage events. Coalesce activity from lots of
// tool calls, never overlap requests, and only poll fast while a run is active.
export class QuotaRefresh {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private last = -Infinity;
  private busy = false;
  private active = false;
  private pending = false;
  private stopped = false;
  private refresh: () => Promise<number | void>;
  private min: number;
  private idle: number;

  constructor(refresh: () => Promise<number | void>, min = 15_000, idle = 300_000) {
    this.refresh = refresh;
    this.min = min;
    this.idle = idle;
  }

  activity(active: boolean) {
    this.active = active;
    this.request();
  }

  request() {
    this.pending = true;
    this.schedule();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule() {
    if (this.stopped || this.busy) return;
    clearTimeout(this.timer);
    const interval = this.active || this.pending ? this.min : this.idle;
    this.timer = setTimeout(() => void this.run(), Math.max(0, interval - (Date.now() - this.last)));
    this.timer.unref?.();
  }

  private async run() {
    if (this.stopped) return;
    this.last = Date.now();
    this.pending = false;
    this.busy = true;
    try {
      // A provider may request a longer delay (429 or unavailable auth).
      const retry = await this.refresh();
      if (typeof retry === "number" && retry > this.min) this.last = Date.now() + retry - this.min;
    } catch {
      // Give a failed fallback time to recover. Native notifications still flow.
      this.last = Date.now() + 60_000 - this.min;
    } finally {
      this.busy = false;
      this.schedule();
    }
  }
}
