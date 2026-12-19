import { supabase } from './supabase'

function readLegacy(key) {
  try {
    return Object.entries(JSON.parse(localStorage.getItem(key)) ?? {})
  } catch {
    return []
  }
}

async function importLegacy(table, key, rows, onConflict, signal) {
  if (!rows.length) return
  for (let offset = 0; offset < rows.length; offset += 200) {
    const { error } = await supabase.from(table)
      .upsert(rows.slice(offset, offset + 200), { onConflict, ignoreDuplicates: true })
      .abortSignal(signal)
    if (error) throw error
  }
  try { localStorage.removeItem(key) } catch { /* A future import is safe to repeat. */ }
}

export function importPractice(userId, deck, signal) {
  const key = `blackmed.${deck === 'starter' ? 'practice' : 'imported'}.v1.${userId}`
  const rows = readLegacy(key)
    .filter(([id, result]) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) && typeof result === 'boolean')
    .map(([question_id, is_correct]) => ({ user_id: userId, deck, question_id, is_correct }))
  return importLegacy('practice_results', key, rows, 'user_id,deck,question_id', signal)
}

export async function loadReviews(userId, signal) {
  const key = `blackmed.review.v1.${userId}`
  const rows = readLegacy(key)
    .filter(([id, review]) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)
      && Number.isInteger(review?.stage) && review.stage >= 0 && review.stage <= 4
      && Number.isFinite(review?.due) && Math.abs(review.due) <= 8.64e15)
    .map(([card_id, review]) => ({
      user_id: userId, card_id, stage: review.stage, due_at: new Date(review.due).toISOString(),
    }))
  await importLegacy('flashcard_reviews', key, rows, 'user_id,card_id', signal)
  const { data, error } = await supabase.from('flashcard_reviews').select('card_id,stage,due_at')
    .eq('user_id', userId).abortSignal(signal)
  if (error) throw error
  return Object.fromEntries(data.map(row => [row.card_id, { stage: row.stage, due: Date.parse(row.due_at) }]))
}
