import { describe, expect, it } from "vitest";
import { levelLabel, shareLinks, shareText } from "@/lib/share";

const URL_ = "https://english-radio.vercel.app/";

describe("sharing links", () => {
  it("share the station URL with the lesson title and level", () => {
    const links = shareLinks({ url: URL_, lessonTitle: "Greetings & Small Talk", level: "beginner" });
    const text = 'I\'m listening to "Greetings & Small Talk" · Beginner (A1) on Professor Denny English Radio, free English radio 24/7 for learners.';
    expect(shareText({ lessonTitle: "Greetings & Small Talk", level: "beginner" })).toBe(text);

    const wa = new URL(links.whatsapp);
    expect(wa.origin).toBe("https://wa.me");
    expect(wa.searchParams.get("text")).toBe(`${text} ${URL_}`);

    const fb = new URL(links.facebook);
    expect(fb.origin + fb.pathname).toBe("https://www.facebook.com/sharer/sharer.php");
    expect(fb.searchParams.get("u")).toBe(URL_);

    const x = new URL(links.x);
    expect(x.origin + x.pathname).toBe("https://x.com/intent/tweet");
    expect(x.searchParams.get("text")).toBe(text);
    expect(x.searchParams.get("url")).toBe(URL_);

    expect(links.copy).toBe(`${text} ${URL_}`);
  });

  it("encodes special characters safely (no broken query strings)", () => {
    const links = shareLinks({ url: URL_, lessonTitle: 'Q&A #1: "What?" 100%', level: "advanced" });
    expect(new URL(links.x).searchParams.get("text")).toContain('"Q&A #1: "What?" 100%" · Advanced (C1–C2)');
    expect(links.whatsapp).not.toMatch(/[ #"]/);
  });

  it("between lessons shares the station only", () => {
    expect(shareText({ lessonTitle: null, level: null })).toBe("Professor Denny English Radio: free English radio 24/7 for learners, beginner to advanced.");
    expect(new URL(shareLinks({ url: URL_, lessonTitle: null, level: null }).whatsapp).searchParams.get("text")).toContain(URL_);
  });

  it("labels every level with its CEFR band", () => {
    expect(levelLabel("elementary")).toBe("Elementary (A2)");
    expect(levelLabel("intermediate")).toBe("Intermediate (B1–B2)");
  });
});
