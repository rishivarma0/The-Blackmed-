import test from 'node:test'
import assert from 'node:assert/strict'
import { draftIssues, parsePdfPages } from '../src/lib/pdfQuestions.js'

const question = 'Question Id: 18975\nExit Mode Tutorial Text Zoom Settings\nA sample question?\nA. First\nB. Second\nC. Third\nD. Fourth\nE. Fifth\nF. Sixth\nSubmit'
test('groups source pages by question ID, preserves six choices, and never guesses an answer', () => {
  const result = parsePdfPages([
    { number: 1, text: 'Unassigned front matter' },
    { number: 2, text: question },
    { number: 3, text: 'Question Id: 18975\nExplanation here. (Choice A) is incorrect.' },
    { number: 4, text: 'Question Id: 99999\nText without a recognizable question' },
  ])
  assert.deepEqual(result.unassigned, [1, 4])
  assert.equal(result.questions.length, 1)
  assert.equal(result.questions[0].choices.length, 6)
  assert.equal(result.questions[0].correct_index, -1)
  assert.equal(result.questions[0].prompt, 'A sample question?')
  assert.deepEqual(result.questions[0].pages, [2, 3])
})
test('only an explicit correct-answer label populates a key', () => {
  const result = parsePdfPages([{ number: 1, text: question }, { number: 2, text: 'Correct answer: F\nExplanation' }])
  assert.equal(result.questions[0].correct_index, 5)
  assert.equal(result.questions[0].reviewed, false)
})
test('blocks missing answers, duplicate choices and invalid source ranges', () => {
  const draft = { ...parsePdfPages([{ number: 1, text: question }]).questions[0], topic: 'Topic', explanation: 'Explanation', correct_index: 5 }
  assert.deepEqual(draftIssues(draft), [])
  assert.ok(draftIssues({ ...draft, correct_index: -1 }).length)
  assert.ok(draftIssues({ ...draft, choices: ['same', 'Same', 'Third'] }).length)
  assert.ok(draftIssues({ ...draft, pages: [1, 1] }).length)
})
test('keeps missing OCR choice positions blank and adopts a delayed screenshot ordinal', () => {
  const first = question.replace('Question Id: 18975\n', '').replace('C. Third\n', '')
  const result = parsePdfPages([{ number: 1, text: first }, { number: 2, text: '1 of 40\nExplanation continued' }])
  assert.equal(result.questions.length, 1)
  assert.equal(result.questions[0].ordinal, '1')
  assert.equal(result.questions[0].choices[2], '')
  assert.equal(result.questions[0].choices[5], 'Sixth')
  assert.deepEqual(result.questions[0].pages, [1, 2])
})
