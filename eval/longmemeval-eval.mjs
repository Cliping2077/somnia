import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createSomnia } from '../packages/core/src/somnia.js'

const file = new URL('./longmemeval_s.json', import.meta.url)
const data = JSON.parse(fs.readFileSync(file, 'utf8'))
const limit = Number(process.argv[2] || 100)
const k = Number(process.argv[3] || 10)
const instances = Array.isArray(data) ? data.slice(0, limit) : []

const perType = new Map()
let total = 0
let hit = 0
let stored = 0
let rejected = 0

/** Split text into pieces of at most `size` characters, preferring whitespace boundaries. */
export function splitTurn(text, size = 550) {
  const value = String(text || '').replace(/\s+/g, ' ').trim()
  const pieces = []
  let rest = value
  while (rest.length > size) {
    let cut = rest.lastIndexOf(' ', size)
    if (cut < size * 0.6) cut = size
    pieces.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest.length > 0) pieces.push(rest)
  return pieces
}

for (const instance of instances) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-lme-'))
  const somnia = createSomnia({ dir })
  const sessionIds = Array.isArray(instance.haystack_session_ids) ? instance.haystack_session_ids : []
  const sessions = Array.isArray(instance.haystack_sessions) ? instance.haystack_sessions : []
  for (let index = 0; index < sessions.length; index += 1) {
    const sessionId = String(sessionIds[index] ?? index)
    const turns = Array.isArray(sessions[index]) ? sessions[index] : []
    for (const turn of turns) {
      if (!turn || typeof turn.content !== 'string') continue
      // Keep the whole turn: long turns are stored as consecutive <=550-character pieces in the same session
      // (capture rejects anything over 600 characters, so the old slice silently dropped most long turns).
      for (const piece of splitTurn(`${turn.role || 'user'}: ${turn.content}`)) {
        if (somnia.capture(sessionId, piece)) stored += 1
        else rejected += 1
      }
    }
  }
  const result = somnia.retrieve(instance.question || '', k)
  const retrievedSessions = new Set(result.episodes.map((episode) => episode.session))
  const gold = new Set((Array.isArray(instance.answer_session_ids) ? instance.answer_session_ids : []).map(String))
  let found = false
  for (const id of retrievedSessions) if (gold.has(id)) { found = true; break }
  const type = instance.question_type || 'unknown'
  const stat = perType.get(type) || { n: 0, hit: 0 }
  stat.n += 1
  if (found) stat.hit += 1
  perType.set(type, stat)
  total += 1
  if (found) hit += 1
  fs.rmSync(dir, { recursive: true, force: true })
}

const byType = {}
for (const [type, stat] of perType) byType[type] = { n: stat.n, hitRate: +(stat.hit / stat.n).toFixed(4) }
console.log(JSON.stringify({
  instances: total,
  k,
  sessionRecall: +(hit / Math.max(1, total)).toFixed(4),
  storedPieces: stored,
  rejectedPieces: rejected,
  byType,
}, null, 2))
