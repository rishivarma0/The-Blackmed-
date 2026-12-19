import { useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import { ankiReader } from './lib/ankiClient'
import { ankiContent } from './lib/ankiContent'
import { uploadPrivateMedia } from './lib/privateMedia'
import AnkiContent from './AnkiContent'

async function fingerprint(file) {
  const sample = new Blob([file.slice(0, 1024 ** 2), file.slice(-(1024 ** 2)), `${file.size}:${file.lastModified}:${file.name}`])
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await sample.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('')
}
function imageType(bytes) {
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71) return 'png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg'
  const text = new TextDecoder().decode(bytes.subarray(0, 12))
  if (/^GIF8[79]a/.test(text)) return 'gif'
  if (text.startsWith('RIFF') && text.endsWith('WEBP')) return 'webp'
  throw new Error('Image format is unsupported. PNG, JPEG, GIF and WebP are supported.')
}

export default function ApkgConvert({ userId, onImported }) {
  const reader = useRef(null), stop = useRef(false), files = useRef(new Map()), assets = useRef(new Map())
  const [job, setJob] = useState(null), [info, setInfo] = useState(null), [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(''), [preview, setPreview] = useState(null), [revealed, setRevealed] = useState(false)
  const [previewOffset, setPreviewOffset] = useState(0)
  const [rights, setRights] = useState(false), [category, setCategory] = useState({ subject: 'Imported deck', organ_system: 'Mixed systems', topic: 'Imported deck' })
  useEffect(() => () => { stop.current = true; reader.current?.close() }, [])
  async function prepare(card, saveMedia) {
    if (card.error) throw new Error(card.error)
    const front = ankiContent(card.front), back = ankiContent(card.back)
    const used = [...new Set([...front.media, ...back.media])]
    if (used.length > 50) throw new Error('This card contains more than 50 images.')
    const mediaAssets = Object.create(null)
    for (const name of used) {
      let asset = assets.current.get(name)
      if (!asset || (saveMedia && !asset.saved)) {
        const bytes = await reader.current.call('media', { name })
        const type = imageType(bytes), file = new Blob([bytes], { type: `image/${type}` })
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
        const h = hash.slice(0, 32), uuid = `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`
        asset = { path: `${userId}/${uuid}.${type}`, alt: name.slice(0,250), backend: 'r2', saved: false }
        if (saveMedia) {
          try { await uploadPrivateMedia('blackmed-flashcard-media', asset.path, file, { forceR2: true, allowExisting: true }) }
          catch (error) { error.transient = true; throw error }
          asset.saved = true
        }
        else files.current.set(name, file)
        assets.current.set(name, asset)
      }
      const { saved, ...metadata } = asset
      mediaAssets[name] = metadata
    }
    return { id: `anki-${job.id.replaceAll('-', '')}-${card.id}`, ...category,
      front: (front.text || 'Image flashcard').slice(0,240), back: (back.text || 'Image answer').slice(0,240),
      front_content: front.nodes, back_content: back.nodes, media_assets: mediaAssets, anki_kind: card.kind,
      anki_cloze: card.cloze, anki_tags: card.tags.trim().split(/\s+/).filter(Boolean).slice(0,500),
      import_job: job.id, source: `Anki: ${job.filename}`.slice(0,400), rights: 'licensed', is_published: false }
  }
  async function open(event) {
    event.preventDefault(); setBusy(true); setNotice('Opening Anki collection…'); setPreview(null); setRights(false)
    try {
      const file = new FormData(event.currentTarget).get('deck')
      if (!file?.size || !/\.apkg$/i.test(file.name) || file.size > 4 * 1024 ** 3) throw new Error('Select the original APKG, up to 4 GiB.')
      const { data, error } = await supabase.from('apkg_uploads').select('*').eq('created_by', userId).eq('fingerprint', await fingerprint(file)).maybeSingle()
      if (error) throw error
      if (!data || data.status !== 'uploaded') throw new Error('Upload this unchanged APKG to R2 first, using the upload form above.')
      reader.current?.close(); reader.current = ankiReader(); files.current.clear(); assets.current.clear()
      const result = await reader.current.call('open', { file })
      setJob(data); setInfo(result); setPreviewOffset(Math.min(data.conversion_offset || 0, Math.max(0,result.total - 1))); setNotice(`${result.total} cards · ${result.mediaCount} media files · ${result.modelNames.join(', ')}`)
    } catch (e) { setNotice(e.message); setInfo(null); setJob(null) } finally { setBusy(false) }
  }
  async function previewCard() {
    setBusy(true); setNotice('Preparing card preview…'); setRevealed(false)
    try {
      files.current.clear()
      assets.current.clear()
      const cards = await reader.current.call('batch', { offset: previewOffset })
      if (!cards.length) throw new Error('No cards found.')
      const card = await prepare(cards[0], false); setPreview(card); setNotice('Preview ready. Reveal the answer to check cloze text and images.')
    } catch (e) { setNotice(e.message) } finally { setPreviewOffset(n => (n + 1) % (info.total || 1)); setBusy(false) }
  }
  async function run() {
    setBusy(true); stop.current = false; setPreview(null); files.current.clear()
    let cursor = job.conversion_offset || 0, errors = [...(job.conversion_errors || [])]
    try {
      while (cursor < info.total && !stop.current) {
        const cards = await reader.current.call('batch', { offset: cursor })
        if (!cards.length) throw new Error('Unexpected end of Anki collection.')
        const rows = []
        for (const card of cards) {
          setNotice(`Converting card ${cursor + rows.length + 1} of ${info.total}…`)
          try { rows.push(await prepare(card, true)) }
          catch (e) { if (e.transient) throw e; if (errors.length < 1000) errors.push({ id: card.id, error: e.message }) }
        }
        if (rows.length) {
          const { error } = await supabase.from('flashcards').upsert(rows, { onConflict: 'id', ignoreDuplicates: true })
          if (error) throw error
        }
        cursor += cards.length
        const { error } = await supabase.from('apkg_uploads').update({ conversion_offset: cursor, conversion_errors: errors, conversion_total: info.total }).eq('id', job.id).select('id').single()
        if (error) throw error
        setJob(current => ({ ...current, conversion_offset: cursor, conversion_errors: [...errors] }))
        // Only tiny asset metadata is retained between batches, never the archive's image blobs.
        await new Promise(resolve => setTimeout(resolve, 0))
      }
      onImported()
      setNotice(`${cursor}/${info.total} cards processed; ${errors.length}${errors.length === 1000 ? '+' : ''} skipped. Compatible cards are unpublished drafts. ${stop.current ? 'Paused; reopen the same file to resume.' : 'Review drafts, then publish this deck.'}`)
    } catch (e) { setNotice(`Conversion stopped: ${e.message}. Reopen the same file to resume; saved cards are preserved.`) }
    finally { setBusy(false) }
  }
  async function publish() {
    setBusy(true)
    try {
      const { count, error } = await supabase.from('flashcards').update({ is_published: true }, { count: 'exact' }).eq('import_job', job.id).eq('is_published', false)
      if (error) throw error
      setNotice(`Published ${count ?? 'converted'} cards. They are available in Flashcards.`); onImported()
    } catch (e) { setNotice(e.message) } finally { setBusy(false) }
  }
  return <details className="study-panel pdf-import"><summary>Convert APKG into flashcards</summary>
    <p>Select the same APKG already uploaded to R2. Conversion runs on this device in small batches and saves unpublished drafts. Keep this tab open.</p>
    <form onSubmit={open}><label>APKG to convert<input name="deck" type="file" accept=".apkg" required disabled={busy} /></label><button disabled={busy}>Open conversion preview</button></form>
    {notice && <p role="status">{notice}</p>}
    {job && info && <>
      {Object.keys(category).map(key => <label key={key}>Imported card {key.replace('_', ' ')}<input value={category[key]} disabled={busy} maxLength={100} onChange={e => setCategory(c => ({ ...c, [key]: e.target.value }))} /></label>)}
      <progress value={job.conversion_offset || 0} max={info.total || 1} aria-label="Anki conversion progress" />
      <p>{job.conversion_offset || 0}/{info.total} cards processed</p>
      <button disabled={busy} onClick={previewCard}>Preview next card</button>
      {preview && <><AnkiContent nodes={revealed ? preview.back_content : preview.front_content} assets={preview.media_assets} files={files.current} /><button onClick={() => setRevealed(v => !v)}>{revealed ? 'Hide Anki answer' : 'Reveal Anki answer'}</button></>}
      <label><input type="checkbox" checked={rights} disabled={busy} onChange={e => setRights(e.target.checked)} /> I can share this deck with BlackMed members and have checked the preview.</label>
      <button disabled={busy || !rights || Object.values(category).some(v => !v.trim()) || (job.conversion_offset || 0) >= info.total} onClick={run}>Convert compatible cards to drafts</button>
      {busy && <button onClick={() => { stop.current = true }}>Pause conversion after batch</button>}
      <button disabled={busy || !rights || !(job.conversion_offset > 0)} onClick={publish}>Publish converted deck</button>
      {!!job.conversion_errors?.length && <details><summary>Skipped cards ({job.conversion_errors.length}{job.conversion_errors.length === 1000 ? '+; first 1,000 shown' : ''})</summary>{job.conversion_errors.map((e,i) => <p key={i}>{e.id}: {e.error}</p>)}</details>}
      <p>Text clozes, hints, repeated deletions, basic templates, and PNG/JPEG/GIF/WebP images are supported. Image-occlusion masks and arbitrary Anki scripts are reported as unsupported. Anki scheduling stays in the archive; BlackMed tracks reviews separately.</p>
    </>}
  </details>
}
