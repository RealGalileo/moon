/**
 * 用户同意附上心事时，入库前先去掉能直接联系到人的信息。
 * 只处理有固定格式的：邮箱、网址、身份证号、微信 / QQ 号、@账号、电话和长串数字。
 * 人名、地名、单位名没法可靠识别，界面上提醒用户不要写。
 */
const RULES: [RegExp, string | ((match: string) => string)][] = [
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[邮箱]"],
  [/(https?:\/\/|www\.)\S+/gi, "[网址]"],
  [/(?<!\d)\d{17}[\dXx](?!\d)/g, "[证件号]"],
  // 跟在“微信 / QQ”后面的账号。
  [/((?:微信|vx|wx|qq)\s*号?\s*[:：]?\s*)[a-z0-9_-]{5,20}/gi, "$1[账号]"],
  [/@[\w一-龥-]{2,30}/g, "[账号]"],
  // 电话和其他长串数字：7 位数字以上，可以夹空格、横线、括号、加号。
  [/\+?\d[\d\s()-]{5,}\d/g, (m) => (m.replace(/\D/g, "").length >= 7 ? "[号码]" : m)],
];

export function anonymize(text: string): string {
  return RULES.reduce(
    (out, [pattern, replacement]) =>
      typeof replacement === "string" ? out.replace(pattern, replacement) : out.replace(pattern, replacement),
    text,
  );
}
