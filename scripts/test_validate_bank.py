#!/usr/bin/env python3
"""Break the sample file in known ways and confirm the validator rejects each one."""
import copy, json, subprocess, sys, tempfile
from pathlib import Path
here = Path(__file__).parent
SRC = "data-src/wassce/core-mathematics/quadratic-equations.json"
base = json.loads((here / "sample.json").read_text("utf-8"))
def run(text):
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / SRC; p.parent.mkdir(parents=True); p.write_text(text, "utf-8")
        r = subprocess.run([sys.executable, str(here / "validate_bank.py"), "--root", d], capture_output=True, text=True)
        return r.returncode, r.stdout + r.stderr
def mut(fn):
    d = copy.deepcopy(base); fn(d["questions"]); return json.dumps(d, ensure_ascii=False)
def add(qs, i, **kw):
    q = copy.deepcopy(qs[i]); q.update(kw); qs.append(q)
part = lambda qs: qs[0]["parts"][0]
good = json.dumps(base, ensure_ascii=False)
cases = {
 "truncated JSON": (good[:-200], "invalid JSON"),
 "LaTeX backslash": (good.replace("Sum = -b/a", r"Sum = \frac{-b}{a}"), "control character"),
 "duplicate key": (good.replace('"rev": 1', '"rev": 1, "rev": 2', 1), "duplicate key"),
 "wrong answer": (mut(lambda q: part(q)["check"].update(expected=["1/2", "-3"])), "solved"),
 "wrong MCQ value": (mut(lambda q: q[1]["check"].update(expected="5")), "expected 5"),
 "wrong option marked": (mut(lambda q: (q[1].update(correctOptionId="d"), q[1]["options"][3].pop("note"), q[1]["options"][2].update(note="x"))), "marked option d"),
 "answer text disagrees": (mut(lambda q: part(q).update(answer="x = 1/2 or x = -3")), "answer text"),
 "marks mismatch": (mut(lambda q: part(q)["methods"][1]["scheme"].pop()), "awards 3"),
 "numeric answer index": (mut(lambda q: q[1].update(correctOptionId=2)), "correctOptionId"),
 "note on correct option": (mut(lambda q: q[1]["options"][2].update(note="x")), "need a note"),
 "missing check": (mut(lambda q: part(q).pop("check")), "needs check"),
 "code in check": (mut(lambda q: q[1]["check"].update(expr="__import__('os')")), "unsafe"),
 "reused id": (mut(lambda q: add(q, 1, question="Find the discriminant of x² + 9x - 1 = 0 and say what it tells you.")), "already used"),
 "near duplicate": (mut(lambda q: add(q, 1, id="wassce-coremath-quad-003", question="What is the sum of roots of 3x² - 12x + 5 = 0?")), "alike"),
}
bad = 0
code, out = run(good)
print("ok  " if code == 0 else "FAIL", "good file passes"); bad += code != 0
for name, (text, want) in cases.items():
    code, out = run(text); ok = code == 1 and want in out; bad += not ok
    print("ok  " if ok else "FAIL", name, "" if ok else out)
sys.exit(bool(bad))
