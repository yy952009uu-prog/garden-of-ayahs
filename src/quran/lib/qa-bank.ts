/**
 * The question-and-answer bank of the Illuminated Book: the owner's collections of
 * questions on the Quran, tafsir and fiqh (`public/data/qa`, built by
 * `scripts/build-qa-bank.py`). The app searches the list of questions, then opens the one
 * small file that holds the answer. Also reads a question typed with slips of the keyboard.
 */
import { buildQueryTerms, normalizeArabic, pickExcerpts, stem, wordsOf, type CorpusEntry } from "./ask-illuminated";
import { isSpokenWord, understandQuestion, type QuestionKind } from "./illuminated-question";
import { TOPICS } from "./illuminated-topics";

/** `f`: the sources that give rulings. `k`: the telling words of a prose passage, found beside its heading. */
type BankFile = { s: string[]; f?: number[]; t: string[]; q: string[]; k?: string[]; m: [number, number, number, number][] };
export type BankEntry = { id: number; question: string; source: string; sourceIndex: number; fiqh: boolean; section: string; file: number; at: number; words: string; ownWords?: string[][] };
export type Bank = { entries: BankEntry[]; vocabulary: Map<string, number>; stems: Set<string> };
/** `direct`: the stored question asks the same thing. Otherwise it only covers the subject. */
export type BankMatch = { entry: BankEntry; forward: number; reverse: number; direct: boolean };


export function readBank(file: BankFile): Bank {
  const vocabulary = new Map<string, number>();
  const stems = new Set<string>();
  const count = (text: string) => {
    for (const word of text.split(" ")) {
      if (word.length < 2) continue;
      vocabulary.set(word, (vocabulary.get(word) ?? 0) + 1);
      stems.add(stem(word));
    }
  };
  const fiqh = new Set(file.f ?? [2, 3]);
  const entries = file.q.map((question, id): BankEntry => {
    const [sourceIndex = 0, sectionIndex = 0, chunk = 0, at = 0] = file.m[id] ?? [];
    const section = file.t[sectionIndex] ?? "";
    const norm = normalizeArabic(question);
    count(norm);
    return { id, question, source: file.s[sourceIndex] ?? "", sourceIndex, fiqh: fiqh.has(sourceIndex), section, file: chunk, at, words: wordsOf(normalizeArabic(`${question} ${section} ${file.k?.[id] ?? ""}`)) };
  });
  for (const section of file.t) count(normalizeArabic(section));
  // The subject list is trusted vocabulary too.
  for (const topic of TOPICS) for (const word of topic.ar) { vocabulary.set(word, (vocabulary.get(word) ?? 0) + 3); stems.add(word); }
  return { entries, vocabulary, stems };
}

let bank: Promise<Bank> | null = null;
export function loadBank(): Promise<Bank> {
  bank ??= fetch(`${import.meta.env.BASE_URL}data/qa/index.json`).then(async (response) => {
    if (!response.ok) throw new Error("bank unavailable");
    return readBank((await response.json()) as BankFile);
  }).catch((error: unknown) => {
    bank = null;
    throw error;
  });
  return bank;
}

const answerFiles = new Map<number, Promise<string[]>>();
export async function readBankAnswer(entry: BankEntry): Promise<string> {
  let file = answerFiles.get(entry.file);
  if (!file) {
    file = fetch(`${import.meta.env.BASE_URL}data/qa/a-${entry.file}.json`).then(async (response) => (response.ok ? ((await response.json()) as string[]) : Promise.reject(new Error("answers unavailable"))));
    answerFiles.set(entry.file, file);
    file.catch(() => answerFiles.delete(entry.file));
  }
  return (await file)[entry.at] ?? "";
}

/** The question's own words, each with its other forms (verb forms, a name of origin). */
function wordGroups(question: string): string[][] {
  const forms = new Map<number, string[]>();
  for (const term of buildQueryTerms(question)) if (term.original) forms.set(term.source, [...(forms.get(term.source) ?? []), term.text]);
  return Array.from(forms.values());
}

/** Share of the word groups that `words` holds, as a whole word or the start of one. */
function share(groups: string[][], words: string): number {
  if (!groups.length) return 0;
  const found = groups.filter((group) => group.some((form) => words.includes(` ${form} `) || (form.length >= 3 && words.includes(` ${form}`)))).length;
  return found / groups.length;
}

/**
 * Stored questions that answer the question, best first. A stored question is a direct
 * answer when it holds every word asked about and asks about little else; one that only
 * holds every word (a long question covering many points) is kept as a related passage.
 */
export function matchBank(question: string, entries: BankEntry[], limit = 3, kind: QuestionKind = understandQuestion(normalizeArabic(question)).kind): BankMatch[] {
  const groups = wordGroups(question);
  if (!groups.length) return [];
  const asked = wordsOf(understandQuestion(normalizeArabic(question)).search);
  const found: BankMatch[] = [];
  for (const entry of entries) {
    const forward = share(groups, entry.words);
    if (forward < 0.66) continue;
    entry.ownWords ??= wordGroups(entry.question);
    const reverse = share(entry.ownWords, asked);
    const direct = (forward === 1 && reverse >= 0.5) || (groups.length >= 3 && reverse >= 0.6);
    // A long fiqh question that mentions the words of a history question is not about it.
    const related = forward === 1 && groups.length >= 2 && (!entry.fiqh || kind !== "story");
    if (direct || related) found.push({ entry, forward, reverse, direct });
  }
  found.sort((a, b) => Number(b.direct) - Number(a.direct) || b.forward + b.reverse - (a.forward + a.reverse) || a.entry.question.length - b.entry.question.length);
  const seen = new Set<string>();
  return found.filter((match) => {
    const key = normalizeArabic(match.entry.question);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limit);
}

/** Edits (a letter changed, dropped, added, or two swapped) between two words, stopping past `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let cost = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, (before[j - 2] ?? 0) + 1);
      current[j] = cost;
      least = Math.min(least, cost);
    }
    if (least > max) return max + 1;
    before = previous;
    previous = current;
  }
  return previous[b.length] ?? max + 1;
}

const NAME_PARTS = new Set(["بن", "ابن", "ابو", "ابي", "ابا", "ام", "عبد", "بنت"]);
/** A word must appear this often in the bank to be offered as the intended word. */
const TRUSTED_COUNT = 3;

/**
 * Rewrites the words of a question that no reference knows (a slipped key, a doubled or
 * missing letter, "صلااااة") as the nearest known word. Known words, names and short words
 * are never touched. `isKnown` tells whether the app's other texts hold the word.
 */
export function correctSpelling(question: string, known: Pick<Bank, "vocabulary" | "stems">, isKnown: (word: string) => boolean = () => false): string {
  const tokens = question.split(/(\s+)/);
  const plain = tokens.map((token) => normalizeArabic(token));
  return tokens.map((token, i) => {
    const word = plain[i] ?? "";
    if (word.length < 4 || word.includes(" ") || /[0-9]/.test(word)) return token;
    const fine = (w: string) => known.vocabulary.has(w) || known.stems.has(stem(w)) || isSpokenWord(w) || isKnown(w);
    if (fine(word)) return token;
    // Part of a name ("فلان بن فلان") is left as written.
    if (NAME_PARTS.has(plain[i - 2] ?? "") || NAME_PARTS.has(plain[i + 2] ?? "")) return token;
    const squeezed = word.replace(/(.)\1{2,}/g, "$1");
    if (squeezed !== word && fine(squeezed)) return squeezed;
    const reach = squeezed.length >= 8 ? 2 : 1;
    let best = "";
    let bestDistance = reach + 1;
    let bestCount = 0;
    for (const [candidate, count] of known.vocabulary) {
      if (count < TRUSTED_COUNT || Math.abs(candidate.length - squeezed.length) > reach) continue;
      const distance = editDistance(squeezed, candidate, reach);
      if (distance < bestDistance || (distance === bestDistance && count > bestCount)) {
        best = candidate;
        bestDistance = distance;
        bestCount = count;
      }
    }
    return best && bestDistance <= reach ? best : token;
  }).join("");
}

const LONG_ANSWER = 900;
const KEPT_REFERENCE = 6000;
const label = (entry: BankEntry) => (entry.section ? `${entry.source} — ${entry.section}` : entry.source);
const shorten = (text: string, most: number) => (text.length > most ? `${text.slice(0, most).trim()}…` : text);

export type BankAnswer = { direct: string; related: string; references: CorpusEntry[] };

/** The bank's part of an answer: the direct answer in its own words, then related passages, each with its book. */
export async function answerFromBank(question: string, entries: BankEntry[], kind?: QuestionKind): Promise<BankAnswer | null> {
  const matches = matchBank(question, entries, 3, kind);
  if (!matches.length) return null;
  const read = (await Promise.all(matches.map(async (match) => ({ match, text: (await readBankAnswer(match.entry).catch(() => "")).trim() })))).filter((item) => item.text);
  if (!read.length) return null;
  const quote = (text: string) => (text.length > LONG_ANSWER ? pickExcerpts(text, question, 3, 500).join("\n\n…\n\n") : text);
  const block = ({ match, text }: (typeof read)[number]) => `**«${shorten(match.entry.question, 220)}»**\n\n${quote(text)} *(${label(match.entry)})* [qa:${match.entry.id}]`;
  const direct = read.filter((item) => item.match.direct);
  const related = read.filter((item) => !item.match.direct);
  return {
    direct: direct.map(block).join("\n\n"),
    related: related.map(block).join("\n\n"),
    references: read.map(({ match, text }) => ({ id: `qa:${match.entry.id}`, label: label(match.entry), text: `${match.entry.question}\n\n${shorten(text, KEPT_REFERENCE)}` })),
  };
}
