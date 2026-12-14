import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveQuote } from "../catalog/search";
import type { CrisisClassifier, SafetyLevel } from "../safety/classifier";
import type { CrisisResources } from "../safety/resources";
import type { Locale } from "./card";
import { match, type MatchDeps, type MatchInput, type QuoteSearch } from "./match";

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

/** 假的向量检索：记下被调用的参数，按顺序返回库里第一条没被排除的。 */
function fakeSearch(library: LiveQuote[]) {
  const calls: { text: string; excludeIds: string[]; avoidCrisisExcluded: boolean }[] = [];
  const search: QuoteSearch = {
    async nearest(text, excludeIds, { avoidCrisisExcluded }) {
      calls.push({ text, excludeIds, avoidCrisisExcluded });
      return (
        library.find((q) => !excludeIds.includes(q.id) && !(avoidCrisisExcluded && q.crisisExclude)) ?? null
      );
    },
  };
  return { calls, search };
}

/** 假的 LLM 危机分类：固定返回某个结果，或者抛错 / 永不返回。 */
function fakeClassifier(behavior: SafetyLevel | "throw" | "hang" = "none") {
  const calls: string[] = [];
  const classifier: CrisisClassifier = {
    async classify(text) {
      calls.push(text);
      if (behavior === "throw") throw new Error("危机分类服务出错（HTTP 429）：daily free allocation exceeded");
      if (behavior === "hang") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      return behavior;
    },
  };
  return { calls, classifier };
}

const RESOURCES: CrisisResources = {
  cn: [{ name: "全国统一心理援助热线", phone: "12356", hours: null, url: null }],
  tw: [{ name: "衛生福利部安心專線", phone: "1925", hours: null, url: null }],
  hk: [{ name: "撒瑪利亞會", phone: "2896 0000", hours: null, url: null }],
  intl: [{ name: "988 Suicide & Crisis Lifeline", phone: "988", hours: null, url: null }],
};

function deps(
  library: LiveQuote[] = [entry()],
  safety: SafetyLevel | "throw" | "hang" = "none",
): MatchDeps & { searchCalls: ReturnType<typeof fakeSearch>["calls"]; classifierCalls: string[]; resourceLocales: Locale[] } {
  const { calls: searchCalls, search } = fakeSearch(library);
  const { calls: classifierCalls, classifier } = fakeClassifier(safety);
  const resourceLocales: Locale[] = [];
  return {
    search,
    classifier,
    crisisResources: (locale) => (resourceLocales.push(locale), RESOURCES),
    searchCalls,
    classifierCalls,
    resourceLocales,
  };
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
    const outcome = await match(input(HEART), deps([entry(), entry({ id: "other" })]));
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
    expect(outcome.card.resonance).toContain("苏轼");
  });

  it("把要排除的条目传给检索，排除的不会出现", async () => {
    const d = deps([entry(), entry({ id: "other" })]);
    const outcome = await match(input(HEART, ["su-shi-dingfengbo"]), d);
    expect(d.searchCalls[0].excludeIds).toEqual(["su-shi-dingfengbo"]);
    expect(outcome.kind === "result" && outcome.card.id).toBe("other");
  });

  it("都被排除了时返回 none", async () => {
    expect(await match(input(HEART, ["su-shi-dingfengbo"]), deps())).toEqual({ kind: "none" });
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
    expect([...d.searchCalls[0].text]).toHaveLength(600);
    expect([...d.classifierCalls[0]]).toHaveLength(600);
  });

  it("外文原作：原文在上，附当前语言的译文", async () => {
    const outcome = await match(
      input(HEART),
      deps([
        entry({
          originalLang: "en",
          quoteOriginal: "If you shed tears when you miss the sun, you also miss the stars.",
          quoteZhHans: "如果你因失去了太阳而流泪，那么你也将失去群星了。",
        }),
      ]),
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
        deps([entry({ contextZhHans: "回首向来萧瑟处，归去，也无风雨也无晴！后面还有" })]),
      );
      if (outcome.kind !== "result") throw new Error(outcome.kind);
      expect(outcome.card.context?.highlight).toBe("回首向来萧瑟处，归去，也无风雨也无晴");
    });

    it("选段未核对（context_reviewed_at 为空）时不显示", async () => {
      const outcome = await match(input(HEART), deps([entry({ contextReviewedAt: null })]));
      expect(outcome.kind === "result" && outcome.card.context).toBeNull();
    });

    it("没有选段时不显示", async () => {
      const outcome = await match(input(HEART), deps([entry({ contextZhHans: null })]));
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
        nearest: async () => {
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
      const d = deps([entry()], "crisis");
      const outcome = await match(input("最近总觉得撑不住了，想去一个很远的地方"), d);
      expect(outcome).toEqual({ kind: "crisis", region: "cn", resources: RESOURCES });
      expect(d.searchCalls).toHaveLength(0);
      expect(JSON.stringify(outcome)).not.toContain("回首向来萧瑟处");
    });

    it("关键词命中时直接拦截，不再调用 LLM", async () => {
      const d = deps([entry()], "none");
      expect((await match(input(CRISIS), d)).kind).toBe("crisis");
      expect(d.classifierCalls).toHaveLength(0);
      expect(d.searchCalls).toHaveLength(0);
    });

    it("LLM 出错（例如超出免费额度）时，关键词兜底仍能拦截", async () => {
      const d = deps([entry()], "throw");
      expect((await match(input(CRISIS), d)).kind).toBe("crisis");
    });

    it("LLM 超时时，关键词兜底仍能拦截", async () => {
      const d = deps([entry()], "hang");
      expect((await match(input("I keep thinking about ending it all"), d)).kind).toBe("crisis");
    });

    it("默认地区跟随界面语言：简体 → 大陆，繁体 → 台湾，英文 → 海外", async () => {
      for (const [locale, region] of [
        ["zh-Hans", "cn"],
        ["zh-Hant", "tw"],
        ["en", "intl"],
      ] as const) {
        const d = deps([entry()], "crisis");
        const outcome = await match(input(HEART, [], locale), d);
        expect(outcome).toMatchObject({ kind: "crisis", region });
        expect(d.resourceLocales).toEqual([locale]);
      }
    });

    it("疑似（concern）：照常给名言，但跳过标了 crisis_exclude 的条目", async () => {
      const sensitive = entry({ id: "sima-qian-bao-ren-an-shu", crisisExclude: true });
      const d = deps([sensitive, entry()], "concern");
      const outcome = await match(input(HEART), d);
      expect(d.searchCalls[0].avoidCrisisExcluded).toBe(true);
      expect(outcome.kind === "result" && outcome.card.id).toBe("su-shi-dingfengbo");
    });

    it("LLM 出错且没命中关键词时，按疑似处理", async () => {
      const sensitive = entry({ id: "sima-qian-bao-ren-an-shu", crisisExclude: true });
      const d = deps([sensitive, entry()], "throw");
      const outcome = await match(input(HEART), d);
      expect(d.searchCalls[0].avoidCrisisExcluded).toBe(true);
      expect(outcome.kind === "result" && outcome.card.id).toBe("su-shi-dingfengbo");
    });

    it("没有危机信号时照常检索全部上线条目", async () => {
      const d = deps([entry({ crisisExclude: true })], "none");
      expect((await match(input(HEART), d)).kind).toBe("result");
      expect(d.searchCalls[0].avoidCrisisExcluded).toBe(false);
    });

    it("LLM 出错时日志只有错误原因，没有心事", async () => {
      const lines: string[] = [];
      vi.spyOn(console, "error").mockImplementation((...args) => {
        lines.push(args.map(String).join(" "));
      });
      await match(input(CRISIS + "。"), deps([entry()], "throw"));
      await match(input(HEART), deps([entry()], "throw"));
      expect(lines.join("\n")).toContain("HTTP 429");
      expect(lines.join("\n")).not.toContain(HEART);
      expect(lines.join("\n")).not.toContain("不想活");
    });
  });
});
