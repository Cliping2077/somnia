import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Script } from 'node:vm'
import { detectHosts, installHosts, uninstallHosts } from './installer.js'
import { startUiServer } from './ui-server.js'

test('sniffer accurately detects installed hosts, preserves user configs on install, and cleanly uninstalls per host', (t) => {
  // macOS exposes /var through a system symlink. Use the physical fixture path
  // so this test exercises regular configuration files and directories.
  const fakeHome = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'somnia-installer-home-'))
  t.after(() => fs.rmSync(fakeHome, { recursive: true, force: true }))
  const somniaDir = path.join(fakeHome, '.somnia', 'memory')

  // Seed mock existing software with pre-existing third-party configs that MUST NOT be clobbered
  fs.mkdirSync(path.join(fakeHome, 'Documents', 'deepseek-harness', 'default-workspace'), { recursive: true })
  fs.mkdirSync(path.join(fakeHome, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(fakeHome, '.claude.json'), JSON.stringify({
    mcpServers: { github: { command: 'npx', args: ['github-mcp'] } },
  }), 'utf8')
  fs.writeFileSync(path.join(fakeHome, '.claude', 'settings.json'), JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo custom-hook' }] }] },
  }), 'utf8')

  fs.mkdirSync(path.join(fakeHome, '.codex'), { recursive: true })
  fs.writeFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'model = "gpt-5-codex"\n', 'utf8')
  fs.writeFileSync(path.join(fakeHome, '.codex', 'hooks.json'), JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'clawd-hook' }] }] },
  }), 'utf8')

  fs.mkdirSync(path.join(fakeHome, '.gemini', 'antigravity-cli'), { recursive: true })
  fs.mkdirSync(path.join(fakeHome, '.cursor'), { recursive: true })

  const env = { PATH: '' }
  const detected = detectHosts({ home: fakeHome, env, platform: 'linux', somniaDir })
  const detectedIds = detected.filter((h) => h.detected).map((h) => h.id)
  assert.deepEqual(detectedIds, ['dsh', 'claude', 'codex', 'gemini', 'cursor'])

  // 1. Targeted single-host install works cleanly
  const single = installHosts({ targets: ['claude'], home: fakeHome, env, platform: 'linux', somniaDir })
  assert.equal(single.installed.length, 1)
  const claudeJson = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'))
  assert.ok(claudeJson.mcpServers.github, 'pre-existing MCP server must be preserved')
  assert.ok(claudeJson.mcpServers.somnia, 'somnia MCP server must be added')

  // 2. A separate explicit install opts into Codex hooks only
  const codex = installHosts({ targets: ['codex'], hooks: true, home: fakeHome, env, platform: 'linux', somniaDir })
  assert.equal(codex.installed.length, 1)
  const codexToml = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8')
  assert.match(codexToml, /model = "gpt-5-codex"/)
  assert.match(codexToml, /\[mcp_servers\.somnia\]/)
  const codexHooks = JSON.parse(fs.readFileSync(path.join(fakeHome, '.codex', 'hooks.json'), 'utf8'))
  assert.ok(codexHooks.hooks.UserPromptSubmit.length > 0)

  // 3. Targeted uninstall of Codex leaves third-party Codex hooks & Claude intact
  uninstallHosts({ targets: ['codex'], home: fakeHome, env, platform: 'linux', somniaDir })
  const codexTomlAfter = fs.readFileSync(path.join(fakeHome, '.codex', 'config.toml'), 'utf8')
  assert.doesNotMatch(codexTomlAfter, /\[mcp_servers\.somnia\]/)
  assert.match(codexTomlAfter, /model = "gpt-5-codex"/)
  const codexHooksAfter = JSON.parse(fs.readFileSync(path.join(fakeHome, '.codex', 'hooks.json'), 'utf8'))
  assert.equal(codexHooksAfter.hooks.Stop.length, 1)
  assert.match(JSON.stringify(codexHooksAfter.hooks.Stop[0]), /clawd-hook/)
  const stillClaude = JSON.parse(fs.readFileSync(path.join(fakeHome, '.claude.json'), 'utf8'))
  assert.deepEqual(stillClaude, claudeJson)
})

test('Dream Journal local UI enforces CSRF token on 127.0.0.1 and manages host ecological niche settings', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-ui-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const ui = await startUiServer({ dir, port: 0, openBrowser: false, locale: 'en' })
  t.after(() => ui.server.close())

  const page = await fetch(ui.url)
  const html = await page.text()
  assert.match(html, /<html lang="en">/)
  assert.doesNotThrow(() => new Script(html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)[1]))
  assert.match(page.headers.get('content-security-policy') || '', /script-src 'nonce-/)

  // Unauthenticated API request must fail with 403
  const forbidden = await fetch(`${ui.url}/api/overview`)
  assert.equal(forbidden.status, 403)

  // Authenticated overview & entry privacy mutation succeed
  const headers = { 'Content-Type': 'application/json', 'X-Somnia-Token': ui.token }
  assert.equal((await fetch(`${ui.url}/api/overview`, {
    headers: { ...headers, Origin: 'https://example.invalid' },
  })).status, 403)
  const savedRes = await fetch(`${ui.url}/api/entry`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'save', kind: 'note', text: '仅在 DeepSeek 吐槽的私密记录', host: 'dsh', visibility: 'host-only' }),
  })
  assert.equal(savedRes.status, 200)

  const overview = await (await fetch(`${ui.url}/api/overview`, { headers })).json()
  assert.equal(overview.entries.length, 1)
  assert.equal(overview.entries[0].visibility, 'host-only')
  assert.equal(overview.entries[0].originHost, 'dsh')
})
