import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { installHosts, uninstallHosts } from './installer.js'

test('launcher files retain platform line endings and the Windows launcher starts', () => {
  const root = new URL('../', import.meta.url)
  const windows = fs.readFileSync(new URL('install-windows.cmd', root), 'utf8')
  assert.match(windows, /\r\n/)
  assert.doesNotMatch(windows.replaceAll('\r\n', ''), /[\r\n]/)
  for (const name of ['install-macos.command', 'install.sh']) {
    assert.doesNotMatch(fs.readFileSync(new URL(name, root), 'utf8'), /\r/)
  }
  if (process.platform === 'win32') {
    const output = execFileSync('cmd.exe', ['/d', '/c', 'install-windows.cmd', '--help'], {
      cwd: fileURLToPath(root), encoding: 'utf8', windowsHide: true,
    })
    assert.match(output, /somnia install --host/)
  }
})

function fixture(t) {
  const base = fs.realpathSync(os.tmpdir())
  const home = fs.mkdtempSync(path.join(base, 'somnia-installer-regression-'))
  t.after(() => {
    assert.equal(path.dirname(home), base)
    fs.rmSync(home, { recursive: true, force: true })
  })
  return { home, somniaDir: path.join(home, 'store'), env: { PATH: '' }, platform: 'linux' }
}

function seed(home, file, contents) {
  const target = path.join(home, file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, contents)
  return target
}

test('support requires one selected host and preview writes no files', (t) => {
  const options = fixture(t)
  assert.throws(() => installHosts(options), /select one/i)
  assert.throws(() => installHosts({ ...options, targets: ['cursor', 'codex'] }), /select one/i)
  const { plan } = installHosts({ ...options, targets: ['cursor'], dryRun: true })
  assert.equal(plan.host, 'cursor')
  assert.equal(plan.hooks, false)
  assert.equal(fs.existsSync(options.somniaDir), false)
  assert.equal(fs.existsSync(path.join(options.home, '.cursor')), false)
})

test('malformed configuration blocks all host writes', (t) => {
  const options = fixture(t)
  const original = '{"userPreference":true,'
  const config = seed(options.home, '.claude/settings.json', original)
  assert.throws(() => installHosts({ ...options, targets: ['claude'], hooks: true }), /invalid.*json/i)
  assert.equal(fs.readFileSync(config, 'utf8'), original)
  assert.equal(fs.existsSync(path.join(options.home, '.claude.json')), false)
  assert.equal(fs.existsSync(options.somniaDir), false)
})

test('existing MCP entries with the same name are preserved', (t) => {
  const options = fixture(t)
  const original = '{"mcpServers":{"somnia":{"command":"user-owned"},"other":{"command":"another"}}}'
  const config = seed(options.home, '.cursor/mcp.json', original)
  assert.throws(() => installHosts({ ...options, targets: ['cursor'] }), /already exists/i)
  uninstallHosts({ ...options, targets: ['cursor'] })
  assert.equal(fs.readFileSync(config, 'utf8'), original)
})

test('Codex install preserves the root TOML settings and leaves hooks off by default', (t) => {
  const options = fixture(t)
  const original = 'model = "fixture-model"\napproval_policy = "on-request"\n'
  const config = seed(options.home, '.codex/config.toml', original)
  installHosts({ ...options, targets: ['codex'] })
  assert.ok(fs.readFileSync(config, 'utf8').startsWith(original))
  assert.match(fs.readFileSync(config, 'utf8'), /\[mcp_servers\.somnia\]/)
  assert.equal(fs.existsSync(path.join(options.home, '.codex/hooks.json')), false)
  uninstallHosts({ ...options, targets: ['codex'] })
  assert.equal(fs.readFileSync(config, 'utf8'), original)
})

test('Codex rejects malformed TOML and a quoted, user-owned Somnia alias before writing', (t) => {
  const options = fixture(t)
  for (const text of ['model = "partial"\nreasoning =\n', '[mcp_servers.\'somnia\']\ncommand = "user-owned"\n']) {
    const config = seed(options.home, '.codex/config.toml', text)
    assert.throws(() => installHosts({ ...options, targets: ['codex'], hooks: true }), /Codex TOML|already exists/)
    assert.equal(fs.readFileSync(config, 'utf8'), text)
    assert.equal(fs.existsSync(path.join(options.home, '.codex/hooks.json')), false)
    assert.equal(fs.existsSync(options.somniaDir), false)
  }
})

test('uninstall preserves post-install user hook and MCP edits', (t) => {
  const options = fixture(t)
  const hook = { hooks: [{ type: 'command', command: 'echo other-somnia-workflow' }] }
  const settings = seed(options.home, '.claude/settings.json', JSON.stringify({ hooks: { Stop: [hook] } }))
  installHosts({ ...options, targets: ['claude'], hooks: true })
  const config = path.join(options.home, '.claude.json')
  const current = JSON.parse(fs.readFileSync(config, 'utf8'))
  current.mcpServers.somnia.command = 'user-edited'
  fs.writeFileSync(config, JSON.stringify(current))
  uninstallHosts({ ...options, targets: ['claude'] })
  assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).mcpServers.somnia.command, 'user-edited')
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')).hooks.Stop, [hook])
})

test('a failed transaction rolls back prior host writes', (t) => {
  const options = fixture(t)
  const original = '{"userPreference":true}\n'
  const config = seed(options.home, '.claude.json', original)
  const settings = seed(options.home, '.claude/settings.json', original)
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (target === settings) throw new Error('forced host write failure')
    return rename(source, target)
  })
  assert.throws(() => installHosts({ ...options, targets: ['claude'], hooks: true }), /forced host write failure/)
  assert.equal(fs.readFileSync(config, 'utf8'), original)
  assert.equal(fs.readFileSync(settings, 'utf8'), original)
  assert.equal(fs.existsSync(path.join(options.somniaDir, 'install-manifest.json')), false)
})

test('uninstall all ignores pre-existing runtime directories outside the store', (t) => {
  const options = fixture(t)
  const unrelated = seed(options.home, 'runtime/keep.txt', 'another application')
  installHosts({ ...options, targets: ['cursor'] })
  uninstallHosts({ ...options, all: true })
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'another application')
})

test('the installer records recoverable backups before configuration changes', (t) => {
  const options = fixture(t)
  const original = '{\n  "mcpServers": { "other": {"command":"user-owned"} }\n}\n'
  const config = seed(options.home, '.cursor/mcp.json', original)
  const installed = installHosts({ ...options, targets: ['cursor'] })
  const backups = JSON.parse(fs.readFileSync(path.join(installed.backupDir, 'index.json'), 'utf8'))
  assert.equal(backups[0].file, config)
  assert.equal(fs.readFileSync(path.join(installed.backupDir, backups[0].backup), 'utf8'), original)
  const settings = JSON.parse(fs.readFileSync(config, 'utf8'))
  assert.equal(settings.mcpServers.other.command, 'user-owned')
  assert.ok(fs.existsSync(settings.mcpServers.somnia.args[0]))
})

test('a selected MCP workspace must be absolute and survives a reinstall', (t) => {
  const options = { ...fixture(t), targets: ['cursor'] }
  const workspace = path.join(options.home, 'projects', 'My Project')
  assert.throws(() => installHosts({ ...options, workspace: 'relative/project' }), /absolute/i)
  assert.equal(fs.existsSync(options.somniaDir), false)
  assert.equal(installHosts({ ...options, workspace, dryRun: true }).plan.workspace, workspace)
  installHosts({ ...options, workspace })
  installHosts(options)
  const config = JSON.parse(fs.readFileSync(path.join(options.home, '.cursor', 'mcp.json'), 'utf8'))
  assert.deepEqual(config.mcpServers.somnia.args.slice(-2), ['--workspace', workspace.split(path.sep).join('/')])
})

test('a DSH bundle can be reinstalled and unrelated files in its folder survive removal', (t) => {
  const options = fixture(t)
  const bundle = path.join(options.home, 'Documents', 'deepseek-harness', 'default-workspace', 'dsh-memory')
  installHosts({ ...options, targets: ['dsh'] })
  uninstallHosts({ ...options, targets: ['dsh'] })
  const installed = installHosts({ ...options, targets: ['dsh'] })
  assert.equal(installed.installed[0].target, bundle)
  const unrelated = seed(bundle, 'user.txt', 'my notes')
  uninstallHosts({ ...options, targets: ['dsh'] })
  assert.equal(fs.readFileSync(unrelated, 'utf8'), 'my notes')
  assert.equal(fs.existsSync(path.join(bundle, 'cordis.patch.yml')), false)
})
