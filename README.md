# Iolite
Iolite: interactive quiz and study app. Turns quiz documents into interactive quizzes.
Live at https://aexnsem.github.io/Iolite/

## Done
- Built-in deck: EASC 321 practice exam (100 questions with answers)
- Imports PDF, DOCX, PPTX, TXT, CSV, JSON
- Removes repeated PDF headers/footers and section headings
- Keeps superscripts and subscripts in most documents
- Logo, outline icons, roomier layout, backup and restore
- Settings and account panel (profile, sync, fonts, Gemini key, backup, shortcuts, help)
- Font pairings and separate heading/body fonts, larger fluid headings, favicon and search description
- Phone layout: bottom navigation, minimal top bar, full-screen settings and question-navigator sheets, safe-area padding
- Gemini question generation from pasted text or a loaded file (your own key, kept in localStorage; untested)
- Google sign-in and sync code (off until firebase-config.js is filled; untested)

## Not done
- Testing in browsers and on iPhone

## Files
index.html (app), sync.js (sign-in), firebase-config.js (your settings),
firestore.rules (paste into Firebase; keeps each person's data private)

## Publish
Upload all files to a public GitHub repository, then Settings > Pages >
Deploy from a branch > main, / (root).
