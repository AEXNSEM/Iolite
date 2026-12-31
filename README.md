# Iolite Study

Iolite Study turns PDF/PPTX slides and notes into quizzes and flashcards, with an AI tutor, exam practice and progress tracking, right in your browser.

**Live:** [Iolite Study — AI quiz and flashcard app](https://aexnsem.github.io/Iolite/)

## Features
- Built-in deck: EASC 321 practice exam (100 questions with answers)
- Import PDF, DOCX, PPTX, TXT, CSV, JSON, or paste raw text
- Cleans repeated PDF headers/footers and section headings; keeps superscripts and subscripts
- Flashcards, theory questions and an AI tutor
- Practice and exam modes, shuffle, question navigator, retry missed, dashboard and per-deck report
- Decks can be renamed, grouped, reset or deleted; combo decks merge several decks
- Backup and restore (JSON)
- Responsive layout: sidebar on desktop, bottom navigation and full-screen sheets on phones

## Themes and fonts
- Ten colour themes: Deep, Dusk, Graphite, Moss, Mist, Day, Warm, Sepia, Rose, Crimson
- Optional tilt and glow effects (Settings)
- Typography: Cinzel for h1-h3, Inter for body text, quiz questions/options, buttons and inputs, UnifrakturMaguntia for the Iolite wordmark (wordmark style presets via `data-wm`)

## Cloud sync (Firebase)
Sign in with Google (Settings > Account) to sync decks and progress.
- Decks are stored one document per deck at `users/{uid}/decks/{deckId}`; progress and active deck at `users/{uid}/meta/state`
- Per-deck merge on pull; newest progress wins per question
- Auto-pull on load and when the tab becomes visible; manual **Sync Now** in Settings
- A deck over about 900 KB stays on the device and is not synced (a warning is shown)
- Sync is off until `firebase-config.js` holds a real config

### Firebase setup
1. Create a Firebase project and add a Web app. Paste its config into `firebase-config.js`.
2. Authentication > Sign-in method > enable Google.
3. Authentication > Settings > Authorized domains > add `aexnsem.github.io`.
4. Firestore Database > create database, then paste `firestore.rules` into Rules and publish. The rules allow each signed-in user to read and write only `users/{their uid}/**`.

## Library sync
When you are signed in, the library syncs metadata, Gemini summaries and extracted text across your devices.
- What syncs: file metadata (name, kind, course, page count, source link), part summaries and extracted text
- What stays on the device: original files and images
- Firestore paths: `users/{uid}/lib/{hash}` for metadata and `users/{uid}/lib/{hash}/t/{n}` for text chunks
- No rules change is needed: `users/{uid}/{document=**}` already covers these paths
- Reads are throttled to one metadata pull per 10 minutes unless you press **Sync library now**
- Deleting a library file also removes its cloud copy when you are signed in

## Gemini (AI) setup
Optional. Used for AI question generation and the tutor panel on the question screen.
1. Create a key at https://aistudio.google.com/.
2. Settings > Gemini > paste the key > Save > Test.
3. The key is kept in this browser's localStorage only. It is never synced.
- Model: Auto routing by default (Flash Lite for bulk tasks, Flash for outlines and slides), with spaced-out requests and a single retry on 429/503 errors. You can pick a model manually in Settings.
- Free-tier quotas apply; if you hit a limit, wait a minute and retry.

## Offline / install (PWA)
- `sw.js` caches the app shell (network-first, so updates arrive when online) and Google Fonts and Firebase SDK files (cache-first)
- Firestore, Auth and Gemini requests are never intercepted
- `manifest.webmanifest` makes the app installable (Add to Home Screen)
- After one online visit the app opens offline; sync and AI resume when back online

## Files
- `index.html` - the app (markup, CSS, JS)
- `sync.js` - Google sign-in and Firestore sync
- `libsync.js` - library sync (metadata, summaries, extracted text)
- `firebase-config.js` - your Firebase web config
- `firestore.rules` - Firestore security rules
- `sw.js` - service worker
- `manifest.webmanifest` and icon files - PWA install metadata

## Publish (GitHub Pages)
Upload all files to a public GitHub repository, then Settings > Pages > Deploy from a branch > `main`, `/ (root)`. The site is served at `https://<user>.github.io/<repo>/`.

## Planned
- Slides from a course outline plus uploaded questions, and question generation from slides
- Weak-question review queue, exam countdown timer, bookmarks and flags, daily streak history

## Library storage (on this device)
store.js keeps uploaded files, extracted text and images in IndexedDB on the device that added them. Originals and images stay on the device that added them; metadata, summaries and extracted text sync when you are signed in. Files are keyed by a SHA-256 hash, so picking the same file again on another device re-links to the same record. Each file can also hold an optional source link (srcUrl) for an "Open source" button.

ingest.js reads PDF, PPTX, DOCX and TXT files for the library: it saves the page text, splits long files into logical parts of 60 pages or slides, and keeps downscaled images from PPTX and DOCX files. The Library button in the quiz toolbar opens the manager.

digest.js summarizes each 60-page part of a library file once with Gemini (your own key) and caches the summary on this device, so later tools reuse it instead of re-sending the whole file.

The Library button opens a side drawer: add files, open a PDF (page view with zoom) or a PPTX, DOCX or TXT file (text and images per page), jump between 60-page parts and read each part's summary. On screens 1400px wide and up it sits beside the quiz; on smaller screens it overlays.

## Tests

The browser smoke test (`tests/smoke.spec.js`) checks the app shell and the Library tab:

- No unhandled page errors after the page load event plus 1.5 s.
- Core element ids exist: `lib-btn`, `lib-view`, `lib-drawer`, `fl-src`, `lib-store`, `gen-go`, `qgen-go`.
- The library, store, digest and slide helpers exist on `window`.
- `window.ioliteStore.selfTest()` passes.
- On a 1280x800 screen, the sidebar opens the Library view and then hides it again.
- On a 390x800 screen, the bottom navigation bar is visible.

The test runs on GitHub Actions on every push to `main` and on every pull request (`.github/workflows/smoke.yml`). It never signs in and never calls Gemini.

Run it locally from the project folder:

```bash
npm i -D @playwright/test@1.49.1
npx playwright install chromium
python3 -m http.server 8080
# in a second terminal:
npx playwright test tests/smoke.spec.js
```

Question bank pipeline: see docs/question-bank.md.
