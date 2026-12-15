import { describe, expect, it } from "vitest";
import { anonymize } from "./anonymize";

describe("anonymize", () => {
  it.each([
    ["手机 13812345678 打不通", "手机 [号码] 打不通"],
    ["电话 010-6512 3456", "电话 [号码]"],
    ["+86 138 1234 5678", "[号码]"],
    ["邮箱 me.name+x@example.com.cn 联系", "邮箱 [邮箱] 联系"],
    ["身份证 11010519491231002X", "身份证 [证件号]"],
    ["加我微信：abc_12345 聊", "加我微信：[账号] 聊"],
    ["我的 QQ 号 1234567", "我的 QQ 号 [账号]"],
    ["去看 https://example.com/a?b=1 吧", "去看 [网址] 吧"],
    ["在小红书 @月亮不睡我不睡 发过", "在小红书 [账号] 发过"],
  ])("%s", (input, expected) => {
    expect(anonymize(input)).toBe(expected);
  });

  it("不动普通的数字和文字", () => {
    const text = "工作了 5 年，2026 年还是原地踏步，三十五岁，房贷还有 20 年";
    expect(anonymize(text)).toBe(text);
  });
});
