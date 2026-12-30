"""Organize the owner-supplied book without correcting or dropping its text."""
from pathlib import Path
import re, json
root = Path(__file__).resolve().parents[1]
source = (root / 'public/data/quran-details/original.txt').read_text()
# Some surah headings were pasted together without line breaks.
organized = re.sub(r'(\d+\. سورة )', r'\n\n\1', source)
organized = re.sub(r'(?<!\n)(الترتيب في المصحف:|أسباب النزول:|القصص والمحاور:)', r'\n\n\1', organized)
headings = list(re.finditer(r'(?m)^\s*(\d+)\. (.+?)(?=\n|   |الترتيب في المصحف:)', organized))
chapters = [{'id': 'intro', 'title': 'البطاقة التعريفية والإحصائية للقرآن الكريم', 'text': organized[:headings[0].start()].strip()}]
for i, match in enumerate(headings):
    end = headings[i+1].start() if i+1 < len(headings) else len(organized)
    text = organized[match.end():end].strip()
    title = match[2].strip()
    surah = int(match[1]) if title.startswith('سورة ') else None
    # The prophet table was pasted after the last surah; keep it separate.
    marker = text.find('أولاً: قصص الأنبياء')
    extra = text[marker:] if marker >= 0 else ''
    if marker >= 0: text = text[:marker].strip()
    table = text.find('ترتيب النزول,اسم السورة')
    tail = text[table:] if table >= 0 else ''
    if table >= 0: text = text[:table].strip()
    chapters.append({'id': f'surah-{surah}' if surah else f'story-{match[1]}', 'title': title, 'text': text, **({'surah': surah} if surah else {})})
    if extra: chapters.append({'id': 'prophets', 'title': 'قصص الأنبياء والرسل ومواضعها', 'text': extra})
    if tail: chapters.append({'id': 'revelation-table', 'title': 'جدول ترتيب النزول كما ورد في الملف', 'text': tail})
(root / 'public/data/quran-details/book.json').write_text(json.dumps({'title': 'تفاصيل القرآن', 'chapters': chapters}, ensure_ascii=False, indent=2)+'\n')
print(f'Organized {len(chapters)} chapters; {sum("surah" in c for c in chapters)} surahs.')
