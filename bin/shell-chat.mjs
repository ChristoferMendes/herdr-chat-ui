// Exit 1 only when we did not dispatch a chat, so the shell can run the CLI.
import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const providers = new Set(["pi", "claude", "codex", "agy", "omp", "devin"]);
export function shellCommand(provider, terminal, cwd, status, launchMode) {
  if (launchMode === "terminal") return null;
  if (!providers.has(provider) || !/^t[0-9a-z]+$/.test(terminal) || typeof cwd !== "string" || !isAbsolute(cwd)) return null;
  if (!status?.floats?.["new-chat-commands"]) return null;
  return `new-chat.shell-live:${provider}:${terminal}:${encodeURIComponent(cwd)}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = 1;
  try {
    const home = fileURLToPath(new URL("../../", import.meta.url));
    let config = {};
    try { config = JSON.parse(readFileSync(new URL("../../mods/chat/config.json", import.meta.url), "utf8")); } catch {}
    const app = process.env.HERDR_APP_BIN || config.app || "herdr-app";
    const env = { ...process.env, HERDR_APP_HOME: process.env.HERDR_APP_HOME || home };
    let mode;
    try { mode = JSON.parse(readFileSync(join(env.HERDR_APP_HOME, "shared.json"), "utf8"))["herdr-chat.launch-mode"]; } catch {}
    const status = mode === "terminal" ? null : spawnSync(app, ["status"], { env, encoding: "utf8", timeout: 2000, windowsHide: true });
    if (status?.status === 0) {
      const [provider, terminal, cwd] = process.argv.slice(2, 5);
      const action = shellCommand(provider, terminal, cwd, JSON.parse(status.stdout), mode);
      if (action) {
        const request = spawnSync(app, ["do", action], { env, stdio: "ignore", timeout: 2000, windowsHide: true });
        // A timeout once the app was called may just mean it has already
        // hidden this terminal. Don't launch a second agent in that shell.
        if (request.status === 0 || request.error?.code === "ETIMEDOUT") process.exitCode = 0;
      }
    }
  } catch { /* no local chat controller: let the original command run */ }
}
