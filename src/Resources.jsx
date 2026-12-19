import LecturePlayer from './LecturePlayer'
import { youtubeVideoId } from './lib/youtube'
import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import { privateFileUrl, uploadPrivateMedia } from './lib/privateMedia'

const bucket = 'blackmed-resources'
const storagePrefix = 'storage:'
const megabyte = 1024 * 1024
const pdfLimit = 40 * megabyte
const privatePath = value => typeof value === 'string' && value.startsWith(storagePrefix)
  ? value.slice(storagePrefix.length) : null

function safeLink(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch { return null }
}

function BulkPdfUpload({ userId, onPublished }) {
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)

  async function submit(event) {
    event.preventDefault()
    if (progress) return
    const form = event.currentTarget
    const files = new FormData(form).getAll('pdfs').filter(file => file.size)
    if (files.length < 1 || files.length > 25) {
      setResult({ saved: 0, failures: ['Choose between 1 and 25 files per batch.'] })
      return
    }
    const failures = []
    let saved = 0
    setResult(null)
    for (const [index, file] of files.entries()) {
      setProgress({ current: index + 1, total: files.length, percent: 0 })
      if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf') || file.size > pdfLimit) {
        failures.push(file.name + ' — choose a PDF up to 40 MB.')
        continue
      }
      const path = `${userId}/${crypto.randomUUID()}.pdf`
      const title = file.name.replace(/\.pdf$/i, '').trim().slice(0, 150) || 'Untitled PDF'
      let uploaded = false
      try {
        const backend = await uploadPrivateMedia(bucket, path, file, {
          contentType: 'application/pdf',
          onProgress: (sent, total) => {
            if (total) setProgress({ current: index + 1, total: files.length, percent: Math.floor(100 * sent / total) })
          },
        })
        uploaded = true
        const { error } = await supabase.from('content_items').insert({
          title, module: 'notes', external_ref: storagePrefix + path,
          is_published: true, created_by: userId,
          ...(backend && { media_backend: backend }),
        })
        if (error) throw error
        saved++
      } catch {
        failures.push(file.name + (uploaded
          ? ' — file uploaded, but publishing was not confirmed. Check the library before retrying.'
          : ' — upload failed.'))
      }
    }
    setProgress(null)
    setResult({ saved, failures })
    if (saved) {
      form.reset()
      onPublished()
    }
  }

  return <details className="study-panel qbank-panel">
    <summary>Bulk upload PDFs</summary>
    <p>Choose up to 25 PDFs, each up to 40 MB. PDFs are added to All Notes with temporary titles you can edit later.</p>
    <form className="resource-form" onSubmit={submit}>
      <label>PDF files <input name="pdfs" type="file" accept=".pdf,application/pdf" multiple required disabled={Boolean(progress)} /></label>
      <label className="study-option"><input type="checkbox" required disabled={Boolean(progress)} /> I have permission to share these PDFs with the group.</label>
      <button disabled={Boolean(progress)}>{progress ? 'Uploading…' : 'Upload PDFs'}</button>
    </form>
    {progress && <p role="status">File {progress.current} of {progress.total} · {progress.percent}%</p>}
    {result && <div role="status">
      <p>Published {result.saved} PDF{result.saved === 1 ? '' : 's'}.</p>
      {result.failures.length > 0 && <ul>{result.failures.map((failure, index) => <li key={index}>{failure}</li>)}</ul>}
    </div>}
  </details>
}

function RenamePdf({ item, onRenamed }) {
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function rename(event) {
    event.preventDefault()
    const title = String(new FormData(event.currentTarget).get('title')).trim()
    if (!title) { setError('Enter a title.'); return }
    setSaving(true)
    setError('')
    try {
      const { data, error } = await supabase.from('content_items').update({ title })
        .eq('id', item.id).eq('module', 'notes').select('id,title').single()
      if (error) throw error
      onRenamed(data)
      setEditing(false)
    } catch {
      setError('Could not save the title. Try again.')
    } finally {
      setSaving(false)
    }
  }

  if (!editing) return <button type="button" onClick={() => setEditing(true)}>Rename PDF</button>
  return <form className="resource-form" onSubmit={rename}>
    <label>New title <input name="title" defaultValue={item.title} maxLength={150} required /></label>
    <div className="filter-row">
      <button disabled={saving}>{saving ? 'Saving…' : 'Save title'}</button>
      <button type="button" disabled={saving} onClick={() => { setEditing(false); setError('') }}>Cancel</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>
}

export default function Resources({ admin, userId, module }) {
  const [items, setItems] = useState([])
  const [revision, setRevision] = useState(0)
  const [loadStatus, setLoadStatus] = useState('loading')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState(null)
  const [upload, setUpload] = useState(false)
  const [uploadPercent, setUploadPercent] = useState(null)
  const [course, setCourse] = useState('')
  const [chapter, setChapter] = useState('')
  const [topic, setTopic] = useState('')
  const [search, setSearch] = useState('')
  const isVideo = module === 'video'

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const rows = []
      const pageSize = 100
      for (let offset = 0; ; offset += pageSize) {
        let query = supabase.from('content_items').select(isVideo
          ? 'id,title,description,module,external_ref,video_subject,video_system,video_topic,video_course,video_chapter,video_order'
          : 'id,title,description,module,external_ref,media_backend')
          .eq('module', module).eq('is_published', true)
        query = isVideo ? query.order('video_subject').order('video_system').order('video_topic').order('video_order').order('title')
          : query.order('created_at', { ascending: false })
        const { data, error } = await query.order('id').range(offset, offset + pageSize - 1)
          .abortSignal(controller.signal)
        if (error) throw error
        rows.push(...data)
        if (data.length < pageSize) break
      }
      if (!controller.signal.aborted) {
        setItems(rows)
        setLoadStatus('ready')
      }
    }
    load().catch(() => {
      if (!controller.signal.aborted) setLoadStatus('error')
    })
    return () => controller.abort()
  }, [isVideo, module, revision])

  async function publish(event) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const title = String(values.get('title')).trim()
    const videoId = isVideo ? youtubeVideoId(values.get('url')) : null
    const url = isVideo ? (videoId ? 'https://www.youtube.com/watch?v=' + videoId : null) : safeLink(values.get('url'))
    const file = values.get('asset')
    const mime = 'application/pdf'
    const maxMb = 40
    setMessage(null)
    if (!title || (!upload && !url)) {
      setMessage({ error: true, text: isVideo ? 'Enter a title and a valid YouTube video URL.' : 'Enter a title and, for a link, a valid HTTPS URL without embedded credentials.' })
      return
    }
    if (!isVideo && upload && (!file?.size || file.size > maxMb * megabyte || file.type !== mime)) {
      setMessage({ error: true, text: `Choose a ${isVideo ? 'MP4' : 'PDF'} no larger than ${maxMb} MB.` })
      return
    }
    const videoCatalog = isVideo ? {
      video_subject: String(values.get('subject')).trim(),
      video_system: String(values.get('system')).trim(),
      video_topic: String(values.get('topic')).trim(),
    } : {}
    if (isVideo && (!videoCatalog.video_subject || !videoCatalog.video_system || !videoCatalog.video_topic)) {
      setMessage({ error: true, text: 'Enter the subject, organ system, and topic.' })
      return
    }
    setSaving(true)
    let path
    let backend
    try {
      if (!isVideo && upload) {
        path = userId + '/' + crypto.randomUUID() + '.pdf'
        backend = await uploadPrivateMedia(bucket, path, file, {
          contentType: mime,
          onProgress: (sent, total) => { if (total) setUploadPercent(Math.floor(100 * sent / total)) },
        })
      }
      const { error } = await supabase.from('content_items').insert({
        title,
        description: String(values.get('description')).trim(),
        module,
        external_ref: path ? storagePrefix + path : url,
        is_published: true,
        created_by: userId,
        ...videoCatalog,
        ...(backend && { media_backend: backend }),
      })
      if (error) throw error
      form.reset()
      setMessage({ text: 'Resource published.' })
      setLoadStatus('loading')
      setRevision(value => value + 1)
    } catch {
      setMessage({ error: true, text: path
        ? 'BlackMed could not confirm publication. Refresh before retrying; an unpublished upload may need to be removed by the project owner.'
        : 'BlackMed could not confirm publication. Refresh the library before retrying.' })
    } finally { setSaving(false); setUploadPercent(null) }
  }

  const subjectName = item => item.video_subject ?? item.video_course ?? 'Uncategorized'
  const systemName = item => item.video_system ?? item.video_chapter ?? 'General'
  const topicName = item => item.video_topic ?? 'General'
  const usableItems = items.filter(item => item.module === module && (isVideo
    ? youtubeVideoId(item.external_ref) : privatePath(item.external_ref) || safeLink(item.external_ref)))
  const subjects = [...new Set(usableItems.map(subjectName))]
  const inSubject = course ? usableItems.filter(item => subjectName(item) === course) : usableItems
  const systems = [...new Set(inSubject.map(systemName))]
  const inSystem = chapter ? inSubject.filter(item => systemName(item) === chapter) : inSubject
  const topics = [...new Set(inSystem.map(topicName))]
  const needle = search.trim().toLowerCase()
  const visibleItems = isVideo ? inSystem.filter(item =>
    (!topic || topicName(item) === topic) &&
    [item.title, item.description, subjectName(item), systemName(item), topicName(item)].some(value => value?.toLowerCase().includes(needle))
  ) : usableItems
  return <section className="study">
    <header className="view-heading"><p className="eyebrow">Study library</p><h1>{module === 'video' ? 'Video Library' : 'Notes'}</h1>
      <p>{isVideo ? 'USMLE Step 1 · Watch lectures by subject, system, and topic.' : 'Resources your group has permission to use. Hosted files are private to BlackMed; outside providers control access to their links.'}</p></header>
    {admin && !isVideo && <BulkPdfUpload userId={userId}
      onPublished={() => { setLoadStatus('loading'); setRevision(value => value + 1) }} />}
    {admin && <details className="study-panel qbank-panel">
      <summary>{isVideo ? 'Add a lecture (admin)' : 'Add a resource (admin)'}</summary>
      <form className="resource-form" onSubmit={publish}>
        <label>Title <input name="title" maxLength={150} required /></label>
        {isVideo ? <>
          <label>Subject <input name="subject" maxLength={100} required /></label>
          <label>Organ system <input name="system" maxLength={100} required /></label>
          <label>Topic <input name="topic" maxLength={100} required /></label>
          <label>Unlisted YouTube URL <input name="url" type="url" maxLength={2000} required /></label>
          <small>Set visibility to Unlisted in YouTube Studio and enable embedding.</small>
        </> : <>
          <label className="study-option"><input type="checkbox" checked={upload} disabled={saving}
            onChange={event => setUpload(event.target.checked)} /> Upload a private file instead of linking</label>
          {upload ? <label>PDF (up to 40 MB)<input name="asset" type="file" accept=".pdf,application/pdf" required /></label>
            : <label>HTTPS link <input name="url" type="url" maxLength={2000} required /></label>}
        </>}
        <label>Description <textarea name="description" maxLength={500} rows={2} /></label>
        <label className="study-option"><input type="checkbox" required /> I have permission to share this resource with the group.</label>
        <button disabled={saving}>{saving ? 'Publishing…' : 'Publish resource'}</button>
        {uploadPercent !== null && <p role="status">Uploading PDF… {uploadPercent}%</p>}
      </form>
      {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </details>}
    {isVideo && loadStatus === 'ready' && usableItems.length > 0 && <div className="flashcard-filters">
      <label>Search lectures <input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>Subject <select aria-label="Filter by subject" value={course} onChange={event => {
        setCourse(event.target.value); setChapter(''); setTopic('')
      }}><option value="">All subjects</option>{subjects.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Organ system <select aria-label="Filter by organ system" value={chapter} onChange={event => {
        setChapter(event.target.value); setTopic('')
      }}><option value="">All systems</option>{systems.map(name => <option key={name}>{name}</option>)}</select></label>
      <label>Topic <select aria-label="Filter by topic" value={topic} onChange={event => setTopic(event.target.value)}>
        <option value="">All topics</option>{topics.map(name => <option key={name}>{name}</option>)}</select></label>
    </div>}
    {loadStatus === 'loading' && <p role="status">Loading resources…</p>}
    {loadStatus === 'error' && <p role="alert">Could not load resources. <button onClick={() => {
      setLoadStatus('loading')
      setRevision(value => value + 1)
    }}>Retry</button></p>}
    {isVideo && loadStatus === 'ready' && !visibleItems.length && <article className="study-panel"><p>No lectures in this view yet.</p></article>}
    {isVideo ? <LecturePlayer lectures={visibleItems} userId={userId} subjectName={subjectName}
      systemName={systemName} topicName={topicName} /> : <section aria-labelledby="all-notes-heading">
      <h2 id="all-notes-heading">All Notes</h2>
      {loadStatus === 'ready' && !visibleItems.length && <p>No notes have been added yet.</p>}
      <div className="study-grid">
        {visibleItems.map(item => <article key={item.id} className="study-panel">
          <p className="eyebrow">Notes / PDF</p>
          <h2>{item.title}</h2><p>{item.description}</p>
          {privatePath(item.external_ref) ? <PrivateFile path={privatePath(item.external_ref)} backend={item.media_backend} />
            : <a href={safeLink(item.external_ref)} target="_blank" rel="noopener noreferrer">Open source ↗</a>}
          {admin && !isVideo && privatePath(item.external_ref) && <div className="resource-form">
            <RenamePdf item={item} onRenamed={renamed => setItems(current =>
              current.map(row => row.id === renamed.id ? { ...row, title: renamed.title } : row)
            )} />
          </div>}
        </article>)}
      </div>
    </section>}
  </section>
}

function PrivateFile({ path, backend }) {
  const [link, setLink] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!link) return
    const timer = setTimeout(() => setLink(null), 50_000)
    return () => clearTimeout(timer)
  }, [link])
  async function requestLink() {
    setBusy(true)
    setError(false)
    try {
      const url = safeLink(await privateFileUrl(bucket, path, backend))
      if (!url) throw new Error('Missing download link')
      setLink(url)
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  return <>
    {link ? <a href={link} target="_blank" rel="noopener noreferrer">Open private file ↗</a>
      : <button disabled={busy} onClick={requestLink}>{busy ? 'Preparing…' : 'Prepare private file'}</button>}
    {error && <p role="alert">Could not open this file. Please try again.</p>}
  </>
}
