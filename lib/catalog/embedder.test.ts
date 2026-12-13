import { describe, expect, it } from "vitest";
import { cloudflareEmbedder } from "./embedder";

const vec = (n: number) => Array.from({ length: 1024 }, () => n);

function fakeFetch(respond: (texts: string[]) => { status?: number; body: unknown }) {
  const calls: string[][] = [];
  const doFetch = (async (_url: string, init: RequestInit) => {
    const texts = JSON.parse(String(init.body)).text as string[];
    calls.push(texts);
    const { status = 200, body } = respond(texts);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, doFetch };
}

const ok = (texts: string[]) => ({ body: { success: true, result: { data: texts.map((_, i) => vec(i)) } } });

describe("cloudflareEmbedder", () => {
  it("超过 100 条时分批请求，并按原顺序拼回结果", async () => {
    const { calls, doFetch } = fakeFetch(ok);
    const embedder = cloudflareEmbedder({ accountId: "a", apiToken: "t", fetch: doFetch });
    const texts = Array.from({ length: 250 }, (_, i) => `t${i}`);
    const out = await embedder.embed(texts);
    expect(calls.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(out).toHaveLength(250);
    expect(out[100][0]).toBe(0);
    expect(out[249][0]).toBe(49);
  });

  it("服务报错时抛出带原因的错误", async () => {
    const { doFetch } = fakeFetch(() => ({
      status: 401,
      body: { success: false, errors: [{ message: "Authentication error" }] },
    }));
    const embedder = cloudflareEmbedder({ accountId: "a", apiToken: "t", fetch: doFetch });
    await expect(embedder.embed(["x"])).rejects.toThrow(/HTTP 401.*Authentication error/);
  });

  it("维度不对时拒绝结果", async () => {
    const { doFetch } = fakeFetch(() => ({ body: { success: true, result: { data: [[1, 2, 3]] } } }));
    const embedder = cloudflareEmbedder({ accountId: "a", apiToken: "t", fetch: doFetch });
    await expect(embedder.embed(["x"])).rejects.toThrow(/维度/);
  });

  it("缺少密钥时给出提示", async () => {
    const embedder = cloudflareEmbedder({ accountId: "", apiToken: "", fetch: fakeFetch(ok).doFetch });
    await expect(embedder.embed(["x"])).rejects.toThrow(/CLOUDFLARE_API_TOKEN/);
  });
});
