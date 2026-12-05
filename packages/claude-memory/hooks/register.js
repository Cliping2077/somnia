/**
 * Native Claude Code Mod for Somnia (`claude-plugin-sleep-memory`).
 *
 * Mounts in `AbovePrompt` — the exact visual slot occupied by Claude's native `Spinner`
 * ("Thinking…") while working. Yields immediately when a turn starts; after `idleMinutes`
 * of inactivity, renders Sleeping Clawd in a Nightcap (`Svg` + Anthropic Sans on Desktop/VS Code,
 * 24-bit `Raster` pixel grid on Terminal).
 */
import { captureChunks, createSomnia, normalizeText, redactSecrets, resolveSomniaDir, toWellFormedString } from '../core.js'

const TERRACOTTA = 0xd97757
const NIGHTCAP_BLUE = 0x9e91cb
const POMPOM_CREAM = 0xfacc15
const EYE_DARK = 0x3f2318
const DEFAULT_BG = 0x01000000

/** Pack [char, fgColor] rows into Claude Code `Raster` base64 Uint32 cells (Node 18+ safe). */
export function packRasterCells(rows) {
  const numbers = rows.flat().flatMap(([ch, color]) => [ch.codePointAt(0), color, DEFAULT_BG])
  const bytes = new Uint8Array(Uint32Array.from(numbers).buffer)
  return Buffer.from(bytes).toString('base64')
}

export function clawdTerminalGrid(frame = 0) {
  const capTip = frame % 2 === 0 ? '●' : '•'
  return [
    [[' ', DEFAULT_BG], [' ', DEFAULT_BG], ['◢', NIGHTCAP_BLUE], ['█', NIGHTCAP_BLUE], ['◣', NIGHTCAP_BLUE], [capTip, POMPOM_CREAM], [' ', DEFAULT_BG]],
    [[' ', DEFAULT_BG], ['▛', TERRACOTTA], ['▀', EYE_DARK], ['█', TERRACOTTA], ['▀', EYE_DARK], ['▜', TERRACOTTA], [' ', DEFAULT_BG]],
    [[' ', DEFAULT_BG], ['▝', TERRACOTTA], ['▀', TERRACOTTA], [' ', DEFAULT_BG], ['▀', TERRACOTTA], ['▘', TERRACOTTA], [' ', DEFAULT_BG]],
  ]
}

export function buildClawdSleepSvg(labelText, frame = 0) {
  const snotMarkup = frame % 2 === 0 ? '<g fill="#e0f5ff" fill-opacity="0.62"><rect x="19" y="24" width="1" height="1"/><rect x="20" y="24" width="1" height="1"/><rect x="18" y="25" width="1" height="1"/><rect x="19" y="25" width="1" height="1"/><rect x="20" y="25" width="1" height="1"/><rect x="21" y="25" width="1" height="1"/><rect x="17" y="26" width="1" height="1"/><rect x="18" y="26" width="1" height="1"/><rect x="19" y="26" width="1" height="1"/><rect x="20" y="26" width="1" height="1"/><rect x="21" y="26" width="1" height="1"/><rect x="17" y="27" width="1" height="1"/><rect x="18" y="27" width="1" height="1"/><rect x="19" y="27" width="1" height="1"/><rect x="20" y="27" width="1" height="1"/><rect x="21" y="27" width="1" height="1"/><rect x="18" y="28" width="1" height="1"/><rect x="19" y="28" width="1" height="1"/><rect x="20" y="28" width="1" height="1"/></g><g fill="#56b2f5" fill-opacity="0.95"><rect x="18" y="23" width="1" height="1"/><rect x="19" y="23" width="1" height="1"/><rect x="20" y="23" width="1" height="1"/><rect x="17" y="24" width="1" height="1"/><rect x="21" y="24" width="1" height="1"/><rect x="16" y="25" width="1" height="1"/><rect x="22" y="25" width="1" height="1"/><rect x="16" y="26" width="1" height="1"/><rect x="22" y="26" width="1" height="1"/><rect x="16" y="27" width="1" height="1"/><rect x="22" y="27" width="1" height="1"/><rect x="17" y="28" width="1" height="1"/><rect x="21" y="28" width="1" height="1"/><rect x="18" y="29" width="1" height="1"/><rect x="19" y="29" width="1" height="1"/><rect x="20" y="29" width="1" height="1"/></g><g fill="#ffffff"><rect x="18" y="24" width="1" height="1"/><rect x="17" y="25" width="1" height="1"/></g>' : '<g fill="#e0f5ff" fill-opacity="0.62"><rect x="19" y="24" width="1" height="1"/><rect x="20" y="24" width="1" height="1"/><rect x="18" y="25" width="1" height="1"/><rect x="19" y="25" width="1" height="1"/><rect x="20" y="25" width="1" height="1"/><rect x="18" y="26" width="1" height="1"/><rect x="19" y="26" width="1" height="1"/><rect x="20" y="26" width="1" height="1"/></g><g fill="#56b2f5" fill-opacity="0.95"><rect x="18" y="23" width="1" height="1"/><rect x="19" y="23" width="1" height="1"/><rect x="20" y="23" width="1" height="1"/><rect x="17" y="24" width="1" height="1"/><rect x="21" y="24" width="1" height="1"/><rect x="17" y="25" width="1" height="1"/><rect x="21" y="25" width="1" height="1"/><rect x="17" y="26" width="1" height="1"/><rect x="21" y="26" width="1" height="1"/><rect x="18" y="27" width="1" height="1"/><rect x="19" y="27" width="1" height="1"/><rect x="20" y="27" width="1" height="1"/></g><g fill="#ffffff"><rect x="18" y="24" width="1" height="1"/></g>'
  const z1Opacity = frame % 3 === 0 ? '0.95' : '0.35'
  const z2Opacity = frame % 3 === 1 ? '0.95' : '0.45'
  const z3Opacity = frame % 3 === 2 ? '0.95' : '0.35'
  const safeText = String(labelText)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
  const textWidth = Array.from(String(labelText)).reduce((acc, ch) => acc + (ch.codePointAt(0) > 0x2e7f ? 14.2 : 7.3), 0)
  const zBaseX = Math.round(30 + textWidth + 4)
  const svgW = Math.max(280, zBaseX + 24)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} 25" width="${svgW}" height="25">`
    + '<g transform="translate(2, 0.5) scale(0.62)" shape-rendering="crispEdges">'
    + '<rect x="8" y="30" width="2" height="4" fill="#d97757"/><rect x="12" y="30" width="2" height="4" fill="#d97757"/><rect x="20" y="30" width="2" height="4" fill="#d97757"/><rect x="24" y="30" width="2" height="4" fill="#d97757"/>'
    + '<rect x="6" y="16" width="22" height="14" fill="#d97757"/><rect x="2" y="22" width="4" height="4" fill="#d97757"/><rect x="28" y="22" width="4" height="4" fill="#d97757"/>'
    + '<rect x="9" y="20" width="5" height="2" fill="#2a1810"/><rect x="20" y="20" width="5" height="2" fill="#2a1810"/>'
    + '<rect x="4" y="13" width="26" height="3" fill="#f7f5ee"/><rect x="6" y="11" width="22" height="2" fill="#9e91cb"/><rect x="8" y="9" width="22" height="2" fill="#9e91cb"/><rect x="10" y="7" width="22" height="2" fill="#9e91cb"/><rect x="14" y="5" width="16" height="2" fill="#9e91cb"/><rect x="18" y="3" width="10" height="2" fill="#9e91cb"/>'
    + '<rect x="28" y="5" width="4" height="2" fill="#8878be"/><rect x="30" y="7" width="4" height="2" fill="#8878be"/><rect x="32" y="9" width="4" height="2" fill="#8878be"/><rect x="32" y="11" width="4" height="2" fill="#8878be"/><rect x="34" y="13" width="2" height="2" fill="#8878be"/>'
    + '<rect x="21" y="5" width="1" height="3" fill="#facc15"/><rect x="20" y="6" width="3" height="1" fill="#facc15"/><rect x="12" y="9" width="1" height="3" fill="#facc15"/><rect x="11" y="10" width="3" height="1" fill="#facc15"/><rect x="25" y="10" width="1" height="1" fill="#facc15"/>'
    + '<rect x="35" y="15" width="1" height="1" fill="#facc15"/><rect x="34" y="16" width="3" height="1" fill="#facc15"/><rect x="33" y="17" width="5" height="1" fill="#facc15"/><rect x="35" y="17" width="1" height="1" fill="#fef9c3"/><rect x="34" y="18" width="3" height="1" fill="#facc15"/><rect x="35" y="19" width="1" height="1" fill="#facc15"/>'
    + snotMarkup
    + '</g>'
    + `<text x="30" y="17" fill="#52514f" font-family="'Anthropic Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="14">${safeText}</text>`
    + `<text x="${zBaseX}" y="17" fill="#52514f" font-style="italic" font-weight="600" font-size="6" opacity="${z1Opacity}">z</text>`
    + `<text x="${zBaseX + 5}" y="14" fill="#52514f" font-style="italic" font-weight="600" font-size="6" opacity="${z2Opacity}">z</text>`
    + `<text x="${zBaseX + 10}" y="11" fill="#52514f" font-style="italic" font-weight="600" font-size="7" opacity="${z3Opacity}">z</text>`
    + '</svg>'
  )
}

export function formatClaudeSleepLabel(ms, locale = process.env.LANG || 'en') {
  const totalMinutes = Math.floor(Math.max(0, ms) / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (/^zh/i.test(String(locale || ''))) {
    if (totalMinutes === 0) return 'Claude 正在睡眠，刚睡着'
    if (hours === 0) return `Claude 正在睡眠，已睡 ${minutes} 分钟`
    return `Claude 正在睡眠，已睡 ${hours} 小时 ${minutes} 分钟`
  }
  const unit = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
  const prefix = 'Claude is sleeping · '
  if (totalMinutes === 0) return prefix + 'Just fell asleep'
  if (hours === 0) return prefix + unit(minutes, 'minute')
  return prefix + (minutes === 0 ? unit(hours, 'hour') : `${unit(hours, 'hour')} ${unit(minutes, 'minute')}`)
}

export function register(on, options = {}) {
  const dir = resolveSomniaDir(options?.dir)
  let modApiRef = null
  const somnia = createSomnia({
    dir,
    access: { host: 'claude' },
    generate: async ({ system, user, maxTokens = 4000 }) => {
      if (modApiRef?.model?.complete) {
        const res = await modApiRef.model.complete({
          system,
          messages: [{ role: 'user', content: user }],
          maxTokens,
        })
        return { text: typeof res === 'string' ? res : (res?.text || ''), usage: res?.usage || null }
      }
      return { text: '', usage: null }
    },
  })

  let running = false
  let idleSince = Date.now()
  let frame = 0
  let dreamDispatched = false

  const wake = ($) => {
    running = true
    idleSince = null
    dreamDispatched = false
    somnia.interruptDream()
    somnia.setState('awake')
    try { $?.ui?.invalidate?.('ui.render') } catch {}
  }

  const markIdle = ($) => {
    running = false
    idleSince = Date.now()
    dreamDispatched = false
    somnia.setState('asleep')
    try { $?.ui?.invalidate?.('ui.render') } catch {}
  }

  on('session.start', async ($, e, next) => {
    modApiRef = $
    idleSince = Date.now()
    if ($?.clock?.every) {
      $.clock.every(3000, () => {
        if (running || idleSince === null) return
        const st = somnia.state()
        if (st.idleMinutes <= 0 || !somnia.isHostEnabled('claude')) return
        if (Date.now() - idleSince >= st.idleMinutes * 60_000) {
          frame += 1
          $.ui.invalidate('ui.render')
          if (!dreamDispatched && Date.now() - Math.max(st.lastDreamAt, st.lastAttemptAt) >= 6 * 3600_000) {
            dreamDispatched = true
            void somnia.dream('idle').catch(() => {})
          }
        }
      })
    }
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    modApiRef = $
    wake($)
    const rawPrompt = String(e?.prompt ?? e?.text ?? '').trim()
    if (rawPrompt.length >= 6 && !/^[/<\[]/.test(rawPrompt) && somnia.isHostEnabled('claude')) {
      const clean = toWellFormedString(normalizeText(redactSecrets(rawPrompt)))
      for (const chunk of captureChunks(clean)) {
        somnia.capture(String(e?.sessionId || 'claude'), chunk, { host: 'claude' })
      }
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    wake($)
    return next(e)
  })

  on('turn.end', async ($, e, next) => {
    markIdle($)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (running || idleSince === null) return next(e)
    if (!somnia.isHostEnabled('claude') || !somnia.hostConfig('claude').sleepIndicator) return next(e)
    const st = somnia.state()
    if (st.idleMinutes <= 0) return next(e)
    const idleThreshold = st.idleMinutes * 60_000
    const elapsed = Date.now() - idleSince
    if (elapsed < idleThreshold) return next(e)

    const asleepFor = elapsed - idleThreshold
    const label = formatClaudeSleepLabel(asleepFor)
    const { Box, Text, Svg, Raster } = $.ui.resolve(e)

    if (e.surface === 'terminal' && typeof Raster === 'function') {
      const zzz = ['z  ', 'zz ', 'zzz'][frame % 3]
      return Box({
        flexDirection: 'row',
        columnGap: 1,
        children: [
          Raster({ key: 'somnia-clawd', columns: 7, rows: 3, cells: packRasterCells(clawdTerminalGrid(frame)) }),
          Box({
            flexDirection: 'column',
            children: [
              Text({ children: [' '] }),
              Text({ color: '#d97757', children: [`${label} ${zzz}`] }),
            ],
          }),
        ],
      })
    }

    if (typeof Svg === 'function') {
      return Svg({
        alt: label,
        width: 360,
        height: 28,
        source: buildClawdSleepSvg(label, frame),
      })
    }

    return Text({ color: '#d97757', children: [`▟█▙ ${label} zzz`] })
  })
}
