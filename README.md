# BlackMed

BlackMed is a private-by-default medical study workspace with a QBank, test composer, timed and tutor modes, flashcards, notes, lab values, and account-linked progress.

This repository contains application code and small synthetic fixtures only. It does not contain commercial question-bank questions, answers, explanations, PDFs, decks, images, production exports, credentials, or data from the private BlackMed deployment.

## Features

- QBank test composer with subject, system, topic, status, count, order, and study-mode filters.
- Tutor and timed test sessions with marking, navigation, review, calculator, explanations, and progress tracking.
- Admin import workflows for CSV/ZIP question packages and rights-confirmed PDF sources.
- Rights-confirmed `.apkg` import and conversion for compatible Anki basic and cloze cards, including private media.
- Flashcard review, notes, medical library, adjustable study timer, and lab-value reference views.
- Supabase authentication, row-level security, private storage, and optional server-side R2 media storage.

## Content and licensing boundary

The sample questions and test fixtures are original synthetic examples created for development. Import tools are retained so an administrator can add material they are licensed or otherwise authorized to use. The importer does not grant permission to upload copyrighted material.

The application source is MIT licensed. Third-party packages remain under their own licenses. Anki compatibility is implemented from the public file format and does not include Anki's application source or any deck content.

## Local setup

Requirements: Node.js 20+, npm, and a Supabase project you control. For optional large private media, use an R2 bucket you control.

1. Install dependencies: `npm ci`
2. Copy `.env.example` to `.env.local` and fill in the publishable URL/key for your own Supabase project. Never commit `.env.local` or server credentials.
3. Apply the SQL migrations to that new Supabase project using your normal Supabase CLI workflow: `npx supabase db push --db-url "$SUPABASE_DB_URL"`
4. Configure Google OAuth redirect URLs for the local origin and deployment origin. Create the first authorized member through the app's invite/admin flow; no production users or records are included here.
5. Start the app with `npm run dev`.
6. Build with `npm run build` and preview with `npm run preview`.

The Vercel API handlers require the server-only R2 and Supabase variables documented in `.env.example`. They are optional for the core app, but private PDF/APKG/media upload requires a private bucket and signed access. Do not point this project at an existing production database.

## Tests

```sh
npm test
npm run test:db
```

The browser smoke test is optional and uses mocked Supabase data. It never needs a production account or real study material.

## Importing authorized content

Use the admin screens to import only content you have the right to use. CSV and ZIP imports accept structured question records. PDF import stores the original privately and creates reviewable draft candidates; it never publishes automatically. APKG import is resumable, keeps source media private, sanitizes card markup, and requires review before publication. Images referenced by a question or card are stored and served through private signed URLs.

## Repository hygiene

Keep real PDFs, APKG files, OCR output, exported databases, signed URLs, keys, and user data outside Git. This repository starts with a fresh history and is not a fork or mirror of the private BlackMed repository.
