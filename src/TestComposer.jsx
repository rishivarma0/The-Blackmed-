import { useEffect, useId, useRef, useState } from 'react'
import {
  buildSubjectOptions,
  buildSystemTree,
  formatSystemSelectionSummary,
  normalizeTaxonomyText,
  resolveQuestionSubject,
  resolveQuestionSystemTopic,
} from './lib/qbankTaxonomy'

const statuses = ['All', 'Marked', 'Used', 'Unused', 'Correct', 'Incorrect', 'Omitted']
const maxQuestions = 40
const categoryOf = (question, field) => question[field]?.trim() || 'Uncategorized'

function ComposerSection({ number, title, action, children }) {
  return <section className="composer-section">
    <header><h2><span>{number}.</span> {title}</h2>{action}</header>
    {children}
  </section>
}

function formatUsage(used, total) {
  return used ? `${used}/${total} used` : `${total} Qs`
}

function formatPercent(used, total) {
  if (!used || !total) return ''
  const pct = (100 * used) / total
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`
}

function SubjectPicker({ options, selected, onSelect }) {
  const titleId = useId()
  const dialog = useRef(null)
  const [draft, setDraft] = useState([])

  function open() {
    setDraft(selected)
    dialog.current.showModal()
  }

  function toggle(name) {
    setDraft(current => current.includes(name) ? current.filter(item => item !== name) : [...current, name])
  }

  return <ComposerSection number="I" title="Subject Selection"
    action={<button type="button" className="composer-text-button" aria-label="Modify subject selection"
      onClick={open}>Modify Selection</button>}>
    <div className="composer-selection">
      <strong>Selected Subjects</strong>
      <span>{selected.length ? selected.join(', ') : 'All Subjects'}</span>
    </div>
    <dialog ref={dialog} className="composer-dialog" aria-labelledby={titleId}>
      <header><h2 id={titleId}>Select Subjects</h2>
        <button type="button" aria-label="Close subject selection" onClick={() => dialog.current.close()}>×</button>
      </header>
      <div className="composer-category-list">
        {options.map(({ name, used, total }) => {
          const pct = formatPercent(used, total)
          return <div key={name} className="composer-subject-item">
            <label><input type="checkbox" checked={draft.includes(name)} onChange={() => toggle(name)} /><span>{name}</span></label>
            <small>{formatUsage(used, total)}</small>
            <progress aria-label={`${name} questions used`} value={used} max={total || 1} />
            {pct && <small className="composer-category-pct">{pct}</small>}
          </div>
        })}
      </div>
      <footer>
        <button type="button" className="composer-clear-button" onClick={() => setDraft([])}>Clear Selection</button>
        <button type="button" className="composer-done-button" onClick={() => { onSelect(draft); dialog.current.close() }}>✓ DONE</button>
      </footer>
    </dialog>
  </ComposerSection>
}

function GroupCheckbox({ checked, indeterminate, label, onChange }) {
  const ref = useRef(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} onChange={onChange} />
}

function SystemPicker({ systemTree, selected, onSelect }) {
  const titleId = useId()
  const dialog = useRef(null)
  const [draft, setDraft] = useState([])
  const [expanded, setExpanded] = useState(() => new Set())
  const [query, setQuery] = useState('')

  function open() {
    setDraft(selected)
    setQuery('')
    dialog.current.showModal()
  }

  const draftSet = new Set(draft)
  const needle = normalizeTaxonomyText(query)

  const visibleGroups = systemTree.map(group => {
    if (!needle) return { ...group, visibleTopics: group.topics, forceExpanded: false }
    const groupMatches = normalizeTaxonomyText(group.name).includes(needle)
    const matchingTopics = group.topics.filter(topic => normalizeTaxonomyText(topic.name).includes(needle))
    if (!groupMatches && !matchingTopics.length) return null
    return {
      ...group,
      visibleTopics: groupMatches && !matchingTopics.length ? group.topics : matchingTopics,
      forceExpanded: true,
    }
  }).filter(Boolean)

  function toggleGroup(group) {
    const keys = group.topics.map(topic => topic.key)
    const allSelected = keys.every(key => draftSet.has(key))
    if (allSelected) {
      const remove = new Set(keys)
      setDraft(current => current.filter(key => !remove.has(key)))
    } else {
      setDraft(current => [...new Set([...current, ...keys])])
    }
  }

  function toggleTopic(key) {
    setDraft(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key])
  }

  function toggleExpand(name) {
    setExpanded(current => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  return <ComposerSection number="II" title="System Selection"
    action={<button type="button" className="composer-text-button" aria-label="Modify system selection"
      onClick={open}>Modify Selection</button>}>
    <div className="composer-selection">
      <strong>Selected Systems</strong>
      <span>{formatSystemSelectionSummary(selected, systemTree)}</span>
    </div>
    <dialog ref={dialog} className="composer-dialog composer-system-dialog" aria-labelledby={titleId}>
      <header><h2 id={titleId}>Select Systems</h2>
        <button type="button" aria-label="Close system selection" onClick={() => dialog.current.close()}>×</button>
      </header>
      <div className="composer-system-body">
        <div className="composer-search-bar">
          <input type="search" aria-label="Search subjects or systems" placeholder="Search subjects or systems..."
            value={query} onChange={event => setQuery(event.target.value)} />
        </div>
        <div className="composer-system-list">
          {visibleGroups.length ? visibleGroups.map(group => {
            const checkedCount = group.topics.filter(topic => draftSet.has(topic.key)).length
            const allChecked = group.topics.length > 0 && checkedCount === group.topics.length
            const someChecked = checkedCount > 0 && !allChecked
            const isExpanded = group.forceExpanded || expanded.has(group.name)
            return <section key={group.name} className="composer-system-group">
              <div className="composer-system-header">
                <GroupCheckbox checked={allChecked} indeterminate={someChecked} label={`Select all ${group.name}`}
                  onChange={() => toggleGroup(group)} />
                <button type="button" className="composer-system-toggle" aria-expanded={isExpanded}
                  onClick={() => toggleExpand(group.name)}>
                  <svg className={isExpanded ? 'expanded' : undefined} viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>{group.name}</span>
                  <small>{group.topics.length} systems</small>
                </button>
              </div>
              {isExpanded && <div className="composer-system-topics">
                {group.visibleTopics.map(topic => <div key={topic.key} className="composer-system-topic">
                  <label>
                    <input type="checkbox" checked={draftSet.has(topic.key)} onChange={() => toggleTopic(topic.key)} />
                    <span>{topic.name}</span>
                  </label>
                  <small>{formatUsage(topic.used, topic.total)}</small>
                </div>)}
              </div>}
            </section>
          }) : <p className="composer-empty-search">No matching systems or topics.</p>}
        </div>
      </div>
      <footer>
        <button type="button" className="composer-clear-button" onClick={() => setDraft([])}>Clear Selection</button>
        <button type="button" className="composer-done-button" onClick={() => { onSelect(draft); dialog.current.close() }}>✓ DONE</button>
      </footer>
    </dialog>
  </ComposerSection>
}

export default function TestComposer({ catalog, blocked, initialIds, initialTopic, onStart }) {
  const [subjects, setSubjects] = useState([])
  const [systemKeys, setSystemKeys] = useState([])
  const [topic, setTopic] = useState(initialTopic ?? '')
  const [status, setStatus] = useState(initialIds || initialTopic ? 'All' : 'Unused')
  const [ids, setIds] = useState(initialIds ?? '')
  const [mode, setMode] = useState('tutor')
  const [order, setOrder] = useState('sequential')
  const [name, setName] = useState('')
  const [count, setCount] = useState('20')

  const subjectOptions = buildSubjectOptions(catalog)
  const systemTree = buildSystemTree(catalog)
  const subjectSet = new Set(subjects)
  const systemKeySet = new Set(systemKeys)

  const narrowed = catalog.filter(question =>
    (!subjects.length || subjectSet.has(resolveQuestionSubject(question))) &&
    (!systemKeys.length || systemKeySet.has(resolveQuestionSystemTopic(question).key))
  )
  const topics = [...new Set(narrowed.map(question => categoryOf(question, 'topic')))].sort()
  const requested = [...new Set(ids.split(/[\s,]+/).filter(Boolean))]
  const scoped = narrowed.filter(question => !topic || categoryOf(question, 'topic') === topic)
  const eligible = scoped.filter(question => {
    if (status === 'All') return true
    if (status === 'Marked') return question.marked
    if (status === 'Used') return question.status !== 'unused'
    return question.status === status.toLowerCase()
  })
  const eligibleIds = new Set(eligible.map(question => question.id))
  const unavailable = requested.filter(id => !eligibleIds.has(id))
  const matchingIds = requested.length ? requested.filter(id => eligibleIds.has(id)) : [...eligibleIds]
  const limit = Math.min(maxQuestions, matchingIds.length)
  const size = Number(count)
  const validSize = Number.isInteger(size) && size >= 1
  const actualSize = validSize ? Math.min(size, limit) : 0

  return <form className="test-composer" onSubmit={event => {
    event.preventDefault()
    if (!blocked && actualSize && !unavailable.length) {
      onStart({ mode, count: actualSize, ids: matchingIds, order, name: name.trim() })
    }
  }}>
    <SubjectPicker options={subjectOptions} selected={subjects}
      onSelect={selection => { setSubjects(selection); setTopic('') }} />
    <SystemPicker systemTree={systemTree} selected={systemKeys}
      onSelect={selection => { setSystemKeys(selection); setTopic('') }} />
    <ComposerSection number="III" title="Question Filters">
      <fieldset>
        <legend>Status (Select One)</legend>
        <div className="composer-segments composer-status">
          {statuses.map(value => <label key={value}>
            <input type="radio" name="question-status" value={value} checked={status === value} onChange={() => setStatus(value)} />
            <span>{value}</span>
          </label>)}
        </div>
      </fieldset>
      <label className="composer-topic">Topic<select aria-label="Topic" value={topic} onChange={event => setTopic(event.target.value)}>
        <option value="">All topics</option>
        {topics.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <details className="composer-custom-ids" open={ids ? true : undefined}>
        <summary>Specify custom question IDs</summary>
        <label>Question IDs (optional)
          <textarea rows={2} maxLength={100000} value={ids} onChange={event => setIds(event.target.value)}
            placeholder="Separate IDs with spaces or commas" />
        </label>
        {!!unavailable.length && <p className="composer-feedback" role="status">
          {unavailable.length} {unavailable.length === 1 ? 'ID does' : 'IDs do'} not match the current filters or published question bank.
          {' '}{unavailable.slice(0, 5).join(', ')}{unavailable.length > 5 ? '…' : ''}
        </p>}
      </details>
    </ComposerSection>
    <ComposerSection number="IV" title="Test Parameters">
      <label>Test Name (optional)
        <input maxLength={100} value={name} onChange={event => setName(event.target.value)}
          placeholder="e.g., Cardiology Review Block 1" />
      </label>
      <small>{name.length}/100 characters</small>
      <div className="composer-parameters">
        <section className="composer-card">
          <h3>Number of Questions</h3>
          <p role="status">Max available based on selection: <strong>{matchingIds.length}</strong> · {maxQuestions} per test</p>
          <div className="composer-count">
            <button type="button" aria-label="Fewer questions" disabled={actualSize < 2}
              onClick={() => setCount(String(actualSize - 1))}>−</button>
            <input aria-label="Number of questions" inputMode="numeric" value={count === '' ? '' : actualSize || ''}
              disabled={!limit} onChange={event => {
                if (/^\d{0,3}$/.test(event.target.value)) setCount(event.target.value)
              }} />
            <button type="button" aria-label="More questions" disabled={!limit || actualSize >= limit}
              onClick={() => setCount(String(actualSize + 1))}>+</button>
          </div>
          <fieldset>
            <legend>Order</legend>
            <div className="composer-segments">
              {['random', 'sequential'].map(value => <label key={value}>
                <input type="radio" name="test-order" checked={order === value} onChange={() => setOrder(value)} />
                <span>{value === 'random' ? 'Random' : 'Sequential'}</span>
              </label>)}
            </div>
          </fieldset>
        </section>
        <fieldset className="composer-card">
          <h3>Study Mode</h3>
          <div className="composer-modes" role="group" aria-label="Study mode">
            <label><input type="radio" name="study-mode" checked={mode === 'tutor'} onChange={() => setMode('tutor')} />
              <span><strong>Tutor Mode</strong><small>Receive immediate feedback after each question.</small></span></label>
            <label><input type="radio" name="study-mode" checked={mode === 'timed'} onChange={() => setMode('timed')} />
              <span><strong>Timed Mode</strong><small>Complete the test at 90 seconds per question.</small></span></label>
          </div>
        </fieldset>
      </div>
    </ComposerSection>
    <section className="composer-dossier">
      <h2>Examination Dossier</h2>
      <p>Please verify the parameters below before commencing the test.</p>
      <div><strong>{name.trim() || 'BlackMed – USMLE Step 1'} • {subjects.length ? `${subjects.length} selected ${subjects.length === 1 ? 'subject' : 'subjects'}` : 'All Subjects'} • {actualSize} Questions</strong>
        <p>Order: <b>{order}</b> · Filters: <b>{status}</b> · Mode: <b>{mode}</b></p></div>
      {!matchingIds.length && <p>No questions match this selection.</p>}
      <button type="submit" disabled={blocked || !actualSize || unavailable.length > 0}>{blocked ? 'Starting…' : 'Begin Test'}</button>
    </section>
  </form>
}
