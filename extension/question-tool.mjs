// Shared by the Pi RPC extension and the stdio MCP server. Only this tool is
// forwarded to the local chat; neither process gets the chat's control token.
const option = { type: "object", required: ["label"], properties: {
  label: { type: "string" }, description: { type: "string" }, recommended: { type: "boolean" },
} };
const fields = {
  question: { type: "string" }, header: { type: "string" },
  options: { type: "array", items: option, maxItems: 9 },
  multiSelect: { type: "boolean" }, allowOther: { type: "boolean" },
};
export const ASK_TOOL = {
  name: "ask_question",
  description: "Ask the human in Herdr Chat UI and wait for their answer. Ask one question with question/options, or pass questions for several. Omit options for free text. The user can dismiss the form.",
  inputSchema: { type: "object", properties: { ...fields, questions: {
    type: "array", minItems: 1, maxItems: 8, items: { type: "object", required: ["question"], properties: fields },
  } }, anyOf: [{ required: ["question"] }, { required: ["questions"] }] },
};

export function parseQuestions(input) {
  const list = Array.isArray(input?.questions) ? input.questions : [input];
  if (!list.length || list.length > 8) throw new Error("Ask between one and eight questions.");
  const clean = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
  return list.map((q, i) => {
    const question = clean(q?.question, 2000);
    if (!question) throw new Error(`Question ${i + 1} has no text.`);
    const header = clean(q.header, 120);
    const labels = new Set();
    const options = (Array.isArray(q.options) ? q.options.slice(0, 9) : []).flatMap((o) => {
      const label = clean(typeof o === "string" ? o : o?.label, 240);
      if (!label || labels.has(label)) return [];
      labels.add(label);
      const description = clean(o?.description, 1000);
      return [{ label, ...(description ? { description } : {}), ...(o?.recommended === true ? { recommended: true } : {}) }];
    });
    return { id: `q${i + 1}`, question, ...(header ? { header } : {}), options,
      multiSelect: q.multiSelect === true, allowOther: options.length === 0 || q.allowOther !== false };
  });
}

export async function askUser(input, signal) {
  try {
    const url = process.env.HERDR_CHAT_QUESTION_URL;
    // Never forward question or answer data to a non-local endpoint.
    if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+$/.test(url)) throw new Error("The Herdr question bridge is not available in this session.");
    const questions = parseQuestions(input);
    const response = await fetch(url, { method: "POST", redirect: "error", signal,
      headers: { "content-type": "application/json" }, body: JSON.stringify({ questions }) });
    if (!response.ok) throw new Error("Herdr could not open a question. Try again when the current form is closed.");
    const result = await response.json();
    if (result.cancelled) return { content: [{ type: "text", text: "The user dismissed the questionnaire without answering." }], details: { cancelled: true } };
    const answers = questions.map((q) => ({ question: q.question, answer: result.answers?.[q.id] }));
    return { content: [{ type: "text", text: JSON.stringify({ answers }) }], details: { answers } };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: signal?.aborted ? "Question cancelled." : e?.message ?? "Question failed." }] };
  }
}
