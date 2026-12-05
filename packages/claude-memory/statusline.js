#!/usr/bin/env node
/**
 * Fallback Claude Code `statusLine` command for terminals with Mods disabled.
 * Reads session JSON from stdin and prints a lavender-nightcap sleeping Clawd line only when idle >= idleMinutes.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createSomnia, resolveSomniaDir } from './core.js'
import { formatClaudeSleepLabel } from './hooks/register.js'

const argv = process.argv.slice(2)
const dirIdx = argv.indexOf('--dir')
const dir = resolveSomniaDir(dirIdx >= 0 ? argv[dirIdx + 1] : undefined)
let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (c) => { if (raw.length < 128_000) raw += c })
process.stdin.on('end', () => {
  const somnia = createSomnia({ dir })
  if (!somnia.isHostEnabled('claude') || !somnia.hostConfig('claude').sleepIndicator) return
  const st = somnia.state()
  if (st.idleMinutes <= 0) return
  let activity = {}
  try { activity = JSON.parse(fs.readFileSync(path.join(dir, 'host-activity.json'), 'utf8')).claude || {} } catch {}
  if (activity.running === true) return
  const idleSince = Number(activity.idleSince || activity.lastActivityAt || st.since || Date.now())
  const elapsed = Date.now() - idleSince
  if (elapsed < st.idleMinutes * 60_000) return
  const label = formatClaudeSleepLabel(elapsed - st.idleMinutes * 60_000)
  process.stdout.write(`\x1b[38;2;158;145;203m◢◣\x1b[38;2;250;204;21m✦\x1b[38;2;217;119;87m▛█▜\x1b[0m \x1b[38;2;140;138;132m${label}\x1b[0m \x1b[3;38;2;140;138;132mzzz\x1b[0m\n`)
})
