# Paper to Quiz (working name)
Turns quiz documents into interactive quizzes.

## Done
- Built-in deck: EASC 321 practice exam (100 questions with answers)
- Imports PDF, DOCX, PPTX, TXT, CSV, JSON
- Removes repeated PDF headers/footers and section headings
- Keeps superscripts and subscripts in most documents
- Logo, outline icons, roomier layout, backup and restore
- Google sign-in and sync code (off until firebase-config.js is filled; untested)

## Not done
- AI question generation
- Final app name
- Testing in browsers and on iPhone

## Files
index.html (app), sync.js (sign-in), firebase-config.js (your settings),
firestore.rules (paste into Firebase; keeps each person's data private)

## Publish
Upload all files to a public GitHub repository, then Settings > Pages >
Deploy from a branch > main, / (root).
