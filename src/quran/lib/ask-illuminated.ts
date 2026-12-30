import { questionLanguage, type AppLanguage } from "./language";
import { readHadithList } from "./hadith-list";
import { localizeReference } from "./localized-content";
import { TOPICS } from "./illuminated-topics";
import { quranFacts } from "./quran-facts";
import { mirrorsOf } from "./mirror";
import { pickTafsir } from "./tafsir-online";
import { asksAboutDeath, DEATH_WORDS, hasAnswerCue, retrievalWording, understandQuestion, type QuestionKind } from "./illuminated-question";
import { answerFromBank, correctSpelling, loadBank } from "./qa-bank";
import { findHistoryPassages, loadHistoryChapters, readHistoryChapter, type HistoryBook, type HistoryChapter, HISTORY_BOOKS } from "./history-books";
import { answerDetails, loadDetailsBook, DETAILS_URL } from "./quran-details";
import { tafsirTarget, answerTafsir } from "./illuminated-tafsir";
export type CorpusEntry = { id: string; label: string; text: string };

export type IlluminatedAnswer =
  | { ok: true; answer: string; references: CorpusEntry[]; offline?: boolean }
  | { ok: false; error: string };

const STOP_WORDS = new Set([
  "ما", "من", "في", "عن", "على", "الي", "الى", "هل", "كيف", "لماذا", "متى", "اين",
  "هو", "هي", "هم", "ان", "او", "ثم", "هذا", "هذه", "ذلك", "تلك", "التي", "الذي",
  "الذين", "مع", "كان", "يكون", "تكون", "قد", "لقد", "لا", "لم", "لن", "بل", "كل",
  "بين", "عند", "بعد", "قبل", "حول", "معنى", "معني", "تفسير", "حكم", "ماهو", "ماهي", "اريد",
  "الله", "لله", "فضل", "كيفيه", "طريقه", "احكام", "انواع", "اقسام", "تعريف", "مفهوم", "شروط", "قصه", "ايه", "ايات", "سوره", "ماذا", "قال", "يقول", "ورد", "جاء", "القران", "اذكر", "اشرح",
  "علي", "متي", "ليس", "يجوز", "تجوز", "جائز", "يجب", "اعرف", "اخبرني", "حدثني", "عرفني", "يوجد", "هناك", "موضوع", "بخصوص", "نبذه", "معلومات",
  "صلي", "عليه", "وسلم", "رضي", "عنه", "عنها", "عنهما", "عنهم", "سبحانه", "تعالي", "حدث", "فعل", "اسلام", "دين", "شرع", "شرعي",
  "ممكن", "سوال", "اسال", "عندي", "تقول", "قل", "وضح", "بالتفصيل", "باختصار", "ارجو", "رجاء", "طيب", "يا", "شيء", "افعل", "هكذا", "لان", "ثواب", "سبب", "اسباب", "حكمه", "كم", "عدد", "فرق", "اركان", "واجبات", "صحيح", "حقيقه", "دليل", "ادله",
  "انا", "وانا", "انت", "نحن", "اني", "لي", "لو", "اذا", "حين", "عندما", "وقت", "اثناء", "خلال", "حال", "كانت", "كانوا", "يكن", "ابو", "ابا", "بن", "ابن", "بنت", "غزوه", "معركه", "سيره", "تاريخ",
]);

export type IndexedEntry = { entry: CorpusEntry; norm: string; words?: string; verseWords?: string; skeleton?: string };
let cachedIndex: IndexedEntry[] | null = null;

export function normalizeArabic(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\uFEFF]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىئ]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/[^\u0621-\u064A0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Removes attached particles and common endings: "وبالصابرين" -> "صابر". */
export function stem(token: string): string {
  let t = token;
  if (t.length >= 5 && /^[وف]/.test(t)) t = t.slice(1);
  if (t.length >= 5 && /^(بال|كال|فال|لل)/.test(t)) t = t.slice(t.startsWith("لل") ? 2 : 3);
  else if (t.length >= 4 && t.startsWith("ال")) t = t.slice(2);
  else if (t.length >= 5 && /^[بلك]/.test(t)) t = t.slice(1);
  if (t.length >= 5) t = t.replace(/(ون|ين|ات|ها|هم|كم|نا|وا)$/, "");
  return t;
}

/** Stemmed words separated and surrounded by spaces, so a whole word or a word start can be matched. */
export function wordsOf(norm: string): string {
  return ` ${retrievalWording(norm).split(" ").map(stem).join(" ")} `;
}

/** Drops long vowels so that different forms of one root (الصبر / الصابرين) meet. */
function skeletonOf(words: string): string {
  return words.replace(/[اوي]/g, "");
}

/** Prepares one passage for searching: its words, the verse's words alone, and their vowel-less form. */
export function indexEntry(entry: CorpusEntry): IndexedEntry {
  const norm = normalizeArabic(`${entry.label} ${entry.text}`);
  const firstLine = entry.text.split("\n")[0] ?? "";
  const verse = normalizeArabic(firstLine);
  // The Quran's script writes some long vowels as a small mark ("ٱلْوَٰلِدَيْنِ"); add the everyday spelling too.
  const written = new Set(verse.split(" "));
  const everyday = normalizeArabic(firstLine.replace(/\u0670/g, "ا")).split(" ").filter((word) => !written.has(word)).join(" ");
  const extra = everyday ? wordsOf(everyday).slice(1) : "";
  const words = wordsOf(norm) + extra;
  return { entry, norm, words, verseWords: wordsOf(verse) + extra, skeleton: skeletonOf(words) };
}

/** `source` numbers the question word a term came from, so its other forms count as that same word. */
type QueryTerm = { text: string; weight: number; original: boolean; source: number };

/** Words of the question plus related vocabulary from the topic list, each with a weight. */
export function buildQueryTerms(question: string): QueryTerm[] {
  const terms = new Map<string, QueryTerm>();
  let source = 0;
  // A word the question itself uses stays its own word, even when an earlier word's topic already listed it.
  const add = (text: string, weight: number, original: boolean) => {
    const known = terms.get(text);
    if (!known || known.weight < weight) terms.set(text, { text, weight, original: original || !!known?.original, source: known && (known.original || !original) ? known.source : source });
  };
  const addWithTopics = (base: string, weight: number) => {
    add(base, weight, true);
    for (const topic of TOPICS) {
      // A final "ه" makes another word (عمر / عمره، صدق / صدقه), so those two are not the same topic.
      const related = topic.ar.some((word) => word === base || (base.length >= 3 && word.length >= 3 && word !== `${base}ه` && base !== `${word}ه` && (word.startsWith(base) || base.startsWith(word))));
      if (related) for (const word of topic.ar) if (word !== base) add(word, 0.5, false);
    }
  };
  const tokens = retrievalWording(understandQuestion(normalizeArabic(question)).search).split(" ").filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  for (const token of tokens) {
    const base = stem(token);
    if (base.length < 2 || STOP_WORDS.has(base)) continue;
    source += 1;
    addWithTopics(base, 1);
    if (DEATH_WORDS.includes(token)) {
      // One event, many ways the question and the books may express it.
      for (const form of [...DEATH_WORDS, "طعن", "طعنه", "خنجر", "ضرب"]) add(form, 1, true);
    }
    // Verb forms: "أتوب" / "يتوب" also look for "توب".
    if (base.length >= 4 && /^[ايتن]/.test(base)) addWithTopics(base.slice(1), 0.8);
    // A name of origin: "الأيوبي" also looks for "أيوب".
    if (base.length >= 5 && base.endsWith("ي")) add(base.slice(0, -1), 0.8, true);
  }
  // Questions in the app's other languages reach the Arabic passages through the topic list.
  const foreign = question.toLowerCase();
  if (/[a-z\u00C0-\u024F\u0400-\u04FF]/.test(foreign)) {
    const words = new Set(foreign.split(/[^a-z\u00C0-\u024F\u0400-\u04FF'-]+/).filter(Boolean));
    for (const topic of TOPICS) {
      const hit = topic.other.some((word) => (/[\u0400-\u04FF]/.test(word) || word.includes(" ") ? foreign.includes(word) : words.has(word) || words.has(`${word}s`)));
      if (!hit) continue;
      source += 1;
      for (const word of topic.ar) add(word, 1, true);
    }
  }
  return Array.from(terms.values());
}

/**
 * 1 for the whole word, 0.8 for a word starting with it, 0 when absent; short words must
 * match whole. A passage that repeats the word is about it, so repeats add up to 60%.
 */
function wordHit(words: string, term: string): number {
  const base = words.includes(` ${term} `) ? 1 : term.length >= 3 && words.includes(` ${term}`) ? 0.8 : 0;
  if (!base) return 0;
  let repeats = 0;
  for (let at = words.indexOf(` ${term}`); at !== -1 && repeats < 3; at = words.indexOf(` ${term}`, at + 1)) repeats += 1;
  return base * (1 + 0.3 * (repeats - 1));
}

/**
 * Ranks passages for a question. Rare words count more than common ones, a match in the
 * verse itself counts more than one in its explanation, and passages covering more of the
 * question come first. Verses that share one explanation are returned once.
 */
export function searchCorpus(question: string, entries: IndexedEntry[], limit = 6, minCoverage = 0): CorpusEntry[] {
  const terms = buildQueryTerms(question);
  if (!terms.length) return [];
  const normQ = normalizeArabic(question);
  const skeletons = terms.map((term) => (term.text.length >= 4 ? skeletonOf(term.text) : ""));
  const frequency = terms.map(() => 0);
  const hits: Float32Array[] = terms.map(() => new Float32Array(entries.length));

  entries.forEach((item, row) => {
    const words = item.words ?? wordsOf(item.norm);
    const verseWords = item.verseWords ?? words;
    terms.forEach((term, column) => {
      // A match in the verse counts double; another form of the word counts least.
      let hit = wordHit(verseWords, term.text) * 1.5 + wordHit(words, term.text);
      if (!hit) {
        const skeleton = skeletons[column] ?? "";
        if (skeleton.length >= 3 && (item.skeleton ?? skeletonOf(words)).includes(` ${skeleton}`)) hit = 0.5;
      }
      if (hit) {
        // Negative marks a loose match: it adds to the score but does not count as covering the word.
        (hits[column] as Float32Array)[row] = hit === 0.5 ? -hit : hit;
        frequency[column] = (frequency[column] ?? 0) + 1;
      }
    });
  });

  const originals = new Set(terms.map((term) => term.source)).size || 1;
  const scored: { entry: CorpusEntry; score: number }[] = [];
  entries.forEach((item, row) => {
    let score = 0;
    const sources = new Set<number>();
    terms.forEach((term, column) => {
      const stored = (hits[column] as Float32Array)[row] ?? 0;
      if (!stored) return;
      const hit = Math.abs(stored);
      const rarity = Math.log(1 + entries.length / (1 + (frequency[column] ?? 0)));
      score += hit * term.weight * rarity;
      if (stored > 0) sources.add(term.source);
    });
    const covered = sources.size;
    if (!score || covered / originals < minCoverage) return;
    score *= 0.4 + covered / originals;
    if (normQ.length >= 6 && item.norm.includes(normQ)) score += 10;
    // Long passages collect matches by size alone; favour the focused ones.
    score /= 1 + item.norm.length / 3000;
    scored.push({ entry: item.entry, score });
  });
  scored.sort((a, b) => b.score - a.score);

  const chosen: CorpusEntry[] = [];
  const seenExplanations = new Set<string>();
  const weakest = (scored[0]?.score ?? 0) * 0.5;
  for (const { entry, score } of scored) {
    // Passages far behind the best one share a word with the question but are not about it.
    if (score < weakest) break;
    const explanation = entry.text.split("\n").slice(1).join("\n").trim() || entry.text;
    if (seenExplanations.has(explanation)) continue;
    seenExplanations.add(explanation);
    chosen.push(entry);
    if (chosen.length >= limit) break;
  }
  return chosen;
}

/** True when one passage holds every word of the question as a whole word, not just a word that starts like it. */
export function coversEveryWord(question: string, entries: IndexedEntry[]): boolean {
  const forms = new Map<number, string[]>();
  for (const term of buildQueryTerms(question)) if (term.original) forms.set(term.source, [...(forms.get(term.source) ?? []), term.text]);
  const groups = Array.from(forms.values());
  return groups.length > 0 && entries.some((item) => {
    const words = item.words ?? wordsOf(item.norm);
    return groups.every((group) => group.some((form) => words.includes(` ${form} `)));
  });
}

/** Words of the question must meet within this many words of a text for it to count as speaking of the question. */
const NEAR_WORDS = 40;

/**
 * How well a chapter speaks of the question; 0 when it does not. Its text must bring every
 * word of the question together within a short span: words scattered across a long chapter
 * (a city in one year's events, a people in another) do not make it an answer. Each word
 * the title itself holds adds 100, so a chapter named after the question comes first.
 */
export function mentionsTogether(question: string, label: string, text: string): number {
  const forms = new Map<number, string[]>();
  // Related words count too ("مقتل" for "قتل").
  for (const term of buildQueryTerms(question)) forms.set(term.source, [...(forms.get(term.source) ?? []), term.text]);
  const groups = Array.from(forms.values());
  if (!groups.length) return 0;
  const inLabel = wordsOf(normalizeArabic(label));
  // A word the chapter's title already holds counts as present throughout the chapter.
  const open = groups.filter((group) => !group.some((form) => inLabel.includes(` ${form}`)));
  if (!open.length) return 1000;
  const last = open.map(() => -1);
  let together = 0;
  wordsOf(normalizeArabic(text)).trim().split(" ").forEach((word, at) => {
    open.forEach((group, g) => {
      if (group.some((form) => word === form || (form.length >= 3 && word.startsWith(form)))) last[g] = at;
    });
    const oldest = Math.min(...last);
    if (oldest >= 0 && at - oldest <= NEAR_WORDS && last.includes(at)) together += 1;
  });
  return together ? (groups.length - open.length) * 100 + Math.min(together, 50) : 0;
}

/** All six tafsir books are read online per verse; the bundled corpus supplies Quran and Muyassar. */
export const REFERENCE_BOOKS = [
  { id: "saadi", edition: "ar-tafseer-al-saddi", title: "تفسير السعدي", heading: "الشرح" },
  { id: "qurtubi", edition: "ar-tafseer-al-qurtubi", title: "الجامع لأحكام القرآن للقرطبي", heading: "الأحكام الفقهية" },
  { id: "ibnkathir", edition: "ar-tafsir-ibn-kathir", title: "تفسير ابن كثير", heading: "الروايات والسيرة والتاريخ" },
  { id: "tabari", edition: "ar-tafsir-al-tabari", title: "جامع البيان للطبري", heading: "الآثار والأخبار" },
  { id: "baghawi", edition: "ar-tafsir-al-baghawi", title: "معالم التنزيل للبغوي", heading: "أقوال السلف" },
  { id: "wasit", edition: "ar-tafsir-al-wasit", title: "التفسير الوسيط لطنطاوي", heading: "بيان المعنى" },
] as const;
const TAFSIR_MIRRORS = [
  "https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir",
  "https://fastly.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir",
  ...mirrorsOf("https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@main/tafsir").slice(1),
];
const REFERENCE_TIMEOUT_MS = 12000;
const referenceCache = new Map<string, string>();

/** Text of one book on one verse, or "" when it cannot be reached. Never throws. */
export async function loadReferenceText(edition: string, surah: number, ayah: number): Promise<string> {
  const key = `${edition}/${surah}/${ayah}`;
  const known = referenceCache.get(key);
  if (known !== undefined) return known;
  for (const address of [
    ...TAFSIR_MIRRORS.map(base => `${base}/${key}.json`),
    ...TAFSIR_MIRRORS.map(base => `${base}/${edition}/${surah}.json`),
  ]) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REFERENCE_TIMEOUT_MS);
    try {
      const response = await fetch(address, { signal: ctrl.signal });
      if (!response.ok) continue;
      const data = await response.json();
      const text = Array.isArray(data) ? pickTafsir(data, ayah) : Array.isArray(data.ayahs) ? pickTafsir(data.ayahs, ayah) : data.text?.trim() ?? "";
      if (!text) continue;
      referenceCache.set(key, text);
      return text;
    } catch {
      /* try the next address */
    } finally {
      clearTimeout(timer);
    }
  }
  return "";
}

const EXCERPT_CHUNK = 420;

/**
 * Picks from a long reference text the parts that speak about the question, in their
 * original order. Falls back to the opening of the text when no part matches.
 */
export function pickExcerpts(text: string, question: string, maxParts = 2, chunkSize = EXCERPT_CHUNK): string[] {
  const clean = text.replace(/\[\[[\s\S]*?\]\]/g, "").replace(/[ \t]+/g, " ").trim();
  if (!clean) return [];
  const chunks: string[] = [];
  for (const paragraph of clean.split(/\n+/)) {
    let current = "";
    for (const sentence of paragraph.match(/[^.؟!]+[.؟!]*\s*/g) ?? [paragraph]) {
      if (current && current.length + sentence.length > chunkSize) {
        chunks.push(current.trim());
        current = "";
      }
      current += sentence;
    }
    if (current.trim()) chunks.push(current.trim());
  }
  const terms = buildQueryTerms(question);
  const scored = chunks.map((chunk, position) => {
    const words = wordsOf(normalizeArabic(chunk));
    let score = 0;
    for (const term of terms) score += wordHit(words, term.text) * term.weight * (term.original ? 2 : 1);
    return { chunk, position, score };
  });
  const best = scored.filter((c) => c.score > 0).sort((x, y) => y.score - x.score).slice(0, maxParts).sort((x, y) => x.position - y.position);
  const chosen = best.length ? best : scored.slice(0, 1);
  return chosen.map(({ chunk }) => (chunk.length > chunkSize * 1.6 ? `${chunk.slice(0, Math.round(chunkSize * 1.6)).trim()}…` : chunk));
}

/** A sentence quoted as the direct answer, with the reference it is taken from. */
export type DirectSentence = { text: string; source: string; label?: string };
/** Longest sentence quoted whole; longer ones are cut at their commas. */
const DIRECT_MAX = 280;
const DIRECT_MIN = 20;

/** Sentences of a text; a long sentence is divided at its commas into readable pieces. */
function sentencesOf(text: string): string[] {
  const units: string[] = [];
  for (const raw of text.replace(/\[\[[\s\S]*?\]\]/g, "").match(/[^.؟!؛\n]+[.؟!؛]*/g) ?? []) {
    const sentence = raw.replace(/\s+/g, " ").trim();
    if (sentence.length <= DIRECT_MAX) { units.push(sentence); continue; }
    let current = "";
    for (const clause of sentence.match(/[^،]+،?\s*/g) ?? [sentence]) {
      if (current && current.length + clause.length > DIRECT_MAX) { units.push(current.trim()); current = ""; }
      current += clause;
    }
    if (current.trim()) units.push(current.trim());
  }
  return units.filter((unit) => unit.length >= DIRECT_MIN);
}

/**
 * The sentences of the gathered references that answer the question itself: each must
 * speak of what was asked about, and a sentence worded as an answer to this kind of
 * question (a ruling for "ما حكم", a reason for "لماذا", a year for "متى"...) comes first.
 * Sources are given most trusted first; nothing is written that a reference does not say.
 */
export function directAnswer(question: string, sources: DirectSentence[], limit = 2): DirectSentence[] {
  const { kind, focus } = understandQuestion(normalizeArabic(question));
  if (asksAboutDeath(understandQuestion(normalizeArabic(question)).search)) return directEventAnswer(question, sources, limit);
  const groups = new Map<number, QueryTerm[]>();
  for (const term of buildQueryTerms(question)) groups.set(term.source, [...(groups.get(term.source) ?? []), term]);
  const asked = Array.from(groups.values());
  if (!asked.length) return [];
  const scored: (DirectSentence & { score: number; mark: string })[] = [];
  sources.forEach((source, order) => {
    for (const text of sentencesOf(source.text)) {
      const norm = normalizeArabic(text);
      const words = wordsOf(norm);
      let covered = 0;
      let exact = 0;
      for (const group of asked) {
        const best = Math.max(...group.map((term) => Math.min(1, wordHit(words, term.text)) * (term.original ? 1 : 0.6)));
        if (best > 0) covered += best;
        if (best >= 0.8) exact += 1;
      }
      // The sentence must name what was asked about, in the question's own words for at least half of it.
      if (!exact || exact / asked.length < 0.75 || covered / asked.length < 0.85) continue;
      // A date, reason or ruling must actually answer that request, not merely name its topic.
      const required = focus === "when" || focus === "count" || focus === "where" ? focus
        : kind === "ruling" || kind === "why" ? kind : null;
      if (required && !hasAnswerCue(norm, required)) continue;
      let score = covered / asked.length;
      if (hasAnswerCue(norm, kind)) score *= 2;
      if (focus && hasAnswerCue(norm, focus)) score *= 2;
      // "هل ...؟" with no word of ruling in it is still answered by the sentence that states the ruling.
      if (focus === "yesno" && kind !== "ruling" && hasAnswerCue(norm, "ruling")) score *= 1.5;
      // A year or a number is told in figures or in number words.
      if ((focus === "when" || focus === "count") && /[0-9]|(?:^| )(?:ال)?(?:ثلاث|اربع|خمس|ست|سبع|ثمان|تسع|عشر|مئ|مائ|الف)/.test(norm)) score *= 1.3;
      // A chain of narrators is not the answer; the saying after it is.
      if ((norm.match(/(?:^| )(?:حدثنا|حدثني|اخبرنا|اخبرني|انبانا)(?= )/g)?.length ?? 0) >= 2) score *= 0.4;
      // Among sentences that answer equally, the shorter one is the clearer answer.
      score /= 1 + norm.length / 1200;
      // A question quoted inside a book is not an answer.
      if (/[؟?]\s*$/.test(text)) score *= 0.3;
      score *= 1 - order * 0.04;
      scored.push({ text, source: source.source, score, mark: norm.slice(0, 60) });
    }
  });
  scored.sort((a, b) => b.score - a.score);
  const chosen: DirectSentence[] = [];
  const seen = new Set<string>();
  const floor = (scored[0]?.score ?? 0) * 0.6;
  for (const item of scored) {
    if (item.score < floor || chosen.length >= limit) break;
    if (seen.has(item.mark)) continue;
    seen.add(item.mark);
    chosen.push({ text: item.text.replace(/^[،؛:\s]+/, "").replace(/[،؛:\s]+$/, ""), source: item.source });
  }
  return chosen;
}

/** Keep the subject's chapter context without accepting a merely related event or namesake. */
function directEventAnswer(question: string, sources: DirectSentence[], limit: number): DirectSentence[] {
  const understood = understandQuestion(normalizeArabic(question));
  const subject = understood.search.split(" ").filter(w => (!STOP_WORDS.has(w) || /^(بن|ابن|ابو|ابي|ابا)$/.test(w)) && !DEATH_WORDS.includes(w));
  if (!subject.length) return [];
  const name = subject.join(" ");
  const firstName = subject[0] ?? "";
  const namesTarget = (text: string) => {
    const at = text.indexOf(name);
    if (at < 0 || (at > 0 && text[at - 1] !== " ")) return false;
    // The subject appearing inside his son's name is not the subject himself.
    return !/(?:^| )(?:بن|ابن) $/.test(text.slice(0, at)) && (at + name.length === text.length || text[at + name.length] === " ");
  };
  const whole = (text: string, word: string) => new RegExp(`(?:^| )[وفبلك]?${word}(?= |$)`).test(text);
  const violence = /(?:^| )(?:[وفب]?طعنه|[وفب]?طعن|[وف]?قتل[\u0621-\u064A]*|قتلك|[وف]?ضرب|خنجر|اغت[\u0621-\u064A]*)/;
  const needsCause = /(?:^| )(?:كيف|من|قاتل|قتل|مقتل|اغتيل|اغتيال)(?: |$)/.test(understood.search);
  const ranked: (DirectSentence & { score: number })[] = [];
  sources.forEach((source, order) => {
    const label = normalizeArabic(source.label ?? "");
    const titled = namesTarget(label);
    const paragraphs = source.text.replace(/\[\[[\s\S]*?\]\]/g, "").split(/\n+|(?<=[.؛])\s*/).filter(Boolean);
    paragraphs.forEach((paragraph, i) => {
      const norm = normalizeArabic(paragraph);
      const previous = paragraphs[i - 1] ?? "";
      // A pronoun may refer to the named subject in the immediately preceding paragraph only.
      const nearby = normalizeArabic(previous);
      const firstMention = new RegExp(`(?:^| )[وفبلك]?${firstName}(?= |$)`).exec(norm);
      const addressed = titled && /يا امير المومنين قتلك /.test(norm);
      const named = addressed || namesTarget(norm) || (titled && firstMention !== null && !/(?:^| )(?:بن|ابن)$/.test(norm.slice(0, firstMention.index).trim()));
      const pronoun = titled && namesTarget(nearby) && /^(?:فطعنه|فقتله|فضربه|ثم طعنه)/.test(norm);
      if (!named && !pronoun) return;
      if (needsCause ? !violence.test(norm) : !violence.test(norm) && !hasAnswerCue(norm, "story")) return;
      if (understood.focus === "when" && (!hasAnswerCue(norm, "when") || !/[0-9]|(?:ثلاث|اربع|خمس|ست|سبع|ثمان|تسع|عشر)/.test(norm))) return;
      // Never cut an unpunctuated history paragraph before its answer. Keep complete clauses.
      const clauses = paragraph.split(/(?<=[،])\s*/);
      let text = paragraph.trim();
      if (text.length > 1100) {
        const at = clauses.findIndex(c => violence.test(normalizeArabic(c)) && whole(normalizeArabic(c), firstName));
        if (at < 0) return;
        text = clauses.slice(Math.max(0, at - 1), at + 2).join(" ").trim();
        if (text.length > 1600) return;
      }
      if (pronoun) text = `${previous.trim()} ${text}`;
      const killer = /(?:قتلك|قتله|قتل عمر|طعنه).{0,65}(?:ابو|ابي|غلام)|(?:ابو|ابي).{0,100}(?:ضرب عمر|طعن|قتل)/.test(norm);
      const report = paragraph.match(/(?:قتلك|قتله)\s+(?:أبو|أبي|ابو|ابي)[^.؛\n]+?(?=\s+(?:قال|فقال|يا)\s|[.؛\n]|$)/u)?.[0];
      if (report) ranked.push({ text: report.trim(), source: source.source, score: 10 - order * 0.02 });
      ranked.push({ text, source: source.source, score: (killer ? 5 : 2) + (violence.test(norm) ? 2 : 0) - text.length / 2000 - order * 0.02 });
    });
  });
  ranked.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  return ranked.filter(item => {
    const mark = normalizeArabic(item.text);
    if (seen.has(mark)) return false;
    seen.add(mark); return true;
  }).slice(0, limit).map(({ text, source }) => ({ text, source }));
}

const shortLabel = (label: string) => label.split(" — ")[0] ?? label;
const BASMALA = "بسم الله الرحمن الرحيم";
/** The verse itself; the basmala that opens a surah is not part of its first verse (except al-Fatiha). */
const verseOf = (entry: CorpusEntry) => {
  const verse = (entry.text.split("\n")[0] ?? "").replace(/\uFEFF/g, "").trim();
  const words = verse.split(" ");
  return entry.id !== "q1:1" && words.length > 4 && normalizeArabic(words.slice(0, 4).join(" ")) === BASMALA ? words.slice(4).join(" ") : verse;
};
const explanationOf = (entry: CorpusEntry) => entry.text.split("\n").slice(1).join("\n").replace(/^\s*التفسير الميسر:\s*/, "").trim();

export type BookExcerpt = { book: (typeof REFERENCE_BOOKS)[number]; verse: CorpusEntry; parts: string[] };
type BookId = (typeof REFERENCE_BOOKS)[number]["id"];

/** Which books are opened for each kind of question, most relevant first. */
const BOOKS_FOR: Record<QuestionKind, BookId[]> = {
  ruling: ["qurtubi", "saadi", "ibnkathir", "baghawi"],
  story: ["ibnkathir", "tabari", "saadi", "baghawi"],
  virtue: ["saadi", "ibnkathir", "qurtubi", "wasit"],
  how: ["qurtubi", "saadi", "ibnkathir", "wasit"],
  why: ["saadi", "ibnkathir", "qurtubi", "wasit"],
  meaning: ["saadi", "ibnkathir", "tabari", "baghawi"],
  general: ["saadi", "ibnkathir", "qurtubi", "wasit"],
};
export function booksFor(kind: QuestionKind) {
  const order = BOOKS_FOR[kind];
  return [...order.flatMap((id) => REFERENCE_BOOKS.filter((book) => book.id === id)), ...REFERENCE_BOOKS.filter(book => !order.includes(book.id))];
}

/** Resolve citations only to the same editions used to retrieve their text. */
export function referenceUrl(id: string): string | undefined {
  if (id.startsWith("details:")) return DETAILS_URL;
  const localized = /^tafsir:([^:]+):(\d+):(\d+)$/.exec(id);
  if (localized) return `${TAFSIR_MIRRORS[0]}/${localized[1]}/${localized[2]}/${localized[3]}.json`;
  if (id.startsWith("muyassar:")) return `${TAFSIR_MIRRORS[0]}/ar-tafsir-muyassar/${id.split(":")[1]}/${id.split(":")[2]}.json`;
  const verse = /^q(\d+):(\d+)$/.exec(id);
  if (verse) return `${import.meta.env.BASE_URL}data/quran/quran-uthmani/${verse[1]}.json`;
  const tafsir = /^([^:]+):(\d+):(\d+)$/.exec(id);
  const book = tafsir ? REFERENCE_BOOKS.find(b => b.id === tafsir[1]) : undefined;
  if (book && tafsir) return `${TAFSIR_MIRRORS[0]}/${book.edition}/${tafsir[2]}/${tafsir[3]}.json`;
  const history = /^history:([^:]+):/.exec(id);
  if (history) return HISTORY_BOOKS.find(b => b.id === history[1])?.url;
  const hadith = /^([^:]+):(\d+)$/.exec(id);
  if (hadith?.[1] === "nawawi") return `${import.meta.env.BASE_URL}data/hadith/ara-nawawi.json`;
  const collection = hadith ? ONLINE_HADITH_BOOKS.find(b => b.id === hadith[1]) : undefined;
  return collection && hadith ? `${HADITH_MIRRORS[0]}/${collection.file}/${hadith[2]}.json` : undefined;
}

/** A history excerpt retains its book and chapter, not just a general subject label. */
export type HistoryExcerpt = { book: Pick<HistoryBook, "id" | "title">; chapter: string; parts: string[] };

/** Quotes only sentences that answer the question; unrelated surrounding material is never added. */
export function composeAnswer(question: string, verses: CorpusEntry[], excerpts: BookExcerpt[], hadith: CorpusEntry[], kind: QuestionKind = understandQuestion(normalizeArabic(question)).kind, history: HistoryExcerpt[] = []): string {
  const fromBooks = booksFor(kind).flatMap(book => excerpts.filter(e => e.book.id === book.id).map(e => ({
    text: e.parts.join("\n"), source: `${book.id}:${e.verse.id.slice(1)}`,
    label: `${book.title} — ${shortLabel(e.verse.label)}`,
  })));
  const fromHistory = history.map((h, i) => ({ text: h.parts.join("\n"), source: `history:${h.book.id}:${i}`, label: `${h.book.title} — ${h.chapter}` }));
  const fromHadith = hadith.map(h => ({ text: h.text, source: h.id, label: h.label }));
  const fromVerses = verses.map(v => ({ text: explanationOf(v) || verseOf(v), source: v.id, label: `التفسير الميسر، ${shortLabel(v.label)}` }));
  const sources = kind === "story" ? [...fromHadith, ...fromHistory, ...fromBooks, ...fromVerses]
    : [...fromBooks, ...fromHadith, ...fromVerses, ...fromHistory];
  const direct = directAnswer(question, sources, asksAboutDeath(normalizeArabic(question)) ? 1 : kind === "how" ? 3 : 2);
  if (!direct.length) return "";
  const used = sources.filter(source => direct.some(sentence => sentence.source === source.source));
  const parts = ["### خلاصة الجواب", "**الجواب المباشر:**", direct.map(d => {
    const label = used.find(source => source.source === d.source)?.label ?? d.source;
    return `- ${d.text} *(${label})* [${d.source}]`;
  }).join("\n")];
  if (asksAboutDeath(normalizeArabic(question))) {
    const details = directAnswer(question, sources, 4).filter(d => !direct.some(first => first.text === d.text));
    if (details.length) {
      for (const detail of details) {
        const source = sources.find(s => s.source === detail.source);
        if (source && !used.includes(source)) used.push(source);
      }
      parts.push("### تفاصيل الواقعة", details.map(d => `- ${d.text} [${d.source}]`).join("\n\n"));
    }
  }
  // Only verses actually used in the answer are quoted, not other verses about a nearby topic.
  const evidence = verses.filter(v => used.some(source => source.source === v.id || source.source.endsWith(`:${v.id.slice(1)}`)));
  if (evidence.length) parts.push("**الدليل من القرآن:**", evidence.slice(0, 1).map(v => `﴿${verseOf(v)}﴾ — ${shortLabel(v.label)} [${v.id}]`).join("\n"));
  parts.push("### المصادر", ...used.map(source => {
    const url = referenceUrl(source.source);
    return `- ${source.label} [${source.source}]${url ? ` — [فتح نص المصدر](${url})` : ""}`;
  }));
  if (kind === "ruling") parts.push("> هذه نقول من المراجع وليست فتوى شخصية؛ فاعرض مسألتك بعينها على أهل العلم.");
  return parts.join("\n\n");
}

/** Online hadith collections. From the two Sahihs everything is used; from the Sunan only hadiths graded sound. */
export const ONLINE_HADITH_BOOKS = [
  { file: "ara-bukhari", id: "bukhari", title: "صحيح البخاري", graded: false },
  { file: "ara-muslim", id: "muslim", title: "صحيح مسلم", graded: false },
  { file: "ara-abudawud", id: "abudawud", title: "سنن أبي داود", graded: true },
  { file: "ara-tirmidhi", id: "tirmidhi", title: "جامع الترمذي", graded: true },
  { file: "ara-nasai", id: "nasai", title: "سنن النسائي", graded: true },
  { file: "ara-ibnmajah", id: "ibnmajah", title: "سنن ابن ماجه", graded: true },
];
const HADITH_MIRRORS = [
  "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions",
  "https://fastly.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions",
  ...mirrorsOf("https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions").slice(1),
];
const GRADES: Record<string, string> = { Sahih: "صحيح", Hasan: "حسن", "Hasan Sahih": "حسن صحيح" };

/** Keeps the hadiths Al-Albani graded sahih or hasan, each labelled with its book and grade. */
export function readSunan(data: unknown, book: { id: string; title: string }): CorpusEntry[] {
  const list = (data as { hadiths?: unknown[] } | null)?.hadiths ?? [];
  const kept: CorpusEntry[] = [];
  for (const row of list) {
    const hadith = row as { hadithnumber?: number; text?: string; grades?: { name?: string; grade?: string }[] };
    const grade = GRADES[hadith.grades?.find((g) => g.name?.includes("Albani"))?.grade?.trim() ?? ""];
    const text = hadith.text?.trim() ?? "";
    if (!grade || !text || !hadith.hadithnumber) continue;
    kept.push({ id: `${book.id}:${hadith.hadithnumber}`, label: `${book.title}، الحديث ${hadith.hadithnumber} (حكم الألباني: ${grade})`, text });
  }
  return kept;
}

/** The search data of one passage, without the second copy of its words a long hadith does not need. */
function indexHadith(entry: CorpusEntry): IndexedEntry {
  const { verseWords: _verseWords, ...lean } = indexEntry(entry);
  return lean;
}

async function loadIndex(): Promise<{ quran: IndexedEntry[]; bundled: IndexedEntry[] }> {
  if (!cachedIndex) {
    const response = await fetch(`${import.meta.env.BASE_URL}data/illuminated-corpus.json`);
    if (!response.ok) throw new Error("تعذر تحميل قاعدة النصوص الموثقة.");
    cachedIndex = ((await response.json()) as CorpusEntry[]).map(indexEntry);
  }
  if (!cachedNawawi) {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}data/hadith/ara-nawawi.json`);
      cachedNawawi = response.ok ? readHadithList(await response.json()).map((h) => indexHadith({ id: `nawawi:${h.hadithnumber}`, label: `الأربعون النووية، الحديث ${h.hadithnumber}`, text: h.text })) : null;
    } catch { /* tried again with the next question */ }
  }
  return { quran: cachedIndex.filter((item) => item.entry.id.startsWith("q")), bundled: [...cachedIndex.filter((item) => !item.entry.id.startsWith("q")), ...(cachedNawawi ?? [])] };
}
let cachedNawawi: IndexedEntry[] | null = null;

async function loadOnlineBook(book: (typeof ONLINE_HADITH_BOOKS)[number]): Promise<CorpusEntry[]> {
  for (const base of HADITH_MIRRORS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REFERENCE_TIMEOUT_MS);
    try {
      const response = await fetch(`${base}/${book.file}.min.json`, { signal: ctrl.signal });
      if (!response.ok) continue;
      const data = await response.json();
      const entries = book.graded ? readSunan(data, book) : readHadithList(data).map((h) => ({ id: `${book.id}:${h.hadithnumber}`, label: `${book.title}، الحديث ${h.hadithnumber}`, text: h.text }));
      if (entries.length) return entries;
    } catch {
      /* try the next address */
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
}

/** Kept in memory for this visit only: nothing is stored on the phone. A book that failed is asked for again. */
const onlineBooks = new Map<string, IndexedEntry[]>();
let onlineLoading: Promise<unknown> | null = null;
const HADITH_WAIT_MS = 15000;

/** Starts reading the online hadith books, so they are ready by the time a question is sent. */
export function loadOnlineHadith(): Promise<unknown> {
  // Earlier versions stored two of these books on the phone without being asked: free that space.
  if (typeof caches !== "undefined") void caches.delete("illuminated-sunan-v1").catch(() => undefined);
  onlineLoading ??= Promise.all(ONLINE_HADITH_BOOKS.filter((book) => !onlineBooks.has(book.id)).map(async (book) => {
    const entries = await loadOnlineBook(book).catch(() => []);
    const indexed: IndexedEntry[] = [];
    for (let at = 0; at < entries.length; at += 500) {
      indexed.push(...entries.slice(at, at + 500).map(indexHadith));
      // Let the screen keep drawing while thousands of hadiths are prepared.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (indexed.length) onlineBooks.set(book.id, indexed);
  })).finally(() => { onlineLoading = null; });
  return onlineLoading;
}

/** The online collections that arrived in time; slower ones finish in the background for the next question. */
async function onlineHadith(): Promise<IndexedEntry[]> {
  if (onlineBooks.size < ONLINE_HADITH_BOOKS.length) {
    await Promise.race([loadOnlineHadith(), new Promise((resolve) => setTimeout(resolve, HADITH_WAIT_MS))]);
  }
  // The Sahihs come first, so they win between equally fitting hadiths.
  return ONLINE_HADITH_BOOKS.flatMap((book) => onlineBooks.get(book.id) ?? []);
}

/** Questions the sira and history books are opened for; rulings and worship are answered from fiqh. */
const HISTORY_KINDS: QuestionKind[] = ["story", "general", "why", "meaning"];
const HISTORY_CHAPTERS = 3;
let historyIndex: { items: IndexedEntry[]; byId: Map<string, HistoryChapter> } | null = null;

/** Books of biographies come first when the question asks who someone is. */
const BIOGRAPHY_FIRST = ["dhahabi", "bidaya", "kamil", "tabari", "hisham"];
const PERSON_QUESTION = /^(من هو|من هي|من كان|من كانت|من يكون|ترجمه|سيره) /;
/** A word naming where someone is from ("الأيوبي"); chapter titles seldom carry it. */
const isOrigin = (word: string) => word.length >= 6 && word.startsWith("ال") && word.endsWith("ي");

/** The name asked about in a "who is" question, without its word of origin; "" for other questions. */
export function personOf(question: string): string {
  const asked = understandQuestion(normalizeArabic(question)).search;
  return PERSON_QUESTION.test(`${asked} `) ? asked.replace(PERSON_QUESTION, "").split(" ").filter((word) => !isOrigin(word)).join(" ").trim() : "";
}

/** The question without words of origin ("الأيوبي"، "المجوسي"): books often leave them out beside the name. */
export function withoutOrigin(question: string): string {
  const normalized = normalizeArabic(question);
  const shorter = normalized.split(" ").filter((word) => !isOrigin(word)).join(" ");
  return buildQueryTerms(shorter).length ? shorter : normalized;
}

/** True when the text names the person; a kunya counts in any of its cases ("أبو" / "أبي" / "أبا"). */
export function namesPerson(text: string, person: string): boolean {
  if (!person) return true;
  const name = person.split(" ").map((word) => (/^(ابو|ابي|ابا)$/.test(word) ? "(?:ابو|ابي|ابا)" : word)).join(" ");
  return new RegExp(name).test(normalizeArabic(text));
}

/** Stretches of the books read around a mention of the asked words. */
const HISTORY_PASSAGES = 6;

/**
 * Places inside the books where the asked words are mentioned, even in passing, found
 * through the books' word list. Places the given chapters already cover are left out.
 */
export async function findHistoryMentions(question: string, known: HistoryChapter[] = []): Promise<HistoryChapter[]> {
  const forms = new Map<number, string[]>();
  for (const term of buildQueryTerms(withoutOrigin(question))) if (term.original && term.text.length >= 3) forms.set(term.source, [...(forms.get(term.source) ?? []), term.text]);
  if (!forms.size) return [];
  const groups = Array.from(forms.values());
  // A kunya is listed whole in the books' word list ("ابو_لولوه"), apart from other uses of its second word.
  const words = normalizeArabic(question).split(" ");
  words.forEach((word, at) => {
    const next = words[at + 1] ?? "";
    if (/^[ولبف]?(ابو|ابي|ابا)$/.test(word) && next.length >= 3) groups.push([`ابو_${stem(next)}`]);
  });
  const passages = await findHistoryPassages(groups, HISTORY_PASSAGES + known.length);
  return passages.filter((p) => !known.some((c) => c.book.id === p.book.id && p.start + p.size > c.start && p.start < c.start + c.size)).slice(0, HISTORY_PASSAGES);
}

/**
 * Picks at most one chapter per book from those the search ranked best. For a question
 * about a person, a chapter named after that person (a biography) wins over a chapter
 * that only mentions the name, and the biography books come first.
 */
export function pickHistoryChapters(ranked: HistoryChapter[], limit = HISTORY_CHAPTERS, person = "", perBook = 1): HistoryChapter[] {
  const named = (chapter: HistoryChapter) => {
    const title = person ? normalizeArabic(chapter.title) : "";
    return person && title.startsWith(person) ? 0 : person && title.includes(person) ? 1 : 2;
  };
  const ordered = person ? [...ranked].sort((a, b) => named(a) - named(b) || BIOGRAPHY_FIRST.indexOf(a.book.id) - BIOGRAPHY_FIRST.indexOf(b.book.id)) : ranked;
  const taken = new Map<string, number>();
  const picked: HistoryChapter[] = [];
  for (const chapter of ordered) {
    const count = taken.get(chapter.book.id) ?? 0;
    if (count >= perBook) continue;
    taken.set(chapter.book.id, count + 1);
    picked.push(chapter);
  }
  return picked.slice(0, limit);
}

/** Chapters read to look inside their text when too few titles answer the question. */
const HISTORY_CANDIDATES = 10;
/** Chapters read when their titles and telling words already hold the whole question. */
const HISTORY_SURE = 6;

/**
 * Chapters likely to answer the question, best first: those whose title and telling words
 * hold everything asked about, then chapters holding half of it. The
 * caller reads them and keeps the ones whose own text does speak of the whole question.
 */
export async function findHistoryChapters(question: string): Promise<HistoryChapter[]> {
  if (!historyIndex) {
    const chapters = await loadHistoryChapters();
    if (!chapters.length) return [];
    const byId = new Map<string, HistoryChapter>();
    const items = chapters.map((chapter, i) => {
      byId.set(`h${i}`, chapter);
      // The title is the first line, so a match in it outranks a match in the chapter's own words.
      return indexEntry({ id: `h${i}`, label: "", text: chapter.keywords ? `${chapter.title}\n${chapter.keywords}` : chapter.title });
    });
    historyIndex = { items, byId };
  }
  const { byId } = historyIndex;
  const search = (asked: string, coverage = 1) => searchCorpus(asked, historyIndex?.items ?? [], 200, coverage).flatMap((entry) => byId.get(entry.id) ?? []);
  const normalized = normalizeArabic(question);
  let ranked = search(question);
  // Chapter titles seldom carry a name of origin ("صلاح الدين الأيوبي"): look without it too.
  const shorter = normalized.split(" ").filter((word) => !isOrigin(word)).join(" ");
  if (shorter !== normalized) ranked = [...ranked, ...search(shorter).filter((chapter) => !ranked.includes(chapter))];
  const person = personOf(question);
  const sure = pickHistoryChapters(ranked, HISTORY_SURE, person, 2);
  // Among chapters holding part of the question, those holding its rarest word come first ("طارق" before "زياد").
  const items = historyIndex.items;
  const rarest = buildQueryTerms(question).filter((term) => term.original && term.text.length >= 3)
    .map((term) => ({ text: term.text, found: items.reduce((n, item) => n + ((item.words ?? "").includes(` ${term.text}`) ? 1 : 0), 0) }))
    .filter((term) => term.found > 0).sort((a, b) => a.found - b.found)[0]?.text;
  const holdsRarest = new Set(rarest ? items.filter((item) => (item.words ?? "").includes(` ${rarest}`)).map((item) => byId.get(item.entry.id)) : []);
  const partial = search(question, 0.5).filter((chapter) => !sure.includes(chapter));
  const maybe = pickHistoryChapters([...partial.filter((c) => holdsRarest.has(c)), ...partial.filter((c) => !holdsRarest.has(c))], HISTORY_CANDIDATES - sure.length, person, 3);
  return [...sure, ...maybe];
}

const VERSES_IN_ANSWER = 4;
/** Verses whose books are opened online; the rest are answered from the app's own tafsir. */
const VERSES_WITH_BOOKS = 3;

const RULING_NOTE = "> هذه نقول من المراجع وليست فتوى شخصية؛ فاعرض مسألتك بعينها على أهل العلم.";
/** Puts a note at the end of the answer's first part, which is the part shown open. */
const withNote = (answer: string, note: string) => {
  const next = answer.indexOf("\n### ", 4);
  return note ? (next === -1 ? `${answer}\n\n${note}` : `${answer.slice(0, next).trimEnd()}\n\n${note}\n${answer.slice(next)}`) : answer;
};

/**
 * Answers a question: first what the question-and-answer books say about it, then the
 * Quran, tafsir, hadith and history books. A word typed with a slip is read as intended.
 */
export async function askIlluminated(question: string, language: AppLanguage = questionLanguage(question)): Promise<IlluminatedAnswer> {
  const typed = question.trim();
  if (typed.length < 3) {
    return { ok: false, error: "اكتب سؤالًا من ثلاثة أحرف على الأقل." };
  }
  const target = tafsirTarget(typed);
  if (target || /(?:تفسير|فسر|اشرح|معنى|شرح|tafsir|explain)/i.test(typed)) {
    const index = await loadIndex().catch(() => null);
    const resolved = tafsirTarget(typed, index?.quran.map(item => item.entry) ?? []);
    if (resolved) return answerTafsir(typed, resolved, index?.quran.map(item => item.entry) ?? [], language);
  }
  if (language === "ar") {
    const details = await loadDetailsBook().then(book => answerDetails(typed, book)).catch(() => null);
    if (details) return details;
  }
  // Counts of the Quran itself (verses, letters, surahs...) are facts no verse states: answer them directly.
  const fact = quranFacts(typed);
  if (fact) return { ok: true, answer: fact, references: [] };
  if (language !== "ar") return askReferences(typed, language);
  const bank = await loadBank().catch(() => null);
  let asked = typed;
  if (bank) {
    const index = await loadIndex().catch(() => null);
    const inTexts = (word: string) => !!index && [...index.quran, ...index.bundled].some((item) => (item.words ?? "").includes(` ${stem(word)} `));
    asked = correctSpelling(typed, bank, inTexts);
    const corrected = asked !== typed ? quranFacts(asked) : null;
    if (corrected) return { ok: true, answer: corrected, references: [] };
  }
  const note = asked !== typed ? `> قرأتُ سؤالك هكذا: «${asked}».` : "";
  const { kind } = understandQuestion(normalizeArabic(asked));
  const [fromBank, fromBooks] = await Promise.all([
    bank ? answerFromBank(asked, bank.entries, kind).catch(() => null) : null,
    askReferences(asked, language),
  ]);
  if (!fromBank) return fromBooks.ok ? { ...fromBooks, answer: withNote(fromBooks.answer, note) } : fromBooks;
  const parts: string[] = [];
  if (fromBank.direct) parts.push(withNote(`### خلاصة الجواب\n\n**الجواب المباشر:**\n\n${fromBank.direct}`, note));
  if (fromBooks.ok) parts.push(fromBank.direct ? fromBooks.answer.replace("### خلاصة الجواب", "### من القرآن والسنة وكتب أهل العلم") : withNote(fromBooks.answer, note));
  if (fromBank.related) parts.push(`### ${parts.length ? "من كتب الأسئلة والأجوبة" : "خلاصة الجواب"}\n\n${fromBank.related}${parts.length ? "" : note ? `\n\n${note}` : ""}`);
  if (kind === "ruling" && !parts.some((part) => part.includes(RULING_NOTE))) parts.push(RULING_NOTE);
  return { ok: true, answer: parts.join("\n\n"), references: [...fromBank.references, ...(fromBooks.ok ? fromBooks.references : [])], ...(fromBooks.ok && fromBooks.offline ? { offline: true } : {}) };
}

/** The Quran, tafsir, hadith and history books' answer to a question. */
async function askReferences(question: string, language: AppLanguage): Promise<IlluminatedAnswer> {
  const trimmed = question.trim();
  try {
    const { kind } = understandQuestion(normalizeArabic(trimmed));
    const openHistory = language === "ar" && HISTORY_KINDS.includes(kind);
    const [index, online, titled] = await Promise.all([
      loadIndex(),
      onlineHadith().catch(() => []),
      openHistory ? findHistoryChapters(trimmed).catch(() => []) : [],
    ]);
    // Beyond chapters named after the question: the places where the books mention it in passing.
    const chapters = openHistory ? [...titled, ...(await findHistoryMentions(trimmed, titled).catch(() => []))] : titled;
    const core = withoutOrigin(trimmed);
    let verses = searchCorpus(trimmed, index.quran, VERSES_IN_ANSWER, 0.85);
    // A verse that speaks of the whole question leads the answer; otherwise the history books may.
    const verseCoversAll = coversEveryWord(trimmed, index.quran);
    const person = personOf(trimmed);
    // A hadith is quoted only when it covers the question, not for one shared word.
    const hadithPool = [...online, ...index.bundled];
    let hadith = searchCorpus(trimmed, hadithPool, kind === "ruling" || kind === "virtue" || kind === "how" ? 3 : 2, 0.75);
    if (!verses.length && !hadith.length && !chapters.length) {
      return { ok: false, error: "لم أجد نصًا مطابقًا في القرآن والتفسير الموثق. جرّب إعادة صياغة السؤال بكلمات أوضح." };
    }
    if (language !== "ar") {
      const matches = [...verses, ...hadith];
      const localized = await Promise.all(matches.map((m) => localizeReference(m, language)));
      const answer = `Here are the closest reference texts from the Quran and tafsir:\n\n${localized.map((m) => `### ${m.label}\n${m.text.trim()}`).join("\n\n---\n\n")}`;
      return { ok: true, answer, references: matches };
    }
    const wanted = verses.slice(0, VERSES_WITH_BOOKS).flatMap((verse) => booksFor(kind).map((book) => ({ book, verse })));
    const [excerpts, history, historyReached] = await Promise.all([
      Promise.all(wanted.map(async ({ book, verse }): Promise<BookExcerpt> => {
        const [, surah, ayah] = /^q(\d+):(\d+)$/.exec(verse.id) ?? [];
        const text = surah && ayah ? await loadReferenceText(book.edition, Number(surah), Number(ayah)) : "";
        return { book, verse, parts: pickExcerpts(text, trimmed, book.id === "saadi" ? 2 : 3) };
      })),
      Promise.all(chapters.map(async (chapter) => {
        let text = await readHistoryChapter(chapter);
        if (asksAboutDeath(normalizeArabic(trimmed))) {
          let direct = directAnswer(trimmed, [{ text, source: "chapter", label: chapter.title }], 4);
          // A chronological chapter may begin with other events before its death notice.
          // Read one more bounded range, not the whole book, when the title names this event.
          const remaining = (chapter.end ?? chapter.start + chapter.size) - chapter.start - chapter.size;
          if (!direct.length && remaining > 0 && mentionsTogether(core, chapter.title, "") >= 1000) {
            text = await readHistoryChapter({ ...chapter, start: chapter.start + chapter.size, size: Math.min(24000, remaining), passage: true });
            direct = directAnswer(trimmed, [{ text, source: "chapter", label: chapter.title }], 4);
          }
          return { book: chapter.book, chapter: chapter.title, parts: direct.map(d => d.text), score: direct.length ? 100 + mentionsTogether(core, chapter.title, text) : 0, read: !!text };
        }
        // A chapter is quoted only when its own text speaks of everything the question asks about.
        let score = text ? mentionsTogether(core, chapter.title, text) : 0;
        // "Who is" is answered only by a chapter that names the person in full, not one with a namesake.
        if (score && person.includes(" ")) score = namesPerson(`${chapter.title} ${text}`, person) ? Math.floor(score / 100) + 1 : 0;
        return { book: chapter.book, chapter: chapter.title, parts: score ? pickExcerpts(text, trimmed, 3, 600) : [], score, read: !!text };
      })).then((list) => {
        // The chapter named after the question leads; the candidates' own order (biographies first) settles ties.
        const answering = list.filter((h) => h.parts.length).sort((a, b) => b.score - a.score);
        // One book is quoted once, in its best place.
        const once = answering.filter((h, i) => answering.findIndex((other) => other.book.id === h.book.id) === i);
        return { reached: !list.length || list.some((h) => h.read), found: once.slice(0, HISTORY_CHAPTERS).map(({ book, chapter, parts }): HistoryExcerpt => ({ book, chapter, parts })) };
      }),
    ]).then(([e, h]) => [e, h.found, h.reached] as const);
    let reached = excerpts.filter((e) => e.parts.length);
    if (history.length && !verseCoversAll) {
      // Verses that share only a word with the question would mislead; the history books answer it.
      verses = [];
      reached = [];
    }
    if (person && !history.length && !verseCoversAll) {
      // Asked who someone is: a verse sharing one word with the name is not an answer.
      verses = [];
      reached = [];
    }
    if (!verses.length && !hadith.length && !history.length) {
      return { ok: false, error: historyReached
        ? "لم أجد لهذا السؤال ذكرًا واضحًا في القرآن والحديث وكتب السيرة والتاريخ التي بين يديّ. جرّب كتابة الاسم كاملًا أو بصيغة أخرى."
        : "تعذّر الوصول إلى كتب السيرة والتاريخ الآن. تأكد من اتصالك بالإنترنت ثم أعد المحاولة." };
    }
    const references: CorpusEntry[] = [
      ...verses,
      ...reached.map((e) => ({ id: `${e.book.id}:${e.verse.id.slice(1)}`, label: `${e.book.title} — ${shortLabel(e.verse.label)}`, text: e.parts.join("\n\n…\n\n") })),
      ...history.map((h, i) => ({ id: `history:${h.book.id}:${i}`, label: h.chapter ? `${h.book.title} — ${h.chapter}` : h.book.title, text: h.parts.join("\n\n…\n\n") })),
      ...hadith,
    ];
    const answer = composeAnswer(trimmed, verses, reached, hadith, kind, history);
    if (!answer) return { ok: false, error: "لم أجد في المراجع المتاحة جوابًا صريحًا عن سؤالك المحدد، ولن أعرض نصوصًا عن موضوع قريب بدلًا منه. وضّح المقصود أو أضف تفاصيل السؤال." };
    const cited = references.filter(reference => answer.includes(`[${reference.id}]`));
    return { ok: true, answer, references: cited, ...(typeof navigator !== "undefined" && !navigator.onLine ? { offline: true } : {}) };
  } catch {
    return { ok: false, error: "تعذر البحث في النصوص الموثقة داخل التطبيق. حاول مرة أخرى." };
  }
}
