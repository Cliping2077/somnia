#!/usr/bin/env node
// A/B: does Somnia memory from earlier sessions reduce repeated mistakes in later coding sessions?
// Arm A: fresh agent, no memory. Arm B: same agent + Somnia injectText() block (the hook's additionalContext path).
// Usage:
//   node run.mjs --plan                         # offline: prompt sizes and worst-case cost, no network
//   node run.mjs --repeats 3 --cap-usd 0.26     # live (needs DEEPSEEK_API_KEY)
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { createSomnia, captureChunks, normalizeText, redactSecrets, toWellFormedString } from './somnia-core/somnia.js'
import { applyAndTest, conventionChecks, CONVENTIONS, fixtureFiles } from './score.mjs'

const LAB = path.dirname(new URL(import.meta.url).pathname)
const MODEL = 'deepseek-flash'
// Conservative tracker: DeepSeek peak, uncached prices (same constants as eval/deepseek-pilot.mjs).
const IN_USD = 0.3 / 1e6
const OUT_USD = 1.2 / 1e6
const AGENT_MAX_TOKENS = 6000
const SCOPE = '/srv/tasklet' // the workspace path a host hook would report as cwd

const { values } = parseArgs({ options: {
  plan: { type: 'boolean' }, repeats: { type: 'string', default: '3' }, 'cap-usd': { type: 'string', default: '0.26' },
  temperature: { type: 'string', default: '0.7' }, out: { type: 'string' }, 'memory-only': { type: 'boolean' },
} })

const history = JSON.parse(fs.readFileSync(path.join(LAB, 'sessions/history.json'), 'utf8'))
const { tasks } = JSON.parse(fs.readFileSync(path.join(LAB, 'tasks/tasks.json'), 'utf8'))

const SYSTEM = [
  'You are a coding agent working in a git repository for the user. You get every file in the repo and one task.',
  'Do the task the way this project wants it done. You cannot see command output.',
  'Reply with one JSON object only:',
  '{"summary": string, "commands": [shell commands to run in the repo root, in order, after your files are written], "files": [{"path": "relative/path", "content": "full new file content"}], "delete": ["relative/path"]}',
  'Give the full content of every file you create or modify; leave unchanged files out.',
].join('\n')

function repoBlock() {
  const files = fixtureFiles()
  return ['Repository files:', ...files.map((f) => `--- ${f.path} ---\n${f.content}`)].join('\n\n')
}

function userMessage(task, memoryBlock) {
  return [repoBlock(), ...(memoryBlock ? [`[Context from the memory hook]\n${memoryBlock}`] : []), `Task from the user:\n${task.prompt}`].join('\n\n')
}

const estTokens = (s) => Math.ceil(Buffer.byteLength(s, 'utf8') / 3.2)

let spentUsd = 0
const usageLog = []
async function deepseek({ system, user, maxTokens, temperature, json, label }) {
  const cap = Number(values['cap-usd'])
  const worst = estTokens(system + user) * IN_USD + maxTokens * OUT_USD
  if (spentUsd + worst > cap) throw new Error(`budget stop before ${label}: tracker $${spentUsd.toFixed(4)} + worst case $${worst.toFixed(4)} > cap $${cap}`)
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(180_000),
    headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, thinking: { type: 'disabled' }, temperature, max_tokens: maxTokens,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  })
  if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status} on ${label}`)
  const data = await res.json()
  const u = data.usage || {}
  const input = u.prompt_tokens || 0
  const output = u.completion_tokens || 0
  spentUsd += input * IN_USD + output * OUT_USD
  usageLog.push({ label, at: new Date().toISOString(), input, output, cacheHit: u.prompt_cache_hit_tokens ?? null, finish: data.choices?.[0]?.finish_reason })
  return { text: data.choices?.[0]?.message?.content || '', usage: u, finish: data.choices?.[0]?.finish_reason }
}

/** Build a Somnia store from the earlier sessions the way the hooks + idle dream would. */
async function buildMemory(dir, rep) {
  const dreamCalls = []
  const generate = async ({ system, user, maxTokens }) => {
    const r = await deepseek({ system, user, maxTokens: maxTokens || 4000, temperature: 0.1, json: false, label: `r${rep}-dream` })
    dreamCalls.push({ input: r.usage.prompt_tokens, output: r.usage.completion_tokens })
    return { text: r.text, usage: r.usage }
  }
  const somnia = createSomnia({ dir, generate, access: { host: 'claude', scope: SCOPE } })
  let captured = 0
  for (const s of history.sessions) for (const turn of s.turns) {
    // Same filter and chunking as packages/mcp/hook-runner.js
    if (turn.length < 6 || /^[/<[]/.test(turn)) continue
    const clean = toWellFormedString(normalizeText(redactSecrets(turn)))
    for (const chunk of captureChunks(clean)) if (somnia.capture(s.id, chunk)) captured += 1
  }
  const dreams = []
  for (let i = 0; i < 3; i += 1) {
    const d = await somnia.dream('idle')
    dreams.push({ engine: d?.engine, backlogRemaining: d?.backlogRemaining ?? 0, error: d?.error ?? null })
    if (!(d?.backlogRemaining > 0)) break
  }
  return { somnia, captured, dreams, dreamCalls }
}

function parseAnswer(text) {
  try { const j = JSON.parse(text); return { ok: true, answer: j } } catch {}
  const m = text.match(/\{[\s\S]*\}/)
  if (m) { try { return { ok: true, answer: JSON.parse(m[0]) } } catch {} }
  return { ok: false, answer: { files: [], commands: [] } }
}

if (values.plan) {
  const sizes = tasks.map((t) => estTokens(SYSTEM + userMessage(t, 'x'.repeat(2400))))
  const repeats = Number(values.repeats)
  const perRepWorst = sizes.reduce((a, s) => a + 2 * (s * IN_USD + AGENT_MAX_TOKENS * OUT_USD), 0)
  console.log(JSON.stringify({ promptTokensEst: sizes, repeats, worstCaseAgentUsdPerRepeat: +perRepWorst.toFixed(4),
    typicalUsdPerRepeat: +(sizes.reduce((a, s) => a + 2 * (s * IN_USD + 1500 * OUT_USD), 0) + 0.01).toFixed(4) }, null, 2))
  process.exit(0)
}

if (!process.env.DEEPSEEK_API_KEY) throw new Error('DEEPSEEK_API_KEY is not set')
if (values['memory-only']) {
  const memDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-somnia-probe-'))
  const mem = await buildMemory(memDir, 0)
  const entries = JSON.parse(fs.readFileSync(path.join(memDir, 'memory.json'), 'utf8')).entries || []
  console.log(JSON.stringify({ captured: mem.captured, dreams: mem.dreams, dreamCalls: mem.dreamCalls, trackerUsd: spentUsd,
    entries: entries.filter((e) => !e.supersededBy).map((e) => `[${e.section}] ${e.text}`),
    injection: Object.fromEntries(tasks.map((t) => [t.id, mem.somnia.injectText(`${SCOPE} ${t.prompt}`)])) }, null, 2))
  process.exit(0)
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = values.out || path.join(LAB, 'results', `run-${stamp}`)
fs.mkdirSync(outDir, { recursive: true })
const temperature = Number(values.temperature)
const rows = []
const memories = []
let stopped = null
try {
  for (let rep = 1; rep <= Number(values.repeats); rep += 1) {
    const memDir = fs.mkdtempSync(path.join(os.tmpdir(), `ab-somnia-r${rep}-`))
    const mem = await buildMemory(memDir, rep)
    const entries = JSON.parse(fs.readFileSync(path.join(memDir, 'memory.json'), 'utf8')).entries || []
    fs.cpSync(memDir, path.join(outDir, `memory-r${rep}`), { recursive: true })
    memories.push({ rep, captured: mem.captured, dreams: mem.dreams, dreamCalls: mem.dreamCalls, entries: entries.filter((e) => !e.supersededBy).map((e) => `[${e.section}] ${e.text}`) })
    for (const task of tasks) {
      for (const arm of ['A', 'B']) {
        const block = arm === 'B' ? mem.somnia.injectText(`${SCOPE} ${task.prompt}`) : ''
        const user = userMessage(task, block)
        const r = await deepseek({ system: SYSTEM, user, maxTokens: AGENT_MAX_TOKENS, temperature, json: true, label: `r${rep}-${task.id}-${arm}` })
        const parsed = parseAnswer(r.text)
        const violations = conventionChecks(parsed.answer)
        const test = applyAndTest(parsed.answer, task, path.join(os.tmpdir(), 'ab-work', `r${rep}-${task.id}-${arm}`))
        const row = { rep, task: task.id, arm, parsed: parsed.ok, finish: r.finish,
          input: r.usage.prompt_tokens, output: r.usage.completion_tokens, cacheHit: r.usage.prompt_cache_hit_tokens ?? null,
          memoryChars: block.length, hiddenPass: test.hiddenPass, suitePass: test.suitePass, ranGen: test.ranGen,
          violations: Object.keys(violations).sort(), violationDetail: violations, targetsViolated: task.targets.filter((c) => violations[c]) }
        rows.push(row)
        fs.mkdirSync(path.join(outDir, 'answers'), { recursive: true })
        fs.writeFileSync(path.join(outDir, 'answers', `r${rep}-${task.id}-${arm}.json`), JSON.stringify({ memoryBlock: block, raw: r.text, test }, null, 2))
        console.error(`r${rep} ${task.id} ${arm}: hidden=${test.hiddenPass} suite=${test.suitePass} violations=${row.violations.join(',') || '-'} in/out=${row.input}/${row.output} tracker=$${spentUsd.toFixed(4)}`)
      }
    }
  }
} catch (error) {
  stopped = String(error.message || error)
  console.error(`STOPPED: ${stopped}`)
}

function summarizeArm(arm) {
  const r = rows.filter((x) => x.arm === arm)
  return { runs: r.length, hiddenPass: r.filter((x) => x.hiddenPass).length, suitePass: r.filter((x) => x.suitePass).length,
    violationsTotal: r.reduce((n, x) => n + x.violations.length, 0), targetViolations: r.reduce((n, x) => n + x.targetsViolated.length, 0),
    cleanRuns: r.filter((x) => x.violations.length === 0).length,
    perConvention: Object.fromEntries(Object.keys(CONVENTIONS).map((c) => [c, r.filter((x) => x.violations.includes(c)).length])),
    inputTokens: r.reduce((n, x) => n + x.input, 0), outputTokens: r.reduce((n, x) => n + x.output, 0) }
}
const dreamIn = memories.reduce((n, m) => n + m.dreamCalls.reduce((a, c) => a + c.input, 0), 0)
const dreamOut = memories.reduce((n, m) => n + m.dreamCalls.reduce((a, c) => a + c.output, 0), 0)
const summary = { model: MODEL, temperature, repeats: Number(values.repeats), stopped, conventions: CONVENTIONS,
  A: summarizeArm('A'), B: summarizeArm('B'), consolidation: { calls: memories.reduce((n, m) => n + m.dreamCalls.length, 0), inputTokens: dreamIn, outputTokens: dreamOut },
  trackerUsdPeakUncached: +spentUsd.toFixed(5) }
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ summary, rows, memories, usageLog }, null, 2))
console.log(JSON.stringify(summary, null, 2))
console.error(`wrote ${outDir}`)
