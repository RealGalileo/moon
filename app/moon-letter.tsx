"use client";

import { useState, useTransition } from "react";
import type { FeedbackReason } from "@/lib/feedback/record";
import type { QuoteCard } from "@/lib/match/card";
import { REGIONS, type CrisisResources, type Region } from "@/lib/safety/regions";
import { MAX_LENGTH, type MatchOutcome } from "@/lib/match/match";
import type { Mood } from "@/lib/safety/classifier";
import { findQuote, sendFeedback, skipQuote } from "./actions";
import styles from "./page.module.css";
import { Sky } from "./sky";

const EXAMPLES = [
  "工作五年了还在原地踏步，有点迷茫",
  "终于拿到心仪的 offer 了！熬了大半年",
  "一个人在外地工作，过年回不去家",
  "毕业后和最好的朋友渐渐不联系了",
  "被领导当众批评，很委屈，没人理解我",
];

const MESSAGES: Partial<Record<MatchOutcome["kind"], string>> = {
  too_short: "多说一点吧：发生了什么，你现在是什么感受？这样更容易找到和你相似的人。",
  none: "这一次没有找到很贴切的人。换个说法，或者多写几句试试？",
  error: "月亮被云遮住了一会儿，请稍后再试。",
  rate_limited: "今晚已经找了很多位了，月亮也要歇一会儿。过几分钟再来吧。",
};

const REASONS: Record<FeedbackReason, string> = {
  situation_mismatch: "处境不像我",
  tone_mismatch: "语气不对",
  hard_to_understand: "看不懂",
  source_doubt: "出处好像有误",
};

const EXHAUSTED = "和你处境相近的人，都已经在这里了。换个说法，或者多写几句，再试试看？";

/** 月亮升起的动画至少播这么久，结果太快出来会显得突兀。 */
const MIN_RISE_MS = 1200;

export function MoonLetter() {
  const [text, setText] = useState("");
  const [outcome, setOutcome] = useState<MatchOutcome | null>(null);
  /** 提交时的心事（之后用户改输入框也不影响“再换一位”）。只在这个页面的内存里。 */
  const [asked, setAsked] = useState("");
  /** 这段心事已经看过的条目，“再换一位”时排除。 */
  const [seen, setSeen] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  /** 拿到一批结果：显示第一张，其余排队等“再换一位”，全部记为看过。 */
  function show(result: MatchOutcome) {
    setOutcome(result);
    if (result.kind === "result") {
      setSeen((s) => [...s, result.card.id, ...result.more.map((c) => c.id)]);
    }
  }

  function submit(value: string) {
    setOutcome(null);
    setAsked(value);
    setSeen([]);
    startTransition(async () => {
      const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const [result] = await Promise.all([
        findQuote(value, []),
        new Promise((r) => setTimeout(r, reduced ? 0 : MIN_RISE_MS)),
      ]);
      show(result);
    });
  }

  /**
   * 换下一位。record = false 时不记“再换一位”（用户已经点了“不贴切”，同一张卡片不重复记）。
   */
  function next(record = true) {
    if (outcome?.kind !== "result") return;
    if (record) void skipQuote(outcome.card.id, seen.indexOf(outcome.card.id) + 1);
    // 重排时已经挑好的后几名，直接换上，不再请求。
    const [card, ...more] = outcome.more;
    if (card) {
      setOutcome({ ...outcome, card, more });
      return;
    }
    startTransition(async () => show(await findQuote(asked, seen)));
  }

  return (
    <>
      <section className={styles.hero}>
        <Sky rising={pending || outcome !== null} />
        <div className={styles.heading}>
          <h1>千里共婵娟</h1>
          {/* 两句各自不断行：窄屏上在句号处换行，不会断在“曾 / 和你”中间。 */}
          <p>
            <span>写下此刻的心情和处境。</span>
            <span>总有一个人，曾和你望着同一轮月亮。</span>
          </p>
        </div>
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
            placeholder="比如：工作五年了还在原地踏步，有点迷茫……"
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
          {outcome?.kind === "result" && (
            <>
              <Card card={outcome.card} />
              <Feedback
                key={outcome.card.id}
                card={outcome.card}
                position={seen.indexOf(outcome.card.id) + 1}
                mood={outcome.mood}
                text={asked}
                pending={pending}
                onNext={next}
              />
            </>
          )}
          {outcome?.kind === "crisis" && (
            <CrisisCard defaultRegion={outcome.region} resources={outcome.resources} />
          )}
          {outcome && MESSAGES[outcome.kind] && (
            <p className={styles.empty}>
              {outcome.kind === "none" && seen.length > 0 ? EXHAUSTED : MESSAGES[outcome.kind]}
            </p>
          )}
        </div>
      </div>

      <p className={styles.foot}>本站不能替代专业心理帮助。你写下的内容不会被保存，除非你在反馈时勾选附上。</p>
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

/**
 * 卡片下面的三个按钮：说中了 / 不贴切 / 再换一位（#9）。
 * 点“不贴切”展开原因；选了“出处好像有误”以外的原因，提交后自动换下一位。
 * 心事只在勾选“附上我写的话”时才随反馈发出。
 */
function Feedback({
  card,
  position,
  mood,
  text,
  pending,
  onNext,
}: {
  card: QuoteCard;
  position: number;
  mood: Mood | null;
  text: string;
  pending: boolean;
  onNext: (record?: boolean) => void;
}) {
  const [state, setState] = useState<"idle" | "fit" | "asking" | "source" | "limited">("idle");
  /** “说中了”每张卡片只记一次，展开“不贴切”后也保持按下。 */
  const [fit, setFit] = useState(false);
  const [reason, setReason] = useState<FeedbackReason | null>(null);
  const [consent, setConsent] = useState(false);
  const [sending, setSending] = useState(false);

  function send(kind: "fit" | "not_fit") {
    return sendFeedback({
      quoteId: card.id,
      kind,
      reason: kind === "not_fit" ? reason : undefined,
      position,
      mood,
      consent: kind === "not_fit" && consent,
      text: kind === "not_fit" && consent ? text : undefined,
    }).catch(() => ({ ok: false, reason: "error" }) as const);
  }

  async function submitNotFit() {
    if (!reason) return;
    setSending(true);
    const res = await send("not_fit");
    setSending(false);
    if (!res.ok && res.reason === "rate_limited") return setState("limited");
    if (reason === "source_doubt") return setState("source");
    onNext(false);
  }

  return (
    <div className={styles.feedback}>
      <div className={styles.actions}>
        <button
          type="button"
          aria-pressed={fit}
          disabled={fit}
          onClick={() => {
            setFit(true);
            setState("fit");
            void send("fit");
          }}
        >
          说中了
        </button>
        <button
          type="button"
          aria-expanded={state === "asking"}
          onClick={() => setState(state === "asking" ? "idle" : "asking")}
        >
          不贴切
        </button>
        <button type="button" onClick={() => onNext()} disabled={pending}>
          {pending ? "正在寻找……" : "再换一位"}
        </button>
      </div>

      {state === "fit" && <p className={styles.thanks}>谢谢告诉我们。很高兴，有人懂你此刻的心情。</p>}
      {state === "source" && <p className={styles.thanks}>谢谢，我们会再核对这一条的出处。</p>}
      {state === "limited" && <p className={styles.thanks}>反馈有点频繁了，过几分钟再试吧。</p>}

      {state === "asking" && (
        <div className={styles.panel}>
          <p id="why">哪里不贴切？</p>
          <div className={styles.reasons} role="group" aria-labelledby="why">
            {(Object.keys(REASONS) as FeedbackReason[]).map((r) => (
              <button key={r} type="button" aria-pressed={r === reason} onClick={() => setReason(r)}>
                {REASONS[r]}
              </button>
            ))}
          </div>
          <label className={styles.consent}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              附上我写的话，帮助改进匹配
              <small>会去掉电话、邮箱等信息后匿名保存。请不要写真实姓名。</small>
            </span>
          </label>
          <div className={styles.actions}>
            <button type="button" onClick={() => setState("idle")}>
              取消
            </button>
            <button type="button" className={styles.go} disabled={!reason || sending} onClick={submitNotFit}>
              {sending ? "正在提交……" : reason === "source_doubt" || !reason ? "提交" : "提交，换一位"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const REGION_NAMES: Record<Region, string> = {
  cn: "中国大陆",
  tw: "台湾",
  hk: "香港",
  intl: "海外",
};

/** 危机时显示的卡片：没有名言，只有温和的话和援助热线。地区可以切换。 */
function CrisisCard({ defaultRegion, resources }: { defaultRegion: Region; resources: CrisisResources }) {
  const [region, setRegion] = useState(defaultRegion);
  const list = resources[region];
  return (
    <section className={styles.crisis} role="alert">
      <h2>你愿意说出来，已经很勇敢了</h2>
      <p>此刻比任何名言都重要的，是有人陪着你。请拨打下面的热线，或者告诉一个你信任的人。</p>
      <div className={styles.regions} role="group" aria-label="选择你所在的地区">
        {REGIONS.map((r) => (
          <button key={r} type="button" aria-pressed={r === region} onClick={() => setRegion(r)}>
            {REGION_NAMES[r]}
          </button>
        ))}
      </div>
      {list.length > 0 ? (
        <ul className={styles.hotlines}>
          {list.map((h) => (
            <li key={`${h.name}-${h.phone ?? h.url}`}>
              <span className={styles.hotlineName}>{h.name}</span>
              {h.phone ? (
                <a href={`tel:${h.phone.replace(/[^0-9+]/g, "")}`}>{h.phone}</a>
              ) : (
                h.url && (
                  <a href={h.url} target="_blank" rel="noreferrer">
                    查找热线
                  </a>
                )
              )}
              {h.hours && <span className={styles.note}>{h.hours}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.note}>如果你正处在危险中，请立刻拨打当地的急救电话，或者去最近的医院急诊。</p>
      )}
    </section>
  );
}
