#!/usr/bin/env node
// Rebuilds docs/media/demo.gif from Somnia's real code. No paid calls.
//   node docs/media/demo/build.mjs
// Needs Node 22+, google-chrome (headless) and ffmpeg on PATH. Takes about a minute.
//
// What is real: the hook script that captures a prompt, the consolidation request/verification/storage,
// the Dream Journal web page (two screenshots of it) and the context block the hook returns in a later session.
// What is scripted: the two lines the user types, the agent's reply line (`pnpm install`), and the model that
// answers the consolidation request (a local stand-in server, fake-model.mjs, so no provider or key is needed).
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const OUT = path.resolve(HERE, '..', 'demo.gif')
const WORK = path.join(os.tmpdir(), 'somnia-demo')
fs.rmSync(WORK, { recursive: true, force: true })
fs.mkdirSync(WORK, { recursive: true })
const W = 1000, H = 562, BAR = 52
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const home = path.join(WORK, 'home'), store = path.join(WORK, '.somnia'), project = path.join(WORK, 'tasklet')
fs.mkdirSync(path.join(home, '.claude'), { recursive: true })
fs.mkdirSync(store); fs.mkdirSync(project)
const env = { ...process.env, HOME: home, SOMNIA_DIR: store }
for (const k of ['SOMNIA_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SOMNIA_BASE_URL']) delete env[k]

const children = []
const spawnBg = (cmd, args, opts) => { const c = spawn(cmd, args, { stdio: 'ignore', ...opts }); children.push(c); return c }
const hook = (sessionId, prompt) => execFileSync('node', [path.join(ROOT, 'packages/mcp/hook-runner.js'), '--host', 'claude', '--event', 'UserPromptSubmit'], {
  env, encoding: 'utf8', input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: sessionId, cwd: project, prompt }),
})

async function cdp(extraArgs = []) {
  const port = 9500 + Math.floor(Math.random() * 400)
  const chrome = spawnBg('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`,
    `--user-data-dir=${path.join(WORK, 'chrome-' + port)}`, ...extraArgs, 'about:blank'])
  let target
  for (let i = 0; i < 60 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page') } catch {} }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0; const pending = new Map()
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } })
  const send = (method, params = {}) => new Promise((r) => { id += 1; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.result?.value
  const png = async (file) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(s.result.data, 'base64')) }
  await send('Page.enable')
  return { send, evaluate, png, close: () => { ws.close(); chrome.kill('SIGKILL') } }
}

try {
  // ---- Session 1: the real hook captures the prompt -------------------------------------------------------
  const PROMPT1 = 'Always use pnpm in this project, never npm. Now set up the test script.'
  hook('session-1', PROMPT1)

  // ---- Consolidation through the real Dream Journal, with a local stand-in model ---------------------------
  spawnBg('node', [path.join(HERE, 'fake-model.mjs'), path.join(WORK, 'port')])
  for (let i = 0; i < 50 && !fs.existsSync(path.join(WORK, 'port')); i++) await sleep(100)
  const modelPort = fs.readFileSync(path.join(WORK, 'port'), 'utf8')
  const uiPort = 4600 + Math.floor(Math.random() * 300)
  spawnBg('node', [path.join(ROOT, 'bin/somnia.mjs'), 'ui', '--no-open', '--port', String(uiPort), '--provider', 'env'],
    { env: { ...env, SOMNIA_API_KEY: 'demo-not-a-real-key', SOMNIA_BASE_URL: `http://127.0.0.1:${modelPort}` } })
  const uiUrl = `http://127.0.0.1:${uiPort}`
  for (let i = 0; i < 50; i++) { try { await fetch(uiUrl); break } catch { await sleep(200) } }

  const ui = await cdp()
  const UI_W = 700, UI_H = Math.round((H - BAR - 30) * 700 / W)
  await ui.send('Emulation.setDeviceMetricsOverride', { width: UI_W, height: UI_H, deviceScaleFactor: W / UI_W, mobile: false })
  await ui.send('Page.navigate', { url: uiUrl }); await sleep(2000)
  await ui.evaluate(`document.querySelector('[data-tab=memories]').click()`); await sleep(500)
  await ui.png(path.join(WORK, 'journal-before.png'))
  const btn = await ui.evaluate(`(() => { const r = document.querySelector('#dream-now-btn').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
  await ui.evaluate(`document.querySelector('#dream-now-btn').click()`); await sleep(2500)
  await ui.evaluate(`window.scrollTo(0, document.querySelector('.entry, .memory-card, [class*=memory]')?.getBoundingClientRect().top + window.scrollY - 150 || 330)`); await sleep(500)
  await ui.png(path.join(WORK, 'journal-after.png'))
  const shownMemory = await ui.evaluate(`document.body.innerText`)
  if (!/pnpm/.test(shownMemory)) throw new Error('consolidation did not produce the pnpm memory')
  ui.close()

  // ---- Session 2: the real hook returns the memory as context ----------------------------------------------
  const PROMPT2 = 'Add a stats module and get the dependencies installed'
  const hookOut = JSON.parse(hook('session-2', PROMPT2))
  const context = hookOut.hookSpecificOutput.additionalContext
  fs.writeFileSync(path.join(WORK, 'session2-hook-output.json'), JSON.stringify(hookOut, null, 2))
  console.log('hook output in session 2:\n' + context)

  // ---- Frames ----------------------------------------------------------------------------------------------
  const fileUrl = (f) => 'file://' + path.join(WORK, f)
  const page = `<!doctype html><meta charset=utf-8><style>
  *{box-sizing:border-box} body{margin:0;width:${W}px;height:${H}px;background:#0e1016;overflow:hidden;font-family:'Noto Sans','Noto Sans CJK SC',sans-serif;position:relative}
  #bar{height:${BAR}px;background:#1b1f2b;display:flex;align-items:center;gap:14px;padding:0 22px;color:#e8eaf2;font-size:22px;font-weight:600;border-bottom:1px solid #2c3243}
  #n{background:#6d7cff;color:#fff;border-radius:50%;width:30px;height:30px;display:flex;align-items:center;justify-content:center;font-size:18px}
  #term{padding:22px 28px;font-family:'JetBrains Mono','DejaVu Sans Mono','Noto Sans Mono CJK SC',monospace;color:#d7dae6;font-size:22px;line-height:1.5;white-space:pre-wrap;height:${H - BAR}px}
  .you{color:#8fb4ff}.ag{color:#7fe3a1}.dim{color:#8a90a6}.sm{color:#c7a6ff}
  .ctx{margin:18px 0 6px;border:1.5px solid #5b4aa8;background:#171229;border-radius:10px;padding:12px 16px;font-size:17px;line-height:1.45;color:#e2d9ff}
  .ctx b{display:block;color:#c7a6ff;font-size:16px;margin-bottom:6px;font-weight:600}
  .cur{display:inline-block;width:11px;height:24px;background:#d7dae6;vertical-align:-4px}
  #shot{display:none;position:absolute;left:0;top:${BAR}px;width:${W}px;height:${H - BAR - 30}px;object-fit:cover;object-position:top}
  #foot{position:absolute;left:0;right:0;bottom:0;height:30px;background:#1b1f2b;color:#aab0c6;font-size:14px;white-space:nowrap;display:flex;align-items:center;padding:0 22px;border-top:1px solid #2c3243}
  #ring{display:none;position:absolute;width:46px;height:46px;border:4px solid #ff6b57;border-radius:50%;margin:-23px 0 0 -23px}
  </style><div id=bar><span id=n></span><span id=cap></span></div><div id=term></div><img id=shot><div id=ring></div><div id=foot>Real: Somnia's hook, journal and context block. Scripted: the model's answer and the agent line. No paid calls.</div>
  <script>
  const esc=(s)=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
  window.draw=async(s)=>{
    document.getElementById('n').textContent=s.n; document.getElementById('cap').textContent=s.cap;
    const shot=document.getElementById('shot'), term=document.getElementById('term'), ring=document.getElementById('ring');
    shot.style.display=s.img?'block':'none'; if(s.img){shot.src=s.img; await shot.decode()} term.style.display=s.img?'none':'block';
    ring.style.display=s.ring?'block':'none'; if(s.ring){ring.style.left=s.ring[0]+'px';ring.style.top=(${BAR}+s.ring[1])+'px'}
    if(s.img) return;
    let h='<span class=dim>'+esc(s.title)+'</span>\\n\\n';
    h+='<span class=you>you ▸ </span>'+esc(s.you)+(s.cursor==='you'?'<span class=cur></span>':'')+'\\n';
    if(s.ctx) h+='<div class=ctx><b>Somnia adds this to the agent\\'s context (real hook output):</b>'+esc(s.ctx)+'</div>';
    if(s.agent!==undefined) h+='<span class=ag>agent (scripted) ▸ </span>$ '+esc(s.agent)+(s.cursor==='agent'?'<span class=cur></span>':'');
    term.innerHTML=h;
  }
  </script>`
  fs.writeFileSync(path.join(WORK, 'frames.html'), page)
  const fr = await cdp([`--window-size=${W},${H}`])
  await fr.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false })
  await fr.send('Page.navigate', { url: 'file://' + path.join(WORK, 'frames.html') }); await sleep(800)

  const frames = []   // { file, dur }
  let k = 0
  const snap = async (state, dur) => { await fr.evaluate(`draw(${JSON.stringify(state)})`); await sleep(60); const f = path.join(WORK, `f${String(k++).padStart(3, '0')}.png`); await fr.png(f); frames.push({ f, dur }) }
  const cap1 = { n: '1', cap: 'Session 1 · You tell your agent a rule' }
  const cap2 = { n: '2', cap: 'After idle time or one click: it becomes a memory, with your words as proof' }
  const cap3 = { n: '3', cap: 'Session 2, a week later: the memory is already in the agent\'s context' }
  const t1 = '~/tasklet · Monday'
  const t2 = '~/tasklet · a week later'

  // scene 1: typing
  for (let i = 0; i <= PROMPT1.length; i += 4) await snap({ ...cap1, title: t1, you: PROMPT1.slice(0, i), cursor: 'you' }, 0.1)
  await snap({ ...cap1, title: t1, you: PROMPT1 }, 1.4)
  // scene 2: Dream Journal
  await snap({ ...cap2, img: fileUrl('journal-before.png') }, 1.4)
  await snap({ ...cap2, img: fileUrl('journal-before.png'), ring: btn.map((v) => v * W / UI_W) }, 0.7)
  await snap({ ...cap2, img: fileUrl('journal-after.png') }, 4.2)
  // scene 3: later session
  for (let i = 0; i <= PROMPT2.length; i += 4) await snap({ ...cap3, title: t2, you: PROMPT2.slice(0, i), cursor: 'you' }, 0.1)
  await snap({ ...cap3, title: t2, you: PROMPT2 }, 0.6)
  await snap({ ...cap3, title: t2, you: PROMPT2, ctx: context }, 2.6)
  const reply = 'pnpm install'
  for (let i = 0; i <= reply.length; i += 3) await snap({ ...cap3, title: t2, you: PROMPT2, ctx: context, agent: reply.slice(0, i), cursor: 'agent' }, 0.1)
  await snap({ ...cap3, title: t2, you: PROMPT2, ctx: context, agent: reply }, 3.2)
  fr.close()

  // ---- GIF -------------------------------------------------------------------------------------------------
  const HOLD_END = frames.at(-1).dur
  const list = frames.slice(0, -1).map((x) => `file '${x.f}'\nduration ${x.dur}`).join('\n') + `\nfile '${frames.at(-1).f}'\nduration 0.05\nfile '${frames.at(-1).f}'\n` 
  fs.writeFileSync(path.join(WORK, 'frames.txt'), list)
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(WORK, 'frames.txt'),
    '-vf', `fps=20,tpad=stop_mode=clone:stop_duration=${HOLD_END},scale=860:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
    '-loop', '0', OUT])
  const total = frames.reduce((s, x) => s + x.dur, 0)
  console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, about ${total.toFixed(0)} s)`)

} finally {
  for (const c of children) { try { c.kill('SIGKILL') } catch {} }
  if (!process.env.SOMNIA_DEMO_KEEP) fs.rmSync(WORK, { recursive: true, force: true })
}
