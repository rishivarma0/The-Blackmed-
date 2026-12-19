import { useState } from 'react'
import { saveDisplayName } from './lib/profile'

export default function AccountSettings({ member, email, theme, onTheme, onProfile, onSignOut }) {
  const [name, setName] = useState(member.display_name)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const [panel, setPanel] = useState('Personal information')

  async function save(event) {
    event.preventDefault()
    const next = name.trim()
    if (!next || next === member.display_name || busy) return
    setBusy(true)
    setFailed(false)
    setMessage('')
    try {
      const profile = await saveDisplayName(member.id, next)
      onProfile(profile)
      setName(profile.display_name)
      setMessage('Profile saved.')
    } catch {
      setFailed(true)
      setMessage('Could not save your profile. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="study settings">
    <header className="view-heading"><h1>Profile &amp; Settings</h1></header>
    <div className="settings-grid">
      <nav className="study-panel settings-menu" aria-label="Settings pages">
        <h2>Settings</h2>
        {['Personal information', 'Appearance', 'Session'].map(item =>
          <button type="button" key={item} aria-current={panel === item ? 'page' : undefined}
            onClick={() => setPanel(item)}>{item}</button>)}
      </nav>
      {panel === 'Personal information' && <article className="study-panel settings-profile">
        <h2>Personal information</h2>
        <form className="resource-form" onSubmit={save}>
          <label>Display name<input autoComplete="name" required maxLength={48} value={name}
            onChange={event => { setName(event.target.value); setMessage('') }} /></label>
          <label>Google email<input type="email" value={email ?? ''} readOnly /></label>
          <button type="submit" disabled={busy || !name.trim() || name.trim() === member.display_name}>{busy ? 'Saving…' : 'Save profile'}</button>
          {message && <small role={failed ? 'alert' : 'status'}>{message}</small>}
        </form>
      </article>}
      {panel === 'Appearance' && <article className="study-panel settings-profile">
        <h2>Appearance</h2>
        <label className="settings-theme">Theme<select aria-label="Theme" value={theme} onChange={event => onTheme(event.target.value)}>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
          <option value="system">Match device</option>
        </select></label>
        <p><small>Saved on this device.</small></p>
      </article>}
      {panel === 'Session' && <article className="study-panel settings-profile">
        <h2>Session</h2>
        <p>Signed in with Google.</p>
        <button type="button" onClick={onSignOut}>Sign out</button>
      </article>}
    </div>
  </section>
}
