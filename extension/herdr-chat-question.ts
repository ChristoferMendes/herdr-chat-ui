import { ASK_TOOL, askUser } from "./question-tool.mjs";

type Tool = { name: string; sourceInfo?: { path?: string; source?: string } };
type Pi = {
  on(event: "session_start", handler: (event: unknown, ctx: { mode?: string }) => void): void;
  getAllTools(): Tool[];
  getActiveTools(): string[];
  setActiveTools(names: string[]): void;
  registerTool(tool: object): void;
};

const terminalOnly = (tool: Tool | undefined) => [tool?.sourceInfo?.path, tool?.sourceInfo?.source]
  .some((path) => path?.replaceAll("\\", "/").toLowerCase().includes("@henryqw/pi-ask-question"));

export default function questionExtension(pi: Pi) {
  if (process.env.HERDR_CHAT_HOST !== "1" || !process.env.HERDR_CHAT_QUESTION_URL) return;
  let own: string | undefined;
  // Advertise only after Pi has discovered its other extensions. Registering
  // the same name during extension loading is a fatal collision in Pi.
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "rpc") return;
    const tools = pi.getAllTools();
    const native = own === ASK_TOOL.name ? undefined : tools.find((tool) => tool.name === ASK_TOOL.name);
    const legacy = terminalOnly(native);
    if (!own) {
      const taken = new Set(tools.map((tool) => tool.name));
      const base = native ? "herdr_ask_question" : ASK_TOOL.name;
      let name = base;
      for (let suffix = 2; taken.has(name); suffix++) name = `${base}_${suffix}`;
      pi.registerTool({
        name, label: "Ask the user", description: ASK_TOOL.description,
        promptGuidelines: [`Use ${name} when you need the user's answer in Herdr Chat UI.`],
        parameters: ASK_TOOL.inputSchema,
        defaultActive: !legacy || pi.getActiveTools().includes(ASK_TOOL.name),
        executionMode: "sequential",
        execute: (_id: string, params: unknown, signal?: AbortSignal) => askUser(params, signal),
      });
      own = name;
    }
    if (legacy) {
      const active = pi.getActiveTools();
      // The known package only supports terminal widgets. Hide it in this
      // RPC session after the replacement is active; leave the TUI untouched.
      if (active.includes(own) && active.includes(ASK_TOOL.name)) pi.setActiveTools(active.filter((name) => name !== ASK_TOOL.name));
    }
  });
}
