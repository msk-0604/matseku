import { createHmac, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { decrypt, encrypt, sign, verifySigned } from "@/lib/crypto";
import { verifyLineSignature } from "@/lib/line";
import { DEFAULT_REMINDER_TEMPLATE, reminderFlex, renderTemplate } from "@/lib/reminder";
import { formatDate, jstDate, jstTime, mondayOf } from "@/lib/date";
import { lashDesignFromForm, summarizeLash } from "@/lib/lash";

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

describe("トークンの暗号化（AES-256-GCM）", () => {
  it("暗号化して元に戻せる。同じ値でも毎回ちがう暗号文になる", () => {
    const a = encrypt("line-token-123");
    const b = encrypt("line-token-123");
    expect(a).not.toBe(b);
    expect(a).not.toContain("line-token-123");
    expect(decrypt(a)).toBe("line-token-123");
  });
  it("改ざんされた暗号文は読めない", () => {
    const parts = encrypt("secret").split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decrypt(parts.join("."))).toThrow();
    expect(() => decrypt("v0.a.b.c")).toThrow();
  });
  it("鍵が変わると読めない", () => {
    const enc = encrypt("secret");
    const old = process.env.APP_ENCRYPTION_KEY;
    process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    expect(() => decrypt(enc)).toThrow();
    process.env.APP_ENCRYPTION_KEY = old;
  });
  it("鍵の長さがちがうと使えない", () => {
    const old = process.env.APP_ENCRYPTION_KEY;
    process.env.APP_ENCRYPTION_KEY = randomBytes(16).toString("base64");
    expect(() => encrypt("x")).toThrow();
    process.env.APP_ENCRYPTION_KEY = old;
  });
  it("URL の署名", () => {
    const s = sign("booking:abc");
    expect(verifySigned("booking:abc", s)).toBe(true);
    expect(verifySigned("booking:abd", s)).toBe(false);
    expect(verifySigned("booking:abc", s.slice(0, -1))).toBe(false);
  });
});

describe("LINE Webhook の署名検証", () => {
  const secret = "channel-secret";
  const body = JSON.stringify({ events: [{ type: "follow" }] });
  const good = createHmac("sha256", secret).update(body).digest("base64");
  it("正しい署名だけ通す", () => {
    expect(verifyLineSignature(secret, body, good)).toBe(true);
    expect(verifyLineSignature(secret, body + " ", good)).toBe(false);
    expect(verifyLineSignature("other-secret", body, good)).toBe(false);
    expect(verifyLineSignature(secret, body, null)).toBe(false);
    expect(verifyLineSignature(secret, body, "")).toBe(false);
  });
});

describe("リペア案内のメッセージ", () => {
  it("テンプレートの差し込み", () => {
    const t = renderTemplate("{名前}さま {サロン名} {前回来店日} {経過日数}日", {
      name: "山田", salonName: "A店", visitedAt: "2026-11-29", days: 21,
    });
    expect(t).toBe("山田さま A店 2026年11月29日 21日");
  });
  it("空のテンプレートは初期の文面", () => {
    const t = renderTemplate("  ", { name: "山田", salonName: "A店", visitedAt: "2026-11-29", days: 21 });
    expect(t).toBe(DEFAULT_REMINDER_TEMPLATE.replace("{名前}", "山田").replace("{経過日数}", "21"));
  });
  it("長すぎる文面は切り詰める（LINEの上限対策）", () => {
    expect(renderTemplate("あ".repeat(5000), { name: "", salonName: "", visitedAt: "2026-01-01", days: 1 })).toHaveLength(1000);
  });
  it("Flex Message にお客さま専用の予約URLが入る", () => {
    const m = reminderFlex({ salonName: "A店", text: "本文", visitedAt: "2026-11-29", bookUrl: "https://example.com/r/tok" });
    expect(m.type).toBe("flex");
    expect(m.altText).toContain("A店");
    expect(m.contents.footer.contents[0].action).toEqual({ type: "uri", label: "空き枠を見て予約する", uri: "https://example.com/r/tok" });
    expect(JSON.stringify(m)).toContain("2026年11月29日");
  });
});

describe("日付（日本時間）", () => {
  it("UTC の夜は日本時間の翌日", () => {
    expect(jstDate("2026-12-19T15:30:00Z")).toBe("2026-12-20");
    expect(jstTime("2026-12-19T15:30:00Z")).toBe("00:30");
    expect(jstDate("2026-12-19T14:59:59Z")).toBe("2026-12-19");
  });
  it("表示", () => {
    expect(formatDate("2026-12-20", "2026-01-01")).toBe("12/20(日)");
    expect(formatDate("2025-12-20", "2026-01-01")).toBe("2025/12/20(土)");
    expect(formatDate(null)).toBe("");
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
  });
});

describe("マツエク設計", () => {
  it("フォームから読み取り、ありえない値・不正な値は捨てる", () => {
    const fd = new FormData();
    fd.set("ld_technique", "ボリューム");
    fd.append("ld_curl", "C");
    fd.append("ld_curl", "D");
    fd.append("ld_curl", "<script>");
    fd.set("ld_thickness", "0.07");
    fd.set("ld_count", "99999");
    fd.set("ld_len_left_inner", "9");
    fd.set("ld_len_left_outer", "12");
    fd.set("ld_len_right_center", "50");
    const d = lashDesignFromForm(fd);
    expect(d.curl).toEqual(["C", "D"]);
    expect(d.count).toBeNull();
    expect(d.length?.right?.center).toBeNull();
    expect(summarizeLash(d)).toBe("ボリューム / C・D / 0.07mm / 9-12mm");
    expect(summarizeLash(null)).toBe("");
  });
});
