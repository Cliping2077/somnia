import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateEvidence, evidenceInContext } from './locomo-evidence.mjs'

test('scores exact evidence IDs within the UTF-8 limit and passage limit', () => {
  const passages = [
    { evidence: 'D1:10', text: '无关' },
    { evidence: 'D1:1', text: '证据' },
    { evidence: 'D2:2', text: 'x' },
  ]
  assert.deepEqual(evidenceInContext(passages, ['D1:1', 'D2:2'], 8, 2), {
    matched: ['D2:2'], bytes: 8, passages: 2,
  })
  assert.deepEqual(evidenceInContext(passages, ['D1:1', 'D2:2'], 8, 1), {
    matched: [], bytes: 6, passages: 1,
  })
})

test('pairs the same question across rankings and keeps unscorable questions out', () => {
  const report = evaluateEvidence([{
    sample_id: 'example',
    conversation: { session_1: [
      { dia_id: 'D1:1', speaker: 'Lee', text: 'The telescope was assembled in the attic.' },
      { dia_id: 'D1:2', speaker: 'Lee', text: 'I only had pasta for dinner.' },
    ] },
    qa: [
      { category: 4, question: 'Where was the telescope assembled?', evidence: ['D1:1', 'D1:1'] },
      { category: 1, question: 'Where did this happen?', evidence: ['D1:1', 'D2:5'] },
      { category: 3, question: 'When did this happen?', evidence: [] },
      { category: 5, question: 'What was the color?', evidence: ['D1:2'] },
    ],
  }], { maxBytes: 120, maxPassages: 1, details: true })
  assert.equal(report.questions, 1)
  assert.deepEqual(report.excluded, { otherCategory: 1, noEvidence: 1, unavailableEvidence: 1 })
  assert.equal(report.results.bm25.all, 1)
  assert.equal(report.results.somnia.all, 1)
  assert.equal(report.results.recency.any, 0)
  assert.deepEqual(report.details[0].evidence, ['D1:1'])
  assert.equal(report.details[0].question, 1)
  assert.doesNotMatch(JSON.stringify(report.details), /The telescope|Where was/)
})
