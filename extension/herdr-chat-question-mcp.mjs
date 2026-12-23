// A stateless MCP stdio server exposing only the Herdr Chat UI question tool.
import { ASK_TOOL, askUser } from "./question-tool.mjs";

const active = new Map();
const send = (record) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...record }) + "\n");
async function request(r) {
  if (!r || r.jsonrpc !== "2.0") return;
  if (r.method === "notifications/cancelled") {
    active.get(r.params?.requestId)?.abort();
    return;
  }
  if (typeof r.id !== "string" && typeof r.id !== "number") return;
  const id = r.id;
  const result = (value) => send({ id, result: value });
  const error = (code, message) => send({ id, error: { code, message } });
  switch (r.method) {
    case "initialize":
      return result({ protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(r.params?.protocolVersion) ? r.params.protocolVersion : "2025-03-26",
        capabilities: { tools: {} }, serverInfo: { name: "herdr-chat-questions", version: "1.0.0" } });
    case "ping": return result({});
    case "tools/list": return result({ tools: [ASK_TOOL] });
    case "tools/call": {
      if (r.params?.name !== ASK_TOOL.name) return error(-32602, "Unknown tool");
      if (active.has(id) || active.size >= 8) return error(-32602, "Too many pending questions");
      const controller = new AbortController();
      active.set(id, controller);
      try {
        const { content, isError } = await askUser(r.params.arguments, controller.signal);
        result({ content, ...(isError ? { isError } : {}) });
      } finally { active.delete(id); }
      return;
    }
    default: return error(-32601, "Method not found");
  }
}

// Strict LF framing; a question can contain U+2028 or U+2029.
process.stdin.setEncoding("utf8");
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let end; (end = buffer.indexOf("\n")) !== -1;) {
    if (end > 128 * 1024) process.exit(1);
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    try { void request(JSON.parse(line)); } catch { send({ id: null, error: { code: -32700, message: "Invalid JSON" } }); }
  }
  if (buffer.length > 128 * 1024) process.exit(1);
});
process.stdin.on("end", () => { for (const c of active.values()) c.abort(); });
