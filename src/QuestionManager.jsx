import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { QuestionContent, QuestionImage } from './QuestionContent'
import { QuestionImport } from './QuestionBank'
import PdfQuestionImport from './PdfQuestionImport'
import { ANSWER_LETTERS, draftIssues } from './lib/pdfQuestions'

const pageSize = 25

function DraftEditor({ question, onSaved, onCancel }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function save(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const choices = [...ANSWER_LETTERS].map(letter => String(data.get(`option_${letter.toLowerCase()}`) || '').trim())
    while (choices.length && !choices.at(-1)) choices.pop()
    const changes = { external_id: question.external_id, choices, correct_index: ANSWER_LETTERS.indexOf(data.get('correct_option')),
      topic: String(data.get('topic') || '').trim(), prompt: String(data.get('question') || '').trim(),
      explanation: String(data.get('explanation') || '').trim(), rights: String(data.get('rights') || ''), source: String(data.get('source') || '').trim() }
    const errors = draftIssues(changes)
    if (!['original', 'licensed'].includes(changes.rights) || !changes.source || changes.source.length > 400) errors.push('Supply rights and a source up to 400 characters.')
    if (errors.length) {
      setMessage(errors.join(' '))
      return
    }
    setBusy(true)
    setMessage('')
    const external_id = changes.external_id
    delete changes.external_id
    changes.subject = String(data.get('subject') ?? '').trim() || null
    changes.organ_system = String(data.get('organ_system') ?? '').trim() || null
    try {
      const { data: saved, error } = await supabase.from('qbank_questions').update(changes)
        .eq('external_id', external_id).eq('is_published', false).select('external_id').maybeSingle()
      if (error) throw error
      if (!saved) setMessage('This question is no longer a draft. Refresh the list to continue.')
      else onSaved()
    } catch {
      setMessage('Could not save the draft. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <form className="resource-form" onSubmit={save}>
    <label>Subject <input name="subject" defaultValue={question.subject ?? ''} maxLength={100} /></label>
    <label>Organ system <input name="organ_system" defaultValue={question.organ_system ?? ''} maxLength={100} /></label>
    <label>Topic <input name="topic" defaultValue={question.topic} required maxLength={100} /></label>
    <label>Question <textarea name="question" defaultValue={question.prompt} required maxLength={4000} /></label>
    {Array.from(ANSWER_LETTERS, (letter, index) => <label key={letter}>Option {letter}
      <input name={`option_${letter.toLowerCase()}`} defaultValue={question.choices[index] ?? ''} required={index < 3} maxLength={500} />
    </label>)}
    <label>Correct option <select name="correct_option" defaultValue={ANSWER_LETTERS[question.correct_index]}>
      {Array.from(ANSWER_LETTERS, letter => <option key={letter}>{letter}</option>)}
    </select></label>
    <label>Explanation <textarea name="explanation" defaultValue={question.explanation} required maxLength={6000} /></label>
    <label>Rights <select name="rights" defaultValue={question.rights}><option>original</option><option>licensed</option></select></label>
    <label>Source <input name="source" defaultValue={question.source} required maxLength={400} /></label>
    <div className="filter-row">
      <button disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
    {message && <p role="alert">{message}</p>}
  </form>
}

export default function QuestionManager() {
  const [published, setPublished] = useState(false)
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  const [selected, setSelected] = useState([])
  const [editing, setEditing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    supabase.rpc('blackmed_qbank', { action: 'admin_list', args: { published, offset: page * pageSize } })
      .abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (!controller.signal.aborted) setResult({ data: data ?? [], error })
      })
    return () => controller.abort()
  }, [published, page, revision])

  function refresh(nextPage = page) {
    setPage(nextPage)
    setResult(null)
    setSelected([])
    setEditing(null)
    setRevision(value => value + 1)
  }

  async function changePublication() {
    if (busy || !selected.length) return
    setBusy(true)
    setMessage(null)
    try {
      const { data, error } = await supabase.from('qbank_questions').update({ is_published: !published })
        .eq('is_published', published).in('external_id', selected).select('external_id')
      if (error) throw error
      setMessage({ text: `${published ? 'Unpublished' : 'Published'} ${data.length} of ${selected.length} selected questions.` })
      refresh(0)
    } catch {
      setMessage({ error: true, text: 'Could not confirm the update. Refresh the list before retrying.' })
    } finally {
      setBusy(false)
    }
  }

  const rows = result?.data.slice(0, pageSize) ?? []
  return <section className="study qbank-panel" aria-label="Question Manager">
    <h2>Question Manager</h2>
    <PdfQuestionImport onImported={() => { setPublished(false); refresh(0) }} />
    <QuestionImport onImported={() => { setPublished(false); refresh(0) }} />
    <div className="filter-row" aria-label="Question status">
      <button type="button" aria-pressed={!published} disabled={busy || Boolean(editing)}
        onClick={() => { setPublished(false); setMessage(null); refresh(0) }}>Drafts</button>
      <button type="button" aria-pressed={published} disabled={busy || Boolean(editing)}
        onClick={() => { setPublished(true); setMessage(null); refresh(0) }}>Published</button>
    </div>
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    {!result ? <p role="status">Loading questions…</p> : result.error ? <p role="alert">
      Could not load questions. <button onClick={() => refresh()}>Retry</button>
    </p> : !rows.length ? <p>No {published ? 'published questions' : 'drafts'} on this page.</p> : <>
      <div className="filter-row">
        <button disabled={busy || Boolean(editing)} onClick={() =>
          setSelected(selected.length === rows.length ? [] : rows.map(q => q.external_id))
        }>{selected.length === rows.length ? 'Clear selection' : 'Select this page'}</button>
        <button disabled={busy || Boolean(editing) || !selected.length} onClick={changePublication}>
          {published ? 'Unpublish selected' : 'Publish selected'}
        </button>
      </div>
      {rows.map(q => <article className="study-panel qbank-panel" key={q.external_id}>
        <label className="study-option"><input type="checkbox" checked={selected.includes(q.external_id)}
          disabled={busy || Boolean(editing)} onChange={event => setSelected(current => event.target.checked
            ? [...current, q.external_id] : current.filter(id => id !== q.external_id))} />
          Select {q.external_id}
        </label>
        <h3>{q.topic}</h3>
        <p>{q.prompt}</p>
        {editing === q.external_id ? <DraftEditor question={q} onCancel={() => setEditing(null)} onSaved={() => {
          setMessage({ text: 'Draft updated.' })
          refresh()
        }} /> : <details>
          <summary>Preview {q.external_id}</summary>
          <QuestionContent content={q.prompt_content} />
          <ol type="A">{q.choices.map((option, i) => {
            const image = q.prompt_content?.options?.[i]
            return <li key={i}>{option}{i === q.correct_index && ' (correct)'}
              {image && <QuestionImage image={image} />}
            </li>
          })}</ol>
          <p>{q.explanation}</p>
          <QuestionContent content={q.explanation_content} />
          <p>{q.rights} · {q.source}{q.source_page && ' · p. ' + q.source_page}</p>
          {!published && <button type="button" disabled={busy || Boolean(editing)}
            onClick={() => setEditing(q.external_id)}>Edit draft</button>}
        </details>}
      </article>)}
    </>}
    {(page > 0 || result?.data.length > pageSize) && <div className="filter-row">
      <button disabled={!page || busy || Boolean(editing)} onClick={() => refresh(page - 1)}>Previous page</button>
      <button disabled={!(result?.data.length > pageSize) || busy || Boolean(editing)} onClick={() => refresh(page + 1)}>Next page</button>
    </div>}
  </section>
}
