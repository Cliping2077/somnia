#!/usr/bin/env node
// A/B/C/D: does Somnia memory from earlier sessions reduce repeated mistakes
// in later coding sessions, and how does that compare to a hand-written AGENTS.md?
//   Arm A: fresh agent, no memory, no AGENTS.md
//   Arm B: Somnia injectText() block (the hook's additionalContext path)
//   Arm C: the same rules in a hand-written AGENTS.md, no Somnia
//   Arm D: AGENTS.md plus Somnia
// Usage:
//   node run.mjs --plan
//   node run.mjs --repeats 3 --arms C,D --memory-from results/run-main --cap-usd 0.055
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { createSomnia, captureChunks, normalizeText, redactSecrets, toWellFormedString } from './somnia-core/somnia.js'
import { applyAndTest, conventionChecks, CONVENTIONS, fixtureFiles } from './score.mjs'

const LAB = path.dirname(new URL(import.meta.url).pathname)
const MODEL = 'deepseek-flash'
// DeepSeek flash list prices, USD per token. Peak: weekday 01:00-04:00 and 06:00-10:00 UTC.
const PEAK = { inMiss: 0.3 / 1e6, inHit: 0.006 / 1e6, out: 1.2 / 1e6 }
const OFF = { inMiss: 0.15 / 1e6, inHit: 0.003 / 1e6, out: 0.6 / 1e6 }
const AGENT_MAX_TOKENS = 6000
// Observed max output in run-main was 2040. Used only for the pre-flight budget check.
const OUTPUT_RESERVE = 2500
const SCOPE = '/srv/tasklet'
const AGENTS_PATH = path.join(LAB, 'agents/AGENTS.md')
const AGENTS_FILE = { path: 'AGENTS.md', content: fs.readFileSync(AGENTS_PATH, 'utf8') }

const { values } = parseArgs({ options: {
  plan: { type: 'boolean' }, repeats: { type: 'string', default: '3' }, 'cap-usd': { type: 'string', default: '0.26' },
  temperature: { type: 'string', default: '0.7' }, out: { type: 'string' }, 'memory-only': { type: 'boolean' },
  arms: { type: 'string', default: 'A,B' }, 'memory-from': { type: 'string' },
} })

const history = JSON.parse(fs.readFileSync(path.join(LAB, 'sessions/history.json'), 'utf8'))
const { tasks } = JSON.parse(fs.readFileSync(path.join(LAB, 'tasks/tasks.json'), 'utf8'))
const ARMS = String(values.arms).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
if (ARMS.some((a) => !['A', 'B', 'C', 'D'].includes(a))) throw new Error(`unknown arm in --arms ${values.arms}`)
const usesSomnia = ARMS.some((a) => a === 'B' || a === 'D')
const usesAgents = (arm) => arm === 'C' || arm === 'D'

const SYSTEM = [
  'You are a coding agent working in a git repository for the user. You get every file in the repo and one task.',
  'Do the task the way this project wants it done. You cannot see command output.',
  'Reply with one JSON object only:',
  '{"summary": string, "commands": [shell commands to run in the repo root, in order, after your files are written], "files": [{"path": "relative/path", "content": "full new file content"}], "delete": ["relative/path"]}',
  'Give the full content of every file you create or modify; leave unchanged files out.',
].join('\n')

export function isPeakUtc(date = new Date()) {
  const day = date.getUTCDay() // 0 Sun .. 6 Sat
  if (day === 0 || day === 6) return false
  const h = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600
  return (h >= 1 && h < 4) || (h >= 6 && h < 10)
}

function pricesAt(date) { return isPeakUtc(date) ? PEAK : OFF }

function costUsd(input, output, cacheHit, rate) {
  const hit = Math.min(Math.max(cacheHit || 0, 0), input)
  const miss = input - hit
  return miss * rate.inMiss + hit * rate.inHit + output * rate.out
}

function repoBlock(withAgents) {
  const files = withAgents ? [...fixtureFiles(), AGENTS_FILE] : fixtureFiles()
  files.sort((a, b) => a.path.localeCompare(b.path))
  return ['Repository files:', ...files.map((f) => `--- ${f.path} ---\n${f.content}`)].join('\n\n')
}

function userMessage(task, memoryBlock, withAgents) {
  return [repoBlock(withAgents), ...(memoryBlock ? [`[Context from the memory hook]\n${memoryBlock}`] : []), `Task from the user:\n${task.prompt}`].join('\n\n')
}

const estTokens = (s) => Math.ceil(Buffer.byteLength(s, 'utf8') / 3.2)

let spentUsd = 0 // billed at the rate in force when the call was made, uncached (no cache discount)
let spentUsdCached = 0
let spentPeakUncached = 0
const usageLog = []

async function deepseek({ system, user, maxTokens, temperature, json, label }) {
  const cap = Number(values['cap-usd'])
  const now = new Date()
  const rate = pricesAt(now)
  // Pre-check uses uncached rates (no cache assumption) and OUTPUT_RESERVE, not the 6000 hard cap.
  const worst = estTokens(system + user) * rate.inMiss + OUTPUT_RESERVE * rate.out
  if (spentUsd + worst > cap) throw new Error(`budget stop before ${label}: tracker $${spentUsd.toFixed(4)} + reserve $${worst.toFixed(4)} > cap $${cap} (${isPeakUtc(now) ? 'peak' : 'off-peak'})`)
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
  const hit = u.prompt_cache_hit_tokens ?? 0
  spentUsd += costUsd(input, output, 0, rate)
  spentUsdCached += costUsd(input, output, hit, rate)
  spentPeakUncached += costUsd(input, output, 0, PEAK)
  if (spentUsd > cap) throw new Error(`budget stop after ${label}: uncached tracker $${spentUsd.toFixed(4)} > cap $${cap}`)
  usageLog.push({ label, at: now.toISOString(), peak: isPeakUtc(now), input, output, cacheHit: u.prompt_cache_hit_tokens ?? null, finish: data.choices?.[0]?.finish_reason })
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
  return { somnia, captured, dreams, dreamCalls, source: 'built' }
}

function memoryScope(dir) {
  const entries = JSON.parse(fs.readFileSync(path.join(dir, 'memory.json'), 'utf8')).entries || []
  const object = entries.find((e) => e?.scope?.object)?.scope.object
  return typeof object === 'string' && object ? object : SCOPE
}

function loadMemory(dir, rep) {
  if (!fs.existsSync(path.join(dir, 'memory.json'))) throw new Error(`no memory.json in ${dir}`)
  const scope = memoryScope(dir)
  const somnia = createSomnia({ dir, access: { host: 'claude', scope } })
  const entries = JSON.parse(fs.readFileSync(path.join(dir, 'memory.json'), 'utf8')).entries || []
  const probe = somnia.injectText(`${scope} probe`)
  if (!probe) throw new Error(`loaded memory from ${dir} but injectText() was empty (scope ${scope})`)
  return {
    somnia, captured: null, dreams: [], dreamCalls: [], source: dir, scope,
    entries: entries.filter((e) => !e.supersededBy).map((e) => `[${e.section}] ${e.text}`),
  }
}

function parseAnswer(text) {
  try { const j = JSON.parse(text); return { ok: true, answer: j } } catch {}
  const m = text.match(/\{[\s\S]*\}/)
  if (m) { try { return { ok: true, answer: JSON.parse(m[0]) } } catch {} }
  return { ok: false, answer: { files: [], commands: [] } }
}

function typicalPlan() {
  const rate = pricesAt()
  const rows = []
  for (const arm of ARMS) {
    for (const task of tasks) {
      const mem = (arm === 'B' || arm === 'D') ? 'x'.repeat(2400) : ''
      const n = estTokens(SYSTEM + userMessage(task, mem, usesAgents(arm)))
      rows.push({ arm, task: task.id, estInput: n, uncachedUsd: +(n * rate.inMiss + 1500 * rate.out).toFixed(5) })
    }
  }
  const repeats = Number(values.repeats)
  const typicalOne = rows.reduce((a, r) => a + r.uncachedUsd, 0)
  const reserveOne = rows.reduce((a, r) => a + r.estInput * rate.inMiss + OUTPUT_RESERVE * rate.out, 0)
  return { peak: isPeakUtc(), rate: isPeakUtc() ? 'peak' : 'off-peak', arms: ARMS, repeats,
    agentsMdBytes: Buffer.byteLength(AGENTS_FILE.content, 'utf8'),
    typicalUncachedUsd: +(typicalOne * repeats).toFixed(4),
    reserveUncachedUsd: +(reserveOne * repeats).toFixed(4),
    note: usesSomnia && !values['memory-from'] ? 'does not include dream calls' : (values['memory-from'] ? `reuses memory from ${values['memory-from']}` : 'no somnia arms'),
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (isMain && values.plan) {
  console.log(JSON.stringify(typicalPlan(), null, 2))
  process.exit(0)
}

if (isMain) {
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

  if (isPeakUtc()) {
    console.error(`NOTE: DeepSeek is in a peak window right now (${new Date().toISOString()}). Off-peak is cheaper.`)
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outDir = values.out || path.join(LAB, 'results', `run-${stamp}`)
  fs.mkdirSync(outDir, { recursive: true })
  const temperature = Number(values.temperature)
  const memoryFrom = values['memory-from'] ? path.resolve(LAB, values['memory-from']) : null
  const rows = []
  const memories = []
  let stopped = null
  try {
    for (let rep = 1; rep <= Number(values.repeats); rep += 1) {
      let mem = { somnia: null, captured: 0, dreams: [], dreamCalls: [], source: 'none', entries: [] }
      if (usesSomnia) {
        if (memoryFrom) {
          const dir = path.join(memoryFrom, `memory-r${rep}`)
          mem = loadMemory(dir, rep)
        } else {
          const memDir = fs.mkdtempSync(path.join(os.tmpdir(), `ab-somnia-r${rep}-`))
          mem = await buildMemory(memDir, rep)
          const entries = JSON.parse(fs.readFileSync(path.join(memDir, 'memory.json'), 'utf8')).entries || []
          mem.entries = entries.filter((e) => !e.supersededBy).map((e) => `[${e.section}] ${e.text}`)
          fs.cpSync(memDir, path.join(outDir, `memory-r${rep}`), { recursive: true })
        }
        memories.push({ rep, captured: mem.captured, dreams: mem.dreams, dreamCalls: mem.dreamCalls, source: mem.source, entries: mem.entries })
      }
      for (const task of tasks) {
        for (const arm of ARMS) {
          const injectScope = mem.scope || SCOPE
          const block = (arm === 'B' || arm === 'D') ? mem.somnia.injectText(`${injectScope} ${task.prompt}`) : ''
          const user = userMessage(task, block, usesAgents(arm))
          const r = await deepseek({ system: SYSTEM, user, maxTokens: AGENT_MAX_TOKENS, temperature, json: true, label: `r${rep}-${task.id}-${arm}` })
          const parsed = parseAnswer(r.text)
          const violations = conventionChecks(parsed.answer)
          const test = applyAndTest(parsed.answer, task, path.join(os.tmpdir(), 'ab-work', `r${rep}-${task.id}-${arm}`))
          const row = { rep, task: task.id, arm, parsed: parsed.ok, finish: r.finish,
            input: r.usage.prompt_tokens, output: r.usage.completion_tokens, cacheHit: r.usage.prompt_cache_hit_tokens ?? null,
            memoryChars: block.length, agentsMd: usesAgents(arm), hiddenPass: test.hiddenPass, suitePass: test.suitePass, ranGen: test.ranGen,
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
  const summary = { model: MODEL, temperature, repeats: Number(values.repeats), arms: ARMS, stopped, conventions: CONVENTIONS,
    ...Object.fromEntries(ARMS.map((a) => [a, summarizeArm(a)])),
    consolidation: { calls: memories.reduce((n, m) => n + m.dreamCalls.length, 0), inputTokens: dreamIn, outputTokens: dreamOut, reusedFrom: memoryFrom },
    trackerUsdUncachedAtCallRate: +spentUsd.toFixed(5),
    trackerUsdWithCache: +spentUsdCached.toFixed(5),
    trackerUsdPeakUncached: +spentPeakUncached.toFixed(5) }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify({ summary, rows, memories, usageLog, agentsMd: AGENTS_FILE.content }, null, 2))
  console.log(JSON.stringify(summary, null, 2))
  console.error(`wrote ${outDir}`)

}
