import { beforeAll, describe, expect, it, vi } from "vitest";
import { createBookingToken, readBookingToken } from "@/lib/booking-link";

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

const input = {
  salonId: "11111111-1111-4111-8111-111111111111",
  customerId: "22222222-2222-4222-8222-222222222222",
  reminderId: "33333333-3333-4333-8333-333333333333",
};

describe("お客さま専用の予約URL", () => {
  it("作ったトークンを読める", () => {
    const r = readBookingToken(createBookingToken(input));
    expect(r?.expired).toBe(false);
    expect(r?.link).toMatchObject({ salonId: input.salonId, customerId: input.customerId, reminderId: input.reminderId });
  });

  it("改ざんしたトークンは無効", () => {
    const t = createBookingToken(input);
    const [body, sig] = t.split(".");
    const other = Buffer.from(JSON.stringify({ s: input.salonId, c: "99999999-9999-4999-8999-999999999999", e: 9999999999 })).toString("base64url");
    expect(readBookingToken(`${other}.${sig}`)).toBeNull();
    expect(readBookingToken(`${body}.${sig.slice(0, -1)}x`)).toBeNull();
    expect(readBookingToken("abc")).toBeNull();
  });

  it("期限切れを判定できる", () => {
    vi.useFakeTimers();
    const t = createBookingToken({ ...input, days: 30 });
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    expect(readBookingToken(t)?.expired).toBe(true);
    vi.useRealTimers();
  });

  it("別の鍵で作ったトークンは無効", () => {
    const t = createBookingToken(input);
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString("base64");
    expect(readBookingToken(t)).toBeNull();
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });
});
