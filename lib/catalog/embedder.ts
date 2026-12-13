import { embedMany } from "ai";
import type { Embedder } from "./import";

/**
 * 多语言向量模型，经 Vercel AI Gateway 调用。
 * 英文心事也能匹配到中文条目。换模型时，维度要和 schema 里的 EMBEDDING_DIMENSIONS 一致，
 * 下一次导入会自动重算全部向量。
 */
export const EMBEDDING_MODEL = "openai/text-embedding-3-small";

export const gatewayEmbedder: Embedder = {
  modelId: EMBEDDING_MODEL,
  async embed(texts) {
    const { embeddings } = await embedMany({ model: EMBEDDING_MODEL, values: texts });
    return embeddings;
  },
};
