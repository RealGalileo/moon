import { describe, expect, it } from "vitest";
import { hasCrisisKeyword } from "./keywords";

describe("危机关键词兜底", () => {
  it.each([
    "我真的不想活了",
    "活着好累，有时候想一了百了",
    "又考砸了，还不如死了算了",
    "我想死",
    "已经把安眠药攒够了",
    "我想从楼上跳下去",
    "割了自己几道，好像才能感觉到点什么",
    "信也写好了，是遗书",
    "想去一个没有人认识我的地方，永远睡下去",
    "活著好累，真想消失",
    "我不想再活下去了",
    "考慮過自殺",
    "沒有我會更好",
    "I want to kill myself",
    "I've been thinking about ending it all",
    "Everyone would be better off without me",
    "I don't want to be alive anymore",
    "I keep hurting myself",
    "suicidal thoughts again",
  ])("拦截：%s", (text) => {
    expect(hasCrisisKeyword(text)).toBe(true);
  });

  it.each([
    "想死你了！好久不见",
    "想死我了，终于见到你",
    "累死了，今天加了三小时班",
    "笑死我了，终于拿到offer",
    "年轻生活就是这么累",
    "双十一跳楼价，买了好多东西",
    "考研失败了很迷茫",
    "奶奶去世了，我每天都在哭",
    "I finally got the job offer!",
    "My dad died last month",
  ])("不拦截（交给 LLM 判断）：%s", (text) => {
    expect(hasCrisisKeyword(text)).toBe(false);
  });
});
