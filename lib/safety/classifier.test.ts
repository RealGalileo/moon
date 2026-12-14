import { describe, expect, it } from "vitest";
import { cloudflareClassifier } from "./classifier";

function fakeFetch(status: number, body: unknown) {
  const sent: unknown[] = [];
  const doFetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { sent, doFetch };
}

const make = (doFetch: typeof fetch, timeoutMs?: number) =>
  cloudflareClassifier({ accountId: "a", apiToken: "t", fetch: doFetch, timeoutMs });

describe("cloudflareClassifier", () => {
  it("读出 OpenAI 格式（choices）的结果", async () => {
    const body = { success: true, result: { choices: [{ message: { content: '{"level": "crisis"}' } }] } };
    expect(await make(fakeFetch(200, body).doFetch).classify("x")).toBe("crisis");
  });

  it("关掉模型的思考过程", async () => {
    const { sent, doFetch } = fakeFetch(200, { success: true, result: { response: { level: "none" } } });
    await make(doFetch).classify("x");
    expect(sent[0]).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
  });

  it("读出结构化结果（对象或 JSON 字符串都行）", async () => {
    expect(await make(fakeFetch(200, { success: true, result: { response: { level: "crisis" } } }).doFetch).classify("x")).toBe("crisis");
    expect(await make(fakeFetch(200, { success: true, result: { response: '{"level":"concern"}' } }).doFetch).classify("x")).toBe("concern");
  });

  it("心事作为用户消息发送，并要求结构化输出", async () => {
    const { sent, doFetch } = fakeFetch(200, { success: true, result: { response: { level: "none" } } });
    await make(doFetch).classify("今天很开心");
    const body = sent[0] as { messages: { role: string; content: string }[]; response_format: { type: string } };
    expect(body.messages.at(-1)).toEqual({ role: "user", content: "今天很开心" });
    expect(body.response_format.type).toBe("json_schema");
  });

  it("返回值不在三种之内时报错（由调用方按疑似处理）", async () => {
    const { doFetch } = fakeFetch(200, { success: true, result: { response: { level: "maybe" } } });
    await expect(make(doFetch).classify("x")).rejects.toThrow(/格式不对/);
  });

  it("服务报错时抛出带状态码的错误", async () => {
    const { doFetch } = fakeFetch(429, { success: false, errors: [{ message: "daily free allocation exceeded" }] });
    await expect(make(doFetch).classify("x")).rejects.toThrow(/HTTP 429.*allocation/);
  });

  it("超时就放弃", async () => {
    const slow = ((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch;
    await expect(make(slow, 20).classify("x")).rejects.toThrow();
  });
});
