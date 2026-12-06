import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makePlan, evaluate, budgetedCompletion, parseJudge, armsFor } from './deepseek-pilot.mjs'
import { EPISODE_SALIENT_MAX } from '../packages/core/src/somnia.js'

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

test('a rejected model window aborts the benchmark even after an accepted window', async () => {
  const sample = {
    ...cases[0],
    turns: [...turns, { session: 'session_2', id: 'd2', text: '2023-05-09 · Alex: Remember: My dog is called Cedar.' }],
  }
  let consolidations = 0
  let answers = 0
  await assert.rejects(evaluate([sample], async (request) => {
    if (request.kind === 'answer') {
      answers += 1
      return { text: 'Maple', input: 3, output: 2 }
    }
    consolidations += 1
    const text = consolidations === 1 ? '{"ops":[]}' : '{"ops":[{"op":"add","text":"No evidence"}]}'
    return { text, input: 3, output: 2 }
  }), /did not complete/)
  assert.equal(consolidations, 2)
  assert.equal(answers, 0)
})

test('the ablation applies the same byte and passage caps without sending the gold answer', async () => {
  for (const filler of ['extra detail', '猫'.repeat(140)]) {
    const turns = Array.from({ length: 15 }, (_, index) => ({
      session: 'session_1', id: `d${index}`, text: `Benchmark material for passage ${index}: ${filler}`,
    }))
    const fixture = [{ id: 'case', turns, questions: [
      { text: 'What benchmark material was shared?', answer: 'gold-only-marker', category: 1 },
    ] }]
    const calls = []
    const plan = await makePlan(fixture, { ablate: true })
    const result = await evaluate(fixture, async (request) => {
      calls.push(request)
      assert.doesNotMatch(`${request.system}\n${request.user}`, /gold-only-marker/)
      return request.kind === 'consolidation'
        ? { text: '{"ops":[]}', input: 20, output: 4 }
        : { text: 'Unknown', input: 10, output: 2 }
    }, null, { ablate: true })
    assert.equal(plan.requests, 6)
    assert.equal(plan.consolidations, 1)
    for (const arm of ['bm25Only', 'somniaRetrievalOnly', 'somnia']) {
      const request = calls.find((call) => call.kind === 'answer' && call.arm === arm)
      assert.ok(request, `${arm} did not receive an answer call`)
      const context = request.user.split('\n\nQuestion: ')[0].replace('Conversation information:\n', '')
      const expectedPassages = filler === 'extra detail' ? 10 : 4
      assert.equal(context.split('\n').length, expectedPassages, arm)
      assert.ok(Buffer.byteLength(context) <= 2_000, arm)
      assert.equal(result[arm].averageContextBytes, Buffer.byteLength(context), arm)
      assert.equal(result[arm].consolidationTokens, arm === 'somnia' ? 24 : 0, arm)
      assert.equal(result[arm].averageEndToEndTokens, arm === 'somnia' ? 36 : 12, arm)
    }
  }
})

test('the retrieval-only store does not see the dream arm’s consolidated entry', async () => {
  const prompts = {}
  await evaluate(cases, async (request) => {
    if (request.kind === 'consolidation') {
      return { text: JSON.stringify({ ops: [{ op: 'add', section: 'notes', text: 'The cat is called Maple (nap-derived).',
        scope: { object: 'cat', situation: 'name' }, episodes: ['d1'], quote: 'My cat is called Maple.' }] }), input: 20, output: 4 }
    }
    prompts[request.arm] = request.user
    return { text: 'Maple.', input: 10, output: 2 }
  }, null, { ablate: true })
  assert.match(prompts.somnia, /nap-derived/)
  assert.doesNotMatch(prompts.somniaRetrievalOnly, /nap-derived/)
  assert.match(prompts.somniaRetrievalOnly, /My cat is called Maple/)
})

test('ablation offers every eligible turn to the model even in one long session', async () => {
  const turns = Array.from({ length: EPISODE_SALIENT_MAX + 1 }, (_, index) => ({
    session: 'session_1', id: `episode-${index}`, text: `Remember: my test record contains benchmark entry ${index}.`,
  }))
  const appeared = new Set()
  const result = await evaluate([{ ...cases[0], turns }], async (request) => {
    if (request.kind === 'consolidation') {
      for (const episode of JSON.parse(request.user).episodes) appeared.add(episode.id)
      return { text: '{"ops":[]}', input: 10, output: 3 }
    }
    return { text: 'Unknown', input: 10, output: 2 }
  }, null, { ablate: true })
  assert.equal(result.somnia.consolidationCalls, 2)
  assert.deepEqual([...appeared], turns.map(({ id }) => id))

  let windows = 0
  await assert.rejects(evaluate([{ ...cases[0], turns }], async (request) => {
    assert.equal(request.kind, 'consolidation')
    windows += 1
    const text = windows === 1 ? '{"ops":[]}' : '{"ops":[{"op":"add","text":"No evidence"}]}'
    return { text, input: 10, output: 3 }
  }, null, { ablate: true }), /did not complete/)
  assert.equal(windows, 2)
})

test('the judge never sees the arm, grades each distinct answer once and skips Unknown', async () => {
  const judged = []
  const result = await evaluate(cases, async (request) => {
    if (request.kind === 'consolidation') return { text: '{"ops":[]}', input: 5, output: 1 }
    if (request.kind === 'judge') {
      judged.push(request)
      return { text: 'Same pet name. {"label": "CORRECT"}', input: 7, output: 3 }
    }
    return { text: request.arm === 'noMemory' ? 'Unknown' : 'Maple.', input: 10, output: 2 }
  }, null, { ablate: true, judge: true })
  assert.equal(judged.length, 1, 'five arms, two distinct answers, Unknown is not sent')
  for (const arm of armsFor({ ablate: true })) assert.doesNotMatch(`${judged[0].system}\n${judged[0].user}`, new RegExp(arm))
  assert.match(judged[0].user, /Gold answer: Maple\n/)
  assert.equal(result.noMemory.judgeCorrect, 0)
  assert.equal(result.somnia.judgeCorrect, 1)
  assert.equal(result.bm25Only.judgeAccuracy, 1)
  assert.equal(result.judge.calls, 1)
  assert.equal(result.judge.skippedUnknown, 1)
  assert.equal(result.somnia.averageEndToEndTokens, 18, 'judge tokens are not charged to any arm')
})

test('judge replies parse strictly', () => {
  assert.equal(parseJudge('Matches. {"label": "WRONG"}'), 'WRONG')
  assert.equal(parseJudge('It refers to the same year. CORRECT'), 'CORRECT')
  assert.equal(parseJudge('CORRECT or WRONG?'), null)
  assert.equal(parseJudge(''), null)
})

test('the plan budgets one judge call per arm answer and the wide arms use their own caps', async () => {
  const turns = Array.from({ length: 40 }, (_, index) => ({ session: 'session_1', id: `d${index}`, text: `Benchmark material for passage ${index}: ${'detail '.repeat(20)}` }))
  const fixture = [{ id: 'case', turns, questions: [{ text: 'What benchmark material was shared?', answer: 'x', category: 1 }] }]
  const plain = await makePlan(fixture, { ablate: true })
  const judged = await makePlan(fixture, { ablate: true, judge: true, wideBytes: 5000 })
  assert.equal(judged.judgeUpperBound, 7)
  assert.equal(judged.requests, plain.requests + 2 + 7)
  assert.ok(judged.conservativeUsd > plain.conservativeUsd)
  const prompts = {}
  await evaluate(fixture, async (request) => {
    if (request.kind === 'consolidation') return { text: '{"ops":[]}', input: 1, output: 1 }
    prompts[request.arm] = request.user.split('\n\nQuestion: ')[0].replace('Conversation information:\n', '')
    return { text: 'Unknown', input: 1, output: 1 }
  }, null, { ablate: true, wideBytes: 5000 })
  for (const arm of ['bm25Wide', 'somniaWide']) {
    assert.ok(Buffer.byteLength(prompts[arm]) <= 5000 && Buffer.byteLength(prompts[arm]) > 2000, arm)
    assert.ok(prompts[arm].split('\n').length <= 25, arm)
  }
  assert.ok(Buffer.byteLength(prompts.somnia) <= 2000)
})

test('dream memories cannot crowd the supporting excerpt out of the somnia context', async () => {
  const words = ['amber', 'birch', 'cobalt', 'dune', 'ember', 'fjord', 'garnet', 'harbor', 'indigo', 'juniper', 'kelp', 'lagoon',
    'meadow', 'nectar', 'onyx', 'pebble', 'quartz', 'russet', 'saffron', 'tundra']
  const ops = words.map((word, index) => ({ op: 'add', section: 'notes',
    text: `Cat ${word} note: the cat is called Maple; ${word} ${words[(index + 7) % 20]} ${words[(index + 13) % 20]} ${word.repeat(12)}`,
    scope: { object: `cat ${word}`, situation: `${word} context` }, episodes: ['d1'], quote: 'My cat is called Maple.' }))
  const prompts = {}
  await evaluate(cases, async (request) => {
    if (request.kind === 'consolidation') return { text: JSON.stringify({ ops }), input: 1, output: 1 }
    prompts[request.arm] = request.user
    return { text: 'Maple', input: 1, output: 1 }
  }, null, { ablate: true })
  const memoryLines = prompts.somnia.split('\n').filter((line) => line.startsWith('- [recalled/'))
  assert.ok(memoryLines.length >= 3, `memories should compete for space, got ${memoryLines.length}`)
  assert.match(prompts.somnia, /Alex: Remember: My cat is called Maple\./, 'the raw excerpt keeps its reserved space')
})
