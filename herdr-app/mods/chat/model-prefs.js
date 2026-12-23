import { readTextFile, writeTextFile } from "herdr";
import * as fs from "fs/promises";
import { stateDir } from "./connection.js";

const appPath = () => `${stateDir()}/model-preferences.json`;
const record = (v) => v && typeof v === "object" && !Array.isArray(v);
const object = (v) => record(v) ? v : {};
const strings = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
export const modelRef = (m) => m ? `${m.provider}/${m.id}` : null;

function parse(text) {
  if (text == null) return {};
  const doc = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (!record(doc)) throw new Error("Model preferences must be a JSON object");
  return doc;
}

export async function modelPreferences(agent) {
  const app = object(parse(await readTextFile(appPath()))[agent]);
  return {
    pinned: new Set(strings(app.pinned)),
    archived: new Set(strings(app.archived)),
    efforts: { ...object(app.efforts) },
  };
}

function updateList(list, key, present) {
  const keys = new Set(strings(list));
  if (present) keys.add(key); else keys.delete(key);
  return [...keys];
}

// Model organization belongs to Chat UI for every agent, including Pi.
let writes = Promise.resolve();
export function saveModelPreference(agent, kind, key, value) {
  const path = appPath();
  const work = writes.then(async () => {
    await fs.mkdir(stateDir(), { recursive: true });
    for (let retry = 0; ; retry++) {
      const before = await readTextFile(path);
      const doc = parse(before);
      const prefs = { ...object(doc[agent]) };
      if (kind === "pin") prefs.pinned = updateList(prefs.pinned, key, value);
      else if (kind === "archive") prefs.archived = updateList(prefs.archived, key, value);
      else prefs.efforts = { ...object(prefs.efforts), [key]: value };
      doc[agent] = prefs;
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
