import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveQuote } from "../catalog/search";
import { match, type MatchInput, type QuoteSearch } from "./match";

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
    importedAt: new Date(),
    distance: 0.3,
    ...overrides,
  } as LiveQuote;
}

/** 假的向量检索：记下被调用的参数，按顺序返回库里第一条没被排除的。 */
function fakeSearch(library: LiveQuote[]) {
  const calls: { text: string; excludeIds: string[] }[] = [];
  const search: QuoteSearch = {
    async nearest(text, excludeIds) {
      calls.push({ text, excludeIds });
      return library.find((q) => !excludeIds.includes(q.id)) ?? null;
    },
  };
  return { calls, search };
}

const input = (text: string, excludeIds: string[] = []): MatchInput => ({
  text,
  locale: "zh-Hans",
  excludeIds,
});

const HEART = "被贬到外地工作，路上又淋了一场雨，很狼狈";

afterEach(() => vi.restoreAllMocks());

describe("match", () => {
  it("返回一张卡片：名句、作者 · 作品 · 年份、处境、共鸣点、出处", async () => {
    const { search } = fakeSearch([entry(), entry({ id: "other" })]);
    const outcome = await match(input(HEART), search);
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
    const { calls, search } = fakeSearch([entry(), entry({ id: "other" })]);
    const outcome = await match(input(HEART, ["su-shi-dingfengbo"]), search);
    expect(calls[0].excludeIds).toEqual(["su-shi-dingfengbo"]);
    expect(outcome.kind === "result" && outcome.card.id).toBe("other");
  });

  it("都被排除了时返回 none", async () => {
    const { search } = fakeSearch([entry()]);
    expect(await match(input(HEART, ["su-shi-dingfengbo"]), search)).toEqual({ kind: "none" });
  });

  it("太短时温和提示，不去检索", async () => {
    const { calls, search } = fakeSearch([entry()]);
    expect(await match(input("  好累  "), search)).toEqual({ kind: "too_short" });
    expect(await match(input(""), search)).toEqual({ kind: "too_short" });
    expect(calls).toHaveLength(0);
  });

  it("超长的心事截断到 600 字再检索", async () => {
    const { calls, search } = fakeSearch([entry()]);
    await match(input("月".repeat(700)), search);
    expect([...calls[0].text]).toHaveLength(600);
  });

  it("外文原作：原文在上，附当前语言的译文", async () => {
    const { search } = fakeSearch([
      entry({
        originalLang: "en",
        quoteOriginal: "If you shed tears when you miss the sun, you also miss the stars.",
        quoteZhHans: "如果你因失去了太阳而流泪，那么你也将失去群星了。",
      }),
    ]);
    const outcome = await match(input(HEART), search);
    if (outcome.kind !== "result") throw new Error(outcome.kind);
    expect(outcome.card.original).toEqual({
      text: "If you shed tears when you miss the sun, you also miss the stars.",
      lang: "en",
    });
    expect(outcome.card.quote).toBe("如果你因失去了太阳而流泪，那么你也将失去群星了。");
  });

  describe("原文选段", () => {
    it("核对过的选段显示，名句高亮", async () => {
      const { search } = fakeSearch([entry()]);
      const outcome = await match(input(HEART), search);
      if (outcome.kind !== "result") throw new Error(outcome.kind);
      expect(outcome.card.context).toEqual({
        before: "料峭春风吹酒醒，微冷，山头斜照却相迎。\n",
        highlight: "回首向来萧瑟处，归去，也无风雨也无晴。",
        after: "",
      });
    });

    it("名句末尾标点和选段不同也能高亮", async () => {
      const { search } = fakeSearch([
        entry({ contextZhHans: "回首向来萧瑟处，归去，也无风雨也无晴！后面还有" }),
      ]);
      const outcome = await match(input(HEART), search);
      if (outcome.kind !== "result") throw new Error(outcome.kind);
      expect(outcome.card.context?.highlight).toBe("回首向来萧瑟处，归去，也无风雨也无晴");
    });

    it("选段未核对（context_reviewed_at 为空）时不显示", async () => {
      const { search } = fakeSearch([entry({ contextReviewedAt: null })]);
      const outcome = await match(input(HEART), search);
      expect(outcome.kind === "result" && outcome.card.context).toBeNull();
    });

    it("没有选段时不显示", async () => {
      const { search } = fakeSearch([entry({ contextZhHans: null })]);
      const outcome = await match(input(HEART), search);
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
      await match(input(HEART), fakeSearch([entry()]).search);
      expect(lines.join("\n")).not.toContain(HEART);
    });

    it("检索出错时返回 error，日志只有错误原因", async () => {
      const lines = captureLogs();
      const failing: QuoteSearch = {
        nearest: async () => {
          throw new Error("向量服务出错（HTTP 500）：overloaded");
        },
      };
      expect(await match(input(HEART), failing)).toEqual({ kind: "error" });
      expect(lines.join("\n")).toContain("HTTP 500");
      expect(lines.join("\n")).not.toContain(HEART);
    });
  });
});
