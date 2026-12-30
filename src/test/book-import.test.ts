import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

it("retains existing answers, ignores repeated questions, and imports all four text formats", () => {
  const root = mkdtempSync(join(tmpdir(), "book-import-"));
  try {
    const input = join(root, "input");
    const previous = join(root, "previous");
    const output = join(root, "output");
    mkdirSync(join(input, "books"), { recursive: true });
    mkdirSync(previous);
    const oldQuestion = "ما هي أركان الإسلام الخمسة؟";
    const oldAnswer = "شهادة أن لا إله إلا الله وإقام الصلاة.";
    writeFileSync(join(previous, "index.json"), JSON.stringify({ s: ["أ", "ب", "الموسوعة الشاملة في الفقه والشريعة الإسلامية"], t: ["العقيدة"], q: [oldQuestion], m: [[2, 0, 0, 0]] }));
    writeFileSync(join(previous, "a-0.json"), JSON.stringify([oldAnswer]));
    writeFileSync(join(input, "books/shamila.txt"), `الباب الأول: العقيدة\n1. السؤال: ${oldQuestion}\nالإجابة: جواب آخر لا يستبدل الموجود.\n2. السؤال: ما هو الإحسان؟\nالإجابة: أن تعبد الله\nكأنك تراه.\n`);
    writeFileSync(join(input, "books/ten.txt"), "===== صفحة 1 =====\nس ١ : بم تسمى سورة طه؟\nج ١ : سورة الكليم.\nس ٢ : بم تسمى سورة طه؟\nج ٢ : سورة الكليم.\n");
    const fiqh = "اتحاد المجلس له أثره في تداخل الفدية واختلاف السبب والنوع والجنس، وتفصيل ذلك في مسائل الإحرام والمناسك ومذاهب العلماء. ".repeat(3);
    writeFileSync(join(input, "books/kuwait.txt"), `===== صفحة 5 =====\nاتحاد المجلس:\n${fiqh}\n`);
    const history = "في سنة ١٠۹٩۹ ه استجاب القائد للاستنجاد وتوجه إلى المدينة، ثم جرت الأحداث والمعارك كما وردت في النص المرفق دون تصحيح أرقامه. ".repeat(4);
    writeFileSync(join(input, "books/history.txt"), `أحداث التاريخ الإسلامي\n\n${history}\n\nالفھرس\n\nفهرس لا يدخل في الإجابات.\n`);
    execFileSync("python3", ["scripts/build-qa-bank.py", input, "--existing-dir", previous, "--output-dir", output]);
    const bank = JSON.parse(readFileSync(join(output, "index.json"), "utf8")) as { q: string[]; m: number[][] };
    const answers = bank.m.map(row => JSON.parse(readFileSync(join(output, `a-${row[2]}.json`), "utf8"))[row[3] ?? 0] as string);
    expect(bank.q[0]).toBe(oldQuestion);
    expect(answers[0]).toBe(oldAnswer);
    expect(bank.q.filter(q => q === oldQuestion)).toHaveLength(1);
    expect(bank.q.filter(q => q === "بم تسمى سورة طه؟")).toHaveLength(1);
    expect(answers[bank.q.indexOf("ما هو الإحسان؟")]).toContain("أن تعبد الله\nكأنك تراه.");
    expect(bank.m.some(row => row[0] === 5)).toBe(true);
    expect(bank.m.some(row => row[0] === 6)).toBe(true);
    expect(answers.some(answer => answer.includes("١٠۹٩۹"))).toBe(true);
    expect(answers.some(answer => answer.includes("فهرس لا يدخل"))).toBe(false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});