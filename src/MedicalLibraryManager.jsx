import { useEffect, useState } from 'react'
import { QuestionContent } from './QuestionContent'
import { articleFields, LIBRARY_MEDIA_BUCKET, listColumns, parseArticleTable, questionIds } from './lib/medicalLibrary'
import { uploadPrivateMedia } from './lib/privateMedia'
import { supabase } from './lib/supabase'

function ArticleForm({ article, busy, sections, setSections, save, cancel }) {
  return <form className="resource-form" onSubmit={save} key={article.id ?? 'new'}>
    {articleFields.map(([name, label, limit]) => <label key={name}>{label}
      <input name={name} defaultValue={article[name]} maxLength={limit} required />
    </label>)}
    <label>Rights<select name="rights" aria-label="Article rights" defaultValue={article.rights ?? ''} required>
      <option value="" disabled>Choose rights</option><option value="original">Original</option><option value="licensed">Licensed</option>
    </select></label>
    <label>Related question IDs<input name="question_ids" defaultValue={article.question_ids?.join(', ') || ''} /></label>
    {sections.map((section, index) => <fieldset key={section.key}>
      <legend>Section {index + 1}</legend>
      <label>Heading<input name={section.key + '-heading'} defaultValue={section.heading} maxLength={160} required /></label>
      <label>Body<textarea name={section.key + '-body'} defaultValue={section.body} maxLength={6000} required /></label>
      <label>Table (optional, paste tab-separated cells)<textarea name={section.key + '-table'} maxLength={45000}
        defaultValue={section.table ? [section.table.headers, ...section.table.rows].map(row => row.join('\t')).join('\n') : ''} /></label>
      {section.image && <QuestionContent content={section} bucket={LIBRARY_MEDIA_BUCKET} />}
      <label>Image<input type="file" accept="image/png,image/jpeg,image/webp" name={section.key + '-file'} /></label>
      <label>Image description<input name={section.key + '-alt'} defaultValue={section.image?.alt ?? ''} maxLength={250} /></label>
      {section.image && <label><input type="checkbox" name={section.key + '-remove-image'} /> Remove image</label>}
      {sections.length > 1 && <button type="button" disabled={busy} onClick={() => setSections(current => current.filter(entry => entry.key !== section.key))}>Remove section</button>}
    </fieldset>)}
    <div className="filter-row">
      <button type="button" disabled={busy || sections.length >= 25}
        onClick={() => setSections(current => [...current, { key: crypto.randomUUID() }])}>Add section</button>
      <button type="submit" disabled={busy}>Save article draft</button>
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
  </form>
}

export default function MedicalLibraryManager({ userId }) {
  const [list, setList] = useState([])
  const [article, setArticle] = useState(null)
  const [sections, setSections] = useState([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function refresh(signal = AbortSignal.timeout(10000)) {
    const { data, error } = await supabase.from('medical_articles').select(listColumns).order('title').abortSignal(signal)
    if (error) { if (!signal.aborted) setError('Could not load articles.'); return }
    setList(data)
  }

  useEffect(() => {
    const controller = new AbortController()
    refresh(controller.signal)
    return () => controller.abort()
  }, [])

  async function open(id) {
    setError('')
    setNotice('')
    if (!id) {
      setArticle({})
      setSections([{ key: crypto.randomUUID() }])
      return
    }
    setBusy(true)
    try {
      const { data, error } = await supabase.from('medical_articles').select('*').eq('id', id).single()
      if (error) throw error
      setArticle(data)
      setSections(data.sections.map(section => ({ ...section, key: crypto.randomUUID() })))
    } catch {
      setError('Could not open the article.')
    } finally {
      setBusy(false)
    }
  }

  async function save(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    const value = field => String(form.get(field) ?? '').trim()
    try {
      const row = Object.fromEntries([...articleFields.map(([key]) => key), 'rights'].map(key => [key, value(key)]))
      row.question_ids = questionIds(value('question_ids'))
      const draftSections = sections.map(({ key, image }) => {
        const file = form.get(key + '-file')
        const alt = value(key + '-alt')
        if (file.size && (!alt || file.size > 4 * 1024 * 1024 || !['image/png','image/jpeg','image/webp'].includes(file.type))) {
          throw new Error('Images need a description and must be PNG, JPEG or WebP files under 4 MB.')
        }
        const heading = value(key + '-heading')
        const body = value(key + '-body')
        if (!heading || !body) throw new Error('Each section needs a heading and body.')
        return { heading, body, table: parseArticleTable(String(form.get(key + '-table') ?? '')), file, alt,
          image: form.get(key + '-remove-image') ? null : image }
      })
      row.sections = []
      for (const { file, alt, image, ...section } of draftSections) {
        if (file.size) {
          const path = userId + '/' + crypto.randomUUID() + '.' + file.type.slice(6)
          const backend = await uploadPrivateMedia(LIBRARY_MEDIA_BUCKET, path, file)
          section.image = { path, alt, ...(backend && { backend }) }
        } else if (image) section.image = { ...image, alt: alt || image.alt }
        row.sections.push(section)
      }
      const request = article.id
        ? supabase.from('medical_articles').update(row).eq('id', article.id).eq('is_published', false)
        : supabase.from('medical_articles').insert(row)
      const { error } = await request.select('id').single()
      if (error) throw error
      setArticle(null)
      setNotice('Article draft saved.')
      await refresh()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the article draft.')
    } finally {
      setBusy(false)
    }
  }

  async function publish(item) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { error } = await supabase.from('medical_articles').update({ is_published: !item.is_published })
        .eq('id', item.id).eq('is_published', item.is_published).select('id').single()
      if (error) throw error
      setNotice(item.is_published ? 'Article unpublished.' : 'Article published.')
      await refresh()
    } catch {
      setError('Could not change article publication.')
    } finally {
      setBusy(false)
    }
  }

  return <details className="study-panel">
    <summary>Manage medical articles</summary>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {article ? <ArticleForm article={article} busy={busy} sections={sections} setSections={setSections} save={save} cancel={() => setArticle(null)} /> :
      <>
        <p><button disabled={busy} type="button" onClick={() => open()}>New article</button></p>
        <ul className="qbank-preview">{list.map(item => <li key={item.id}>
          <details><summary>{item.title} · {item.is_published ? 'Published' : 'Draft'}</summary>
            <div className="filter-row">
              {!item.is_published && <button type="button" disabled={busy} onClick={() => open(item.id)}>Edit article</button>}
              <button type="button" disabled={busy} onClick={() => publish(item)}>{item.is_published ? 'Unpublish article' : 'Publish article'}</button>
            </div>
          </details>
        </li>)}</ul>
      </>}
  </details>
}
