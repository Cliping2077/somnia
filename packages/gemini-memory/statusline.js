#!/usr/bin/env node
/**
 * Native Google Antigravity CLI (`agy`) statusLine script (`stack_with_default: true`).
 * Stays completely empty while working; after `idleMinutes`, cycles between Gemini's
 * 3-dot wave (`•·•`) and 4-point star (`✦`) alongside `Gemini is sleeping · ... zzz`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createSomnia, resolveSomniaDir } from './core.js'

export function renderGeminiCliSleepLine({ somnia, dir, now = Date.now(), locale = process.env.LANG || 'en' }) {
  if (!somnia.isHostEnabled('gemini') || !somnia.hostConfig('gemini').sleepIndicator) return ''
  const st = somnia.state()
  if (st.idleMinutes <= 0) return ''
  let act = {}
  try { act = JSON.parse(fs.readFileSync(path.join(dir, 'host-activity.json'), 'utf8')).gemini || {} } catch {}
  if (act.running === true) return ''
  const idleSince = Number(act.idleSince || act.lastActivityAt || st.since || now)
  const threshold = st.idleMinutes * 60_000
  if (now - idleSince < threshold) return ''
  const asleepMs = now - idleSince - threshold
  const mins = Math.floor(asleepMs / 60_000)
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  const isZh = /^zh/i.test(String(locale || ''))
  const text = isZh
    ? (mins === 0 ? 'Gemini 正在睡眠，刚睡着' : (hrs === 0 ? `Gemini 正在睡眠，已睡 ${mins} 分钟` : `Gemini 正在睡眠，已睡 ${hrs} 小时 ${rem} 分钟`))
    : (mins === 0 ? 'Gemini is sleeping · Just fell asleep' : (hrs === 0 ? `Gemini is sleeping · ${mins} minute${mins === 1 ? '' : 's'}` : `Gemini is sleeping · ${hrs}h ${rem}m`))
  const frames = ['•·•', '·••', '••·', ' ✦ ']
  const glyph = frames[Math.floor(now / 1800) % frames.length]
  return `\x1b[38;2;75;141;248m${glyph}\x1b[0m \x1b[38;2;154;160;166m${text}\x1b[0m \x1b[3;38;2;75;141;248mzzz\x1b[0m`
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2)
  const dirIdx = argv.indexOf('--dir')
  const customDir = dirIdx >= 0 ? argv[dirIdx + 1] : undefined
  let raw = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (c) => { if (raw.length < 128_000) raw += c })
  process.stdin.on('end', () => {
    const dir = resolveSomniaDir(customDir)
    const somnia = createSomnia({ dir })
    const line = renderGeminiCliSleepLine({ somnia, dir })
    if (line) process.stdout.write(line + '\n')
  })
}
