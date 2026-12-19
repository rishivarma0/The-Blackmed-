# BlackMed pilot release checks

Deploy through Vercel after verifying the matching migrations against a staging copy of the Supabase project. Check the migration history first. The hosted initial schema was applied manually. Use the baseline order in the README only for a fresh database.

## Verify in staging

1. Apply the pending migrations for QBank sessions, the flashcard catalog, and the medical library. Confirm the private media buckets and existing membership policies.
2. Set the exact Vercel callback origin in Supabase Auth and sign in with an authorized Google account. Confirm a nonmember cannot enter and that only the admin can publish.
3. Use an original or authorized question package containing text, a table and images. Verify the answer keys and source pages before publishing. Confirm the tutor reveals the explanation after checking the answer and the timed test reveals it after submission or expiration.
4. Suspend and resume a test from another browser signed into the same account. Check the final score, question review and generated dashboard statistics. Confirm a second account sees only its own sessions and notes.
5. Publish a flashcard and a library article. Verify account-linked reviews, bookmarks, reading progress and private files. Check that personal notes save to the right account.
6. After staging passes, apply the verified migrations to production before promoting the corresponding Vercel build.

## Local tests

- Run `npm ci && npm test && npm run test:db && npm run build`.
- For the browser smoke test, start Vite with `VITE_SUPABASE_URL=https://blackmed-test.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=test-key npm run dev -- --host 127.0.0.1`. Run `CHROMIUM_EXECUTABLE=/path/to/chromium npm run test:browser`.
- The browser test mocks Supabase and the database test uses a local PostgreSQL engine. Complete the staging checks with real OAuth and private Storage before promoting the build.
