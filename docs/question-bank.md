> Files under data/ are build output. Never edit them by hand. Edit data-src/ and run the build.

# Iolite BECE & WASSCE Question Bank Pipeline

This package contains the schema, validator, test suite, GitHub Actions CI workflow, and sample topic data for building and publishing syllabus-aligned **BECE** and **WASSCE** question banks in **Iolite**.

## Purpose

* Store original, copyright-safe practice questions as topic-level JSON files in `data-src/`.
* Automatically validate JSON syntax, schema compliance, duplicate IDs/questions, marking-scheme totals, and symbolic math accuracy (via `sympy`).
* Build compact, production-ready subject bundles in `data/` along with a `data/manifest.json` index (with SHA-256 hashes, byte sizes, and question counts).
* Enforce in GitHub Actions CI that committed `data/` bundles always match `data-src/`.

## Folder Structure

```text
.github/workflows/
  question-bank.yml                              # CI workflow: runs tests, rebuilds data/, checks git diff
data-src/
  wassce/core-mathematics/
    quadratic-equations.json                     # Source topic file (edit here)
data/
  manifest.json                                  # Generated index of built subjects
  wassce/core-mathematics.json                   # Generated subject bundle (do not hand-edit)
scripts/
  question.schema.json                           # JSON Schema (Draft 2020-12) for topic files
  sample.json                                    # Sample fixture used by test_validate_bank.py
  test_validate_bank.py                          # Negative test suite verifying validator catches bad input
  validate_bank.py                               # Validator and bundle builder script
```

## Requirements

* Python 3.12+
* `jsonschema==4.26.0`
* `sympy==1.14.0`

Install dependencies:

```bash
pip install jsonschema==4.26.0 sympy==1.14.0
```

## Common Commands

Run the validator test suite:

```bash
python scripts/test_validate_bank.py
```

Validate all source files in `data-src/` without building:

```bash
python scripts/validate_bank.py
```

Validate and rebuild `data/` + `data/manifest.json` (only publishes questions with `"status": "reviewed"`):

```bash
python scripts/validate_bank.py --build
```

Include `"draft"` questions during local preview/testing:

```bash
python scripts/validate_bank.py --build --allow-drafts
```

## Notes

* Only add or edit questions inside `data-src/<exam>/<subject>/<topic>.json`.
* For numeric subjects (`"numeric": true`), every MCQ and theory part requires a `"check"` block (`"solve"`, `"value"`, or `"manual"` with a `"reason"`).
* Keep LaTeX backslashes escaped properly inside JSON strings; the validator rejects raw control characters.
