import { pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";
import type { Embedder } from "./import";

/**
 * 多语言向量模型 BAAI bge-m3（int8 量化，约 570MB），在本机 / 构建机里运行，不调用任何外部 API。
 * 中文（含文言）和跨语言匹配明显好于 multilingual-e5-small，对比见 ADR 0001。
 * 换模型时，维度要和 schema 里的 EMBEDDING_DIMENSIONS 一致，下一次导入会自动重算全部向量。
 */
export const EMBEDDING_MODEL = "Xenova/bge-m3";

let extractor: Promise<FeatureExtractionPipeline> | null = null;

function load() {
  extractor ??= pipeline("feature-extraction", EMBEDDING_MODEL, { dtype: "q8" });
  return extractor;
}

async function run(texts: string[]): Promise<number[][]> {
  const model = await load();
  const output = await model(texts, { pooling: "cls", normalize: true });
  return output.tolist() as number[][];
}

/** 给名言条目（作者处境）算向量。 */
export const localEmbedder: Embedder = {
  modelId: `${EMBEDDING_MODEL}#q8`,
  embed: run,
};

/** 给用户心事算向量（#3 用）。bge-m3 不需要区分 query / passage 前缀。 */
export const embedQuery = async (text: string) => (await run([text]))[0];
