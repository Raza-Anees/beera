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

/**
 * One request to Ollama. Node's fetch gives up when no answer has started within 5 minutes, and a bigger model
 * on a processor takes longer than that to write a whole answer, so chat streams (see Ollama.chat) and the
 * time limit here is our own. A failure after Ollama answered is a dropped answer, not a missing Ollama.
 */
async function send(url: string, body: unknown, signal?: AbortSignal, timeoutMs = 15 * 60_000) {
  const t = AbortSignal.timeout(timeoutMs);
  const both = signal ? AbortSignal.any([signal, t]) : t;
  const fail = (e: unknown, started: boolean): never => {
    if (signal?.aborted) throw signal.reason;
    if (t.aborted) throw new BeeraError("timeout", `The model took longer than ${Math.round(timeoutMs / 60000)} minutes to answer.`);
    if (started) throw new BeeraError("tool_failed", `Ollama stopped in the middle of its answer: ${(e as Error).message}`);
    throw new BeeraError("tool_missing", `Could not reach Ollama at ${new URL(url).origin}: ${(e as Error).message}`,
      { hint: "Install Ollama from ollama.com and start it, or set its address in Settings > Models, then retry." });
  };
  let r: Response;
  try {
    r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: both });
  } catch (e) {
    return fail(e, false);
  }
  return { r, fail: (e: unknown) => fail(e, true) };
}

async function post<T>(url: string, body: unknown, signal?: AbortSignal, timeoutMs = 15 * 60_000): Promise<T> {
  const { r, fail } = await send(url, body, signal, timeoutMs);
  let text = "";
  try { text = await r.text(); } catch (e) { fail(e); }
  if (!r.ok) {
    const missing = r.status === 404 && /not found|pull/i.test(text);
    throw new BeeraError(missing ? "tool_missing" : "tool_failed", `Ollama answered ${r.status}: ${text.slice(0, 300)}`,
      missing ? { hint: "Download the model first: ollama pull <model>, then retry." } : {});
  }
  return JSON.parse(text) as T;
}

async function readAll(r: Response) {
  const out: string[] = [];
  const dec = new TextDecoder();
  for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) out.push(dec.decode(chunk, { stream: true }));
  out.push(dec.decode());
  return out.join("");
}

/** Ollama's streamed chat: one JSON object a line; the last one says done and counts the tokens. */
export function parseStream(body: string) {
  let text = "", input = 0, output = 0, done = false;
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    const j = JSON.parse(line) as { message?: { content?: string }; done?: boolean; prompt_eval_count?: number; eval_count?: number; error?: string };
    if (j.error) throw new BeeraError("tool_failed", `Ollama: ${j.error}`);
    text += j.message?.content ?? "";
    if (j.done) { done = true; input = j.prompt_eval_count ?? 0; output = j.eval_count ?? 0; }
  }
  if (!done) throw new BeeraError("tool_failed", "Ollama's answer ended before it was finished.");
  return { text, input, output };
}

// models that "think" before answering (qwen3, deepseek-r1...); asked once per model
const thinkers = new Map<string, Promise<boolean>>();
/** Whether Ollama says this model thinks first. Unknown counts as no, so older models get no new field. */
export function thinks(url: string, model: string): Promise<boolean> {
  const key = `${url} ${model}`;
  if (!thinkers.has(key)) {
    thinkers.set(key, fetch(`${url}/api/show`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model }), signal: AbortSignal.timeout(5000) })
      .then(async (r) => r.ok && ((await r.json()) as { capabilities?: string[] }).capabilities?.includes("thinking") === true)
      .catch(() => { thinkers.delete(key); return false; }));
  }
  return thinkers.get(key)!;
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
    // thinking first writes a long hidden essay before the answer: on a PC without a usable graphics card that
    // takes many minutes, and Beera's checks already catch weak answers, so it is turned off
    const think = (await thinks(this.url, this.model)) ? { think: false } : {};
    // streamed: the answer starts within seconds and arrives a few words at a time, however long the whole takes
    const { r, fail } = await send(`${this.url}/api/chat`, {
      model: this.model, messages: req.messages, stream: true, format: req.schema ?? undefined, ...think,
      options: { temperature: req.temperature ?? 0.8, num_ctx: 16384 }, keep_alive: "10m",
    }, req.signal);
    if (!r.ok) {
      const text = await r.text().catch(() => "");
      const missing = r.status === 404 && /not found|pull/i.test(text);
      throw new BeeraError(missing ? "tool_missing" : "tool_failed", `Ollama answered ${r.status}: ${text.slice(0, 300)}`,
        missing ? { hint: "Download the model first: ollama pull <model>, then retry." } : {});
    }
    const parts = parseStream(await readAll(r).catch(fail));
    return { text: parts.text, input_tokens: parts.input, output_tokens: parts.output, ms: Date.now() - t0, model: this.model };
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
