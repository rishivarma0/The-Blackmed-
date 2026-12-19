import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'

const secondsPerQuestion = 90

export default function TimedPractice({ deck, userId, exit }) {
  const [deadline] = useState(() => Date.now() + deck.length * secondsPerQuestion * 1000)
  const [now, setNow] = useState(Date.now)
  const [answers, setAnswers] = useState({})
  const [step, setStep] = useState(0)
  const [submitted, setSubmitted] = useState(false)
  const [save, setSave] = useState('pending')
  const [saveRetry, setSaveRetry] = useState(0)
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000))
  const finished = submitted || seconds === 0
  const minutes = Math.floor(seconds / 60)
  const question = deck[step]

  useEffect(() => {
    if (finished) return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [finished])

  useEffect(() => {
    if (!finished) return
    const results = deck.filter(q => answers[q.id] !== undefined)
      .map(q => ({ user_id: userId, deck: 'imported', question_id: q.id, is_correct: answers[q.id] === q.correct }))
    if (!results.length) return
    let current = true
    supabase.from('practice_results').upsert(results, { onConflict: 'user_id,deck,question_id' })
      .abortSignal(AbortSignal.timeout(10000)).then(({ error }) => {
      if (current) setSave(error ? 'failed' : 'saved')
    })
    return () => { current = false }
  }, [answers, deck, finished, saveRetry, userId])

  if (finished) {
    const correct = deck.filter(q => answers[q.id] === q.correct).length
    const answered = Object.keys(answers).length
    return <section className="study">
      <header className="view-heading"><p className="eyebrow">Timed practice</p><h1>Block results</h1>
        <p>{correct}/{deck.length} correct · {answered}/{deck.length} answered{!submitted && ' · Time expired'}</p></header>
      {answered > 0 && <p role="status">{save === 'saved' ? 'Answered questions synced to your practice results.'
        : save === 'failed' ? 'Could not sync these results. You can still review this block below.' : 'Saving answered questions…'}</p>}
      {save === 'failed' && <button onClick={() => { setSave('pending'); setSaveRetry(value => value + 1) }}>Retry save</button>}
      <ol className="timed-review">
        {deck.map(q => <li key={q.id} className="study-panel">
          <p>{q.prompt}</p>
          <p>Your answer: {q.choices[answers[q.id]] ?? 'Unanswered'}<br />
            Correct answer: {q.choices[q.correct]}</p>
          <p>{q.explanation}</p>
        </li>)}
      </ol>
      <button disabled={answered > 0 && save === 'pending'} onClick={exit}>Back to question bank</button>
    </section>
  }

  function choose(index) {
    if (Date.now() >= deadline) { setNow(Date.now()); return }
    setAnswers(current => ({ ...current, [question.id]: index }))
  }

  return <section className="study">
    <article className="study-panel">
      <header className="timed-heading">
        <p className="eyebrow">Timed practice · {step + 1}/{deck.length}</p>
        <time aria-label="Time remaining" dateTime={'PT' + seconds + 'S'}>{minutes}:{String(seconds % 60).padStart(2, '0')}</time>
      </header>
      <fieldset>
        <legend>{question.prompt}</legend>
        {question.choices.map((choice, i) => <label key={i} className="study-option">
          <input type="radio" name="timed-answer" checked={answers[question.id] === i} onChange={() => choose(i)} />{choice}
        </label>)}
      </fieldset>
      <div className="filter-row">
        <button className="secondary" disabled={step === 0} onClick={() => setStep(value => value - 1)}>Previous</button>
        <button className="secondary" disabled={step === deck.length - 1} onClick={() => setStep(value => value + 1)}>Next question</button>
        <button onClick={() => {
          const actual = Date.now()
          setNow(actual)
          if (actual < deadline) setSubmitted(true)
        }}>Submit block</button>
      </div>
      <small>{Object.keys(answers).length} answered. Explanations appear after submission.</small>
    </article>
  </section>
}
