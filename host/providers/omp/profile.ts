// omp (oh-my-pi, `omp acp`): its profile for the shared ACP adapter (../acp/adapter.ts), omp's own ways. Its
// sessions are JSONL files under its agent dir (sessions.ts); `omp acp` writes a new one at session/new
// (ensureOnDisk, so it stays resumable). Its TUI opens one with
// `omp --resume <id>`; it reports the session's spend (`usage_update.cost`). Its thinking option's id is
// `thinking` (category thought_level), its modes Default and Plan.
import type { AcpProfile } from "../acp/adapter.ts";
import { OMP_TOOLS } from "./tools.ts";
import { OMP_USAGE_ARGS, ompAccounts } from "./usage.ts";
import { agentEnv } from "../env.ts";
import { execFileResolved } from "../../process.ts";
import { ompSessionIdOf, ompSessionPaths } from "./sessions.ts";

export const OMP_PROFILE: AcpProfile = {
  id: "omp",
  name: "omp",
  modelProvider: "omp",
  tools: OMP_TOOLS,
  permissionModes: [
    { id: "default", label: "Default", description: "Ask before edits and commands" },
    { id: "plan", label: "Plan", description: "Plan only, then propose" },
  ],
  thinkingLevels: [],
  cost: true,
  sessionFiles: ompSessionPaths,
  sessionIdOf: ompSessionIdOf,
  tuiArgs: (id) => ["--resume", id],
  midRun: (init) => (init?._meta?.steering?.supported === true ? "steering" : null),
  accountUsage: (command, cwd) => new Promise((resolve, reject) => {
    execFileResolved(command, OMP_USAGE_ARGS, { cwd, env: agentEnv({}), timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      if (err) return reject(new Error("omp usage didn't answer"));
      try {
        const accounts = ompAccounts(out);
        resolve(accounts.length ? { accounts } : { accounts, note: "None of omp's logins reports usage limits." });
      } catch {
        reject(new Error("omp usage sent something the chat can't read"));
      }
    });
  }),
};
