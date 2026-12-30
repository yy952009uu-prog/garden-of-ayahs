import { normalizeArabic, REFERENCE_BOOKS, type CorpusEntry, type IlluminatedAnswer } from './ask-illuminated';
import { namedSurah } from './quran-details';
import { loadTafsirAyah, TAFSIR_EDITION } from './tafsir-online';
import { LANGUAGE_INFO, type AppLanguage } from './language';
import surahs from '@/quran/data/surah-meta.json';

type VerseTarget = { surah: number; ayah: number; end: number };
export type TafsirTarget = VerseTarget | { error: string } | null;
const digits = (text: string) => text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0)-0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0)-0x6f0));
export function tafsirTarget(question: string, verses: CorpusEntry[] = []): TafsirTarget {
  const raw = digits(question);
  const norm = normalizeArabic(raw);
  const explicit = /(تفسير|فسر|اشرح|شرح|معني|المقصود|مراد)/.test(norm) || /\b(tafsir|explain|meaning|interpretation)\b/i.test(raw);
  if (!explicit) return null;
  const pair = /(\d+)\s*[:：]\s*(\d+)(?:\s*[-–]\s*(\d+))?/.exec(raw);
  let surah = pair ? Number(pair[1]) : namedSurah(question);
  const numberedSurah = /(?:سوره|surah)\s*(\d+)/i.exec(norm);
  surah ??= numberedSurah ? Number(numberedSurah[1]) : undefined;
  const ayahMatch = /(?:الايه|ايه|الايات|ايات|ayah|verse)\s*(?:رقم\s*)?(\d+)(?:\s*(?:الي|حتي|to|[-–])\s*(\d+))?/i.exec(norm);
  let ayah = pair ? Number(pair[2]) : ayahMatch ? Number(ayahMatch[1]) : /ايه الكرسي/.test(norm) ? 255 : undefined;
  let end = pair?.[3] ? Number(pair[3]) : ayahMatch?.[2] ? Number(ayahMatch[2]) : ayah;
  if (!ayah) {
    const quoted = /[﴿«"“](.+?)[﴾»"”]/.exec(raw)?.[1] ?? raw.replace(/^.*?(?:قوله تعالي|قوله تعالى|قول الله|تفسير قوله|تفسير آية|تفسير الاية|تفسير الآية|فسر|اشرح)\s*/,'');
    const phrase = normalizeArabic(quoted).replace(/^(تفسير|فسر|اشرح|شرح|معني) /, '').trim();
    if (phrase.split(' ').length >= 3) {
      const hits = verses.filter(v => /^q\d+:\d+$/.test(v.id) && normalizeArabic((v.text.split('\n')[0] ?? '').replace(/ٰ/g,'ا')).includes(phrase));
      if (hits.length === 1) {
        const match = /^q(\d+):(\d+)$/.exec(hits[0]!.id)!;
        surah = Number(match[1]); ayah = Number(match[2]); end = ayah;
      }
    }
  }
  if (surah && ayah && end) {
    const meta = surahs.find(s => s.number === surah);
    if (!meta || ayah<1 || end<ayah || end>meta.numberOfAyahs) return { error:'رقم السورة أو الآية غير صحيح. اكتب مثلًا: تفسير الآية 255 من سورة البقرة.' };
    if (end-ayah >= 5) return { error:'اطلب تفسير خمس آيات متتابعة كحد أقصى في السؤال الواحد، مع ذكر السورة وأرقام الآيات.' };
    return { surah, ayah, end };
  }
  // Ordinary meaning questions about other subjects remain on the existing path.
  if (/(ايه|ايات|سوره|قوله|قول الله|تفسير)/.test(norm) || /\b(ayah|verse|surah|tafsir)\b/i.test(raw)) return { error:'حدّد السورة ورقم الآية، أو اكتب نص الآية بين علامتي اقتباس. مثال: تفسير البقرة 2:255.' };
  return null;
}
async function boundedTafsir(edition: string, surah: number, ayah: number): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([loadTafsirAyah(edition, surah, ayah).catch(() => ''), new Promise<string>(resolve => { timer=setTimeout(() => resolve(''),12000); })]);
  } finally { if (timer) clearTimeout(timer); }
}
export async function answerTafsir(question: string, target: Exclude<TafsirTarget,null>, verses: CorpusEntry[], language: AppLanguage): Promise<IlluminatedAnswer> {
  if ('error' in target) return {ok:false,error:target.error};
  const primary = {id:'muyassar',edition:TAFSIR_EDITION.ar,title:'التفسير الميسّر'};
  const named = REFERENCE_BOOKS.filter(b => normalizeArabic(question).includes(normalizeArabic(b.title).replace(/^تفسير /,'')) || normalizeArabic(question).includes(normalizeArabic(b.title).split(' ').at(-1)!));
  const books = language === 'ar' ? (named.length ? named : [primary,...REFERENCE_BOOKS]) : [{id:'localized',edition:LANGUAGE_INFO[language].tafsir,title:LANGUAGE_INFO[language].tafsirLabel}];
  const references = (await Promise.all(Array.from({length:target.end-target.ayah+1},(_,i) => target.ayah+i).flatMap(ayah => books.map(async book => {
    const text = await boundedTafsir(book.edition,target.surah,ayah);
    return text ? {id:book.id==='localized' ? `tafsir:${book.edition}:${target.surah}:${ayah}` : `${book.id}:${target.surah}:${ayah}`,label:`${book.title} — ${target.surah}:${ayah}`,text} : null;
  })))).filter((r): r is CorpusEntry => r !== null);
  if (!references.length) return {ok:false,error:'تعذّر الوصول إلى مصادر التفسير الآن. تأكد من اتصالك بالإنترنت ثم أعد السؤال؛ لن أستبدل تفسير الآية بنص عن موضوع آخر.'};
  const quoted = verses.filter(v => { const m=/^q(\d+):(\d+)$/.exec(v.id); return m && Number(m[1])===target.surah && Number(m[2])>=target.ayah && Number(m[2])<=target.end; });
  const missing = (target.end-target.ayah+1)*books.length-references.length;
  return {ok:true,answer:`### ${language==='ar'?'تفسير الآيات':'Verse interpretation'}\n\n${quoted.map(v => `﴿${v.text.split('\n')[0]}﴾ [${v.id}]`).join('\n\n')}\n\n${references.map(r=>`### ${r.label}\n\n${r.text}\n\n[${r.id}]`).join('\n\n')}${missing?'\n\n> تعذّر تحميل بعض التفاسير؛ المعروض هو ما وصل من المصادر فقط.':''}\n\n### المصادر\n\n${references.map(r=>`- ${r.label} [${r.id}]`).join('\n')}`,references:[...quoted,...references]};
}
