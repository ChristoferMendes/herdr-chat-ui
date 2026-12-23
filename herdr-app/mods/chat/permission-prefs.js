import { readTextFile, writeTextFile } from "herdr";
import { settingsPath } from "./connection.js";

const isRecord = (value) => value && typeof value === "object" && !Array.isArray(value);

function parse(text) {
  const doc = JSON.parse(text?.replace(/^\uFEFF/, "") ?? "{}");
  if (!isRecord(doc)) throw new Error("Chat settings must be a JSON object");
  if (doc.permissionModes != null && !isRecord(doc.permissionModes)) {
    throw new Error("permissionModes must be a JSON object");
  }
  return doc;
}

export async function permissionPreference(agent) {
  const value = parse(await readTextFile(settingsPath())).permissionModes?.[agent];
  return typeof value === "string" && value ? value : null;
}

// Merge with the latest settings, including writes from other chat views.
let writes = Promise.resolve();
export function savePermissionPreference(agent, mode) {
  const path = settingsPath();
  const work = writes.then(async () => {
    for (let retry = 0; ; retry++) {
      const before = await readTextFile(path);
      const doc = parse(before);
      if (doc.permissionModes?.[agent] === mode) return;
      doc.permissionModes = { ...doc.permissionModes, [agent]: mode };
      try {
        await writeTextFile(path, `${JSON.stringify(doc, null, 2)}\n`, before);
        return;
      } catch (error) {
        if (retry >= 3 || (await readTextFile(path)) === before) throw error;
      }
    }
  });
  writes = work.catch(() => {});
  return work;
}
