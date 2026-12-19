import { useRef, useState } from 'react'
import { uploadPrivateMedia } from './lib/privateMedia'
import { supabase } from './lib/supabase'
import { QuestionContent, QuestionImage } from './QuestionContent'
import { MAX_PACKAGE_BYTES, QUESTION_MEDIA_BUCKET, validateQuestionPackage } from './lib/questionPackage'
import { MAX_FILE_BYTES, MAX_ROWS, TEMPLATE_CSV, validateQuestionCsv } from './lib/questionCsv'

const templateUrl = 'data:text/csv;charset=utf-8,' + encodeURIComponent(TEMPLATE_CSV)

export function QuestionImport({ onImported }) {
  const [preview, setPreview] = useState(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const uploaded = useRef(new Map())

  async function inspect(event) {
    event.preventDefault()
    const file = new FormData(event.currentTarget).get('questions')
    setBusy(true)
    setPreview(null)
    setConfirmed(false)
    setMessage(null)
    try {
      uploaded.current.clear()
      const zipped = file?.name.toLowerCase().endsWith('.zip')
      if (!file?.size || file.size > (zipped ? MAX_PACKAGE_BYTES : MAX_FILE_BYTES)) {
        throw new Error(zipped ? 'Choose a ZIP file no larger than 24 MB.' : 'Choose a CSV file no larger than 1 MB.')
      }
      const bytes = await file.arrayBuffer()
      if (zipped) setPreview(validateQuestionPackage(new Uint8Array(bytes)))
      else setPreview(validateQuestionCsv(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
    } catch (error) {
      setMessage({ error: true, text: error instanceof TypeError ? 'Save the spreadsheet as a UTF-8 CSV and try again.' : error.message })
    } finally {
      setBusy(false)
    }
  }

  async function saveDrafts() {
    if (busy || !confirmed || !preview?.questions.length || preview.errors.length) return
    setBusy(true)
    setMessage(null)
    try {
      let rows = preview.questions
      if (preview.images?.size) {
        const { data, error } = await supabase.auth.getUser()
        if (error || !data.user) throw error ?? new Error('Sign in again.')
        async function saveImage(image, context) {
          if (!image) return null
          const key = context + '/' + image.file
          const file = preview.images.get(image.file)
          let asset = uploaded.current.get(key)
          if (!asset) {
            asset = { path: data.user.id + '/' + crypto.randomUUID() + '.' + file.type.slice(6), saved: false }
            uploaded.current.set(key, asset)
          }
          if (!asset.saved) {
            asset.backend = await uploadPrivateMedia(QUESTION_MEDIA_BUCKET, asset.path, file, { allowExisting: true })
            asset.saved = true
          }
          return { path: asset.path, alt: image.alt, ...(asset.backend && { backend: asset.backend }) }
        }

        rows = []
        for (const question of preview.questions) {
          const row = { ...question }
          if (question.prompt_content) {
            const { image, options, table } = question.prompt_content
            const savedOptions = []
            for (const option of options) savedOptions.push(await saveImage(option, 'prompt'))
            row.prompt_content = { image: await saveImage(image, 'prompt'), options: savedOptions, table }
          }
          if (question.explanation_content) {
            const { image, table } = question.explanation_content
            row.explanation_content = { image: await saveImage(image, 'explanation'), table }
          }
          rows.push(row)
        }
      }
      const { error } = await supabase.from('qbank_questions').insert(rows)
      if (error) throw error
      setMessage({ text: 'Saved ' + preview.questions.length + ' question(s) as drafts.' })
      setPreview(null)
      setConfirmed(false)
      onImported()
    } catch (error) {
      setMessage({
        error: true,
        text: error.code === '23505'
          ? 'An ID is already in the bank. This batch was rejected. Check the IDs before trying again.'
          : 'BlackMed could not confirm this import. Check the draft list, then retry if needed.',
      })
    } finally {
      setBusy(false)
    }
  }

  return <details className="study-panel qbank-panel">
    <summary>Import questions (admin)</summary>
    <p><a href={templateUrl} download="blackmed-questions.csv">Download CSV template</a></p>
    <p>Upload up to {MAX_ROWS} original or licensed questions from a CSV or ZIP.</p>
    <form onSubmit={inspect}>
      <label>Question file <input name="questions" type="file" accept=".csv,.zip,text/csv,application/zip" required disabled={busy}
        onChange={() => { setPreview(null); setConfirmed(false); setMessage(null) }} /></label>{' '}
      <button disabled={busy}>Preview questions</button>
    </form>
    {preview?.errors.length > 0 && <div role="alert">
      <p>{preview.errors.length} issue(s). Fix the file and preview it again.</p>
      <ul>{preview.errors.slice(0, 12).map((error, index) => <li key={index}>{error}</li>)}</ul>
      {preview.errors.length > 12 && <p>Showing the first 12 issues.</p>}
    </div>}
    {preview && !preview.errors.length && <div>
      <p role="status">{preview.questions.length} question(s) ready to save as drafts.</p>
      <ol className="qbank-preview">
        {preview.questions.map(q => <li key={q.external_id}>
          <details>
            <summary>{q.topic}: {q.prompt}</summary>
            <QuestionContent content={q.prompt_content} files={preview.images} />
            <ul>{q.choices.map((choice, i) => {
              const image = q.prompt_content?.options[i]
              return <li key={choice}>{choice}{i === q.correct_index ? ' (correct)' : ''}
                {image && <QuestionImage image={image} localFile={preview.images.get(image.file)} />}
              </li>
            })}</ul>
            <p>{q.explanation}</p>
            <QuestionContent content={q.explanation_content} files={preview.images} />
            <small>{q.external_id} · {q.rights} · {q.source}{q.source_page && ' · p. ' + q.source_page}</small>
          </details>
        </li>)}
      </ol>
      <label className="study-option"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={event => setConfirmed(event.target.checked)} />
        I have permission to share these questions with BlackMed members.
      </label>
      <button onClick={saveDrafts} disabled={!confirmed || busy}>{busy ? 'Saving…' : 'Save drafts'}</button>
    </div>}
    {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
  </details>
}
