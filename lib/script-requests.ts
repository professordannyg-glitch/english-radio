// Pure helpers for "Request a Script" (CLAUDE.md §15): validation, payment notes and links, status changes. No I/O.
import { PAYPAL_BUSINESS } from "./payment-config";

/** The only place with the prices (owner, 27 Dec 2026): PayPal charges dollars, PIX is paid in reais. */
export const SCRIPT_OFFERS = {
  one: { scripts: 1, usd: 1.99, usdLabel: "US$1.99", brlLabel: "R$9,90", name: "1 script" },
  five: { scripts: 5, usd: 5, usdLabel: "US$5", brlLabel: "R$24,90", name: "5 scripts" },
} as const;
export type ScriptOffer = keyof typeof SCRIPT_OFFERS;
export const SCRIPT_PRICE_LABEL = SCRIPT_OFFERS.one.usdLabel;

/** The announcement the lessons open and close with, as recorded, and as listeners read it since the price changed. The stored
 * transcripts keep the recorded words: their times were measured on that voice. */
const RECORDED_ANNOUNCEMENT = "You may request the complete audio script for this lesson. Each script is available for five dollars.";
export const SCRIPT_ANNOUNCEMENT = {
  en: "You may request the complete audio script for this lesson for only one dollar ninety-nine, or five scripts for five dollars.",
  pt: "Você pode pedir o roteiro completo do áudio desta aula por apenas um dólar e noventa e nove, ou cinco roteiros por cinco dólares.",
};
/** Transcript lines as listeners read them: the old price announcement in its new words, everything else and every time unchanged. */
export function withCurrentPrice<T extends { en: string; pt: string | null }>(lines: readonly T[]): T[] {
  return lines.map((l) => (l.en.trim() === RECORDED_ANNOUNCEMENT ? { ...l, en: SCRIPT_ANNOUNCEMENT.en, pt: l.pt === null ? null : SCRIPT_ANNOUNCEMENT.pt } : l));
}

export const PAYMENT_METHODS = ["paypal", "pix"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = { paypal: "PayPal", pix: "PIX" };

export const REQUEST_STATUSES = ["pending_payment", "paid", "sent"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  pending_payment: "Pending payment",
  paid: "Paid",
  sent: "Sent",
};

/** A listener can have at most this many unpaid requests open (keeps spam out of the Studio). */
export const MAX_PENDING_PER_EMAIL = 5;
export const MAX_NAME = 80;
export const MAX_EMAIL = 254;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ScriptRequestInput {
  name: string;
  email: string;
  /** One lesson, or five different ones. */
  lessonIds: string[];
  offer: ScriptOffer;
  paymentMethod: PaymentMethod;
}

/** Validates the public form. `website` is a hidden honeypot field: bots fill it, people don't. */
export function parseScriptRequest(raw: Record<string, unknown>): { ok: true; value: ScriptRequestInput } | { ok: false; error: string } {
  if (typeof raw.website === "string" && raw.website.trim() !== "") return { ok: false, error: "Something went wrong. Please try again." };
  const name = String(raw.name ?? "").trim().replace(/\s+/g, " ");
  const email = String(raw.email ?? "").trim().toLowerCase();
  const offer: ScriptOffer = raw.offer === "five" ? "five" : "one";
  const lessonIds = String(raw.lessonIds ?? "").split(",").filter(Boolean);
  const paymentMethod = raw.paymentMethod;
  if (!name) return { ok: false, error: "Please write your name." };
  if (name.length > MAX_NAME) return { ok: false, error: `Please keep your name under ${MAX_NAME} characters.` };
  if (!email || email.length > MAX_EMAIL || !EMAIL.test(email)) return { ok: false, error: "Please write a valid email: the script is sent there." };
  if (lessonIds.length !== SCRIPT_OFFERS[offer].scripts || new Set(lessonIds).size !== lessonIds.length || !lessonIds.every((id) => UUID.test(id))) {
    return { ok: false, error: offer === "five" ? "Please choose five different lessons." : "Please choose a lesson." };
  }
  if (!PAYMENT_METHODS.includes(paymentMethod as PaymentMethod)) return { ok: false, error: "Please choose PayPal or PIX." };
  return { ok: true, value: { name, email, lessonIds, offer, paymentMethod: paymentMethod as PaymentMethod } };
}

/** Short code that ties a payment to its request, e.g. "SR-7KQ2M". No look-alike characters (0/O, 1/I/L). */
export function referenceCode(randomBytes: Uint8Array): string {
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  let code = "";
  for (let i = 0; i < 5; i++) code += alphabet[(randomBytes[i] ?? 0) % alphabet.length];
  return `SR-${code}`;
}

/** A request for five scripts keeps its titles in one text, one per line (titles are file names: never a line break inside). */
export const joinTitles = (titles: readonly string[]) => titles.join("\n");
export const splitTitles = (stored: string) => stored.split("\n");

/** The note the listener writes on the payment: the lesson name (or "5 scripts") and the reference (PayPal allows 127 characters). */
export function paymentNote(lessonTitles: readonly string[], reference: string): string {
  if (lessonTitles.length > 1) return `${lessonTitles.length} scripts (${reference})`;
  const lessonTitle = lessonTitles[0] ?? "";
  const suffix = ` (${reference})`;
  const prefix = "Script: ";
  const room = 127 - prefix.length - suffix.length;
  const title = lessonTitle.length > room ? `${lessonTitle.slice(0, room - 1)}…` : lessonTitle;
  return `${prefix}${title}${suffix}`;
}

/** PayPal "Buy Now" link for exactly the offer's price to the station's PayPal account (Donate links are for donations only). */
export function paypalPaymentUrl(note: string, offer: ScriptOffer): string {
  const params = new URLSearchParams({
    cmd: "_xclick",
    business: PAYPAL_BUSINESS,
    item_name: note,
    amount: SCRIPT_OFFERS[offer].usd.toFixed(2),
    currency_code: "USD",
    no_shipping: "1",
  });
  return `https://www.paypal.com/cgi-bin/webscr?${params.toString()}`;
}

export type StatusAction = "mark_paid" | "mark_sent" | "undo";

/** Allowed status changes: pending → paid → sent, and one step back with "undo". A script is never "sent" unpaid. */
export function nextStatus(current: RequestStatus, action: StatusAction): { ok: true; status: RequestStatus } | { ok: false; error: string } {
  if (action === "mark_paid" && current === "pending_payment") return { ok: true, status: "paid" };
  if (action === "mark_sent" && current === "paid") return { ok: true, status: "sent" };
  if (action === "undo" && current === "paid") return { ok: true, status: "pending_payment" };
  if (action === "undo" && current === "sent") return { ok: true, status: "paid" };
  if (action === "mark_sent" && current === "pending_payment") return { ok: false, error: "Mark it as paid first. Scripts are sent only after payment." };
  return { ok: false, error: "That change isn't possible for this request." };
}
