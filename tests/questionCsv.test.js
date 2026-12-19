import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HEADERS, MAX_ROWS, TEMPLATE_CSV, validateQuestionCsv } from '../src/lib/questionCsv.js'

const header = HEADERS.join(',')
const row = TEMPLATE_CSV.trim().split(/\r?\n/)[1]
const check = (...rows) => validateQuestionCsv([header, ...rows].join('\r\n'))

test('template imports a usable single-best-answer question', () => {
  const { questions, errors } = validateQuestionCsv(TEMPLATE_CSV)
  assert.deepEqual(errors, [])
  assert.equal(questions[0].correct_index, 1)
  assert.equal(questions[0].choices[1], 'Sensitivity')
  assert.equal(questions[0].rights, 'original')
})

test('supports BOM, quoted commas, escaped quotes, and multiline prompts', () => {
  const text = '\uFEFF' + header + '\r\n' + 'quoted,Stats,"A ""test"", then\r\nread it?",One,Two,Three,,,c,Explanation,licensed,License 1'
  const { questions, errors } = validateQuestionCsv(text)
  assert.deepEqual(errors, [])
  assert.equal(questions[0].prompt, 'A "test", then\nread it?')
  assert.equal(questions[0].correct_index, 2)
})

test('requires the exact columns, at least one question, and valid quoting', () => {
  assert.match(validateQuestionCsv('incorrect,headers\nfoo,bar').errors[0], /template/)
  assert.match(check().errors[0], /at least one/)
  assert.match(check('id,topic,"unclosed').errors[0], /unclosed/)
  assert.match(check('id,topic,"closed"x').errors[0], /closing quote/)
  assert.match(check(row + ',extra').errors[0], /too many columns/)
})

test('rejects duplicate IDs and invalid choices and provenance', () => {
  assert.match(check(row, row).errors[0], /Line 3: duplicate ID/)
  const bad = check('bad,Stats,Question,A,A,C,,E,E,Explanation,purchased,')
  assert.equal(bad.questions.length, 0)
  assert.match(bad.errors.join('\n'), /add D before E/)
  assert.match(bad.errors.join('\n'), /must be distinct/)
  assert.match(bad.errors.join('\n'), /populated option/)
  assert.match(bad.errors.join('\n'), /rights must/)
  assert.match(bad.errors.join('\n'), /license reference/)
})

test('bounds the batch and rejects null bytes', () => {
  assert.match(check(...Array(MAX_ROWS + 1).fill(row)).errors[0], /at most/)
  assert.match(check(row + '\u0000').errors[0], /UTF-8 CSV/)
  assert.match(validateQuestionCsv('x'.repeat(1024 * 1024 + 1)).errors[0], /1 MB/)
})
