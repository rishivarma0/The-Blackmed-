import test from 'node:test'
import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'
import { TEMPLATE_CSV } from '../src/lib/questionCsv.js'
import { validateQuestionPackage } from '../src/lib/questionPackage.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2AAAAABJRU5ErkJggg==', 'base64')
const figure = { file: 'images/figure.png', alt: 'A one-pixel test figure' }
const table = { headers: ['Metric', 'Value'], rows: [['True positives', '8']] }
const media = {
  'biostats-001': { questionImage: figure, optionImages: [null, figure, null, null],
    explanationImage: figure, questionTable: table, sourcePage: '3', subject: 'Biostatistics' },
}
const archive = (manifest, extra = {}) => zipSync({
  'questions.csv': strToU8(TEMPLATE_CSV), 'media.json': strToU8(JSON.stringify(manifest)), 'images/figure.png': png, ...extra,
})

test('imports a legacy CSV with a validated media manifest and source page', () => {
  const { errors, questions, images } = validateQuestionPackage(archive(media))
  assert.deepEqual(errors, [])
  assert.equal(questions[0].correct_index, 1)
  assert.equal(questions[0].source_page, '3')
  assert.deepEqual(questions[0].prompt_content.options[1], figure)
  assert.deepEqual(questions[0].prompt_content.table, table)
  assert.equal(images.get(figure.file).type, 'image/png')
})

test('imports equivalent structured JSON without reinterpreting the answer key', () => {
  const item = {
    id: 'example-1', topic: 'Practice', question: 'Which option is labeled B?',
    option_a: 'First', option_b: 'Second', option_c: 'Third', correct_option: 'B',
    explanation: 'The second option is labeled B.', rights: 'original', source: 'BlackMed test',
    explanationTable: table,
  }
  const { errors, questions } = validateQuestionPackage(zipSync({ 'questions.json': strToU8(JSON.stringify([item])) }))
  assert.deepEqual(errors, [])
  assert.equal(questions[0].correct_index, 1)
  assert.deepEqual(questions[0].explanation_content.table, table)
})

test('rejects mismatched IDs, missing images, file signatures, loose assets and malformed tables', () => {
  const invalid = [
    [archive({ wrong: media['biostats-001'] }), /unknown question ID/],
    [archive({ 'biostats-001': { questionImage: { ...figure, file: 'images/absent.png' } } }), /missing or invalid image/],
    [archive(media, { 'images/figure.png': strToU8('bad bytes') }), /missing or invalid image/],
    [archive({}, {}), /Unreferenced ZIP image/],
    [archive({ 'biostats-001': { questionImage: figure, questionTable: { headers: ['A'], rows: [['B', 'C']] } } }), /tables need/],
    [archive(media, { 'images/../bad.png': png }), /Unexpected ZIP entry/],
    [archive(media, { 'images/figure.png': new Uint8Array(4 * 1024 * 1024 + 1) }), /size limits/],
  ]
  for (const [input, expected] of invalid) {
    const output = validateQuestionPackage(input)
    assert.match(output.errors[0], expected)
    assert.deepEqual(output.questions, [])
  }
})
