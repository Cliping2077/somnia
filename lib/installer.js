/**
 * Cross-platform host detection and ownership-aware installation.
 *
 * Supported targets:
 *   - dsh      DeepSeek Harness (local bundle copy -> dsh-plugin-sleep-memory)
 *   - claude   Claude Code and Claude Desktop (MCP, optional Claude Code hooks)
 *   - codex    OpenAI Codex (MCP, optional lifecycle hooks)
 *   - gemini   Google Antigravity and Gemini CLI (MCP)
 *   - cursor   Cursor IDE (silent background MCP memory)
 *   - windsurf Windsurf IDE (silent background MCP memory)
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { resolveSomniaDir } from '../packages/core/src/somnia.js'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOMNIA_TAG = 'somnia-sleep-memory'

export const INSTALLABLE_HOSTS = ['dsh', 'claude', 'codex', 'gemini', 'cursor', 'windsurf']

function toPosixPath(p) {
  return process.platform === 'win32' ? String(p).replace(/\\/g, '/') : String(p)
}

function findBinaryOnPath(names, env = process.env, platform = process.platform) {
  const pathVar = env?.PATH || env?.Path || ''
  const sep = platform === 'win32' ? ';' : ':'
  const exts = platform === 'win32' ? ['', '.cmd', '.exe', '.bat'] : ['']
  for (const dir of pathVar.split(sep).filter(Boolean)) {
    for (const name of names) {
      for (const ext of exts) {
        const candidate = path.join(dir, name + ext)
        try {
          if (fs.statSync(candidate).isFile()) return candidate
        } catch {}
      }
    }
  }
  return null
}

function readJsonSafe(file, fallback = {}) {
  try {
    if (!fs.existsSync(file)) return fallback
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim()
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function claudeDesktopConfigPath(home, env, platform) {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude', 'claude_desktop_config.json')
}

function dshCandidateRoots(home, env, platform) {
  const out = []
  if (env.DSH_WORKSPACE) out.push(path.resolve(env.DSH_WORKSPACE))
  out.push(path.join(home, 'Documents', 'deepseek-harness'))
  out.push(path.join(home, '.dsh'))
  if (platform === 'darwin') out.push(path.join(home, 'Library', 'Application Support', 'deepseek-harness'))
  if (platform === 'win32') {
    if (env.APPDATA) out.push(path.join(env.APPDATA, 'deepseek-harness'))
    if (env.LOCALAPPDATA) out.push(path.join(env.LOCALAPPDATA, 'deepseek-harness'))
  } else {
    out.push(path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'deepseek-harness'))
  }
  return out
}

/** Accurately sniff all AI hosts present on the user's machine. */
export function detectHosts({
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  somniaDir = resolveSomniaDir(undefined, env, home),
} = {}) {
  const manifest = readJsonSafe(path.join(somniaDir, 'install-manifest.json'), { installed: {} })

  // 1. DeepSeek Harness
  const dshRoots = dshCandidateRoots(home, env, platform)
  const foundDshRoot = dshRoots.find((p) => fs.existsSync(p))
  const dshWorkspaceRoot = env.DSH_WORKSPACE ? path.resolve(env.DSH_WORKSPACE) : path.join(home, 'Documents', 'deepseek-harness', 'default-workspace')
  const dshBundleDest = path.join(dshWorkspaceRoot, 'dsh-memory')
  const dshInstalled = fs.existsSync(path.join(dshBundleDest, 'cordis.patch.yml'))

  const appExists = (macApp, winRelPaths = []) => {
    if (platform === 'darwin' && macApp) {
      if (fs.existsSync(path.join('/Applications', macApp)) || fs.existsSync(path.join(home, 'Applications', macApp))) return true
    }
    if (platform === 'win32') {
      const bases = [env.LOCALAPPDATA, env.APPDATA, env.ProgramFiles].filter(Boolean)
      for (const b of bases) {
        for (const rel of winRelPaths) {
          if (fs.existsSync(path.join(b, rel))) return true
        }
      }
    }
    return false
  }

  // 2. Claude (Claude Code CLI & Claude Desktop)
  const claudeDir = (env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim())
    ? path.resolve(env.CLAUDE_CONFIG_DIR.trim())
    : path.join(home, '.claude')
  const claudeCodeJson = path.join(home, '.claude.json')
  const claudeDesktopCfg = claudeDesktopConfigPath(home, env, platform)
  const claudeBin = findBinaryOnPath(['claude'], env, platform)
  const claudeApp = appExists('Claude.app', ['AnthropicClaude', 'Programs/claude'])
  const claudeDetected = fs.existsSync(claudeDir) || fs.existsSync(claudeCodeJson) || fs.existsSync(path.dirname(claudeDesktopCfg)) || Boolean(claudeBin) || claudeApp
  const claudeModDir = path.join(claudeDir, 'skills', SOMNIA_TAG)
  const claudeInstalled = fs.existsSync(path.join(claudeModDir, '.somnia-managed'))
    || Boolean(readJsonSafe(claudeCodeJson, {})?.mcpServers?.somnia)
    || Boolean(readJsonSafe(claudeDesktopCfg, {})?.mcpServers?.somnia)

  // 3. OpenAI Codex (CLI & App)
  const codexHome = (env.CODEX_HOME && env.CODEX_HOME.trim())
    ? path.resolve(env.CODEX_HOME.trim())
    : path.join(home, '.codex')
  const codexBin = findBinaryOnPath(['codex'], env, platform)
  const codexApp = appExists('Codex.app', ['Programs/codex', 'OpenAI/Codex'])
  const codexDetected = fs.existsSync(codexHome) || Boolean(codexBin) || codexApp
  const codexConfigFile = path.join(codexHome, 'config.toml')
  let codexInstalled = false
  try { codexInstalled = fs.readFileSync(codexConfigFile, 'utf8').includes(MCP_START) } catch {}

  // 4. Google Gemini / Antigravity CLI (`agy`)
  const geminiRoot = path.join(home, '.gemini')
  const agyDir = path.join(geminiRoot, 'antigravity-cli')
  const geminiCfgDir = path.join(geminiRoot, 'config')
  const geminiBin = findBinaryOnPath(['agy', 'gemini'], env, platform)
  const agyApp = appExists('Antigravity.app', ['Programs/Antigravity'])
  const geminiDetected = fs.existsSync(geminiRoot) || Boolean(geminiBin) || agyApp
  const geminiInstalled = Boolean(readJsonSafe(path.join(geminiCfgDir, 'mcp_config.json'), {})?.mcpServers?.somnia)
    || Boolean(readJsonSafe(path.join(geminiRoot, 'settings.json'), {})?.mcpServers?.somnia)

  // 5. Cursor IDE
  const cursorDir = path.join(home, '.cursor')
  const cursorMcpFile = path.join(cursorDir, 'mcp.json')
  const cursorBin = findBinaryOnPath(['cursor'], env, platform)
  const cursorApp = appExists('Cursor.app', ['Programs/cursor'])
  const cursorDetected = fs.existsSync(cursorDir) || Boolean(cursorBin) || cursorApp
  const cursorInstalled = Boolean(readJsonSafe(cursorMcpFile, {})?.mcpServers?.somnia)

  // 6. Windsurf IDE
  const windsurfDir = path.join(home, '.codeium', 'windsurf')
  const windsurfMcpFile = path.join(windsurfDir, 'mcp_config.json')
  const windsurfBin = findBinaryOnPath(['windsurf'], env, platform)
  const windsurfApp = appExists('Windsurf.app', ['Programs/windsurf'])
  const windsurfDetected = fs.existsSync(windsurfDir) || Boolean(windsurfBin) || windsurfApp
  const windsurfInstalled = Boolean(readJsonSafe(windsurfMcpFile, {})?.mcpServers?.somnia)

  return [
    {
      id: 'dsh',
      name: 'DeepSeek Harness',
      tier: 'tier-1-native',
      uiLabel: '原生深潜鲸尾 + 流光 (turnTail 同位)',
      detected: Boolean(foundDshRoot) || dshInstalled,
      installed: dshInstalled,
      reason: foundDshRoot ? `detected ${path.basename(foundDshRoot)}` : 'not detected',
      paths: { bundleDest: dshBundleDest },
    },
    {
      id: 'claude',
      name: 'Claude Code / Desktop',
      tier: 'tier-1-native',
      uiLabel: 'MCP 记忆，Claude Code 生命周期钩子可选',
      detected: claudeDetected,
      installed: claudeInstalled,
      reason: claudeBin ? 'detected claude binary' : (fs.existsSync(claudeDir) ? 'detected .claude' : ((fs.existsSync(path.dirname(claudeDesktopCfg)) || claudeApp) ? 'detected Claude Desktop' : 'not detected')),
      paths: { claudeDir, claudeModDir, claudeCodeJson, claudeDesktopCfg },
    },
    {
      id: 'codex',
      name: 'OpenAI Codex',
      tier: 'tier-2-statusline',
      uiLabel: 'MCP 记忆，生命周期钩子可选。状态栏需在 Codex CLI 中单独启用。',
      detected: codexDetected,
      installed: codexInstalled,
      reason: codexBin ? 'detected codex binary' : (fs.existsSync(codexHome) ? 'detected .codex' : (codexApp ? 'detected Codex app' : 'not detected')),
      paths: { codexHome, codexConfigFile, hooksFile: path.join(codexHome, 'hooks.json') },
    },
    {
      id: 'gemini',
      name: 'Google Gemini / Antigravity',
      tier: 'tier-2-statusline',
      uiLabel: 'Gemini CLI 和 Antigravity 的 MCP 记忆接入',
      detected: geminiDetected,
      installed: geminiInstalled,
      reason: geminiBin ? `detected ${path.basename(geminiBin)} binary` : (fs.existsSync(geminiRoot) ? 'detected .gemini' : (agyApp ? 'detected Antigravity app' : 'not detected')),
      paths: { geminiRoot, agyDir, geminiCfgDir },
    },
    {
      id: 'cursor',
      name: 'Cursor',
      tier: 'tier-3-silent',
      uiLabel: '纯后台静默睡眠记忆 (MCP 零界面打扰)',
      detected: cursorDetected,
      installed: cursorInstalled,
      reason: cursorDetected ? 'detected .cursor' : 'not detected',
      paths: { cursorMcpFile },
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      tier: 'tier-3-silent',
      uiLabel: '纯后台静默睡眠记忆 (MCP 零界面打扰)',
      detected: windsurfDetected,
      installed: windsurfInstalled,
      reason: windsurfDetected ? 'detected windsurf' : 'not detected',
      paths: { windsurfMcpFile },
    },
  ].map((entry) => ({ ...entry, managed: Boolean(manifest.owned?.[entry.id]) }))
}

const MCP_ALIAS = 'somnia'
const MANIFEST_SCHEMA = 2
const MCP_START = '# >>> somnia-mcp start >>>'
const MCP_END = '# <<< somnia-mcp end <<<'
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function regularFile(file) {
  for (let directory = path.dirname(file); directory !== path.dirname(directory); directory = path.dirname(directory)) {
    const ancestor = fs.lstatSync(directory, { throwIfNoEntry: false })
    if (ancestor && !ancestor.isDirectory()) throw new Error('Configuration parent is not a regular directory: ' + directory)
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return { bytes: null, mode: 0o600 }
  if (!stat.isFile()) throw new Error('Expected a regular file: ' + file)
  return { bytes: fs.readFileSync(file), mode: stat.mode & 0o777 }
}

function objectValue(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function decodeText(file, bytes) {
  try { return UTF8.decode(bytes) } catch { throw new Error('Configuration is not valid UTF-8: ' + file) }
}

function parseJson(file, bytes) {
  if (bytes === null) return {}
  try {
    const data = JSON.parse(decodeText(file, bytes).replace(/^\uFEFF/, ''))
    if (objectValue(data)) return data
  } catch {}
  throw new Error('Invalid JSON configuration: ' + file)
}

function jsonBytes(data) {
  return Buffer.from(JSON.stringify(data, null, 2) + '\n')
}

function sameBytes(left, right) {
  return left === right || (left !== null && right !== null && left.equals(right))
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function mutation(file, current, bytes) {
  return { file, current, bytes }
}

function replaceFile(file, bytes, mode) {
  if (bytes === null) {
    fs.unlinkSync(file)
    return
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(temp, bytes, { mode, flag: 'wx' })
    fs.renameSync(temp, file)
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp)
  }
}

function applyTransaction(changes, somniaDir, backupChanges) {
  const writes = changes.filter(({ current, bytes }) => !sameBytes(current.bytes, bytes))
  if (!writes.length) return null
  fs.mkdirSync(somniaDir, { recursive: true, mode: 0o700 })
  const lock = path.join(somniaDir, '.somnia-install.lock')
  try {
    fs.mkdirSync(lock, { mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another Somnia installer operation is in progress: ' + lock)
    throw error
  }
  const backups = backupChanges.filter(({ current, bytes }) => current.bytes !== null && !sameBytes(current.bytes, bytes))
  const backupDir = backups.length ? path.join(somniaDir, 'installer-backups', randomUUID()) : null
  const applied = []
  try {
    for (const { file, current } of writes) {
      if (!sameBytes(regularFile(file).bytes, current.bytes)) throw new Error('File changed while preparing installation: ' + file)
    }
    if (backupDir) {
      regularFile(path.join(backupDir, 'index.json'))
      fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 })
      const index = backups.map(({ file, current }, position) => {
        const name = String(position + 1) + '-' + path.basename(file) + '.bak'
        fs.writeFileSync(path.join(backupDir, name), current.bytes, { mode: 0o600, flag: 'wx' })
        return { file, backup: name }
      })
      fs.writeFileSync(path.join(backupDir, 'index.json'), jsonBytes(index), { mode: 0o600, flag: 'wx' })
    }
    for (const change of writes) {
      const { file, current, bytes } = change
      if (!sameBytes(regularFile(file).bytes, current.bytes)) throw new Error('File changed during installer operation: ' + file)
      replaceFile(file, bytes, current.mode)
      applied.push(change)
    }
    return backupDir
  } catch (error) {
    const unresolved = []
    for (const { file, current, bytes } of applied.reverse()) {
      try {
        if (!sameBytes(regularFile(file).bytes, bytes)) throw new Error('Changed after installation')
        replaceFile(file, current.bytes, current.mode)
      } catch {
        unresolved.push(file)
      }
    }
    if (unresolved.length) {
      throw new Error(error.message + '. Could not roll back: ' + unresolved.join(', ') + (backupDir ? '. Backups: ' + backupDir : ''), { cause: error })
    }
    throw error
  } finally {
    fs.rmdirSync(lock)
  }
}

function hostTargets(targets, all = false) {
  if (all && !targets.length) return INSTALLABLE_HOSTS
  const ids = targets.map((target) => String(target).trim().toLowerCase())
  if (all || ids.length !== 1 || !INSTALLABLE_HOSTS.includes(ids[0])) {
    throw new Error('Select one supported host / 请选择一个支持的客户端: ' + INSTALLABLE_HOSTS.join(', '))
  }
  return ids
}

function renderRuntime(somniaDir) {
  const source = path.join(REPO_ROOT, 'packages', 'mcp')
  const pkg = parseJson(path.join(source, 'package.json'), fs.readFileSync(path.join(source, 'package.json')))
  const files = ['package.json', ...pkg.files].map((name) => ({ name, bytes: fs.readFileSync(path.join(source, name)) }))
  const fingerprint = sha256(jsonBytes(files.map(({ name, bytes }) => [name, sha256(bytes)]))).slice(0, 20)
  const directory = path.join(somniaDir, 'somnia-runtime', fingerprint)
  const changes = files.map(({ name, bytes }) => {
    const file = path.join(directory, name)
    const current = regularFile(file)
    if (current.bytes !== null && !sameBytes(current.bytes, bytes)) throw new Error('Managed runtime file was modified: ' + file)
    return mutation(file, current, bytes)
  })
  return { directory, changes }
}

function keysAt(data, keys, file, created) {
  let current = data
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index]
    if (!Object.hasOwn(current, key)) {
      if (!created) return null
      current[key] = {}
      created.push(keys.slice(0, index + 1))
    }
    if (!objectValue(current[key])) {
      if (!created) return null
      throw new Error('Expected JSON object at ' + keys.slice(0, index + 1).join('.') + ': ' + file)
    }
    current = current[key]
  }
  return current
}

function removeJsonOperations(data, previous, file, { strict = false } = {}) {
  let preserved = false
  for (const op of previous.operations) {
    const parent = keysAt(data, op.keys.slice(0, -1), file)
    const key = op.keys.at(-1)
    if (!parent || !Object.hasOwn(parent, key)) continue
    if (op.kind === 'entry' && isDeepStrictEqual(parent[key], op.value)) {
      delete parent[key]
      continue
    }
    if (op.kind === 'hook' && Array.isArray(parent[key])) {
      const index = parent[key].findIndex((item) => isDeepStrictEqual(item, op.value))
      if (index >= 0) {
        parent[key].splice(index, 1)
        if (!op.existed && !parent[key].length) delete parent[key]
      } else if (parent[key].length) {
        preserved = true
      }
      continue
    }
    preserved = true
  }
  if (preserved && strict) throw new Error('Existing Somnia configuration was edited: ' + file)
  for (const keys of [...previous.created].reverse()) {
    const parent = keysAt(data, keys.slice(0, -1), file)
    const key = keys.at(-1)
    if (parent && objectValue(parent[key]) && Object.keys(parent[key]).length === 0) delete parent[key]
  }
  return preserved
}

function prepareJson(file, operations, previous) {
  const current = regularFile(file)
  const data = parseJson(file, current.bytes)
  if (previous) removeJsonOperations(data, previous, file, { strict: true })
  const created = []
  const recorded = operations.map((op) => {
    const parent = keysAt(data, op.keys.slice(0, -1), file, created)
    const key = op.keys.at(-1)
    if (op.kind === 'entry') {
      if (Object.hasOwn(parent, key)) throw new Error('MCP entry "' + key + '" already exists: ' + file)
      parent[key] = op.value
      return op
    }
    const existed = Object.hasOwn(parent, key)
    if (existed && !Array.isArray(parent[key])) throw new Error('Expected a hook array at ' + op.keys.join('.') + ': ' + file)
    if (existed && parent[key].some((hook) => isDeepStrictEqual(hook, op.value))) {
      throw new Error('This hook already exists without an ownership record: ' + file)
    }
    parent[key] = [...(parent[key] || []), op.value]
    return { ...op, existed }
  })
  const record = { file, kind: 'json', operations: recorded, created, newFile: previous?.newFile ?? current.bytes === null }
  return { change: mutation(file, current, jsonBytes(data)), record }
}

function knownToml(source, file) {
  // Preserve the original bytes. Refuse opaque syntax and potential namespace collisions
  // when an append alone cannot establish that it is safe.
  const string = /"(?:[^"\\\r\n]|\\.)*"|'[^'\r\n]*'/g
  const scalar = /^(?:""|true|false|[+-]?(?:inf|nan|\d(?:[\d_]*\d)?(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)|0(?:x[\da-fA-F_]+|o[0-7_]+|b[01_]+)|\d{4}-\d\d-\d\d(?:[Tt ]\d\d:\d\d:\d\d(?:\.\d+)?(?:[Zz]|[+-]\d\d:\d\d)?)?|\d\d:\d\d:\d\d(?:\.\d+)?)$/
  const headers = new Set()
  const brackets = []
  let namespace = ''
  let keys = new Set()
  for (const line of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const withoutStrings = line.replace(string, '""')
    const code = withoutStrings.split('#', 1)[0].trim()
    if (!code) continue
    if (/"""|'''/.test(line) || /(?:^|[.\s\[])['"]mcp_servers['"]/.test(line)) {
      throw new Error('Existing or unsupported Codex MCP/TOML configuration: ' + file)
    }
    if (!brackets.length && code.startsWith('[')) {
      const header = code.match(/^\[\[?([^\[\]]+)\]\]?$/)
      if (!header || code.startsWith('[[') !== code.endsWith(']]')) throw new Error('Invalid Codex TOML table: ' + file)
      namespace = header[1].replace(/\s+/g, '')
      if (/^mcp_servers\.(?:somnia(?:\.|$)|"")/.test(namespace)) {
        throw new Error('MCP entry "somnia" already exists: ' + file)
      }
      if (headers.has(namespace) && !code.startsWith('[[')) throw new Error('Duplicate Codex TOML table: ' + file)
      headers.add(namespace)
      keys = new Set()
      continue
    }
    if (!brackets.length) {
      const assignment = code.match(/^([A-Za-z0-9_.""-]+(?:\s*\.\s*[A-Za-z0-9_.""-]+)*)\s*=\s*(.+)$/)
      if (!assignment) throw new Error('Invalid or unsupported Codex TOML setting: ' + file)
      const key = assignment[1].replace(/\s+/g, '')
      if ((namespace === '' && /^mcp_servers(?:$|\.(?:somnia(?:\.|$)|""))/.test(key)) ||
          (namespace === 'mcp_servers' && /^(?:somnia(?:\.|$)|"")/.test(key))) {
        throw new Error('MCP entry "somnia" may already exist: ' + file)
      }
      if (keys.has(key) && !key.includes('""')) throw new Error('Duplicate Codex TOML setting: ' + file)
      keys.add(key)
      if (!scalar.test(assignment[2]) && !/^[\[{]/.test(assignment[2])) {
        throw new Error('Invalid or unsupported Codex TOML value: ' + file)
      }
    }
    for (const bracket of code.match(/[\[\]{}]/g) || []) {
      if (bracket === '[' || bracket === '{') brackets.push(bracket)
      else if (brackets.pop() !== (bracket === ']' ? '[' : '{')) throw new Error('Mismatched Codex TOML delimiters: ' + file)
    }
    if (/["']/.test(code.replaceAll('""', ''))) throw new Error('Invalid Codex TOML value: ' + file)
  }
  if (brackets.length) throw new Error('Unclosed Codex TOML value: ' + file)
}

function prepareToml(file, server, previous) {
  const current = regularFile(file)
  const source = current.bytes === null ? '' : decodeText(file, current.bytes)
  if (previous && !source.includes(previous.fragment)) throw new Error('Existing Somnia configuration was edited: ' + file)
  const original = previous ? source.replace(previous.fragment, '') : source
  if (original.includes(MCP_START) || original.includes(MCP_END)) throw new Error('Existing unmanaged Somnia configuration: ' + file)
  knownToml(original, file)
  const newline = original.includes('\r\n') ? '\r\n' : '\n'
  const prefix = original && (original.endsWith('\n') ? newline : newline + newline)
  const fragment = prefix + [
    MCP_START,
    '[mcp_servers.somnia]',
    'command = ' + JSON.stringify(server.command),
    'args = ' + JSON.stringify(server.args),
    MCP_END,
    '',
  ].join(newline)
  return {
    change: mutation(file, current, Buffer.from(original + fragment)),
    record: { file, kind: 'toml', fragment, newFile: previous?.newFile ?? current.bytes === null },
  }
}

function configFiles(info) {
  const p = info.paths
  switch (info.id) {
    case 'claude': return [p.claudeCodeJson, path.join(p.claudeDir, 'settings.json'), p.claudeDesktopCfg]
    case 'codex': return [p.codexConfigFile, p.hooksFile]
    case 'gemini': return [path.join(p.geminiRoot, 'settings.json'), path.join(p.geminiCfgDir, 'mcp_config.json')]
    case 'cursor': return [p.cursorMcpFile]
    case 'windsurf': return [p.windsurfMcpFile]
    default: return []
  }
}

function removal(info, previous) {
  const file = previous.file
  const isBundleFile = info.id === 'dsh' && dshBundleFiles().includes(path.relative(info.paths.bundleDest, file).split(path.sep).join('/'))
  if (!configFiles(info).includes(file) && !isBundleFile) return { preserved: true }
  const current = regularFile(file)
  if (current.bytes === null) return {}
  if (previous.kind === 'bundle') {
    return sha256(current.bytes) === previous.digest
      ? { change: mutation(file, current, null) }
      : { preserved: true }
  }
  if (previous.kind === 'toml') {
    const source = decodeText(file, current.bytes)
    if (!source.includes(previous.fragment)) return { preserved: true }
    const clean = source.replace(previous.fragment, '')
    return { change: mutation(file, current, !clean && previous.newFile ? null : Buffer.from(clean)) }
  }
  const data = parseJson(file, current.bytes)
  const before = JSON.stringify(data)
  const preserved = removeJsonOperations(data, previous, file)
  const bytes = before === JSON.stringify(data)
    ? current.bytes
    : (Object.keys(data).length === 0 && previous.newFile ? null : jsonBytes(data))
  return { preserved, change: mutation(file, current, bytes) }
}

function dshBundleFiles() {
  const packageFile = path.join(REPO_ROOT, 'packages', 'dsh-memory', 'package.json')
  const pkg = parseJson(packageFile, fs.readFileSync(packageFile))
  return ['package.json', ...pkg.files]
}

function dshPlan(info, owned) {
  const directory = info.paths.bundleDest
  if (fs.existsSync(directory) && !owned) {
    const existing = fs.readdirSync(directory, { withFileTypes: true })
    const hasContent = existing.some((entry) => entry.name !== 'locale' || !entry.isDirectory() || fs.readdirSync(path.join(directory, entry.name)).length > 0)
    if (hasContent) throw new Error('Existing DSH bundle directory is user-managed: ' + directory)
  }
  return dshBundleFiles().map((name) => {
    const file = path.join(directory, name)
    const current = regularFile(file)
    const old = owned?.files.find((item) => item.file === file)
    if (current.bytes !== null && sha256(current.bytes) !== old?.digest) throw new Error('Existing DSH bundle file is user-managed or edited: ' + file)
    const bytes = fs.readFileSync(path.join(REPO_ROOT, 'packages', 'dsh-memory', name))
    return { change: mutation(file, current, bytes), record: { file, kind: 'bundle', digest: sha256(bytes) } }
  })
}

function hostInstallPlan(info, { somniaDir, runtime, hooks, owned, workspace }) {
  if (info.id === 'dsh') return dshPlan(info, owned)
  const node = toPosixPath(process.execPath)
  const runtimeBin = toPosixPath(path.join(runtime.directory, 'bin.js'))
  const dir = toPosixPath(somniaDir)
  const args = [runtimeBin, '--host', info.id, '--dir', dir]
  if (workspace) args.push('--workspace', toPosixPath(workspace))
  const server = { command: node, args }
  const mcpOp = { kind: 'entry', keys: ['mcpServers', MCP_ALIAS], value: server }
  const old = (file) => owned?.files.find((item) => item.file === file)
  const addMcp = (file) => prepareJson(file, [mcpOp], old(file))
  const [mainConfig, hookConfig, desktopConfig] = configFiles(info)
  const plan = []
  if (info.id === 'codex') {
    plan.push(prepareToml(mainConfig, server, old(mainConfig)))
  } else if (info.id === 'claude') {
    const desktop = fs.existsSync(path.dirname(desktopConfig))
    if (hooks || !desktop || fs.existsSync(info.paths.claudeDir) || fs.existsSync(mainConfig) || info.reason === 'detected claude binary') {
      plan.push(addMcp(mainConfig))
    }
    if (desktop) plan.push(addMcp(desktopConfig))
  } else if (info.id === 'gemini') {
    const antigravity = fs.existsSync(info.paths.agyDir) || info.reason === 'detected agy binary'
    if (!antigravity || fs.existsSync(mainConfig)) plan.push(addMcp(mainConfig))
    if (antigravity) plan.push(addMcp(hookConfig))
  } else {
    plan.push(addMcp(mainConfig))
  }
  if (hooks) {
    const values = [node, toPosixPath(path.join(runtime.directory, 'hook-runner.js')), dir]
    const unsafe = process.platform === 'win32' ? /["%\r\n]/ : /["$`\\\r\n]/
    if (values.some((value) => unsafe.test(value))) throw new Error('Path contains unsupported characters for a shell hook. Install MCP without hooks.')
    // These clients use different event sets. Never enable a feature flag or replace a user's statusline.
    const events = info.id === 'codex' ? ['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd'] : ['UserPromptSubmit', 'Stop']
    const operations = events.map((event) => ({
      kind: 'hook',
      keys: ['hooks', event],
      value: { hooks: [{ type: 'command', command: '"' + values[0] + '" "' + values[1] + '" --host ' + info.id + ' --dir "' + values[2] + '" --event ' + event }] },
    }))
    plan.push(prepareJson(hookConfig, operations, old(hookConfig)))
  }
  return plan
}

function readManifest(somniaDir) {
  const file = path.join(somniaDir, 'install-manifest.json')
  const current = regularFile(file)
  const data = parseJson(file, current.bytes)
  if (data.schema !== undefined && data.schema !== MANIFEST_SCHEMA) throw new Error('Unsupported Somnia installer manifest: ' + file)
  if (data.installed !== undefined && !objectValue(data.installed)) throw new Error('Invalid Somnia installer manifest: ' + file)
  if (data.owned !== undefined && !objectValue(data.owned)) throw new Error('Invalid Somnia installer manifest: ' + file)
  return { file, current, data: { ...data, schema: MANIFEST_SCHEMA, installed: data.installed || {}, owned: data.owned || {} } }
}

export function installHosts({
  targets = [],
  hooks,
  workspace,
  dryRun = false,
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  somniaDir = resolveSomniaDir(undefined, env, home),
} = {}) {
  const [host] = hostTargets(targets)
  if (!path.relative(somniaDir, path.join(home, '.dsh', 'memory'))) {
    throw new Error('The original DeepSeek memory directory is protected. Run somnia migrate-dsh to preview an upgrade, or choose a new --dir. / 已保护旧版 DeepSeek 记忆目录。请先预览迁移，或指定新目录。')
  }
  const detected = detectHosts({ home, env, platform, somniaDir })
  const info = detected.find((item) => item.id === host)
  const manifest = readManifest(somniaDir)
  const owned = manifest.data.owned[host]
  if (manifest.data.installed[host] && !owned) {
    throw new Error('This host has an older unmanaged Somnia installation. Review its original settings and back up its memory before migrating: ' + host)
  }
  if (hooks !== undefined && typeof hooks !== 'boolean') throw new Error('Hooks must be explicitly enabled with a boolean.')
  const withHooks = hooks ?? owned?.hooks ?? false
  if (withHooks && !['claude', 'codex'].includes(host)) throw new Error('Lifecycle hooks are unavailable for this host: ' + host)
  const requestedWorkspace = workspace ?? owned?.workspace
  if (requestedWorkspace !== undefined && (typeof requestedWorkspace !== 'string' || !path.isAbsolute(requestedWorkspace.trim()))) {
    throw new Error('The MCP workspace must be an absolute path / MCP 工作区必须使用绝对路径。')
  }
  const selectedWorkspace = requestedWorkspace === undefined ? undefined : path.resolve(requestedWorkspace.trim())
  if (selectedWorkspace && host === 'dsh') throw new Error('A fixed MCP workspace applies only to MCP hosts.')
  const runtime = host === 'dsh' ? null : renderRuntime(somniaDir)
  const files = hostInstallPlan(info, { somniaDir, runtime, hooks: withHooks, owned, workspace: selectedWorkspace })
  const plannedPaths = new Set(files.map(({ record }) => record.file))
  const retiring = []
  for (const previous of owned?.files || []) {
    if (plannedPaths.has(previous.file)) continue
    const out = removal(info, previous)
    if (out.preserved) throw new Error('Existing Somnia configuration was edited or moved: ' + previous.file)
    if (out.change) retiring.push(out.change)
  }
  const hostChanges = [...files.map(({ change }) => change), ...retiring]
  const plan = {
    host,
    hooks: withHooks,
    workspace: selectedWorkspace,
    files: hostChanges.map(({ file }) => file),
    runtimeDir: runtime?.directory,
    notes: [
      host === 'dsh' ? 'Enable the bundle in DSH Plugin Manager.' : 'Restart the selected client to load its MCP server.',
      ...(withHooks ? ['Lifecycle hooks can save selected prompts to the local store.'] : []),
      ...(withHooks && host === 'codex' ? ['Review the installed hooks in Codex before enabling them.'] : []),
    ],
  }
  if (dryRun) return { somniaDir, detected, installed: [], plan }
  manifest.data.owned[host] = { hooks: withHooks, workspace: selectedWorkspace, files: files.map(({ record }) => record) }
  const update = mutation(manifest.file, manifest.current, jsonBytes(manifest.data))
  const backupDir = applyTransaction([...(runtime?.changes || []), ...hostChanges, update], somniaDir, hostChanges)
  return {
    somniaDir,
    detected,
    plan,
    backupDir,
    installed: [{ host, ok: true, target: host === 'dsh' ? info.paths.bundleDest : hostChanges[0]?.file, note: plan.notes.join(' ') }],
  }
}

export function uninstallHosts({
  targets = [],
  all = false,
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
  somniaDir = resolveSomniaDir(undefined, env, home),
} = {}) {
  const ids = hostTargets(targets, all)
  const manifest = readManifest(somniaDir)
  const detected = detectHosts({ home, env, platform, somniaDir })
  const removed = []
  const preserved = []
  const changes = []
  let updated = false
  for (const host of ids) {
    const owned = manifest.data.owned[host]
    if (!owned) {
      if (manifest.data.installed[host]) preserved.push({ host, file: manifest.file, reason: 'Legacy installation has no ownership record.' })
      continue
    }
    const info = detected.find((item) => item.id === host)
    const ownedFiles = []
    for (const previous of owned.files) {
      const result = removal(info, previous)
      if (result.preserved) {
        preserved.push({ host, file: previous.file, reason: 'User-edited or moved configuration preserved.' })
        ownedFiles.push(previous)
      }
      if (result.change) changes.push(result.change)
    }
    if (ownedFiles.length) manifest.data.owned[host] = { ...owned, files: ownedFiles }
    else delete manifest.data.owned[host]
    const removedPaths = changes.filter(({ file, current, bytes }) => owned.files.some((entry) => entry.file === file) && !sameBytes(current.bytes, bytes))
    if (removedPaths.length) removed.push({ host, removed: removedPaths.map(({ file }) => file).join(', ') })
    updated = true
  }
  const update = mutation(manifest.file, manifest.current, jsonBytes(manifest.data))
  const backupDir = updated ? applyTransaction([...changes, update], somniaDir, changes) : null
  return { somniaDir, removed, preserved, backupDir }
}
