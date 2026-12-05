import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { parseEntryFile } from '../packages/core/src/file-memory.js'

const MARKER = 'legacy-dsh-migration.json'
const ROOT_FILES = new Set([
  'memory.json', 'store.json', 'episodes.jsonl', 'episodes-archive.jsonl',
  'state.json', 'dream-journal.json', 'dream-report.md',
])
const DIRECTORY_FILES = {
  memory: /^(?:MEMORY\.md|[a-z0-9][a-z0-9-]{0,63}\.md)$/,
  snapshots: /^(?!\.)[0-9a-z._-]+\.json$/i,
  dreams: /^\d{4}-\d{2}-\d{2}\.md$/,
  export: /^memory\.md$/,
}
const OWNERSHIP_FIELDS = ['host', 'originHost', 'visibility', 'workspaceScope', 'sharedByUser']
const LEGACY_SECTIONS = {
  fact: 'projects', preference: 'preferences', feedback: 'feedback',
  procedure: 'procedures', lesson: 'lessons', note: 'notes',
}

const hash = (value) => createHash('sha256').update(value).digest('hex')
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n')
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false })
const digest = (files) => hash(JSON.stringify([...files.entries()].sort(([a], [b]) => a.localeCompare(b))
  .map(([name, body]) => [name, hash(body)])))

function readJson(body, name) {
  try {
    return JSON.parse(body.toString('utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('Invalid legacy JSON in ' + name)
  }
}

function requireDirectory(directory) {
  if (!stat(directory)?.isDirectory()) throw new Error('Expected an ordinary store directory')
  if (path.relative(path.resolve(directory), fs.realpathSync(directory)) !== '') {
    throw new Error('Store directory must not use a symbolic link')
  }
}

function verifyExistingParent(directory) {
  let existing = directory
  while (!stat(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing)
  requireDirectory(existing)
}

function samePath(left, right) {
  return path.relative(left, right) === ''
}

function inside(base, candidate) {
  const relative = path.relative(base, candidate)
  return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

function inspectFiles(directory, { marker = false } = {}) {
  requireDirectory(directory)
  const listing = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && (ROOT_FILES.has(entry.name) || (marker && entry.name === MARKER))) {
      listing.push(entry.name)
    } else if (entry.isDirectory() && Object.hasOwn(DIRECTORY_FILES, entry.name)) {
      for (const child of fs.readdirSync(path.join(directory, entry.name), { withFileTypes: true })) {
        if (!child.isFile() || !DIRECTORY_FILES[entry.name].test(child.name)) {
          throw new Error('Unrecognized legacy storage artifact')
        }
        listing.push(entry.name + '/' + child.name)
      }
    } else {
      throw new Error('Unrecognized legacy storage artifact')
    }
  }
  // Validate the complete inventory before opening even the first payload.
  const files = new Map()
  for (const name of listing) {
    const file = path.join(directory, name)
    if (!stat(file)?.isFile()) throw new Error('Expected an ordinary store file')
    files.set(name, fs.readFileSync(file))
  }
  return files
}

function verifyUnowned(record) {
  if (OWNERSHIP_FIELDS.some((key) => Object.hasOwn(record, key))) {
    throw new Error('Conflicting ownership metadata in the legacy source')
  }
}

function requireKnownMetadata(record, keys, label) {
  if (Object.keys(record).some(key => !keys.includes(key))) {
    throw new Error('Unrecognized legacy ' + label + ' metadata')
  }
}

function readEntries(body, name, legacy = false) {
  const data = readJson(body, name)
  if (!object(data) || !Array.isArray(data.entries)
    || (!legacy && ![4, 5].includes(data.version))) throw new Error('Invalid legacy memory in ' + name)
  if (Object.hasOwn(data, 'dreamQueues')) throw new Error('Newer provenance metadata in the legacy memory')
  requireKnownMetadata(data, ['version', 'updatedAt', 'entries', 'dreamProgress'], 'memory')
  if (Object.hasOwn(data, 'dreamProgress')) {
    const checkpoint = data.dreamProgress
    if (!object(checkpoint) || !Number.isSafeInteger(checkpoint.through) || checkpoint.through < 0
      || (checkpoint.washThrough != null && (!Number.isSafeInteger(checkpoint.washThrough)
        || checkpoint.washThrough < 0 || checkpoint.washThrough > checkpoint.through))) {
      throw new Error('Invalid v1.2 continuation checkpoint')
    }
    requireKnownMetadata(checkpoint, ['through', 'washThrough'], 'continuation')
  }
  for (const entry of data.entries) {
    if (!object(entry) || typeof entry.text !== 'string' || (!legacy && typeof entry.id !== 'string')) {
      throw new Error('Invalid legacy entry in ' + name)
    }
    verifyUnowned(entry)
  }
  return data
}

function adoptEpisodes(body, name) {
  const episodes = []
  for (const line of body.toString('utf8').split(/\r?\n/)) {
    if (!line.trim()) continue
    const record = readJson(line, name)
    if (!object(record) || typeof record.text !== 'string' || !record.text || !Number.isFinite(record.t)
      || (record.id !== undefined && typeof record.id !== 'string')) throw new Error('Invalid legacy episode in ' + name)
    verifyUnowned(record)
    if (Object.hasOwn(record, 'sequence') && (!Number.isSafeInteger(record.sequence) || record.sequence < 1)) {
      throw new Error('Invalid v1.2 episode sequence')
    }
    episodes.push({ ...record, id: record.id || hash(line), host: 'dsh', visibility: 'host-only' })
  }
  return episodes
}

function adoptMirror(body, name) {
  const text = body.toString('utf8')
  if (!parseEntryFile(path.basename(name), text)) throw new Error('Invalid legacy Markdown memory')
  const newline = text.startsWith('---\r\n') ? '\r\n' : '\n'
  const separator = text.indexOf(newline + '---' + newline, 3)
  if (separator < 0) throw new Error('Invalid legacy Markdown memory')
  const frontmatter = text.slice(0, separator)
  if (frontmatter.split(/\r?\n/).some(line => OWNERSHIP_FIELDS.includes(line.split(':', 1)[0].trim()))) {
    throw new Error('Conflicting ownership metadata in the legacy Markdown memory')
  }
  return Buffer.from(frontmatter + newline + 'host: dsh' + newline + 'visibility: host-only' + text.slice(separator))
}

function adoptStore(files) {
  const output = new Map(files)
  const main = files.get('memory.json')
  const legacyStore = files.get('store.json')
  const episodesBody = files.get('episodes.jsonl')
  const archiveBody = files.get('episodes-archive.jsonl')
  if (!main && !legacyStore && !episodesBody && !archiveBody) throw new Error('No recognized v1.2 memory records')
  let previousState = {}
  if (files.has('state.json')) {
    previousState = readJson(files.get('state.json'), 'state.json')
    if (!object(previousState)) throw new Error('Invalid legacy memory state')
    if (Object.hasOwn(previousState, 'hosts')) throw new Error('Newer host provenance in the legacy state')
    requireKnownMetadata(previousState, ['state', 'since', 'lastDreamAt', 'lastAttemptAt', 'lastWashAt', 'idleMinutes', 'paused'], 'state')
  }
  if (files.has('dream-journal.json')) {
    const journal = readJson(files.get('dream-journal.json'), 'dream-journal.json')
    if (!object(journal)) throw new Error('Invalid legacy dream journal')
    requireKnownMetadata(journal, [
      'phase', 'reason', 'startedAt', 'finishedAt', 'episodes', 'maxSurprise', 'receivedOutput', 'engine',
      'rehearsal', 'backlogRemaining', 'entries', 'hypotheses', 'usage', 'costCny', 'error',
    ], 'dream journal')
  }
  const legacy = legacyStore ? readEntries(legacyStore, 'store.json', true) : null
  const memory = main ? readEntries(main, 'memory.json') : {
    version: 5,
    updatedAt: Number(legacy?.updatedAt) || 0,
    entries: (legacy?.entries || []).map((entry, index) => ({
      ...entry,
      id: entry.id || hash(JSON.stringify([index, entry])),
      section: Object.hasOwn(LEGACY_SECTIONS, entry.kind) ? LEGACY_SECTIONS[entry.kind] : 'notes',
      status: 'foreground',
      firstSeen: entry.createdAt,
    })),
  }
  const ownEntry = (entry) => ({ ...entry, originHost: 'dsh', visibility: 'host-only' })
  memory.entries = memory.entries.map(ownEntry)
  const episodes = episodesBody ? adoptEpisodes(episodesBody, 'episodes.jsonl') : []
  const archivedEpisodes = archiveBody ? adoptEpisodes(archiveBody, 'episodes-archive.jsonl') : []
  const episodeJson = (rows) => Buffer.from(rows.map((row) => JSON.stringify(row) + '\n').join(''))
  const legacyProgress = memory.dreamProgress
  delete memory.dreamProgress
  let sequence = legacyProgress?.through || 0
  for (const episode of [...episodes, ...archivedEpisodes]) sequence = Math.max(sequence, episode.sequence || 0)
  if (episodesBody) {
    for (const episode of episodes) {
      if (episode.sequence === undefined) episode.sequence = ++sequence
    }
    output.set('episodes.jsonl', episodeJson(episodes))
  }
  if (legacyProgress || episodesBody) {
    const lastDream = Number(previousState.lastDreamAt) || 0
    // For older sources without a checkpoint, only acknowledge rows that are clearly
    // before the timestamp boundary and every known pending sequence.
    const firstPending = episodes.reduce((min, episode) =>
      episode.t >= lastDream ? Math.min(min, episode.sequence) : min, Infinity)
    const timestampCheckpoint = episodes.reduce((max, episode) =>
      episode.t < lastDream && episode.sequence < firstPending ? Math.max(max, episode.sequence) : max, 0)
    const through = legacyProgress?.through ?? timestampCheckpoint
    memory.dreamQueues = { [hash(JSON.stringify(['dsh', undefined]))]: through }
  }
  if (archiveBody) output.set('episodes-archive.jsonl', episodeJson(archivedEpisodes))
  let snapshots = 0
  for (const [name, body] of files) {
    if (name.startsWith('snapshots/')) {
      const snapshot = readEntries(body, name)
      output.set(name, json({ ...snapshot, entries: snapshot.entries.map(ownEntry) }))
      snapshots += 1
    } else if (name.startsWith('memory/') && name !== 'memory/MEMORY.md') {
      output.set(name, adoptMirror(body, name))
    }
  }
  if (legacy) output.set('store.json', json({ ...legacy, entries: legacy.entries.map(ownEntry) }))
  output.set('memory.json', json(memory))
  return { files: output, legacyProgress, counts: { entries: memory.entries.length, episodes: episodes.length, archivedEpisodes: archivedEpisodes.length, snapshots } }
}

function backupOf(destination, fingerprint) {
  return path.join(path.dirname(destination), '.' + path.basename(destination) + '.legacy-dsh-backup-' + fingerprint.slice(0, 20))
}

function verifyInventory(directory, expected, label) {
  const actual = digest(inspectFiles(directory))
  if (actual !== expected) throw new Error(label + ' has changed')
}

function writeStage(parent, files) {
  const staged = fs.mkdtempSync(path.join(parent, '.somnia-migration-stage-'))
  try {
    for (const [name, content] of files) {
      const destination = path.join(staged, name)
      fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 })
      const file = fs.openSync(destination, 'wx', 0o600)
      try {
        fs.writeFileSync(file, content)
        fs.fsyncSync(file)
      } finally {
        fs.closeSync(file)
      }
    }
    return staged
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true })
    throw error
  }
}

function loadMarker(destination, source) {
  requireDirectory(destination)
  const file = path.join(destination, MARKER)
  if (!stat(file)?.isFile()) return null
  const marker = readJson(fs.readFileSync(file), MARKER)
  if (!object(marker) || marker.format !== 1 || typeof marker.source !== 'string'
    || !samePath(marker.source, source) || !/^[0-9a-f]{64}$/.test(marker.original)
    || !/^[0-9a-f]{64}$/.test(marker.adopted)) throw new Error('Destination has an unrecognized migration marker')
  return marker
}

/** Inspect or adopt v1.2 DSH data without modifying the source or resolving service credentials. */
export function migrateLegacyDsh({
  home = os.homedir(),
  source: sourcePath = path.join(home, '.dsh', 'memory'),
  destination: destinationPath = path.join(home, '.somnia', 'memory'),
  mode = 'plan',
} = {}) {
  if (!['plan', 'apply', 'rollback'].includes(mode)) throw new Error('Unknown legacy DSH migration mode')
  const source = path.resolve(sourcePath)
  const destination = path.resolve(destinationPath)
  const parent = path.dirname(destination)
  const result = { source, destination }

  if (inside(source, destination) || inside(destination, source)) throw new Error('Source and destination must be separate stores')
  if (stat(destination)) {
    const marker = loadMarker(destination, source)
    if (!marker) {
      if (mode === 'plan') return { ...result, status: 'destination-exists' }
      throw new Error('Destination already exists; choose a fresh memory store')
    }
    const backup = backupOf(destination, marker.original)
    verifyInventory(backup, marker.original, 'Migration backup')
    if (mode !== 'rollback') return { ...result, backup, status: 'already-applied' }
    verifyInventory(source, marker.original, 'Source store')
    const current = inspectFiles(destination, { marker: true })
    current.delete(MARKER)
    if (digest(current) !== marker.adopted) throw new Error('Adopted store has changed; rollback left it untouched')
    const rollback = path.join(parent, '.' + path.basename(destination) + '.legacy-dsh-rollback-' + randomUUID())
    fs.renameSync(destination, rollback)
    return { ...result, backup, rollback, status: 'rolled-back' }
  }
  if (mode === 'rollback') throw new Error('No adopted store to roll back')
  if (!stat(source)) {
    if (mode === 'plan') return { ...result, status: 'not-found' }
    throw new Error('No v1.2 DSH store found')
  }
  const original = inspectFiles(source)
  const originalDigest = digest(original)
  const backup = backupOf(destination, originalDigest)
  const { files, counts, legacyProgress } = adoptStore(original)
  if (mode === 'plan') return { ...result, backup, counts, status: 'ready' }

  verifyExistingParent(parent)
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 })
  requireDirectory(parent)
  if (!stat(backup)) {
    const stagedBackup = writeStage(parent, original)
    try {
      verifyInventory(stagedBackup, originalDigest, 'Staged backup')
      try {
        fs.renameSync(stagedBackup, backup)
      } catch (error) {
        if (!stat(backup)) throw error
      }
    } finally {
      fs.rmSync(stagedBackup, { recursive: true, force: true })
    }
  }
  verifyInventory(backup, originalDigest, 'Migration backup')

  const adopted = digest(files)
  files.set(MARKER, json({ format: 1, source, original: originalDigest, adopted, legacyProgress }))
  const staged = writeStage(parent, files)
  try {
    const stagedFiles = inspectFiles(staged, { marker: true })
    stagedFiles.delete(MARKER)
    if (digest(stagedFiles) !== adopted) throw new Error('Staged adoption has changed')
    verifyInventory(source, originalDigest, 'Source store')
    if (stat(destination)) {
      const concurrent = loadMarker(destination, source)
      if (concurrent?.original === originalDigest && concurrent?.adopted === adopted) {
        return { ...result, backup, counts, status: 'already-applied' }
      }
      throw new Error('Destination appeared while migrating; adoption left it untouched')
    }
    fs.renameSync(staged, destination)
  } finally {
    fs.rmSync(staged, { recursive: true, force: true })
  }
  return { ...result, backup, counts, status: 'applied' }
}
