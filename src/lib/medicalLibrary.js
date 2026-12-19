export const LIBRARY_MEDIA_BUCKET = 'blackmed-library-media'
export const articleFields = [
  ['title', 'Title', 160], ['subject', 'Subject', 100], ['organ_system', 'Organ system', 100],
  ['topic', 'Topic', 100], ['source', 'Source or license reference', 400],
]
export const listColumns = 'id,title,subject,organ_system,topic,is_published'

export function parseArticleTable(input) {
  if (!input.trim()) return null
  const [headers, ...rows] = input.replace(/^[\r\n]+|[\r\n]+$/g, '').split(/\r?\n/).map(line => line.split('\t').map(cell => cell.trim()))
  if (!headers.every(Boolean) || headers.length > 10 || !rows.length || rows.length > 30 ||
    !rows.every(row => row.length === headers.length) || [headers, ...rows].flat().some(cell => cell.length > 250)) {
    throw new Error('Tables need up to ten labeled columns and thirty matching rows.')
  }
  return { headers, rows }
}

export function questionIds(value) {
  const ids = Array.from(new Set(value.split(/[\s,]+/).filter(Boolean)))
  if (ids.length > 40 || ids.some(id => !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))) throw new Error('Check the linked question IDs.')
  return ids
}
