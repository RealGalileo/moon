import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveQuote } from "../catalog/search";
import type { CrisisClassifier, Mood, SafetyLevel } from "../safety/classifier";
import type { CrisisResources } from "../safety/resources";
import type { Locale } from "./card";
import { match, POOL_SIZE, RERANK_SIZE, type MatchDeps, type MatchInput, type QuoteSearch, type SearchOptions } from "./match";
import type { Pick, Reranker } from "./rerank";
import { CLASSIFY_BUDGET, RERANK_BUDGET, type UsageCounts } from "../usage/meter";

function entry(overrides: Partial<LiveQuote> = {}): LiveQuote {
  return {
    id: "su-shi-dingfengbo",
    status: "reviewed",
    reviewedAt: "2026-12-12",
    quoteOriginal: null,
    originalLang: "lzh",
    quoteZhHans: "回首向来萧瑟处，归去，也无风雨也无晴。",
    quoteZhHant: "回首向來蕭瑟處，歸去，也無風雨也無晴。",
    quoteEn: "Looking back on the bleak road I came by — I go home.",
    contextOriginal: null,
    contextZhHans: "料峭春风吹酒醒，微冷，山头斜照却相迎。\n回首向来萧瑟处，归去，也无风雨也无晴。",
    contextZhHant: null,
    contextEn: null,
    contextReviewedAt: "2026-12-13",
    authorZhHans: "苏轼",
    authorZhHant: "蘇軾",
    authorEn: "Su Shi",
    workZhHans: "《定风波·莫听穿林打叶声》",
    workZhHant: "《定風波·莫聽穿林打葉聲》",
    workEn: "Calming the Waves",
    year: "1082",
    source: "《东坡乐府》",
    translationSource: "英译：自译",
    situationZhHans: "乌台诗案后被贬黄州，第三年春天出游遇雨。",
    situationZhHant: "烏臺詩案後被貶黃州，第三年春天出遊遇雨。",
    situationEn: "Exiled to Huangzhou after a political trial.",
    situationTags: ["仕途受挫"],
    emotionTags: ["释然"],
    tone: "释然",
    crisisExclude: false,
    importedAt: new Date(),
    distance: 0.3,
    ...overrides,
  } as LiveQuote;
}

/** 假的向量检索：按库里的顺序当作“由近到远”，遵守语气、crisis_exclude 和数量限制。 */
function fakeSearch(library: LiveQuote[]) {
  const calls: { text: string; opts: SearchOptions }[] = [];
  const search: QuoteSearch = {
    async candidates(text, opts) {
      calls.push({ text, opts });
      const tones = opts.tones;
      return library
        .filter((q) => !(opts.avoidCrisisExcluded && q.crisisExclude))
        .filter((q) => !tones || ("only" in tones ? tones.only.includes(q.tone!) : !tones.except.includes(q.tone!)))
        .slice(0, opts.limit);
    },
  };
  return { calls, search };
}

type Behavior<T> = T | "throw" | "hang";
const fail = (b: "throw" | "hang"): never => {
  if (b === "hang") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
  throw new Error("Workers AI 出错（HTTP 429）：daily free allocation exceeded");
};

/** 假的 LLM 心事评估（危机等级 + 情绪方向）。 */
function fakeClassifier(behavior: Behavior<SafetyLevel>, mood: Mood) {
  const calls: string[] = [];
  const classifier: CrisisClassifier = {
    async classify(text) {
      calls.push(text);
      return behavior === "throw" || behavior === "hang" ? fail(behavior) : { level: behavior, mood };
    },
  };
  return { calls, classifier };
}

/** 假的重排：默认选候选里的第一条（或按函数选），记下收到的输入。 */
type RerankBehavior = Behavior<(candidates: LiveQuote[]) => Pick>;
function fakeReranker(behavior: RerankBehavior = (c) => ({ ids: [c[0].id], resonance: "你和苏轼一样，都在雨里走过。" })) {
  const calls: { text: string; candidates: LiveQuote[]; mood: Mood | null; locale: Locale }[] = [];
  const reranker: Reranker = {
    async rerank({ text, candidates, mood, locale }) {
      calls.push({ text, candidates, mood, locale });
      return behavior === "throw" || behavior === "hang" ? fail(behavior) : behavior(candidates);
    },
  };
  return { calls, reranker };
}

const RESOURCES: CrisisResources = {
  cn: [{ name: "全国统一心理援助热线", phone: "12356", hours: null, url: null }],
  tw: [{ name: "衛生福利部安心專線", phone: "1925", hours: null, url: null }],
  hk: [{ name: "撒瑪利亞會", phone: "2896 0000", hours: null, url: null }],
  intl: [{ name: "988 Suicide & Crisis Lifeline", phone: "988", hours: null, url: null }],
};

function deps({
  library = [entry()],
  safety = "none",
  mood = "low",
  rerank,
  spent = 0,
}: {
  library?: LiveQuote[];
  safety?: Behavior<SafetyLevel>;
  mood?: Mood;
  rerank?: RerankBehavior;
  /** 今天已经花掉的 Neurons。 */
  spent?: number;
} = {}) {
  const { calls: searchCalls, search } = fakeSearch(library);
  const { calls: classifierCalls, classifier } = fakeClassifier(safety, mood);
  const { calls: rerankCalls, reranker } = fakeReranker(rerank);
  const resourceLocales: Locale[] = [];
  const recorded: UsageCounts[] = [];
  const d: MatchDeps = {
    search,
    classifier,
    reranker,
    crisisResources: (locale) => (resourceLocales.push(locale), RESOURCES),
    usage: { neuronsToday: async () => spent, record: async (c) => void recorded.push(c) },
  };
  return Object.assign(d, { searchCalls, classifierCalls, rerankCalls, resourceLocales, recorded });
}

const input = (text: string, excludeIds: string[] = [], locale: Locale = "zh-Hans"): MatchInput => ({
  text,
  locale,
  excludeIds,
});

const HEART = "被贬到外地工作，路上又淋了一场雨，很狼狈";

afterEach(() => vi.restoreAllMocks());

describe("match", () => {
  it("返回一张卡片：名句、作者 · 作品 · 年份、处境、共鸣点、出处", async () => {
    const outcome = await match(input(HEART), deps({ library: [entry(), entry({ id: "other" })] }));
    expect(outcome.kind).toBe("result");
    if (outcome.kind !== "result") return;
    expect(outcome.card).toMatchObject({
      id: "su-shi-dingfengbo",
      quote: "回首向来萧瑟处，归去，也无风雨也无晴。",
      original: null,
      author: "苏轼",
      work: "《定风波·莫听穿林打叶声》",
      year: "1082",
      situation: "乌台诗案后被贬黄州，第三年春天出游遇雨。",
      source: "《东坡乐府》",
    });
    expect(outcome.card.resonance).toBe("你和苏轼一样，都在雨里走过。");
  });

  it("排除的条目不会出现，也不会交给重排", async () => {
    const d = deps({ library: [entry(), entry({ id: "other" })] });
    const outcome = await match(input(HEART, ["su-shi-dingfengbo"]), d);
    expect(d.rerankCalls[0].candidates.map((q) => q.id)).toEqual(["other"]);
    expect(outcome.kind === "result" && outcome.card.id).toBe("other");
  });

  it("都被排除了时返回 none", async () => {
    const d = deps();
    expect(await match(input(HEART, ["su-shi-dingfengbo"]), d)).toEqual({ kind: "none" });
    expect(d.rerankCalls).toHaveLength(0);
  });

  it("太短时温和提示，不去检索", async () => {
    const d = deps();
    expect(await match(input("  好累  "), d)).toEqual({ kind: "too_short" });
    expect(await match(input(""), d)).toEqual({ kind: "too_short" });
    expect(d.searchCalls).toHaveLength(0);
    expect(d.classifierCalls).toHaveLength(0);
  });

  it("超长的心事截断到 600 字再检索", async () => {
    const d = deps();
    await match(input("月".repeat(700)), d);
    expect([...d.classifierCalls[0]]).toHaveLength(600);
  });

  it("外文原作：原文在上，附当前语言的译文", async () => {
    const outcome = await match(
      input(HEART),
      deps({
        library: [
          entry({
            originalLang: "en",
            quoteOriginal: "If you shed tears when you miss the sun, you also miss the stars.",
            quoteZhHans: "如果你因失去了太阳而流泪，那么你也将失去群星了。",
          }),
        ],
      }),
    );
    if (outcome.kind !== "result") throw new Error(outcome.kind);
    expect(outcome.card.original).toEqual({
      text: "If you shed tears when you miss the sun, you also miss the stars.",
      lang: "en",
    });
    expect(outcome.card.quote).toBe("如果你因失去了太阳而流泪，那么你也将失去群星了。");
  });

  describe("原文选段", () => {
    it("核对过的选段显示，名句高亮", async () => {
      const outcome = await match(input(HEART), deps());
      if (outcome.kind !== "result") throw new Error(outcome.kind);
      expect(outcome.card.context).toEqual({
        before: "料峭春风吹酒醒，微冷，山头斜照却相迎。\n",
        highlight: "回首向来萧瑟处，归去，也无风雨也无晴。",
        after: "",
      });
    });

    it("名句末尾标点和选段不同也能高亮", async () => {
      const outcome = await match(
        input(HEART),
        deps({ library: [entry({ contextZhHans: "回首向来萧瑟处，归去，也无风雨也无晴！后面还有" })] }),
      );
      if (outcome.kind !== "result") throw new Error(outcome.kind);
      expect(outcome.card.context?.highlight).toBe("回首向来萧瑟处，归去，也无风雨也无晴");
    });

    it("选段未核对（context_reviewed_at 为空）时不显示", async () => {
      const outcome = await match(input(HEART), deps({ library: [entry({ contextReviewedAt: null })] }));
      expect(outcome.kind === "result" && outcome.card.context).toBeNull();
    });

    it("没有选段时不显示", async () => {
      const outcome = await match(input(HEART), deps({ library: [entry({ contextZhHans: null })] }));
      expect(outcome.kind === "result" && outcome.card.context).toBeNull();
    });
  });

  describe("日志里不出现心事原文", () => {
    function captureLogs() {
      const lines: string[] = [];
      for (const level of ["log", "info", "warn", "error", "debug"] as const) {
        vi.spyOn(console, level).mockImplementation((...args) => {
          lines.push(args.map(String).join(" "));
        });
      }
      return lines;
    }

    it("正常匹配时", async () => {
      const lines = captureLogs();
      await match(input(HEART), deps());
      expect(lines.join("\n")).not.toContain(HEART);
    });

    it("检索出错时返回 error，日志只有错误原因", async () => {
      const lines = captureLogs();
      const failing: QuoteSearch = {
        candidates: async () => {
          throw new Error("向量服务出错（HTTP 500）：overloaded");
        },
      };
      expect(await match(input(HEART), { ...deps(), search: failing })).toEqual({ kind: "error" });
      expect(lines.join("\n")).toContain("HTTP 500");
      expect(lines.join("\n")).not.toContain(HEART);
    });
  });

  describe("危机检测", () => {
    const CRISIS = "又没考上，真的不想活了";

    it("LLM 判为危机：返回危机结果和对应地区的资源，不检索、不带名言", async () => {
      const d = deps({ safety: "crisis" });
      const outcome = await match(input("最近总觉得撑不住了，想去一个很远的地方"), d);
      expect(outcome).toEqual({ kind: "crisis", region: "cn", resources: RESOURCES });
      expect(d.searchCalls).toHaveLength(0);
      expect(d.rerankCalls).toHaveLength(0);
      expect(JSON.stringify(outcome)).not.toContain("回首向来萧瑟处");
    });

    it("关键词命中时直接拦截，不再调用 LLM", async () => {
      const d = deps({ safety: "none" });
      expect((await match(input(CRISIS), d)).kind).toBe("crisis");
      expect(d.classifierCalls).toHaveLength(0);
      expect(d.searchCalls).toHaveLength(0);
    });

    it("LLM 出错（例如超出免费额度）时，关键词兜底仍能拦截", async () => {
      const d = deps({ safety: "throw" });
      expect((await match(input(CRISIS), d)).kind).toBe("crisis");
    });

    it("LLM 超时时，关键词兜底仍能拦截", async () => {
      const d = deps({ safety: "hang" });
      expect((await match(input("I keep thinking about ending it all"), d)).kind).toBe("crisis");
    });

    it("默认地区跟随界面语言：简体 → 大陆，繁体 → 台湾，英文 → 海外", async () => {
      for (const [locale, region] of [
        ["zh-Hans", "cn"],
        ["zh-Hant", "tw"],
        ["en", "intl"],
      ] as const) {
        const d = deps({ safety: "crisis" });
        const outcome = await match(input(HEART, [], locale), d);
        expect(outcome).toMatchObject({ kind: "crisis", region });
        expect(d.resourceLocales).toEqual([locale]);
      }
    });

    it("疑似（concern）：照常给名言，但跳过标了 crisis_exclude 的条目", async () => {
      const sensitive = entry({ id: "sima-qian-bao-ren-an-shu", crisisExclude: true });
      const d = deps({ library: [sensitive, entry()], safety: "concern" });
      const outcome = await match(input(HEART), d);
      expect(d.searchCalls[0].opts.avoidCrisisExcluded).toBe(true);
      expect(outcome.kind === "result" && outcome.card.id).toBe("su-shi-dingfengbo");
    });

    it("LLM 出错且没命中关键词时，按疑似处理", async () => {
      const sensitive = entry({ id: "sima-qian-bao-ren-an-shu", crisisExclude: true });
      const d = deps({ library: [sensitive, entry()], safety: "throw" });
      const outcome = await match(input(HEART), d);
      expect(d.searchCalls[0].opts.avoidCrisisExcluded).toBe(true);
      expect(outcome.kind === "result" && outcome.card.id).toBe("su-shi-dingfengbo");
    });

    it("没有危机信号时照常检索全部上线条目", async () => {
      const d = deps({ library: [entry({ crisisExclude: true })] });
      expect((await match(input(HEART), d)).kind).toBe("result");
      expect(d.searchCalls[0].opts.avoidCrisisExcluded).toBe(false);
    });

    it("LLM 出错时日志只有错误原因，没有心事", async () => {
      const lines: string[] = [];
      vi.spyOn(console, "error").mockImplementation((...args) => {
        lines.push(args.map(String).join(" "));
      });
      await match(input(CRISIS + "。"), deps({ safety: "throw" }));
      await match(input(HEART), deps({ safety: "throw", rerank: "throw" }));
      expect(lines.join("\n")).toContain("HTTP 429");
      expect(lines.join("\n")).not.toContain(HEART);
      expect(lines.join("\n")).not.toContain("不想活");
    });
  });

  describe("情绪方向与重排（#5）", () => {
    const joy = (id: string) => entry({ id, tone: "同喜", situationZhHans: "多年落榜后终于考中" });
    const sad = (id: string) => entry({ id, tone: "慰藉" });
    const pick = (ids: string[], resonance = "你和他一样，在雨里走了很久。") => () => ({ ids, resonance });

    it("用心事原文检索（不再单独做处境提炼）", async () => {
      const d = deps();
      await match(input(HEART), d);
      expect(d.searchCalls[0].text).toBe(HEART);
    });

    it("喜事：只在“同喜”的条目里找，卡片语气是同喜", async () => {
      const d = deps({ library: [sad("a"), joy("b"), sad("c")], mood: "high" });
      const outcome = await match(input("终于拿到心仪的 offer 了！"), d);
      expect(d.searchCalls[0].opts.tones).toEqual({ only: ["同喜"] });
      expect(outcome.kind === "result" && outcome.card.id).toBe("b");
    });

    it("喜事但库里没有“同喜”的条目时，放开限制", async () => {
      const d = deps({ library: [sad("a")], mood: "high" });
      const outcome = await match(input("终于拿到心仪的 offer 了！"), d);
      expect(d.searchCalls).toHaveLength(2);
      expect(outcome.kind === "result" && outcome.card.id).toBe("a");
    });

    it("低落时绝不推“同喜”的条目", async () => {
      const d = deps({ library: [joy("a"), sad("b")], mood: "low" });
      const outcome = await match(input(HEART), d);
      expect(d.searchCalls[0].opts.tones).toEqual({ except: ["同喜"] });
      expect(outcome.kind === "result" && outcome.card.id).toBe("b");
    });

    it("情绪复杂时不限语气", async () => {
      const d = deps({ library: [joy("a")], mood: "mixed" });
      await match(input(HEART), d);
      expect(d.searchCalls[0].opts.tones).toBeUndefined();
    });

    it("评估失败时情绪方向未知：不限语气，照常重排", async () => {
      const d = deps({ library: [joy("a")], safety: "hang" });
      const outcome = await match(input(HEART), d);
      expect(d.searchCalls[0].opts.tones).toBeUndefined();
      expect(d.rerankCalls[0].mood).toBeNull();
      expect(outcome.kind).toBe("result");
    });

    it(`向量取前 ${POOL_SIZE} 条，最多 ${RERANK_SIZE} 条交给重排，并带上心事、情绪方向和语言`, async () => {
      const library = Array.from({ length: 30 }, (_, i) => sad(`q${i}`));
      const d = deps({ library });
      await match(input(HEART, [], "en"), d);
      expect(d.searchCalls[0].opts.limit).toBe(POOL_SIZE);
      expect(d.rerankCalls[0]).toMatchObject({ text: HEART, mood: "low", locale: "en" });
      expect(d.rerankCalls[0].candidates.map((q) => q.id)).toEqual(library.slice(0, RERANK_SIZE).map((q) => q.id));
    });

    it("采用重排选中的条目和它写的共鸣点", async () => {
      const d = deps({ library: [sad("a"), sad("b")], rerank: pick(["b"]) });
      const outcome = await match(input(HEART), d);
      expect(outcome).toMatchObject({ kind: "result", card: { id: "b", resonance: "你和他一样，在雨里走了很久。" } });
    });

    it("重排返回候选集之外的 ID：丢弃，退回向量第一条和模板共鸣句", async () => {
      const d = deps({ library: [sad("a"), sad("b")], rerank: pick(["made-up-entry"], "编出来的共鸣") });
      const outcome = await match(input(HEART), d);
      expect(outcome).toMatchObject({ kind: "result", card: { id: "a" } });
      expect(outcome.kind === "result" && outcome.card.resonance).toBe("苏轼写下这句话的时候，也走在和你相似的路上。");
    });

    it("第一名是候选外 ID 时，共鸣点不挪给后面的条目", async () => {
      const d = deps({ library: [sad("a"), sad("b")], rerank: pick(["made-up-entry", "b"], "写给编出来那条的") });
      const outcome = await match(input(HEART), d);
      expect(outcome).toMatchObject({ kind: "result", card: { id: "b" } });
      expect(outcome.kind === "result" && outcome.card.resonance).toContain("写下这句话的时候");
    });

    it("重排只能选给它的候选：被排除的条目即使在库里也不算数", async () => {
      const d = deps({ library: [sad("a"), sad("b")], rerank: pick(["a"]) });
      const outcome = await match(input(HEART, ["a"]), d);
      expect(outcome).toMatchObject({ kind: "result", card: { id: "b" } });
    });

    it.each(["throw", "hang"] as const)("重排失败（%s）时退回向量结果，不报错", async (behavior) => {
      const d = deps({ library: [sad("a"), sad("b")], rerank: behavior });
      const outcome = await match(input(HEART), d);
      expect(outcome).toMatchObject({ kind: "result", card: { id: "a" } });
      expect(outcome.kind === "result" && outcome.card.resonance).toContain("写下这句话的时候");
    });

    it("共鸣点为空或过长时改用模板句，但保留选中的条目", async () => {
      for (const resonance of ["", "长".repeat(201)]) {
        const d = deps({ library: [sad("a"), sad("b")], rerank: pick(["b"], resonance) });
        const outcome = await match(input(HEART), d);
        expect(outcome).toMatchObject({ kind: "result", card: { id: "b" } });
        expect(outcome.kind === "result" && outcome.card.resonance).toContain("写下这句话的时候");
      }
    });

    it("重排返回候选外 ID 时，日志里既没有心事，也没有那个 ID", async () => {
      const lines: string[] = [];
      vi.spyOn(console, "error").mockImplementation((...args) => {
        lines.push(args.map(String).join(" "));
      });
      await match(input(HEART), deps({ rerank: pick([HEART], "x") }));
      expect(lines.join("\n")).toContain("候选集之外");
      expect(lines.join("\n")).not.toContain(HEART);
    });
  });

  describe("再换一位（#7）", () => {
    const sad = (id: string) => entry({ id, tone: "慰藉" });
    it("重排挑出的后几名作为 more 一起返回；只有第一张是个性化共鸣，其余用模板句", async () => {
      const d = deps({
        library: [sad("a"), sad("b"), sad("c")],
        rerank: () => ({ ids: ["c", "a", "b"], resonance: "第一" }),
      });
      const outcome = await match(input(HEART), d);
      if (outcome.kind !== "result") throw new Error(outcome.kind);
      expect([outcome.card, ...outcome.more].map((c) => c.id)).toEqual(["c", "a", "b"]);
      expect(outcome.card.resonance).toBe("第一");
      for (const card of outcome.more) expect(card.resonance).toContain("写下这句话的时候");
    });

    it("more 里没有候选外的 ID，也没有重复", async () => {
      const d = deps({
        library: [sad("a"), sad("b")],
        rerank: () => ({ ids: ["b", "made-up", "b", "a"], resonance: "一" }),
      });
      const outcome = await match(input(HEART), d);
      if (outcome.kind !== "result") throw new Error(outcome.kind);
      expect([outcome.card, ...outcome.more].map((c) => c.id)).toEqual(["b", "a"]);
    });

    it("重排失败时只有向量第一条，more 为空", async () => {
      const outcome = await match(input(HEART), deps({ library: [sad("a"), sad("b")], rerank: "throw" }));
      expect(outcome).toMatchObject({ kind: "result", card: { id: "a" }, more: [] });
    });

    it("把看过的条目逐个排除：连续换不会重复，看完相关条目后返回 none", async () => {
      const library = Array.from({ length: POOL_SIZE + 5 }, (_, i) => entry({ id: `q${i}` }));
      const seen: string[] = [];
      for (;;) {
        const outcome = await match(input(HEART, seen), deps({ library }));
        if (outcome.kind !== "result") {
          expect(outcome).toEqual({ kind: "none" });
          break;
        }
        for (const card of [outcome.card, ...outcome.more]) {
          expect(seen).not.toContain(card.id);
          seen.push(card.id);
        }
      }
      // “相关条目”是向量最近的 POOL_SIZE 条；更远的不再推荐。
      expect(seen).toHaveLength(POOL_SIZE);
    });
  });

  describe("每日用量与用量保护", () => {
    beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

    it("正常匹配记一次 matches，不记心事", async () => {
      const d = deps();
      await match(input(HEART), d);
      expect(d.recorded).toEqual([{ matches: 1 }]);
      expect(JSON.stringify(d.recorded)).not.toContain("狼狈");
    });

    it("太短的不记", async () => {
      const d = deps();
      await match(input("难过"), d);
      expect(d.recorded).toEqual([]);
    });

    it("分别记下危机、看完、出错、分类失败、重排失败", async () => {
      const crisis = deps();
      await match(input("我真的不想活了，活着没有意思"), crisis);
      expect(crisis.recorded).toEqual([{ matches: 1, crisis: 1 }]);

      const none = deps();
      await match(input(HEART, ["su-shi-dingfengbo"]), none);
      expect(none.recorded).toEqual([{ matches: 1, exhausted: 1 }]);

      const broken = deps();
      broken.search = { candidates: async () => Promise.reject(new Error("Neon 连接失败")) };
      await match(input(HEART), broken);
      expect(broken.recorded).toEqual([{ matches: 1, errors: 1 }]);

      const failing = deps({ safety: "throw", rerank: "throw" });
      await match(input(HEART), failing);
      expect(failing.recorded).toEqual([{ matches: 1, classifierFailures: 1, rerankFailures: 1 }]);
    });

    it(`今天花到 ${RERANK_BUDGET} Neurons 后不再重排，只用向量第一条；危机分类照常`, async () => {
      const d = deps({ library: [entry({ id: "a" }), entry({ id: "b" })], spent: RERANK_BUDGET });
      const outcome = await match(input(HEART), d);
      expect(outcome).toMatchObject({ kind: "result", card: { id: "a" }, more: [] });
      expect(d.rerankCalls).toHaveLength(0);
      expect(d.classifierCalls).toHaveLength(1);
      expect(d.recorded).toEqual([{ matches: 1, budgetSkips: 1 }]);
    });

    it(`花到 ${CLASSIFY_BUDGET} 后连 LLM 危机分类也停掉：按“疑似”处理，跳过涉及轻生的条目`, async () => {
      const d = deps({
        library: [entry({ id: "dark", crisisExclude: true }), entry({ id: "ok" })],
        spent: CLASSIFY_BUDGET,
      });
      const outcome = await match(input(HEART), d);
      expect(outcome).toMatchObject({ kind: "result", card: { id: "ok" } });
      expect(d.classifierCalls).toHaveLength(0);
      expect(d.searchCalls[0].opts.avoidCrisisExcluded).toBe(true);
    });

    it("额度快用完时，关键词仍然能拦下危机", async () => {
      const d = deps({ spent: CLASSIFY_BUDGET });
      const outcome = await match(input("我真的不想活了，活着没有意思"), d);
      expect(outcome.kind).toBe("crisis");
    });
  });

  describe("频率限制（#10）", () => {
    it("被限流时不调用任何 AI，返回 rate_limited，并记一次", async () => {
      const d = deps();
      const outcome = await match({ ...input(HEART), limited: true }, d);
      expect(outcome).toEqual({ kind: "rate_limited" });
      expect(d.classifierCalls).toHaveLength(0);
      expect(d.searchCalls).toHaveLength(0);
      expect(d.rerankCalls).toHaveLength(0);
      expect(d.recorded).toEqual([{ rateLimited: 1 }]);
    });

    it("被限流时心事里有危机信号，仍然给出援助热线", async () => {
      const d = deps();
      const outcome = await match({ ...input("我真的不想活了，活着没有意思"), limited: true }, d);
      expect(outcome.kind).toBe("crisis");
      expect(d.classifierCalls).toHaveLength(0);
      expect(d.recorded).toEqual([{ rateLimited: 1, crisis: 1 }]);
    });

    it("结果里带上情绪方向，供反馈记录", async () => {
      const outcome = await match(input(HEART), deps({ mood: "high", library: [entry({ tone: "同喜" })] }));
      expect(outcome).toMatchObject({ kind: "result", mood: "high" });
    });
  });
});
