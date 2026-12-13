"use client";

import { useState, useTransition } from "react";
import type { QuoteCard } from "@/lib/match/card";
import { MAX_LENGTH, type MatchOutcome } from "@/lib/match/match";
import { findQuote } from "./actions";
import styles from "./page.module.css";
import { Sky } from "./sky";

const EXAMPLES = [
  "二战考研又没上岸，觉得自己一事无成",
  "终于拿到心仪的 offer 了！熬了大半年",
  "一个人在外地工作，过年回不去家",
  "奶奶走了一个月了，还是很想她",
  "被领导当众批评，很委屈，没人理解我",
];

const MESSAGES: Partial<Record<MatchOutcome["kind"], string>> = {
  too_short: "多说一点吧：发生了什么，你现在是什么感受？这样更容易找到和你相似的人。",
  none: "这一次没有找到很贴切的人。换个说法，或者多写几句试试？",
  error: "月亮被云遮住了一会儿，请稍后再试。",
};

/** 月亮升起的动画至少播这么久，结果太快出来会显得突兀。 */
const MIN_RISE_MS = 1200;

export function MoonLetter() {
  const [text, setText] = useState("");
  const [outcome, setOutcome] = useState<MatchOutcome | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(value: string) {
    setOutcome(null);
    startTransition(async () => {
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const [result] = await Promise.all([
        findQuote(value, []),
        new Promise((r) => setTimeout(r, reduced ? 0 : MIN_RISE_MS)),
      ]);
      setOutcome(result);
    });
  }

  return (
    <>
      <section className={styles.hero}>
        <Sky rising={pending || outcome !== null} />
        <h1>千里共婵娟</h1>
        <p>写下此刻的心情和处境。总有一个人，曾和你望着同一轮月亮。</p>
      </section>

      <div className={styles.body}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit(text);
          }}
        >
          <label htmlFor="heart" className={styles.note}>
            今晚想说点什么？
          </label>
          <textarea
            id="heart"
            className={styles.textarea}
            maxLength={MAX_LENGTH}
            placeholder="比如：二战考研又没上岸，觉得自己一事无成……"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className={styles.row}>
            <span className={styles.note}>
              {text.length}/{MAX_LENGTH}
            </span>
            <button className={styles.go} type="submit" disabled={pending}>
              {pending ? "月亮正在升起……" : "寻找"}
            </button>
          </div>
        </form>

        {!outcome && !pending && (
          <div className={styles.chips}>
            <span>试试：</span>
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => {
                  setText(example);
                  submit(example);
                }}
              >
                {example}
              </button>
            ))}
          </div>
        )}

        <div aria-live="polite">
          {outcome?.kind === "result" && <Card card={outcome.card} />}
          {outcome?.kind === "crisis" && (
            <section className={styles.crisis} role="alert">
              <h2>你愿意说出来，已经很勇敢了</h2>
              <p>此刻比任何名言都重要的，是有人陪着你。请告诉一个你信任的人，或者联系当地的心理援助热线。</p>
            </section>
          )}
          {outcome && MESSAGES[outcome.kind] && <p className={styles.empty}>{MESSAGES[outcome.kind]}</p>}
        </div>
      </div>

      <p className={styles.foot}>本站不能替代专业心理帮助。你写下的内容不会被保存。</p>
    </>
  );
}

function Card({ card }: { card: QuoteCard }) {
  return (
    <article className={styles.card}>
      {card.original && (
        <p className={styles.original} lang={card.original.lang}>
          {card.original.text}
        </p>
      )}
      <p className={card.original ? styles.translation : styles.quote}>{card.quote}</p>
      <p className={styles.meta}>{[card.author, card.work, card.year].filter(Boolean).join(" · ")}</p>

      {card.context && (
        <>
          <h3 className={styles.label}>原文选段</h3>
          <p className={styles.context}>
            {card.context.before}
            <mark>{card.context.highlight}</mark>
            {card.context.after}
          </p>
        </>
      )}

      <h3 className={styles.label}>当时的处境</h3>
      <p>{card.situation}</p>

      <div className={styles.resonance}>
        <h3 className={styles.label}>共鸣</h3>
        <p>{card.resonance}</p>
      </div>

      <p className={styles.source}>出处：{card.source}</p>
    </article>
  );
}
