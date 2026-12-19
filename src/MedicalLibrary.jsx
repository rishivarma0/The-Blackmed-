import { useEffect, useRef, useState } from 'react'
import { QuestionContent } from './QuestionContent'
import { LIBRARY_MEDIA_BUCKET, listColumns } from './lib/medicalLibrary'
import { supabase } from './lib/supabase'

function ArticleReader({ item, progress, onSave, onBack, onQuestions, onNote }) {
  const [index, setIndex] = useState(Math.min(progress.last_section ?? 0, item.sections.length - 1))
  const [focus, setFocus] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const articleText = useRef(null)
  const section = item.sections[index]
  const highlight = progress.highlights?.[index]
  const position = highlight ? section.body.indexOf(highlight) : -1

  async function save(changes) {
    setSaving(true)
    setError('')
    try {
      await onSave(changes)
    } catch {
      setError('Could not save reading progress. Try again.')
    } finally {
      setSaving(false)
    }
  }

  function navigate(target) {
    setIndex(target)
    save({ last_section: target })
  }

  function markSelection() {
    const selection = window.getSelection()
    const text = selection?.toString().trim()
    if (!text || !articleText.current?.contains(selection.anchorNode) || !articleText.current.contains(selection.focusNode)) return
    save({ highlights: { ...progress.highlights, [index]: text.slice(0, 500) } })
  }

  return <article className={focus ? 'study-panel library-reader library-focus' : 'study-panel library-reader'}>
    <div className="filter-row">
      <button type="button" disabled={saving} onClick={onBack}>Back to library</button>
      <button type="button" aria-pressed={focus} onClick={() => setFocus(!focus)}>{focus ? 'Exit focus' : 'Focus mode'}</button>
      <button type="button" aria-pressed={!!progress.bookmarked} disabled={saving}
        onClick={() => save({ bookmarked: !progress.bookmarked })}>{progress.bookmarked ? 'Bookmarked' : 'Bookmark'}</button>
      <button type="button" aria-pressed={!!progress.completed} disabled={saving}
        onClick={() => save({ completed: !progress.completed })}>{progress.completed ? 'Completed' : 'Mark done'}</button>
    </div>
    <h1>{item.title}</h1>
    <p>{item.subject} · {item.organ_system} · {item.topic}</p>
    <details><summary>Contents</summary>
      <ol>{item.sections.map((entry, i) => <li key={i}><button type="button" disabled={saving}
        aria-current={i === index ? 'step' : undefined} onClick={() => navigate(i)}>{entry.heading}</button></li>)}</ol>
    </details>
    {error && <p role="alert">{error}</p>}
    <section>
      <h2>{section.heading}</h2>
      <p className="library-body" ref={articleText}>{position < 0 ? section.body : <>
        {section.body.slice(0, position)}<mark>{highlight}</mark>{section.body.slice(position + highlight.length)}
      </>}</p>
      <QuestionContent content={section} bucket={LIBRARY_MEDIA_BUCKET} />
      <div className="filter-row">
        <button type="button" disabled={saving} onClick={markSelection}>Highlight selection</button>
        {highlight && <button type="button" disabled={saving} onClick={() => save({ highlights: { ...progress.highlights, [index]: '' } })}>Clear highlight</button>}
        <button type="button" disabled={index === 0 || saving} onClick={() => navigate(index - 1)}>Previous section</button>
        <button type="button" disabled={index === item.sections.length - 1 || saving} onClick={() => navigate(index + 1)}>Next section</button>
      </div>
    </section>
    <p><small>Source · {item.source}</small></p>
    <div className="filter-row">
      {!!item.question_ids.length && <button type="button" disabled={saving} onClick={() => onQuestions(item.question_ids)}>Practice related questions</button>}
      <button type="button" disabled={saving} onClick={() => onNote(item)}>Add a personal note</button>
    </div>
  </article>
}

export default function MedicalLibrary({ userId, onQuestions, onNote }) {
  const [list, setList] = useState([])
  const [progress, setProgress] = useState({})
  const [active, setActive] = useState(null)
  const [search, setSearch] = useState('')
  const [bookmarks, setBookmarks] = useState(false)
  const [subject, setSubject] = useState('')
  const [system, setSystem] = useState('')
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setBusy(true)
    setError('')
    Promise.all([
      supabase.from('medical_articles').select(listColumns).eq('is_published', true).order('title').abortSignal(signal),
      supabase.from('medical_article_progress').select('article_id,completed,bookmarked,last_section,highlights').eq('user_id', userId).abortSignal(signal),
    ]).then(([articles, reading]) => {
      if (signal.aborted) return
      if (articles.error || reading.error) throw new Error('Offline')
      setList(articles.data)
      setProgress(Object.fromEntries(reading.data.map(row => [row.article_id, row])))
    }).catch(() => { if (!signal.aborted) setError('Could not load the library.') })
      .finally(() => { if (!signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [userId, retry])

  async function open(id) {
    setBusy(true)
    setError('')
    try {
      const { data, error } = await supabase.from('medical_articles').select('*').eq('id', id).eq('is_published', true).single()
      if (error) throw error
      setActive(data)
    } catch {
      setError('Could not open this article.')
    } finally {
      setBusy(false)
    }
  }

  async function save(changes) {
    const row = { user_id: userId, article_id: active.id, ...changes }
    const { data, error } = await supabase.from('medical_article_progress')
      .upsert(row, { onConflict: 'user_id,article_id', defaultToNull: false }).select().single()
    if (error) throw error
    setProgress(current => ({ ...current, [active.id]: data }))
  }

  if (active) return <ArticleReader key={active.id} item={active} progress={progress[active.id] ?? {}}
    onSave={save} onBack={() => setActive(null)} onQuestions={onQuestions} onNote={onNote} />
  const subjects = list.filter(item => !subject || item.subject === subject)
  const systems = subjects.filter(item => !system || item.organ_system === system)
  const options = (items, field) => [...new Set(items.map(item => item[field]))].sort()
  const shown = systems.filter(item => (!topic || item.topic === topic) && (!bookmarks || progress[item.id]?.bookmarked) &&
    [item.title, item.subject, item.organ_system, item.topic].some(text => text.toLowerCase().includes(search.trim().toLowerCase())))
  return <section className="study">
    <header className="view-heading"><h1>Library Folio</h1><p>Browse your medical articles and saved reading.</p></header>
    <article className="study-panel">
      <div className="resource-form">
        <label>Search articles<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <div className="flashcard-filters">
          <label>Subject<select aria-label="Library subject" value={subject} onChange={event => { setSubject(event.target.value); setSystem(''); setTopic('') }}>
            <option value="">All subjects</option>{options(list, 'subject').map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label>Organ system<select aria-label="Library organ system" value={system} onChange={event => { setSystem(event.target.value); setTopic('') }}>
            <option value="">All systems</option>{options(subjects, 'organ_system').map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label>Topic<select aria-label="Library topic" value={topic} onChange={event => setTopic(event.target.value)}>
            <option value="">All topics</option>{options(systems, 'topic').map(value => <option key={value}>{value}</option>)}
          </select></label>
        </div>
        <label><input type="checkbox" checked={bookmarks} onChange={event => setBookmarks(event.target.checked)} /> Bookmarked only</label>
      </div>
      {busy && <p role="status">Loading articles…</p>}
      {error && <p role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
      {!busy && !error && !shown.length && <p>{list.length ? 'No articles match these filters.' : 'No articles have been published yet.'}</p>}
      <ul className="library-shelf">{shown.map(item => <li key={item.id}>
        <button type="button" disabled={busy} aria-labelledby={`library-title-${item.id}`}
          aria-describedby={`library-meta-${item.id}`} onClick={() => open(item.id)}><strong id={`library-title-${item.id}`}>{item.title}</strong>
          <small id={`library-meta-${item.id}`}>{item.subject} · {item.organ_system} · {item.topic}{progress[item.id]?.completed && ' · Completed'}</small>
        </button>
      </li>)}</ul>
    </article>
  </section>
}
