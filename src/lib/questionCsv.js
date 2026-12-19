export const MAX_FILE_BYTES = 1024 * 1024
export const MAX_ROWS = 200
export const HEADERS = [
  'id', 'topic', 'question', 'option_a', 'option_b', 'option_c', 'option_d', 'option_e',
  'correct_option', 'explanation', 'rights', 'source',
]
const LIMITS = [64, 100, 4000, 500, 500, 500, 500, 500, 1, 6000, 16, 400]
export const TEMPLATE_CSV = HEADERS.join(',') + '\r\n' +
  'biostats-001,Biostatistics,Which measure uses only people with the disease as its denominator?,Specificity,Sensitivity,Positive predictive value,Negative predictive value,,B,Sensitivity is true positives divided by all people with the disease.,original,BlackMed example\r\n'

// Parse comma-separated fields with Excel-compatible quoting, BOM and CRLF.
function tokenize(input) {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rows = []
  let row = [], value = '', line = 1, start = 1, state = 'field'
  function endField() {
    row.push(value)
    if (row.length > HEADERS.length) throw new Error('Line ' + start + ': too many columns.')
    value = ''
    state = 'field'
  }
  function endRow() {
    endField()
    if (row.some(cell => cell.trim())) rows.push({ cells: row, line: start })
    if (rows.length > MAX_ROWS + 1) throw new Error('A file can contain at most ' + MAX_ROWS + ' questions.')
    row = []
    start = line + 1
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (state === 'quoted') {
      if (ch === '"' && text[i + 1] === '"') { value += '"'; i++ }
      else if (ch === '"') state = 'closed'
      else value += ch
    } else if (ch === ',') endField()
    else if (ch === '\n') endRow()
    else if (state === 'closed') throw new Error('Line ' + line + ': unexpected character after a closing quote.')
    else if (ch === '"' && value === '') state = 'quoted'
    else if (ch === '"') throw new Error('Line ' + line + ': quote must start the field.')
    else value += ch
    if (ch === '\n') line++
  }
  if (state === 'quoted') throw new Error('Line ' + start + ': unclosed quoted field.')
  if (row.length || value || state === 'closed') endRow()
  return rows
}

export function validateQuestionCsv(text) {
  const errors = []
  const questions = []
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_FILE_BYTES) {
    return { errors: ['Choose a CSV file no larger than 1 MB.'], questions }
  }
  if (text.includes('\u0000') || text.includes('\uFFFD')) {
    return { errors: ['Save the spreadsheet as a UTF-8 CSV and try again.'], questions }
  }
  let records
  try { records = tokenize(text) } catch (error) {
    return { errors: [error.message], questions }
  }
  const header = records.shift()?.cells.map(cell => cell.trim().toLowerCase())
  if (!header || header.length !== HEADERS.length || HEADERS.some((name, i) => name !== header[i])) {
    return { errors: ['Use the template column names and order, including empty optional options.'], questions }
  }
  if (!records.length) errors.push('Add at least one question below the header.')
  const ids = new Set()
  for (const { cells, line } of records) {
    const issue = message => errors.push('Line ' + line + ': ' + message)
    if (cells.length !== HEADERS.length) { issue('expected ' + HEADERS.length + ' columns.'); continue }
    const fields = cells.map(cell => cell.trim())
    const [id, topic, prompt, a, b, c, d, e, letter, explanation, rights, source] = fields
    const before = errors.length
    fields.forEach((value, i) => {
      if (value.length > LIMITS[i]) issue(HEADERS[i] + ' exceeds ' + LIMITS[i] + ' characters.')
    })
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) issue('use a lowercase ID with letters, digits, hyphens or underscores.')
    if (ids.has(id)) issue('duplicate ID: ' + id + '.')
    ids.add(id)
    if (!topic || !prompt || !explanation) issue('topic, question and explanation are required.')
    if (!a || !b || !c || (e && !d)) issue('options A–C are required; add D before E.')
    const choices = [a, b, c, d, e].filter(Boolean)
    if (new Set(choices.map(choice => choice.toLowerCase())).size !== choices.length) issue('answer options must be distinct.')
    const correct = 'ABCDE'.indexOf(letter.toUpperCase())
    if (!/^[A-E]$/i.test(letter) || correct >= choices.length) issue('correct_option must point to a populated option A–E.')
    if (!['original', 'licensed'].includes(rights)) issue('rights must be original or licensed.')
    if (!source) issue('include the author or license reference in source.')
    if (errors.length === before) {
      questions.push({ external_id: id, topic, prompt, choices, correct_index: correct, explanation, rights, source })
    }
  }
  return { errors, questions }
}
