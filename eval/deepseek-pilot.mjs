#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { bm25Scores, createSomnia, EPISODE_SALIENT_MAX, normalizeText, redactSecrets, stemWord } from '../packages/core/src/somnia.js'
import { scopeLine } from '../packages/core/src/consolidate.js'

const MODEL = 'deepseek-flash'
const DATASET = 'snap-research/locomo@3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376'
const BLOB = 'd95b872480b413d935821fdc3c84f8a8f5f29e73'
const MAX_MEMORY_BYTES = 10_000
const ARMS = ['noMemory', 'appendOnly', 'somnia']
const ABLATION_ARMS = ['noMemory', 'appendOnly', 'bm25Only', 'somniaRetrievalOnly', 'somnia']
const ABLATION_BYTES = 2_000
const ABLATION_PASSAGES = 10
const ANSWER_SYSTEM = 'Answer briefly using the supplied conversation information. Return only the answer. If the information is insufficient, return Unknown.'

// DeepSeek Flash peak, uncached. The estimate ignores potential cache discounts.
const inputUsdPerMillion = 0.3
const outputUsdPerMillion = 1.2
const cost = (input, output) => (input * inputUsdPerMillion + output * outputUsdPerMillion) / 1_000_000
const inputBytes = ({ system, user }) => Buffer.byteLength(system) + Buffer.byteLength(user)
const upperInput = (request) => inputBytes(request) + 256
const upperCost = (request) => cost(upperInput(request), request.maxTokens)

function loadPilot({ heldout = false } = {}) {
  const raw = readFileSync(new URL('./locomo10.json', import.meta.url))
  const receivedBlob = createHash('sha1').update(`blob ${raw.length}\0`).update(raw).digest('hex')
  if (receivedBlob !== BLOB) throw new Error('LoCoMo file does not match the pinned author revision.')
  const data = JSON.parse(raw)
  if (!Array.isArray(data) || data.length !== 10) throw new Error('Unexpected LoCoMo corpus shape.')

  // These fixed indices are disjoint from the two archived pilots on the pinned blob.
  const cases = (heldout ? [2, 3, 5] : [0, 4, 9]).map((index) => {
    const sample = data[index]
    const conversation = sample.conversation
    const turns = Object.keys(conversation)
      .filter((key) => /^session_\d+$/.test(key) && Array.isArray(conversation[key]))
      .sort((left, right) => Number(left.slice(8)) - Number(right.slice(8)))
      .flatMap((session) => conversation[session].flatMap((turn, turnIndex) => {
        if (typeof turn.text !== 'string' || !turn.text.trim()) return []
        const lead = `${conversation[`${session}_date_time`] ?? ''} · ${turn.speaker ?? ''}: `
        const text = redactSecrets(turn.text).replace(/\s+/g, ' ').trim()
        // The core captures messages up to 600 characters. Give both arms all chunks in order.
        const pieces = text.match(/[\s\S]{1,500}/gu) ?? []
        const baseId = turn.dia_id ? String(turn.dia_id) : `${session}-${turnIndex}`
        return pieces.map((piece, chunk) => ({
          session,
          id: chunk === 0 ? baseId : `${baseId}-${chunk}`,
          text: redactSecrets(`${lead}${piece}`).replace(/\s+/g, ' ').trim(),
        }))
      }))
    const questions = [1, 2, 3, 4].map((category) => {
      const item = sample.qa.find((question) => question.category === category
        && (typeof question.answer === 'string' || typeof question.answer === 'number')
        && String(question.answer).trim() && typeof question.question === 'string' && question.question.trim())
      if (!item) throw new Error(`Sample ${index} lacks a scored question in category ${category}.`)
      return { category, text: item.question, answer: String(item.answer) }
    })
    return { id: String(sample.sample_id ?? index), turns, questions }
  })
  return { cases, dataset: DATASET, sha256: createHash('sha256').update(raw).digest('hex') }
}

function answerRequest(arm, question, context) {
  return { kind: 'answer', arm, system: ANSWER_SYSTEM, maxTokens: 96,
    user: `Conversation information:\n${context || '(none supplied)'}\n\nQuestion: ${question.text}` }
}

async function withSomnia(sample, complete, observe, ablate) {
  const dir = mkdtempSync(join(tmpdir(), 'somnia-deepseek-pilot-'))
  try {
    let clock = Date.UTC(2024, 0, 1)
    let originalError
    const somnia = createSomnia({ dir, now: () => clock++, generate: async ({ system, user, maxTokens, signal }) => {
      try {
        const result = await complete({ kind: 'consolidation', arm: 'somnia', system, user, maxTokens, signal })
        return result.text
      } catch (error) {
        originalError = error
        throw error
      }
    } })
    let retrievalClock = Date.UTC(2024, 0, 1)
    const retrievalOnly = ablate ? createSomnia({ dir: join(dir, 'retrieval-only'), now: () => retrievalClock++ }) : null
    const distinctSessions = [...new Set(sample.turns.map((t) => t.session))]
    // Split consecutive sessions into up to three consolidation windows.
    const sessionsPerSleep = Math.max(1, Math.ceil(distinctSessions.length / 3))
    let seenInWindow = new Set()
    let modelRan = false
    for (let i = 0; i < sample.turns.length; i += 1) {
      const turn = sample.turns[i]
      if (!somnia.capture(turn.session, turn.text, { id: turn.id })) throw new Error('A benchmark turn was not captured.')
      if (retrievalOnly && !retrievalOnly.capture(turn.session, turn.text, { id: turn.id })) {
        throw new Error('A benchmark turn was not captured by the retrieval-only store.')
      }
      seenInWindow.add(turn.session)
      const nextSession = i + 1 < sample.turns.length ? sample.turns[i + 1].session : null
      // A manual dream can select at most this many new turns. Bound the input window before capture advances the cursor.
      const atBoundary = nextSession === null || (ablate
        ? (i + 1) % EPISODE_SALIENT_MAX === 0
        : nextSession !== turn.session && seenInWindow.size >= sessionsPerSleep)
      if (atBoundary) {
        const dream = await somnia.dream()
        if (originalError) throw originalError
        if (dream.error || dream.unusable || (dream.engine !== 'model' && dream.engine !== 'maintenance')) {
          throw new Error('Somnia model consolidation did not complete; no results reported.')
        }
        if (dream.engine === 'model') modelRan = true
        seenInWindow = new Set()
      }
    }
    if (!modelRan) throw new Error('Somnia model consolidation did not complete; no results reported.')
    return await observe(somnia, retrievalOnly)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function packPassages(passages) {
  const packed = []
  let bytes = 0
  for (const passage of passages) {
    if (packed.length === ABLATION_PASSAGES) break
    const text = normalizeText(redactSecrets(passage))
    if (!text) continue
    const size = Buffer.byteLength(text) + Number(packed.length > 0)
    if (bytes + size > ABLATION_BYTES) continue
    packed.push(text)
    bytes += size
  }
  return packed.join('\n')
}

function ablationContexts(sample, somnia, retrievalOnly, question) {
  const query = normalizeText(redactSecrets(question.text))
  const turns = sample.turns.map((turn) => normalizeText(redactSecrets(turn.text)))
  const scores = bm25Scores(query, turns)
  const lexical = turns.map((text, index) => ({ text, score: scores[index], index }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => (right.score - left.score) || (right.index - left.index))
    .map(({ text }) => text)
  const plain = retrievalOnly.retrieve(query, turns.length)
  const recalled = somnia.retrieve(query, turns.length + ABLATION_PASSAGES)
  const consolidated = recalled.entries
    .filter((entry) => !entry.superseded)
    .map((entry) => ({ score: entry.score, text: `- [recalled/${entry.section}] ${entry.text}${scopeLine(entry.scope)}` }))
  const rankedDreamPassages = [...consolidated, ...recalled.episodes]
    .sort((left, right) => right.score - left.score)
    .map(({ text }) => text)
  return {
    noMemory: '', appendOnly: turns.join('\n'), bm25Only: packPassages(lexical),
    somniaRetrievalOnly: packPassages(plain.episodes.map(({ text }) => text)), somnia: packPassages(rankedDreamPassages),
  }
}

function contexts(sample, somnia, retrievalOnly, question) {
  if (retrievalOnly) return ablationContexts(sample, somnia, retrievalOnly, question)
  const recalled = somnia.retrieve(question.text, 10, { contextWindow: 1 })
  const curated = somnia.injectText(question.text)
  const extraEntries = recalled.entries
    .filter((entry) => !entry.superseded && (!curated || !curated.includes(entry.text)))
    .map((entry) => `- [recalled/${entry.section}] ${entry.text}${scopeLine(entry.scope)}`)
  // Use chronological `.timeline` over stitched windows so temporal ordering stays intact for QA.
  const evidence = recalled.timeline.map((episode) => episode.text)
  const packed = []
  let bytes = 0
  for (const line of [curated, ...extraEntries, ...evidence].filter(Boolean)) {
    const size = Buffer.byteLength(line) + 1
    if (bytes + size > MAX_MEMORY_BYTES) break
    packed.push(line)
    bytes += size
  }
  return { noMemory: '', appendOnly: sample.turns.map((turn) => turn.text).join('\n'), somnia: packed.join('\n') }
}

export async function makePlan(cases, { ablate = false } = {}) {
  const arms = ablate ? ABLATION_ARMS : ARMS
  const requests = []
  for (const sample of cases) {
    await withSomnia(sample, (request) => {
      requests.push(request)
      return { text: '{"ops":[]}' }
    }, (somnia, retrievalOnly) => {
      for (const question of sample.questions) {
        const example = contexts(sample, somnia, retrievalOnly, question)
        for (const arm of arms) requests.push(answerRequest(arm, question, example[arm]))
      }
    }, ablate)
  }
  const sum = (fn) => requests.reduce((total, request) => total + fn(request), 0)
  const conservativeUsd = sum((request) => upperCost(request.arm === 'somnia' && request.kind === 'answer'
    ? { ...request, user: request.user + ' '.repeat(ablate ? ABLATION_BYTES : MAX_MEMORY_BYTES) } : request))
  return {
    conversations: cases.length,
    questions: cases.reduce((n, sample) => n + sample.questions.length, 0),
    requests: requests.length,
    consolidations: requests.filter((request) => request.kind === 'consolidation').length,
    estimatedUncachedUsd: sum((request) => cost(Math.ceil(inputBytes(request) / 4), request.maxTokens)),
    conservativeUsd,
  }
}

const MONTHS = {
  january: 'jan', jan: 'jan', february: 'feb', feb: 'feb', march: 'mar', mar: 'mar',
  april: 'apr', apr: 'apr', may: 'may', june: 'jun', jun: 'jun', july: 'jul', jul: 'jul',
  august: 'aug', aug: 'aug', september: 'sep', sept: 'sep', sep: 'sep',
  october: 'oct', oct: 'oct', november: 'nov', nov: 'nov', december: 'dec', dec: 'dec',
}

const normalize = (answer) => String(answer).normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\b(a|an|the)\b/g, ' ').replace(/\s+/g, ' ').trim()

/** Stemmed token F1 for this pilot, with month names normalized to their abbreviations. */
export function tokenF1(prediction, groundTruth) {
  const tok = (s) => normalize(s).split(' ').filter(Boolean).map((w) => MONTHS[w] || stemWord(w))
  const pred = tok(prediction)
  const gold = tok(groundTruth)
  if (pred.length === 0 || gold.length === 0) return Number(pred.length === gold.length)
  if (pred.includes('unknown') && !gold.includes('unknown')) return 0
  const bag = new Map()
  for (const t of gold) bag.set(t, (bag.get(t) || 0) + 1)
  let overlap = 0
  for (const t of pred) {
    const c = bag.get(t) || 0
    if (c > 0) { overlap += 1; bag.set(t, c - 1) }
  }
  if (overlap === 0) return 0
  const prec = overlap / pred.length
  const rec = overlap / gold.length
  return (2 * prec * rec) / (prec + rec)
}

export async function evaluate(cases, complete, detailsOut = null, { ablate = false } = {}) {
  const arms = ablate ? ABLATION_ARMS : ARMS
  const usage = Object.fromEntries(arms.map((arm) => [arm, {
    questions: 0, correct: 0, f1Sum: 0, input: 0, output: 0, contextBytes: 0, passages: 0,
  }]))
  const consolidation = { input: 0, output: 0, calls: 0 }
  for (const sample of cases) {
    await withSomnia(sample, async (request) => {
      const result = await complete(request)
      consolidation.input += result.input
      consolidation.output += result.output
      consolidation.calls += 1
      return result
    }, async (somnia, retrievalOnly) => {
      for (const question of sample.questions) {
        const context = contexts(sample, somnia, retrievalOnly, question)
        const detail = detailsOut && { sampleId: sample.id, category: question.category, question: question.text, gold: question.answer, answers: {} }
        for (const arm of arms) {
          const answer = await complete(answerRequest(arm, question, context[arm]))
          const em = Number(normalize(answer.text) === normalize(question.answer))
          const f1 = tokenF1(answer.text, question.answer)
          usage[arm].questions += 1
          usage[arm].correct += em
          usage[arm].f1Sum += f1
          usage[arm].input += answer.input
          usage[arm].output += answer.output
          usage[arm].contextBytes += Buffer.byteLength(context[arm])
          usage[arm].passages += context[arm] ? context[arm].split('\n').length : 0
          if (detail) detail.answers[arm] = { text: answer.text, em, f1: +f1.toFixed(3) }
        }
        if (detail) detailsOut.push(detail)
      }
    }, ablate)
  }
  return Object.fromEntries(arms.map((arm) => {
    const { questions, correct, f1Sum, input, output, contextBytes, passages } = usage[arm]
    const consolidationInputTokens = arm === 'somnia' ? consolidation.input : 0
    const consolidationOutputTokens = arm === 'somnia' ? consolidation.output : 0
    const extra = consolidationInputTokens + consolidationOutputTokens
    return [arm, { questions, correct, accuracy: correct / questions,
      tokenF1: +(f1Sum / questions).toFixed(4),
      answerInputTokens: input, answerOutputTokens: output, consolidationTokens: extra,
      consolidationCalls: arm === 'somnia' ? consolidation.calls : 0,
      averageAnswerTokens: (input + output) / questions,
      averageEndToEndTokens: (input + output + extra) / questions,
      ...(ablate ? { consolidationInputTokens, consolidationOutputTokens, averageContextBytes: contextBytes / questions,
        averageContextPassages: passages / questions,
        estimatedUncachedUsd: cost(input + consolidationInputTokens, output + consolidationOutputTokens) } : {}) }]
  }))
}

export function budgetedCompletion(transport, maxUsd) {
  let spent = 0
  return async (request) => {
    if (spent + upperCost(request) > maxUsd) throw new Error('The next request would exceed the approved estimated budget.')
    const response = await transport(request)
    spent += cost(response.input, response.output)
    if (spent > maxUsd) throw new Error('Reported token usage exceeded the approved estimated budget.')
    return response
  }
}

async function deepseekCompletion(key, { system, user, maxTokens, signal }) {
  const timeout = AbortSignal.timeout(90_000)
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, thinking: { type: 'disabled' }, temperature: 0, max_tokens: maxTokens,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  })
  if (!response.ok) throw new Error(`DeepSeek returned HTTP ${response.status}. No retry was made.`)
  const data = await response.json()
  const choice = data.choices?.[0]
  const input = data.usage?.prompt_tokens
  const output = data.usage?.completion_tokens
  if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string'
      || !choice.message.content.trim() || !Number.isSafeInteger(input) || input < 0
      || !Number.isSafeInteger(output) || output < 0) {
    throw new Error('DeepSeek did not return a complete answer and token accounting. No retry was made.')
  }
  return { text: choice.message.content, input, output }
}

async function main() {
  const { values } = parseArgs({ options: { run: { type: 'boolean' }, heldout: { type: 'boolean' }, ablate: { type: 'boolean' },
    'max-usd': { type: 'string' }, details: { type: 'boolean' } } })
  const { cases, dataset, sha256 } = loadPilot({ heldout: values.heldout })
  const plan = await makePlan(cases, { ablate: values.ablate })
  const metadata = { dataset, sha256, model: MODEL,
    questions: cases.map((sample) => [sample.id, sample.questions.map((q) => q.category)]), plan,
    ...(values.heldout ? { selection: 'disjoint from archived pilot conversations' } : {}),
    ...(values.ablate ? { arms: ABLATION_ARMS,
      retrievalContextLimits: { maxBytes: ABLATION_BYTES, maxPassages: ABLATION_PASSAGES },
      dryPlanLimit: 'Simulated dreams have empty memory; live requests with stored entries can be larger.' } : {}),
  }
  if (!values.run) {
    console.log(JSON.stringify({ mode: 'offline-estimate', ...metadata }, null, 2))
    return
  }
  const key = process.env.DEEPSEEK_API_KEY?.trim()
  if (!key) throw new Error('DEEPSEEK_API_KEY is unavailable in the process environment.')
  const maxUsd = Number(values['max-usd'])
  if (!Number.isFinite(maxUsd) || maxUsd < plan.conservativeUsd) {
    throw new Error('Supply an explicit --max-usd at least as large as the offline conservative estimate.')
  }
  const complete = budgetedCompletion((request) => deepseekCompletion(key, request), maxUsd)
  const details = values.details ? [] : null
  const results = await evaluate(cases, complete, details, { ablate: values.ablate })
  console.log(JSON.stringify({ mode: 'live', ...metadata, maxUsd, scoring: 'normalized exact match + stemmed tokenF1', results, ...(details ? { details } : {}) }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
