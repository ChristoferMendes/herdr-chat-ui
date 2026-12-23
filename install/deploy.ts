// Publish checked mod files without ever removing a live mod directory. Hidden
// temporary files are ignored by Herdr's hot reload; rename publishes a whole file.
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function deploy(source: string, target: string): void {
  mkdirSync(target, { recursive: true });
  if (!lstatSync(target).isDirectory()) throw new Error(`Not a regular directory: ${target}`);
  const entries = readdirSync(source, { withFileTypes: true });
  // Config/mark and dependencies before main. Herdr may temporarily keep the
  // last good view when it sees a new dependency before its caller is deployed.
  entries.sort((a, b) => Number(a.name === "main.js") - Number(b.name === "main.js"));
  for (const entry of entries) {
    const from = join(source, entry.name), to = join(target, entry.name);
    if (entry.isDirectory()) { deploy(from, to); continue; }
    if (!entry.isFile()) continue;
    try { if (readFileSync(from).equals(readFileSync(to))) continue; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
    const temporary = join(target, `.chat-ui-${randomUUID()}.tmp`);
    try { copyFileSync(from, temporary); renameSync(temporary, to); }
    finally { rmSync(temporary, { force: true }); }
  }
}

if (import.meta.main) {
  const [source, target] = process.argv.slice(2);
  if (!source || !target) throw new Error("usage: deploy <staged directory> <target directory>");
  deploy(source, target);
}
