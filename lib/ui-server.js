/**
 * Zero-dependency local Dream Journal & Multi-Host Control Page (`somnia ui`).
 *
 * Binds strictly to 127.0.0.1 with an ephemeral CSRF token (`X-Somnia-Token`).
 * Keeps host AI interfaces 100% pure while giving users a calm notebook-like page
 * to inspect memories by host niche, toggle host sharing, or roll back snapshots.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createSomnia, resolveSomniaDir } from '../packages/core/src/somnia.js'
import { detectHosts, installHosts, uninstallHosts } from './installer.js'

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > 1_048_576) {
        req.destroy()
        reject(new Error('Payload too large'))
      }
    })
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}) } catch (e) { reject(e) }
    })
    req.on('error', reject)
  })
}

function renderHtml(csrfToken, nonce, lang) {
  const t = (zh, en) => lang === 'zh-CN' ? zh : en
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Somnia · ${t('梦境手账', 'Dream Journal')}</title>
<style>
:root {
  --bg: #f8f7f4;
  --card: #ffffff;
  --border: #e6e3dc;
  --text: #1e2430;
  --muted: #687082;
  --accent: #3b5bdb;
  --accent-soft: #edf2ff;
  --danger: #c92a2a;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  line-height: 1.55;
}
header {
  max-width: 980px;
  margin: 0 auto;
  padding: 28px 24px 16px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
}
h1 { margin: 0; font-size: 22px; font-weight: 650; letter-spacing: -0.01em; }
.sub { font-size: 13px; color: var(--muted); margin-top: 2px; }
main { max-width: 980px; margin: 0 auto; padding: 0 24px 56px; }
.tabs { display: flex; gap: 8px; border-bottom: 1px solid var(--border); margin-bottom: 20px; }
.tab-btn {
  border: none; background: none; padding: 10px 14px; font-size: 14px; font-weight: 500;
  color: var(--muted); cursor: pointer; border-bottom: 2px solid transparent;
}
.tab-btn.active { color: var(--text); border-bottom-color: var(--accent); font-weight: 600; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 14px; }
.card {
  background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
}
.row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.badge {
  display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 600; background: #eef1f6; color: #475569;
}
.badge.ok { background: #e6fcf5; color: #087f5b; }
.badge.priv { background: #fff4e6; color: #d9480f; }
button.btn {
  border: 1px solid var(--border); background: #fff; color: var(--text);
  padding: 5px 11px; border-radius: 8px; font-size: 12px; cursor: pointer;
}
button.btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
button.btn.danger { color: var(--danger); }
select, input[type="text"], input[type="number"] {
  border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font-size: 13px; background: #fff;
}
.pills { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 14px; }
.pill {
  border: 1px solid var(--border); background: #fff; border-radius: 999px;
  padding: 4px 12px; font-size: 12px; cursor: pointer; color: var(--muted);
}
.pill.active { background: var(--text); color: #fff; border-color: var(--text); }
.entry-card { margin-bottom: 10px; }
.quote { font-size: 12px; color: var(--muted); border-left: 2px solid var(--border); padding-left: 10px; margin-top: 8px; }
pre.report {
  background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px;
  font-size: 12.5px; white-space: pre-wrap; overflow-x: auto;
}
.preview-box {
  margin-top: 10px; padding: 10px 12px; border-radius: 8px; background: #fafaf9; border: 1px dashed var(--border);
  min-height: 40px; display: flex; align-items: center; gap: 8px; font-size: 13px;
}
@keyframes wag { 0%,100%{transform:rotate(0)} 50%{transform:rotate(-6deg) translateY(-1px)} }
@keyframes nod { 0%,100%{transform:translateY(0) rotate(0)} 50%{transform:translateY(1.5px) rotate(5deg)} }
@keyframes pulseDot { 0%,100%{opacity:.32;transform:scale(.82)} 50%{opacity:.95;transform:scale(1.06)} }
</style>
</head>
<body>
<header>
  <div>
    <h1>Somnia · ${t('梦境手账', 'Dream Journal')}</h1>
    <div class="sub" id="store-meta">${t('正在读取本地记忆库…', 'Loading local memories…')}</div>
    <div class="sub" id="operation-status" role="status"></div>
  </div>
  <div class="row">
    <label style="font-size:13px;color:var(--muted)">${t('空闲分钟数', 'Idle minutes')}
      <input type="number" id="idle-input" min="0" max="240" style="width:68px">
    </label>
    <button class="btn" id="save-idle-btn">${t('保存', 'Save')}</button>
    <button class="btn primary" id="dream-now-btn">${t('整理本地记忆', 'Consolidate locally')}</button>
  </div>
</header>
<main>
  <div class="tabs">
    <button class="tab-btn active" data-tab="hosts">${t('客户端', 'Clients')}</button>
    <button class="tab-btn" data-tab="memories">${t('记忆', 'Memories')}</button>
    <button class="tab-btn" data-tab="dreams">${t('报告与快照', 'Reports and snapshots')}</button>
  </div>

  <section id="tab-hosts">
    <div class="grid" id="hosts-grid"></div>
  </section>

  <section id="tab-memories" style="display:none">
    <div class="row" style="margin-bottom:12px">
      <div class="pills" id="host-pills"></div>
      <input type="text" id="search-box" placeholder="${t('搜索记忆或范围…', 'Search memories or scopes…')}" style="min-width:220px">
    </div>
    <div id="entries-list"></div>
  </section>

  <section id="tab-dreams" style="display:none">
    <div class="row" style="margin-bottom:12px">
      <strong>${t('快照历史', 'Snapshot history')}</strong>
    </div>
    <div class="pills" id="snapshots-list"></div>
    <h3 style="font-size:15px;margin:18px 0 8px">${t('最近一次整理报告', 'Latest consolidation report')}</h3>
    <pre class="report" id="dream-report">${t('暂无报告', 'No report yet')}</pre>
  </section>
</main>
<script nonce="${nonce}">
const TOKEN = ${JSON.stringify(csrfToken)};
const isZh = ${lang === 'zh-CN'};
const t = (zh, en) => isZh ? zh : en;
const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'};
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);
let stateData = null;
let activeHostFilter = 'all';

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Somnia-Token': TOKEN },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || t('操作失败', 'Operation failed'));
  return result;
}

function previewBadgeHtml(hostId) {
  if (hostId === 'dsh') {
    return '<span style="color:#365dc2;font-size:12px;display:inline-flex;align-items:center;gap:6px"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" style="animation:wag 3.4s ease-in-out infinite"><path d="M8.844 13.742C8.967 12.328 8.45 10.4 8.45 9.65C8.45 8.94 8.88 8.43 9.6 8.43C11.285 8.43 12.106 8.281 12.685 8.104C13.71 7.791 14.585 6.768 15.055 5.945C15.137 5.803 14.99 5.641 14.829 5.671C13.829 5.86 12.828 5.376 11.827 4.978C10.659 4.514 9.491 4.707 8.935 4.876C8.805 4.915 8.658 4.819 8.636 4.686C8.468 3.643 7.405 2.615 5.498 2.238C4.54 2.048 3.748 1.574 3.347 1.202C3.252 1.113 3.088 1.125 3.03 1.242C2.628 2.059 2.168 3.82 5.248 6.115C5.82 6.494 6.31 6.785 6.574 7.637C6.72 8.104 6.157 9.168 6.061 9.368C5.157 11.27 5.089 12.19 4.926 13.742" stroke="currentColor" stroke-width="1.2"/></svg>deepseek 正在睡眠，已睡 42 分钟 <i style="font-size:10px">zzz</i></span>';
  }
  if (hostId === 'claude') {
    return '<span style="color:#52514f;font-size:13.5px;display:inline-flex;align-items:center;gap:6px"><svg width="21" height="18" viewBox="1.5 2 37 32.5" shape-rendering="crispEdges"><rect x="8" y="30" width="2" height="4" fill="#df8057"/><rect x="12" y="30" width="2" height="4" fill="#df8057"/><rect x="20" y="30" width="2" height="4" fill="#df8057"/><rect x="24" y="30" width="2" height="4" fill="#df8057"/><rect x="6" y="16" width="22" height="14" fill="#df8057"/><rect x="2" y="22" width="4" height="4" fill="#df8057"/><rect x="28" y="22" width="4" height="4" fill="#df8057"/><rect x="9" y="20" width="5" height="2" fill="#2a1810"/><rect x="20" y="20" width="5" height="2" fill="#2a1810"/><rect x="4" y="13" width="26" height="3" fill="#f7f5ee"/><rect x="6" y="11" width="22" height="2" fill="#9e91cb"/><rect x="8" y="9" width="22" height="2" fill="#9e91cb"/><rect x="10" y="7" width="22" height="2" fill="#9e91cb"/><rect x="14" y="5" width="16" height="2" fill="#9e91cb"/><rect x="18" y="3" width="10" height="2" fill="#9e91cb"/><rect x="28" y="5" width="4" height="2" fill="#8878be"/><rect x="30" y="7" width="4" height="2" fill="#8878be"/><rect x="32" y="9" width="4" height="4" fill="#8878be"/><rect x="34" y="13" width="2" height="2" fill="#8878be"/><rect x="21" y="5" width="1" height="3" fill="#facc15"/><rect x="20" y="6" width="3" height="1" fill="#facc15"/><rect x="33" y="17" width="5" height="1" fill="#facc15"/><rect x="34" y="16" width="3" height="3" fill="#facc15"/><rect x="17" y="24" width="5" height="5" fill="#e0f5ff" fill-opacity="0.7"/><rect x="18" y="23" width="3" height="1" fill="#56b2f5"/><rect x="18" y="29" width="3" height="1" fill="#56b2f5"/><rect x="16" y="25" width="1" height="3" fill="#56b2f5"/><rect x="22" y="25" width="1" height="3" fill="#56b2f5"/></svg>Claude 正在睡眠，已睡 42 分钟 <i style="font-size:10px">zzz</i></span>';
  }
  if (hostId === 'codex') {
    return '<span style="color:#52525b;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;display:inline-flex;align-items:center;gap:7px"><span style="width:7px;height:7px;border-radius:50%;background:#52525b;display:inline-block;animation:pulseDot 3.2s ease-in-out infinite"></span>Codex 正在睡眠，已睡 42 分钟 <i style="font-size:10px">zzz</i></span>';
  }
  if (hostId === 'gemini') {
    return '<span style="color:#1f1f1f;font-size:13.5px;display:inline-flex;align-items:center;gap:6px"><svg width="18" height="16" viewBox="0 0 22 20" style="animation:nod 3.4s ease-in-out infinite"><circle cx="4.4" cy="10" r="2.1" fill="#1f1f1f"/><circle cx="11.0" cy="8.2" r="2.1" fill="#1f1f1f"/><circle cx="17.6" cy="10" r="2.1" fill="#1f1f1f"/></svg>Gemini 正在睡眠，已睡 42 分钟 <i style="font-size:10px">zzz</i></span>';
  }
  return '<span style="color:#64748b;font-size:12px">' + t('无客户端状态预览', 'No client status preview') + '</span>';
}

function reportError(err) {
  document.getElementById('operation-status').textContent = err.message;
}

function renderAll() {
  if (!stateData) return;
  document.getElementById('store-meta').textContent =
    stateData.dir + ' · ' + stateData.entries.length + t(' 条记忆 / ', ' memories / ') + stateData.episodesCount + t(' 条片段', ' excerpts');
  document.getElementById('idle-input').value = stateData.state.idleMinutes;

  const hg = document.getElementById('hosts-grid');
  hg.innerHTML = '';
  for (const h of stateData.hostsDetected) {
    const div = document.createElement('div');
    div.className = 'card';
    div.innerHTML = \`
      <div class="row">
        <strong>\${esc(h.name)}</strong>
        <span class="badge \${h.installed ? 'ok' : ''}">\${h.installed ? t('已接入', 'Connected') : (h.detected ? t('已检测到', 'Detected') : t('未检测到', 'Not detected'))}</span>
      </div>
      <div class="preview-box">\${previewBadgeHtml(h.id)}</div>
      <div class="row" style="margin-top:12px">
        \${h.managed
          ? \`<button class="btn danger" data-role="uninstall" data-host="\${esc(h.id)}">\${t('卸载此端', 'Uninstall')}</button>\`
          : h.installed
            ? t('由其他方式安装', 'Installed outside this journal')
            : \`<button class="btn primary" data-role="install" data-host="\${esc(h.id)}">\${t('预览安装', 'Preview setup')}</button>\`}
      </div>
    \`;
    hg.appendChild(div);
  }

  // Host filter pills
  const pills = document.getElementById('host-pills');
  const filterOptions = [
    ['all', t('全部记忆', 'All memories')],
    ['dsh', 'DeepSeek'],
    ['claude', 'Claude'],
    ['codex', 'Codex'],
    ['gemini', 'Gemini'],
    ['private', t('私有', 'Private')],
  ];
  pills.innerHTML = filterOptions.map(([k, label]) =>
    \`<button class="pill \${activeHostFilter === k ? 'active' : ''}" data-filter="\${k}">\${label}</button>\`
  ).join('');

  const q = document.getElementById('search-box').value.trim().toLowerCase();
  const listEl = document.getElementById('entries-list');
  listEl.innerHTML = '';
  const filtered = stateData.entries.filter((e) => {
    if (activeHostFilter === 'private' && e.visibility === 'shared' && e.sharedByUser === true) return false;
    if (!['all', 'private'].includes(activeHostFilter) && (e.originHost || '') !== activeHostFilter) return false;
    if (q && !(e.text + ' ' + JSON.stringify(e.scope || '')).toLowerCase().includes(q)) return false;
    return true;
  });

  if (filtered.length === 0) {
    listEl.textContent = t('没有符合条件的记忆。', 'No matching memories.');
  } else {
    for (const e of filtered) {
      const card = document.createElement('div');
      card.className = 'card entry-card';
      const isPriv = e.visibility !== 'shared' || e.sharedByUser !== true;
      card.innerHTML = \`
        <div class="row">
          <div>
            <span class="badge">\${esc(e.section)}</span>
            \${e.originHost ? \`<span class="badge">\${esc(e.originHost)}</span>\` : ''}
            <span class="badge \${isPriv ? 'priv' : 'ok'}">\${isPriv ? t('私有', 'Private') : t('跨端共享', 'Shared')}</span>
          </div>
          <div class="row">
            <button class="btn" data-entry-act="toggle-vis" data-id="\${esc(e.id)}" data-vis="\${isPriv ? 'shared' : 'host-only'}">\${isPriv ? t('共享这条', 'Share this memory') : t('停止共享', 'Stop sharing')}</button>
            <button class="btn" data-entry-act="pin" data-id="\${esc(e.id)}" data-pinned="\${!e.pinned}">\${e.pinned ? t('取消置顶', 'Unpin') : t('置顶', 'Pin')}</button>
            <button class="btn danger" data-entry-act="forget" data-id="\${esc(e.id)}">\${t('删除记忆条目', 'Remove entry')}</button>
          </div>
        </div>
        <div style="margin-top:8px;font-size:14px">\${esc(e.text)}</div>
        \${e.source?.quote ? \`<div class="quote">\${t('原话', 'Source quote')} · \${esc(e.source.quote)}</div>\` : ''}
      \`;
      listEl.appendChild(card);
    }
  }

  document.getElementById('dream-report').textContent = stateData.report || t('暂无报告', 'No report yet');
  const snaps = document.getElementById('snapshots-list');
  snaps.innerHTML = (stateData.snapshots || []).map((s) =>
    \`<button class="pill" data-restore="\${esc(s)}">\${t('恢复', 'Restore')} \${esc(s.replace('.json', ''))}</button>\`
  ).join('') || t('暂无快照', 'No snapshots yet');
}

async function refresh() {
  stateData = await api('/api/overview');
  renderAll();
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const target = btn.dataset.tab;
    ['hosts', 'memories', 'dreams'].forEach((t) => {
      document.getElementById('tab-' + t).style.display = t === target ? '' : 'none';
    });
  });
});

document.getElementById('save-idle-btn').addEventListener('click', () => (async () => {
  const idleMinutes = Number(document.getElementById('idle-input').value || 10);
  await api('/api/config', { idleMinutes });
  await refresh();
})().catch(reportError));

document.getElementById('dream-now-btn').addEventListener('click', () => (async () => {
  await api('/api/dream', {});
  await refresh();
})().catch(reportError));

document.getElementById('search-box').addEventListener('input', renderAll);

document.addEventListener('click', (ev) => (async () => {
  const installBtn = ev.target.closest('button[data-role="install"]');
  if (installBtn) {
    const host = installBtn.dataset.host;
    const preview = await api('/api/install', { host, preview: true });
    const files = preview.plan.files.join('\\n');
    if (!window.confirm(t('安装到 ', 'Install for ') + host + '\\n\\n' + files)) return;
    await api('/api/install', { host });
    await refresh();
    return;
  }
  const uninstallBtn = ev.target.closest('button[data-role="uninstall"]');
  if (uninstallBtn) {
    await api('/api/uninstall', { host: uninstallBtn.dataset.host });
    await refresh();
    return;
  }
  const pill = ev.target.closest('button[data-filter]');
  if (pill) {
    activeHostFilter = pill.dataset.filter;
    renderAll();
    return;
  }
  const entryBtn = ev.target.closest('button[data-entry-act]');
  if (entryBtn) {
    const act = entryBtn.dataset.entryAct;
    const id = entryBtn.dataset.id;
    if (act === 'toggle-vis') {
      const visibility = entryBtn.dataset.vis;
      if (visibility === 'shared' && !window.confirm(t('允许其他已连接的客户端读取这条记忆？', 'Allow other connected clients to read this memory?'))) return;
      await api('/api/entry', { action: 'edit', id, visibility });
    }
    if (act === 'pin') await api('/api/entry', { action: 'pin', id, pinned: entryBtn.dataset.pinned === 'true' });
    if (act === 'forget') await api('/api/entry', { action: 'forget', id });
    await refresh();
    return;
  }
  const restoreBtn = ev.target.closest('button[data-restore]');
  if (restoreBtn) {
    if (!window.confirm(t('从这个快照恢复记忆库？', 'Restore the memory store from this snapshot?'))) return;
    await api('/api/restore', { name: restoreBtn.dataset.restore });
    await refresh();
  }
})().catch(reportError));

refresh().catch(reportError);
</script>
</body>
</html>`
}

export async function startUiServer({
  dir = resolveSomniaDir(),
  port = 0,
  openBrowser = false,
  locale,
} = {}) {
  const token = randomBytes(24).toString('hex')
  const somnia = createSomnia({ dir })
  const lang = /^zh/i.test(locale || Intl.DateTimeFormat().resolvedOptions().locale) ? 'zh-CN' : 'en'

  const server = http.createServer(async (req, res) => {
    const host = `127.0.0.1:${server.address().port}`
    const origin = `http://${host}`
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: 'Forbidden' }))
      return
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (req.method === 'GET' && url.pathname === '/') {
      const nonce = randomBytes(18).toString('base64')
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      })
      res.end(renderHtml(token, nonce, lang))
      return
    }

    if (req.headers['x-somnia-token'] !== token) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Forbidden' }))
      return
    }

    try {
      if (req.method === 'GET' && url.pathname === '/api/overview') {
        const reportPath = path.join(dir, 'dream-report.md')
        const payload = {
          dir,
          state: await somnia.action({ action: 'state' }),
          hostsDetected: detectHosts({ somniaDir: dir }),
          entries: await somnia.action({ action: 'list', limit: 200 }),
          episodesCount: somnia.episodes().length,
          snapshots: await somnia.action({ action: 'snapshots' }),
          report: fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : '',
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(payload))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/config') {
        const body = await readBody(req)
        const out = await somnia.action({ idleMinutes: body.idleMinutes, action: 'config' })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(out))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/install') {
        const body = await readBody(req)
        const out = installHosts({ targets: body.host ? [body.host] : [], dryRun: body.preview === true, somniaDir: dir })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(out))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/uninstall') {
        const body = await readBody(req)
        const out = uninstallHosts({ targets: body.host ? [body.host] : [], somniaDir: dir })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(out))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/entry') {
        const body = await readBody(req)
        const allowed = ['save', 'edit', 'pin', 'hide', 'show', 'forget']
        if (!allowed.includes(body.action)) throw new Error('Disallowed entry action')
        const out = await somnia.action(body)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(out))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/restore') {
        const body = await readBody(req)
        const out = await somnia.action({ action: 'restore', name: body.name })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(out))
        return
      }
      if (req.method === 'POST' && url.pathname === '/api/dream') {
        const out = await somnia.action({ action: 'dream' })
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(out))
        return
      }
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Not Found' }))
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: String(err?.message || err) }))
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const addr = server.address()
  const url = `http://127.0.0.1:${addr.port}`

  if (openBrowser) {
    const opener = process.platform === 'darwin' ? 'open' : (process.platform === 'win32' ? 'cmd' : 'xdg-open')
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url]
    try { spawn(opener, args, { stdio: 'ignore', detached: true }).unref() } catch {}
  }

  return { server, url, token, port: addr.port }
}
