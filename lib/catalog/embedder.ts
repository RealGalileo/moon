import { EMBEDDING_DIMENSIONS } from "../db/schema";
import type { Embedder } from "./import";

/**
 * 多语言向量模型 BAAI bge-m3（1024 维），经 Cloudflare Workers AI 调用。
 * 名言库导入和线上给心事算向量用同一个模型、同一个服务，两边的向量才可比。
 * 中文（含文言）和跨语言匹配明显好于 multilingual-e5-small，对比见 ADR 0001。
 * 换模型时，维度要和 schema 里的 EMBEDDING_DIMENSIONS 一致，下一次导入会自动重算全部向量。
 */
export const EMBEDDING_MODEL = "@cf/baai/bge-m3";

/** Workers AI 一次最多接受 100 条文本。 */
const MAX_BATCH = 100;

type Fetch = typeof fetch;

interface Options {
  accountId?: string;
  apiToken?: string;
  fetch?: Fetch;
}

export function cloudflareEmbedder({
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  apiToken = process.env.CLOUDFLARE_API_TOKEN,
  fetch: doFetch = fetch,
}: Options = {}): Embedder {
  async function embedBatch(texts: string[]): Promise<number[][]> {
    if (!accountId || !apiToken) {
      throw new Error("缺少 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN，先运行 vercel env pull .env.local");
    }
    const res = await doFetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${EMBEDDING_MODEL}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text: texts }),
        signal: AbortSignal.timeout(30_000),
      },
    );
    const body = (await res.json().catch(() => null)) as {
      success?: boolean;
      errors?: { message: string }[];
      result?: { data?: number[][] };
    } | null;
    if (!res.ok || !body?.success) {
      const detail = body?.errors?.map((e) => e.message).join("；") || res.statusText;
      throw new Error(`向量服务出错（HTTP ${res.status}）：${detail}`);
    }
    const data = body.result?.data;
    if (data?.length !== texts.length || data.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      throw new Error(`向量服务返回的数量或维度不对（期望 ${texts.length} 条 × ${EMBEDDING_DIMENSIONS} 维）`);
    }
    return data;
  }

  return {
    modelId: EMBEDDING_MODEL,
    async embed(texts) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += MAX_BATCH) {
        out.push(...(await embedBatch(texts.slice(i, i + MAX_BATCH))));
      }
      return out;
    },
  };
}

/** 给用户心事算向量（#3 用）。bge-m3 不需要区分 query / passage 前缀。 */
export async function embedQuery(text: string, embedder = cloudflareEmbedder()) {
  return (await embedder.embed([text]))[0];
}
