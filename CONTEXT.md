# Iolite Context

## Purpose & Stack
Iolite is an installable quiz and study PWA. It is a static site on GitHub Pages (single-page HTML/CSS/JS, service worker, IndexedDB, localStorage). Optional cloud sync uses Firebase Auth and Firestore. Optional AI uses the Gemini API with a user key kept in localStorage.

## File Map
- `index.html`: app shell, styles, built-in EASC 321 deck, core quiz/Library UI and logic, unified import (auto-quiz via `looksExam`, scanned AI prompt, `attachFigures`, staging "Combine photos into one quiz" `#stage-combine` -> `handleFiles` sends photos as one `runReview` batch), review, reader ("Get brief overview" `#lv-brief`), image flag controls, Library "Extract questions" action, Tutor view (`#tutor-view`, `tutor-js`); `window.gemGen` accepts optional `schema` (`responseSchema`).
- `store.js`: IndexedDB library (`iolite_lib`, version 2): files, blobs, text pages, images and local-only `chats` (cap 50); hashing, `putFile`, `patchFile`, `setRole`, `delImg`, `listChats`, `putChat`, `delChat`.
- `ingest.js`: turns PDF/PPTX/DOCX/TXT/MD files into text pages, 60-page parts and images; DOCX/PPTX tables; `window.ioliteIngest`.
- `studygen.js`: "Make quiz" and "Make slides" from a Library file with Gemini; topic-based quizzes for slide-like sources.
- `photoimport.js`: reads quiz/theory/slide photos and scanned PDFs with Gemini; JSON `SCHEMA` (falls back without schema on a rejected-schema error), `stitcher` re-joins split headers/stems across batches, `quote` shown from `sourceQuote`; review screen; `ioliteReview` and `iolitePhotoImport`.
- `qbank.js`: Question Bank view; reads `data/manifest.json`, lazy-loads bundles; local progress in `iolite_qb`.
- `digest.js`: Gemini part summaries cached in `files[hash].parts[i].digest`; `window.ioliteDigest`; failed parts retry with backoff (`tries`, `retryAt`, max 3) and a 15 s auto-retry poll.
- `learn.js`: "Learn more" text panel: Wikipedia summary with IndexedDB cache, Scholar link, optional AI explain.
- `libio.js`: library export/import (`.ioliteLib`) with originals, text, summaries and images.
- `libsync.js`: ES module; syncs library metadata, text chunks and summaries to Firestore, and backs up originals to the Cloudflare Worker `iolite-files` via `FILES_URL`. `worker/index.js`, `worker/wrangler.jsonc`: Worker `iolite-files` with R2 bucket `iolite-originals` and a quota Durable Object; do not commit `worker/.wrangler` or `iolite-r2.patch`.
- `sync.js`: ES module; Google sign-in, deck/progress/topics sync with Firestore.
- `sw.js`: service worker; network-first app shell cache `iolite-s78`, cache-first fonts/Firebase SDK.
- `firebase-config.js`: Firebase web config; `firestore.rules` restricts data to own `users/{uid}/**`. `data/manifest.json`, `data/wassce/` are build output (edit `data-src/`); `tests/smoke.spec.js` is the Playwright smoke test for app shell and Library tab.

## Core Data Shapes
- `state` (localStorage `easc321_studio_v1`): `{ decks, activeDeckId, progress, topics, tagged, topicsAt }`.
- `progress[deckId]`: `{ currentIdx, answers, streak, mode, missedOnly, order }`; progress also keyed per question in sync.
- Deck: `{ id, name, isSample, origin, subtitle, group, combo, sig, course, sourceHash, sourceFile, gen, questions, hidden? }`; `origin` is `uploaded` or `slides`; combo decks use `combo:true`; `hidden:true` keeps a deck and its progress off Home, nav and combos.
- Question (MCQ): `{ id, question, options:["A. ...",...], answer:"A"-"D", explanation, page? }`; theory: `{ id, question, options:[], answer:"", modelAnswer, marks?, explanation? }`.
- `deck.gen`: `{ hash, target, next, done, units? }`; `units` holds topic prompt blocks (up to 5 topics each) for slide-like sources.
- Library file: `{ hash, name, kind, role:'notes'|'exam', course, srcUrl, aliases, added, pages, parts:[{n,from,to,digest,st,at,err?,tries?,retryAt?}], gen?, flagged? }`; blobs/text/images stay on device.
- Chat (IndexedDB `chats`, local only, never synced): `{ id, title, created, updated, hashes:[], only, context, msgs:[{role:'user'|'model', text, show?}] }`.
- Topic sync doc `users/{uid}/meta/topics`: `{ topicsAt, topics, tagged }`; newer `topicsAt` wins; records about 900 KB or more stay local.
- Topic `refs`: `p:hash:page`, `q:deckId:questionId`, `f:hash` (whole file).
- Question bank bundle: `{ schemaVersion, exam, subject, topics:[{ topic, title, numeric, questions }] }`; questions can be MCQ or theory with `parts` and marking schemes.

## Hard Rules & Constraints
- Keep the app static and single-file friendly. Do not add a build step for app code.
- Do not refactor unrequested code; preserve unrelated behavior.
- Bump `sw.js` `CACHE` suffix by 1 on every app-shell change and report old -> new.
- Run `node --check` on changed JS and inline scripts; check `libsync.js` as `.mjs`.
- Work only from `main`: commit, `git pull --rebase origin main`, `git push origin main`; never force-push.
- Do not rewrite user-supplied scripts unless requested.
- Never edit `data/` by hand; edit `data-src/` and run the build.
- Library text prompts use `formatMathText`; stored HTML tables need safe handling (no raw XSS).
- Quiz deduplication: within one quiz, reject near-duplicate questions by word overlap (`same` > 0.75); across batches, ask Gemini to avoid previously generated questions and rephrase.
- Topic-based slide quizzes ask from subject knowledge and never mention slides, lectures or "the material"; text-heavy PDFs use file content and page refs.
- Firestore rules stay per-user; do not widen access.
- Gemini key stays in localStorage only; never commit or sync credentials.

## Current State
- *Done:* Base quiz app, Library, reader, cloud/library sync (text in Firestore, originals in Worker/R2), PWA caching and Question Bank view are in place.
- *Done:* Unified import modal handles files/pasted text/photos with type and destination; question imports go through review before saving.
- *Done:* Topic-based quiz generation for PPTX, generated slides and text-light PDFs; text-heavy PDFs keep content-based questions with page refs.
- *Done:* Deck origin badges link to source; Home shows manifest subjects as Question Bank cards; Library reader can flag and remove flagged images.
- *Done:* Library is one list, newest first, with All/Slides/Quizzes/Topics chips (`#lib-tabs`) and search (`#lib-find`) at far right matching file and topic names; a SLIDES/QUIZ badge per row toggles `role` via `ioliteStore.setRole`; deck sources with no saved file show as QUIZ rows that open the deck; hidden rows are deselected. Select mode (`#lib-select`) replaces checkboxes: tap, long-press (500 ms) or Ctrl/Cmd-click rows, Select all/Cancel, Delete; lost decks select as `d:<deckId>`; Escape or Back cancels. Role flip to QUIZ restores `hidden` off linked decks, to SLIDES sets `deck.hidden` (progress kept); Home/nav/`rebuildCombos` skip hidden decks.
- *Done:* New uploads offer optional one-tap tag suggestion on their Library row (one Gemini call, review chips, Save); retry round: in Instant mode finishing a deck replays missed MCQs until correct; picks live in `progress.loop = {at,pick}` so first answers are kept; wrong answers show a `Why?` button (`ioliteWhy`).
- *Done:* Back button closes pop-ups and steps back through views (`#nav-history` script in `index.html`); Library search (names, topics, cached page text; recents in `iolite_searches`) and Topics page refs open that page (matched-page strip `#lv-match`; Back after `Practise` restores Topics; `progress.misses` opens `Why?` at 3; Topics merge uses `mergePicker`).
- *Done:* Tutor view with saved chats (IndexedDB `chats`, cap 50, local only), source chips, per-chat `Sources only`, Retry, and "Continue in Tutor →" from quiz answers; page badges open the source page with a short quote; tutor citations `(File, p#)` link to the page; `Sources only` toggle (`iolite_ai_only`) limits answers to the material (`#cite-js`).
- *Done:* Each topic card has a `Practise (n)` button that builds or replaces that topic's `topic-practice-<topicId>` deck from the topic's MCQs (missed first, then new, then right); `rebuildCombos` keeps `topic` combo decks.
- *Done:* Summaries start only from "Get brief overview"/Retry, not on upload or library open; auto-retry poll backs off; quiz import auto-saves exam files with questions (`looksExam`), scanned files ask before AI read; Home origin labels are "Slides"/"Quiz"; Library rows show compact stats; "Extract questions" builds a quiz from a file; Topics modal header is sticky; `attachFigures` links figure-ref questions to one page image.
- *Done:* Multi-photo import from the staging modal combines photos into one quiz by default (checkbox `#stage-combine`, sorted by name, `N photos` label) and keeps other files separate; photo reading uses Gemini `responseSchema` with a no-schema retry; split "QUESTION n" headings and stems are stitched; review cards show an "On the page" quote. Home groups are single cards with a drill-down view (Back aware); Home links to Library; new decks auto-join one matching group (`ioAutoGroup`). Topics: slide concepts grouped by `t.theme`, with "Single mentions" and "From quizzes only" folds; Home cards show quiz concepts (`ioConcepts`). Library rows are bordered cards; select bar sits above the list (`#lib-actionbar.top`). Classic UX pass 1: phone bar is Home/Library/Tutor/More, hides on scroll down (`body.bn-off`, `#bn-grab`); Home `Resume` opens the last slide page or quiz (`iolite_last`, local only); no progress bars on Home cards; `Why?` on any keyed answer; Library type stripes and pill Tutor composer (`#classic-css`). Pass 2 (s74): Obsidian theme; Library tap-to-expand + `⋯` menu; phone `#fab` replaces header `+` (Home/Library); `Why?` opens a 75% sheet (`body.why-open`); Tutor `+` attach and history rail; `#lib-fold`. Game Mode deferred. Topics shows study cards grouped by course and unit (`cardsFor`); weak and quiz-only topics fold into the closest card for display only, leftovers sit in "Unsorted"; opening Topics auto-tags once per session when a Gemini key is set (this replaces the earlier folds). Exam blind mode: ungraded exam attempts hide correctness everywhere (`isBlind`/`submitExam`); stats show `—`, Home/Library/Topics stats skip exam attempts, quiz result is marked `prog.live`, mode switch and Retry wait for grading, combo sources copy on submit. Pass 3 (s78): Library role toggle moved into `⋯`; export/sync/storage moved to Settings data; timestamp suffixes hidden; docked Tutor composer (`#tutor-view:not(.hidden)` has `flex:0 0 auto` so its fixed height holds); Topics dedupe, single-card sections folded into General, `Read` action at 0 MCQ. Verified in Chromium at 360px and 1280px: role toggle in `⋯`, Settings > Data export/sync/storage, Topics opens, Tutor composer stays docked with a long thread.
- *Next:* In a real browser verify: multi-photo combine and non-combine import, photo review quote/stitch with real Gemini,  upgrade from a v1 library keeps all files; reload keeps chats; Back closes the chat list, then leaves Tutor; A–D keys do nothing to a hidden quiz; also brief overview/auto-retry, Extract questions, auto-quiz import, figure attach, Library select mode/Delete/lost-deck rows, filters/badge, imports, review, Home badges/cards, quiz generation, image flagging, citations and Sources only; live Gemini, Firestore and cross-device sync checks are not yet done locally.
