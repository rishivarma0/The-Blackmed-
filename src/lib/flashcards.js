import { supabase } from './supabase'

export const FLASHCARD_MEDIA_BUCKET = 'blackmed-flashcard-media'
const columns = 'id,subject,organ_system,topic,front,back,front_image,back_image,source,rights,is_published,anki_kind'

export async function loadFlashcards(signal, admin = false, limit = Infinity) {
  const cards = []
  const pageSize = 250
  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from('flashcards').select(columns).order('id').range(offset, Math.min(offset + pageSize, limit) - 1)
    if (!admin) query = query.eq('is_published', true)
    const { data, error } = await query.abortSignal(signal)
    if (error) throw error
    cards.push(...data)
    if (data.length < pageSize || cards.length >= limit) return cards
  }
}
