import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { answerDetails, type DetailsBook } from '@/quran/lib/quran-details';
import { tafsirTarget, answerTafsir } from '@/quran/lib/illuminated-tafsir';
import { referenceUrl, askIlluminated } from '@/quran/lib/ask-illuminated';
const book = JSON.parse(readFileSync('public/data/quran-details/book.json','utf8')) as DetailsBook;
afterEach(() => vi.unstubAllGlobals());
describe('uploaded Quran Details book', () => {
  it('retains all 114 surahs including headings pasted into a single line', () => {
    expect(book.chapters.filter(c=>c.surah).map(c=>c.surah)).toEqual(Array.from({length:114},(_,i)=>i+1));
    expect(book.chapters.find(c=>c.surah===95)?.text).toContain('34');
    expect(book.chapters.some(c=>c.id==='prophets')).toBe(true);
    expect(book.chapters.some(c=>c.id==='revelation-table')).toBe(true);
  });
  it('answers word counts from the uploaded book with a citation', () => {
    const answer=answerDetails('كم عدد كلمات سورة الفاتحة',book);
    expect(answer?.ok && answer.answer).toContain('29 كلمة');
    expect(answer?.ok && answer.references[0]?.id).toBe('details:surah-1');
    expect(referenceUrl('details:surah-1')).toContain('/data/quran-details/book.json');
  });
  it('returns the stated cause of revelation, not another surah', () => {
    const answer=answerDetails('ما سبب نزول سورة الكوثر',book);
    expect(answer?.ok && answer.answer).toContain('العاص بن وائل');
    expect(answer?.ok && answer.answer).not.toContain('غار حراء');
  });
  it('keeps requests for verse tafsir out of the summary book',()=> {
    expect(answerDetails('تفسير الآية 255 من سورة البقرة',book)).toBeNull();
    expect(answerDetails('هل يجوز قراءة سورة البقرة بغير وضوء',book)).toBeNull();
  });
});
describe('explicit verse interpretation', () => {
  it('recognizes Arabic digits, name, chapter/verse and Ayat al-Kursi', () => {
    expect(tafsirTarget('تفسير الآية ٢٥٥ من سورة البقرة')).toEqual({surah:2,ayah:255,end:255});
    expect(tafsirTarget('تفسير البقرة 2:255')).toEqual({surah:2,ayah:255,end:255});
    expect(tafsirTarget('ما تفسير آية الكرسي')).toEqual({surah:2,ayah:255,end:255});
    expect(tafsirTarget('تفسير الآيات 1 إلى 3 من سورة الفاتحة')).toEqual({surah:1,ayah:1,end:3});
  });
  it('locates quoted verse text and requests clarification instead of guessing', () => {
    expect(tafsirTarget('فسر «قل هو الله احد»',[{id:'q112:1',label:'الإخلاص',text:'قُلْ هُوَ اللَّهُ أَحَدٌ\nشرح'}])).toEqual({surah:112,ayah:1,end:1});
    expect(tafsirTarget('تفسير الآية 999 من سورة البقرة')).toHaveProperty('error');
    expect(tafsirTarget('تفسير سورة البقرة')).toHaveProperty('error');
    expect(tafsirTarget('ما معنى الزكاة')).toBeNull();
  });
  it('uses the same Muyassar source as the written Quran and cites actual text', async () => {
    const fetcher=vi.fn(async (url: string) => url.includes('ar-tafsir-muyassar') ? Response.json({text:'الله لا معبود بحق سواه، الحي القيوم.'}) : Response.json({}, {status:404}));
    vi.stubGlobal('fetch',fetcher);
    const result=await answerTafsir('تفسير الآية 255 من سورة البقرة',{surah:2,ayah:255,end:255},[],'ar');
    expect(result.ok && result.answer).toContain('الله لا معبود بحق سواه');
    expect(result.ok && result.references.map(r=>r.id)).toEqual(['muyassar:2:255']);
    expect(referenceUrl('muyassar:2:255')).toContain('ar-tafsir-muyassar/2/255.json');
  });
  it('does not invent an answer when sources cannot be reached', async () => {
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json({}, {status:404})));
    const result=await answerTafsir('تفسير السعدي للآية 1 من سورة الفاتحة',{surah:1,ayah:1,end:1},[],'ar');
    expect(result.ok).toBe(false);
  });
  it('routes a book question through the actual answer entry point', async () => {
    vi.stubGlobal('fetch',vi.fn(async()=>Response.json(book)));
    const result=await askIlluminated('كم عدد كلمات سورة الفاتحة','ar');
    expect(result.ok && result.answer).toContain('29 كلمة');
  });
});
