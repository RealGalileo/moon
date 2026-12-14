import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTagVocabulary, type TagVocabulary } from "./tags";

/** 线上读取 content/tags.md（next.config.ts 里把它打进了函数包）。 */
let vocab: TagVocabulary | undefined;
export function loadTagVocabulary() {
  return (vocab ??= parseTagVocabulary(readFileSync(join(process.cwd(), "content/tags.md"), "utf8")));
}
