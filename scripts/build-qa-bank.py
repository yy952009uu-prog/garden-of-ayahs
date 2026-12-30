"""
Builds the question-and-answer bank of the Illuminated Book from the owner's files.

Usage: python3 scripts/build-qa-bank.py <folder>
The folder holds:
  quran/*.txt   question banks ("س1: … / ج1: …" or "121. س: … / ج: …") and the Quran information sheet
  fiqh/NN.txt   the seven parts of «الأسئلة والأجوبة الفقهية» (catdoc -d utf-8 -w NN.doc)
  books/shamila.txt  the first part of the fiqh question bank ("N. السؤال: … / الإجابة: …")
  books/ten.txt      «موسوعة المسابقات» ("س N : … / ج N : …" under subject headings)
  books/kuwait.txt   part one of the Kuwaiti fiqh encyclopedia (machine-read prose, footnotes under a rule)
  books/history.txt  the history encyclopedia, tesseract pages separated by form feeds;
  books/history-digits.txt  another reading of it whose numbers came out better

Prose books become passages under their headings, found by the heading and by the passage's
telling words ("k" in the index). Quoted verses are replaced by the bundled Quran text.

Output (public/data/qa): index.json holds every question with its source and chapter, and
a-<n>.json files hold the answers, so the app searches the small list and opens one answers file.
"""
import argparse, collections, glob, json, os, re, sys

cli = argparse.ArgumentParser()
cli.add_argument("folder")
cli.add_argument("--existing-dir", default="public/data/qa")
cli.add_argument("--output-dir", default="public/data/qa")
args = cli.parse_args()
SRC = args.folder
OUT = args.output_dir
CHUNK_BYTES = 350_000

MARKS = re.compile("[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\uFEFF]")
def normalize(text):
    text = MARKS.sub("", text)
    text = re.sub("[أإآٱ]", "ا", text).replace("ة", "ه")
    text = re.sub("[ىئ]", "ي", text).replace("ؤ", "و")
    return re.sub(r"\s+", " ", re.sub("[^\u0621-\u064A0-9\\s]", " ", text)).strip()

SOURCES = [
    ("quran-qa", "بنك الأسئلة والأجوبة في القرآن الكريم والتفسير"),
    ("quran-info", "الموسوعة الشاملة في معلومات وعلوم القرآن الكريم"),
    ("fiqh-qa", "الموسوعة الشاملة في الفقه والشريعة الإسلامية"),
    ("salman", "الأسئلة والأجوبة الفقهية المقرونة بالأدلة الشرعية — عبد العزيز السلمان"),
    ("contest", "موسوعة المسابقات: عشرة آلاف سؤال وجواب"),
    ("kuwait", "الموسوعة الفقهية الكويتية — الجزء الأول (نص مقروء آليًا)"),
    ("history", "الموسوعة الميسرة في التاريخ الإسلامي — تقديم د. راغب السرجاني (نص مقروء آليًا، تُراجع أرقامه)"),
]
items = []  # (source index, section, question, answer)

RULE = re.compile(r"^\s*[-=]{8,}\s*$")
Q_LINE = re.compile(r"^\s*(?:س\s*\d+\s*[:：]|\d+\s*[.\-]\s*س\s*[:：])\s*(.*)$")
A_LINE = re.compile(r"^\s*ج\s*\d*\s*[:：]\s*(.*)$")
RANGE = re.compile(r"\s*\(\s*\d+\s*[-–]\s*\d+\s*\)\s*$")
ORDINAL = re.compile(r"^(?:القسم|الباب|الفصل|الجزء)?\s*(?:ال)?(?:أول|اول|ثاني|ثالث|رابع|خامس|سادس|سابع|ثامن|تاسع|عاشر|حادي عشر|ثاني عشر)[اًىةي]*\s*(?:عشر)?\s*[:：]\s*")

def section_title(line):
    return ORDINAL.sub("", RANGE.sub("", line.strip())).strip(" :-")

def parse_bank(path, source):
    lines = open(path, encoding="utf-8").read().split("\n")
    section, question, answer, mode, after_rule, in_title = "", None, None, None, False, False
    def flush():
        nonlocal question, answer
        if question and answer:
            items.append((source, section, " ".join(question.split()), "\n".join(l.strip() for l in answer.strip().split("\n"))))
        question = answer = None
    for at, line in enumerate(lines):
        if RULE.match(line):
            if line.strip().startswith("="): in_title = not in_title
            after_rule, mode = True, None
            continue
        after_rule = after_rule or (at + 1 < len(lines) and bool(RULE.match(lines[at + 1])) and not lines[at + 1].strip().startswith("="))
        q, a = Q_LINE.match(line), A_LINE.match(line)
        if q:
            flush(); question, mode = q.group(1), "q"
        elif a and question is not None:
            answer, mode = a.group(1), "a"
        elif not line.strip():
            mode = None if mode == "q" else mode
            if mode == "a": flush(); mode = None
        elif after_rule and not in_title and mode is None:
            flush(); section = section_title(line)
        elif mode == "q": question += " " + line.strip()
        elif mode == "a": answer += "\n" + line.strip()
        after_rule = False
    flush()

def parse_info(path, source):
    """The information sheet: every bullet is one entry under its heading."""
    lines = open(path, encoding="utf-8").read().split("\n")
    section, sub, in_title = "", "", False
    for line in lines:
        if RULE.match(line):
            if line.strip().startswith("="): in_title = not in_title
            continue
        text = line.strip()
        if not text or in_title: continue
        bullet = re.match(r"^(?:\*|-|\d+\.)\s+(.*)$", text)
        if not bullet:
            section, sub = section_title(text), ""
            continue
        body = bullet.group(1).strip()
        if body.endswith(":"):
            sub = body.strip(" :"); continue
        # Word-count "symmetries" are popular but do not hold when counted; the app answers counts itself.
        if re.search(r"ذُ?كرت كلمة .* مرة", body): continue
        head = body.split(":")[0] if ":" in body and len(body.split(":")[0]) <= 70 else body
        where = " — ".join(p for p in (section, sub) if p)
        items.append((source, where, re.sub(r'["«»]', "", head).strip(), body))

PROPHET = re.compile(r"(النبي|رسول الله|رسوله|نبينا|نبيه|محمد|المصطفى)\s*$")

def clean_line(line):
    """catdoc turns the book's verse brackets and its ﷺ / رضي الله عنه signs into a bare "("."""
    out, open_verse, i = [], False, 0
    while i < len(line):
        ch = line[i]
        if ch != "(":
            out.append(ch); i += 1; continue
        nxt = line[i + 1] if i + 1 < len(line) else ""
        if open_verse:
            out.append("﴾"); open_verse = False
        elif re.match("[\u0621-\u064A]", nxt):
            rest = line[i + 1:]
            close, paren = rest.find("("), rest.find(")")
            if paren != -1 and (close == -1 or paren < close): out.append("(")
            elif close != -1: out.append("﴿"); open_verse = True
        elif PROPHET.search("".join(out)):
            out.append(" ﷺ")
        i += 1
    return re.sub(r" +", " ", "".join(out)).replace(" :", ":").replace(" ،", "،")

def clean_salman(text):
    text = re.sub(r"- PAGE\s+\d+ -", "", text)
    return "\n".join(clean_line(line) for line in text.split("\n"))

HEADING = re.compile(r"^\s*(?:\(\s*\d+\s*\)|\d+\s*[-–])\s*(\S.{2,120})$")
SALMAN_Q = re.compile(r"^\s*س\s*\d+\s*[:：]\s*(.+)$")

def parse_salman(path, source, part):
    lines = clean_salman(open(path, encoding="utf-8", errors="ignore").read()).split("\n")
    section, question, answer = "", None, None
    def flush():
        nonlocal question, answer
        if question and answer and answer.strip():
            body = re.sub(r"\n{3,}", "\n\n", "\n".join(l.strip() for l in answer.strip().split("\n")))
            items.append((source, f"الجزء {part}" + (f" — {section}" if section else ""), " ".join(question.split()), body))
        question = answer = None
    for line in lines:
        if re.match(r"^\s*(الفهرس|فهرس|المحتويات)", line) and question is None and len(items) > 0: break
        q = SALMAN_Q.match(line)
        if q:
            flush(); question = q.group(1); continue
        a = A_LINE.match(line)
        if a and question is not None and answer is None:
            answer = a.group(1); continue
        head = HEADING.match(line)
        if head and len(line.strip()) < 110 and not line.strip().endswith((".", "،")) and "\t" not in line:
            flush(); section = head.group(1).strip(" .:"); continue
        if re.search(r"\t\d+\s*$", line):  # a line of the table of contents
            flush(); continue
        if answer is not None: answer += "\n" + line
        elif question is not None: question += " " + line.strip()
    flush()

PROSE = (5, 6)   # books of running text, cut into passages
FIQH = [2, 3, 5]  # sources that give rulings
PASSAGE = 1800
PAGE = re.compile(r"^=====\s*صفحة\s*\d+\s*=====\s*$")
INDIC = str.maketrans("0123456789۰۱۲۳۴۵۶۷۸۹", "٠١٢٣٤٥٦٧٨٩٠١٢٣٤٥٦٧٨٩")

def parse_numbered(path, source):
    section, question, answer = "", None, []
    def flush():
        nonlocal question, answer
        if question and answer:
            items.append((source, section, question, "\n".join(answer).strip()))
        question, answer = None, []
    for line in open(path, encoding="utf-8-sig").read().split("\n"):
        text = line.strip()
        if PAGE.match(text): continue
        q = re.match(r"^[٠-٩0-9]+\.\s*السؤال\s*:\s*(.+)$", text)
        if q:
            flush(); question = q.group(1)
        elif re.match(r"^الإجابة\s*:", text) and question:
            answer = [re.sub(r"^الإجابة\s*:\s*", "", text)]
        elif re.match(r"^الباب \S+\s*:", text) and text.count("الباب") == 1:
            flush(); section = section_title(text)
        elif text and answer: answer.append(text)
        elif text and question: question += " " + text
    flush()

def parse_contest(path, source):
    section, question, answer, last = "", None, None, ""
    def flush():
        nonlocal question, answer
        if question and answer: items.append((source, section, " ".join(question.split()), "\n".join(answer).strip()))
        question = answer = None
    for line in open(path, encoding="utf-8-sig").read().split("\n"):
        text = line.strip().replace("?", "؟")
        if not text or PAGE.match(text) or text == "[صفحة بلا نص]" or re.fullmatch(r"\(\S{1,3}\)", text): continue
        if re.sub("ـ", "", text) == "الفهرس" and len(items) > 5000: break
        q = re.match(r"^س\s*([٠-٩0-9]+)\s*[:.]\s*(.*)$", text)
        a = re.match(r"^ج\s*([٠-٩0-9]+)\s*[:.]\s*(.*)$", text)
        if q:
            if q.group(1) in ("١", "1") and last and not re.match(r"^[سج]\s*[٠-٩0-9]", last):
                if answer and answer[-1] == last: answer.pop()
                flush(); section = re.sub("ـ", "", last).strip(" ؟")
            flush(); question = q.group(2)
        elif a and question is not None and answer is None: answer = [a.group(2)]
        elif answer is not None: answer.append(text)
        elif question is not None: question += " " + text
        last = text
    flush()

def passages(source, section, title, paragraphs):
    """Keep prose in bounded, independently searchable passages without dropping long paragraphs."""
    parts, size = [], 0
    def flush():
        nonlocal parts, size
        body = "\n\n".join(parts).strip()
        if len(body) > 120: items.append((source, section, title or section, body))
        parts, size = [], 0
    for paragraph in paragraphs:
        while len(paragraph) > PASSAGE:
            cut = paragraph.rfind(" ", 0, PASSAGE)
            cut = cut if cut > PASSAGE // 2 else PASSAGE
            if parts: flush()
            parts = [paragraph[:cut]]; flush(); paragraph = paragraph[cut:].strip()
        if parts and size + len(paragraph) + 2 > PASSAGE: flush()
        parts.append(paragraph); size += len(paragraph) + 2
    flush()

def parse_kuwait(path, source):
    lines = [l.strip() for l in open(path, encoding="utf-8-sig").read().split("\n")]
    term, title, paragraphs, footnotes, started = "مقدمة", "", [], False, False
    def cut(new_title):
        nonlocal title, paragraphs
        passages(source, term, title, paragraphs); title, paragraphs = new_title, []
    for at, text in enumerate(lines):
        if PAGE.match(text):
            footnotes = False; started = started or "صفحة 5 " in text
            continue
        if re.match(r"^تراجم الفقهاء", text) and at > 9000: break
        if re.fullmatch(r"[ـ_\-]{5,}", text): footnotes = True
        if footnotes or not started or not text or text == "[صفحة بلا نص]" or "|" in text: continue
        text = re.sub(r"\s*\(\s*[٠-٩]{1,2}\s*\)", "", text)
        ahead = [l for l in lines[at + 1:at + 8] if l][:3]
        if len(text) <= 25 and re.fullmatch(r"[\u0621-\u064A\u064B-\u0652 ]+", text) and any(l.startswith("التعريف") for l in ahead):
            cut(""); term = text
        elif len(text) <= 70 and text.endswith(":") and not re.match(r"^[٠-٩\d]", text):
            head = text.strip(" :")
            cut(f"{term} — {head}" if term != "مقدمة" else head)
        elif paragraphs and not re.search(r"[.:؟!»)]$", paragraphs[-1]): paragraphs[-1] += " " + text
        else: paragraphs.append(text)
    cut("")

def parse_history(path, digits_path, source):
    """Read plain OCR uploads with or without page separators, preserving all dates as supplied."""
    raw = open(path, encoding="utf-8-sig").read()
    # The OCR sometimes writes the index's heh as a Persian heh. Index lines are not prose answers.
    contents = re.search(r"(?:^|\n)\s*[٠-٩۰-۹0-9_ ]*الف[هھ]رس[^\n]*", raw[ len(raw) // 2 : ])
    if contents: raw = raw[:len(raw) // 2 + contents.start()]
    section, title, paragraphs = "نصوص التاريخ الإسلامي", "", []
    for block in re.split(r"\n\s*\n|\f|=====\s*صفحة\s*\d+\s*=====", raw):
        text = re.sub(r"[\u200e\u200f]", "", block).strip()
        if not text or text == "[صفحة بلا نص]": continue
        if len(re.findall(r"[\u0621-\u064A]", text)) < max(3, len(text) * 0.5): continue
        if len(text) <= 90 and 2 <= len(text.split()) <= 12 and not re.search(r"[.،؛!؟]$", text):
            passages(source, section, title, paragraphs)
            title, paragraphs = text.strip(" :"), []
        else:
            paragraphs.append(text)
    passages(source, section, title, paragraphs)

def keywords(entries, most=40):
    """The telling words of each prose passage, so a question finds it by more than its heading."""
    import math
    bags = {i: collections.Counter(w for w in normalize(a).split(" ") if len(w) > 2 and not re.search(r"\d", w)) for i, (s, _, _, a) in enumerate(entries) if s in PROSE}
    spread = collections.Counter(w for bag in bags.values() for w in bag)
    out = []
    for i in range(len(entries)):
        bag = bags.get(i)
        if not bag: out.append(""); continue
        ranked = sorted((w for w in bag if spread[w] >= 1 and spread[w] < max(2, 0.08 * len(bags))), key=lambda w: -bag[w] * math.log(len(bags) / spread[w]))
        out.append(" ".join(ranked[:most]))
    return out

# ---- preserve the existing bank first, then append owner uploads ----
existing = os.path.join(args.existing_dir, "index.json")
if os.path.exists(existing):
    built = json.load(open(existing, encoding="utf-8"))
    answers = {}
    for q, (source, section, chunk, at) in zip(built["q"], built["m"]):
        if chunk not in answers:
            answers[chunk] = json.load(open(os.path.join(args.existing_dir, f"a-{chunk}.json"), encoding="utf-8"))
        items.append((source, built["t"][section], q, answers[chunk][at]))
retained = len(items)
for path in sorted(glob.glob(f"{SRC}/quran/*.txt"), key=lambda p: (len(p), p)):
    head = open(path, encoding="utf-8").read(600)
    if "معلومات وعلوم القرآن" in head: parse_info(path, 1)
    else: parse_bank(path, 2 if "الفقه والشريعة" in head else 0)
for part, path in enumerate(sorted(glob.glob(f"{SRC}/fiqh/0?.txt")), 1):
    parse_salman(path, 3, ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع"][part - 1])
for name, parser, source in [("shamila", parse_numbered, 2), ("ten", parse_contest, 4), ("kuwait", parse_kuwait, 5)]:
    path = f"{SRC}/books/{name}.txt"
    if os.path.exists(path): parser(path, source)
if os.path.exists(f"{SRC}/books/history.txt"):
    parse_history(f"{SRC}/books/history.txt", None, 6)

# ---- one entry per question ----
seen, unique = set(), []
for position, (source, section, q, a) in enumerate(items):
    key = (source, normalize(q), normalize(a) if source in PROSE else "")
    if position >= retained and (len(normalize(q)) < 3 or key in seen): continue
    seen.add(key); unique.append((source, section, q, a))
# Existing entry IDs stay stable because old entries remain first.
assert len(unique) >= retained

os.makedirs(OUT, exist_ok=True)
for old in glob.glob(f"{OUT}/a-*.json"): os.remove(old)
sections, questions, meta, chunk, chunks, size = [], [], [], [], 0, 0
for source, section, q, a in unique:
    if section not in sections: sections.append(section)
    weight = len(a.encode("utf-8"))
    if chunk and size + weight > CHUNK_BYTES:
        json.dump(chunk, open(f"{OUT}/a-{chunks}.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        chunks, chunk, size = chunks + 1, [], 0
    questions.append(q); meta.append([source, sections.index(section), chunks, len(chunk)])
    chunk.append(a); size += weight
if chunk:
    json.dump(chunk, open(f"{OUT}/a-{chunks}.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":")); chunks += 1
json.dump({"s": [title for _, title in SOURCES], "f": FIQH, "t": sections, "q": questions, "k": keywords([item for item in unique]), "m": meta},
          open(f"{OUT}/index.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(unique), "questions;", chunks, "answer files;", collections.Counter(item[0] for item in unique))
