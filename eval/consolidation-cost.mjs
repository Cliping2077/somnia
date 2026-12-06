// Dry-run consolidation cost on LoCoMo conversations. No network: a local stand-in model returns
// quote-backed `add` ops (at most 20 per call, like the real limit), so the store grows as it would.
// It records every prompt Somnia would send and reports characters and estimated tokens per call.
//   node eval/consolidation-cost.mjs --split dev [--core path/to/somnia.js]
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { split: { type: 'string', default: 'dev' }, core: { type: 'string' }, every: { type: 'string', default: '60' } } })
const SPLITS = { dev: ['conv-26', 'conv-43', 'conv-50'], heldout: ['conv-41', 'conv-42', 'conv-44'] }
const corePath = resolve(values.core || new URL('../packages/core/src/somnia.js', import.meta.url).pathname)
const { createSomnia } = await import(pathToFileURL(corePath).href)
const { similar } = await import(pathToFileURL(resolve(corePath, '../consolidate.js')).href)
const store = { before: [] }
// Rough token estimate for English JSON prompts (calibrated against DeepSeek usage in the report).
const CHARS_PER_TOKEN = 3.6
const raw = readFileSync(new URL('./locomo10.json', import.meta.url))
const samples = JSON.parse(raw).filter((s) => SPLITS[values.split].includes(s.sample_id))

function standIn(record) {
  return async ({ system, user }) => {
    const input = JSON.parse(user)
    // Coverage: stored entries that closely resemble an excerpt in this batch (likely duplicates or updates).
    const shown = new Set(input.existing.map((e) => e.id))
    const fresh = input.episodes.filter((e) => !e.replayed)
    const related = store.before.filter((entry) => entry.section !== 'hypotheses' && fresh.some((e) => similar(entry.text.replace(/^\w+:\s*/, ''), e.text.replace(/^.*?\b[A-Z][a-z]+:\s*/, '').slice(0, 160)) >= 0.6))
    record.push({ related: related.length, relatedShown: related.filter((entry) => shown.has(entry.id)).length, systemChars: system.length, userChars: user.length, existing: input.existing.length,
      existingChars: JSON.stringify(input.existing).length, episodes: input.episodes.length, episodeChars: JSON.stringify(input.episodes).length })
    const ops = []
    for (const episode of input.episodes.filter((e) => !e.replayed)) {
      if (ops.length >= 20) break
      const body = episode.text.replace(/^.*?\b([A-Z][a-z]+):\s*/, '')
      const speaker = (episode.text.match(/\b([A-Z][a-z]+):/) || [])[1] || 'User'
      if (body.length < 40) continue
      const quote = body.slice(0, Math.min(80, body.length))
      const words = [...new Set(body.toLowerCase().match(/[a-z]{6,}/g) || [])].slice(0, 3)
      ops.push({ op: 'add', section: 'notes', text: `${speaker}: ${body.slice(0, 160)}`, scope: { object: speaker, situation: 'in conversation' },
        cues: words, episodes: [episode.id], quote, confidence: 0.7, subject: `${speaker.toLowerCase()}_${words[0] || 'note'}` })
    }
    return { text: JSON.stringify({ ops }) }
  }
}

const every = Number(values.every)
const perConversation = []
for (const sample of samples) {
  const c = sample.conversation
  const turns = Object.keys(c).filter((k) => /^session_\d+$/.test(k)).sort((a, b) => a.slice(8) - b.slice(8))
    .flatMap((s) => c[s].filter((t) => t.text?.trim()).map((t) => ({ session: s, text: `${c[s + '_date_time']} ${t.speaker}: ${t.text}` })))
  const dir = mkdtempSync(join(tmpdir(), 'somnia-cost-'))
  const calls = []
  let clock = Date.UTC(2024, 0, 1)
  const somnia = createSomnia({ dir, now: () => clock++, generate: standIn(calls) })
  for (let i = 0; i < turns.length; i += 1) {
    somnia.capture(turns[i].session, turns[i].text, { id: `turn-${i}` })
    if ((i + 1) % every === 0 || i === turns.length - 1) {
      store.before = await somnia.action({ action: 'list' })
      let result = await somnia.dream()
      // Drain any backlog the batch cap left behind, as idle consolidation would.
      for (let guard = 0; guard < 5 && result.backlogRemaining > 0; guard += 1) { store.before = await somnia.action({ action: 'list' }); result = await somnia.dream() }
    }
  }
  const entries = (await somnia.action({ action: 'list' })).length
  rmSync(dir, { recursive: true, force: true })
  perConversation.push({ id: sample.sample_id, turns: turns.length, calls, entries })
}
const all = perConversation.flatMap((p) => p.calls)
const sum = (key) => all.reduce((s, c) => s + c[key], 0)
const tokens = (chars) => Math.round(chars / CHARS_PER_TOKEN)
const total = sum('systemChars') + sum('userChars')
console.log(JSON.stringify({
  core: corePath, split: values.split, consolidationEvery: every, calls: all.length,
  finalEntries: perConversation.map((p) => `${p.id}:${p.entries}`),
  inputCharsTotal: total, estInputTokensTotal: tokens(total), estInputTokensPerCall: tokens(total / all.length),
  perCall: { systemChars: Math.round(sum('systemChars') / all.length), existingEntries: +(sum('existing') / all.length).toFixed(1),
    existingChars: Math.round(sum('existingChars') / all.length), episodes: +(sum('episodes') / all.length).toFixed(1), episodeChars: Math.round(sum('episodeChars') / all.length) },
  relatedEntriesShown: `${sum('related') ? (100 * sum('relatedShown') / sum('related')).toFixed(1) : 'n/a'}% (${sum('relatedShown')}/${sum('related')})`,
  maxCallEstTokens: tokens(Math.max(...all.map((c) => c.systemChars + c.userChars))),
}, null, 2))
