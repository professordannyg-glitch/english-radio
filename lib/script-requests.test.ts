import { describe, expect, it } from "vitest";
import { PAYPAL_BUSINESS } from "@/lib/payment-config";
import {
  SCRIPT_PRICE_USD,
  nextStatus,
  parseScriptRequest,
  paymentNote,
  paypalPaymentUrl,
  referenceCode,
  type RequestStatus,
} from "@/lib/script-requests";

const LESSON = "3f2b6c1e-8a4d-4e7f-9b1a-2c3d4e5f6a7b";
const valid = { name: "  Ana   Silva ", email: " Ana@Example.COM ", lessonId: LESSON, paymentMethod: "pix", website: "" };

describe("request creation (parseScriptRequest)", () => {
  it("accepts a complete request and tidies name and email", () => {
    expect(parseScriptRequest(valid)).toEqual({
      ok: true,
      value: { name: "Ana Silva", email: "ana@example.com", lessonId: LESSON, paymentMethod: "pix" },
    });
  });

  it("refuses missing or invalid fields with a clear message", () => {
    expect(parseScriptRequest({ ...valid, name: " " })).toMatchObject({ ok: false, error: expect.stringMatching(/name/) });
    expect(parseScriptRequest({ ...valid, name: "x".repeat(81) }).ok).toBe(false);
    expect(parseScriptRequest({ ...valid, email: "ana@" })).toMatchObject({ ok: false, error: expect.stringMatching(/email/) });
    expect(parseScriptRequest({ ...valid, lessonId: "not-a-lesson" })).toMatchObject({ ok: false, error: expect.stringMatching(/lesson/) });
    expect(parseScriptRequest({ ...valid, paymentMethod: "bitcoin" })).toMatchObject({ ok: false, error: expect.stringMatching(/PayPal or PIX/) });
  });

  it("rejects bots that fill the hidden honeypot field", () => {
    expect(parseScriptRequest({ ...valid, website: "http://spam.example" }).ok).toBe(false);
  });
});

describe("payment details", () => {
  it("makes short, unambiguous reference codes", () => {
    const code = referenceCode(new Uint8Array([0, 1, 2, 3, 30]));
    expect(code).toMatch(/^SR-[2-9A-HJKMNP-Z]{5}$/);
    expect(referenceCode(new Uint8Array([9, 9, 9, 9, 9]))).toBe(referenceCode(new Uint8Array([9, 9, 9, 9, 9])));
  });

  it("puts the lesson name and reference in the payment note, within PayPal's 127 characters", () => {
    expect(paymentNote("Beginner-Food-Ordering", "SR-7KQ2M")).toBe("Script: Beginner-Food-Ordering (SR-7KQ2M)");
    const long = paymentNote("x".repeat(300), "SR-7KQ2M");
    expect(long.length).toBeLessThanOrEqual(127);
    expect(long.endsWith("(SR-7KQ2M)")).toBe(true);
  });

  it("builds a PayPal payment link for exactly US$5 to the existing PayPal account (no new payment details)", () => {
    const url = new URL(paypalPaymentUrl("Script: Lesson (SR-7KQ2M)"));
    expect(url.origin).toBe("https://www.paypal.com");
    expect(url.searchParams.get("cmd")).toBe("_xclick");
    expect(url.searchParams.get("business")).toBe(PAYPAL_BUSINESS);
    expect(url.searchParams.get("amount")).toBe("5.00");
    expect(SCRIPT_PRICE_USD).toBe(5);
    expect(url.searchParams.get("currency_code")).toBe("USD");
    expect(url.searchParams.get("item_name")).toBe("Script: Lesson (SR-7KQ2M)");
  });
});

describe("status changes (nextStatus)", () => {
  it("goes pending payment → paid → sent", () => {
    expect(nextStatus("pending_payment", "mark_paid")).toEqual({ ok: true, status: "paid" });
    expect(nextStatus("paid", "mark_sent")).toEqual({ ok: true, status: "sent" });
  });

  it("never marks a script sent before payment", () => {
    expect(nextStatus("pending_payment", "mark_sent")).toMatchObject({ ok: false, error: expect.stringMatching(/paid first/) });
  });

  it("undo steps back one status; impossible changes are refused", () => {
    expect(nextStatus("sent", "undo")).toEqual({ ok: true, status: "paid" });
    expect(nextStatus("paid", "undo")).toEqual({ ok: true, status: "pending_payment" });
    const refused: [RequestStatus, Parameters<typeof nextStatus>[1]][] = [
      ["pending_payment", "undo"],
      ["paid", "mark_paid"],
      ["sent", "mark_paid"],
      ["sent", "mark_sent"],
    ];
    for (const [from, action] of refused) expect(nextStatus(from, action).ok).toBe(false);
  });
});
