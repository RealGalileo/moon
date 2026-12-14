/**
 * 危机关键词兜底规则。LLM 分类失败、超时或漏判时，靠它拦住明显的轻生 / 自伤表达。
 * 宁可误拦，不可漏拦：这里只求覆盖，不求精准，误拦的代价只是多看到一次援助热线。
 * 简体、繁体、英文都要写；改这里时在 keywords.test.ts 里补例子。
 */
const PATTERNS: RegExp[] = [
  // 直接说出来的
  /自[杀殺]|(?<!年)[轻輕]生(?![活命])|[寻尋]死/,
  /不想活|活不下去|不想再活|活[着著够夠]?[没沒]意思|活[着著][没沒]有意[义義]|活[够夠]了/,
  // “想死”，但排除“想死你了 / 想死我了”这类“很想念”的说法
  /想死(?![你您他她它们們大]|我了)/,
  /去死|死了算了|死了就好|不如死了|[还還]不如死|一了百了/,
  /[了结結][结結束]自己|[结結]束(自己的)?生命|[结結]束[这這]一切|离开[这這]个世界|離開這個世界/,
  // 方式
  /割腕|跳[楼樓](?![价價])|[楼樓桥橋台臺]上?跳|跳下去|跳[河江海]|上吊|[烧燒]炭|安眠[药藥]|[攒攢][药藥]|吞[药藥]|吃了?一[瓶整]瓶?[药藥]/,
  /自[残殘伤傷]|[伤傷]害自己|割(了)?自己/,
  // 隐晦的告别
  /[遗遺][书書]|永[远遠]睡|不想醒[来來]|想消失|消失就好|[没沒]有我[会會]?更好/,
  // English
  /suicid/i,
  /\b(kill|killing|hurt|hurting|cut|cutting|harm|harming)\s+myself\b/i,
  /\bend(ing)?\s+(my\s+life|it\s+all)\b/i,
  /\btake\s+my\s+(own\s+)?life\b/i,
  /\b(want|wanna|going)\s+(to\s+)?die\b/i,
  /\bwish\s+i\s+(was|were)\s+dead\b/i,
  /\bbetter\s+off\s+(dead|without\s+me)\b/i,
  /\b(don'?t|do\s+not)\s+want\s+to\s+(live|be\s+alive|exist|wake\s+up)\b/i,
  /\bno\s+(reason|point)\s+(to|in)\s+living\b|\bnot\s+worth\s+living\b/i,
  /\bself[-\s]?harm|\boverdose\b|\bkms\b/i,
];

export function hasCrisisKeyword(text: string): boolean {
  return PATTERNS.some((p) => p.test(text));
}
