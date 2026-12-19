import { useEffect, useState } from 'react'
import { QuestionImage } from './QuestionContent'
import { FLASHCARD_MEDIA_BUCKET, loadFlashcards } from './lib/flashcards'
import { uploadPrivateMedia } from './lib/privateMedia'
import { supabase } from './lib/supabase'
import ApkgUpload from './ApkgUpload'
import ApkgConvert from './ApkgConvert'
import AnkiStudyCard from './AnkiStudyCard'

const textFields = [
  ['subject', 'Subject', 100], ['organ_system', 'Organ system', 100],
  ['topic', 'Topic', 100], ['source', 'Source or license reference', 400],
]

export default function FlashcardManager({ userId }) {
  const [cards, setCards] = useState([])
  const [editor, setEditor] = useState(null)
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)

  async function refresh(signal = AbortSignal.timeout(10000)) {
    try {
      setCards(await loadFlashcards(signal, true, 250))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    refresh(controller.signal)
    return () => controller.abort()
  }, [])

  async function save(event) {
    event.preventDefault()
    if (working) return
    const form = new FormData(event.currentTarget)
    const field = name => String(form.get(name) ?? '').trim()
    const id = editor.id ?? field('id')
    const row = Object.fromEntries([...textFields.map(([name]) => name), 'front', 'back', 'rights'].map(name => [name, field(name)]))
    const media = ['front', 'back'].map(side => ({
      side, file: form.get(side + '_file'), alt: field(side + '_alt'), remove: form.get(side + '_remove') === 'on',
    }))
    if (media.some(({ file, alt }) => file.size && (!alt || file.size > 4 * 1024 * 1024 ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)))) {
      setNotice('Each new image needs alt text and must be a PNG, JPEG or WebP up to 4 MB.')
      return
    }
    setWorking(true)
    setNotice('')
    try {
      for (const { side, file, alt, remove } of media) {
        const column = side + '_image'
        if (file.size) {
          const path = userId + '/' + crypto.randomUUID() + '.' + file.type.slice(6)
          const backend = await uploadPrivateMedia(FLASHCARD_MEDIA_BUCKET, path, file)
          row[column] = { path, alt, ...(backend && { backend }) }
        } else if (remove) row[column] = null
        else if (editor[column] && alt) row[column] = { ...editor[column], alt }
      }
      const operation = editor.id
        ? supabase.from('flashcards').update(row).eq('id', id).eq('is_published', false)
        : supabase.from('flashcards').insert({ id, ...row })
      const { data, error } = await operation.select('id').single()
      if (error || !data) throw error ?? new Error('Missing draft')
      setEditor(null)
      setNotice('Flashcard draft saved.')
      await refresh()
    } catch (error) {
      setNotice(error.code === '23505' ? 'This flashcard ID is already in use.' : 'Could not save the flashcard draft.')
    } finally {
      setWorking(false)
    }
  }

  async function publish(card) {
    setWorking(true)
    setNotice('')
    try {
      const { data, error } = await supabase.from('flashcards').update({ is_published: !card.is_published })
        .eq('id', card.id).eq('is_published', card.is_published).select('id').single()
      if (error || !data) throw error ?? new Error('Missing flashcard')
      await refresh()
      setNotice(card.is_published ? 'Flashcard unpublished.' : 'Flashcard published.')
    } catch {
      setNotice('Could not change publication. Refresh the list and try again.')
    } finally {
      setWorking(false)
    }
  }

  return <details className="study-panel">
    <summary>Manage flashcards</summary>
    <ApkgUpload userId={userId} />
    <ApkgConvert userId={userId} onImported={() => refresh(AbortSignal.timeout(60000))} />
    <p>Showing up to 250 cards ordered by ID. Converted decks can be published together from the conversion panel.</p>
    {notice && <p role="status">{notice}</p>}
    {failed && <p role="alert">Could not load flashcards. <button type="button" onClick={() => refresh()}>Retry</button></p>}
    {editor ? <form className="resource-form" key={editor.id ?? 'new'} onSubmit={save}>
      {!editor.id && <label>Card ID<input name="id" required pattern="[a-z0-9][a-z0-9_\-]{0,63}" maxLength={64} /></label>}
      {textFields.map(([name, label, limit]) => <label key={name}>{label}
        <input name={name} defaultValue={editor[name] ?? ''} maxLength={limit} required />
      </label>)}
      {['front', 'back'].map(side => <fieldset key={side}>
        <legend>{side === 'front' ? 'Front' : 'Back'}</legend>
        <label>Text<textarea name={side} defaultValue={editor[side] ?? ''} maxLength={side === 'front' ? 4000 : 6000} required /></label>
        {editor[side + '_image'] && <QuestionImage image={editor[side + '_image']} bucket={FLASHCARD_MEDIA_BUCKET} />}
        <label>Image (optional)<input type="file" name={side + '_file'} accept="image/png,image/jpeg,image/webp" /></label>
        <label>Image description<input name={side + '_alt'} defaultValue={editor[side + '_image']?.alt ?? ''} maxLength={250} /></label>
        {editor[side + '_image'] && <label><input type="checkbox" name={side + '_remove'} /> Remove image</label>}
      </fieldset>)}
      <label>Rights<select name="rights" aria-label="Flashcard rights" defaultValue={editor.rights ?? ''} required>
        <option value="" disabled>Choose rights</option><option value="original">Original</option><option value="licensed">Licensed</option>
      </select></label>
      <div className="filter-row">
        <button type="submit" disabled={working}>Save flashcard draft</button>
        <button type="button" disabled={working} onClick={() => setEditor(null)}>Cancel</button>
      </div>
    </form> : <>
      <p><button type="button" disabled={working} onClick={() => { setNotice(''); setEditor({}) }}>New flashcard</button></p>
      <ul className="qbank-preview">{cards.map(card => <li key={card.id}>
        <details><summary>{card.front} · {card.is_published ? 'Published' : 'Draft'}</summary>
          {card.anki_kind ? <AnkiStudyCard id={card.id} revealed lazy /> : <p>{card.back}</p>}
          <p>{card.subject} · {card.organ_system} · {card.topic}</p>
          {card.front_image && <QuestionImage image={card.front_image} bucket={FLASHCARD_MEDIA_BUCKET} />}
          {card.back_image && <QuestionImage image={card.back_image} bucket={FLASHCARD_MEDIA_BUCKET} />}
          <div className="filter-row">
            {!card.is_published && !card.anki_kind && <button type="button" disabled={working} onClick={() => setEditor(card)}>Edit flashcard</button>}
            <button type="button" disabled={working} onClick={() => publish(card)}>{card.is_published ? 'Unpublish flashcard' : 'Publish flashcard'}</button>
          </div>
        </details>
      </li>)}</ul>
    </>}
  </details>
}
