import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'
import { TEMPLATE_CSV } from '../src/lib/questionCsv.js'
import { ankiFixture } from './ankiFixtures.mjs'
const binary = process.env.CHROMIUM_EXECUTABLE
const browser = await chromium.launch({ executablePath: binary, headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 })
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
const user = { id: '00000000-0000-0000-0000-000000000001', email: 'admin@example.com', aud: 'authenticated' }
const token = ['e30', Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now()/1000)+3600 })).toString('base64url'), 'mock'].join('.')
let published = [], results = []
const links = [{
  id: 'legacy-note', title: 'Previously categorized note', module: 'notes',
  notes_collection: 'all-notes', external_ref: 'https://example.com/legacy-note',
}]
let reviews = []
let exam = null
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2AAAAABJRU5ErkJggg==', 'base64')
const images = new Set()
const pdfImports = []
let pdfBytes
const apkgJobs = []
let failAnkiCheckpointOnce = false
await page.route('**/api/private-media', route => {
  const pdf = route.request().postDataJSON().bucket === 'blackmed-qbank-sources'
  return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ url: pdf ? 'https://r2.test/source.pdf' : 'https://r2.test/image.png', headers: { 'Content-Type': pdf ? 'application/pdf' : 'image/png' } }) })
})
await page.route('https://r2.test/**', route => {
  if (route.request().method() === 'PUT') return route.fulfill({ status: 200 })
  if (route.request().url().endsWith('/image.png')) return route.fulfill({ contentType: 'image/png', body: png })
  return route.fulfill({ contentType: 'application/pdf', body: pdfBytes || '' })
})
await page.route('**/api/apkg-upload', route => {
  const body = route.request().postDataJSON()
  const job = apkgJobs.find(j => j.id === body.id)
  if (body.operation === 'complete') job.status = 'uploaded'
  return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body.operation === 'part' ? { url: 'https://r2.test/part' } : { uploaded: job.status === 'uploaded', parts: [], partBytes: 32 * 1024 ** 2 }) })
})
const flashcards = []
const articles = []
const watchProgress = []
await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
  contentType: 'application/javascript',
  body: 'window.YT = { Player: class { constructor(iframe) { iframe.dataset.testPlayerReady = "true" } destroy() {} } }; window.onYouTubeIframeAPIReady();',
}))
await page.route('https://www.youtube-nocookie.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Mock lecture</title>' }))
const notes = []
let reading = []
const packageQuestion = {
  id: 'screening-image', topic: 'Screening tests', subject: 'Biostatistics',
  question: 'Which listed count represents true positives?', option_a: 'Eight', option_b: 'Two', option_c: 'Ten',
  correct_option: 'A', explanation: 'The table records eight true positives.', rights: 'original',
  source: 'BlackMed test example', sourcePage: '3',
  questionImage: { file: 'images/figure.png', alt: 'Screening illustration' },
  optionImages: [{ file: 'images/figure.png', alt: 'Illustration for option A' }, null, null],
  explanationImage: { file: 'images/figure.png', alt: 'Answer illustration' },
  questionTable: { headers: ['Result', 'Count'], rows: [['True positive', '8'], ['False negative', '2']] },
}
let displayName = null
await page.addInitScript(({ user, token }) => {
  if (window !== window.top) return
  localStorage.setItem('sb-blackmed-test-auth-token', JSON.stringify({ access_token: token, refresh_token: 'mock',
    token_type: 'bearer', expires_at: Math.floor(Date.now()/1000)+3600, user }))
}, { user, token })
await page.route('https://blackmed-test.supabase.co/**', async route => {
  const req = route.request(), path = new URL(req.url()).pathname
  const reply = (status, json) => route.fulfill({ status, contentType: 'application/json', headers: {
    'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
  }, body: json === undefined ? undefined : JSON.stringify(json) })
  if (req.method() === 'OPTIONS') return reply(204)
  if (path.includes('/storage/v1/object/sign/')) return reply(200, { signedURL: '/object/sign/blackmed-resources/test.pdf?token=mock' })
  if (path.includes('/storage/v1/object/') && path.includes('/blackmed-qbank-media/')) {
    const asset = path.split('/blackmed-qbank-media/')[1]
    if (req.method() === 'POST') { images.add(asset); return reply(200, { Key: 'blackmed-qbank-media/' + asset }) }
    if (!images.has(asset)) return reply(404, {})
    return route.fulfill({ status: 200, contentType: 'image/png', body: png, headers: { 'access-control-allow-origin': '*' } })
  }
  if (path.includes('/storage/v1/object/blackmed-qbank-sources/')) {
    if (req.method() === 'POST') { pdfBytes = req.postDataBuffer(); return reply(200, { Key: 'source.pdf' }) }
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: pdfBytes })
  }
  if (path.includes('/storage/v1/object/')) return reply(200, { Key: 'blackmed-resources/test.pdf' })
  if (path.endsWith('/qbank_pdf_imports')) {
    const params = new URL(req.url()).searchParams
    if (req.method() === 'POST') { pdfImports.push(req.postDataJSON()); return reply(201, []) }
    const found = pdfImports.filter(j => (!params.has('id') || params.get('id') === 'eq.' + j.id) && (!params.has('sha256') || params.get('sha256') === 'eq.' + j.sha256))
    if (req.method() === 'PATCH') { Object.assign(found[0], req.postDataJSON()); return reply(200, found[0]) }
    return reply(200, req.headers().accept?.includes('object') ? found[0] : found)
  }
  if (path.endsWith('/apkg_uploads')) {
    const params = new URL(req.url()).searchParams
    if (req.method() === 'POST') { apkgJobs.push({ ...req.postDataJSON(), status: 'pending' }); return reply(201, []) }
    const matches = apkgJobs.filter(j => (!params.has('fingerprint') || params.get('fingerprint') === 'eq.' + j.fingerprint) && (!params.has('id') || params.get('id') === 'eq.' + j.id))
    if (req.method() === 'PATCH') {
      if (failAnkiCheckpointOnce && req.postDataJSON().conversion_offset) { failAnkiCheckpointOnce = false; return reply(500, { message: 'Test checkpoint interruption' }) }
      Object.assign(matches[0], req.postDataJSON()); return reply(200, matches[0])
    }
    return reply(200, matches)
  }
  if (path.endsWith('/profiles')) {
    if (req.method() === 'PATCH') {
      displayName = req.postDataJSON().display_name
      return reply(200, { role: 'admin', display_name: displayName })
    }
    return reply(200, [{ role: 'admin', display_name: displayName }])
  }
  if (path.endsWith('/auth/v1/user')) return reply(200, user)
  if (path.endsWith('/medical_articles') || path.endsWith('/personal_study_notes')) {
    const collection = path.endsWith('/medical_articles') ? articles : notes
    const params = new URL(req.url()).searchParams
    if (req.method() === 'POST') {
      const item = { id: '00000000-0000-0000-0000-00000000000' + (collection.length + 4),
        is_published: false, updated_at: new Date().toISOString(), body: '', ...req.postDataJSON() }
      collection.push(item)
      return reply(201, item)
    }
    const item = collection.find(row => params.get('id') === 'eq.' + row.id)
    if (req.method() === 'PATCH') {
      if (!item) return reply(404, {})
      Object.assign(item, req.postDataJSON())
      return reply(200, item)
    }
    if (item) return reply(200, item)
    return reply(200, collection.filter(row => params.get('is_published') !== 'eq.true' || row.is_published))
  }
  if (path.endsWith('/medical_article_progress')) {
    if (req.method() === 'POST') {
      reading = [{ ...reading[0], ...req.postDataJSON() }]
      return reply(201, reading[0])
    }
    return reply(200, reading)
  }
  if (path.endsWith('/flashcards')) {
    const params = new URL(req.url()).searchParams
    if (req.method() === 'POST') {
      if (Array.isArray(req.postDataJSON())) {
        for (const card of req.postDataJSON()) if (!flashcards.some(c => c.id === card.id)) flashcards.push(card)
        return reply(201, [])
      }
      const card = { is_published: false, ...req.postDataJSON() }
      flashcards.push(card)
      return reply(201, card)
    }
    if (req.method() === 'PATCH') {
      if (params.has('import_job')) {
        const cards = flashcards.filter(c => params.get('import_job') === 'eq.' + c.import_job)
        cards.forEach(c => Object.assign(c, req.postDataJSON())); return reply(200, cards)
      }
      const card = flashcards.find(entry => params.get('id') === 'eq.' + entry.id)
      if (!card) return reply(404, {})
      Object.assign(card, req.postDataJSON())
      return reply(200, card)
    }
    if (params.has('id')) return reply(200, flashcards.find(c => params.get('id') === 'eq.' + c.id))
    return reply(200, flashcards.filter(card => params.get('is_published') !== 'eq.true' || card.is_published))
  }
  if (path.endsWith('/flashcard_reviews')) {
    if (req.method() === 'POST') {
      reviews = [req.postDataJSON()]
      return reply(201)
    }
    return reply(200, reviews)
  }
  if (path.endsWith('/practice_results')) {
    if (req.method() === 'POST') { results.push(req.postDataJSON()); return reply(201) }
    const deck = new URL(req.url()).searchParams.get('deck')
    return reply(200, results.filter(result => !deck || deck === 'eq.' + result.deck))
  }
  if (path.endsWith('/rpc/blackmed_qbank')) {
    const { action, args } = req.postDataJSON()
    if (action === 'readiness') return reply(200, {
      total: 3, used: 1, first_answered: 1, first_correct: 1, new_this_week: 1,
      recent: [], recent_correct: 0, recent_total: 0, timed_correct: 0, timed_total: 0,
      categories: [
        { kind: 'Subject', label: 'Biostatistics', total: 3, answered: 1, correct: 1 },
        ...exam?.status === 'finished' ? [{ kind: 'Topic', label: 'Screening tests', total: 3, answered: 3, correct: 1 }] : [],
      ],
    })
    if (action === 'admin_list') return reply(200, published.filter(question => question.is_published === args.published))
    if (action === 'catalog') return reply(200, published.filter(question => question.is_published).map(question => ({
      id: question.external_id, subject: question.subject, system: question.organ_system,
      topic: question.topic, status: 'unused', marked: false,
    })))
    if (action === 'history') return reply(200, exam ? [{ ...exam, question_count: exam.questions.length }] : [])
    if (action === 'start') {
      const available = published.filter(question => question.is_published && args.ids.includes(question.external_id))
      const questions = args.order === 'sequential'
        ? available.sort((a, b) => args.ids.indexOf(a.external_id) - args.ids.indexOf(b.external_id))
        : available
      exam = {
        id: 'exam-1', mode: args.mode, test_name: args.name || null, status: 'active', created_at: new Date().toISOString(),
        deadline: args.mode === 'timed' ? new Date(Date.now() + 90000 * args.count).toISOString() : null,
        cursor: 0, responses: {}, questions: questions.slice(0, args.count),
      }
    }
    if (action === 'save') {
      const { id, index, submit, ...changes } = args
      exam.cursor = index
      exam.responses[index] = { ...exam.responses[index], ...changes }
      if (submit && exam.mode === 'tutor') exam.responses[index].submitted = true
    }
    if (action === 'suspend') exam.status = 'suspended'
    if (action === 'open' && exam.status === 'suspended') exam.status = 'active'
    if (action === 'finish') {
      exam.status = 'finished'
      exam.finished_at = new Date().toISOString()
    }
    return reply(200, { ...exam, questions: exam.questions.map((question, index) => {
      if (exam.status === 'finished' || exam.responses[index]?.submitted) return question
      const { correct_index, explanation, explanation_content, source_page, ...visible } = question
      return visible
    }) })
  }
  if (path.endsWith('/qbank_questions')) {
    if (req.method() === 'POST') {
      const input = req.postDataJSON()
      published.push(...(Array.isArray(input) ? input : [input]).map(question => ({ ...question, is_published: false })))
      return reply(201)
    }
    const params = new URL(req.url()).searchParams
    const matches = published.filter(q => params.get('is_published') === 'eq.' + q.is_published)
    if (req.method() === 'PATCH') {
      const ids = params.get('external_id')
      const changed = matches.filter(q => ids === 'eq.' + q.external_id || ids === 'in.(' + q.external_id + ')')
      for (const q of changed) Object.assign(q, req.postDataJSON())
      return reply(200, req.headers().accept.includes('object') ? changed[0] : changed)
    }
    return reply(200, matches)
  }
  if (path.endsWith('/user_progress')) {
    if (req.method() === 'POST') {
      const row = req.postDataJSON()
      const existing = watchProgress.find(progress => progress.content_item_id === row.content_item_id)
      if (existing) return reply(201, [])
      watchProgress.push(row)
      return reply(201, [row])
    }
    if (req.method() === 'PATCH') {
      const row = watchProgress[0]
      Object.assign(row, req.postDataJSON())
      return reply(200, row)
    }
    return reply(200, watchProgress)
  }
  if (path.endsWith('/content_items')) {
    if (req.method() === 'POST') { links.push({ id: 'test-link-' + links.length, ...req.postDataJSON() }); return reply(201) }
    if (req.method() === 'PATCH') {
      const target = new URL(req.url()).searchParams.get('id')
      const item = links.find(row => target === 'eq.' + row.id)
      if (!item) return reply(404, {})
      Object.assign(item, req.postDataJSON())
      return reply(200, item)
    }
    const module = new URL(req.url()).searchParams.get('module')
    return reply(200, links.filter(item => module === 'eq.' + item.module))
  }
  return reply(404, {})
})
try {
  await page.goto(process.env.SMOKE_URL || 'http://127.0.0.1:5173')
  await page.getByLabel('Display name').fill('Rishi')
  assert.equal(await page.getByLabel('Invite code').count(), 0)
  await page.getByRole('button', { name: 'Continue to BlackMed' }).click()
  await page.getByLabel('Hello, Rishi', { exact: true }).click()
  await page.getByRole('button', { name: 'My Settings', exact: true }).click()
  await page.getByRole('heading', { name: 'Profile & Settings' }).waitFor()
  await page.getByLabel('Display name').fill('Rishi V')
  await page.getByRole('button', { name: 'Save profile' }).click()
  await page.getByLabel('Hello, Rishi V', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByLabel('Theme', { exact: true }).selectOption('light')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.reload()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByLabel('Theme', { exact: true }).selectOption('dark')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click()
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor()
  assert.equal(await page.getByText('Active QBank', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Lab Values', exact: true }).click()
  const lab = page.getByRole('dialog', { name: 'USMLE Laboratory Values' })
  await lab.getByRole('rowheader', { name: 'Sodium (Na⁺)', exact: true }).waitFor()
  await lab.getByRole('button', { name: 'Hormones, blood gases & CSF' }).click()
  await lab.getByRole('rowheader', { name: 'Thyroid-stimulating hormone (TSH)', exact: true }).waitFor()
  await lab.getByRole('button', { name: 'Hematology, urine & BMI' }).click()
  await lab.getByRole('rowheader', { name: 'Adult BMI', exact: true }).waitFor()
  await lab.getByRole('button', { name: 'Close', exact: true }).click()
  assert.equal(await lab.count(), 0)
  await page.getByText('Pomodoro', { exact: true }).click()
  await page.getByLabel('Pomodoro interval').selectOption('rest')
  await page.getByRole('timer').filter({ hasText: '5:00' }).waitFor()
  await page.getByLabel('Duration (minutes)').fill('12')
  await page.getByRole('timer').filter({ hasText: '12:00' }).waitFor()
  await page.getByRole('button', { name: 'Start timer', exact: true }).click()
  await page.getByRole('button', { name: 'Pause timer', exact: true }).click()
  await page.getByRole('button', { name: 'Reset timer', exact: true }).click()
  await page.getByRole('timer').filter({ hasText: '12:00' }).waitFor()
  await page.getByLabel('Pomodoro interval').selectOption('study')
  await page.getByRole('timer').filter({ hasText: '25:00' }).waitFor()
  await page.getByText('Pomodoro', { exact: true }).click()
  assert.equal(await page.locator('header .study-timer').count(), 1)
  assert.equal(await page.locator('#workspace-sidebar .study-timer').count(), 0)
  await page.getByRole('button', { name: 'Reports', exact: true }).click()
  await page.getByRole('heading', { name: 'Performance Folio' }).waitFor()
  await page.getByRole('heading', { name: 'Step 1 readiness' }).waitFor()
  await page.getByText('Coverage and accuracy by category').click()
  await page.getByRole('rowheader', { name: 'Biostatistics' }).waitFor()
  await page.getByRole('button', { name: 'Hide menu' }).click()
  assert.equal(await page.getByRole('navigation', { name: 'BlackMed sections' }).isVisible(), false)
  await page.getByRole('button', { name: 'Show menu' }).click()
  await page.getByRole('button', { name: 'QBanks', exact: true }).click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.locator('.exam-bank > details > summary').click()
  await page.getByRole('button', { name: 'Start practice' }).click()
  await page.getByRole('radio', { name: 'Proximal tubule' }).check()
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByText('Correct.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByRole('radio', { name: 'It decreases' }).check()
  await page.getByRole('button', { name: 'Check answer' }).click()
  await page.getByText('Correct answer: It increases.').waitFor()
  await page.getByRole('button', { name: 'Back to QBank' }).click()
  await page.getByRole('button', { name: 'Retry missed (1)' }).click()
  await page.getByRole('radio', { name: 'It increases' }).waitFor()
  assert.equal(await page.getByRole('radio', { name: 'Proximal tubule' }).count(), 0)
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click()
  await page.getByText('2 of 4 questions attempted').waitFor()
  await page.getByText('50%', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Flashcards', exact: true }).click()
  await page.getByLabel('Subject', { exact: true }).selectOption('Physiology')
  await page.getByLabel('Topic', { exact: true }).selectOption('Renal physiology')
  await page.getByText('1 of 1 matching cards due for review.').waitFor()
  await page.getByRole('button', { name: 'Begin Session' }).click()
  await page.getByRole('heading', { name: 'Where does bulk sodium reabsorption occur?' }).waitFor()
  await page.getByRole('button', { name: 'Reveal answer' }).click()
  for (const label of ['10 minutes', '1 hour', '24 hours', '1 week']) {
    await page.getByRole('button', { name: label, exact: true }).waitFor()
  }
  const scheduledAt = Date.now()
  await page.getByRole('button', { name: 'Knew it', exact: true }).click()
  await page.getByRole('button', { name: '1 hour', exact: true }).click()
  await page.getByText('0 of 1 matching cards due for review.').waitFor()
  assert.equal(reviews[0].recall, true)
  assert.equal(reviews[0].card_id, 'renal')
  assert.ok(Math.abs(Date.parse(reviews[0].due_at) - scheduledAt - 3600000) < 5000)
  await page.getByLabel('Cards', { exact: true }).selectOption('all')
  await page.getByText('1 matching cards available to review.').waitFor()
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByText('2 of 4 questions attempted').waitFor()
  await page.getByText('50%', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Flashcards', exact: true }).click()
  await page.getByText('3 of 4 matching cards due for review.').waitFor()
  await page.getByRole('button', { name: 'Admin', exact: true }).click()
  await page.getByText('Import questions (admin)').click()
  await page.getByLabel('Question file').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('bad,data') })
  await page.getByRole('button', { name: 'Preview questions' }).click()
  await page.getByRole('alert').filter({ hasText: 'Fix the file' }).waitFor()
  assert.equal(published.length, 0)
  await page.getByLabel('Question file').setInputFiles({ name: 'questions.csv', mimeType: 'text/csv', buffer: Buffer.from(TEMPLATE_CSV) })
  await page.getByRole('button', { name: 'Preview questions' }).click()
  await page.getByText('1 question(s) ready to save as drafts.').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Save drafts' }).isDisabled(), true)
  await page.getByRole('checkbox', { name: 'I have permission to share these questions' }).check()
  await page.getByRole('button', { name: 'Save drafts' }).click()
  await page.getByText('Saved 1 question(s) as drafts.').waitFor()
  assert.equal(published.length, 1)
  assert.equal(published[0].is_published, false)
  await page.getByText('Preview biostats-001', { exact: true }).click()
  await page.getByRole('button', { name: 'Edit draft' }).click()
  await page.getByLabel('Topic', { exact: true }).fill('Screening tests')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByText('Draft updated.').waitFor()
  await page.getByRole('checkbox', { name: 'Select biostats-001' }).check()
  await page.getByRole('button', { name: 'Publish selected' }).click()
  await page.getByText('Published 1 of 1 selected questions.').waitFor()
  await page.getByRole('button', { name: 'QBanks', exact: true }).click()
  await page.getByRole('button', { name: 'Modify subject selection' }).click()
  const subjects = page.getByRole('dialog', { name: 'Select Subjects' })
  await subjects.getByText('Biostatistics', { exact: true }).waitFor()
  await subjects.getByText('Pharmacology', { exact: true }).waitFor()
  const subject = subjects.getByRole('checkbox', { name: /Uncategorized/ })
  await subject.check()
  const selectedSubject = await subject.evaluate(node => node.closest('label').textContent)
  await subjects.getByRole('button', { name: /DONE/i }).click()
  await page.locator('.composer-selection').filter({ hasText: 'Selected Subjects' }).getByText(selectedSubject, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Modify system selection' }).click()
  const systems = page.getByRole('dialog', { name: 'Select Systems' })
  await systems.getByText('Allergy & Immunology', { exact: true }).waitFor()
  await systems.getByLabel('Search subjects or systems').fill('Cardiac arrhythmias')
  await systems.getByText('(Cardiac arrhythmias)', { exact: true }).waitFor()
  await systems.getByLabel('Search subjects or systems').fill('')
  await systems.getByRole('checkbox', { name: 'Select all Uncategorized' }).check()
  await systems.getByRole('button', { name: /DONE/i }).click()
  await page.getByLabel('Topic', { exact: true }).selectOption('Screening tests')
  await page.getByText('Specify custom question IDs').click()
  await page.getByLabel('Question IDs (optional)').fill('unknown-id')
  assert.equal(await page.getByRole('button', { name: 'Begin Test', exact: true }).isDisabled(), true)
  await page.getByLabel('Question IDs (optional)').fill('biostats-001')
  await page.getByLabel('Test Name (optional)').fill('Screening review')
  await page.getByRole('radio', { name: 'Sequential', exact: true }).check()
  await page.getByRole('button', { name: 'Begin Test', exact: true }).click()
  await page.getByRole('button', { name: 'Sensitivity', exact: true }).click()
  await page.getByRole('button', { name: 'Check answer', exact: true }).click()
  await page.getByRole('heading', { name: 'Explanation' }).waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('group', { name: 'Exam tools' }).getByRole('button', { name: 'Lab Values' }).click()
  await lab.getByRole('rowheader', { name: 'Sodium (Na⁺)', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await lab.count(), 0)
  const questionPane = await page.locator('.exam-question').boundingBox()
  const explanationPane = await page.locator('.exam-explanation').boundingBox()
  assert.ok(explanationPane.x > questionPane.x)
  assert.equal(await page.locator('.exam-explanation').evaluate(node => getComputedStyle(node).overflowY), 'auto')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'End test', exact: true }).click()
  await page.getByRole('button', { name: 'Submit test', exact: true }).click()
  await page.getByRole('heading', { name: 'Test results' }).waitFor()
  await page.getByText('Screening review', { exact: true }).waitFor()
  await page.getByText('100%', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Back to QBank', exact: true }).click()
  await page.getByRole('radio', { name: /Timed Mode/ }).check()
  await page.getByRole('button', { name: 'Begin Test', exact: true }).click()
  await page.getByRole('button', { name: 'Sensitivity', exact: true }).click()
  assert.equal(await page.getByRole('heading', { name: 'Explanation' }).count(), 0)
  await page.getByRole('button', { name: 'Mark', exact: true }).click()
  await page.getByRole('button', { name: 'Suspend', exact: true }).click()
  await page.getByRole('button', { name: 'Test History', exact: true }).click()
  await page.getByRole('heading', { name: 'Test History', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await page.getByRole('button', { name: 'Marked', exact: true }).waitFor()
  await page.getByRole('button', { name: 'End test', exact: true }).click()
  await page.getByRole('button', { name: 'Submit test', exact: true }).click()
  await page.getByRole('heading', { name: 'Test results' }).waitFor()
  await page.getByText('100%', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.getByRole('button', { name: 'Admin', exact: true }).click()
  await page.getByText('Import questions (admin)').click()
  await page.getByLabel('Question file').setInputFiles({
    name: 'questions.zip', mimeType: 'application/zip',
    buffer: Buffer.from(zipSync({ 'questions.json': strToU8(JSON.stringify([packageQuestion])), 'images/figure.png': png })),
  })
  await page.getByRole('button', { name: 'Preview questions' }).click()
  await page.getByText('1 question(s) ready to save as drafts.').waitFor()
  await page.getByRole('checkbox', { name: 'I have permission to share these questions' }).check()
  await page.getByRole('button', { name: 'Save drafts' }).click()
  await page.getByText('Saved 1 question(s) as drafts.').waitFor()
  assert.equal(images.size, 2)
  assert.notEqual(published[1].prompt_content.image.path, published[1].explanation_content.image.path)
  await page.getByRole('checkbox', { name: 'Select screening-image' }).check()
  await page.getByRole('button', { name: 'Publish selected' }).click()
  await page.getByText('Published 1 of 1 selected questions.').waitFor()
  await page.getByRole('button', { name: 'QBanks', exact: true }).click()
  await page.getByRole('radio', { name: /Timed Mode/ }).check()
  await page.getByRole('button', { name: 'Begin Test', exact: true }).click()
  await page.getByRole('button', { name: 'Sensitivity', exact: true }).click()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByRole('cell', { name: 'True positive', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Enlarge image: Screening illustration', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Close image' }).click()
  assert.equal(await page.getByRole('img', { name: 'Answer illustration' }).count(), 0)
  await page.getByRole('button', { name: 'Calculator', exact: true }).click()
  await page.getByLabel('First number').fill('8')
  await page.getByLabel('Second number').fill('2')
  await page.getByLabel('Operation').selectOption('divide')
  await page.getByRole('button', { name: 'Calculate', exact: true }).click()
  await page.getByLabel('Calculator result').filter({ hasText: '4' }).waitFor()
  await page.getByRole('button', { name: 'Eight', exact: true }).click()
  await page.getByRole('button', { name: 'End test', exact: true }).click()
  await page.getByRole('button', { name: 'Submit test', exact: true }).click()
  await page.getByRole('heading', { name: 'Test results' }).waitFor()
  await page.getByText('100%', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Question 2, Correct' }).click()
  await page.getByRole('button', { name: 'Enlarge image: Answer illustration' }).waitFor()
  await page.getByText('Source page 3', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  await page.getByText('Add a resource (admin)').click()
  await page.getByLabel('Title').fill('Test notes')
  await page.getByLabel('HTTPS link').fill('https://example.com/study')
  await page.getByRole('checkbox', { name: 'I have permission to share this resource' }).check()
  await page.getByRole('button', { name: 'Publish resource' }).click()
  await page.getByRole('heading', { name: 'Test notes' }).waitFor()
  assert.equal(await page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Test notes', exact: true }) })
    .getByRole('link', { name: 'Open source' }).getAttribute('href'), 'https://example.com/study')
  await page.getByLabel('Title').fill('Private PDF')
  await page.getByRole('checkbox', { name: 'Upload a private file instead of linking' }).check()
  await page.getByLabel('PDF (up to 40 MB)', { exact: true }).setInputFiles({
    name: 'test.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 mock'),
  })
  await page.getByRole('checkbox', { name: 'I have permission to share this resource' }).check()
  await page.getByRole('button', { name: 'Publish resource' }).click()
  await page.getByRole('heading', { name: 'Private PDF' }).waitFor()
  const prepareFile = page.getByRole('button', { name: 'Prepare private file' })
  await prepareFile.evaluate(button => button.scrollIntoView({ block: 'center' }))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await prepareFile.click()
  await page.getByRole('link', { name: 'Open private file' }).waitFor()
  await page.getByRole('heading', { name: 'All Notes', exact: true }).waitFor()
  await page.getByRole('heading', { name: 'Previously categorized note', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Boards & Beyond Notes' }).count(), 0)
  await page.getByText('Bulk upload PDFs', { exact: true }).click()
  await page.getByLabel('PDF files', { exact: true }).setInputFiles(['First.pdf', 'Second.pdf'].map(name => ({
    name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 mock'),
  })))
  await page.getByRole('checkbox', { name: 'I have permission to share these PDFs with the group.' }).check()
  await page.getByRole('button', { name: 'Upload PDFs', exact: true }).click()
  await page.getByText('Published 2 PDFs.').waitFor()
  const first = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'First', exact: true }) })
  await first.getByRole('button', { name: 'Rename PDF' }).click()
  await first.getByLabel('New title').fill('Renal — 2022')
  await first.getByRole('button', { name: 'Save title' }).click()
  await page.getByRole('heading', { name: 'Renal — 2022' }).waitFor()
  await page.getByRole('heading', { name: 'Private PDF', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Admin', exact: true }).click()
  await page.getByText('Manage flashcards', { exact: true }).click()
  await page.getByRole('button', { name: 'New flashcard', exact: true }).click()
  await page.getByLabel('Card ID').fill('test-card')
  const editor = page.locator('form').filter({ has: page.getByRole('button', { name: 'Save flashcard draft' }) })
  await editor.getByLabel('Subject', { exact: true }).fill('Biostatistics')
  await editor.getByLabel('Organ system', { exact: true }).fill('Multisystem')
  await editor.getByLabel('Topic', { exact: true }).fill('Test topic')
  await editor.getByLabel('Source or license reference').fill('BlackMed original')
  await editor.getByRole('group', { name: 'Front', exact: true }).getByLabel('Text', { exact: true }).fill('Test card front')
  await editor.getByRole('group', { name: 'Back', exact: true }).getByLabel('Text', { exact: true }).fill('Test card back')
  await editor.getByLabel('Flashcard rights').selectOption('original')
  await page.getByRole('button', { name: 'Save flashcard draft' }).click()
  await page.getByText('Flashcard draft saved.').waitFor()
  await page.getByText('Test card front · Draft').click()
  await page.getByRole('button', { name: 'Publish flashcard', exact: true }).click()
  await page.getByText('Flashcard published.').waitFor()
  await page.getByRole('button', { name: 'Flashcards', exact: true }).click()
  await page.getByLabel('Organ system', { exact: true }).selectOption('Multisystem')
  await page.getByLabel('Topic', { exact: true }).selectOption('Test topic')
  await page.getByRole('button', { name: 'Begin Session', exact: true }).click()
  await page.getByRole('heading', { name: 'Test card front' }).waitFor()
  await page.getByRole('button', { name: 'Reveal answer', exact: true }).click()
  await page.getByText('Test card back', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Admin', exact: true }).click()
  await page.getByText('Manage medical articles', { exact: true }).click()
  await page.getByRole('button', { name: 'New article', exact: true }).click()
  const article = page.locator('form').filter({ has: page.getByRole('button', { name: 'Save article draft' }) })
  await article.getByLabel('Title', { exact: true }).fill('Screening article')
  await article.getByLabel('Subject', { exact: true }).fill('Biostatistics')
  await article.getByLabel('Organ system', { exact: true }).fill('Multisystem')
  await article.getByLabel('Topic', { exact: true }).fill('Screening')
  await article.getByLabel('Source or license reference').fill('BlackMed original')
  await article.getByLabel('Article rights').selectOption('original')
  await article.getByLabel('Heading', { exact: true }).fill('Practice example')
  await article.getByLabel('Body', { exact: true }).fill('Use the counts in the example table.')
  await article.getByLabel('Table (optional, paste tab-separated cells)').fill('Result\tCount\nTrue positive\t8')
  await article.getByLabel('Related question IDs').fill('screening-image')
  await page.getByRole('button', { name: 'Save article draft', exact: true }).click()
  await page.getByText('Article draft saved.').waitFor()
  await page.getByText('Screening article · Draft').click()
  await page.getByRole('button', { name: 'Publish article', exact: true }).click()
  await page.getByText('Article published.').waitFor()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByLabel('Search articles').fill('screening')
  await page.getByRole('button', { name: 'Screening article', exact: true }).click()
  await page.getByRole('cell', { name: 'True positive', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Bookmark', exact: true }).click()
  await page.getByRole('button', { name: 'Bookmarked', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Mark done', exact: true }).click()
  await page.getByRole('button', { name: 'Completed', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Practice related questions', exact: true }).click()
  await page.getByText('Max available based on selection: 1', { exact: false }).waitFor()
  assert.equal(await page.getByLabel('Question IDs (optional)').inputValue(), 'screening-image')
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Bookmarked only' }).check()
  await page.getByRole('button', { name: 'Screening article', exact: true }).click()
  await page.getByRole('button', { name: 'Add a personal note', exact: true }).click()
  await page.getByRole('button', { name: 'Create linked note', exact: true }).click()
  await page.getByLabel('Note', { exact: true }).fill('Revisit the example.')
  await page.getByText('Saved to your account.', { exact: true }).waitFor()
  assert.equal(notes[0].body, 'Revisit the example.')
  assert.equal(notes[0].article_id, articles[0].id)
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click()
  await page.getByRole('button', { name: 'Practice Screening tests', exact: true }).click()
  await page.getByRole('heading', { name: 'Test Composer' }).waitFor()
  assert.equal(await page.getByLabel('Topic', { exact: true }).inputValue(), 'Screening tests')
  await page.getByRole('button', { name: 'Video Library', exact: true }).click()
  await page.getByText('Add a lecture (admin)').click()
  await page.getByLabel('Title', { exact: true }).fill('Test lecture')
  await page.getByLabel('Subject', { exact: true }).fill('Physiology')
  await page.getByLabel('Organ system', { exact: true }).fill('Renal')
  await page.getByLabel('Topic', { exact: true }).fill('Filtration')
  await page.getByLabel('Unlisted YouTube URL').fill('https://youtu.be/M7lc1UVf-VE?t=30')
  await page.getByRole('checkbox', { name: 'I have permission to share this resource' }).check()
  await page.getByRole('button', { name: 'Publish resource', exact: true }).click()
  await page.getByRole('region', { name: 'Video library overview' }).getByRole('button', { name: 'Test lecture', exact: true }).click()
  await page.getByRole('heading', { name: 'Test lecture', exact: true }).waitFor()
  const embed = page.locator('iframe[data-test-player-ready="true"]')
  await embed.waitFor()
  const video = new URL(await embed.getAttribute('src'))
  assert.equal(video.hostname, 'www.youtube-nocookie.com')
  assert.equal(video.pathname, '/embed/M7lc1UVf-VE')
  assert.equal(video.searchParams.has('start'), false)
  assert.equal(links.at(-1).external_ref, 'https://www.youtube.com/watch?v=M7lc1UVf-VE')
  await page.getByRole('button', { name: 'Mark as watched', exact: true }).click()
  await page.getByRole('button', { name: 'Mark as unwatched', exact: true }).waitFor()
  assert.equal(watchProgress[0].status, 'completed')
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click()
  await page.getByRole('button', { name: 'Video Library', exact: true }).click()
  await page.getByRole('region', { name: 'Video library overview' }).getByRole('button', { name: 'Test lecture', exact: true }).click()
  await page.getByLabel('Watched', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Mark as unwatched', exact: true }).click()
  await page.getByRole('button', { name: 'Mark as watched', exact: true }).waitFor()
  assert.equal(watchProgress[0].status, 'in_progress')
  await page.getByRole('button', { name: 'Admin', exact: true }).click()
  await page.getByText('Upload QBank PDF (admin)', { exact: true }).click()
  // A genuine two-page PDF exercises PDF.js and source-image rendering without a remote OCR download.
  const textPages = [
    ['Question Id: 12345', 'Which sample label is sixth? This deliberately long question verifies text extraction and review.',
      'A. First label', 'B. Second label', 'C. Third label', 'D. Fourth label', 'E. Fifth label', 'F. Sixth label', 'Submit'],
    ['Question Id: 12345', 'Correct answer: F', 'This explanation describes the sixth sample label. The source is an original automated test fixture with sufficient text for PDF extraction.'],
  ]
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>']
  for (const [i, lines] of textPages.entries()) {
    const stream = 'BT /F1 12 Tf 30 760 Td ' + lines.map((line, j) => `${j ? '0 -24 Td ' : ''}(${line}) Tj`).join('\n') + ' ET'
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 900 800] /Resources << /Font << /F1 7 0 R >> >> /Contents ${4 + i * 2} 0 R >>`, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`)
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  let fixture = '%PDF-1.4\n'; const offsets = [0]
  for (const [i, object] of objects.entries()) { offsets.push(Buffer.byteLength(fixture)); fixture += `${i + 1} 0 obj\n${object}\nendobj\n` }
  const xref = Buffer.byteLength(fixture)
  fixture += `xref\n0 8\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  const pdfPanel = page.locator('.pdf-import')
  await pdfPanel.getByLabel('QBank PDF', { exact: true }).setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: Buffer.from(fixture) })
  await pdfPanel.getByRole('button', { name: 'Upload PDF privately' }).click()
  await pdfPanel.getByText('PDF saved privately.', { exact: false }).waitFor()
  await pdfPanel.getByRole('button', { name: 'Continue extraction' }).click()
  await pdfPanel.getByText('Extracted 1 question candidates.', { exact: false }).waitFor({ timeout: 30000 })
  assert.equal(pdfImports[0].pages.length, 2)
  assert.equal(pdfImports[0].drafts[0].choices.length, 6)
  assert.equal(pdfImports[0].drafts[0].correct_index, 5)
  await pdfPanel.getByLabel('Topic', { exact: true }).fill('PDF example')
  await pdfPanel.getByLabel('I verified the question').check()
  await pdfPanel.getByRole('button', { name: 'Save review progress' }).click()
  await pdfPanel.getByText('Review progress saved.', { exact: true }).waitFor()
  await pdfPanel.getByLabel('I have permission').check()
  await pdfPanel.getByRole('button', { name: 'Save reviewed questions as drafts' }).click()
  await pdfPanel.getByText('Reviewed questions saved as drafts.', { exact: false }).waitFor({ timeout: 30000 })
  assert.equal(published.at(-1).choices.length, 6)
  assert.equal(published.at(-1).is_published, false)
  assert.ok(published.at(-1).prompt_content.image.path)
  assert.ok(published.at(-1).explanation_content.image.path)
  await page.getByText('Manage flashcards', { exact: true }).click()
  await page.getByText('Upload Anki APKG (up to 4 GiB)', { exact: true }).click()
  await page.getByLabel('Anki deck', { exact: true }).setInputFiles({ name: 'sample.apkg', mimeType: 'application/octet-stream',
    buffer: Buffer.from(zipSync({ 'collection.anki21b': strToU8('placeholder'), media: strToU8('{}'), '0': png })) })
  await page.getByRole('button', { name: 'Upload or resume APKG' }).click()
  await page.getByText('APKG stored privately in R2.', { exact: false }).waitFor()
  assert.equal(apkgJobs.length, 1)
  assert.equal(apkgJobs[0].status, 'uploaded')
  assert.equal(apkgJobs[0].manifest.mediaFiles, 1)
  // Exercise genuine SQLite, zstd, protobuf, cloze rendering and image conversion in a worker.
  await page.getByLabel('Anki deck', { exact: true }).setInputFiles({ name: 'cloze.apkg', mimeType: 'application/octet-stream', buffer: Buffer.from(await ankiFixture(true)) })
  const originalFile = await page.getByLabel('Anki deck', { exact: true }).elementHandle()
  await page.evaluate(input => { window.testAnkiFile = input.files[0] }, originalFile)
  await page.getByRole('button', { name: 'Upload or resume APKG' }).click()
  await page.getByText('APKG stored privately in R2.', { exact: false }).waitFor()
  await page.getByText('Convert APKG into flashcards', { exact: true }).click()
  const convertInput = await page.getByLabel('APKG to convert', { exact: true }).elementHandle()
  await page.evaluate(input => { const transfer = new DataTransfer(); transfer.items.add(window.testAnkiFile); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })) }, convertInput)
  await page.getByRole('button', { name: 'Open conversion preview' }).click()
  await page.getByText('2 cards · 2 media files', { exact: false }).waitFor({ timeout: 30000 })
  await page.getByRole('button', { name: 'Preview next card' }).click()
  await page.getByRole('button', { name: 'Reveal Anki answer' }).waitFor()
  assert.ok((await page.locator('.anki-content').innerText()).includes('[hint]'))
  assert.equal((await page.locator('.anki-content').innerText()).includes('hidden answer'), false)
  await page.getByRole('button', { name: 'Reveal Anki answer' }).click()
  assert.ok((await page.locator('.anki-content').innerText()).includes('hidden answer'))
  await page.locator('.anki-content img').first().waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('.anki-content img')].length === 2 && [...document.querySelectorAll('.anki-content img')].every(img => img.complete && img.naturalWidth > 0))
  assert.equal(await page.evaluate(() => window.ankiPwned), undefined)
  await page.getByLabel('I can share this deck').check()
  failAnkiCheckpointOnce = true
  await page.getByRole('button', { name: 'Convert compatible cards to drafts' }).click()
  await page.getByText('Conversion stopped:', { exact: false }).waitFor({ timeout: 30000 })
  assert.equal(flashcards.filter(c => c.anki_kind === 'cloze').length,2)
  await page.getByRole('button', { name: 'Open conversion preview' }).click()
  await page.getByText('2 cards · 2 media files', { exact: false }).waitFor()
  await page.getByLabel('I can share this deck').check()
  await page.getByRole('button', { name: 'Convert compatible cards to drafts' }).click()
  await page.getByText('2/2 cards processed; 0 skipped.', { exact: false }).waitFor({ timeout: 30000 })
  const importedAnki = flashcards.filter(c => c.anki_kind === 'cloze')
  assert.equal(importedAnki.length, 2)
  assert.ok(importedAnki.every(c => !c.is_published && Object.keys(c.media_assets).length === 2))
  assert.deepEqual(importedAnki.map(c => c.anki_cloze), [1,2])
  await page.getByRole('button', { name: 'Publish converted deck' }).click()
  await page.getByText('They are available in Flashcards.', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Flashcards', exact: true }).click()
  await page.getByLabel('Subject', { exact: true }).selectOption('Imported deck')
  await page.getByRole('button', { name: 'Begin Session', exact: true }).click()
  await page.locator('.anki-content').getByText('[hint]', { exact: true }).waitFor()
  assert.equal((await page.locator('.anki-content').innerText()).includes('hidden answer'), false)
  await page.getByRole('button', { name: 'Reveal answer', exact: true }).click()
  await page.locator('.anki-content').getByText('hidden answer', { exact: true }).waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('.anki-content img')].length === 2 && [...document.querySelectorAll('.anki-content img')].every(img => img.complete && img.naturalWidth > 0))
  await page.screenshot({ path: '/private/tmp/blackmed-anki-review.png', fullPage: true })
  await page.getByRole('button', { name: 'Knew it', exact: true }).click()
  await page.getByRole('button', { name: '1 hour', exact: true }).click()
  await page.locator('.eyebrow').filter({ hasText: /2 \/ 2/ }).waitFor()
  assert.ok(reviews[0].card_id.startsWith('anki-'))
  await page.screenshot({ path: '/private/tmp/blackmed-pdf-review.png', fullPage: true })
  assert.deepEqual(errors, [])
  console.log('Passed mobile Chromium: Anki SQLite/zstd conversion, clozes, images, drafts, publishing and scheduling; existing QBank, PDF, flashcard, notes and upload flows.')
} catch (error) {
  console.error('Screen on failure:', (await page.locator('body').innerText()).slice(-4500))
  console.error('Page errors:', errors)
  throw error
} finally { await browser.close() }
