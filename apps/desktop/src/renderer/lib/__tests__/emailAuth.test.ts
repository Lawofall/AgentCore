import { describe, expect, it } from "vitest";
import {
  emailFieldError,
  formatEmailCodeSentNotice,
  isLikelyEmail,
  normalizeEmailCode,
  normalizeEmailCodeExpiresIn,
  passwordFieldError,
} from "../emailAuth";

describe("emailAuth helpers", () => {
  it("accepts a typical email and rejects junk", () => {
    expect(isLikelyEmail("alice@example.com")).toBe(true);
    expect(isLikelyEmail("  alice@example.com  ")).toBe(true);
    expect(isLikelyEmail("alice")).toBe(false);
    expect(isLikelyEmail("alice@")).toBe(false);
  });

  it("keeps only 6 digits for the code", () => {
    expect(normalizeEmailCode("12a34-56789")).toBe("123456");
  });

  it("explains an empty or malformed login email", () => {
    expect(emailFieldError("")).toBe("请输入邮箱");
    expect(emailFieldError("alice")).toBe("请输入有效邮箱");
    expect(emailFieldError("alice@example.com")).toBeNull();
  });

  it("reports an empty password and the caller's minimum length", () => {
    expect(passwordFieldError("", 8)).toBe("请输入密码");
    expect(passwordFieldError("short", 8)).toBe("密码至少 8 位");
    expect(passwordFieldError("longenough", 8)).toBeNull();
  });

  it("normalizes register code TTL and formats the sent notice", () => {
    expect(normalizeEmailCodeExpiresIn(600)).toBe(600);
    expect(normalizeEmailCodeExpiresIn(undefined)).toBe(600);
    expect(normalizeEmailCodeExpiresIn(-1)).toBe(600);
    expect(formatEmailCodeSentNotice(600)).toBe("已发送验证码，10 分钟内有效");
    expect(formatEmailCodeSentNotice(45)).toBe("已发送验证码，45 秒内有效");
    expect(formatEmailCodeSentNotice(3600)).toBe("已发送验证码，1 小时内有效");
    expect(formatEmailCodeSentNotice(600, true)).toBe(
      "已重新发送验证码，10 分钟内有效",
    );
  });
});