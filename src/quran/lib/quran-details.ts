import { normalizeArabic, searchCorpus, indexEntry, type CorpusEntry, type IlluminatedAnswer } from './ask-illuminated';
import surahs from '@/quran/data/surah-meta.json';
import { retrievalWording, understandQuestion } from './illuminated-question';

export const DETAILS_TITLE = 'تفاصيل القرآن';
export const DETAILS_URL = `${import.meta.env.BASE_URL}data/quran-details/book.json`;
export type DetailsChapter = { id: string; title: string; text: string; surah?: number };
export type DetailsBook = { title: string; chapters: DetailsChapter[] };
let cached: Promise<DetailsBook> | undefined;
export function loadDetailsBook(): Promise<DetailsBook> {
  cached ??= fetch(DETAILS_URL).then(async response => {
    if (!response.ok) throw new Error('تعذر تحميل كتاب تفاصيل القرآن.');
    return await response.json() as DetailsBook;
  }).catch(error => { cached = undefined; throw error; });
  return cached;
}

export function namedSurah(question: string): number | undefined {
  const padded = ` ${normalizeArabic(question)} `;
  const aliases: Record<string, number> = { 'ايه الكرسي': 2, 'ام الكتاب': 1, 'براءه': 9, 'بني اسراييل': 17, 'تبارك': 67, 'عم': 78, 'الانشراح': 94, 'تبت': 111 };
  const names = surahs.map(s => ({ number: s.number, name: normalizeArabic(s.name).replace(/^سوره /, '') })).sort((a,b) => b.name.length-a.name.length);
  return names.find(s => padded.includes(` سوره ${s.name} `) || (s.name.length > 1 && padded.includes(` ${s.name} `)))?.number
    ?? Object.entries(aliases).find(([name]) => padded.includes(` ${name} `))?.[1];
}
const fields: [RegExp, RegExp][] = [
  [/(كلمات|كلمه)/, /عدد الكلمات/], [/(حروف|حرف)/, /عدد الحروف/],
  [/(سبب|اسباب|لماذا|ليه)/, /(?:سبب|أسباب) النزول/],
  [/(ترتيب.*نزول|نزلت.*متي)/, /ترتيب النزول/],
  [/(قصه|قصص|محاور|موضوعات|تتكلم|تتحدث)/, /القصص|المحاور|الموضوعات/],
  [/(اسماء|اسماوها)/, /أسماؤها/], [/(ايات|ايه)/, /عدد الآيات/],
];
export function answerDetails(question: string, book: DetailsBook): IlluminatedAnswer | null {
  const norm = retrievalWording(understandQuestion(normalizeArabic(question)).search);
  // Verse explanation belongs to the tafsir path, never to this summary book.
  if (/(تفسير|فسر|اشرح|معني|شرح)/.test(norm) && /(ايه|الايات|قوله|قول الله)/.test(norm)) return null;
  if (/(حكم|يجوز|حرام|حلال|وضوء|صلاه|صيام)/.test(norm) && !/(موضوع|محاور|قصص)/.test(norm)) return null;
  const surah = namedSurah(question);
  let chosen = surah ? book.chapters.filter(c => c.surah === surah) : [];
  if (!chosen.length) {
    const entries = book.chapters.filter(c => !c.surah && c.id !== 'revelation-table').map(c => indexEntry({id: `details:${c.id}`, label: c.title, text: c.text}));
    chosen = searchCorpus(question, entries, 2, 0.85).map(e => book.chapters.find(c => e.id === `details:${c.id}`)!).filter(Boolean);
  }
  if (!chosen.length) return null;
  const wanted = fields.filter(([pattern]) => pattern.test(norm));
  const references: CorpusEntry[] = [];
  for (const chapter of chosen) {
    const paragraphs = chapter.text.split(/\n\s*\n/).filter(Boolean);
    const selected = new Set<string>();
    for (const [, pattern] of wanted) {
      const start = paragraphs.findIndex(p => pattern.test(p));
      if (start < 0) continue;
      selected.add(paragraphs[start]!);
      if (/(النزول|القصص|المحاور)/.test(pattern.source) && !/ترتيب/.test(pattern.source)) {
        for (let i=start+1;i<paragraphs.length;i++) {
          if (/^(?:النوع|عدد|الترتيب|أسماؤها|سبب النزول|أسباب النزول|القصص|المحاور|القصص والمحاور)/.test(paragraphs[i]!)) break;
          selected.add(paragraphs[i]!);
        }
      }
    }
    if (wanted.length && !selected.size) continue;
    references.push({ id: `details:${chapter.id}`, label: `${DETAILS_TITLE} — ${chapter.title}`, text: selected.size ? [...selected].join('\n\n') : chapter.text });
  }
  if (!references.length) return null;
  return { ok: true, answer: `### من كتاب تفاصيل القرآن\n\n${references.map(r => `**${r.label}**\n\n${r.text}\n\n[${r.id}]`).join('\n\n')}\n\n### المصادر\n\nالنص من الملف المرفق كما ورد، ولم يُصحَّح أو يُنسب إلى مفسّر. قد تتفاوت الإحصاءات وأقوال أسباب النزول؛ تُراجع في المراجع الأصلية.\n\n[فتح الكتاب المنظم](${DETAILS_URL})`, references, ...(typeof navigator !== "undefined" && !navigator.onLine ? {offline: true} : {}) };
}
