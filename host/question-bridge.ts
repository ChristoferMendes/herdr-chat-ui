// One loopback endpoint per chat, scoped to opening a question and receiving
// its answer. The CLI's tool never gets the chat's full RPC token.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseQuestions } from "../extension/question-tool.mjs";
import type { Ask, AskAnswer } from "./providers/types.ts";

const MAX_BYTES = 64 * 1024;
const TIMEOUT = 240_000;
export const QUESTION_ENV = "HERDR_CHAT_QUESTION_URL";
export const QUESTION_SERVER = "herdr_chat_questions";
export type QuestionTools = { url: string; command: string; args: string[]; extension: string; claudeFile?: string };

export class QuestionBridge {
  private server = createServer((req, res) => void this.request(req, res));
  private key = `/${randomUUID()}`;
  private pending = new Map<string, (answer: AskAnswer) => void>();
  private configDir: string | undefined;
  onAsk?: (ask: Ask) => void;
  onClose?: (id: string) => void;

  async listen(claude: boolean): Promise<QuestionTools> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", resolve);
    });
    const addr = this.server.address();
    if (!addr || typeof addr === "string") throw new Error("Unable to open the question bridge");
    const url = `http://127.0.0.1:${addr.port}${this.key}`;
    const command = process.execPath;
    const args = [fileURLToPath(new URL("../extension/herdr-chat-question-mcp.mjs", import.meta.url))];
    const extension = fileURLToPath(new URL("../extension/herdr-chat-question.ts", import.meta.url));
    let claudeFile: string | undefined;
    if (claude) {
      this.configDir = mkdtempSync(join(tmpdir(), "herdr-chat-questions-"));
      claudeFile = join(this.configDir, "mcp.json");
      writeFileSync(claudeFile, JSON.stringify({ mcpServers: { [QUESTION_SERVER]: { type: "stdio", command, args, env: { [QUESTION_ENV]: url } } } }), { mode: 0o600 });
    }
    return { url, command, args, extension, ...(claudeFile ? { claudeFile } : {}) };
  }

  private async request(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "POST" || req.url !== this.key || req.headers.origin !== undefined || req.headers["content-type"] !== "application/json") {
      res.writeHead(404).end();
      return;
    }
    try {
      const parts: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BYTES) { res.writeHead(413).end(); return; }
        parts.push(chunk);
      }
      if (!this.onAsk || this.pending.size >= 8) { res.writeHead(429).end(); return; }
      const questions = parseQuestions(JSON.parse(Buffer.concat(parts).toString("utf8")));
      const id = `herdr-question-${randomUUID()}`;
      const timeout = setTimeout(() => this.answer(id, { cancelled: true }), TIMEOUT);
      timeout.unref();
      this.pending.set(id, (answer) => {
        clearTimeout(timeout);
        if (!res.destroyed) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
        this.onClose?.(id);
      });
      res.once("close", () => this.answer(id, { cancelled: true }));
      this.onAsk({ id, kind: "questions", title: questions.length > 1 ? "Questions for you" : "Question for you", questions, timeoutAt: Date.now() + TIMEOUT });
    } catch { if (!res.destroyed && !res.headersSent) res.writeHead(400).end(); }
  }

  answer(id: string, answer: AskAnswer): boolean {
    const publish = this.pending.get(id);
    if (!publish) return false;
    this.pending.delete(id);
    publish(answer);
    return true;
  }

  close(): void {
    for (const id of this.pending.keys()) this.answer(id, { cancelled: true });
    this.server.close();
    this.server.closeAllConnections();
    if (this.configDir) { rmSync(this.configDir, { recursive: true, force: true }); this.configDir = undefined; }
  }
}
