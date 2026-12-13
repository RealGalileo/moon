import styles from "./page.module.css";

/** 固定种子的星星，服务端和浏览器画出来一样。 */
function stars(count: number, width: number, height: number) {
  let seed = 7;
  const next = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  return Array.from({ length: count }, (_, i) => {
    const a = next();
    const b = next();
    return (
      <circle
        key={i}
        cx={Math.round(a * width)}
        cy={Math.round(b * height * 0.7)}
        r={b < 0.15 ? 1.6 : 0.9}
        fill="#fff"
        opacity={(0.35 + a * 0.5).toFixed(2)}
      />
    );
  });
}

/** 夜空、月亮和远山。月亮在 `rising` 时缓缓升起。 */
export function Sky({ rising }: { rising: boolean }) {
  const [mx, my, r] = [600, 330, 70];
  return (
    <svg
      className={`${styles.sky} ${rising ? styles.rise : ""}`}
      viewBox="0 0 1200 500"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="sky-gradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#070b1d" />
          <stop offset="1" stopColor="#25315c" />
        </linearGradient>
        <radialGradient id="moon-gradient" cx=".42" cy=".4" r=".7">
          <stop offset="0" stopColor="#fffaf0" />
          <stop offset=".65" stopColor="#efe6c8" />
          <stop offset="1" stopColor="#d6caa4" />
        </radialGradient>
      </defs>
      <rect width="1200" height="500" fill="url(#sky-gradient)" />
      {stars(70, 1200, 500)}
      <g className={styles.moon}>
        <circle cx={mx} cy={my} r={r * 2.2} fill="#f4efdc" opacity=".06" />
        <circle cx={mx} cy={my} r={r * 1.45} fill="#f4efdc" opacity=".08" />
        <circle cx={mx} cy={my} r={r} fill="url(#moon-gradient)" />
        <circle cx={mx - r * 0.3} cy={my - r * 0.15} r={r * 0.16} fill="#d9ceaa" opacity=".55" />
        <circle cx={mx + r * 0.25} cy={my + r * 0.3} r={r * 0.11} fill="#d9ceaa" opacity=".5" />
        <circle cx={mx + r * 0.35} cy={my - r * 0.35} r={r * 0.07} fill="#d9ceaa" opacity=".45" />
      </g>
      <path
        d="M0 360 C150 300 260 330 380 290 C500 250 600 320 720 300 C860 275 980 230 1200 300 V500 H0Z"
        fill="#2b3762"
        opacity=".9"
      />
      <path
        d="M0 410 C120 370 240 390 360 360 C480 330 560 380 700 370 C820 360 900 330 1040 350 C1110 360 1160 350 1200 345 V500 H0Z"
        fill="#18214a"
      />
      <path
        d="M0 450 C200 420 330 445 520 430 C700 415 840 450 1000 435 C1100 428 1160 440 1200 436 V500 H0Z"
        fill="#0b1026"
      />
    </svg>
  );
}
