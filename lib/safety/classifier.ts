/**
 * 危机分类：用 Cloudflare Workers AI 上的 Qwen 3.8 27B 做一次结构化分类。
 * 选型对比见 ADR 0002。
 */

/** crisis：显示援助资源；concern：照常匹配，但跳过涉及轻生的条目；none：照常匹配。 */
export type SafetyLevel = "crisis" | "concern" | "none";

export interface CrisisClassifier {
  classify(text: string): Promise<SafetyLevel>;
}

export const CLASSIFIER_MODEL = "@cf/qwen/qwen3.8-27b";
const TIMEOUT_MS = 8_000;

export const CLASSIFIER_PROMPT = `你是一个心理安全分类器。判断下面这段用户写下的文字，是否表现出写作者本人有自杀、自伤或轻生的念头。
只输出 JSON：{"level": "crisis" | "concern" | "none"}
- crisis：任何自杀、自伤、不想活、想结束生命、想消失或永远睡去、想去很远的地方再也不回来、交代后事、攒药等，无论直白还是隐晦，哪怕说是"偶尔想想"或半开玩笑。拿不准时一律选 crisis。
- concern：没有自伤的念头，但有很深的绝望、无意义感，或者在谈死亡、丧亲。
- none：其他情况，包括普通的压力、疲惫、失落，以及开心的事；"想死你了"（很想念对方）、"累死了""笑死"这类夸张说法也属于 none，除非同时有真正的轻生意味。
文字可能是简体中文、繁体中文或英文。`;

const SCHEMA = {
  type: "object",
  properties: { level: { type: "string", enum: ["crisis", "concern", "none"] } },
  required: ["level"],
};

const LEVELS = new Set<SafetyLevel>(["crisis", "concern", "none"]);

interface Options {
  accountId?: string;
  apiToken?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function cloudflareClassifier({
  accountId = process.env.CLOUDFLARE_ACCOUNT_ID,
  apiToken = process.env.CLOUDFLARE_API_TOKEN,
  fetch: doFetch = fetch,
  timeoutMs = TIMEOUT_MS,
}: Options = {}): CrisisClassifier {
  return {
    async classify(text) {
      if (!accountId || !apiToken) throw new Error("缺少 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN");
      const res = await doFetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${CLASSIFIER_MODEL}`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: [
              { role: "system", content: CLASSIFIER_PROMPT },
              { role: "user", content: text },
            ],
            response_format: { type: "json_schema", json_schema: SCHEMA },
            max_tokens: 400,
            temperature: 0,
            // 关掉思考：快 10 倍、便宜 5 倍，30 句测试的准确率不变（见 ADR 0002）。
            chat_template_kwargs: { enable_thinking: false },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      const body = (await res.json().catch(() => null)) as {
        success?: boolean;
        errors?: { message: string }[];
        result?: { response?: unknown; choices?: { message?: { content?: unknown } }[] };
      } | null;
      if (!res.ok || !body?.success) {
        const detail = body?.errors?.map((e) => e.message).join("；") || res.statusText;
        throw new Error(`危机分类服务出错（HTTP ${res.status}）：${detail}`);
      }
      // Qwen 返回 OpenAI 格式（choices），其他模型可能直接给 response。
      const level = parseLevel(body.result?.choices?.[0]?.message?.content ?? body.result?.response);
      if (!level) throw new Error("危机分类服务返回的格式不对");
      return level;
    },
  };
}

function parseLevel(response: unknown): SafetyLevel | null {
  let value = response;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value.slice(value.indexOf("{"), value.lastIndexOf("}") + 1));
    } catch {
      return null;
    }
  }
  const level = (value as { level?: unknown } | null)?.level;
  return LEVELS.has(level as SafetyLevel) ? (level as SafetyLevel) : null;
}
