import { beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

// Supabase（service role）の代わり：処理済みイベントの記録だけを再現する
const processed = new Set<string>();
const inserts: { table: string; row: unknown }[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: async (row: { id?: string }) => {
        inserts.push({ table, row });
        if (table === "stripe_events") {
          if (processed.has(row.id!)) return { error: { code: "23505", message: "duplicate" } };
          processed.add(row.id!);
        }
        return { error: null };
      },
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  }),
}));

const SECRET = "whsec_test_secret";
const stripe = new Stripe("sk_test_dummy");

async function post(payload: object, signature?: string) {
  const { POST } = await import("@/app/api/stripe/webhook/route");
  const body = JSON.stringify(payload);
  const header = signature ?? stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET });
  const req = new Request("http://localhost/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": header } });
  return POST(req as never);
}

describe("Stripe Webhook", () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    processed.clear();
    inserts.length = 0;
  });

  // 処理対象外の種類のイベント（外部APIを呼ばない）で、署名と重複処理だけを確かめる
  const event = { id: "evt_1", object: "event", type: "customer.created", data: { object: {} } };

  it("署名が正しくなければ400", async () => {
    const res = await post(event, "t=1,v1=bad");
    expect(res.status).toBe(400);
    expect(inserts).toHaveLength(0);
  });

  it("正しい署名なら受け付ける", async () => {
    const res = await post(event);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });
  });

  it("同じイベントは2回処理しない", async () => {
    await post(event);
    const res = await post(event);
    expect(await res.json()).toEqual({ duplicate: true });
  });
});
