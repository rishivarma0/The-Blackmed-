import { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import ExamCalculator from './ExamCalculator'
import LabValues from './LabValues'
import TestComposer from './TestComposer'
import { QuestionContent, QuestionImage, ExplanationSource } from './QuestionContent'
import './exam-bank.css'

const letters = 'ABCDEFGH'

async function qbank(action, args = {}) {
  const { data, error } = await supabase.rpc('blackmed_qbank', { action, args })
  if (error) throw error
  return data
}

function History({ sessions, blocked, onOpen, full }) {
  const [mode, setMode] = useState('')
  const [search, setSearch] = useState('')
  const shown = sessions.filter(entry => (!mode || entry.mode === mode) && (
    `BlackMed USMLE Step 1 ${entry.test_name ?? ''} ${entry.mode} ${entry.status} ${new Date(entry.created_at).toLocaleDateString()}`
      .toLowerCase().includes(search.trim().toLowerCase())
  ))

  return <section className={full ? 'history-page' : 'exam-panel'}>
    {!full && <h2>Test history</h2>}
    {full && <div className="history-filters">
      <label>Search<input type="search" placeholder="Search tests…" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="exam-actions" role="group" aria-label="Mode">
        {['', 'timed', 'tutor'].map(value => <button type="button" key={value} aria-pressed={mode === value}
          onClick={() => setMode(value)}>{value ? value[0].toUpperCase() + value.slice(1) : 'All'}</button>)}
      </div>
    </div>}
    {shown.length ? <div className="exam-history-table" role="region" tabIndex={0} aria-label="Test attempts">
      <table>
        <thead><tr><th scope="col">QBank &amp; Mode</th><th scope="col">Time</th><th scope="col">Questions</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
        <tbody>{shown.map(entry => <tr key={entry.id}>
          <th scope="row">{entry.test_name || 'BlackMed – USMLE Step 1'} <span className="history-mode">{entry.mode}</span></th>
          <td>{new Date(entry.created_at).toLocaleString()}</td>
          <td>{entry.question_count}</td>
          <td className="history-status">{entry.status}</td>
          <td><button type="button" disabled={blocked} onClick={() => onOpen(entry.id)}>{entry.status === 'finished' ? 'View results' : 'Resume'}</button></td>
        </tr>)}</tbody>
      </table>
    </div> : <p>{sessions.length ? 'No tests match these filters.' : 'Your tests will appear here.'}</p>}
  </section>
}

function Clock({ deadline, onExpire, disabled }) {
  const [now, setNow] = useState(Date.now)
  const checked = useRef(false)
  const seconds = Math.max(0, Math.ceil((Date.parse(deadline) - now) / 1000))
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!seconds && !checked.current && !disabled) {
      checked.current = true
      onExpire()
    }
  }, [seconds, onExpire, disabled])
  return <span className="exam-clock" aria-label="Time remaining">
    {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
  </span>
}

function Report({ session, onRetest }) {
  const [clipboardStatus, setClipboardStatus] = useState('')
  const scores = session.questions.map((question, index) => {
    const choice = session.responses[index]?.choice
    if (choice == null) return 'Omitted'
    return choice === question.correct_index ? 'Correct' : 'Incorrect'
  })
  const right = scores.filter(score => score === 'Correct').length
  const missed = session.questions.filter((_, index) => scores[index] === 'Incorrect').map(question => question.external_id)
  const elapsed = Math.max(0, Math.round((Date.parse(session.finished_at) - Date.parse(session.created_at)) / 1000))
  const [groupBy, setGroupBy] = useState('subject')
  const breakdown = new Map()
  session.questions.forEach((question, index) => {
    const name = question[groupBy] || 'Uncategorized'
    const row = breakdown.get(name) ?? { Correct: 0, Incorrect: 0, Omitted: 0 }
    row[scores[index]]++
    breakdown.set(name, row)
  })
  return <section className="exam-panel exam-report">
    <h2>Test results</h2>
    {session.test_name && <p>{session.test_name}</p>}
    <dl>
      <div><dt>Score</dt><dd>{Math.round(100 * right / scores.length)}%</dd></div>
      {['Correct', 'Incorrect', 'Omitted'].map(label => <div key={label}><dt>{label}</dt><dd>{scores.filter(score => score === label).length}</dd></div>)}
      <div><dt>Elapsed</dt><dd>{Math.floor(elapsed / 60)}m {elapsed % 60}s</dd></div>
      <div><dt>Elapsed per question</dt><dd>{Math.round(elapsed / scores.length)}s</dd></div>
    </dl>
    <div className="exam-actions">
      {!!missed.length && <button type="button" onClick={() => onRetest(missed)}>Create test from incorrect answers</button>}
      <button type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(session.questions.map(question => question.external_id).join(', '))
          setClipboardStatus('Question IDs copied.')
        } catch {
          setClipboardStatus('Could not copy question IDs.')
        }
      }}>Copy question IDs</button>
      {clipboardStatus && <small role="status">{clipboardStatus}</small>}
    </div>
    <details className="exam-breakdown"><summary>Performance breakdown</summary>
      <label>Group by<select aria-label="Group by" value={groupBy} onChange={event => setGroupBy(event.target.value)}>
        <option value="subject">Subject</option><option value="organ_system">Organ system</option><option value="topic">Topic</option>
      </select></label>
      <div className="question-table" tabIndex={0} role="region" aria-label="Performance by category">
        <table><thead><tr><th scope="col">Category</th><th scope="col">Correct</th><th scope="col">Incorrect</th><th scope="col">Omitted</th></tr></thead>
          <tbody>{[...breakdown].sort(([a], [b]) => a.localeCompare(b)).map(([name, row]) =>
            <tr key={name}><th scope="row">{name}</th><td>{row.Correct}</td><td>{row.Incorrect}</td><td>{row.Omitted}</td></tr>
          )}</tbody>
        </table>
      </div>
    </details>
  </section>
}

function ElapsedClock({ createdAt }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(clock)
  }, [])
  const seconds = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 1000))
  return <time className="exam-clock" dateTime={`PT${seconds}S`} aria-label="Elapsed time">
    {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
  </time>
}

function ExplanationText({ text }) {
  const sections = text.trim().split(/\n\s*\n|\s+(?=\(Choice\s+[A-E]\)|Educational objective:)/i)
  return sections.filter(Boolean).map((section, index) => {
    const lead = section.match(/^(\(Choice\s+[A-E]\)|Educational objective:)/i)?.[0]
    return <p key={index}>{lead ? <><strong>{lead}</strong>{section.slice(lead.length)}</> : section}</p>
  })
}

function Exam({ session, busy, act, onBack, onRetest, focus, onFocus, onNote }) {
  const finished = session.status === 'finished'
  const [reviewIndex, setReviewIndex] = useState(0)
  const [confirmation, setConfirmation] = useState(false)
  const [largeText, setLargeText] = useState(false)
  const [eliminate, setEliminate] = useState(false)
  const [calculator, setCalculator] = useState(false)
  const index = finished ? reviewIndex : session.cursor
  const item = session.questions[index]
  const response = session.responses[index] ?? {}
  const save = changes => act('save', { id: session.id, index, ...changes })
  const go = target => finished ? setReviewIndex(target) : act('save', { id: session.id, index: target })
  const revealed = finished || response.submitted
  const eliminated = response.eliminated ?? []
  const highlightedAt = response.highlight ? item.prompt.indexOf(response.highlight) : -1
  const prompt = useRef(null)
  const last = session.questions.length - 1
  const confirmationDialog = useRef(null)
  useEffect(() => {
    const dialog = confirmationDialog.current
    if (confirmation && !finished && !dialog.open) dialog.showModal()
    if ((!confirmation || finished) && dialog.open) dialog.close()
  }, [confirmation, finished])

  function highlight() {
    const selection = window.getSelection()
    const selected = selection?.toString().trim()
    if (!selected || !prompt.current?.contains(selection.anchorNode) || !prompt.current.contains(selection.focusNode)) return
    if (item.prompt.includes(selected)) save({ highlight: selected })
  }

  return <>
    {finished && <Report session={session} onRetest={onRetest} />}
    <div className="exam-mode-toolbar">
      <div className="exam-session-context">
        <strong>{finished ? 'Answer review' : session.mode === 'timed' ? 'Timed test' : 'Tutor test'}</strong>
        <small>{item.external_id}</small>
      </div>
      <div className="exam-step-controls" role="group" aria-label="Question controls">
        <button type="button" disabled={busy || index === 0} onClick={() => go(index - 1)}>Previous</button>
        <span aria-hidden="true">{index + 1} / {last + 1}</span>
        <button type="button" disabled={busy || index === last} onClick={() => go(index + 1)}>Next</button>
      </div>
      <div className="exam-utilities" role="group" aria-label="Exam tools">
        <button type="button" aria-pressed={largeText} onClick={() => setLargeText(!largeText)}>Large text</button>
        <button type="button" aria-pressed={focus} onClick={onFocus}>{focus ? 'Exit full screen' : 'Full screen'}</button>
        <button type="button" aria-expanded={calculator} onClick={() => setCalculator(!calculator)}>Calculator</button>
        <LabValues />
        {finished && <button type="button" onClick={onBack}>Back to QBank</button>}
      </div>
    </div>
    {calculator && <ExamCalculator />}
    <div className="exam-layout exam-layout-review">
      <aside className="exam-panel exam-navigator" aria-label="Question navigator">
        <h2>Questions</h2>
        <div>{session.questions.map((question, n) => {
          const saved = session.responses[n]
          const state = finished || saved?.submitted
            ? saved?.choice == null ? 'Omitted' : saved.choice === question.correct_index ? 'Correct' : 'Incorrect'
            : saved?.choice == null ? 'Unanswered' : 'Answered'
          return <button type="button" key={question.external_id} className={state.toLowerCase()} disabled={busy}
            aria-current={n === index ? 'step' : undefined} onClick={() => go(n)}
            aria-label={`Question ${n + 1}, ${state}${saved?.marked ? ', marked' : ''}`}>
            <span className="exam-status-dot" aria-hidden="true" />
            <span>{n + 1}</span>
            {saved?.marked && <span className="exam-status-flag" aria-hidden="true">⚑</span>}
          </button>
        })}</div>
        <p className="exam-navigator-legend"><span className="exam-legend-answer" /> Answered <span className="exam-legend-mark" /> Marked</p>
      </aside>
      <section className={`exam-panel exam-question${largeText ? ' exam-large' : ''}`} aria-labelledby="exam-question-title">
        <div className="exam-toolbar">
          <div><h2 id="exam-question-title">Question {index + 1} of {last + 1}</h2><small>{item.topic}</small></div>
          {!finished && <button type="button" disabled={busy} aria-pressed={!!response.marked} onClick={() => save({ marked: !response.marked })}>
            {response.marked ? 'Marked' : 'Mark'}
          </button>}
        </div>
        <p className="exam-stem" ref={prompt}>{highlightedAt < 0 ? item.prompt : <>
          {item.prompt.slice(0, highlightedAt)}<mark>{response.highlight}</mark>{item.prompt.slice(highlightedAt + response.highlight.length)}
        </>}</p>
        <QuestionContent content={item.prompt_content} />
        {!finished && <div className="exam-actions">
          <button type="button" disabled={busy} onClick={highlight}>Highlight selection</button>
          {response.highlight && <button type="button" disabled={busy} onClick={() => save({ highlight: '' })}>Clear highlight</button>}
          {!revealed && <button type="button" disabled={busy} aria-pressed={eliminate} onClick={() => setEliminate(!eliminate)}>Strike out choices</button>}
        </div>}
        <div className="exam-options" aria-label="Answer choices">
          {item.choices.map((label, option) => {
            const correct = revealed && item.correct_index === option
            const selected = response.choice === option
            const struck = eliminated.includes(option)
            const image = item.prompt_content?.options?.[option]
            return <div key={option} className="exam-option"><button type="button" disabled={busy || revealed} aria-pressed={eliminate && !revealed ? struck : selected}
              className={`${correct ? 'correct ' : ''}${selected && revealed && !correct ? 'incorrect ' : ''}${struck && !revealed ? 'struck' : ''}`}
              onClick={() => eliminate
                ? save({ eliminated: struck ? eliminated.filter(value => value !== option) : [...eliminated, option] })
                : save({ choice: selected ? null : option, eliminated: eliminated.filter(value => value !== option) })}>
              <span aria-hidden="true">{letters[option]}</span> {label}
              {correct && <small>Correct answer</small>}
            </button>{image && <QuestionImage image={image} />}</div>
          })}
        </div>
        {revealed ? <div className="exam-answer-summary" data-outcome={response.choice == null ? 'omitted' : response.choice === item.correct_index ? 'correct' : 'incorrect'}>
          <strong>{response.choice == null ? 'Omitted' : response.choice === item.correct_index ? 'Correct' : 'Incorrect'}</strong>
          <span>{[response.choice == null ? 'No answer selected' : `Your answer ${letters[response.choice]}`, `Correct answer ${letters[item.correct_index]}`].join(' · ')}</span>
        </div> : session.mode === 'tutor' && <button type="button" className="exam-primary" disabled={busy || response.choice == null}
          onClick={() => save({ submit: true })}>Check answer</button>}
        {finished ? response.note && <p className="exam-note"><strong>Your note</strong><br />{response.note}</p> :
          <form className="exam-note" key={index} onSubmit={event => {
            event.preventDefault()
            save({ note: new FormData(event.currentTarget).get('note') })
          }}>
            <label>Question note<textarea name="note" maxLength={4000} defaultValue={response.note ?? ''} /></label>
            <button type="submit" disabled={busy}>Save note</button>
          </form>}
        <div className="exam-actions">
          {finished && <button type="button" onClick={() => onNote(item)}>Add a personal note</button>}
        </div>
      </section>
      {revealed ? <section className={`exam-panel exam-explanation${largeText ? ' exam-large' : ''}`} aria-labelledby="exam-explanation-title" tabIndex={0}>
        <h3 id="exam-explanation-title">Explanation</h3>
        <QuestionContent content={item.explanation_content} />
        <ExplanationSource image={item.explanation_content?.image} />
        <div className="exam-explanation-text"><ExplanationText text={item.explanation} /></div>
        {item.source_page && <small>Source page {item.source_page}</small>}
      </section> : <section className="exam-panel exam-explanation exam-explanation-pending" aria-label="Answer feedback">
        <p>{session.mode === 'timed' ? 'Explanations are available after you submit the test.' : 'Check your answer to open the explanation.'}</p>
      </section>}
    </div>
    <dialog className="exam-confirm-dialog" ref={confirmationDialog} aria-labelledby="exam-confirm-title"
      onClose={() => setConfirmation(false)}>
      <h3 id="exam-confirm-title">End test</h3>
      <p>{session.questions.length - Object.values(session.responses).filter(answer => answer.choice != null).length} unanswered. Submit this test for scoring?</p>
      <div className="exam-actions">
        <button type="button" disabled={busy} onClick={() => setConfirmation(false)}>Continue test</button>
        <button type="button" className="exam-primary" disabled={busy} onClick={() => act('finish', { id: session.id })}>Submit test</button>
      </div>
    </dialog>
    {!finished && <footer className="exam-block-footer">
      <div><span>{session.deadline ? 'Time remaining' : 'Elapsed time'}</span>
        {session.deadline ? <Clock deadline={session.deadline} disabled={busy} onExpire={() => act('open', { id: session.id })} /> :
          <ElapsedClock createdAt={session.created_at} />}
      </div>
      <button type="button" disabled={busy} onClick={() => act('suspend', { id: session.id }, onBack)}>Suspend</button>
      <button type="button" disabled={busy} onClick={() => setConfirmation(true)}>End test</button>
    </footer>}
  </>
}

export default function ExamBank({ children, initialQuestionIds, initialTopic, onNote, onRetestFromHistory, onDashboard, historyOnly = false }) {
  const [catalog, setCatalog] = useState([])
  const [history, setHistory] = useState([])
  const [session, setSession] = useState(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [initialIds, setInitialIds] = useState(initialQuestionIds)
  const [topic, setTopic] = useState(initialTopic)
  const [focus, setFocus] = useState(false)
  const request = useRef(false)

  async function refresh() {
    setReady(false)
    setError('')
    try {
      const [questions, sessions] = await Promise.all([historyOnly ? [] : qbank('catalog'), qbank('history')])
      setCatalog(questions)
      setHistory(sessions)
      setReady(true)
    } catch {
      setError('Could not load the QBank. Try again.')
    }
  }

  useEffect(() => { refresh() }, [historyOnly])

  useEffect(() => {
    if (!focus) return
    const exit = event => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) setFocus(false) }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [focus])

  function back() {
    setFocus(false)
    setSession(null)
    refresh()
  }

  async function act(action, args, onSuccess) {
    if (request.current) return
    request.current = true
    setBusy(true)
    setError('')
    try {
      const result = await qbank(action, args)
      if (result.deadline && result.server_now) {
        result.deadline = new Date(Date.now() + Date.parse(result.deadline) - Date.parse(result.server_now)).toISOString()
      }
      if (onSuccess && result.status !== 'finished') onSuccess()
      else setSession(result)
    } catch {
      setError('Could not complete that action. Try again.')
    } finally {
      request.current = false
      setBusy(false)
    }
  }

  return <div className={['exam-bank', !session && !historyOnly && 'exam-composer-page', session && 'exam-bank-session', focus && 'exam-focus'].filter(Boolean).join(' ')}>
    {error && <div className="exam-error" role="alert">{error} {' '}
      {!session && !ready && <button type="button" onClick={refresh}>Retry</button>}
      {session?.deadline && session.status !== 'finished' && Date.parse(session.deadline) <= Date.now() &&
        <button type="button" onClick={() => act('open', { id: session.id })}>Load results</button>}
    </div>}
    {session ? <Exam key={session.id} session={session} busy={busy} act={act} onNote={onNote} focus={focus} onFocus={() => setFocus(!focus)} onBack={() => { setInitialIds(''); back() }}
      onRetest={ids => { if (historyOnly) onRetestFromHistory(ids); else { setInitialIds(ids.join(', ')); setTopic(''); back() } }} /> : <>
      <header className="view-heading composer-heading">
        <div><h1>{historyOnly ? 'Test History' : 'Test Composer'}</h1>
          <p>{historyOnly ? 'Review your past tests or resume an unfinished session.' : <>From QBank: <strong>BlackMed – USMLE Step 1</strong></>}</p>
        </div>
        {!historyOnly && <button type="button" className="composer-text-button" onClick={onDashboard}>← Return to Dashboard</button>}
      </header>
      {ready ? <>
        {!historyOnly && <TestComposer catalog={catalog} blocked={busy} initialIds={initialIds} initialTopic={topic} onStart={args => act('start', args)} />}
        <History full={historyOnly} sessions={history} blocked={busy} onOpen={id => act('open', { id })} />
      </> : !error && <p role="status">Loading tests and questions…</p>}
      {!historyOnly && <details className="exam-panel"><summary>Starter practice</summary>{children}</details>}
    </>}
  </div>
}
