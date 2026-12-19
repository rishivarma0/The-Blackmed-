import { useEffect, useState } from 'react'

const defaultMinutes = { study: 25, rest: 5 }
const maxMinutes = 1440

export default function StudyTimer() {
  const [mode, setMode] = useState('study')
  const [minutes, setMinutes] = useState(defaultMinutes)
  const [draft, setDraft] = useState(null)
  const [remaining, setRemaining] = useState(defaultMinutes.study * 60)
  const [deadline, setDeadline] = useState(null)
  useEffect(() => {
    if (!deadline) return
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setRemaining(seconds)
      if (!seconds) setDeadline(null)
    }, 200)
    return () => clearInterval(timer)
  }, [deadline])

  function reset(nextMode = mode) {
    setDeadline(null)
    setDraft(null)
    setRemaining(minutes[nextMode] * 60)
  }

  function changeDuration(value) {
    setDraft(value)
    const duration = Number(value)
    if (!Number.isInteger(duration) || duration < 1 || duration > maxMinutes) return
    setMinutes(current => ({ ...current, [mode]: duration }))
    setRemaining(duration * 60)
  }

  const time = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`

  return <details className="study-timer" name="header-panel">
    <summary className="header-tool">Pomodoro{deadline && <span aria-hidden="true"> · {time}</span>}</summary>
    <div className="header-popover">
      <label>Interval<select aria-label="Pomodoro interval" value={mode} onChange={event => {
        setMode(event.target.value)
        reset(event.target.value)
      }}>
        <option value="study">Focus</option>
        <option value="rest">Break</option>
      </select></label>
      <label>Duration (minutes)
        <input type="number" min="1" max={maxMinutes} step="1" value={draft ?? minutes[mode]}
          disabled={Boolean(deadline)} onChange={event => changeDuration(event.target.value)} onBlur={() => setDraft(null)} />
      </label>
      <p role="timer" aria-label="Pomodoro remaining">
        {time}
      </p>
      {!remaining && <p role="status">{mode === 'study' ? 'Focus session finished.' : 'Break finished.'}</p>}
      <button type="button" onClick={() => {
        if (deadline) {
          setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
          setDeadline(null)
        } else {
          const seconds = remaining || minutes[mode] * 60
          setRemaining(seconds)
          setDeadline(Date.now() + seconds * 1000)
        }
      }}>{deadline ? 'Pause timer' : 'Start timer'}</button>
      <button type="button" onClick={() => reset()}>Reset timer</button>
    </div>
  </details>
}
