export const PDF_BUCKET = 'blackmed-qbank-sources'
export const PDF_LIMIT = 100 * 1024 * 1024
export const ANSWER_LETTERS = 'ABCDEFGH'

// Deliberately conservative: only an explicit answer label is an answer key.
// Explanations mentioning "Choice A" are never treated as correct answers.
export function parsePdfPages(pages, prefix = 'pdf') {
  const questions = []
  const unassigned = []
  let current
  for (const page of pages) {
    const text = page.text.replace(/\r/g, '')
    const id = text.slice(0, 400).match(/(?:question|tion|ion)\s*(?:id)?\s*[:#]\s*(\d{2,})/i)?.[1]
    const ordinal = text.slice(0, 250).match(/\b(\d{1,3})\s+of\s+\d{1,3}\b/i)?.[1]
    const lines = text.split('\n')
    const options = new Map()
    let first = -1
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/^\s*(?:[O0○◯©®‘'@]\s*)?([A-H])\1?[.)]\s+(.+)/)
      if (match && !options.has(match[1])) {
        if (first < 0) first = i
        options.set(match[1], match[2].trim())
      }
    }
    const key = text.match(/correct\s+answer\s*[:\-]?\s*([A-H])\b/i)?.[1]
    // A cropped toolbar may hide the ordinal on the question page and show it
    // on its first explanation page. Adopt it instead of creating a duplicate.
    if (ordinal && current && !current.ordinal && (!id || !current.sourceId || id === current.sourceId)) current.ordinal = ordinal
    const startsQuestion = ordinal ? ordinal !== current?.ordinal : options.size >= 3 && (!current || !id || id !== current.sourceId)
    if (startsQuestion) {
      const count = Math.max(3, ...[...options.keys()].map(letter => ANSWER_LETTERS.indexOf(letter) + 1))
      const choices = Array.from({ length: count }, (_, i) => options.get(ANSWER_LETTERS[i]) || '')
      const headerEnd = lines.findIndex(line => /Text\s*Zoom|Exit\s*Mode|Reverse\s*Color/i.test(line))
      const prompt = lines.slice(headerEnd + 1, first < 0 ? undefined : first).join('\n').trim()
      current = { external_id: `${prefix}-p${page.number}`, ordinal, sourceId: id || '', source_page: String(page.number),
        prompt, choices, correct_index: key ? ANSWER_LETTERS.indexOf(key) : -1,
        explanation: '', topic: '', subject: '', organ_system: '', pages: [page.number], reviewed: false }
      questions.push(current)
    } else if (current && (ordinal ? ordinal === current.ordinal : !id || !current.sourceId || id === current.sourceId)) {
      current.pages.push(page.number)
      current.explanation += (current.explanation ? '\n\n' : '') + text.trim()
      if (id && !current.sourceId) current.sourceId = id
      if (key) current.correct_index = ANSWER_LETTERS.indexOf(key)
    } else unassigned.push(page.number)
  }
  return { questions, unassigned }
}

export function draftIssues(q) {
  const issues = []
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(q.external_id)) issues.push('Use a valid question ID.')
  for (const [key, label, max] of [['prompt', 'Question', 4000], ['explanation', 'Explanation', 6000], ['topic', 'Topic', 100]]) {
    if (!q[key]?.trim() || q[key].trim().length > max) issues.push(`${label} must contain 1–${max} characters.`)
  }
  if (q.choices.length < 3 || q.choices.length > 8 || q.choices.some(c => !c.trim() || c.trim().length > 500)) issues.push('Supply 3–8 choices, each up to 500 characters.')
  if (new Set(q.choices.map(c => c.trim().toLowerCase())).size !== q.choices.length) issues.push('Choices must be distinct.')
  if (!Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index >= q.choices.length) issues.push('Select the correct answer from the source.')
  if ((q.subject?.length || 0) > 100 || (q.organ_system?.length || 0) > 100) issues.push('Subject and system must be at most 100 characters.')
  if (q.pages && (!q.pages.length || new Set(q.pages).size !== q.pages.length || q.pages.some(p => !Number.isInteger(p) || p < 1 || p > 500))) issues.push('Supply valid, distinct source page numbers from 1–500.')
  return issues
}
