import { afterEach, describe, expect, it, vi } from "vitest";
import { Ollama, parseStream } from "../src/llm.ts";

describe("Ollama streamed answer", () => {
  it("joins the pieces and reads the token counts from the last line", () => {
    const body = ['{"message":{"content":"{\\"a\\":"},"done":false}', '{"message":{"content":"1}"},"done":false}',
      '{"message":{"content":""},"done":true,"prompt_eval_count":120,"eval_count":7}', ""].join("\n");
    expect(parseStream(body)).toEqual({ text: '{"a":1}', input: 120, output: 7 });
  });
  it("fails on an answer cut off before done, and on an error line", () => {
    expect(() => parseStream('{"message":{"content":"{"},"done":false}\n')).toThrow(/ended before/);
    expect(() => parseStream('{"error":"model ran out of memory"}\n')).toThrow(/out of memory/);
  });
});

describe("Ollama thinking models", () => {
  afterEach(() => vi.unstubAllGlobals());
  const run = async (caps: string[], model: string) => {
    const sent: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
      if (url.endsWith("/api/show")) return new Response(JSON.stringify({ capabilities: caps }));
      sent.push(JSON.parse(init.body));
      return new Response('{"message":{"content":"ok"},"done":true,"prompt_eval_count":1,"eval_count":1}\n');
    }));
    await new Ollama({ ollama_url: "http://x:1", model, embed_model: "e" }).chat({ messages: [{ role: "user", content: "hi" }] });
    return sent[0]!;
  };
  it("turns thinking off for a model that thinks, and sends nothing new to one that doesn't", async () => {
    expect((await run(["completion", "thinking"], "qwen3")).think).toBe(false);
    expect("think" in (await run(["completion"], "qwen2.5:7b"))).toBe(false);
  });
});
