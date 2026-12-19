import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
const db = new PGlite()
const dir = new URL('../supabase/migrations/', import.meta.url)
const migration = (await readdir(dir)).find(file => file.endsWith('_qbank_questions.sql'))
await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create schema storage;
  create schema blackmed_private;
  grant usage on schema blackmed_private to authenticated;
  grant usage on schema storage to authenticated, anon;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant select, insert on storage.objects to authenticated;
  grant usage on schema auth to authenticated, anon;
  create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create table profiles (id uuid primary key, role text, display_name text, created_at timestamptz, updated_at timestamptz);
  create table content_items (id uuid primary key default gen_random_uuid(), title text, description text, module text,
    external_ref text, is_published boolean, created_by uuid);
  create table user_progress (user_id uuid, content_item_id uuid, status text);
  alter table profiles enable row level security;
  alter table content_items enable row level security;
  alter table user_progress enable row level security;
  grant select on profiles to authenticated;
  grant update (display_name) on profiles to authenticated;
  grant select on content_items to authenticated;
  grant all on user_progress to authenticated;
  create policy profiles_select_own on profiles for select to authenticated using (id = auth.uid());
  create policy profiles_update_own on profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
  create policy blackmed_members_only on content_items as restrictive for select to authenticated using (exists(select 1 from profiles));
  create policy content_select_published on content_items for select to authenticated using (is_published);
  create policy blackmed_members_only on user_progress as restrictive for all to authenticated using (exists(select 1 from profiles));
  create policy progress_select_own on user_progress for select to authenticated using (user_id = auth.uid());
  create policy progress_insert_own on user_progress for insert to authenticated with check (user_id = auth.uid());
  create policy progress_update_own on user_progress for update to authenticated using (user_id = auth.uid());
  insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
  insert into profiles (id,role) values
  ('00000000-0000-0000-0000-000000000001','admin'),('00000000-0000-0000-0000-000000000002','student');
  insert into content_items (id,title,is_published) values ('00000000-0000-0000-0000-000000000004','Published',true),('00000000-0000-0000-0000-000000000005','Draft',false);
  insert into user_progress values
    ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000004','completed'),
    ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000004','completed');
`)
await db.exec(await readFile(new URL(migration, dir), 'utf8'))
await db.exec(await readFile(new URL('20261216120002_flashcard_reviews.sql', dir), 'utf8'))
const id = n => '00000000-0000-0000-0000-00000000000' + n
async function as(n, role = 'authenticated') {
  await db.exec('reset role')
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id(n)])
  await db.exec('set role ' + role)
}
const add = (name, correct = 0) => db.query(`insert into public.qbank_questions
  (external_id,topic,prompt,choices,correct_index,explanation,rights,source)
  values ($1,'Stats','Prompt',array['First','Second','Third'],$2,'Explanation','original','Author')`, [name, correct])
async function count(table) {
  return Number((await db.query('select count(*) from public.' + table)).rows[0].count)
}
const addLink = n => db.query("insert into content_items (title, module, external_ref, is_published, created_by) values ('Link','video','https://example.com/video',true,$1)", [id(n)])
await as(1)
await db.query("insert into flashcard_reviews values ($1,'renal',0,now())", [id(1)])
await db.query("insert into flashcard_reviews values ($1,'renal',1,now()) on conflict (user_id,card_id) do update set stage=excluded.stage,due_at=excluded.due_at", [id(1)])
assert.equal((await db.query('select stage from flashcard_reviews')).rows[0].stage, 1)
await add('sample')
await addLink(1)
await db.query("insert into practice_results values ($1,'starter','renal',true)", [id(1)])
await db.exec('reset role')
await db.exec(await readFile(new URL('20261216120003_qbank_drafts.sql', dir), 'utf8'))
await db.exec(await readFile(new URL('20261216120004_video_catalog.sql', dir), 'utf8'))
await db.exec(await readFile(new URL('20261216120006_notes_collections.sql', dir), 'utf8'))
await as(1)
const addLecture = (n, order) => db.query(`insert into content_items
  (title,module,external_ref,is_published,created_by,video_course,video_chapter,video_order)
  values ('Lecture','video','https://example.com/lecture',true,$1,'Step 1','Renal',$2)`, [id(n), order])
await assert.rejects(addLecture(1, 0), { code: '23514' })
await add('draft')
assert.equal(await count('qbank_questions'), 2)
assert.equal((await db.query("select is_published from qbank_questions where external_id = 'draft'")).rows[0].is_published, false)
await db.exec("update qbank_questions set is_published=true where external_id = 'draft'")
await as(2)
await assert.rejects(addLecture(2, 1), { code: '42501' })
assert.equal(await count('qbank_questions'), 2)
assert.equal((await db.exec("update qbank_questions set is_published=false where external_id = 'draft'"))[0].affectedRows, 0)
await as(1)
await db.exec("update qbank_questions set is_published=false where external_id = 'draft'")
await db.exec("update qbank_questions set topic='Updated topic' where external_id = 'draft'")
await db.query("insert into practice_results values ($1,'starter','renal',false) on conflict (user_id,deck,question_id) do update set is_correct = excluded.is_correct", [id(1)])
assert.equal((await db.query("select is_correct from practice_results")).rows[0].is_correct, false)
await assert.rejects(add('sample'), { code: '23505' })
await assert.rejects(add('out-of-range', 3), { code: '23514' })
assert.equal(await count('content_items'), 2)
const path = id(1) + '/87654321-1234-4567-8910-000000000000.pdf'
await db.query("insert into storage.objects values ('blackmed-resources',$1)", [path])
const objectCount = async () => Number((await db.query('select count(*) from storage.objects')).rows[0].count)
assert.equal(await objectCount(), 0)
await db.query("insert into content_items (title,module,external_ref,is_published,created_by) values ('PDF','notes',$1,true,$2)", ['storage:' + path, id(1)])
await db.exec("update content_items set title='Renamed PDF' where title='PDF'")
assert.equal((await db.query("select title from content_items where title='Renamed PDF'")).rows.length, 1)
assert.equal(await objectCount(), 1)
await as(2)
await db.exec("update content_items set title='Student edit' where title='Renamed PDF'")
assert.equal((await db.query("select title from content_items where title='Renamed PDF'")).rows.length, 1)
assert.equal(await count('flashcard_reviews'), 0)
await assert.rejects(db.query("insert into flashcard_reviews values ($1,'cardiac',0,now())", [id(1)]), { code: '42501' })
assert.equal(await count('qbank_questions'), 1)
assert.equal(await count('user_progress'), 1)
assert.equal(await count('practice_results'), 0)
await assert.rejects(db.query("insert into practice_results values ($1,'starter','cardiac',true)", [id(1)]), { code: '42501' })
await db.query("insert into practice_results values ($1,'starter','renal',true)", [id(2)])
assert.equal(await count('practice_results'), 1)
await assert.rejects(add('student-insert'), { code: '42501' })
await assert.rejects(addLink(2), { code: '42501' })
assert.equal(await objectCount(), 1)
await assert.rejects(db.query("insert into storage.objects values ('blackmed-resources',$1)", [id(2) + '/87654321-1234-4567-8910-000000000000.pdf']), { code: '42501' })
await assert.rejects(db.exec("update profiles set role = 'admin'"), { code: '42501' })
await db.exec("update profiles set display_name = 'Student'")
await assert.rejects(db.query('insert into user_progress values ($1,$2,$3)', [id(1), id(4), 'completed']), { code: '42501' })
await as(3)
assert.equal(await count('flashcard_reviews'), 0)
await assert.rejects(db.query("insert into flashcard_reviews values ($1,'renal',0,now())", [id(3)]), { code: '23503' })
assert.equal(await count('content_items'), 0)
assert.equal(await count('user_progress'), 0)
assert.equal(await count('qbank_questions'), 0)
assert.equal(await objectCount(), 0)
await as(3, 'anon')
await assert.rejects(count('flashcard_reviews'), { code: '42501' })
await assert.rejects(count('qbank_questions'), { code: '42501' })
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217120000_qbank_sessions.sql', dir), 'utf8'))
await db.exec(await readFile(new URL('20261217170000_qbank_test_parameters.sql', dir), 'utf8'))
const qbank = async (action, args = {}) => (await db.query(
  'select public.blackmed_qbank($1,$2::jsonb) as result', [action, JSON.stringify(args)],
)).rows[0].result
await as(1)
assert.equal((await qbank('admin_list', { published: false }))[0].external_id, 'draft')
const mediaBucket = 'blackmed-qbank-media'
const questionImage = id(1) + '/87654321-1234-4567-8910-000000000001.png'
const optionImage = id(1) + '/87654321-1234-4567-8910-000000000002.png'
const explanationImage = id(1) + '/87654321-1234-4567-8910-000000000003.png'
await db.exec("update qbank_questions set subject='Physiology', organ_system='Renal' where external_id='sample'")
for (const image of [questionImage, optionImage, explanationImage]) {
  await db.query('insert into storage.objects values ($1,$2)', [mediaBucket, image])
}
await db.exec('reset role')
await db.query("update qbank_questions set prompt_content = $1, explanation_content = $2, source_page = '3' where external_id = 'sample'", [
  JSON.stringify({ image: { path: questionImage }, options: [null, { path: optionImage }, null] }),
  JSON.stringify({ image: { path: explanationImage } }),
])
const visibleMedia = async () => (await db.query('select name from storage.objects where bucket_id=$1 order by name', [mediaBucket])).rows.map(row => row.name)
await as(2)
await assert.rejects(db.query('select correct_index from qbank_questions'), { code: '42501' })
await assert.rejects(db.query('select * from blackmed_private.exam_sessions'), { code: '42501' })
await assert.rejects(qbank('admin_list', { published: false }), { code: '42501' })
await assert.rejects(qbank('start', { mode: 'tutor', count: 1, ids: ['draft'] }), /availability/)
assert.deepEqual(await qbank('catalog'), [
  { id: 'sample', topic: 'Stats', subject: 'Physiology', system: 'Renal', status: 'unused', marked: false },
])
const tutor = await qbank('start', { mode: 'tutor', count: 1, ids: ['sample'] })
assert.equal(tutor.questions[0].correct_index, undefined)
assert.equal(tutor.questions[0].explanation, undefined)
assert.equal(tutor.questions[0].explanation_content, undefined)
assert.equal(tutor.questions[0].source_page, undefined)
assert.deepEqual(await visibleMedia(), [questionImage, optionImage])
await assert.rejects(qbank('save', { id: tutor.id, index: 0, choice: 5 }), /out of range/)
await qbank('save', { id: tutor.id, index: 0, choice: 1, note: 'Review this', marked: true, eliminated: [2] })
assert.equal((await qbank('suspend', { id: tutor.id })).status, 'suspended')
await as(1)
await assert.rejects(qbank('open', { id: tutor.id }), { code: '42501' })
assert.deepEqual(await qbank('history'), [])
assert.deepEqual(await visibleMedia(), [questionImage, optionImage, explanationImage])
await as(2)
assert.deepEqual((await qbank('open', { id: tutor.id })).responses['0'],
  { choice: 1, note: 'Review this', marked: true, eliminated: [2] })
const tutorAnswer = await qbank('save', { id: tutor.id, index: 0, submit: true })
assert.equal(tutorAnswer.questions[0].correct_index, 0)
assert.ok(tutorAnswer.questions[0].explanation)
assert.equal(tutorAnswer.questions[0].source_page, '3')
assert.deepEqual(await visibleMedia(), [questionImage, optionImage, explanationImage])
await qbank('save', { id: tutor.id, index: 0, choice: 0 })
const tutorReport = await qbank('finish', { id: tutor.id })
assert.equal(tutorReport.status, 'finished')
assert.equal(tutorReport.responses['0'].choice, 1)
assert.equal((await qbank('catalog'))[0].status, 'incorrect')
assert.equal((await qbank('catalog'))[0].marked, true)
const timed = await qbank('start', { mode: 'timed', count: 1, ids: ['sample'] })
const timedAnswer = await qbank('save', { id: timed.id, index: 0, choice: 0, submit: true })
assert.equal(timedAnswer.questions[0].correct_index, undefined)
assert.equal(timedAnswer.questions[0].explanation, undefined)
await db.exec('reset role')
await db.query("update blackmed_private.exam_sessions set deadline = clock_timestamp() where id = $1", [timed.id])
await as(2)
const expired = await qbank('save', { id: timed.id, index: 0, choice: 1 })
assert.equal(expired.status, 'finished')
assert.equal(expired.responses['0'].choice, 0)
assert.equal((await qbank('catalog'))[0].status, 'correct')
assert.equal((await db.query("select is_correct from practice_results where deck = 'imported'")).rows[0].is_correct, true)
const omitted = await qbank('start', { mode: 'timed', count: 1, ids: ['sample'] })
await qbank('finish', { id: omitted.id })
assert.equal((await qbank('catalog'))[0].status, 'omitted')
assert.equal((await qbank('history')).length, 3)
const readiness = await qbank('readiness')
assert.equal(readiness.total, 1)
assert.equal(readiness.used, 1)
assert.equal(readiness.first_answered, 1)
assert.equal(readiness.first_correct, 0)
assert.equal(readiness.new_this_week, 1)
assert.equal(readiness.recent_correct, 1)
assert.equal(readiness.recent_total, 3)
assert.equal(readiness.timed_correct, 1)
assert.equal(readiness.timed_total, 2)
assert.deepEqual(readiness.categories.find(group => group.kind === 'Subject'),
  { kind: 'Subject', label: 'Physiology', total: 1, answered: 1, correct: 0 })
await assert.rejects(db.query('select blackmed_private.qbank_readiness($1,now())', [id(1)]), { code: '42501' })
await as(1)
assert.equal((await qbank('readiness')).recent_total, 0)
await add('second-sample')
await db.exec("update qbank_questions set is_published = true where external_id = 'second-sample'")
await as(2)
const named = await qbank('start', {
  mode: 'timed', count: 2, ids: ['second-sample', 'sample', 'second-sample'],
  order: 'sequential', name: '  Ordered review  ',
})
assert.equal(named.test_name, 'Ordered review')
assert.deepEqual(named.questions.map(question => question.external_id), ['second-sample', 'sample'])
assert.ok(named.questions.every(question => question.correct_index === undefined))
await qbank('save', { id: named.id, index: 1, choice: 0 })
await qbank('suspend', { id: named.id })
const resumed = await qbank('open', { id: named.id })
assert.equal(resumed.test_name, 'Ordered review')
assert.equal(resumed.cursor, 1)
assert.deepEqual(resumed.questions.map(question => question.external_id), ['second-sample', 'sample'])
assert.equal((await qbank('history')).find(entry => entry.id === named.id).test_name, 'Ordered review')
await assert.rejects(qbank('start', { mode: 'tutor', count: 1, ids: ['sample'], name: 'a'.repeat(101) }), /100 characters/)
await as(3)
await assert.rejects(qbank('catalog'), { code: '42501' })
await as(3, 'anon')
await assert.rejects(qbank('history'), { code: '42501' })
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217130000_flashcard_catalog.sql', dir), 'utf8'))
const flashcardPath = id(1) + '/87654321-1234-4567-8910-000000000004.png'
const addCard = () => db.query(
  "insert into flashcards (id,subject,organ_system,topic,front,back,front_image,source,rights) values ('card-example','Physiology','Renal','Filtration','Front','Back',$1,'Test','original')",
  [JSON.stringify({ path: flashcardPath, alt: 'Example' })],
)
await as(2)
await assert.rejects(addCard(), { code: '42501' })
await as(1)
await addCard()
await db.query("insert into storage.objects values ('blackmed-flashcard-media',$1)", [flashcardPath])
await as(2)
assert.equal(await count('flashcards'), 0)
const flashcardObjects = async () => Number((await db.query("select count(*) from storage.objects where bucket_id='blackmed-flashcard-media'")).rows[0].count)
assert.equal(await flashcardObjects(), 0)
await as(1)
await db.exec("update flashcards set is_published = true where id='card-example'")
await as(2)
assert.equal(await count('flashcards'), 1)
assert.equal(await flashcardObjects(), 1)
await db.query("insert into flashcard_reviews (user_id,card_id,stage,due_at,recall) values ($1,'card-example',3,now(),true)", [id(2)])
await as(1)
assert.equal((await db.query("select count(*) from flashcard_reviews where card_id='card-example'")).rows[0].count, 0)
await as(3)
assert.equal(await count('flashcards'), 0)
assert.equal(await flashcardObjects(), 0)
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217140000_medical_library.sql', dir), 'utf8'))
const articleId = '87654321-1234-4567-8910-000000000008'
const articleImage = id(1) + '/87654321-1234-4567-8910-000000000009.png'
const addArticle = () => db.query(
  "insert into medical_articles (id,title,subject,organ_system,topic,source,rights,sections) values ($1,'Article','Stats','Multisystem','Screening','Test','original',$2)",
  [articleId, JSON.stringify([{ heading: 'Reference', body: 'Example', image: { path: articleImage } }])],
)
await as(2)
await assert.rejects(addArticle(), { code: '42501' })
await as(1)
await addArticle()
await db.query("insert into storage.objects values ('blackmed-library-media',$1)", [articleImage])
await as(2)
assert.equal(await count('medical_articles'), 0)
const articleObjects = async () => Number((await db.query("select count(*) from storage.objects where bucket_id='blackmed-library-media'")).rows[0].count)
assert.equal(await articleObjects(), 0)
const bookmark = () => db.query('insert into medical_article_progress (user_id,article_id,bookmarked) values ($1,$2,true)', [id(2), articleId])
await assert.rejects(bookmark(), { code: '42501' })
await as(1)
await db.query('update medical_articles set is_published = true where id=$1', [articleId])
await as(2)
assert.equal(await count('medical_articles'), 1)
assert.equal(await articleObjects(), 1)
await bookmark()
await db.query("insert into personal_study_notes (user_id,article_id,title,body) values ($1,$2,'Note','Private')", [id(2), articleId])
assert.equal(await count('personal_study_notes'), 1)
await as(1)
assert.equal(await count('personal_study_notes'), 0)
assert.equal(await count('medical_article_progress'), 0)
await as(3)
assert.equal(await count('medical_articles'), 0)
assert.equal(await articleObjects(), 0)
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217080544_youtube_video_library.sql', dir), 'utf8'))
const youtube = url => db.query(
  "insert into content_items (title,module,external_ref,is_published,created_by,video_subject,video_system,video_topic) values ('Lecture','video',$1,true,$2,'Physiology','Renal','Filtration')",
  [url, id(1)],
)
await as(1)
await assert.rejects(youtube('https://not-youtube.example/watch?v=M7lc1UVf-VE'), { code: '23514' })
await youtube('https://www.youtube.com/watch?v=M7lc1UVf-VE')
await as(2)
assert.equal((await db.query("select video_topic from content_items where title = 'Lecture'")).rows[0].video_topic, 'Filtration')
await assert.rejects(youtube('https://www.youtube.com/watch?v=M7lc1UVf-VE'), { code: '42501' })
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217150000_private_r2_media.sql', dir), 'utf8'))
const access = async (kind, object) => (await db.query(
  'select public.blackmed_can_read_r2($1,$2) as allowed', [kind, object],
)).rows[0].allowed
const r2Pdf = id(1) + '/87654321-1234-4567-8910-000000000015.pdf'
await as(1)
await db.query("insert into content_items (title,module,external_ref,is_published,created_by,media_backend) values ('R2','notes',$1,true,$2,'r2')",
  ['storage:' + r2Pdf, id(1)])
await db.query("update flashcards set front_image = $1 where id='card-example'",
  [JSON.stringify({ path: flashcardPath, alt: 'Example', backend: 'r2' })])
await db.query("update medical_articles set sections = $1 where id = $2",
  [JSON.stringify([{ heading: 'Example', body: 'Text', image: { path: articleImage, backend: 'r2' } }]), articleId])
await as(2)
assert.equal(await access('blackmed-resources', r2Pdf), true)
assert.equal(await access('blackmed-resources', path), false)
assert.equal(await access('blackmed-flashcard-media', flashcardPath), true)
assert.equal(await access('blackmed-library-media', articleImage), true)
assert.equal(await access('blackmed-qbank-media', explanationImage), true)
await as(3)
assert.equal(await access('blackmed-resources', r2Pdf), false)
assert.equal(await access('blackmed-qbank-media', explanationImage), false)
await as(3, 'anon')
await assert.rejects(access('blackmed-resources', r2Pdf), { code: '42501' })
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217190000_qbank_pdf_imports.sql', dir), 'utf8'))
await as(1)
const importId = '87654321-1234-4567-8910-000000000099'
await db.query(`insert into qbank_pdf_imports(id,created_by,filename,path,sha256,page_count)
  values($1,$2,'Example.pdf',$3,repeat('a',64),2)`, [importId, id(1), `${id(1)}/${importId}.pdf`])
await db.query("insert into storage.objects(bucket_id,name) values('blackmed-qbank-sources',$1)", [`${id(1)}/${importId}.pdf`])
await db.query(`insert into qbank_questions(external_id,topic,prompt,choices,correct_index,explanation,rights,source)
  values('six-choices','Topic','Prompt',array['A','B','C','D','E','F'],5,'Explanation','original','Test')`)
assert.equal(await count('qbank_pdf_imports'), 1)
await as(2)
assert.equal(await count('qbank_pdf_imports'), 0)
assert.equal((await db.query("select count(*) from storage.objects where bucket_id='blackmed-qbank-sources'")).rows[0].count, 0)
assert.equal((await db.query("update qbank_pdf_imports set drafts='[]'")).affectedRows, 0)
await as(3, 'anon')
await assert.rejects(count('qbank_pdf_imports'), { code: '42501' })
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217200000_r2_sources_apkg.sql', dir), 'utf8'))
await as(1)
await db.query(`insert into apkg_uploads(id,created_by,filename,size,fingerprint,manifest) values($1,$2,'deck.apkg',3221225472,repeat('a',64),'{}')`, [importId,id(1)])
assert.equal(await count('apkg_uploads'), 1)
await as(2)
assert.equal(await count('apkg_uploads'), 0)
await assert.rejects(db.query(`insert into apkg_uploads(id,created_by,filename,size,fingerprint,manifest) values($1,$2,'deck.apkg',1,repeat('b',64),'{}')`, [id(3),id(2)]), { code: '42501' })
await as(3,'anon')
await assert.rejects(count('apkg_uploads'), { code: '42501' })
await db.exec('reset role')
await db.exec(await readFile(new URL('20261217210000_anki_flashcard_conversion.sql', dir), 'utf8'))
await as(1)
const ankiImage = id(1) + '/87654321-1234-4567-8910-000000000090.gif'
await db.query(`insert into flashcards(id,subject,organ_system,topic,front,back,source,rights,anki_kind,anki_cloze,import_job,front_content,back_content,media_assets)
 values('anki-example','Imported deck','Mixed systems','Example','[hint]','Answer','Fixture','original','cloze',1,$1,'[{"text":"[hint]"}]','[{"text":"Answer"}]',$2)`, [importId,JSON.stringify({ 'image.gif': { path: ankiImage, alt: 'Test image', backend: 'r2' } })])
await as(2)
assert.equal((await db.query("select count(*) from flashcards where id='anki-example'")).rows[0].count, 0)
assert.equal(await access('blackmed-flashcard-media', ankiImage), false)
assert.equal((await db.query('update apkg_uploads set conversion_offset=1,conversion_total=2')).affectedRows, 0)
await as(1)
await db.exec("update flashcards set is_published=true where id='anki-example'")
await db.exec('update apkg_uploads set conversion_offset=1,conversion_total=2')
await as(2)
assert.equal(await access('blackmed-flashcard-media', ankiImage), true)
assert.equal((await db.query("select anki_cloze from flashcards where id='anki-example'")).rows[0].anki_cloze, 1)
await as(3)
assert.equal(await access('blackmed-flashcard-media', ankiImage), false)
await as(3,'anon')
await assert.rejects(access('blackmed-flashcard-media', ankiImage), { code: '42501' })
await db.close()
console.log('Passed PostgreSQL permission checks: admins, students, nonmembers and anonymous.')
