import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import AccountSettings from './AccountSettings'
import { saveDisplayName } from './lib/profile'
import StudyTimer from './StudyTimer'
import LabValues from './LabValues'
import StudyWorkspace from './StudyWorkspace'
import FlashcardManager from './FlashcardManager'
import ExamBank from './ExamBank'
import MedicalLibrary from './MedicalLibrary'
import MedicalLibraryManager from './MedicalLibraryManager'
import PersonalNotes from './PersonalNotes'
import QuestionManager from './QuestionManager'
import Resources from './Resources'
import Overview from './Overview'

const membershipRequestTimeout = 10000
const studySections = ['Overview', 'QBank', 'Flashcards', 'Medical Library', 'Video Lectures', 'Notes', 'Test History', 'My Notes', 'Reports']
const navLabels = { Overview: 'Dashboard', QBank: 'QBanks', 'Medical Library': 'Library', 'Video Lectures': 'Video Library' }
const navIcons = { Overview: '⌂', QBank: '▤', Flashcards: '▱', 'Medical Library': '▣', 'Video Lectures': '▷', Notes: '≡', 'Test History': '◷', 'My Notes': '▧', Reports: '▥', Settings: '⚙', Admin: '◇' }

function BrandMark() {
  return <span className="brand-mark" aria-hidden="true">
    <svg viewBox="0 0 92 114" xmlns="http://www.w3.org/2000/svg">
      <path className="brand-shield" d="M46 4 86 19v33c0 28-17 47-40 58C23 99 6 80 6 52V19L46 4Z" strokeWidth="3" strokeLinejoin="round" />
      <path className="brand-monogram" d="M35 23h20c13 0 21 7 21 18 0 7-4 13-10 16 7 3 11 9 11 17 0 12-9 20-23 20H35V82h18c7 0 11-4 11-9s-4-9-11-9H47V50h6c6 0 10-3 10-8s-4-8-10-8H35V23Z" />
      <path className="brand-monogram" d="M29 36h13v13h13v14H42v13H29V63H16V49h13V36Z" />
      <path className="brand-pulse" d="M16 56h12l4-8 6 17 6-21 5 15 4-3h14" fill="none" strokeWidth="4.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  </span>
}

function AccessForm({ userId, needsInvite, onComplete }) {
  const onboarding = Boolean(userId)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const displayName = String(fields.get('displayName') ?? '').trim()
    if (onboarding && !displayName) {
      setMessage('Enter the name you want to use in BlackMed.')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      if (!onboarding) {
        const { data, error } = await supabase.rpc('issue_blackmed_invite', { target_email: fields.get('email') })
        if (error) throw error
        setMessage(data)
        return
      }
      if (needsInvite) {
        const { data, error } = await supabase.rpc('redeem_blackmed_invite', { invite_code: fields.get('invite') })
        if (error) throw error
        if (!data) {
          setMessage('This code is invalid, expired, used, or assigned to another email.')
          return
        }
      }
      onComplete(await saveDisplayName(userId, displayName))
    } catch (error) {
      setMessage(error.message)
    } finally {
      setBusy(false)
    }
  }

  return <form className="access-form" onSubmit={submit}>
    {onboarding && <label>Display name
      <input name="displayName" autoComplete="name" maxLength={48} required />
    </label>}
    {needsInvite && <label>Invite code
      <input name="invite" autoComplete="off" spellCheck={false} required />
    </label>}
    {!onboarding && <label>Friend’s email address
      <input name="email" type="email" autoComplete="off" required />
    </label>}
    <button className="app-button" disabled={busy}>{onboarding ? 'Continue to BlackMed' : 'Generate code'}</button>
    {message && <p role="status">{message}</p>}
  </form>
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [member, setMember] = useState(undefined)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [membershipError, setMembershipError] = useState(false)
  const [authSlow, setAuthSlow] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [section, setSection] = useState('Overview')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [qbankIds, setQbankIds] = useState('')
  const [qbankTopic, setQbankTopic] = useState('')
  const [noteSeed, setNoteSeed] = useState(null)
  const [theme, setTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('blackmed.theme')
      return ['dark', 'light', 'system'].includes(saved) ? saved : 'dark'
    } catch {
      return 'dark'
    }
  })
  const userId = session?.user.id

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'light' : 'dark') : theme
    }
    apply()
    try { localStorage.setItem('blackmed.theme', theme) } catch { /* Appearance still applies for this session. */ }
    if (theme !== 'system') return
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])

  useEffect(() => {
    if (!supabase) return undefined
    const timer = setTimeout(() => setAuthSlow(true), membershipRequestTimeout)
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => {
      clearTimeout(timer)
      data.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!userId) return
    let current = true
    const controller = new AbortController()
    const deadline = setTimeout(() => controller.abort(), membershipRequestTimeout)
    setMember(undefined)
    setMembershipError(false)
    supabase.from('profiles').select('role, display_name').eq('id', userId)
      .abortSignal(controller.signal).maybeSingle()
      .then(({ data, error: queryError }) => {
        if (!current) return
        setMembershipError(Boolean(queryError))
        setMember(data ? { ...data, id: userId } : null)
      })
      .finally(() => clearTimeout(deadline))
    return () => {
      current = false
      clearTimeout(deadline)
      controller.abort()
    }
  }, [userId, revision])

  async function signIn() {
    setSigningIn(true)
    setError('')
    try {
      const { error: signInError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: new URL('/', window.location.origin).href },
      })
      if (signInError) throw signInError
    } catch {
      setError('Could not start Google sign-in. Please try again.')
      setSigningIn(false)
    }
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) setError(error.message)
    else {
      setMember(undefined)
      setError('')
      navigate('Overview')
    }
  }

  const needsProfile = session && !membershipError && (member === null || (
    member?.id === userId && !member?.display_name?.trim()
  ))
  if (!supabase || !session || member?.id !== userId || needsProfile) {
    return <main className="login-shell">
      <section className="login-card" aria-label="BlackMed sign-in">
        <p className="eyebrow">Private USMLE study group</p>
        <h1 className="brand login-brand"><BrandMark />
          <span>Black<span className="brand-accent">Med</span></span>
        </h1>
        {!supabase && <p className="hero-copy">Set up the Supabase connection to sign in.</p>}
        {supabase && session === undefined && !authSlow && <p role="status">Checking sign-in…</p>}
        {supabase && session === undefined && authSlow && <p role="alert">
          Sign-in took too long. <button onClick={() => window.location.replace(window.location.origin)}>Start again</button>
        </p>}
        {supabase && session === null && <>
          <p className="login-copy">Sign in to your private study workspace.</p>
          <button className="google-signin" disabled={signingIn} onClick={signIn}>
            {signingIn ? 'Opening Google…' : 'Continue with Google'}
          </button>
          <p className="login-footnote">Membership is by invitation.</p>
        </>}
        {session && member === undefined && <p role="status">Checking membership…</p>}
        {session && membershipError && <p role="alert">
          Could not verify membership. <button onClick={() => setRevision(value => value + 1)}>Retry</button>
        </p>}
        {needsProfile && <>
          <p className="login-copy">{member === null ? 'Choose your name and enter your invite code.' : 'Choose the name you want to use in BlackMed.'}</p>
          <AccessForm key={userId} userId={userId} needsInvite={member === null} onComplete={setMember} />
        </>}
        {session && <button onClick={signOut}>Sign out</button>}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  }

  const isAdmin = member.role === 'admin'
  function navigate(target) {
    setQbankIds('')
    setQbankTopic('')
    setNoteSeed(null)
    setSection(target)
  }

  function openQuestions(ids) {
    setQbankTopic('')
    setQbankIds(ids.join(', '))
    setSection('QBank')
  }

  function practiceTopic(topic) {
    setQbankIds('')
    setQbankTopic(topic)
    setSection('QBank')
  }

  function openNote(fields) {
    setNoteSeed(fields)
    setSection('My Notes')
  }

  const activeSection = section === 'Admin' && !isAdmin ? 'Overview' : section
  const sections = [...studySections, 'Settings', ...(isAdmin ? ['Admin'] : [])]

  return <div className="workspace">
    <header className="workspace-header">
      <button className="app-button sidebar-toggle" aria-expanded={sidebarOpen} type="button"
        aria-label={sidebarOpen ? 'Hide menu' : 'Show menu'}
        aria-controls="workspace-sidebar" onClick={() => setSidebarOpen(open => !open)}>
        <span aria-hidden="true" className="menu-bars"><span /><span /><span /></span>
      </button>
      <div className="brand"><BrandMark />
        <span>Black<span className="brand-accent">Med</span></span>
      </div>
      <div className="header-tools">
        <LabValues className="header-tool" />
        <StudyTimer key={userId} />
        <details className="account-tools" name="header-panel">
          <summary aria-label={`Hello, ${member.display_name}`}>
            <span>{member.display_name}</span><span className="account-avatar" aria-hidden="true">{member.display_name.trim().charAt(0).toUpperCase()}</span>
          </summary>
          <div className="header-popover account-popover">
            <div className="account-themes" role="group" aria-label="Color theme">
              {['light', 'dark'].map(value => <button type="button" key={value} aria-pressed={theme === value}
                onClick={() => setTheme(value)}>{value === 'light' ? 'Light' : 'Dark'}</button>)}
            </div>
            <button type="button" onClick={event => {
              event.currentTarget.closest('details').open = false
              navigate('Settings')
            }}>My Settings</button>
            <button className="account-signout" type="button" onClick={signOut}>Sign out</button>
          </div>
        </details>
      </div>
    </header>
    <div className="workspace-body">
      <aside id="workspace-sidebar" className="workspace-sidebar" hidden={!sidebarOpen}>
        <nav aria-label="BlackMed sections">
          {sections.map((name, index) => <div className="sidebar-entry" key={name}>
            {index === 1 && <span className="sidebar-group">Learn</span>}
            {name === 'Test History' && <span className="sidebar-group">Review</span>}
            {name === 'Settings' && <span className="sidebar-group">Account</span>}
            <button type="button" aria-current={activeSection === name ? 'page' : undefined}
              onClick={() => navigate(name)}><span className="sidebar-icon" aria-hidden="true">{navIcons[name]}</span>{navLabels[name] ?? name}</button>
          </div>)}
        </nav>
      </aside>
      <main className="workspace-main">
        {error && <p role="alert">{error}</p>}
        {(activeSection === 'Overview' || activeSection === 'Reports') ? <Overview key={`${userId}:${activeSection}`} reports={activeSection === 'Reports'} userId={userId} onNavigate={navigate} onPracticeTopic={practiceTopic} />
        : activeSection === 'Settings' ? <AccountSettings key={userId} member={member} email={session.user.email}
          theme={theme} onTheme={setTheme} onProfile={setMember} onSignOut={signOut} />
        : activeSection === 'Admin' ? <section className="study">
          <h1>Admin</h1>
          <article className="study-panel"><h2>Invite a friend</h2>
            <p>Generate a one-time code tied to their Google email. It expires after 48 hours.</p>
            <AccessForm />
          </article>
          <QuestionManager />
          <FlashcardManager userId={userId} />
          <MedicalLibraryManager userId={userId} />
        </section> : activeSection === 'Medical Library' ? <MedicalLibrary key={userId} userId={userId} onQuestions={openQuestions}
          onNote={item => openNote({ title: item.title, subject: item.subject, organ_system: item.organ_system, article_id: item.id })} />
        : activeSection === 'My Notes' ? <PersonalNotes key={userId} userId={userId} seed={noteSeed} onSeedConsumed={() => setNoteSeed(null)} onFindQuestion={() => navigate('QBank')} />
        : activeSection === 'Video Lectures' ? <Resources key="video" admin={isAdmin} userId={userId} module="video" />
        : activeSection === 'Notes' ? <Resources key="notes" admin={isAdmin} userId={userId} module="notes" />
        : (activeSection === 'QBank' || activeSection === 'Test History') ? <ExamBank key={`${userId}:${activeSection}`} historyOnly={activeSection === 'Test History'} onRetestFromHistory={openQuestions} onDashboard={() => navigate('Overview')} initialQuestionIds={qbankIds} initialTopic={qbankTopic}
          onNote={item => openNote({ title: item.topic, subject: item.subject, organ_system: item.organ_system, question_id: item.external_id })}>
          <StudyWorkspace userId={userId} section="QBank" />
        </ExamBank> : <StudyWorkspace key={userId} userId={userId} section="Flashcards" />}
      </main>
    </div>
  </div>
}
