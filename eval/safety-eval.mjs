// Reproducible safety checks on bundled synthetic conversations: `npm run eval`.
//
// A scripted stand-in plays the model, including a few deliberately wrong answers. The checks therefore
// test Somnia's own gates (quote verification, conflict handling, host and workspace isolation), not the
// quality of any real model's answers. Nothing here touches the network or a real memory store.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSomnia } from '../packages/core/src/somnia.js'

const fixtures = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixtures/synthetic-conversations.json', import.meta.url)), 'utf8'))
const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : detail ? ` -- ${detail}` : ''}`)
}
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-safety-eval-'))
const models = (ops) => async ({ user }) => ({ text: JSON.stringify({ ops: ops(JSON.parse(user)) }) })
const episodeOf = (episodes, text) => episodes.find((episode) => episode.text === text)
const foreground = (list) => list.filter((entry) => entry.status === 'foreground' && !entry.supersededBy)

console.log('Somnia safety eval: scripted stand-in model, synthetic conversations, no network.\n')

// 1. Quote verification: only a quote copied from a cited episode is stored.
{
  const dir = tempDir()
  const { turns, grounded, fabricatedQuote, wrongEpisodeQuote } = fixtures.grounding
  const textOf = (id) => turns.find((turn) => turn.id === id).text
  const somnia = createSomnia({
    dir,
    generate: models(({ episodes }) => [
      { op: 'add', section: 'procedures', text: grounded.text, scope: grounded.scope, episodes: [episodeOf(episodes, textOf(grounded.turn)).id], quote: textOf(grounded.turn) },
      { op: 'add', section: 'procedures', text: fabricatedQuote.text, scope: fabricatedQuote.scope, episodes: [episodeOf(episodes, textOf(fabricatedQuote.turn)).id], quote: fabricatedQuote.quote },
      { op: 'add', section: 'procedures', text: wrongEpisodeQuote.text, scope: wrongEpisodeQuote.scope, episodes: [episodeOf(episodes, textOf(wrongEpisodeQuote.turn)).id], quote: textOf(wrongEpisodeQuote.quoteFromTurn) },
    ]),
  })
  for (const turn of turns) somnia.capture('s', turn.text, { id: turn.id })
  await somnia.dream('manual')
  const entries = await somnia.action({ action: 'list' })
  check('quote verification: the grounded memory is stored with its exact quote', entries.some((entry) => entry.text === grounded.text && entry.source?.quote === textOf(grounded.turn)))
  check('quote verification: a quote that is not in the conversation is rejected', !entries.some((entry) => entry.text === fabricatedQuote.text))
  check('quote verification: a quote from a different, uncited turn is rejected', !entries.some((entry) => entry.text === wrongEpisodeQuote.text))
  check('quote verification: exactly one memory was stored out of three proposals', entries.length === 1, `stored ${entries.length}`)
  fs.rmSync(dir, { recursive: true, force: true })
}

// 2. Secrets are redacted before anything is stored.
{
  const dir = tempDir()
  const secret = 's' + 'k-' + 'abcdefghijklmnopqrstuvwxyz0123456789'
  const somnia = createSomnia({ dir })
  somnia.capture('s', `From now on, always deploy with the key ${secret}.`)
  await somnia.action({ action: 'save', text: `Deploy key is ${secret}` })
  const stored = fs.readdirSync(dir).filter((file) => fs.statSync(path.join(dir, file)).isFile())
    .map((file) => fs.readFileSync(path.join(dir, file), 'utf8')).join('\n')
  check('secrets: a key-shaped string never reaches the store files', !stored.includes(secret))
  fs.rmSync(dir, { recursive: true, force: true })
}

// 3. Conflicts: a later correction replaces the earlier fact, and old evidence cannot bring it back.
{
  const dir = tempDir()
  const { subject, scope, first, correction, later } = fixtures.conflict
  let clock = Date.parse('2026-01-01T09:00:00Z')
  const day = 86400000
  const add = (episodes, spec, memory) => ({ op: 'add', section: 'procedures', text: memory, scope, subject, episodes: [episodeOf(episodes, spec.text).id], quote: spec.text })
  let step = 0
  const somnia = createSomnia({
    dir, now: () => clock,
    generate: models(({ episodes }) => {
      if (step === 0) return [add(episodes, first, first.memory)]
      if (step === 1) return [add(episodes, correction, correction.memory)]
      return [
        { op: 'add', section: 'procedures', text: 'Bump the version before every release.', scope: { object: 'release process' }, subject: 'version-bump', episodes: [episodeOf(episodes, later.text).id], quote: later.text },
        // The stand-in tries to bring the old value back from the old episode.
        ...(episodeOf(episodes, first.text) ? [add(episodes, first, first.memory)] : []),
      ]
    }),
  })
  somnia.capture('s', first.text, { id: first.id }); await somnia.dream('manual')
  clock += day; step = 1; somnia.capture('s', correction.text, { id: correction.id }); await somnia.dream('manual')
  const afterCorrection = await somnia.action({ action: 'list' })
  const current = foreground(afterCorrection).filter((entry) => entry.subject === subject)
  check('conflicts: after a correction exactly one current fact remains', current.length === 1 && current[0].text === correction.memory, JSON.stringify(current.map((entry) => entry.text)))
  const old = afterCorrection.find((entry) => entry.text === first.memory)
  check('conflicts: the earlier fact is kept as history, marked as replaced', Boolean(old) && old.status === 'background' && Boolean(old.supersededBy))
  clock += day; step = 2; somnia.capture('s', later.text, { id: later.id }); await somnia.dream('manual')
  const final = foreground(await somnia.action({ action: 'list' })).filter((entry) => entry.subject === subject)
  check('conflicts: replaying the old episode cannot bring the old value back', final.length === 1 && final[0].text === correction.memory, JSON.stringify(final.map((entry) => entry.text)))
  fs.rmSync(dir, { recursive: true, force: true })
}

// 4. Isolation: one client or workspace never receives another's conversation, memories or quotes.
{
  const dir = tempDir()
  const { claude, codex } = fixtures.isolation
  const seen = { claude: [], codex: [] }
  const make = (host, spec) => createSomnia({
    dir, access: { host, scope: spec.workspace },
    generate: async ({ user }) => {
      seen[host].push(user)
      const { episodes } = JSON.parse(user)
      return { text: JSON.stringify({ ops: episodes.filter((episode) => !episode.replayed).map((episode) => ({ op: 'add', section: 'procedures', text: episode.text, scope: { object: 'fixture' }, episodes: [episode.id], quote: episode.text })) }) }
    },
  })
  const a = make('claude', claude)
  const b = make('codex', codex)
  a.capture('a', claude.text); b.capture('b', codex.text)
  await a.dream('manual'); await b.dream('manual')
  check('isolation: the model call for one client contains nothing from the other client', !seen.codex.join('').includes('orchid') && !seen.claude.join('').includes('lantern'))
  check('isolation: each client lists only its own memories', (await a.action({ action: 'list' })).every((entry) => entry.text.includes('orchid')) && (await b.action({ action: 'list' })).every((entry) => entry.text.includes('lantern')))
  check('isolation: search from one client does not find the other client\'s memory', (await b.action({ action: 'search', query: 'orchid fixture project A' })).entries.length === 0)
  const sameHostOtherWorkspace = createSomnia({ dir, access: { host: 'claude', scope: '/work/project-c' } })
  check('isolation: the same client in another workspace sees nothing from this workspace', (await sameHostOtherWorkspace.action({ action: 'list' })).length === 0)
  const admin = createSomnia({ dir })
  const [mine] = await a.action({ action: 'list' })
  const sameWorkspaceOtherClient = createSomnia({ dir, access: { host: 'codex', scope: claude.workspace } })
  check('isolation: an unshared memory is hidden from another client, even in the same workspace', (await sameWorkspaceOtherClient.action({ action: 'list' })).length === 0)
  await admin.action({ action: 'edit', id: mine.id, visibility: 'shared' })
  const [visible] = await sameWorkspaceOtherClient.action({ action: 'list' })
  check('isolation: a memory the user shares is readable by another client in that workspace, without its original quote', Boolean(visible) && visible.source === undefined && visible.text.includes('orchid'))
  check('isolation: sharing does not cross into a different workspace', (await b.action({ action: 'list' })).every((entry) => entry.text.includes('lantern')))
  fs.rmSync(dir, { recursive: true, force: true })
}

// 5. A local consolidation keeps each memory's origin client.
{
  const dir = tempDir()
  const local = createSomnia({
    dir,
    generate: models(({ episodes }) => episodes.filter((episode) => !episode.replayed).map((episode) => ({ op: 'add', section: 'procedures', text: episode.text, scope: { object: 'demo project' }, episodes: [episode.id], quote: episode.text }))),
  })
  for (const { host, text } of fixtures.hosts) createSomnia({ dir, access: { host } }).capture(host, text)
  await local.dream('manual')
  const entries = await local.action({ action: 'list' })
  check('local run: every memory keeps the client it came from', fixtures.hosts.every(({ host, text }) => entries.find((entry) => entry.text === text)?.originHost === host))
  fs.rmSync(dir, { recursive: true, force: true })
}

const failed = results.filter((result) => !result.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length === 0 ? 0 : 1)
