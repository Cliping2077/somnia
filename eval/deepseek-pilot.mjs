#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createSomnia, redactSecrets } from '../packages/core/src/somnia.js'

const MODEL = 'deepseek-flash'
const DATASET = 'snap-research/locomo@3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376'
const BLOB = 'd95b872480b413d935821fdc3c84f8a8f5f29e73'
const MAX_MEMORY_BYTES = 8_000
const ARMS = ['noMemory', 'appendOnly', 'somnia']
const ANSWER_SYSTEM = 'Answer briefly using the supplied conversation information. Return only the answer. If the information is insufficient, return Unknown.'

// DeepSeek Flash peak, uncached. The estimate ignores potential cache discounts.
const inputUsdPerMillion = 0.3
const outputUsdPerMillion = 1.2
const cost = (input, output) => (input * inputUsdPerMillion + output * outputUsdPerMillion) / 1_000_000
const inputBytes = ({ system, user }) => Buffer.byteLength(system) + Buffer.byteLength(user)
const upperInput = (request) => inputBytes(request) + 256
const upperCost = (request) => cost(upperInput(request), request.maxTokens)

function loadPilot() {
  const raw = readFileSync(new URL('./locomo10.json', import.meta.url))
  const receivedBlob = createHash('sha1').update(`blob ${raw.length}\0`).update(raw).digest('hex')
  if (receivedBlob !== BLOB) throw new Error('LoCoMo file does not match the pinned author revision.')
  const data = JSON.parse(raw)
  if (!Array.isArray(data) || data.length !== 10) throw new Error('Unexpected LoCoMo corpus shape.')

  const cases = [0, 4, 9].map((index) => {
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
        return pieces.map((piece, chunk) => ({
          session,
          id: `${session}-${turnIndex}-${chunk}`,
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

async function withSomnia(sample, complete, observe) {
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
    for (const turn of sample.turns) {
      if (!somnia.capture(turn.session, turn.text, { id: turn.id })) throw new Error('A benchmark turn was not captured.')
    }
    const dream = await somnia.dream()
    if (originalError) throw originalError
    if (dream.engine !== 'model') throw new Error('Somnia model consolidation did not complete; no results reported.')
    return await observe(somnia)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function contexts(sample, somnia, question) {
  const curated = somnia.injectText(question.text)
  const evidence = somnia.retrieve(question.text, 10).episodes.map((episode) => episode.text)
  const packed = []
  let bytes = 0
  for (const line of [curated, ...evidence].filter(Boolean)) {
    const size = Buffer.byteLength(line) + 1
    if (bytes + size > MAX_MEMORY_BYTES) break
    packed.push(line)
    bytes += size
  }
  return { noMemory: '', appendOnly: sample.turns.map((turn) => turn.text).join('\n'), somnia: packed.join('\n') }
}

export async function makePlan(cases) {
  const requests = []
  for (const sample of cases) {
    await withSomnia(sample, (request) => {
      requests.push(request)
      return { text: '{"ops":[]}' }
    }, (somnia) => {
      for (const question of sample.questions) {
        const example = contexts(sample, somnia, question)
        for (const arm of ARMS) requests.push(answerRequest(arm, question, example[arm]))
      }
    })
  }
  const sum = (fn) => requests.reduce((total, request) => total + fn(request), 0)
  const conservativeUsd = sum((request) => upperCost(request.arm === 'somnia' && request.kind === 'answer'
    ? { ...request, user: request.user + ' '.repeat(MAX_MEMORY_BYTES) } : request))
  return {
    conversations: cases.length,
    questions: cases.reduce((n, sample) => n + sample.questions.length, 0),
    requests: requests.length,
    consolidations: cases.length,
    estimatedUncachedUsd: sum((request) => cost(Math.ceil(inputBytes(request) / 4), request.maxTokens)),
    conservativeUsd,
  }
}

const normalize = (answer) => String(answer).normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\b(a|an|the)\b/g, ' ').replace(/\s+/g, ' ').trim()

export async function evaluate(cases, complete) {
  const usage = Object.fromEntries(ARMS.map((arm) => [arm, { questions: 0, correct: 0, input: 0, output: 0 }]))
  const consolidation = { input: 0, output: 0, calls: 0 }
  for (const sample of cases) {
    await withSomnia(sample, async (request) => {
      const result = await complete(request)
      consolidation.input += result.input
      consolidation.output += result.output
      consolidation.calls += 1
      return result
    }, async (somnia) => {
      for (const question of sample.questions) {
        const context = contexts(sample, somnia, question)
        for (const arm of ARMS) {
          const answer = await complete(answerRequest(arm, question, context[arm]))
          usage[arm].questions += 1
          usage[arm].correct += Number(normalize(answer.text) === normalize(question.answer))
          usage[arm].input += answer.input
          usage[arm].output += answer.output
        }
      }
    })
  }
  return Object.fromEntries(ARMS.map((arm) => {
    const { questions, correct, input, output } = usage[arm]
    const extra = arm === 'somnia' ? consolidation.input + consolidation.output : 0
    return [arm, { questions, correct, accuracy: correct / questions,
      answerInputTokens: input, answerOutputTokens: output, consolidationTokens: extra,
      consolidationCalls: arm === 'somnia' ? consolidation.calls : 0,
      averageAnswerTokens: (input + output) / questions,
      averageEndToEndTokens: (input + output + extra) / questions }]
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
  const { values } = parseArgs({ options: { run: { type: 'boolean' }, 'max-usd': { type: 'string' } } })
  const { cases, dataset, sha256 } = loadPilot()
  const plan = await makePlan(cases)
  const metadata = { dataset, sha256, model: MODEL, questions: cases.map((sample) => [sample.id, sample.questions.map((q) => q.category)]), plan }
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
  const results = await evaluate(cases, complete)
  console.log(JSON.stringify({ mode: 'live', ...metadata, maxUsd, scoring: 'normalized exact match', results }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1 })
}
