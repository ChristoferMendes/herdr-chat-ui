import { ASK_TOOL, askUser } from "./question-tool.mjs";

// Pi's terminal-only custom widgets cannot run in RPC. Register the tool in
// the RPC child that Herdr starts; an ordinary Pi TUI is unchanged.
export default function questionExtension(pi: { registerTool(tool: object): void }) {
  if (process.env.HERDR_CHAT_HOST !== "1" || !process.env.HERDR_CHAT_QUESTION_URL) return;
  pi.registerTool({
    name: ASK_TOOL.name, label: "Ask the user", description: ASK_TOOL.description,
    parameters: ASK_TOOL.inputSchema,
    executionMode: "sequential",
    execute: (_id: string, params: unknown, signal?: AbortSignal) => askUser(params, signal),
  });
}
