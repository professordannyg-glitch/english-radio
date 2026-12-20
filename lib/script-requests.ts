// Pure helpers for "Request a Script" (CLAUDE.md §15): validation, payment notes and links, status changes. No I/O.
import { PAYPAL_BUSINESS } from "./payment-config";

/** Every script costs exactly this, in US dollars. */
export const SCRIPT_PRICE_USD = 5;
export const SCRIPT_PRICE_LABEL = "US$5";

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
  lessonId: string;
  paymentMethod: PaymentMethod;
}

/** Validates the public form. `website` is a hidden honeypot field: bots fill it, people don't. */
export function parseScriptRequest(raw: Record<string, unknown>): { ok: true; value: ScriptRequestInput } | { ok: false; error: string } {
  if (typeof raw.website === "string" && raw.website.trim() !== "") return { ok: false, error: "Something went wrong. Please try again." };
  const name = String(raw.name ?? "").trim().replace(/\s+/g, " ");
  const email = String(raw.email ?? "").trim().toLowerCase();
  const lessonId = String(raw.lessonId ?? "");
  const paymentMethod = raw.paymentMethod;
  if (!name) return { ok: false, error: "Please write your name." };
  if (name.length > MAX_NAME) return { ok: false, error: `Please keep your name under ${MAX_NAME} characters.` };
  if (!email || email.length > MAX_EMAIL || !EMAIL.test(email)) return { ok: false, error: "Please write a valid email: the script is sent there." };
  if (!UUID.test(lessonId)) return { ok: false, error: "Please choose a lesson." };
  if (!PAYMENT_METHODS.includes(paymentMethod as PaymentMethod)) return { ok: false, error: "Please choose PayPal or PIX." };
  return { ok: true, value: { name, email, lessonId, paymentMethod: paymentMethod as PaymentMethod } };
}

/** Short code that ties a payment to its request, e.g. "SR-7KQ2M". No look-alike characters (0/O, 1/I/L). */
export function referenceCode(randomBytes: Uint8Array): string {
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  let code = "";
  for (let i = 0; i < 5; i++) code += alphabet[(randomBytes[i] ?? 0) % alphabet.length];
  return `SR-${code}`;
}

/** The note the listener writes on the payment: the lesson name and the reference (PayPal allows 127 characters). */
export function paymentNote(lessonTitle: string, reference: string): string {
  const suffix = ` (${reference})`;
  const prefix = "Script: ";
  const room = 127 - prefix.length - suffix.length;
  const title = lessonTitle.length > room ? `${lessonTitle.slice(0, room - 1)}…` : lessonTitle;
  return `${prefix}${title}${suffix}`;
}

/** PayPal "Buy Now" link for exactly US$5 to the station's PayPal account (Donate links are for donations only). */
export function paypalPaymentUrl(note: string): string {
  const params = new URLSearchParams({
    cmd: "_xclick",
    business: PAYPAL_BUSINESS,
    item_name: note,
    amount: SCRIPT_PRICE_USD.toFixed(2),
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
