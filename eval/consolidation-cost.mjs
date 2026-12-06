// Offline consolidation cost on the LoCoMo pilot conversations. No network and no API key.
// A local stand-in model returns quote-backed `add` ops (up to the op limit in the system prompt), so the
// store grows roughly as it would. Every request Somnia would send is recorded and split into parts:
// instructions (system prompt), existing memories, new excerpts, replayed older excerpts, and the rest.
//   node eval/consolidation-cost.mjs [--split heldout|dev] [--schedule pilot|sessions] [--core path/to/somnia.js]
//                                    [--every 60] [--tokenizer path/to/module.mjs exporting count(text)]
// --schedule pilot: a manual consolidation every --every captured turns (the DeepSeek pilot's schedule).
// --schedule sessions: an idle consolidation after each conversation session, then one manual run at the end.
// Without --tokenizer, tokens are estimated as characters / 3.6.
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { loadPilot } from './deepseek-pilot.mjs'

const { values } = parseArgs({ options: { split: { type: 'string', default: 'heldout' }, core: { type: 'string' },
  schedule: { type: 'string', default: 'pilot' }, every: { type: 'string', default: '60' }, tokenizer: { type: 'string' }, json: { type: 'boolean' } } })
const corePath = resolve(values.core || new URL('../packages/core/src/somnia.js', import.meta.url).pathname)
const { createSomnia } = await import(pathToFileURL(corePath).href)
const { similar } = await import(pathToFileURL(resolve(corePath, '../consolidate.js')).href)
const store = { before: [] }
const count = values.tokenizer ? (await import(pathToFileURL(resolve(values.tokenizer)).href)).count : (text) => Math.round(String(text).length / 3.6)
const { cases } = loadPilot({ heldout: values.split === 'heldout' })
const data = JSON.parse(readFileSync(new URL('./locomo10.json', import.meta.url)))

function standIn(calls, sentIds) {
  return async ({ system, user }) => {
    const input = JSON.parse(user)
    const episodes = Array.isArray(input.episodes) ? input.episodes : []
    const fresh = episodes.filter((e) => !e.replayed)
    const replayed = episodes.filter((e) => e.replayed)
    for (const e of fresh) sentIds.add(String(e.id))
    // Coverage: stored memories that closely resemble a new excerpt (likely duplicates or updates) and whether the model saw them.
    const shownTexts = new Set((input.existing ?? []).map((e) => String(e.text)))
    const bodyOf = (t) => String(t).replace(/^.*?\b[A-Z][a-z]+:\s*/, '').slice(0, 160)
    const related = store.before.filter((entry) => entry.section !== 'hypotheses' && fresh.some((e) => similar(entry.text.replace(/^\w+:\s*/, ''), bodyOf(e.text)) >= 0.6))
    const parts = {
      system: count(system),
      existing: count(JSON.stringify(input.existing ?? [])),
      fresh: count(JSON.stringify(fresh)),
      replayed: count(JSON.stringify(replayed)),
      total: count(system) + count(user),
    }
    parts.other = parts.total - parts.system - parts.existing - parts.fresh - parts.replayed
    const limit = Number((system.match(/at most (\d+) ops/i) || [])[1]) || 20
    const ops = []
    for (const episode of fresh) {
      if (ops.length >= limit) break
      const text = String(episode.text)
      const body = text.replace(/^.*?\b([A-Z][a-z]+):\s*/, '')
      const speaker = (text.match(/\b([A-Z][a-z]+):/) || [])[1] || 'User'
      if (body.length < 40) continue
      const words = [...new Set(body.toLowerCase().match(/[a-z]{6,}/g) || [])].slice(0, 3)
      ops.push({ op: 'add', section: 'notes', text: `${speaker}: ${body.slice(0, 160)}`, scope: { object: speaker, situation: 'in conversation' },
        cues: words, episodes: [episode.id], quote: body.slice(0, Math.min(80, body.length)), confidence: 0.7, subject: `${speaker.toLowerCase()}_${words[0] || 'note'}` })
    }
    const output = JSON.stringify({ ops })
    calls.push({ ...parts, related: related.length, relatedShown: related.filter((entry) => shownTexts.has(String(entry.text).slice(0, 200))).length, existingEntries: (input.existing ?? []).length, freshEpisodes: fresh.length, replayedEpisodes: replayed.length, standInOutput: count(output) })
    return { text: output }
  }
}

const perConversation = []
for (const sample of cases) {
  const dir = mkdtempSync(join(tmpdir(), 'somnia-cost-'))
  const calls = []
  const sentIds = new Set()
  let clock = Date.UTC(2024, 0, 1)
  const somnia = createSomnia({ dir, now: () => clock++, generate: standIn(calls, sentIds) })
  const every = Number(values.every)
  for (let i = 0; i < sample.turns.length; i += 1) {
    const turn = sample.turns[i]
    somnia.capture(turn.session, turn.text, { id: turn.id })
    const last = i === sample.turns.length - 1
    const sessionEnd = last || sample.turns[i + 1].session !== turn.session
    if (values.schedule === 'sessions' ? sessionEnd : ((i + 1) % every === 0 || last)) {
      // Sessions schedule: an hour of idle time passes between sessions.
      if (values.schedule === 'sessions') clock += 3_600_000
      store.before = await somnia.action({ action: 'list', limit: 1000 })
      let result = await somnia.dream(values.schedule === 'sessions' && !last ? 'idle' : 'manual')
      for (let guard = 0; last && guard < 20 && result.backlogRemaining > 0; guard += 1) { store.before = await somnia.action({ action: 'list', limit: 1000 }); result = await somnia.dream('manual') }
    }
  }
  const entries = (await somnia.action({ action: 'list', limit: 1000 })).length
  rmSync(dir, { recursive: true, force: true })
  // Gold evidence: excerpts that LoCoMo cites for any question about this conversation.
  const qa = data.find((s) => String(s.sample_id) === sample.id).qa
  const evidence = new Set(qa.flatMap((q) => q.evidence || []).map(String))
  const sentEvidence = [...evidence].filter((id) => sentIds.has(id) || [...sentIds].some((s) => s.startsWith(`${id}-`))).length
  perConversation.push({ id: sample.id, turns: sample.turns.length, calls, entries, evidence: evidence.size, sentEvidence, sentTurns: sentIds.size })
}

const all = perConversation.flatMap((p) => p.calls)
const sum = (key) => all.reduce((s, c) => s + c[key], 0)
const report = {
  core: corePath, split: values.split, schedule: values.schedule, ...(values.schedule === 'pilot' ? { every: Number(values.every) } : {}),
  tokenizer: values.tokenizer ? 'module' : 'chars/3.6', calls: all.length,
  inputTokens: sum('total'), inputTokensPerCall: Math.round(sum('total') / all.length),
  parts: Object.fromEntries(['system', 'existing', 'fresh', 'replayed', 'other'].map((k) => [k, { tokens: sum(k), share: +(sum(k) / sum('total')).toFixed(3) }])),
  standInOutputTokens: sum('standInOutput'),
  perCallAverages: { existingEntries: +(sum('existingEntries') / all.length).toFixed(1), freshEpisodes: +(sum('freshEpisodes') / all.length).toFixed(1), replayedEpisodes: +(sum('replayedEpisodes') / all.length).toFixed(1) },
  relatedMemoriesShown: `${sum('related') ? (100 * sum('relatedShown') / sum('related')).toFixed(1) : 'n/a'}% (${sum('relatedShown')}/${sum('related')})`,
  turnsSentToModel: `${perConversation.reduce((s, p) => s + p.sentTurns, 0)}/${perConversation.reduce((s, p) => s + p.turns, 0)}`,
  goldEvidenceSentToModel: `${perConversation.reduce((s, p) => s + p.sentEvidence, 0)}/${perConversation.reduce((s, p) => s + p.evidence, 0)}`,
  finalEntries: perConversation.map((p) => `${p.id}:${p.entries}`),
}
console.log(JSON.stringify(report, null, values.json ? 0 : 2))
