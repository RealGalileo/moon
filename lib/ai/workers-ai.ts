/**
 * 调用 Cloudflare Workers AI 上的对话模型，要求结构化（JSON）输出。
 * 心事评估（危机 + 情绪方向）和重排都走这里。选型见 ADR 0002 和 0003。
 * Gemma 4 26B：危机分类三轮 30 句测试零漏判；价格约 9,091 Neurons / 百万输入 token、
 * 27,273 Neurons / 百万输出 token（Qwen 3.8 27B 贵约 5 倍）。
 */
export const CHAT_MODEL = "@cf/google/gemma-4-26b-a4b-it";

export interface WorkersAiOptions {
  model?: string;
  accountId?: string;
  apiToken?: string;
  fetch?: typeof fetch;
}

export interface JsonRequest {
  system: string;
  user: string;
  schema: object;
  maxTokens: number;
  /** 总的等待上限。 */
  timeoutMs: number;
  /**
   * 对冲：这么久还没回音，就再发一个同样的请求，谁先回来用谁。
   * Workers AI 大约四分之一的请求会卡住 8 秒以上，其余 2 秒左右就回来（见 ADR 0003）。
   */
  hedgeAfterMs?: number;
  /**
   * 同一个值的请求会被路由到同一个模型实例，提高前缀缓存（固定的系统提示词）命中率。
   * Cloudflare 的缓存说明见 https://developers.cloudflare.com/workers-ai/features/prompt-caching/
   */
  affinity?: string;
}

export type RunJson = (req: JsonRequest) => Promise<unknown>;

export function workersAiJson({
  model = CHAT_MODEL,
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  apiToken = process.env.CLOUDFLARE_API_TOKEN,
  fetch: doFetch = fetch,
}: WorkersAiOptions = {}): RunJson {
  async function once({ system, user, schema, maxTokens, affinity }: JsonRequest, signal: AbortSignal) {
    if (!accountId || !apiToken) throw new Error("缺少 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN");
    const res = await doFetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
          ...(affinity ? { "x-session-affinity": affinity } : {}),
        },
        body: JSON.stringify({
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          response_format: { type: "json_schema", json_schema: schema },
          max_tokens: maxTokens,
          temperature: 0,
          // 关掉思考：快 10 倍、便宜 5 倍，测试集上准确率不变（见 ADR 0002）。
          chat_template_kwargs: { enable_thinking: false },
        }),
        signal,
      },
    );
    const body = (await res.json().catch(() => null)) as {
      success?: boolean;
      errors?: { message: string }[];
      result?: { response?: unknown; choices?: { message?: { content?: unknown } }[] };
    } | null;
    if (!res.ok || !body?.success) {
      const detail = body?.errors?.map((e) => e.message).join("；") || res.statusText;
      throw new Error(`Workers AI 出错（HTTP ${res.status}）：${detail}`);
    }
    // Qwen 返回 OpenAI 格式（choices），其他模型可能直接给 response。
    return parseJson(body.result?.choices?.[0]?.message?.content ?? body.result?.response);
  }

  return async (req) => {
    // 一个控制器管所有尝试：总时间到了、或者已经有结果了，就把还在跑的请求都取消。
    // 不用 AbortSignal.any(AbortSignal.timeout(...))：Node 里只被 any() 引用的超时信号可能被回收，
    // 超时就永远不触发（测试里复现过）。自己持有计时器更可靠。
    const done = new AbortController();
    const signal = done.signal;
    const timer = setTimeout(
      () => done.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")),
      req.timeoutMs,
    );
    const attempts = [once(req, signal)];
    let hedge: ReturnType<typeof setTimeout> | undefined;
    if (req.hedgeAfterMs !== undefined && req.hedgeAfterMs < req.timeoutMs) {
      attempts.push(
        new Promise((resolve, reject) => {
          hedge = setTimeout(() => once(req, signal).then(resolve, reject), req.hedgeAfterMs);
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
      );
    }
    try {
      return await Promise.any(attempts);
    } catch (e) {
      // 都失败了：报第一个请求的错误（AggregateError 不好读）。
      throw e instanceof AggregateError ? e.errors[0] : e;
    } finally {
      clearTimeout(timer);
      clearTimeout(hedge);
      done.abort();
    }
  };
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value.slice(value.indexOf("{"), value.lastIndexOf("}") + 1));
  } catch {
    throw new Error("Workers AI 返回的不是 JSON");
  }
}
