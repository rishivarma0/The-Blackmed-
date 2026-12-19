import { useState } from 'react'

const percentage = (correct, total) => total ? Math.round(correct / total * 100) + '%' : '—'

export default function StudyReadiness({ readiness, onNavigate, onPracticeTopic }) {
  const [group, setGroup] = useState('Subject')
  if (!readiness) return null

  const { total, used, first_answered: firstAnswered, first_correct: firstCorrect, recent, categories } = readiness
  const remaining = total - used
  const eta = readiness.new_this_week ? Math.ceil(remaining * 7 / readiness.new_this_week) : null
  const grouped = categories.filter(category => category.kind === group)
  const measuredTopics = categories.filter(category => category.kind === 'Topic' && category.answered >= 3)
  const weakTopics = measuredTopics
    .filter(category => category.correct / category.answered < 0.7)
    .sort((a, b) => a.correct / a.answered - b.correct / b.answered || b.answered - a.answered)
  const metrics = [
    ['Questions available', total],
    ['Answered', used],
    ['Remaining', remaining],
    ['First-answer accuracy', percentage(firstCorrect, firstAnswered)],
    ['Recent test score', percentage(readiness.recent_correct, readiness.recent_total)],
    ['Recent timed score', percentage(readiness.timed_correct, readiness.timed_total)],
  ]

  return <section className="study-panel readiness" aria-labelledby="readiness-heading">
    <div className="readiness-heading">
      <h2 id="readiness-heading">Step 1 readiness</h2>
      <button type="button" onClick={() => onNavigate('QBank')}>Create or resume a test</button>
    </div>
    <p>Internal study indicators. Recent scores cover the last ten completed tests and count omissions as incorrect.</p>
    {!total && <p>Publish questions to start tracking QBank coverage.</p>}
    {total > 0 && <>
      <dl className="readiness-metrics">{metrics.map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
      ))}</dl>
      <label className="readiness-completion">QBank completion <strong>{percentage(used, total)}</strong>
        <progress max={total} value={used} />
      </label>
      <p>{readiness.new_this_week} newly answered in the past seven days.
        {remaining === 0 ? ' You’ve answered every published question.' :
          eta === null ? ' More first answers are needed to estimate a finish date.' :
            ` About ${eta} ${eta === 1 ? 'day' : 'days'} to finish at this pace.`}</p>
    </>}
    <h3>Recent tests</h3>
    {recent.length ? <ul className="readiness-recent">
      {recent.slice(0, 5).map(test => <li key={test.id}>
        <span>{new Date(test.finished_at).toLocaleDateString()} · {test.mode === 'timed' ? 'Timed' : 'Tutor'}</span>
        <strong>{test.correct}/{test.total} correct</strong>
      </li>)}
    </ul> : <p>Finish a test to see your results here.</p>}
    <h3>Review weak topics</h3>
    {weakTopics.length ? <ul className="readiness-recent">{weakTopics.slice(0, 5).map(topic => <li key={topic.label}>
      <span><strong>{topic.label}</strong> · {topic.correct}/{topic.answered} first answers correct</span>
      <button type="button" onClick={() => onPracticeTopic(topic.label)}>Practice {topic.label}</button>
    </li>)}</ul> : <p>{measuredTopics.length ? 'No measured topics are below 70% first-answer accuracy.'
      : 'Answer at least three different questions in a topic to see a recommendation.'}</p>}
    {categories.length > 0 && <details className="readiness-breakdown">
      <summary>Coverage and accuracy by category</summary>
      <label>Category <select aria-label="Readiness category" value={group} onChange={event => setGroup(event.target.value)}>
        {['Subject', 'Organ system', 'Topic'].map(option => <option key={option}>{option}</option>)}
      </select></label>
      {grouped.length ? <div className="question-table" tabIndex={0} role="region" aria-label="Readiness by category">
        <table><thead><tr><th scope="col">{group}</th><th scope="col">Answered</th><th scope="col">First-answer accuracy</th></tr></thead>
          <tbody>{grouped.map(row => <tr key={row.label}>
            <th scope="row">{row.label}</th><td>{row.answered}/{row.total}</td><td>{percentage(row.correct, row.answered)}</td>
          </tr>)}</tbody>
        </table>
      </div> : <p>No published questions are categorized by {group.toLowerCase()}.</p>}
    </details>}
  </section>
}
