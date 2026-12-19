import { unzipSync } from 'fflate'
import { HEADERS, MAX_FILE_BYTES, MAX_ROWS, validateQuestionCsv } from './questionCsv.js'

export const MAX_PACKAGE_BYTES = 24 * 1024 * 1024
export const QUESTION_MEDIA_BUCKET = 'blackmed-qbank-media'
const maxImageBytes = 4 * 1024 * 1024
const mediaPath = /^images\/(?:[\w-]+\/)*[\w.-]+\.(png|jpe?g|webp)$/i
const mediaKeys = ['questionImage', 'optionImages', 'explanationImage', 'questionTable', 'explanationTable', 'subject', 'system', 'sourcePage']
const decoder = new TextDecoder('utf-8', { fatal: true })
const quote = value => '"' + value.replaceAll('"', '""') + '"'
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const within = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max

function imageType(path, bytes) {
  const starts = signature => signature.every((value, index) => bytes[index] === value)
  if (/\.png$/i.test(path) && starts([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png'
  if (/\.jpe?g$/i.test(path) && starts([255, 216, 255])) return 'image/jpeg'
  if (/\.webp$/i.test(path) && starts([82, 73, 70, 70]) && bytes.slice(8, 12).every((byte, i) => byte === [87, 69, 66, 80][i]) && bytes.length >= 16) return 'image/webp'
  return null
}

export function validateQuestionPackage(bytes) {
  try {
    if (bytes.byteLength > MAX_PACKAGE_BYTES) throw new Error('Choose a ZIP no larger than 24 MB.')
    const paths = new Set()
    let totalSize = 0
    const files = unzipSync(bytes, { filter({ name, originalSize }) {
      if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.endsWith('.DS_Store')) return false
      if (!mediaPath.test(name) && !['questions.csv', 'questions.json', 'media.json'].includes(name)) {
        throw new Error('Unexpected ZIP entry: ' + name.slice(0, 150))
      }
      if (paths.has(name)) throw new Error('The ZIP contains a duplicate entry: ' + name)
      paths.add(name)
      totalSize += originalSize
      if (paths.size > 400 || totalSize > MAX_PACKAGE_BYTES || originalSize > (mediaPath.test(name) ? maxImageBytes : MAX_FILE_BYTES)) {
        throw new Error('The ZIP exceeds the file count or size limits. Images must be no larger than 4 MB.')
      }
      return true
    } })
    if (!!files['questions.csv'] === !!files['questions.json']) throw new Error('Include exactly one questions.csv or questions.json at the ZIP root.')
    if (files['questions.json'] && files['media.json']) throw new Error('Put media fields directly in questions.json, or use media.json with CSV.')
    let csv
    let entries
    if (files['questions.csv']) {
      csv = decoder.decode(files['questions.csv'])
      entries = files['media.json'] ? JSON.parse(decoder.decode(files['media.json'])) : {}
      if (!isRecord(entries)) throw new Error('media.json must map question IDs to media fields.')
    } else {
      const rows = JSON.parse(decoder.decode(files['questions.json']))
      if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS || rows.some(row => !isRecord(row))) {
        throw new Error('questions.json must contain an array of 1–200 question objects.')
      }
      entries = Object.fromEntries(rows.map(row => {
        if (typeof row.id !== 'string' || Object.keys(row).some(key => !HEADERS.includes(key) && !mediaKeys.includes(key))) {
          throw new Error('Use the template field names and supported media fields in questions.json.')
        }
        return [row.id.trim(), Object.fromEntries(mediaKeys.filter(key => key in row).map(key => [key, row[key]]))]
      }))
      csv = [HEADERS.join(','), ...rows.map(row => HEADERS.map(header => {
        const value = row[header] ?? ''
        if (typeof value !== 'string') throw new Error('Question fields must be text: ' + header)
        return quote(value)
      }).join(','))].join('\n')
    }

    const { errors, questions } = validateQuestionCsv(csv)
    if (errors.length) return { errors, questions: [], images: new Map() }
    const images = new Map()
    const questionIds = new Set(questions.map(question => question.external_id))
    for (const id of Object.keys(entries)) {
      if (!questionIds.has(id)) throw new Error('Media references an unknown question ID: ' + id)
    }
    for (const question of questions) {
      const id = question.external_id
      const extra = Object.hasOwn(entries, id) ? entries[id] : {}
      if (!isRecord(extra) || Object.keys(extra).some(key => !mediaKeys.includes(key))) {
        throw new Error(id + ': use supported media fields.')
      }
      function image(value) {
        if (value == null) return null
        if (!isRecord(value) || !within(value.alt, 250) || typeof value.file !== 'string' || !mediaPath.test(value.file)) {
          throw new Error(id + ': each image must have a supported images/ path and descriptive alt text.')
        }
        const bytes = files[value.file]
        const type = bytes && imageType(value.file, bytes)
        if (!type) throw new Error(id + ': missing or invalid image ' + value.file)
        images.set(value.file, new Blob([bytes], { type }))
        return { file: value.file, alt: value.alt.trim() }
      }
      function table(value) {
        if (value == null) return null
        const cell = text => typeof text === 'string' && text.length <= 250
        if (!isRecord(value) || !Array.isArray(value.headers) || !value.headers.length || value.headers.length > 10 ||
          !value.headers.every(text => within(text, 250)) || !Array.isArray(value.rows) || !value.rows.length ||
          value.rows.length > 30 || !value.rows.every(row => Array.isArray(row) && row.length === value.headers.length && row.every(cell))) {
          throw new Error(id + ': tables need 1–10 labeled columns and 1–30 matching rows.')
        }
        return { headers: value.headers, rows: value.rows }
      }
      for (const [key, column, length] of [['subject', 'subject', 100], ['system', 'organ_system', 100], ['sourcePage', 'source_page', 100]]) {
        if (extra[key] != null && !within(extra[key], length)) throw new Error(id + ': invalid ' + key + '.')
        if (extra[key]) question[column] = extra[key].trim()
      }
      const { optionImages } = extra
      if (optionImages != null && (!Array.isArray(optionImages) || optionImages.length !== question.choices.length)) {
        throw new Error(id + ': optionImages must have one image or null per answer option.')
      }
      const questionImage = image(extra.questionImage)
      const options = optionImages?.map(image)
      const explanationImage = image(extra.explanationImage)
      const questionTable = table(extra.questionTable)
      const explanationTable = table(extra.explanationTable)
      if (questionImage || options?.some(Boolean) || questionTable) {
        question.prompt_content = { image: questionImage, options: options ?? [], table: questionTable }
      }
      if (explanationImage || explanationTable) question.explanation_content = { image: explanationImage, table: explanationTable }
    }
    for (const path of paths) {
      if (mediaPath.test(path) && !images.has(path)) throw new Error('Unreferenced ZIP image: ' + path)
    }
    return { errors: [], questions, images }
  } catch (error) {
    return { errors: [error.message || 'The ZIP could not be read.'], questions: [], images: new Map() }
  }
}
