import { describe, expect, it } from "vitest";
import { readImportFiles } from "@/lib/transcript-store";
import { PAYPAL_BUSINESS } from "@/lib/payment-config";
import {
  SCRIPT_ANNOUNCEMENT,
  SCRIPT_OFFERS,
  nextStatus,
  parseScriptRequest,
  paymentNote,
  paypalPaymentUrl,
  referenceCode,
  withCurrentPrice,
  type RequestStatus,
} from "@/lib/script-requests";

const LESSON = "3f2b6c1e-8a4d-4e7f-9b1a-2c3d4e5f6a7b";
const valid = { name: "  Ana   Silva ", email: " Ana@Example.COM ", lessonIds: LESSON, offer: "one", paymentMethod: "pix", website: "" };

describe("request creation (parseScriptRequest)", () => {
  it("accepts a complete request and tidies name and email", () => {
    expect(parseScriptRequest(valid)).toEqual({
      ok: true,
      value: { name: "Ana Silva", email: "ana@example.com", lessonIds: [LESSON], offer: "one", paymentMethod: "pix" },
    });
  });

  it("refuses missing or invalid fields with a clear message", () => {
    expect(parseScriptRequest({ ...valid, name: " " })).toMatchObject({ ok: false, error: expect.stringMatching(/name/) });
    expect(parseScriptRequest({ ...valid, name: "x".repeat(81) }).ok).toBe(false);
    expect(parseScriptRequest({ ...valid, email: "ana@" })).toMatchObject({ ok: false, error: expect.stringMatching(/email/) });
    expect(parseScriptRequest({ ...valid, lessonIds: "not-a-lesson" })).toMatchObject({ ok: false, error: expect.stringMatching(/lesson/) });
    expect(parseScriptRequest({ ...valid, paymentMethod: "bitcoin" })).toMatchObject({ ok: false, error: expect.stringMatching(/PayPal or PIX/) });
  });

  it("takes five different lessons for the pack, never fewer, more or the same one twice", () => {
    const ids = [1, 2, 3, 4, 5, 6].map((n) => LESSON.slice(0, -1) + n);
    const five = (list: string[]) => parseScriptRequest({ ...valid, offer: "five", lessonIds: list.join(",") });
    expect(five(ids.slice(0, 5))).toMatchObject({ ok: true, value: { offer: "five", lessonIds: ids.slice(0, 5) } });
    for (const wrong of [ids.slice(0, 4), ids, [...ids.slice(0, 4), ids[0]!]]) expect(five(wrong)).toMatchObject({ ok: false, error: expect.stringMatching(/five different/) });
    expect(parseScriptRequest({ ...valid, lessonIds: ids.slice(0, 5).join(",") }).ok).toBe(false); // five lessons at the price of one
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
    expect(paymentNote(["Beginner-Food-Ordering"], "SR-7KQ2M")).toBe("Script: Beginner-Food-Ordering (SR-7KQ2M)");
    const long = paymentNote(["x".repeat(300)], "SR-7KQ2M");
    expect(long.length).toBeLessThanOrEqual(127);
    expect(long.endsWith("(SR-7KQ2M)")).toBe(true);
    expect(paymentNote(["a", "b", "c", "d", "e"], "SR-7KQ2M")).toBe("5 scripts (SR-7KQ2M)");
  });

  it("builds a PayPal payment link for exactly US$1.99 or US$5 to the existing PayPal account (no new payment details)", () => {
    const url = new URL(paypalPaymentUrl("Script: Lesson (SR-7KQ2M)", "one"));
    expect(url.origin).toBe("https://www.paypal.com");
    expect(url.searchParams.get("cmd")).toBe("_xclick");
    expect(url.searchParams.get("business")).toBe(PAYPAL_BUSINESS);
    expect(url.searchParams.get("amount")).toBe("1.99");
    expect(new URL(paypalPaymentUrl("x", "five")).searchParams.get("amount")).toBe("5.00");
    expect(Object.values(SCRIPT_OFFERS).map((o) => [o.usdLabel, o.brlLabel])).toEqual([["US$1.99", "R$9,90"], ["US$5", "R$24,90"]]);
    expect(url.searchParams.get("currency_code")).toBe("USD");
    expect(url.searchParams.get("item_name")).toBe("Script: Lesson (SR-7KQ2M)");
  });
});

describe("the price announcement in the scrolling text", () => {
  it("shows the new price in every lesson, and changes no time, no speaker and no other line", () => {
    let changed = 0;
    for (const { name, file } of readImportFiles()) for (const l of file.lessons) {
      const lines = l.lines.map((x) => ({ ...x, pt: x.pt ?? null }));
      const shown = withCurrentPrice(lines);
      const different = shown.filter((x, i) => x !== lines[i]);
      expect(different, `${name} ${l.pdfTitle}`).toHaveLength(2); // opening and closing
      for (const x of different) expect(x).toMatchObject(SCRIPT_ANNOUNCEMENT);
      expect(shown.map((x) => ({ ...x, en: "", pt: "" }))).toEqual(lines.map((x) => ({ ...x, en: "", pt: "" })));
      expect(shown.some((x) => /each script is available/i.test(x.en))).toBe(false);
      changed++;
    }
    expect(changed).toBeGreaterThan(2000);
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
