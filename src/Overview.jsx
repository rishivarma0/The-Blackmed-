import { useEffect, useState } from 'react'
import { loadFlashcards } from './lib/flashcards'
import { supabase } from './lib/supabase'
import StudyReadiness from './StudyReadiness'
import { starterQuestions } from './StudyWorkspace'
import { importPractice, loadReviews } from './lib/studyProgress'

async function loadResults(userId, signal) {
  const results = new Map()
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('practice_results')
      .select('deck,question_id,is_correct').eq('user_id', userId)
      .order('deck').order('question_id').range(offset, offset + pageSize - 1)
      .abortSignal(signal)
    if (error) throw error
    for (const row of data) results.set(`${row.deck}:${row.question_id}`, row.is_correct)
    if (data.length < pageSize) return results
  }
}

async function loadReadiness(signal) {
  const { data, error } = await supabase.rpc('blackmed_qbank', { action: 'readiness' }).abortSignal(signal)
  if (error) throw error
  return data
}

function CompetencyRadar({ categories = [] }) {
  const [group, setGroup] = useState('Subject')
  const rows = categories.filter(row => row.kind === group && row.answered > 0).slice(0, 6)
  const points = rows.map((row, index) => {
    const angle = index * 2 * Math.PI / rows.length - Math.PI / 2
    const accuracy = row.correct / row.answered
    const x = 50 + Math.cos(angle) * 46 * accuracy
    const y = 50 + Math.sin(angle) * 46 * accuracy
    return { ...row, x, y, accuracy }
  })
  return <article className="study-panel competency-panel">
    <h2>Competency Radar</h2>
    <div className="competency-tabs" role="group" aria-label="Competency category">
      {['Subject', 'Organ system'].map(value => <button key={value} type="button" aria-pressed={group === value}
        onClick={() => setGroup(value)}>{value === 'Subject' ? 'Subjects' : 'Systems'}</button>)}
    </div>
    {points.length >= 3 ? <>
      <div className="radar-plot" aria-hidden="true">
        {[20, 40, 60, 80, 100].map(size => <div className="radar-ring" key={size} style={{ width: size + '%' }} />)}
        <div className="radar-area" style={{ clipPath: `polygon(${points.map(point => `${point.x}% ${point.y}%`).join(', ')})` }} />
        {points.map(point => <span key={point.label} className="radar-point" style={{ left: point.x + '%', top: point.y + '%' }} />)}
      </div>
      <dl className="competency-legend">{points.map(point => <div key={point.label}>
        <dt>{point.label}</dt><dd>{Math.round(point.accuracy * 100)}%</dd>
      </div>)}</dl>
    </> : <p>Answer questions in at least three {group === 'Subject' ? 'subjects' : 'systems'} to see this chart.</p>}
  </article>
}

function TestScoreTrend({ recent = [] }) {
  return <article className="study-panel test-score-trend">
    <h2>Overall Score Over Time</h2>
    {recent.length < 2 ? <p>Complete at least two tests to see your score trend.</p> :
      <ol>{[...recent].reverse().map(test => <li key={test.id}>
        <time dateTime={test.finished_at}>{new Date(test.finished_at).toLocaleDateString()}</time>
        <progress value={test.correct} max={test.total} aria-label="Test score" />
        <strong>{Math.round(100 * test.correct / test.total)}%</strong>
      </li>)}</ol>}
  </article>
}

export default function Overview({ userId, onNavigate, onPracticeTopic, reports = false }) {
  const [snapshot, setSnapshot] = useState({ results: null, reviews: null, readiness: null, flashcards: null, status: 'loading' })
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      controller.abort()
      setSnapshot({ results: null, reviews: null, readiness: null, flashcards: null, status: 'error' })
    }, 10000)
    const signal = controller.signal
    const imported = Promise.all(['starter', 'imported'].map(deck => importPractice(userId, deck, signal)))
    Promise.allSettled([imported.then(() => loadResults(userId, signal)), loadReviews(userId, signal),
      imported.then(() => loadReadiness(signal)), loadFlashcards(signal)])
      .then(([results, reviews, readiness, flashcards]) => {
        if (!controller.signal.aborted) setSnapshot({
          results: results.value ?? null,
          reviews: reviews.value ?? null,
          readiness: readiness.value ?? null,
          flashcards: flashcards.value ?? null,
          status: [results, reviews, readiness, flashcards].every(item => item.status === 'fulfilled') ? 'ready' : 'error',
        })
      }).finally(() => clearTimeout(timeout))
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [userId, retry])

  const { results, reviews, status } = snapshot
  const correct = results ? Array.from(results.values()).filter(Boolean).length : 0
  const accuracy = results?.size ? Math.round(100 * correct / results.size) : null
  const starterAttempted = results ? starterQuestions.filter(({ id }) => results.has(`starter:${id}`)).length : null
  const due = reviews && snapshot.flashcards
    ? [...starterQuestions, ...snapshot.flashcards].filter(({ id }) => !reviews[id] || reviews[id].due <= Date.now()).length
    : null
  const recommendation = starterAttempted < starterQuestions.length
    ? { section: 'QBank', title: 'Work through the starter questions', action: 'Open QBank' }
    : due
      ? { section: 'Flashcards', title: 'Review your due flashcards', action: 'Open Flashcards' }
      : { section: 'QBank', title: 'Keep practicing with the question bank', action: 'Open QBank' }

  return <section className="study overview">
    <header className="view-heading overview-heading"><div><h1>{reports ? 'Performance Folio' : 'Dashboard'}</h1><p>{reports ? 'Your test performance, question coverage, and study patterns.' : 'Your current academic standing and progress.'}</p></div>
      {!reports && <button className="primary-action" type="button" onClick={() => onNavigate('QBank')}>+ New Test</button>}</header>
    <p className="overview-sync" role="status">
      {status === 'loading' ? 'Checking synced practice results…'
        : status === 'error' ? 'Some account progress could not be loaded.'
        : 'Synced with your BlackMed account.'}
    </p>
    {status === 'error' && <button onClick={() => {
      setSnapshot(current => ({ ...current, status: 'loading' }))
      setRetry(value => value + 1)
    }}>Retry sync</button>}
    <div className="overview-dashboard">
      <div className="overview-column">
        {!reports && <article className="study-panel dashboard-bank">
          <h2>BlackMed – USMLE Step 1</h2>
          <p>Question bank progress and first-answer accuracy.</p>
          {snapshot.readiness && <progress aria-label="QBank progress" value={snapshot.readiness.used} max={Math.max(1, snapshot.readiness.total)} />}
          <dl className="overview-stats" aria-label="QBank progress">
            <div><dt>Overall Accuracy</dt><dd>{snapshot.readiness?.first_answered ? Math.round(100 * snapshot.readiness.first_correct / snapshot.readiness.first_answered) + '%' : '—'}</dd></div>
            <div><dt>Answered</dt><dd>{snapshot.readiness?.used ?? '—'}</dd></div>
            <div><dt>Remaining</dt><dd>{snapshot.readiness ? snapshot.readiness.total - snapshot.readiness.used : '—'}</dd></div>
          </dl>
          <button type="button" onClick={() => onNavigate('Reports')}>Full Reports ↗</button>
        </article>}
        {reports && <TestScoreTrend recent={snapshot.readiness?.recent} />}
        <StudyReadiness readiness={snapshot.readiness} onNavigate={onNavigate} onPracticeTopic={onPracticeTopic} />
      </div>
      <div className="overview-column">
        <CompetencyRadar categories={snapshot.readiness?.categories} />
        <dl className="overview-stats study-panel overview-activity" aria-label="Study stats">
          <div><dt>Questions attempted</dt><dd>{results?.size ?? '—'}</dd></div>
          <div><dt>Latest-answer accuracy</dt><dd>{accuracy === null ? '—' : `${accuracy}%`}</dd></div>
          <div><dt>Flashcards due</dt><dd>{due ?? '—'}</dd></div>
        </dl>
      </div>
    </div>
    {!reports && <div className="study-grid overview-progress">
      <article className="study-panel">
        <h2>Starter set</h2>
        {starterAttempted === null ? <p>Progress unavailable</p> : <>
          <p>{starterAttempted} of {starterQuestions.length} questions attempted</p>
          <progress aria-label="Starter set completion" value={starterAttempted} max={starterQuestions.length} />
        </>}
      </article>
      <article className="study-panel">
        <h2>Study Recommendations</h2>
        <p>{recommendation.title}</p>
        <button onClick={() => onNavigate(recommendation.section)}>{recommendation.action}</button>
      </article>
    </div>}
  </section>
}
