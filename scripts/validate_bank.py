#!/usr/bin/env python3
"""Validate data-src/<exam>/<subject>/<topic>.json; with --build, write data/ and manifest.json.
Usage: python scripts/validate_bank.py [--build] [--allow-drafts] [--root DIR]
Only questions with status "reviewed" are published, unless --allow-drafts is given."""
import argparse, collections, hashlib, json, re, sys
from pathlib import Path
import sympy
from jsonschema import Draft202012Validator

NAMES = {"sqrt": sympy.sqrt, "sin": sympy.sin, "cos": sympy.cos, "tan": sympy.tan, "log": sympy.log,
         "exp": sympy.exp, "pi": sympy.pi, "Rational": sympy.Rational}
DUP = 0.75          # shingle similarity that fails the build
errors, warnings = [], []
err = lambda w, m: errors.append(f"{w}: {m}")
warn = lambda w, m: warnings.append(f"{w}: {m}")

def no_dupe_keys(pairs):
    d = {}
    for k, v in pairs:
        if k in d: raise ValueError(f"duplicate key {k!r}")
        d[k] = v
    return d

def expr(s):
    # sympify uses eval, so only let known names and arithmetic through
    if len(s) > 200 or not re.fullmatch(r"[0-9A-Za-z+\-*/(). ,]+", s) or re.search(r"\*\*\s*\(?\d{4,}|\.\s*[A-Za-z]", s):
        raise ValueError(f"unsafe expression {s!r}")
    for n in re.findall(r"[A-Za-z]+", s):
        if n not in NAMES and len(n) != 1: raise ValueError(f"unknown name {n!r}")
    syms = {n: sympy.Symbol(n, real=True) for n in re.findall(r"\b[A-Za-z]\b", s)}
    return sympy.sympify(s, locals={**NAMES, **syms}, rational=True)

def run_check(where, c):
    try:
        if c["kind"] == "solve":
            v = sympy.Symbol(c["var"], real=True)
            got = sympy.solveset(expr(c["equation"]), v, sympy.S.Reals)
            want = sympy.FiniteSet(*[expr(e) for e in c["expected"]])
            if sympy.simplify(got) != sympy.simplify(want): err(where, f"check: solved {got}, expected {want}")
        elif c["kind"] == "value":
            diff = abs(sympy.N(expr(c["expr"]) - expr(c["expected"])))
            if not diff <= c.get("tol", 1e-9): err(where, f"check: {c['expr']} = {sympy.N(expr(c['expr']), 8)}, expected {c['expected']}")
    except Exception as e:
        err(where, f"check could not run: {e}")

def shown(value, text):
    """Is this expected value written, as a whole number/expression, in the text the student sees?"""
    flat = lambda x: x.replace("\u2212", "-").replace(",", "").replace(" ", "")
    return re.search(r"(?<![\d./-])" + re.escape(flat(value)) + r"(?![\d/]|\.\d)", flat(text)) is not None

def expected(c):
    return [] if c["kind"] == "manual" else c["expected"] if isinstance(c["expected"], list) else [c["expected"]]

def strings(o):
    if isinstance(o, str): yield o
    elif isinstance(o, dict):
        for v in o.values(): yield from strings(v)
    elif isinstance(o, list):
        for v in o: yield from strings(v)

norm = lambda s: re.sub(r"[^\w²³√+\-=/<>]+", " ", s.lower()).strip()
template = lambda s: re.sub(r"\d+(\.\d+)?", "#", norm(s))
grams = lambda s: {s[i:i + 4] for i in range(max(1, len(s) - 3))}
def full_text(q):
    return " ".join([q["question"], *(p.get("question", "") for p in q.get("parts", [])), *(sorted(o["text"] for o in q.get("options", [])))])

def check_question(w, q, doc, root):
    for s in strings(q):
        if re.search(r"[\x00-\x08\x0b-\x1f]|\t", s): err(w, f"control character in {s[:40]!r} (unescaped LaTeX backslash?)")
    if q.get("stimulusId") and q["stimulusId"] not in doc.get("stimuli", {}): err(w, "unknown stimulusId")
    if q["type"] == "mcq":
        o = q["options"]
        if len({x["id"] for x in o}) != 4: err(w, "option ids not unique")
        if len({norm(x["text"]) for x in o}) != 4: err(w, "two options have the same text")
        for x in o:
            if (x["id"] != q["correctOptionId"]) != ("note" in x): err(w, f"option {x['id']}: wrong options need a note, the correct one must not have one")
        if doc["numeric"] and "check" not in q: err(w, "numeric subject needs check (use kind=manual with a reason if not computable)")
        if "check" in q:
            run_check(w, q["check"]); want = expected(q["check"])
            for x in o:
                hit = bool(want) and all(shown(v, x["text"]) for v in want)
                if x["id"] == q["correctOptionId"] and want and not hit: err(w, f"marked option {x['id']} does not show the checked value {want}")
                if x["id"] != q["correctOptionId"] and hit and len(want) == 1 and norm(x["text"]) == norm(want[0]): err(w, f"wrong option {x['id']} equals the checked value")
    if q["type"] == "theory":
        if sum(p["marks"] for p in q["parts"]) != q["marks"]: err(w, "part marks do not add up to marks")
        if len({p["id"] for p in q["parts"]}) != len(q["parts"]): err(w, "duplicate part id")
        for p in q["parts"]:
            pw = f"{w}/{p['id']}"; ids = [m["id"] for me in p["methods"] for m in me["scheme"]]
            if len(set(ids)) != len(ids): err(pw, "duplicate mark id")
            for me in p["methods"]:
                t = sum(m["value"] for m in me["scheme"])
                if t != p["marks"]: err(pw, f"method {me['name']!r} awards {t}, part is worth {p['marks']}")
            if doc["numeric"] and "check" not in p: err(pw, "numeric subject needs check")
            if "check" in p:
                run_check(pw, p["check"])
                for v in expected(p["check"]):
                    if not shown(v, p["answer"]): err(pw, f"answer text does not show the checked value {v!r}")
    if q["type"] == "essay" and sum(r["max"] for r in q["rubric"]) != q["marks"]: err(w, "rubric does not add up to marks")

def main():
    a = argparse.ArgumentParser(); a.add_argument("root_pos", nargs="?", default=None); a.add_argument("--build", action="store_true"); a.add_argument("--allow-drafts", action="store_true"); a.add_argument("--root", default=".")
    a = a.parse_args(); root = Path(a.root_pos if a.root_pos is not None else a.root)
    schema = Draft202012Validator(json.loads((Path(__file__).parent / "question.schema.json").read_text("utf-8")))
    seen, subjects = {}, collections.defaultdict(list)
    files = sorted((root / "data-src").glob("*/*/*.json"))
    if not files: err("data-src", "no question files found")
    for f in files:
        rel = str(f.relative_to(root))
        try: doc = json.loads(f.read_text("utf-8"), object_pairs_hook=no_dupe_keys)
        except ValueError as e: err(rel, f"invalid JSON: {e}"); continue
        bad = list(schema.iter_errors(doc))
        for e in bad: err(rel, f"{e.json_path}: {e.message[:160]}")
        if bad: continue
        if (doc["exam"], doc["subject"], doc["topic"]) != (f.parts[-3], f.parts[-2], f.stem): err(rel, "exam/subject/topic do not match the path")
        for sid, s in doc.get("stimuli", {}).items():
            if "image" in s and not (root / s["image"]).is_file(): err(rel, f"stimulus {sid}: missing image {s['image']}")
        for q in doc["questions"]:
            w = f"{rel}#{q['id']}"
            if q["id"] in seen: err(w, f"id already used in {seen[q['id']]}")
            seen[q["id"]] = rel; check_question(w, q, doc, root)
        subjects[doc["exam"], doc["subject"]].append(doc)
    for key, docs in subjects.items():
        qs = [q for d in docs for q in d["questions"] if q["status"] != "retired"]
        g = [(q["id"], q.get("stimulusId"), grams(norm(full_text(q)))) for q in qs]
        # TODO(scale): O(n^2) pairwise loop. Fine at pilot size (~300 questions = ~45k comparisons); before a subject passes ~1,500 questions replace with MinHash/LSH or shingle bucketing.
        for i, (ia, sa, ga) in enumerate(g):
            for ib, sb, gb in g[i + 1:]:
                s = len(ga & gb) / len(ga | gb)
                if s >= DUP and sa == sb: err("/".join(key), f"{ia} and {ib} are {s:.0%} alike")
        for t, n in collections.Counter(template(q["question"]) for q in qs).items():
            if n > 3: warn("/".join(key), f"{n} questions share the template {t[:60]!r}")
        m = [q for q in qs if q["type"] == "mcq"]
        if len(m) >= 40:
            for o, n in collections.Counter(q["correctOptionId"] for q in m).items():
                if n / len(m) > .35: warn("/".join(key), f"option {o} is correct in {n/len(m):.0%} of MCQs")
            longest = sum(max(q["options"], key=lambda x: len(x["text"]))["id"] == q["correctOptionId"] for q in m)
            if longest / len(m) > .4: warn("/".join(key), f"the longest option is correct in {longest/len(m):.0%} of MCQs")
    for w in warnings: print("WARN ", w)
    for e in errors: print("ERROR", e)
    print(f"{len(seen)} questions, {len(errors)} errors, {len(warnings)} warnings")
    if errors: return 1
    if a.build:
        entries = []
        for (exam, subject), docs in sorted(subjects.items()):
            out = []
            for d in docs:
                d = {**d, "questions": [q for q in d["questions"] if q["status"] == "reviewed" or (a.allow_drafts and q["status"] == "draft")]}
                if d["questions"]: out.append(d)
            if not out: continue
            body = json.dumps({"schemaVersion": 1, "exam": exam, "subject": subject, "topics": out}, ensure_ascii=False, separators=(",", ":")).encode()
            p = root / "data" / exam / f"{subject}.json"; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(body)
            entries.append({"exam": exam, "subject": subject, "path": f"data/{exam}/{subject}.json", "sha256": hashlib.sha256(body).hexdigest(),
                            "bytes": len(body), "count": sum(len(d["questions"]) for d in out)})
        (root / "data").mkdir(exist_ok=True)
        (root / "data" / "manifest.json").write_text(json.dumps({"schemaVersion": 1, "subjects": entries}, indent=1) + "\n", "utf-8")
        print(f"built {len(entries)} subject file(s)")
    return 0
if __name__ == "__main__": sys.exit(main())
