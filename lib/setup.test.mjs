import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setupClient } from './setup.js'
import { installHosts } from './installer.js'

test('setup suggests detected clients and previews without writing when the user declines', async (t) => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'somnia-setup-'))
  const somniaDir = path.join(home, 'store')
  const claude = path.join(home, '.claude.json')
  fs.writeFileSync(claude, '{}\n')
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))

  const answers = ['1', 'n']
  const output = []
  await setupClient({
    home, somniaDir, env: { PATH: '' }, platform: 'linux', locale: 'en',
    ask: async () => answers.shift(), print: (line) => output.push(line),
  })
  assert.match(output.join('\n'), /Detected clients[\s\S]*1\. Claude/)
  assert.match(output.join('\n'), /\.claude\.json/)
  assert.doesNotMatch(output.join('\n'), /\d\. OpenAI Codex/)
  assert.equal(fs.readFileSync(claude, 'utf8'), '{}\n')
  assert.equal(fs.existsSync(somniaDir), false)

  const approval = ['1', 'y']
  await setupClient({
    home, somniaDir, env: { PATH: '' }, platform: 'linux', locale: 'en',
    ask: async () => approval.shift(), print: () => {},
  })
  assert.ok(JSON.parse(fs.readFileSync(claude, 'utf8')).mcpServers.somnia)
  assert.equal(fs.existsSync(path.join(home, '.codex')), false)
})

test('installing an MCP client cannot add configuration to the original DSH memory store', (t) => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'somnia-legacy-install-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const legacy = path.join(home, '.dsh', 'memory')
  fs.mkdirSync(legacy, { recursive: true })
  fs.writeFileSync(path.join(legacy, 'memory.json'), '{"entries":[]}\n')
  assert.throws(() => installHosts({ home, env: { PATH: '' }, targets: ['codex'] }), /migrate-dsh/)
  assert.deepEqual(fs.readdirSync(legacy), ['memory.json'])
  assert.equal(fs.existsSync(path.join(home, '.codex')), false)
})
