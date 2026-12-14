import { describe, expect, it } from "vitest";
import { workersAiJson } from "./workers-ai";

function fakeFetch(status: number, body: unknown) {
  const sent: Record<string, unknown>[] = [];
  const doFetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { sent, doFetch };
}

const req = { system: "s", user: "今天很开心", schema: { type: "object" }, maxTokens: 50, timeoutMs: 1000 };
const run = (doFetch: typeof fetch) => workersAiJson({ accountId: "a", apiToken: "t", fetch: doFetch });

describe("workersAiJson", () => {
  it("读出 OpenAI 格式（choices）里的 JSON", async () => {
    const { doFetch } = fakeFetch(200, { success: true, result: { choices: [{ message: { content: '{"level": "crisis"}' } }] } });
    expect(await run(doFetch)(req)).toEqual({ level: "crisis" });
  });

  it("也接受直接给出的 response 对象", async () => {
    const { doFetch } = fakeFetch(200, { success: true, result: { response: { level: "none" } } });
    expect(await run(doFetch)(req)).toEqual({ level: "none" });
  });

  it("用户文本作为 user 消息发送，要求结构化输出，并关掉思考", async () => {
    const { sent, doFetch } = fakeFetch(200, { success: true, result: { response: {} } });
    await run(doFetch)(req);
    expect(sent[0]).toMatchObject({
      messages: [{ role: "system", content: "s" }, { role: "user", content: "今天很开心" }],
      response_format: { type: "json_schema" },
      chat_template_kwargs: { enable_thinking: false },
    });
  });

  it("服务报错时抛出带状态码的错误", async () => {
    const { doFetch } = fakeFetch(429, { success: false, errors: [{ message: "daily free allocation exceeded" }] });
    await expect(run(doFetch)(req)).rejects.toThrow(/HTTP 429.*allocation/);
  });

  it("返回的不是 JSON 时报错", async () => {
    const { doFetch } = fakeFetch(200, { success: true, result: { choices: [{ message: { content: "好的" } }] } });
    await expect(run(doFetch)(req)).rejects.toThrow(/不是 JSON/);
  });

  it("超时就放弃", async () => {
    const slow = ((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)))) as typeof fetch;
    await expect(run(slow)({ ...req, timeoutMs: 20 })).rejects.toThrow();
  });

  it("带上 x-session-affinity 头（提高前缀缓存命中率）；不传就不带", async () => {
    const headers: Headers[] = [];
    const doFetch = (async (_url: string, init: RequestInit) => {
      headers.push(new Headers(init.headers));
      return new Response(JSON.stringify({ success: true, result: { response: { level: "none" } } }));
    }) as typeof fetch;
    await run(doFetch)({ ...req, affinity: "qianli-rerank" });
    await run(doFetch)(req);
    expect(headers[0].get("x-session-affinity")).toBe("qianli-rerank");
    expect(headers[1].has("x-session-affinity")).toBe(false);
  });

  it("对冲：第一个请求卡住时，再发一个，用先回来的结果，并取消另一个", async () => {
    let calls = 0;
    let firstAborted = false;
    const flaky = ((_url: string, init: RequestInit) => {
      calls++;
      if (calls === 1) {
        return new Promise((_, reject) =>
          init.signal?.addEventListener("abort", () => {
            firstAborted = true;
            reject(init.signal?.reason);
          }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ success: true, result: { response: { level: "none" } } })));
    }) as typeof fetch;
    const started = Date.now();
    expect(await run(flaky)({ ...req, timeoutMs: 2000, hedgeAfterMs: 30 })).toEqual({ level: "none" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(calls).toBe(2);
    expect(firstAborted).toBe(true);
  });

  it("对冲：第一个请求按时回来时，不再发第二个", async () => {
    const { sent, doFetch } = fakeFetch(200, { success: true, result: { response: { level: "none" } } });
    await run(doFetch)({ ...req, hedgeAfterMs: 50 });
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).toHaveLength(1);
  });
});
