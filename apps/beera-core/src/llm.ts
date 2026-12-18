// Language models for the creative stages (Phase 4): ideas, scripts, titles.
//
// The default is Ollama, which is free and runs on your own PC (docs/DECISIONS.md, question 9).
// Claude stays off unless you turn it on and give it a monthly budget; this file has no Claude
// adapter yet, so turning it on fails with a plain message instead of spending money.
//
// Every call is logged to llm_calls with the prompt id and version that made it, so later phases
// can see which prompt versions lead to better videos.
import { BeeraError } from "./errors.ts";

export type Message = { role: "system" | "user" | "assistant"; content: string };

export type LlmRequest = {
  messages: Message[];
  /** a JSON schema the answer must follow (Ollama's structured output) */
  schema?: object;
  temperature?: number;
  signal?: AbortSignal;
};

export type LlmAnswer = { text: string; input_tokens: number; output_tokens: number; ms: number; model: string };

export interface LlmProvider {
  name: string;
  model: string;
  embedModel: string;
  /** what one million tokens cost, in US dollars (0 for local models) */
  price: { input: number; output: number };
  chat(req: LlmRequest): Promise<LlmAnswer>;
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}

export type LlmSettings = {
  provider: "ollama" | "claude" | "off";
  ollama_url: string;
  model: string;
  embed_model: string;
  monthly_budget_usd: number;
};

async function post<T>(url: string, body: unknown, signal?: AbortSignal, timeoutMs = 15 * 60_000): Promise<T> {
  const t = AbortSignal.timeout(timeoutMs);
  const both = signal ? AbortSignal.any([signal, t]) : t;
  let r: Response;
  try {
    r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: both });
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    if (t.aborted) throw new BeeraError("timeout", `The model took longer than ${Math.round(timeoutMs / 60000)} minutes to answer.`);
    throw new BeeraError("tool_missing", `Could not reach Ollama at ${new URL(url).origin}: ${(e as Error).message}`,
      { hint: "Install Ollama from ollama.com and start it, or set its address in Settings > Models, then retry." });
  }
  const text = await r.text();
  if (!r.ok) {
    const missing = r.status === 404 && /not found|pull/i.test(text);
    throw new BeeraError(missing ? "tool_missing" : "tool_failed", `Ollama answered ${r.status}: ${text.slice(0, 300)}`,
      missing ? { hint: "Download the model first: ollama pull <model>, then retry." } : {});
  }
  return JSON.parse(text) as T;
}

export class Ollama implements LlmProvider {
  name = "ollama";
  model: string;
  embedModel: string;
  url: string;
  price = { input: 0, output: 0 };

  constructor(s: Pick<LlmSettings, "ollama_url" | "model" | "embed_model">) {
    this.url = s.ollama_url.replace(/\/+$/, "");
    this.model = s.model;
    this.embedModel = s.embed_model;
  }

  async chat(req: LlmRequest): Promise<LlmAnswer> {
    const t0 = Date.now();
    const r = await post<{ message: { content: string }; prompt_eval_count?: number; eval_count?: number }>(`${this.url}/api/chat`, {
      model: this.model, messages: req.messages, stream: false, format: req.schema ?? undefined,
      options: { temperature: req.temperature ?? 0.8, num_ctx: 16384 }, keep_alive: "10m",
    }, req.signal);
    return { text: r.message.content, input_tokens: r.prompt_eval_count ?? 0, output_tokens: r.eval_count ?? 0, ms: Date.now() - t0, model: this.model };
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    const r = await post<{ embeddings: number[][] }>(`${this.url}/api/embed`, { model: this.embedModel, input: texts }, signal, 5 * 60_000);
    return r.embeddings;
  }

  /** Which models are downloaded, or null when Ollama is not running. */
  async models(): Promise<string[] | null> {
    try {
      const r = await fetch(`${this.url}/api/tags`, { signal: AbortSignal.timeout(3000) });
      if (!r.ok) return null;
      const j = (await r.json()) as { models: { name: string }[] };
      return j.models.map((m) => m.name);
    } catch {
      return null;
    }
  }
}

export function providerFor(s: LlmSettings): LlmProvider {
  if (s.provider === "ollama") return new Ollama(s);
  if (s.provider === "claude") {
    throw new BeeraError("out_of_budget", "Claude is not set up in Beera. It costs money, so it stays off until you ask for it.",
      { hint: "Use Ollama (free) in Settings > Models, or tell me to add Claude with a monthly budget.", retryable: false });
  }
  throw new BeeraError("bad_input", "No language model is turned on.", { hint: "Choose Ollama in Settings > Models.", retryable: false });
}

/** Cosine similarity of two embeddings. */
export function cosine(a: number[], b: number[]) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i]! * b[i]!; na += a[i]! ** 2; nb += b[i]! ** 2; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** The first JSON value in a model's answer (models sometimes wrap it in ``` fences or add a sentence). */
export function parseJsonAnswer(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1]! : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.search(/[[{]/);
    if (start >= 0) {
      const open = body[start]!, close = open === "{" ? "}" : "]";
      const end = body.lastIndexOf(close);
      if (end > start) return JSON.parse(body.slice(start, end + 1));
    }
    throw new BeeraError("tool_failed", "The model's answer is not valid JSON.");
  }
}
