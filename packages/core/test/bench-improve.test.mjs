import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyOps, referenceDateOf, resolveRelativeTimes, whenLine } from '../src/consolidate.js'
import { createSomnia, listExpansion, packContext, rerankCandidates } from '../src/somnia.js'

const dated = (date, line) => `${date} · Melanie: ${line}`

test('relative times resolve against the conversation date, not the consolidation time', () => {
  const ref = referenceDateOf(dated('1:36 pm on 3 July, 2023', 'x'))
  assert.equal(new Date(ref).toISOString().slice(0, 10), '2023-07-03')
  const found = resolveRelativeTimes('I signed up for pottery yesterday. Last week I went to a parade. Two years ago we moved. Back in 2019 I saw it. Last Friday too.', ref)
  assert.deepEqual(found.map(({ phrase, date }) => [phrase, date]), [
    ['yesterday', '2023-07-02'],
    ['Last week', 'week of 2023-06-26'],
    ['Two years ago', '2021'],
    ['Last Friday', '2023-06-30'],
    ['Back in 2019', '2019'],
  ])
  assert.deepEqual(resolveRelativeTimes('a few weeks ago, some time back', ref), [], 'vague phrases are not guessed')
  assert.deepEqual(resolveRelativeTimes('yesterday', undefined), [], 'no reference, no dates')
  assert.equal(new Date(referenceDateOf('no header', 1_700_000_000_000)).getTime(), 1_700_000_000_000)
  assert.match(whenLine(found.slice(0, 1)), /^ \(when: yesterday = 2023-07-02\)$/)
})

test('a consolidated entry stores resolved dates from its verified quote and indexes them as cues', () => {
  const episodes = [{ id: 'e1', t: Date.UTC(2024, 0, 1), text: dated('1:36 pm on 3 July, 2023', 'I just signed up for a pottery class yesterday.') }]
  const { entries, results } = applyOps([{ op: 'add', section: 'notes', text: 'Melanie signed up for a pottery class.',
    scope: { object: 'Melanie', situation: 'hobbies' }, episodes: ['e1'], quote: 'I just signed up for a pottery class yesterday.' }], { entries: [] }, Date.UTC(2025, 0, 1), episodes)
  assert.equal(results[0].accepted, true)
  assert.deepEqual(entries[0].when, [{ phrase: 'yesterday', date: '2023-07-02', precision: 'day' }])
  assert.ok(entries[0].cues.includes('2023-07-02'))
})

test('retrieval output and injected memory surface resolved dates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'somnia-when-'))
  try {
    let clock = Date.UTC(2024, 0, 1)
    const somnia = createSomnia({ dir, now: () => clock++, generate: async () => JSON.stringify({ ops: [{ op: 'add', section: 'notes',
      text: 'Melanie signed up for a pottery class.', scope: { object: 'Melanie', situation: 'hobbies' }, episodes: ['e1'],
      quote: 'I just signed up for a pottery class yesterday.' }] }) })
    assert.ok(somnia.capture('s1', dated('1:36 pm on 3 July, 2023', 'I just signed up for a pottery class yesterday.'), { id: 'e1' }))
    const hit = somnia.retrieve('When did Melanie sign up for pottery?', 5)
    assert.deepEqual(hit.episodes[0].when, [{ phrase: 'yesterday', date: '2023-07-02', precision: 'day' }])
    const dream = await somnia.dream()
    assert.equal(dream.engine, 'model')
    const after = somnia.retrieve('When did Melanie sign up for pottery?', 5)
    assert.equal(after.entries[0].when[0].date, '2023-07-02')
    assert.match(somnia.injectText('pottery class'), /when: yesterday = 2023-07-02/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('evidence-first packing keeps excerpts even when many memories compete', () => {
  const memories = Array.from({ length: 30 }, (_, i) => `- [recalled/notes] memory ${i} ${'m'.repeat(150)}`)
  const evidence = Array.from({ length: 30 }, (_, i) => `excerpt ${i} ${'e'.repeat(150)}`)
  const packed = packContext({ evidence, memories, maxBytes: 2000, maxPassages: 10 })
  assert.ok(packed.bytes <= 2000)
  assert.equal(packed.lines.length, 10)
  assert.equal(packed.evidence, 6, 'the reserved share of passages goes to excerpts first')
  assert.ok(packed.lines.includes(evidence[0]), 'the best excerpt survives')
  const alone = packContext({ evidence, memories: [], maxBytes: 2000, maxPassages: 10 })
  assert.equal(alone.evidence, 10, 'unused memory space returns to excerpts')
  const wide = packContext({ evidence, memories, maxBytes: 5000, maxPassages: 25 })
  assert.ok(wide.bytes <= 5000 && wide.lines.length <= 25 && wide.evidence >= 15)
  assert.throws(() => packContext({ maxBytes: 0 }), /positive integers/)
})

test('list questions widen the pool to concrete items and keep distinct ones', async () => {
  assert.equal(listExpansion('What is Caroline\'s identity?'), null)
  const expansion = listExpansion('What activities does Melanie partake in?')
  assert.deepEqual(expansion.names, ['melanie'])
  assert.ok(expansion.members.has('pottery') || expansion.members.has('potteri'))
  const dir = mkdtempSync(join(tmpdir(), 'somnia-list-'))
  try {
    let clock = Date.UTC(2024, 0, 1)
    const somnia = createSomnia({ dir, now: () => clock++ })
    const lines = [
      ['a1', 'Melanie: I am off to go swimming with the kids.'],
      ['a2', 'Melanie: I just signed up for a pottery class, it is like therapy.'],
      ['a3', 'Caroline: I went camping with friends last month.'],
      ...Array.from({ length: 40 }, (_, i) => [`n${i}`, `Melanie: Thanks for checking in, chat number ${i}.`]),
    ]
    for (const [id, text] of lines) assert.ok(somnia.capture('s1', text, { id }))
    const ids = somnia.retrieve('What activities does Melanie partake in?', 10).episodes.map((episode) => episode.id)
    assert.ok(ids.includes('a1') && ids.includes('a2'), `expected concrete activities in ${ids}`)
    assert.ok(!ids.includes('a3'), 'items about another person are not pulled in')
    const plain = somnia.retrieve('What activities does Melanie partake in?', 10, { rerank: false }).episodes.map((episode) => episode.id)
    assert.ok(!(plain.includes('a1') && plain.includes('a2')), 'without the second stage the items are crowded out')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const hits = [{ text: 'Melanie loves hiking trips', score: 1 }, { text: 'Melanie loves hiking trips!', score: 0.99 }, { text: 'Melanie painted a sunset', score: 0.5 }]
  const order = rerankCandidates('What activities does Melanie enjoy?', hits).map((hit) => hit.text)
  assert.deepEqual(order, ['Melanie loves hiking trips', 'Melanie painted a sunset', 'Melanie loves hiking trips!'], 'near-copies move behind distinct items')
  assert.deepEqual(rerankCandidates('Where does Melanie live?', hits), hits, 'non-list questions keep first-stage order')
})
