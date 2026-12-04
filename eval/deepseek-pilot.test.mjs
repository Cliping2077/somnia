import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makePlan, evaluate, budgetedCompletion } from './deepseek-pilot.mjs'

const turns = [{ session: 'session_1', id: 'd1', text: '2023-05-08 · Alex: Remember: My cat is called Maple.' }]
const cases = [{ id: 'case', turns, questions: [{ text: 'What is the cat called?', answer: 'Maple', category: 1 }] }]

test('the plan counts all three answers and the consolidation separately', async () => {
  const plan = await makePlan(cases)
  assert.equal(plan.questions, 1)
  assert.equal(plan.requests, 4)
  assert.equal(plan.consolidations, 1)
  assert.ok(plan.conservativeUsd > plan.estimatedUncachedUsd)
})

test('all three arms use the same question and report measured tokens including the dream', async () => {
  const calls = []
  const result = await evaluate(cases, async (request) => {
    calls.push(request)
    return request.kind === 'consolidation'
      ? { text: '{"ops":[]}', input: 20, output: 4 }
      : { text: request.arm === 'noMemory' ? 'Unknown' : 'Maple.', input: 10, output: 2 }
  })
  assert.equal(calls.filter((call) => call.kind === 'answer').length, 3)
  assert.doesNotMatch(calls.find((call) => call.arm === 'noMemory').user, /My cat is called/)
  assert.match(calls.find((call) => call.arm === 'appendOnly').user, /My cat is called Maple/)
  assert.equal(result.noMemory.accuracy, 0)
  assert.equal(result.appendOnly.accuracy, 1)
  assert.equal(result.somnia.accuracy, 1)
  assert.equal(result.somnia.averageAnswerTokens, 12)
  assert.equal(result.somnia.averageEndToEndTokens, 36)
  assert.equal(result.somnia.consolidationTokens, 24)
})

test('the budget rejects a request before any transport call', async () => {
  let invoked = false
  const complete = budgetedCompletion(async () => { invoked = true }, 0.00000001)
  await assert.rejects(complete({ system: 'hello', user: 'world', maxTokens: 10 }), /budget/i)
  assert.equal(invoked, false)
})

test('the benchmark fails rather than reporting fallback answers as sleep consolidation', async () => {
  let calls = 0
  await assert.rejects(evaluate(cases, async () => {
    calls += 1
    return { text: 'unusable model output', input: 3, output: 2 }
  }), /did not complete/)
  assert.equal(calls, 1)
})
