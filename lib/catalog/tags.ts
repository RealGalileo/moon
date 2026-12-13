export interface TagVocabulary {
  situation: Set<string>;
  emotion: Set<string>;
}

/**
 * 从 content/tags.md 读出合法标签。
 *
 * 约定：“## 处境标签…”和“## 中性”下面的列表项是处境标签，“## 情绪标签”下面的是情绪标签。
 * 列表项写成“分组名：标签、标签”时，只取冒号后面的部分；括号里的是说明，不是标签。
 */
export function parseTagVocabulary(markdown: string): TagVocabulary {
  const vocab: TagVocabulary = { situation: new Set(), emotion: new Set() };
  let target: Set<string> | null = null;

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("## ")) {
      const heading = line.slice(3);
      if (heading.startsWith("处境标签") || heading.startsWith("中性")) target = vocab.situation;
      else if (heading.startsWith("情绪标签")) target = vocab.emotion;
      else target = null;
      continue;
    }
    if (!target || !line.startsWith("- ")) continue;

    let items = line.slice(2).replace(/（[^）]*）|\([^)]*\)/g, "");
    const colon = items.indexOf("：");
    if (colon !== -1) items = items.slice(colon + 1);
    for (const tag of items.split("、")) {
      const t = tag.trim();
      if (t) target.add(t);
    }
  }
  return vocab;
}
