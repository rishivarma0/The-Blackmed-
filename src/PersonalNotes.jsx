import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'

function NoteEditor({ note, onSave, onClose, onDelete }) {
  const [draft, setDraft] = useState(note)
  const [saved, setSaved] = useState(note)
  const [status, setStatus] = useState('')
  const [retry, setRetry] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const dirty = ['title','subject','organ_system','body','question_id'].some(field => draft[field] !== saved[field])

  useEffect(() => {
    if (!dirty || status === 'saving' || status === 'error') return
    const timer = setTimeout(async () => {
      setStatus('saving')
      try {
        const next = await onSave(draft, saved.updated_at)
        setSaved(next)
        setDraft(current => current === draft ? next : current)
        setStatus('saved')
      } catch {
        setStatus('error')
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [dirty, draft, saved.updated_at, status, retry, onSave])

  function change(field, value) {
    setDraft(current => ({ ...current, [field]: value }))
    if (status === 'error') setStatus('')
  }

  return <article className="study-panel">
    <button type="button" onClick={onClose} disabled={status === 'saving' || (dirty && status !== 'error')}>Back to notes</button>
    <div className="resource-form">
      <label>Title<input maxLength={160} value={draft.title} onChange={event => change('title', event.target.value)} /></label>
      <label>Subject<input maxLength={100} value={draft.subject ?? ''} onChange={event => change('subject', event.target.value)} /></label>
      <label>Organ system<input maxLength={100} value={draft.organ_system ?? ''} onChange={event => change('organ_system', event.target.value)} /></label>
      <label>Linked question ID<input maxLength={64} value={draft.question_id ?? ''} onChange={event => change('question_id', event.target.value.trim())} /></label>
      {draft.article_id && <p>Linked to a medical library article.</p>}
      <label>Note<textarea rows={10} maxLength={16000} value={draft.body} onChange={event => change('body', event.target.value)} /></label>
    </div>
    <p role="status">{status === 'error' ? 'Could not save. Check the title and question ID, or reopen the note if it changed on another device.' :
      dirty ? 'Saving changes…' : status === 'saved' ? 'Saved to your account.' : ''}</p>
    {status === 'error' && <button type="button" onClick={() => { setStatus(''); setRetry(value => value + 1) }}>Retry save</button>}
    {confirm ? <div className="filter-row">
      <button type="button" onClick={() => onDelete(saved)} disabled={status === 'saving'}>Delete this note</button>
      <button type="button" onClick={() => setConfirm(false)}>Keep note</button>
    </div> : <button type="button" onClick={() => setConfirm(true)} disabled={status === 'saving'}>Delete</button>}
  </article>
}

export default function PersonalNotes({ userId, seed, onSeedConsumed, onFindQuestion }) {
  const [list, setList] = useState([])
  const [active, setActive] = useState(null)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    supabase.from('personal_study_notes').select('*').eq('user_id', userId)
      .order('updated_at', { ascending: false }).abortSignal(controller.signal)
      .then(({ data, error }) => {
        if (controller.signal.aborted) return
        if (error) setError('Could not load your notes.')
        else { setList(data); setError('') }
        setBusy(false)
      })
    return () => controller.abort()
  }, [userId, revision])

  async function create(context = {}) {
    setBusy(true)
    setError('')
    const row = { user_id: userId, title: 'Untitled note', ...context }
    const { data, error } = await supabase.from('personal_study_notes').insert(row).select().single()
    if (error) setError('Could not create the note.')
    else { setList(current => [data, ...current]); setActive(data); onSeedConsumed() }
    setBusy(false)
  }

  async function save(draft, version) {
    const { title, subject, organ_system, body, question_id } = draft
    if (!title.trim() || (question_id && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(question_id))) throw new Error('Invalid note')
    const { data, error } = await supabase.from('personal_study_notes')
      .update({ title, subject, organ_system, body, question_id: question_id || null, updated_at: new Date().toISOString() })
      .eq('id', draft.id).eq('user_id', userId).eq('updated_at', version).select().single()
    if (error) throw error
    setList(current => [data, ...current.filter(note => note.id !== data.id)])
    return data
  }

  async function remove(note) {
    const { data, error } = await supabase.from('personal_study_notes').delete()
      .eq('id', note.id).eq('user_id', userId).eq('updated_at', note.updated_at).select('id').single()
    if (error || !data) { setError('Could not delete the current version of this note.'); return }
    setList(current => current.filter(row => row.id !== note.id))
    setActive(null)
  }

  const query = search.trim().toLowerCase()
  const visible = list.filter(note => [note.title, note.subject, note.organ_system, note.body]
    .some(value => value?.toLowerCase().includes(query)))
  return <section className="study">
    <header className="view-heading"><h1>My Notes</h1><p>Your personal collection of study notes.</p></header>
    {error && <p role="alert">{error} {!active && <button type="button" onClick={() => setRevision(value => value + 1)}>Reload</button>}</p>}
    {active ? <NoteEditor key={active.id} note={active} onSave={save} onClose={() => setActive(null)} onDelete={remove} /> :
      <div className="notes-workspace">
        <aside className="notes-collections"><h2>Collections</h2><p className="notes-collection-active">All Notes <strong>{list.length}</strong></p></aside>
        <article className="notes-list">
        <header><h2>All Notes</h2><small>{visible.length} {visible.length === 1 ? 'note' : 'notes'}</small></header>
        <div className="filter-row">
          <button type="button" disabled={busy} onClick={() => create(seed ?? {})}>{seed ? 'Create linked note' : 'New note'}</button>
          {seed && <button type="button" onClick={onSeedConsumed}>Clear link</button>}
        </div>
        <label>Search notes<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {!visible.length && !busy && <div className="study-empty">
          <h2>No Notes Found</h2>
          <p>{list.length ? 'No notes match your search.' : 'Create a note here or start one while reviewing a question.'}</p>
          {!list.length && <button type="button" onClick={onFindQuestion}>Find a Question to Study</button>}
        </div>}
        <ul className="library-articles">{visible.map(note => <li key={note.id}>
          <button type="button" onClick={() => setActive(note)}>{note.title}</button>
          <small>{[note.subject, note.organ_system, note.question_id].filter(Boolean).join(' · ')}</small>
        </li>)}</ul>
        </article>
      </div>}
  </section>
}
