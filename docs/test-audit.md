# Browser test audit

- Date: 30 December 2026
- Build: commit `64ab0fd` (Pass 13, `iolite-s92`)
- Browser: headless Chromium 161 through Playwright, window 1280 × 800
- Server: `python3 -m http.server 8123` from the repo root
- Result: **97 checks, 96 pass, 1 fail**
- Script: `~/pw/test.js` (outside the repo)
- Screenshots: `~/pw/shots/01…16-*.png` (not reviewed by a person)

## Test setup and limits

- The test seeds one file in IndexedDB: "Biology Notes", text, 3 pages.
- All Gemini API calls are mocked. Modes: ok, network abort, 429, 403.
- Wikipedia calls are mocked. All other external hosts are blocked.
- Firebase and the real network were not reached.
- Checks read the page DOM and computed styles. Screenshots are saved but were not looked at.

## Checks that passed

### Load and errors (2)
| Check |
| --- |
| load: no page errors |
| no unexpected page errors during run |

### Pass 10b: sidebar, gear menu, global search (11)
| Check |
| --- |
| sidebar has 2 pane tabs |
| Decks pane pressed by default |
| Chats pane selected |
| pane 2 active, pane 1 inert |
| gear opens menu |
| gear aria-expanded true |
| menu has progress/report/settings/help/sign out |
| outside click closes menu |
| global search dialog opens |
| search finds library file |
| Escape closes search |

### Pass 11: library, reader bar, Ask retry (28)
| Check |
| --- |
| seeded file listed in Library view |
| row has open button |
| row click shows inline actions |
| drawer shows file view |
| reader overlay open |
| bar order prev, at, next, ask, pin, wrap |
| order prev, at, next, (hidden wrap), ask, pin |
| page slider wrapper hidden |
| prev/next glyphs |
| page counter 1 / 3 |
| ask button says Learn |
| pin button star |
| controls visible, mode/meter hidden |
| no #lr-mode and #lib-meter visible inside bar |
| bar shows when overlay has chrome |
| next moves to 2 / 3 |
| next moves to 3 / 3 |
| next disabled at end |
| pin toggles to star |
| prev moves back to 2 / 3 |
| seek jumps to 1 / 3 |
| ask failure shows retry button |
| ask hides noisy error text when retry available |
| ask failed message removed from list |
| ask second failure shows countdown |
| ask countdown disables retry |
| ask retry success clears error |
| ask reply appears after retry |

### Pass 12: Tutor, Library quiz/slides, photo import (25)
| Check |
| --- |
| tutor failure shows retry button |
| tutor hides noisy "Failed to fetch" text |
| tutor retry button starts enabled with "Retry" |
| tutor second failure shows countdown |
| tutor countdown disables button |
| tutor countdown ticks |
| tutor retry success clears error |
| tutor reply shown after retry |
| row selection marks file |
| action bar shows Make quiz and Make slides |
| Make quiz succeeds |
| Make quiz adds generated deck |
| Make quiz failure shows Retry + message |
| Make quiz retry armed (countdown or ready) |
| Make slides failure shows message + Retry |
| Make slides retry button state |
| Make slides succeeds after retry |
| slides file added to library |
| photo import failure shows Retry + hides noisy text |
| photo retry first failure ready |
| photo second failure countdown |
| photo import reads questions after retry |
| photo Save enabled after read |
| photo dialog closes after save |
| photo onSave got items |

### Pass 13: Learn sheet (30 checks: 29 pass, 1 fail listed below)
| Check |
| --- |
| Learn sheet opens |
| sheet heading Learn |
| cite shows name and page |
| tabs AI/Wikipedia/Scholar |
| AI panel visible, web hidden |
| sheet transparent and pointer-events none |
| AI reply shown with cite |
| user message shown |
| Continue in Tutor appears after AI reply |
| Use button appears on selection |
| Use fills Ask input in AI tab |
| Use button hides after click |
| cite updates to page on screen |
| chat history kept across pages |
| reopened sheet keeps chat for same document |
| reopened cite matches current page |
| Wikipedia tab fetches summary |
| Wikipedia tab has link |
| AI panel hidden on Wikipedia tab |
| Scholar tab shows open link |
| wiki failure shows Retry button |
| wiki second failure shows countdown |
| wiki countdown disables button |
| wiki countdown ticks down |
| back to AI tab shows AI panel |
| Continue in Tutor opens tutor view |
| Continue in Tutor hides reader |
| continue chat is saved and renders after reopening Tutor |
| continue chat saved in IndexedDB chats |

### Question Bank (1)
| Check |
| --- |
| qbank: view opens |

## Check that failed

| Check | Result |
| --- | --- |
| 13: tutor thread has ask messages | **FAIL** |

After "Continue in Tutor" is clicked, the Tutor view opens and the reader closes.
But the Tutor thread is empty (it shows "Ready when you are").
The chat itself is saved: it renders after you leave Tutor and return, and it is in IndexedDB.
Cause: `ioliteTutor.start()` in `index.html` sets the chat but does not render it.
Status: not fixed; needs a patch in the `#p13-js` click handler.

## Not tested

- Real Gemini API calls (all answers are mocks).
- Firebase sign-in, sync and Firestore rules (hosts blocked).
- Real Wikipedia/Scholar network and real search results.
- Real photo or PDF files; only one small generated JPEG was used.
- Mobile, tablet and other screen sizes; only 1280 × 800 was tested.
- Service worker install, offline mode and cache updates.
- Keyboard navigation, focus order and screen readers.
- Browser back/forward, deep links and reload state (pin, page position).
- Large files, many pages, long chats and performance.
- Other browsers (Firefox, Safari, Edge) and real devices.
- Visual review of screenshots and layout beyond the DOM/CSS checks above.
