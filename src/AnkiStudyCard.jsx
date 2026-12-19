import { useEffect, useState } from 'react'
import { supabase } from './lib/supabase'
import AnkiContent from './AnkiContent'
export default function AnkiStudyCard({ id, revealed = false, lazy = false }) {
  const [result, setResult] = useState(null), [retry, setRetry] = useState(0)
  const [enabled, setEnabled] = useState(!lazy)
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController(); setResult(null)
    supabase.from('flashcards').select('front_content,back_content,media_assets').eq('id', id).single().abortSignal(controller.signal)
      .then(({ data, error }) => { if (!controller.signal.aborted) setResult({ data, error }) })
    return () => controller.abort()
  }, [id, retry, enabled])
  if (!enabled) return <button onClick={() => setEnabled(true)}>Load Anki preview</button>
  if (!result) return <p role="status">Loading Anki card…</p>
  if (result.error) return <button onClick={() => setRetry(n => n + 1)}>Retry Anki card</button>
  return <AnkiContent nodes={revealed ? result.data.back_content : result.data.front_content} assets={result.data.media_assets} />
}
