/**
 * Somnia Web Native Sleep Indicator (Manifest V3 Content Script).
 *
 * On Gemini Web, automatically records the exact live `<svg>` frame loop of Gemini's
 * native thinking indicator (`正在深入思考...`) when active and replays those exact
 * native frames in sleepy slow-motion (`0.38x`) after 10 idle minutes; falls back to
 * the seamless 2-phase auto-carousel (3-dot wave <-> 4-point star) before first capture.
 */
;(() => {
  if (window.__SOMNIA_WEB_SLEEP__) return
  window.__SOMNIA_WEB_SLEEP__ = true

  const DEFAULT_IDLE_MS = 10 * 60 * 1000
  const hostKey = (() => {
    const h = location.hostname
    if (h.includes('gemini.google.com')) return 'gemini'
    if (h.includes('claude.ai')) return 'claude'
    if (h.includes('chatgpt.com')) return 'codex'
    if (h.includes('deepseek.com')) return 'dsh'
    return 'universal'
  })()

  const BRAND = {
    gemini: { zh: 'Gemini', en: 'Gemini' },
    claude: { zh: 'Claude', en: 'Claude' },
    codex: { zh: 'ChatGPT', en: 'ChatGPT' },
    dsh: { zh: 'deepseek', en: 'DeepSeek' },
    universal: { zh: 'Somnia', en: 'Somnia' },
  }[hostKey]

  const WHALE_PATH = 'M8.844 13.742C8.967 12.328 8.45 10.4 8.45 9.65C8.45 8.94 8.88 8.43 9.6 8.43C11.285 8.43 12.106 8.281 12.685 8.104C13.71 7.791 14.585 6.768 15.055 5.945C15.137 5.803 14.99 5.641 14.829 5.671C13.829 5.86 12.828 5.376 11.827 4.978C10.659 4.514 9.491 4.707 8.935 4.876C8.805 4.915 8.658 4.819 8.636 4.686C8.468 3.643 7.405 2.615 5.498 2.238C4.54 2.048 3.748 1.574 3.347 1.202C3.252 1.113 3.088 1.125 3.03 1.242C2.628 2.059 2.168 3.82 5.248 6.115C5.82 6.494 6.31 6.785 6.574 7.637C6.72 8.104 6.157 9.168 6.061 9.368C5.157 11.27 5.089 12.19 4.926 13.742'
  const GEMINI_SPARK_D = 'M11 1.8 C11.6 6.9 14.1 9.4 19.2 10 C14.1 10.6 11.6 13.1 11 18.2 C10.4 13.1 7.9 10.6 2.8 10 C7.9 9.4 10.4 6.9 11 1.8 Z'

  // Captured live SVG frames directly from the host's own thinking DOM indicator
  const capturedNativeSvgFrames = []
  const MAX_CAPTURED_FRAMES = 240

  const CSS = `
.somnia-web-sleep{display:inline-flex;align-items:center;gap:6px;min-height:28px;margin:6px 0 4px;
  font-family:inherit;font-size:14px;font-weight:400;line-height:20px;color:inherit;
  user-select:none;white-space:nowrap;font-variant-numeric:tabular-nums}
.somnia-web-sleep[data-host="dsh"]{font-size:12px;line-height:22px;color:var(--dsw-alias-label-deep-diving,#365dc2)}
.somnia-web-sleep[data-host="claude"]{font-family:"Anthropic Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:22px;color:var(--text-200,#52514f);--somnia-claude-shine:#c8c7c2}
.somnia-web-sleep[data-host="gemini"]{font-family:"Google Sans Flex","Google Sans",Roboto,inherit;font-size:14px;line-height:22px;color:var(--gem-sys-color--on-surface,#1f1f1f)}
.somnia-web-sleep[data-host="codex"]{font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;line-height:22px;color:var(--text-secondary,#5d5d5d)}
.somnia-web-sleep .somnia-icon{overflow:visible;flex:none;display:inline-flex;align-items:center}
.somnia-web-sleep [data-whale]{transform-origin:35% 75%;animation:somniaMemWag 3.4s ease-in-out infinite}
@keyframes somniaMemWag{0%,100%{transform:rotate(0) translateY(0)}50%{transform:rotate(-6deg) translateY(-1px)}}
.somnia-web-sleep .somnia-dot{width:7px;height:7px;border-radius:50%;background:currentColor;display:inline-block}
.somnia-shimmer{position:relative;display:inline-grid;width:max-content;max-width:100%;color:inherit}
.somnia-shimmer-sweep{position:absolute;inset:0;overflow:hidden;color:var(--dsw-alias-label-deep-diving-shimmer,#dcebff);
  mask-image:linear-gradient(105deg,transparent 0%,black 40% 60%,transparent 100%);
  -webkit-mask-image:linear-gradient(105deg,transparent 0%,black 40% 60%,transparent 100%);
  transform:translate(-100%);animation:somniaDshSweep 1.5s steps(48,end) .3s infinite;pointer-events:none}
.somnia-shimmer-hi{width:100%;height:100%;transform:translate(100%);animation:somniaDshHi 1.5s steps(48,end) .3s infinite}
@keyframes somniaDshSweep{0%{transform:translate(-100%)}66.6667%,to{transform:translate(100%)}}
@keyframes somniaDshHi{0%{transform:translate(100%)}66.6667%,to{transform:translate(-100%)}}
.mem_zzz{position:relative;width:20px;height:14px;flex:none;margin-left:-2px;align-self:center;overflow:visible}
.mem_zzz i{position:absolute;left:0;font-style:italic;font-weight:600;line-height:1;color:currentColor;
  animation:memRise 2.4s ease-in-out infinite;will-change:transform,opacity}
.mem_zzz i:nth-child(1){font-size:6px;left:0;bottom:0;animation-delay:0s}
.mem_zzz i:nth-child(2){font-size:6px;left:5px;bottom:3px;animation-delay:.3s}
.mem_zzz i:nth-child(3){font-size:7px;left:10px;bottom:6px;animation-delay:.6s}
@keyframes memRise{0%{opacity:0;transform:translate(0,0)}25%{opacity:1}70%{opacity:.9}100%{opacity:0;transform:translate(3px,-3px)}}
`

  function isZh() {
    const lang = document.documentElement.lang || navigator.language || ''
    return /^zh/i.test(lang)
  }

  function formatLabel(ms) {
    const mins = Math.floor(Math.max(0, ms) / 60000)
    const hrs = Math.floor(mins / 60)
    const rem = mins % 60
    if (isZh()) {
      if (mins === 0) return `${BRAND.zh} 正在睡眠，刚睡着`
      if (hrs === 0) return `${BRAND.zh} 正在睡眠，已睡 ${mins} 分钟`
      return `${BRAND.zh} 正在睡眠，已睡 ${hrs} 小时 ${rem} 分钟`
    }
    const unit = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
    const prefix = `${BRAND.en} is sleeping · `
    if (mins === 0) return prefix + 'Just fell asleep'
    if (hrs === 0) return prefix + unit(mins, 'minute')
    return prefix + (rem === 0 ? unit(hrs, 'hour') : `${unit(hrs, 'hour')} ${unit(rem, 'minute')}`)
  }

  function tryHarvestNativeThinkingSvg() {
    if (hostKey !== 'gemini' || capturedNativeSvgFrames.length >= MAX_CAPTURED_FRAMES) return
    const walker = document.createTreeWalker || null
    if (!walker || !document.body) return
    const tw = document.createTreeWalker(document.body, 4) // SHOW_TEXT
    let node
    while ((node = tw.nextNode())) {
      if (/(正在深入思考|Thinking)/.test(node.nodeValue || '')) {
        const row = node.parentElement?.parentElement || node.parentElement
        const svg = row?.querySelector?.('svg')
        if (svg && !svg.closest('.somnia-web-sleep')) {
          const html = svg.outerHTML
          if (capturedNativeSvgFrames[capturedNativeSvgFrames.length - 1] !== html) {
            capturedNativeSvgFrames.push(html)
          }
          break
        }
      }
    }
  }

  function iconMarkup() {
    if (hostKey === 'gemini') {
      if (capturedNativeSvgFrames.length >= 12) {
        return `<span class="somnia-icon" data-gem-captured="1" aria-hidden="true">${capturedNativeSvgFrames[0]}</span>`
      }
      return `<svg class="somnia-icon" width="22" height="20" viewBox="0 0 22 20" aria-hidden="true">
        <circle data-gem="0" cx="4.4" cy="10" r="2.1" fill="currentColor"/>
        <circle data-gem="1" cx="11.0" cy="10" r="2.1" fill="currentColor"/>
        <circle data-gem="2" cx="17.6" cy="10" r="2.1" fill="currentColor"/>
        <path data-gem-star="1" d="${GEMINI_SPARK_D}" fill="currentColor" opacity="0"/>
      </svg>`
    }
    if (hostKey === 'claude') {
      return `<svg class="somnia-icon" data-clawd-root="1" width="22" height="19" viewBox="1.5 2 37 32.5" shape-rendering="crispEdges" style="display:block;align-self:center;transform:translateY(-1px);image-rendering:pixelated" aria-hidden="true">
    <g fill="#df8057">
      <rect x="8" y="30" width="2" height="4"/>
      <rect x="12" y="30" width="2" height="4"/>
      <rect x="20" y="30" width="2" height="4"/>
      <rect x="24" y="30" width="2" height="4"/>
    </g>
    <rect data-clawd-torso="1" x="6" y="16" width="22" height="14" fill="#df8057"/>
    <g data-clawd-arms-eyes="1">
      <rect x="2" y="22" width="4" height="4" fill="#df8057"/>
      <rect x="28" y="22" width="4" height="4" fill="#df8057"/>
      <rect x="9" y="20" width="5" height="2" fill="#2a1810"/>
      <rect x="20" y="20" width="5" height="2" fill="#2a1810"/>
    </g>
    <g data-clawd-cap="1">
      <rect x="4" y="13" width="26" height="3" fill="#f7f5ee"/>
      <rect x="4" y="15" width="2" height="1" fill="#e4e0d4"/>
      <rect x="28" y="15" width="2" height="1" fill="#e4e0d4"/>
      <rect x="6" y="11" width="22" height="2" fill="#9e91cb"/>
      <rect x="8" y="9" width="22" height="2" fill="#9e91cb"/>
      <rect x="10" y="7" width="22" height="2" fill="#9e91cb"/>
      <rect x="14" y="5" width="16" height="2" fill="#9e91cb"/>
      <rect x="18" y="3" width="10" height="2" fill="#9e91cb"/>
      <rect x="28" y="5" width="4" height="2" fill="#8878be"/>
      <rect x="30" y="7" width="4" height="2" fill="#8878be"/>
      <rect x="32" y="9" width="4" height="2" fill="#8878be"/>
      <rect x="32" y="11" width="4" height="2" fill="#8878be"/>
      <rect x="34" y="13" width="2" height="2" fill="#8878be"/>
      <rect x="21" y="5" width="1" height="3" fill="#facc15"/>
      <rect x="20" y="6" width="3" height="1" fill="#facc15"/>
      <rect x="12" y="9" width="1" height="3" fill="#facc15"/>
      <rect x="11" y="10" width="3" height="1" fill="#facc15"/>
      <rect x="25" y="10" width="1" height="1" fill="#facc15"/>
      <rect x="17" y="11" width="1" height="1" fill="#facc15"/>
      <g data-clawd-tassel="1">
        <rect x="35" y="15" width="1" height="1" fill="#facc15"/>
        <rect x="34" y="16" width="3" height="1" fill="#facc15"/>
        <rect x="33" y="17" width="5" height="1" fill="#facc15"/>
        <rect x="35" y="17" width="1" height="1" fill="#fef9c3"/>
        <rect x="34" y="18" width="3" height="1" fill="#facc15"/>
        <rect x="35" y="19" width="1" height="1" fill="#facc15"/>
      </g>
    </g>
    <g data-snot="0" style="display:none"><g fill="#e0f5ff" fill-opacity="0.62"><rect x="18" y="24" width="1" height="1"/></g><g fill="#56b2f5" fill-opacity="0.95"><rect x="17" y="24" width="1" height="1"/><rect x="19" y="24" width="1" height="1"/><rect x="18" y="25" width="1" height="1"/></g><g fill="#ffffff"><rect x="18" y="23" width="1" height="1"/></g></g>
    <g data-snot="1" style="display:none"><g fill="#e0f5ff" fill-opacity="0.62"><rect x="19" y="24" width="1" height="1"/><rect x="20" y="24" width="1" height="1"/><rect x="18" y="25" width="1" height="1"/><rect x="19" y="25" width="1" height="1"/><rect x="20" y="25" width="1" height="1"/><rect x="18" y="26" width="1" height="1"/><rect x="19" y="26" width="1" height="1"/><rect x="20" y="26" width="1" height="1"/></g><g fill="#56b2f5" fill-opacity="0.95"><rect x="18" y="23" width="1" height="1"/><rect x="19" y="23" width="1" height="1"/><rect x="20" y="23" width="1" height="1"/><rect x="17" y="24" width="1" height="1"/><rect x="21" y="24" width="1" height="1"/><rect x="17" y="25" width="1" height="1"/><rect x="21" y="25" width="1" height="1"/><rect x="17" y="26" width="1" height="1"/><rect x="21" y="26" width="1" height="1"/><rect x="18" y="27" width="1" height="1"/><rect x="19" y="27" width="1" height="1"/><rect x="20" y="27" width="1" height="1"/></g><g fill="#ffffff"><rect x="18" y="24" width="1" height="1"/></g></g>
    <g data-snot="2"><g fill="#e0f5ff" fill-opacity="0.62"><rect x="19" y="24" width="1" height="1"/><rect x="20" y="24" width="1" height="1"/><rect x="18" y="25" width="1" height="1"/><rect x="19" y="25" width="1" height="1"/><rect x="20" y="25" width="1" height="1"/><rect x="21" y="25" width="1" height="1"/><rect x="17" y="26" width="1" height="1"/><rect x="18" y="26" width="1" height="1"/><rect x="19" y="26" width="1" height="1"/><rect x="20" y="26" width="1" height="1"/><rect x="21" y="26" width="1" height="1"/><rect x="17" y="27" width="1" height="1"/><rect x="18" y="27" width="1" height="1"/><rect x="19" y="27" width="1" height="1"/><rect x="20" y="27" width="1" height="1"/><rect x="21" y="27" width="1" height="1"/><rect x="18" y="28" width="1" height="1"/><rect x="19" y="28" width="1" height="1"/><rect x="20" y="28" width="1" height="1"/></g><g fill="#56b2f5" fill-opacity="0.95"><rect x="18" y="23" width="1" height="1"/><rect x="19" y="23" width="1" height="1"/><rect x="20" y="23" width="1" height="1"/><rect x="17" y="24" width="1" height="1"/><rect x="21" y="24" width="1" height="1"/><rect x="16" y="25" width="1" height="1"/><rect x="22" y="25" width="1" height="1"/><rect x="16" y="26" width="1" height="1"/><rect x="22" y="26" width="1" height="1"/><rect x="16" y="27" width="1" height="1"/><rect x="22" y="27" width="1" height="1"/><rect x="17" y="28" width="1" height="1"/><rect x="21" y="28" width="1" height="1"/><rect x="18" y="29" width="1" height="1"/><rect x="19" y="29" width="1" height="1"/><rect x="20" y="29" width="1" height="1"/></g><g fill="#ffffff"><rect x="18" y="24" width="1" height="1"/><rect x="17" y="25" width="1" height="1"/></g></g></svg>`
    }
    if (hostKey === 'codex') {
      return `<span class="somnia-dot" data-codex-dot="1" aria-hidden="true"></span>`
    }
    return `<svg class="somnia-icon" data-whale="1" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="${WHALE_PATH}" stroke="currentColor" stroke-width="1.2"/>
    </svg>`
  }

  function findTurnTailContainer() {
    const selectors = {
      gemini: ['model-response:last-of-type', '.conversation-container:last-of-type', 'main'],
      claude: ['[data-is-streaming="false"]:last-of-type', '[data-testid="chat-message-content"]:last-of-type', 'main'],
      codex: ['article[data-testid^="conversation-turn-"]:last-of-type', 'main'],
      dsh: ['.ds-markdown:last-of-type', 'main'],
      universal: ['main'],
    }[hostKey]
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel)
      if (nodes.length > 0) return nodes[nodes.length - 1]
    }
    return null
  }

  function isHostCurrentlyThinking() {
    if (document.querySelector('[data-is-streaming="true"], [aria-busy="true"]')) return true
    const text = document.body?.innerText || ''
    return /(正在深入思考|正在深度思考|Thinking\.\.\.|Working\s*\()/.test(text.slice(-600))
  }

  let styleMounted = false
  let rowEl = null
  let sleepStartedAt = null
  let idleTimer = null
  let clockInterval = null
  let rafId = null

  function ease(x) {
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
  }

  function animateRow(nowMs) {
    if (!rowEl) return
    const t = nowMs / 1000


    const capturedSlot = rowEl.querySelector('[data-gem-captured]')
    if (capturedSlot && capturedNativeSvgFrames.length >= 12) {
      const idx = Math.floor(t * 9) % capturedNativeSvgFrames.length // ~0.38x sleepy replay
      capturedSlot.innerHTML = capturedNativeSvgFrames[idx]
    } else {
      const gemDots = rowEl.querySelectorAll('[data-gem]')
      const gemStar = rowEl.querySelector('[data-gem-star]')
      if (gemDots.length === 3 && gemStar) {
        const u = (t % 7.6) / 7.6
        let gather = 0
        if (u >= 0.48 && u < 0.58) gather = ease((u - 0.48) / 0.10)
        else if (u >= 0.58 && u < 0.90) gather = 1
        else if (u >= 0.90) gather = 1 - ease((u - 0.90) / 0.10)
        const xs = [4.4, 11.0, 17.6]
        gemDots.forEach((dot, i) => {
          dot.setAttribute('cx', (xs[i] + (11.0 - xs[i]) * gather).toFixed(2))
          dot.setAttribute('cy', (10.0 + Math.sin(t * 2.6 - i * 1.1) * 2.4 * (1 - gather)).toFixed(2))
          dot.setAttribute('r', Math.max(0.1, 2.1 * (1 - gather * 0.65)).toFixed(2))
          dot.setAttribute('opacity', (gather >= 0.85 ? 0 : 0.78 * (1 - gather * 0.7)).toFixed(2))
        })
        if (gather <= 0.15) gemStar.setAttribute('opacity', '0')
        else {
          const sway = Math.sin(t * 2.1)
          const sc = (0.55 + 0.42 * gather) * (0.9 + 0.12 * (0.5 + 0.5 * sway))
          gemStar.setAttribute('opacity', (0.78 * Math.min(1, (gather - 0.15) / 0.55)).toFixed(2))
          gemStar.setAttribute('transform', `translate(11, 10) rotate(${(sway * 22).toFixed(1)}) scale(${sc.toFixed(3)}) translate(-11, -10)`)
        }
      }
    }

    const cRoot = rowEl.querySelector('[data-clawd-root]')
    if (cRoot) {
      const beat = Math.floor((t % 3.2) / 0.8)
      const torso = cRoot.querySelector('[data-clawd-torso]')
      torso.setAttribute('y', beat === 0 ? '15' : '16')
      torso.setAttribute('height', beat === 0 ? '15' : '14')
      cRoot.querySelector('[data-clawd-arms-eyes]').setAttribute('transform', beat === 0 ? 'translate(0, -1)' : 'translate(0, 0)')
      cRoot.querySelector('[data-clawd-cap]').setAttribute('transform', beat === 0 ? 'translate(0, -1)' : 'translate(0, 0)')
      cRoot.querySelector('[data-clawd-tassel]').setAttribute('transform', beat === 2 ? 'translate(-1, 0)' : 'translate(0, 0)')
      const idx = beat === 0 ? 0 : (beat === 2 ? 2 : 1)
      cRoot.querySelector('[data-snot="0"]').style.display = idx === 0 ? 'inline' : 'none'
      cRoot.querySelector('[data-snot="1"]').style.display = idx === 1 ? 'inline' : 'none'
      cRoot.querySelector('[data-snot="2"]').style.display = idx === 2 ? 'inline' : 'none'
    }
    const dot = rowEl.querySelector('[data-codex-dot]')
    if (dot) {
      const b = 0.5 + 0.5 * Math.sin(t * 2.0)
      dot.style.opacity = (0.25 + b * 0.75).toFixed(2)
      dot.style.transform = `scale(${(0.7 + b * 0.5).toFixed(3)})`
    }
    if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(animateRow)
  }

  function unmountSleepRow() {
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
    rafId = null
    if (rowEl && rowEl.parentNode) rowEl.parentNode.removeChild(rowEl)
    rowEl = null
    sleepStartedAt = null
    if (clockInterval) {
      clearInterval(clockInterval)
      clockInterval = null
    }
  }

  function mountSleepRow() {
    if (isHostCurrentlyThinking()) {
      scheduleIdle()
      return
    }
    const anchor = findTurnTailContainer()
    if (!anchor) return
    if (!styleMounted) {
      const st = document.createElement('style')
      st.textContent = CSS
      document.head.appendChild(st)
      styleMounted = true
    }
    unmountSleepRow()
    sleepStartedAt = Date.now()
    rowEl = document.createElement('div')
    rowEl.className = 'somnia-web-sleep'
    rowEl.dataset.host = hostKey
    rowEl.setAttribute('role', 'status')
    rowEl.setAttribute('aria-live', 'polite')
    const lbl0 = formatLabel(0)
    const labelHtml = (hostKey === 'dsh' || hostKey === 'universal')
      ? `<span class="somnia-shimmer"><span class="somnia-label">${lbl0}</span><span class="somnia-shimmer-sweep" aria-hidden="true"><span class="somnia-shimmer-hi somnia-label-hi">${lbl0}</span></span></span>`
      : `<span class="somnia-label">${lbl0}</span>`
    rowEl.innerHTML = `${iconMarkup()}${labelHtml}<span class="mem_zzz" aria-hidden="true"><i>z</i><i>z</i><i>z</i></span>`
    anchor.appendChild(rowEl)
    if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(animateRow)
    clockInterval = setInterval(() => {
      if (!rowEl || sleepStartedAt === null) return
      if (isHostCurrentlyThinking()) {
        resetActivity()
        return
      }
      const nextLbl = formatLabel(Date.now() - sleepStartedAt)
      const labelNode = rowEl.querySelector('.somnia-label')
      const hiNode = rowEl.querySelector('.somnia-label-hi')
      if (labelNode) labelNode.textContent = nextLbl
      if (hiNode) hiNode.textContent = nextLbl
    }, 30000)
  }

  function scheduleIdle() {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(mountSleepRow, DEFAULT_IDLE_MS)
  }

  function resetActivity() {
    unmountSleepRow()
    scheduleIdle()
  }

  for (const evt of ['keydown', 'submit', 'paste']) {
    window.addEventListener(evt, resetActivity, { passive: true, capture: true })
  }
  const observer = new MutationObserver(() => {
    tryHarvestNativeThinkingSvg()
    if (rowEl && isHostCurrentlyThinking()) resetActivity()
  })
  observer.observe(document.documentElement, { childList: true, subtree: true })
  scheduleIdle()
})()
