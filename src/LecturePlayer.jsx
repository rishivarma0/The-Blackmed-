import { useEffect, useRef, useState } from 'react'
import { loadYouTubePlayer, youtubeVideoId } from './lib/youtube'
import { supabase } from './lib/supabase'

function LectureMedia({ item }) {
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const host = useRef(null)
  const id = youtubeVideoId(item.external_ref)

  useEffect(() => {
    let current = true
    let player
    const container = host.current
    const element = document.createElement('iframe')
    const url = new URL('https://www.youtube-nocookie.com/embed/' + id)
    url.search = new URLSearchParams({ enablejsapi: '1', origin: window.location.origin, playsinline: '1' })
    element.src = url.href
    element.title = item.title
    element.allow = 'encrypted-media; fullscreen; picture-in-picture'
    element.allowFullscreen = true
    element.referrerPolicy = 'strict-origin-when-cross-origin'
    container.replaceChildren(element)
    loadYouTubePlayer().then(YT => {
      if (current) player = new YT.Player(element, { events: { onError: () => { if (current) setFailed(true) } } })
    }).catch(() => { if (current) setFailed(true) })
    return () => {
      current = false
      player?.destroy()
      container.replaceChildren()
    }
  }, [id, item.title, retry])

  return <>
    <div ref={host} className="lecture-embed" />
    {failed && <p role="alert">YouTube could not play this lecture. Check that it allows embedding. <button type="button"
      onClick={() => { setFailed(false); setRetry(value => value + 1) }}>Retry playback</button></p>}
  </>
}

export default function LecturePlayer({ lectures, userId, subjectName, systemName, topicName }) {
  const [selected, setSelected] = useState(null)
  const [progress, setProgress] = useState({})
  const [working, setWorking] = useState(false)
  const [progressError, setProgressError] = useState(false)
  const [retry, setRetry] = useState(0)
  const [progressReady, setProgressReady] = useState(false)
  const item = lectures.find(lecture => lecture.id === selected)

  useEffect(() => {
    const controller = new AbortController()
    setProgressError(false)
    setProgressReady(false)
    supabase.from('user_progress').select('content_item_id,status').eq('user_id', userId)
      .abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return
        if (error) setProgressError(true)
        else {
          setProgress(Object.fromEntries(data.map(row => [row.content_item_id, row.status])))
          setProgressReady(true)
        }
      })
    return () => controller.abort()
  }, [userId, retry])

  async function toggleWatched() {
    if (!item || !progressReady || working) return
    setWorking(true)
    setProgressError(false)
    const id = item.id
    const status = progress[id] === 'completed' ? 'in_progress' : 'completed'
    try {
      const changes = { status, last_viewed_at: new Date().toISOString() }
      if (!progress[id]) {
        const { error } = await supabase.from('user_progress').upsert({
          user_id: userId, content_item_id: id, ...changes,
        }, { onConflict: 'user_id,content_item_id', ignoreDuplicates: true })
        if (error) throw error
      }
      const { error } = await supabase.from('user_progress').update(changes)
        .eq('user_id', userId).eq('content_item_id', id).select('status').single()
      if (error) throw error
      setProgress(current => ({ ...current, [id]: status }))
    } catch {
      setProgressError(true)
    } finally {
      setWorking(false)
    }
  }

  if (!lectures.length) return null
  const tree = new Map()
  for (const lecture of lectures) {
    const subject = subjectName(lecture)
    const system = systemName(lecture)
    const topic = topicName(lecture)
    if (!tree.has(subject)) tree.set(subject, new Map())
    const systems = tree.get(subject)
    if (!systems.has(system)) systems.set(system, new Map())
    const topics = systems.get(system)
    if (!topics.has(topic)) topics.set(topic, [])
    topics.get(topic).push(lecture)
  }
  return <div className="lecture-layout">
    <nav className="study-panel lecture-playlist" aria-label="Lecture playlist">
      <h2>Step 1 playlist</h2>
      {[...tree].map(([subject, systems]) => <details key={subject} open={item && subject === subjectName(item)}>
        <summary>{subject}</summary>
        {[...systems].map(([system, topics]) => <details key={system} open={item && subject === subjectName(item) && system === systemName(item)}>
          <summary>{system}</summary>
          {[...topics].map(([topic, items]) => <details key={topic} open={items.some(lecture => lecture.id === item?.id)}>
            <summary>{topic}</summary>
            {items.map(lecture => <button type="button" key={lecture.id} aria-current={lecture.id === item?.id ? 'true' : undefined}
              onClick={() => setSelected(lecture.id)}>
              {lecture.video_order ? lecture.video_order + '. ' : ''}{lecture.title}
              {progress[lecture.id] === 'completed' && <span className="lecture-watched" aria-label="Watched"> ✓</span>}
            </button>)}
          </details>)}
        </details>)}
      </details>)}
    </nav>
    {item ? <article className="study-panel lecture-view">
      <button type="button" onClick={() => setSelected(null)}>Back to Library</button>
      <span className="lecture-path">{subjectName(item)} · {systemName(item)} · {topicName(item)}</span>
      <h2>{item.title}</h2>
      <LectureMedia key={item.id} item={item} />
      {item.description && <p>{item.description}</p>}
      <button type="button" className={progress[item.id] === 'completed' ? 'lecture-watched-action' : ''} disabled={!progressReady || working} onClick={toggleWatched}>
        {progress[item.id] === 'completed' ? 'Mark as unwatched' : 'Mark as watched'}
      </button>
      {progressError && <p role="alert">Could not sync watch status. <button type="button" onClick={() => setRetry(value => value + 1)}>Retry sync</button></p>}
    </article> : <section className="video-overview" aria-label="Video library overview">
      <dl className="folio-stats">
        <div><dt>Total Videos</dt><dd>{lectures.length}</dd></div>
        <div><dt>Watched</dt><dd>{progressReady ? lectures.filter(lecture => progress[lecture.id] === 'completed').length : '—'}</dd></div>
        <div><dt>Completion</dt><dd>{progressReady ? `${Math.round(100 * lectures.filter(lecture => progress[lecture.id] === 'completed').length / lectures.length)}%` : '—'}</dd></div>
      </dl>
      <h2>Lectures</h2>
      <ul className="library-articles">{lectures.map(lecture => <li key={lecture.id}>
        <button type="button" onClick={() => setSelected(lecture.id)}>{lecture.title}</button>
        <small>{topicName(lecture)}{progress[lecture.id] === 'completed' && ' · Watched'}</small>
      </li>)}</ul>
    </section>}
  </div>
}
