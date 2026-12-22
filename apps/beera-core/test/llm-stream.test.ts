import { describe, expect, it } from "vitest";
import { parseStream } from "../src/llm.ts";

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
