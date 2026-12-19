import { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import { uploadPrivateMedia, privateFileUrl } from './lib/privateMedia'
import { ANSWER_LETTERS, draftIssues, parsePdfPages, PDF_BUCKET, PDF_LIMIT } from './lib/pdfQuestions'
import { CANONICAL_SUBJECTS, CANONICAL_SYSTEMS } from './lib/qbankTaxonomy'

export default function PdfQuestionImport({ onImported }) {
  const [jobs, setJobs] = useState([])
  const [job, setJob] = useState(null)
  const [busy, setBusy] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [message, setMessage] = useState('')
  const [index, setIndex] = useState(0)
  const [sourceUrl, setSourceUrl] = useState('')
  const [rights, setRights] = useState(false)
  const pdf = useRef(null)
  const fileRef = useRef(null)
  const stop = useRef(false)
  const alive = useRef(true)

  async function list() {
    const { data, error } = await supabase.from('qbank_pdf_imports').select('id,filename,page_count,created_at').order('created_at', { ascending: false }).limit(30)
    if (error) throw new Error('PDF uploads are unavailable. Apply the QBank PDF import database migration first.')
    if (alive.current) setJobs(data)
  }
  useEffect(() => {
    alive.current = true
    list().catch(error => setMessage(error.message))
    return () => { alive.current = false; stop.current = true; pdf.current?.destroy() }
  }, [])
  useEffect(() => () => { if (sourceUrl) URL.revokeObjectURL(sourceUrl) }, [sourceUrl])

  async function persist(next) {
    const { error } = await supabase.from('qbank_pdf_imports').update({ pages: next.pages, drafts: next.drafts }).eq('id', next.id).select('id').single()
    if (error) throw new Error('Could not save progress. Keep this screen open and retry saving.')
    if (alive.current) setJob(next)
  }
  async function attach(file) {
    const reader = await import('./lib/pdfReader')
    const opened = await reader.openPdf(file)
    await pdf.current?.destroy()
    pdf.current = opened
    setSourceUrl(URL.createObjectURL(file))
    return opened
  }
  async function upload(event) {
    event.preventDefault(); setBusy(true); setMessage('Opening PDF…'); stop.current = false
    try {
      if (job) await persist(job)
      const file = fileRef.current.files[0]
      if (!file || file.size > PDF_LIMIT || !/\.pdf$/i.test(file.name)) throw new Error('Choose a PDF up to 100 MB.')
      if (new TextDecoder().decode(await file.slice(0, 5).arrayBuffer()) !== '%PDF-') throw new Error('This file is not a PDF.')
      const opened = await attach(file)
      const { data: auth, error: authError } = await supabase.auth.getUser()
      if (authError || !auth.user) throw new Error('Sign in again.')
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(n => n.toString(16).padStart(2, '0')).join('')
      const { data: existing, error: lookupError } = await supabase.from('qbank_pdf_imports').select('*').eq('sha256', hash).maybeSingle()
      if (lookupError) throw lookupError
      if (existing) { setJob(existing); setIndex(0); setMessage('This PDF is already uploaded. Continue its saved review.'); return }
      const id = crypto.randomUUID()
      const path = `${auth.user.id}/${id}.pdf`
      setMessage('Uploading original PDF privately…')
      await uploadPrivateMedia(PDF_BUCKET, path, file, { contentType: 'application/pdf', onProgress: (sent, total) => setMessage(`Uploading PDF… ${Math.round(sent / total * 100)}%`) })
      const next = { id, filename: file.name, path, sha256: hash, backend: 'r2', page_count: opened.numPages, pages: [], drafts: [], created_by: auth.user.id }
      const { error } = await supabase.from('qbank_pdf_imports').insert(next)
      if (error) throw new Error('The PDF uploaded, but its import record was not confirmed. Refresh the saved imports before retrying.')
      setJob(next); setIndex(0); await list(); setMessage('PDF saved privately. Start extraction to create the review queue.')
    } catch (error) { setMessage(error.message) } finally { setBusy(false) }
  }
  async function resume(id) {
    setBusy(true); setMessage('Opening saved PDF…')
    try {
      if (job) await persist(job)
      const { data, error } = await supabase.from('qbank_pdf_imports').select('*').eq('id', id).single()
      if (error) throw error
      const response = await fetch(await privateFileUrl(PDF_BUCKET, data.path, data.backend))
      if (!response.ok) throw new Error('Could not download the private PDF.')
      const file = await response.blob()
      await attach(file); setJob(data); setIndex(0); setMessage('Saved import opened.')
    } catch (error) { setMessage(error.message) } finally { setBusy(false) }
  }
  async function extract() {
    setBusy(true); setExtracting(true); stop.current = false
    let worker
    let next = { ...job, pages: [...job.pages] }
    try {
      const { extractPage } = await import('./lib/pdfReader')
      const { createWorker } = await import('tesseract.js')
      const ocr = { recognize: async canvas => {
        if (!worker) {
          setMessage('Preparing local OCR. The first run downloads the recognition engine…')
          worker = await createWorker('eng')
        }
        return worker.recognize(canvas)
      } }
      for (let n = next.pages.length + 1; n <= next.page_count; n++) {
        if (stop.current) break
        setMessage(`Extracting page ${n} of ${next.page_count}…`)
        const page = await extractPage(pdf.current, n, ocr)
        next.pages.push(page)
        await persist(next)
      }
      // Preserve edits when reopening a completed queue; never reparse it implicitly.
      if (next.pages.length === next.page_count && !next.drafts.length) {
        const parsed = parsePdfPages(next.pages, `pdf-${next.id.slice(0, 8)}`)
        next = { ...next, drafts: parsed.questions }
        await persist(next)
        setMessage(`Extracted ${parsed.questions.length} question candidates. ${parsed.unassigned.length} unassigned page(s); inspect the page log below.`)
      } else setMessage(`Paused after ${next.pages.length} pages. Continue extraction when ready.`)
    } catch (error) { setJob(next); setMessage(error.message + ' Retry to continue from the last extracted page.') }
    finally { await worker?.terminate(); if (alive.current) { setBusy(false); setExtracting(false) } }
  }
  const q = job?.drafts[index]
  const issues = q ? [...draftIssues(q), ...(q.pages.some(p => p > job.page_count) ? ['Source page exceeds this PDF.'] : [])] : []
  function edit(changes) {
    setJob(current => ({ ...current, drafts: current.drafts.map((draft, i) => i === index ? { ...draft, ...changes, reviewed: false } : draft) }))
  }
  async function saveReview() {
    setBusy(true)
    try { await persist(job); setMessage('Review progress saved.') } catch (e) { setMessage(e.message) } finally { setBusy(false) }
  }
  async function transfer() {
    const selected = job.drafts.filter(draft => draft.reviewed && !draft.saved && !draft.excluded)
    if (!rights || !selected.length || selected.some(draft => draftIssues(draft).length)) return
    setBusy(true); setMessage('Saving reviewed questions as unpublished drafts…')
    let next = job
    try {
      await persist(next)
      const { data: auth, error: authError } = await supabase.auth.getUser()
      if (authError || !auth.user) throw new Error('Sign in again before saving drafts.')
      const { pageImage } = await import('./lib/pdfReader')
      for (const draft of selected) {
        const source = `${job.filename} · import ${job.id}`.slice(0, 400)
        const { data: previous, error: readError } = await supabase.from('qbank_questions').select('external_id,source,prompt,is_published').eq('external_id', draft.external_id).maybeSingle()
        if (readError) throw readError
        if (previous && (previous.source !== source || previous.prompt !== draft.prompt || previous.is_published)) throw new Error(`ID ${draft.external_id} already exists. Inspect the draft list before retrying.`)
        if (!previous) {
          async function asset(numbers, context) {
            if (!numbers.length) return null
            const image = await pageImage(pdf.current, numbers)
            const path = `${auth.user.id}/${crypto.randomUUID()}.webp`
            const backend = await uploadPrivateMedia('blackmed-qbank-media', path, image, { contentType: 'image/webp' })
            return { image: { path, alt: `${context} source pages ${numbers.join(', ')}`, ...(backend && { backend }) }, options: [], table: null }
          }
          const row = { external_id: draft.external_id, topic: draft.topic.trim(), subject: draft.subject.trim() || null,
            organ_system: draft.organ_system.trim() || null, prompt: draft.prompt.trim(), choices: draft.choices.map(c => c.trim()),
            correct_index: draft.correct_index, explanation: draft.explanation.trim(), source, source_page: draft.source_page,
            rights: 'licensed', is_published: false,
            prompt_content: await asset([draft.pages[0]], 'Question'), explanation_content: await asset(draft.pages.slice(1), 'Explanation') }
          const { error } = await supabase.from('qbank_questions').insert(row)
          if (error) throw error
        }
        next = { ...next, drafts: next.drafts.map(item => item.external_id === draft.external_id ? { ...item, saved: true } : item) }
        await persist(next)
      }
      onImported(); setMessage('Reviewed questions saved as drafts. Publish them from Question Manager when ready.')
    } catch (error) { setJob(next); setMessage(`Save stopped: ${error.message} Check the draft list before retrying.`) }
    finally { setBusy(false) }
  }

  return <details className="study-panel qbank-panel pdf-import">
    <summary>Upload QBank PDF (admin)</summary>
    <p>Upload up to 100 MB and 500 pages. Extraction runs on this device. Keep this tab open; saved page progress can be resumed.</p>
    <form onSubmit={upload}><label>QBank PDF<input ref={fileRef} type="file" accept=".pdf,application/pdf" required disabled={busy} /></label>
      <button disabled={busy}>Upload PDF privately</button></form>
    <label>Saved PDF imports<select value={job?.id || ''} disabled={busy} onChange={e => e.target.value && resume(e.target.value)}>
      <option value="">Choose an import</option>{jobs.map(item => <option key={item.id} value={item.id}>{item.filename} · {item.page_count} pages</option>)}
    </select></label>
    {message && <p role="status">{message}</p>}
    {job && <>
      <p>{job.filename} · {job.pages.length}/{job.page_count} pages extracted · {job.drafts.length} question candidates</p>
      <progress value={job.pages.length} max={job.page_count} aria-label="PDF extraction progress" />
      {(job.pages.length < job.page_count || !job.drafts.length) && <button disabled={busy} onClick={extract}>Continue extraction</button>}
      {extracting && <button type="button" onClick={() => { stop.current = true; setMessage('Pausing after this page…') }}>Pause after current page</button>}
      <details><summary>Extraction page log</summary>{job.pages.map(page => <p key={page.number}>Page {page.number}: {page.method} {page.confidence != null && `· confidence ${Math.round(page.confidence)}%`}</p>)}</details>
      {q && <fieldset disabled={busy || q.saved}>
        <legend>Review question {index + 1} of {job.drafts.length}{q.saved && ' · saved as draft'}{q.excluded && ' · ignored'}</legend>
        <button type="button" onClick={() => edit({ excluded: !q.excluded })}>{q.excluded ? 'Restore candidate' : 'Ignore candidate'}</button>
        <label>Question ID<input value={q.external_id} maxLength={64} onChange={e => edit({ external_id: e.target.value })} /></label>
        <p>Source question ID: {q.sourceId || 'not detected'} · PDF pages {q.pages.join(', ')}</p>
        <label>Source pages (comma separated)<input value={q.pages.join(',')} onChange={e => {
          const pages = e.target.value.split(',').filter(Boolean).map(Number)
          edit({ pages, source_page: String(pages[0] || '') })
        }} /></label>
        <label>Subject<input list="pdf-subjects" maxLength={100} value={q.subject} onChange={e => edit({ subject: e.target.value })} /></label>
        <datalist id="pdf-subjects">{CANONICAL_SUBJECTS.map(s => <option key={s}>{s}</option>)}</datalist>
        <label>System<input list="pdf-systems" maxLength={100} value={q.organ_system} onChange={e => edit({ organ_system: e.target.value })} /></label>
        <datalist id="pdf-systems">{CANONICAL_SYSTEMS.map(s => <option key={s.name}>{s.name}</option>)}</datalist>
        <label>Topic<input value={q.topic} maxLength={100} onChange={e => edit({ topic: e.target.value })} /></label>
        <label>Question<textarea rows={7} value={q.prompt} onChange={e => edit({ prompt: e.target.value })} /></label>
        {q.choices.map((choice, i) => <label key={i}>Option {ANSWER_LETTERS[i]}<textarea rows={2} value={choice} onChange={e => edit({ choices: q.choices.map((c, j) => j === i ? e.target.value : c) })} /></label>)}
        <div className="filter-row"><button type="button" disabled={q.choices.length >= 8} onClick={() => edit({ choices: [...q.choices, ''] })}>Add choice</button>
          <button type="button" disabled={q.choices.length <= 3} onClick={() => edit({ choices: q.choices.slice(0, -1), correct_index: -1 })}>Remove last choice</button></div>
        <label>Correct answer<select value={q.correct_index} onChange={e => edit({ correct_index: Number(e.target.value) })}>
          <option value={-1}>Select from source</option>{q.choices.map((_, i) => <option key={i} value={i}>{ANSWER_LETTERS[i]}</option>)}
        </select></label>
        <label>Explanation<textarea rows={9} value={q.explanation} onChange={e => edit({ explanation: e.target.value })} /></label>
        {issues.map(issue => <p key={issue}>{issue}</p>)}
        <label><input type="checkbox" checked={q.reviewed} disabled={issues.length > 0 || q.excluded} onChange={e => setJob(current => ({ ...current, drafts: current.drafts.map((d, i) => i === index ? { ...d, reviewed: e.target.checked } : d) }))} /> I verified the question, answer, explanation and source pages.</label>
      </fieldset>}
      {q && <>
        <div className="filter-row"><button disabled={busy || index === 0} onClick={() => setIndex(i => i - 1)}>Previous candidate</button>
          <button disabled={busy || index + 1 === job.drafts.length} onClick={() => setIndex(i => i + 1)}>Next candidate</button>
          <button disabled={busy} onClick={saveReview}>Save review progress</button></div>
        <button type="button" onClick={async () => {
          const tab = window.open('about:blank', '_blank'); if (tab) tab.opener = null
          try {
            const url = await privateFileUrl(PDF_BUCKET, job.path, job.backend)
            if (tab) tab.location.replace(`${url}#page=${q.pages[0]}`)
            else setMessage('Allow a new tab, then retry opening the source.')
          } catch { tab?.close(); setMessage('Could not open the original PDF. Try again.') }
        }}>Open original PDF at source page</button>
        <iframe title="Original QBank PDF" src={`${sourceUrl}#page=${q.pages[0]}`} width="100%" height="500" />
        <label><input type="checkbox" checked={rights} disabled={busy} onChange={e => setRights(e.target.checked)} /> I have permission to share these questions with BlackMed members.</label>
        <button disabled={busy || !rights || !job.drafts.some(d => d.reviewed && !d.saved)} onClick={transfer}>Save reviewed questions as drafts</button>
      </>}
      {!!job.pages.length && <button disabled={busy} onClick={() => {
        setIndex(job.drafts.length)
        setJob(current => ({ ...current, drafts: [...current.drafts, { external_id: `pdf-${current.id.slice(0, 8)}-manual-${current.drafts.length + 1}`,
          sourceId: '', source_page: '1', prompt: '', choices: ['', '', ''], correct_index: -1, explanation: '', topic: '', subject: '', organ_system: '', pages: [1], reviewed: false }] }))
      }}>Add a missed question manually</button>}
    </>}
  </details>
}
