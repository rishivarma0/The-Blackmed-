import { useEffect, useState } from 'react'
import { QuestionImage } from './QuestionContent'
import { FLASHCARD_MEDIA_BUCKET, loadFlashcards } from './lib/flashcards'
import { supabase } from './lib/supabase'
import { importPractice, loadReviews } from './lib/studyProgress'
import AnkiStudyCard from './AnkiStudyCard'

const minute = 60 * 1000
const reviewIntervals = [
  { label: '10 minutes', delay: 10 * minute },
  { label: '1 hour', delay: 60 * minute },
  { label: '24 hours', delay: 24 * 60 * minute },
  { label: '1 week', delay: 7 * 24 * 60 * minute },
]
export const starterQuestions = [
  { id: 'renal', organ_system: 'Renal', subject: 'Physiology', topic: 'Renal physiology', prompt: 'Which nephron segment normally reabsorbs the largest fraction of filtered sodium?', choices: ['Proximal tubule', 'Thin descending limb', 'Distal convoluted tubule', 'Collecting duct'], correct: 0, explanation: 'The proximal tubule reabsorbs roughly two-thirds of filtered sodium under normal conditions.', cue: 'Where does bulk sodium reabsorption occur?' },
  { id: 'cardiac', organ_system: 'Cardiovascular', subject: 'Physiology', topic: 'Cardiovascular physiology', prompt: 'What happens to stroke volume when end-diastolic volume increases while contractility and afterload stay constant?', choices: ['It decreases', 'It increases', 'It stays constant', 'It drops to zero'], correct: 1, explanation: 'The Frank–Starling mechanism links increased ventricular filling to a stronger contraction and greater stroke volume within the physiological range.', cue: 'What does the Frank–Starling mechanism relate?' },
  { id: 'stats', organ_system: 'Multisystem', subject: 'Biostatistics', topic: 'Screening tests', prompt: 'A screening test detects 90 of 100 people who have a disease. Which measure is 90%?', choices: ['Specificity', 'Negative predictive value', 'Sensitivity', 'Positive predictive value'], correct: 2, explanation: 'Sensitivity is the proportion of people with the disease who test positive.', cue: 'What is the denominator for sensitivity?' },
  { id: 'resp', organ_system: 'Respiratory', subject: 'Physiology', topic: 'Respiratory physiology', prompt: 'If carbon dioxide production stays constant and alveolar ventilation falls, what happens to arterial carbon dioxide partial pressure?', choices: ['It falls', 'It is unchanged', 'It becomes zero', 'It rises'], correct: 3, explanation: 'Arterial carbon dioxide partial pressure varies inversely with alveolar ventilation at a fixed rate of carbon dioxide production.', cue: 'How does alveolar ventilation affect arterial carbon dioxide?' },
]

export default function StudyWorkspace({ userId, deck, section = 'QBank' }) {
  const questions = deck ?? starterQuestions
  const deckName = deck ? 'imported' : 'starter'
  const [progress, setProgress] = useState({})
  const [review, setReview] = useState({})
  const [reviewDeck, setReviewDeck] = useState([])
  const [retryDeck, setRetryDeck] = useState(null)
  const [subject, setSubject] = useState('')
  const [system, setSystem] = useState('')
  const [topic, setTopic] = useState('')
  const [cardStatus, setCardStatus] = useState('due')
  const [publishedCards, setPublishedCards] = useState([])
  const cards = [...starterQuestions, ...publishedCards]
  const subjects = [...new Set(cards.map(card => card.subject))].sort()
  const subjectCards = subject ? cards.filter(card => card.subject === subject) : cards
  const systems = [...new Set(subjectCards.map(card => card.organ_system))].sort()
  const systemCards = system ? subjectCards.filter(card => card.organ_system === system) : subjectCards
  const topicOptions = [...new Set(systemCards.map(card => card.topic))].sort()
  const matchingCards = topic ? systemCards.filter(card => card.topic === topic) : systemCards
  const now = Date.now()
  const dueCards = matchingCards.filter(card => !review[card.id] || review[card.id].due <= now)
  const selectedCards = cardStatus === 'due' ? dueCards : matchingCards.filter(({ id }) => {
    if (cardStatus === 'new') return !review[id]
    if (cardStatus === 'scheduled') return review[id]?.due > now
    if (cardStatus === 'mastered') return review[id]?.stage >= 3
    return true
  })
  const [screen, setScreen] = useState('home')
  const [step, setStep] = useState(0)
  const [choice, setChoice] = useState(null)
  const [graded, setGraded] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [recall, setRecall] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [syncStatus, setSyncStatus] = useState('loading')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      controller.abort()
      setSyncStatus('error')
    }, section === 'Flashcards' ? 60000 : 10000)

    async function load() {
      if (section === 'Flashcards') {
        const [reviews, available] = await Promise.all([
          loadReviews(userId, controller.signal), loadFlashcards(controller.signal),
        ])
        if (!controller.signal.aborted) {
          setReview(reviews)
          setPublishedCards(available)
        }
      } else {
        await importPractice(userId, deckName, controller.signal)
        const { data, error } = await supabase.from('practice_results')
          .select('question_id,is_correct').eq('user_id', userId).eq('deck', deckName)
          .in('question_id', questions.map(q => q.id)).abortSignal(controller.signal)
        if (error) throw error
        if (!controller.signal.aborted) {
          setProgress(Object.fromEntries(data.map(row => [row.question_id, row.is_correct])))
        }
      }
      if (!controller.signal.aborted) setSyncStatus('ready')
    }

    load().catch(() => {
      if (!controller.signal.aborted) setSyncStatus('error')
    }).finally(() => clearTimeout(timeout))
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [deckName, questions, retry, section, userId])

  const activeDeck = screen === 'review' ? reviewDeck : retryDeck ?? questions
  const question = activeDeck[step]

  function open(nextScreen) {
    setSaveError('')
    setScreen(nextScreen)
    setStep(0)
    setChoice(null)
    setGraded(false)
    setRevealed(false)
    setRecall(null)
  }

  function next() {
    if (step + 1 === activeDeck.length) {
      open('home')
      return
    }
    setStep(step + 1)
    setChoice(null)
    setGraded(false)
    setRevealed(false)
    setRecall(null)
  }

  async function save(table, row, onConflict, onSaved) {
    setSaving(true)
    setSaveError('')
    try {
      const { error } = await supabase.from(table).upsert(row, { onConflict })
        .abortSignal(AbortSignal.timeout(10000))
      if (error) throw error
      onSaved()
    } catch {
      setSaveError('Could not save to your account. Try again.')
    } finally {
      setSaving(false)
    }
  }

  function grade(event) {
    event.preventDefault()
    if (choice === null || graded || saving) return
    const answer = choice === question.correct
    return save('practice_results', {
      user_id: userId, deck: deckName, question_id: question.id, is_correct: answer,
    }, 'user_id,deck,question_id', () => {
      setProgress(current => ({ ...current, [question.id]: answer }))
      setGraded(true)
    })
  }

  function rate(stage) {
    if (saving) return
    const due = Date.now() + reviewIntervals[stage].delay
    return save('flashcard_reviews', {
      user_id: userId, card_id: question.id, stage, due_at: new Date(due).toISOString(), recall,
    }, 'user_id,card_id', () => {
      setReview(current => ({ ...current, [question.id]: { stage, due } }))
      next()
    })
  }

  useEffect(() => {
    if (screen !== 'review' || saving) return
    function keyboard(event) {
      if (event.repeat || event.altKey || event.metaKey || event.ctrlKey ||
        event.target.closest('input, textarea, select, button, a, [contenteditable], dialog')) return
      if (event.code === 'Space' && !revealed) {
        event.preventDefault()
        setRevealed(true)
      }
      if (revealed && /^[1-4]$/.test(event.key)) rate(Number(event.key) - 1)
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })

  const nextLabel = step + 1 === activeDeck.length ? 'Finish' : 'Next'
  const attempted = Object.values(progress)
  const missed = questions.filter(({ id }) => progress[id] === false)
  const topics = questions.reduce((stats, q) => {
    if (typeof progress[q.id] !== 'boolean') return stats
    const count = stats.get(q.topic) ?? { answered: 0, correct: 0 }
    count.answered++
    if (progress[q.id]) count.correct++
    stats.set(q.topic, count)
    return stats
  }, new Map())

  if (syncStatus !== 'ready') return <section className="study">
    <h1>{deck ? 'Imported practice' : section}</h1>
    {syncStatus === 'loading' ? <p role="status">Loading your account progress…</p>
      : <p role="alert">Could not load account progress. <button onClick={() => {
        setSyncStatus('loading')
        setRetry(value => value + 1)
      }}>Retry</button></p>}
  </section>

  if (screen === 'home') return <section className="study">
    {section === 'Flashcards' && <header className="view-heading"><h1>Flashcard Folio</h1>
      <p>A summary of your spaced repetition progress.</p></header>}
    {section === 'Flashcards' && <div className="flashcard-dashboard">
      <div>
        <dl className="folio-stats">
          <div><dt>Total Cards</dt><dd>{cards.length.toLocaleString()}</dd></div>
          <div><dt>Mastered</dt><dd>{cards.filter(card => review[card.id]?.stage >= 3).length}</dd></div>
          <div><dt>Learning</dt><dd>{cards.filter(card => review[card.id] && review[card.id].stage < 3).length}</dd></div>
        </dl>
        <article className="study-panel subject-mastery">
          <h2>Subject Mastery</h2>
          {subjects.map(name => {
            const group = cards.filter(card => card.subject === name)
            const reviewed = group.filter(card => review[card.id]).length
            const mastered = group.filter(card => review[card.id]?.stage >= 3).length
            return <div className="mastery-row" key={name}>
              <strong>{name}</strong><span>{Math.round(100 * mastered / group.length)}%</span>
              <progress aria-label={`${name} mastery`} value={mastered} max={group.length} />
              <small>{reviewed} / {group.length} reviewed</small>
            </div>
          })}
        </article>
      </div>
      <article className="study-panel study-queue">
        <h2>Study Queue</h2>
        <p className="queue-count"><strong>{selectedCards.length}</strong> Cards to Review</p>
        <div className="flashcard-filters">
          <label>Subject
            <select aria-label="Subject" value={subject} onChange={event => { setSubject(event.target.value); setSystem(''); setTopic('') }}>
              <option value="">All subjects</option>
              {subjects.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Organ system
            <select aria-label="Organ system" value={system} onChange={event => { setSystem(event.target.value); setTopic('') }}>
              <option value="">All systems</option>
              {systems.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Topic
            <select aria-label="Topic" value={topic} onChange={event => setTopic(event.target.value)}>
              <option value="">All topics</option>
              {topicOptions.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label>Cards
            <select aria-label="Cards" value={cardStatus} onChange={event => setCardStatus(event.target.value)}>
              <option value="due">Due now</option>
              <option value="all">All matching cards</option>
              <option value="new">New</option>
              <option value="scheduled">Scheduled</option>
              <option value="mastered">One-week interval</option>
            </select>
          </label>
        </div>
        <p>{cardStatus === 'due' ? `${dueCards.length} of ${matchingCards.length} matching cards due for review.`
          : `${selectedCards.length} matching cards available to review.`}</p>
        <p>{matchingCards.filter(card => review[card.id]?.stage >= 3).length} matching cards reached a one-week review interval.</p>
        <button disabled={!selectedCards.length} onClick={() => {
          setReviewDeck(selectedCards)
          open('review')
        }}>Begin Session</button>
      </article>
    </div>}
    {section === 'QBank' && <header className="view-heading"><p className="eyebrow">USMLE Step 1</p>
      <h1>{deck ? 'Imported practice' : section}</h1>
      </header>}
      {section === 'QBank' && <article className="study-panel">
        <h2>{deck ? 'Question bank practice' : 'Starter practice'}</h2>
        <p>{deck ? questions.length : 'Four original'} questions with feedback after each answer.</p>
        <div className="filter-row">
          <button onClick={() => { setRetryDeck(null); open('practice') }}>Start practice</button>
          {missed.length > 0 && <button className="secondary" onClick={() => {
            setRetryDeck(missed)
            open('practice')
          }}>Retry missed ({missed.length})</button>}
        </div>
      </article>}
    {section === 'QBank' && <article className="study-panel study-progress">
      <h2>Practice progress</h2>
      <p>{attempted.length} of {questions.length} attempted · {attempted.filter(Boolean).length} correct on the latest attempts</p>
      {topics.size > 0 && <details className="topic-breakdown">
        <summary>Results by topic</summary>
        <ul>{Array.from(topics, ([topic, counts]) =>
          <li key={topic}>{topic}: {counts.correct}/{counts.answered} correct</li>)}</ul>
      </details>}
      <small>Saved to your BlackMed account.</small>
    </article>}
  </section>

  return <section className={`study${screen === 'review' ? ' flashcard-session' : ''}`}>
    <button className="study-back" disabled={saving} onClick={() => open('home')}>Back to {deck ? 'imported practice' : section}</button>
    <article className="study-panel">
      <p className="eyebrow">{question.topic} · {step + 1} / {activeDeck.length}</p>
      {screen === 'practice' ? <form onSubmit={grade}>
        <fieldset disabled={graded || saving}>
          <legend>{question.prompt}</legend>
          {question.choices.map((label, index) => <label className="study-option" key={label}>
            <input type="radio" name="answer" checked={choice === index} onChange={() => setChoice(index)} />
            {label}
          </label>)}
        </fieldset>
        {graded ? <>
          <p role="status"><strong>{choice === question.correct ? 'Correct.' : `Correct answer: ${question.choices[question.correct]}.`}</strong> {question.explanation}</p>
          <button type="button" onClick={next}>{nextLabel}</button>
        </> : <button disabled={choice === null || saving}>{saving ? 'Saving…' : 'Check answer'}</button>}
      </form> : <>
        {question.anki_kind ? <AnkiStudyCard key={question.id} id={question.id} revealed={revealed} /> : <h2>{question.front ?? question.cue}</h2>}
        {question.front_image && <QuestionImage image={question.front_image} bucket={FLASHCARD_MEDIA_BUCKET} />}
        {revealed ? <>
          {!question.anki_kind && <p role="status">{question.back ?? question.explanation}</p>}
          {question.back_image && <QuestionImage image={question.back_image} bucket={FLASHCARD_MEDIA_BUCKET} />}
          <div className="filter-row" role="group" aria-label="Recall">
            <button type="button" disabled={saving} aria-pressed={recall === true} onClick={() => setRecall(true)}>Knew it</button>
            <button type="button" disabled={saving} aria-pressed={recall === false} onClick={() => setRecall(false)}>Didn’t know it</button>
          </div>
          <p>Review again in</p>
          <div className="filter-row" aria-label="Schedule next review">
            {reviewIntervals.map(({ label }, stage) => (
              <button key={label} disabled={saving} onClick={() => rate(stage)}>{label}</button>
            ))}
          </div>
        </> : <button onClick={() => setRevealed(true)}>Reveal answer</button>}
      </>}
      {saveError && <p role="alert">{saveError}</p>}
    </article>
  </section>
}
