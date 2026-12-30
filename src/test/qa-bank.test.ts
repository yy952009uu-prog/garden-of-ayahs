import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askIlluminated } from "@/quran/lib/ask-illuminated";
import { understandQuestion } from "@/quran/lib/illuminated-question";
import { correctSpelling, editDistance, matchBank, readBank } from "@/quran/lib/qa-bank";

const bank = readBank(JSON.parse(readFileSync("public/data/qa/index.json", "utf8")));
const best = (question: string) => matchBank(question, bank.entries)[0];

describe("question-and-answer bank", () => {
  it("finds the stored question that asks the same thing", () => {
    expect(best("ما هي أركان الإسلام الخمسة؟")?.entry.question).toBe("ما هي أركان الإسلام الخمسة؟");
    expect(best("ما هي أركان الإسلام الخمسة؟")?.direct).toBe(true);
    expect(best("هل بخاخ الربو يفطر الصائم")?.entry.question).toContain("بخاخ الربو");
  });

  it("understands the question in everyday dialect", () => {
    expect(understandQuestion("شو حكم الاغاني").search).toBe("ما حكم غناء");
    expect(understandQuestion("ينفع اصلي وانا نايم").kind).toBe("ruling");
    expect(best("هو بخاخ الربو بيفطر الصايم ولا لا")?.entry.question).toContain("بخاخ الربو");
  });

  it("does not answer a question the bank has nothing about", () => {
    expect(matchBank("كيف أصلح محرك الطائرة بالموجات فوق الصوتية", bank.entries)).toEqual([]);
  });
});

describe("slips of the keyboard", () => {
  it("counts one edit for a changed, missing, added or swapped letter", () => {
    expect(editDistance("الصلاه", "الصلاه", 1)).toBe(0);
    expect(editDistance("الصلاه", "الصلا", 1)).toBe(1);
    expect(editDistance("الوضوء", "الوضؤء", 1)).toBe(1);
    expect(editDistance("الزكاه", "الزاكه", 1)).toBe(1);
    expect(editDistance("الزكاه", "الحج", 1)).toBe(2);
  });

  it("reads a mistyped word as the nearest known word and leaves known words alone", () => {
    expect(correctSpelling("ما حكم الزكااااة", bank)).toBe("ما حكم الزكاه");
    expect(correctSpelling("ما هي اركان الاسللام", bank)).toBe("ما هي اركان الاسلام");
    expect(correctSpelling("هل بخاخ الربو يفطر الصائم", bank)).toBe("هل بخاخ الربو يفطر الصائم");
  });

  it("never rewrites a name or a word the other texts know", () => {
    expect(correctSpelling("من هو طارق بن زيااد", bank)).toBe("من هو طارق بن زيااد");
    expect(correctSpelling("قصة بيبرس", bank, (word) => word === "بيبرس")).toBe("قصة بيبرس");
  });
});

describe("answering from the bank", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const path = /data\/qa\/[\w-]+\.json$/.exec(String(input))?.[0];
      if (!path) throw new Error("offline");
      return new Response(readFileSync(`public/${path}`, "utf8"), { status: 200 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("answers with the bank's own words and names the book, even with a typing slip", async () => {
    const result = await askIlluminated("ما هي اركان الاسللام الخمسة");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer).toContain("شهادة أن لا إله إلا الله");
    expect(result.answer).toContain("الموسوعة الشاملة في الفقه والشريعة الإسلامية");
    expect(result.answer).toContain("قرأتُ سؤالك هكذا");
    expect(result.references[0]?.id).toMatch(/^qa:\d+$/);
  });

  it("quotes an answer from the newly supplied contest encyclopedia", async () => {
    const result = await askIlluminated("بم تسمى سورة طه؟");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.answer).toContain("سورة الكليم");
    expect(result.references.some(ref => ref.label.includes("موسوعة المسابقات"))).toBe(true);
  });
});
