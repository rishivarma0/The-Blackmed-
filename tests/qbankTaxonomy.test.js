import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CANONICAL_SUBJECTS,
  CANONICAL_SYSTEMS,
  buildSubjectOptions,
  buildSystemTree,
  formatSystemSelectionSummary,
  resolveQuestionSubject,
  resolveQuestionSystemTopic,
  systemTopicKey,
} from '../src/lib/qbankTaxonomy.js'

test('exposes all 13 canonical subjects and 26 systems even before questions are uploaded', () => {
  assert.equal(CANONICAL_SUBJECTS.length, 13)
  assert.equal(CANONICAL_SYSTEMS.length, 26)

  const subjects = buildSubjectOptions([])
  assert.equal(subjects.length, 13)
  assert.ok(subjects.every(item => item.total === 0 && item.used === 0))

  const systems = buildSystemTree([])
  assert.equal(systems.length, 26)
  assert.equal(systems.find(item => item.name === 'Nervous System').topics.length, 16)
  assert.equal(systems.find(item => item.name === 'Renal, Urinary Systems & Electrolytes').topics.length, 13)
})

test('maps uploaded questions with or without parentheses to the right system sub-topic', () => {
  const catalog = [
    { id: 'q1', subject: 'pathology', system: 'Cardiovascular System', topic: 'Cardiac arrhythmias', status: 'correct' },
    { id: 'q2', subject: 'Microbiology', system: 'Microbiology', topic: 'Bacteriology', status: 'unused' },
    { id: 'q3', subject: null, system: null, topic: 'Screening tests', status: 'unused' },
  ]

  assert.equal(resolveQuestionSubject(catalog[0]), 'Pathology')
  assert.equal(resolveQuestionSystemTopic(catalog[0]).key, systemTopicKey('Cardiovascular System', '(Cardiac arrhythmias)'))
  assert.equal(resolveQuestionSystemTopic(catalog[1]).key, systemTopicKey('Microbiology', '(General Principles) (Bacteriology)'))
  assert.equal(resolveQuestionSystemTopic(catalog[2]).key, systemTopicKey('Uncategorized', 'Screening tests'))

  const tree = buildSystemTree(catalog)
  const cardio = tree.find(item => item.name === 'Cardiovascular System')
  assert.equal(cardio.total, 1)
  assert.equal(cardio.used, 1)
  assert.equal(cardio.topics.find(t => t.name === '(Cardiac arrhythmias)').used, 1)

  const uncategorized = tree.find(item => item.name === 'Uncategorized')
  assert.equal(uncategorized.topics[0].name, 'Screening tests')

  assert.equal(
    formatSystemSelectionSummary(cardio.topics.map(t => t.key), tree),
    'Cardiovascular System'
  )
  assert.equal(
    formatSystemSelectionSummary([systemTopicKey('Cardiovascular System', '(Cardiac arrhythmias)')], tree),
    'Cardiovascular System: (Cardiac arrhythmias)'
  )
})
