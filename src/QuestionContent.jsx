import { useEffect, useRef, useState } from 'react'
import { downloadPrivateImage, privateFileUrl } from './lib/privateMedia'
import { QUESTION_MEDIA_BUCKET } from './lib/questionPackage'

export function QuestionImage({ image, localFile, bucket = QUESTION_MEDIA_BUCKET }) {
  const [url, setUrl] = useState('')
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const dialog = useRef(null)

  useEffect(() => {
    let alive = true
    let objectUrl
    setUrl('')
    setFailed(false)
    async function load() {
      try {
        const file = localFile ?? await downloadPrivateImage(bucket, image)
        if (alive) {
          objectUrl = URL.createObjectURL(file)
          setUrl(objectUrl)
        }
      } catch {
        if (alive) setFailed(true)
      }
    }
    load()
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [bucket, image.path, image.backend, localFile, retry])

  return <figure className="question-figure">
    {failed ? <button type="button" onClick={() => setRetry(value => value + 1)}>Retry loading image</button> :
      url ? <>
        <button type="button" className="question-figure-preview" aria-label={'Enlarge image: ' + image.alt} onClick={() => dialog.current.showModal()}>
          <img src={url} alt={image.alt} onError={() => setFailed(true)} />
        </button>
        <dialog ref={dialog} className="question-image-dialog" aria-label={image.alt}>
          <form method="dialog"><button type="submit" autoFocus>Close image</button></form>
          <img src={url} alt={image.alt} />
        </dialog>
      </> : <small role="status">Loading image…</small>}
  </figure>
}

export function QuestionContent({ content, files, bucket }) {
  if (!content) return null
  return <>
    {content.image && <QuestionImage image={content.image} localFile={files?.get(content.image.file)} bucket={bucket} />}
    {content.table && <div className="question-table" tabIndex={0} role="region" aria-label="Question data table">
      <table><thead><tr>{content.table.headers.map((label, index) => <th key={index} scope="col">{label}</th>)}</tr></thead>
        <tbody>{content.table.rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>}
  </>
}

export function ExplanationSource({ image }) {
  const [message, setMessage] = useState('')
  if (!image) return null
  return <><button type="button" onClick={async () => {
    const tab = window.open('about:blank', '_blank')
    if (tab) tab.opener = null
    try {
      const url = await privateFileUrl(QUESTION_MEDIA_BUCKET, image.path, image.backend)
      if (tab) tab.location.replace(url)
      else setMessage('Allow a new tab, then try again.')
    } catch { tab?.close(); setMessage('Could not open explanation pages. Try again.') }
  }}>Open explanation source pages</button>{message && <p role="status">{message}</p>}</>
}
