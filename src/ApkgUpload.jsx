import { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'

export async function inspectApkg(file) {
  if (!/\.apkg$/i.test(file.name) || !file.size || file.size > 4 * 1024 ** 3) throw new Error('Choose an APKG up to 4 GiB.')
  const { ZipReader, BlobReader } = await import('@zip.js/zip.js')
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false })
  try {
    const entries = await reader.getEntries()
    const collection = entries.find(e => /^collection\.(anki2|anki21|anki21b)$/.test(e.filename))
    if (!collection || collection.encrypted || !entries.some(e => e.filename === 'media')) throw new Error('This is not a supported, unencrypted Anki deck archive.')
    // Inspect the ZIP directory only; do not unpack gigabytes of media in memory.
    return { collection: collection.filename, entries: entries.length, mediaFiles: entries.filter(e => /^\d+$/.test(e.filename)).length,
      expandedBytes: entries.reduce((sum, e) => sum + e.uncompressedSize, 0) }
  } finally { await reader.close() }
}

export default function ApkgUpload({ userId }) {
  const [jobs, setJobs] = useState([]), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [percent, setPercent] = useState(0)
  const stop = useRef(false)
  async function refresh() {
    const { data, error } = await supabase.from('apkg_uploads').select('id,filename,size,status,manifest,fingerprint').eq('created_by', userId).order('created_at', { ascending: false }).limit(30)
    if (error) throw new Error('Could not load APKG uploads. Check the database migration.')
    setJobs(data)
  }
  useEffect(() => { refresh().catch(e => setNotice(e.message)); return () => { stop.current = true } }, [userId])
  async function api(operation, id, part) {
    const { data } = await supabase.auth.getSession()
    if (!data.session) throw new Error('Sign in again.')
    const response = await fetch('/api/apkg-upload', { method: 'POST', headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, id, part }) })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || 'Upload failed. Try resuming.')
    return result
  }
  async function upload(event) {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('apkg')
    setBusy(true); stop.current = false; setPercent(0); setNotice('Inspecting archive directory…')
    try {
      const manifest = await inspectApkg(file)
      const sample = new Blob([file.slice(0, 1024 ** 2), file.slice(-(1024 ** 2)), `${file.size}:${file.lastModified}:${file.name}`])
      const fingerprint = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await sample.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('')
      const { data: existing, error: lookupError } = await supabase.from('apkg_uploads').select('*').eq('created_by', userId).eq('fingerprint', fingerprint).maybeSingle()
      if (lookupError) throw lookupError
      let job = existing
      if (!job) {
        job = { id: crypto.randomUUID(), created_by: userId, filename: file.name, size: file.size, fingerprint, manifest }
        const { error } = await supabase.from('apkg_uploads').insert(job)
        if (error) throw error
      }
      const state = await api('start', job.id)
      if (!state.uploaded) {
        const done = new Set(state.parts.map(p => p.number))
        let sent = state.parts.reduce((sum, p) => sum + p.size, 0)
        for (let part = 1; part <= Math.ceil(file.size / state.partBytes); part++) {
          if (stop.current) { setNotice('Paused. Select the same unchanged file to resume.'); await refresh(); return }
          if (done.has(part)) continue
          const chunk = file.slice((part - 1) * state.partBytes, Math.min(part * state.partBytes, file.size))
          setNotice(`Uploading part ${part} of ${Math.ceil(file.size / state.partBytes)}…`)
          let lastError
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const { url } = await api('part', job.id, part)
              await new Promise((resolve, reject) => {
                const xhr = new XMLHttpRequest(); xhr.open('PUT', url); xhr.timeout = 15 * 60 * 1000
                xhr.upload.onprogress = e => setPercent(Math.floor((sent + e.loaded) / file.size * 100))
                xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error('R2 rejected a part. Check bucket CORS and permissions.'))
                xhr.onerror = xhr.ontimeout = () => reject(new Error('Part upload interrupted. Select the same file to resume.'))
                xhr.send(chunk)
              })
              lastError = null; break
            } catch (error) { lastError = error }
          }
          if (lastError) throw lastError
          sent += chunk.size; setPercent(Math.floor(sent / file.size * 100))
        }
        await api('complete', job.id)
      }
      setPercent(100); await refresh(); setNotice('APKG stored privately in R2. Open the conversion panel below to create flashcards.')
    } catch (error) { setNotice(error.message) } finally { setBusy(false) }
  }
  return <details className="study-panel pdf-import"><summary>Upload Anki APKG (up to 4 GiB)</summary>
    <p>Supports your 3 GB deck using 32 MiB parts. Keep the tab open. To resume, select the same unchanged file. Preview checks the archive structure without loading all media into memory.</p>
    <form onSubmit={upload}><label>Anki deck<input type="file" name="apkg" accept=".apkg" required disabled={busy} /></label><button disabled={busy}>Upload or resume APKG</button></form>
    {busy && <><progress value={percent} max={100} aria-label="APKG upload progress" /><button onClick={() => { stop.current = true }}>Pause after current part</button></>}
    {notice && <p role="status">{notice}</p>}
    <ul>{jobs.map(job => <li key={job.id}>{job.filename} · {(job.size / 1024 ** 3).toFixed(2)} GiB · {job.status}
      <p>{job.manifest?.mediaFiles} media files · {job.manifest?.collection}</p>
      {job.status === 'uploaded' && <button onClick={async () => {
        const tab = window.open('about:blank', '_blank'); if (tab) tab.opener = null
        try { const { url } = await api('download', job.id); if (tab) tab.location.replace(url); else setNotice('Allow a new tab, then retry.') }
        catch (e) { tab?.close(); setNotice(e.message) }
      }}>Download original APKG</button>}</li>)}</ul>
    <p>After uploading, use Convert APKG into flashcards below to preview and import the deck.</p>
  </details>
}
