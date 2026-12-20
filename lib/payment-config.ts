// The station's public payment details: the ONLY place they live. The donation card and script requests both
// read them from here; never hardcode payment details anywhere else (CLAUDE.md §15). Client-safe: all of this is
// already public on the donation card.

/** PayPal account that receives donations and script payments (already visible in the public Donate link). */
export const PAYPAL_BUSINESS = "danielyourenglishteacher@gmail.com";
export const PAYPAL_DONATE_URL = `https://www.paypal.com/donate/?business=${PAYPAL_BUSINESS}`;
export const PIX_KEY = "62994444099"; // phone key, copied exactly as the owner gave it
export const PIX_KEY_LABEL = "(62) 99444-4099";
export const PIX_NAME = "Daniel Gouvea Garcia";

/** Copies text, with a fallback for browsers or embedded views without the Clipboard API. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}
