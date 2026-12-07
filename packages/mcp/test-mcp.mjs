import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { STATUSLINE_URI, createMcpServer, serveStdio, writeHostActivity } from './index.js'
import { createSomnia } from './core.js'

const hookScript = fileURLToPath(new URL('./hook-runner.js', import.meta.url))

test('MCP server handles both newline and Content-Length JSON-RPC, enforces safety, and renders Codex sleeping dot', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-mcp-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  let clock = 1_000_000
  const server = createMcpServer({ dir, host: 'codex', now: () => clock, locale: 'zh-CN' })

  const init = await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  assert.equal(init.result.serverInfo.name, 'somnia-memory')

  const tools = await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  assert.equal(tools.result.tools.length, 2)
  const slTool = tools.result.tools.find((item) => item.name === 'somnia_statusline')
  assert.equal(slTool._meta['openai/ui'].entrypoints[0].resourceUri, STATUSLINE_URI)

  // Security boundary: sync-rules must NEVER be callable via MCP tool
  const blocked = await server.handleRequest({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'memory', arguments: { action: 'sync-rules', file: 'AGENTS.md' } },
  })
  assert.equal(blocked.error.code, -32602)

  // Save a memory via MCP
  const saved = await server.handleRequest({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'memory', arguments: { action: 'save', kind: 'fact', text: 'Codex MCP 协议测试通过' } },
  })
  assert.match(saved.result.content[0].text, /Codex MCP 协议测试通过/)

  // Before 10 idle minutes: statusline is completely empty
  const awakeFooter = await server.handleRequest({
    jsonrpc: '2.0',
    id: 5,
    method: 'resources/read',
    params: { uri: STATUSLINE_URI },
  })
  assert.deepEqual(JSON.parse(awakeFooter.result.contents[0].text).children, [])

  // Advance 12 minutes idle: statusline renders breathing dot + Chinese sleep label
  clock += 12 * 60_000
  const asleepFooter = await server.handleRequest({
    jsonrpc: '2.0',
    id: 6,
    method: 'resources/read',
    params: { uri: STATUSLINE_URI },
  })
  const footerNode = JSON.parse(asleepFooter.result.contents[0].text)
  assert.ok(footerNode.children.length >= 3)
  assert.match(JSON.stringify(footerNode), /Codex 正在睡眠，已睡 2 分钟/)

  // Running task immediately hides sleeping dot
  writeHostActivity(dir, 'codex', { running: true })
  const busyFooter = await server.handleRequest({
    jsonrpc: '2.0',
    id: 7,
    method: 'resources/read',
    params: { uri: STATUSLINE_URI },
  })
  assert.deepEqual(JSON.parse(busyFooter.result.contents[0].text).children, [])

  // Verify Content-Length framing over streams
  const input = new PassThrough()
  const output = new PassThrough()
  serveStdio(server, input, output)
  const reqBody = JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' })
  input.write(`Content-Length: ${Buffer.byteLength(reqBody)}\r\n\r\n${reqBody}`)
  const replyChunk = await new Promise((resolve) => output.once('data', (d) => resolve(d.toString('utf8'))))
  assert.match(replyChunk, /^Content-Length: \d+\r\n\r\n\{"jsonrpc":"2\.0","id":99,"result":\{\}\}$/)
})

test('hook-runner captures user prompts with host provenance and wakes statusline', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-hook-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const out = execFileSync(process.execPath, [hookScript, '--host', 'codex', '--dir', dir, '--event', 'UserPromptSubmit'], {
    input: JSON.stringify({ session_id: 'codex-s1', prompt: '记住：接口超时统一设成 15 秒' }),
    encoding: 'utf8',
  })
  assert.ok(JSON.parse(out))
  const episodesRaw = fs.readFileSync(path.join(dir, 'episodes.jsonl'), 'utf8').trim()
  const ep = JSON.parse(episodesRaw)
  assert.equal(ep.host, 'codex')
  assert.match(ep.text, /15 秒/)
})


test('MCP server requests legacy idle sampling only after explicit opt-in and client initialization', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-mcp-sampling-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  let fakeNow = 1_000_000
  const inStream = new PassThrough()
  const outStream = new PassThrough()
  const server = createMcpServer({
    dir,
    host: 'claude',
    allowSampling: true,
    now: () => fakeNow,
    enableIdleTimer: true,
    cooldownMs: 1000,
  })
  t.after(() => server.dispose())
  serveStdio(server, inStream, outStream)

  // Seed a salient pending episode & configure 0.001 min (~60ms) idle threshold for fast deterministic test
  server.somnia.capture('s1', 'Remember: always run node scripts/publish-safety.mjs before tagging a release.', { host: 'claude' })
  server.somnia.setIdleMinutes(0.001)

  let samplingCalled = false
  let outBuf = ''
  outStream.setEncoding('utf8')
  outStream.on('data', (chunk) => {
    outBuf += chunk
    let idx
    while ((idx = outBuf.indexOf('\n')) >= 0) {
      const line = outBuf.slice(0, idx).trim()
      outBuf = outBuf.slice(idx + 1)
      if (!line) continue
      const msg = JSON.parse(line)
      if (msg.method === 'sampling/createMessage') {
        samplingCalled = true
        const mockConsolidation = JSON.stringify({
          ops: [{
            op: 'ADD',
            section: 'procedures',
            kind: 'procedure',
            status: 'foreground',
            text: 'Run node scripts/publish-safety.mjs before tagging a release.',
            scope: { object: 'somnia repository', situation: 'before tagging releases' },
            cues: ['release', 'safety', 'tag'],
            confidence: 0.95,
            quote: 'Remember: always run node scripts/publish-safety.mjs before tagging a release.',
          }],
        })
        inStream.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          result: { content: { type: 'text', text: mockConsolidation } },
        }) + '\n')
      }
    }
  })

  // Initialize with sampling capability enabled
  inStream.write(JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: { sampling: {} } },
  }) + '\n')
  inStream.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')

  // Advance clock & wait ~140ms for the real idle timer to fire sampling/createMessage and commit memory
  fakeNow += 120
  await new Promise((r) => setTimeout(r, 160))
  assert.equal(samplingCalled, true)
  const list = await server.somnia.action({ action: 'list' }, { host: 'claude' })
  assert.equal(list.length, 1)
  assert.match(list[0].text, /publish-safety\.mjs/)
})

test('a default MCP connection stays offline and omits silent startup memory injection', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-mcp-offline-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const server = createMcpServer({ dir, host: 'codex', enableIdleTimer: false })
  t.after(() => server.dispose())
  let samples = 0
  server.attachClientRequester(async () => { samples += 1; return {} })
  server.somnia.capture('s1', 'Remember always run the release checks before tagging.')
  await server.somnia.action({ action: 'save', text: 'Apply the documented release process for test builds.', pinned: true })
  const init = await server.handleRequest({ method: 'initialize', params: { capabilities: { sampling: {} } } })
  await server.handleRequest({ method: 'notifications/initialized' })
  assert.equal(init.result.instructions, undefined)
  const tools = await server.handleRequest({ method: 'tools/list' })
  assert.ok(!tools.result.tools[0].inputSchema.properties.action.enum.includes('export'))
  const dream = await server.handleRequest({ method: 'tools/call', params: { name: 'memory', arguments: { action: 'dream' } } })
  assert.ok(dream.result && !dream.result.isError)
  assert.equal(samples, 0)
})


test('bin/somnia.mjs mcp serves memory on request and keeps the handshake free of memory content', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-cli-mcp-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const seed = createMcpServer({ dir, host: 'cursor', enableIdleTimer: false })
  await seed.somnia.action({ action: 'save', text: 'Use strict TypeScript types in all API handlers.', kind: 'preference', pinned: true }, { host: 'cursor' })

  const cliScript = fileURLToPath(new URL('../../bin/somnia.mjs', import.meta.url))
  const rawOut = execFileSync(process.execPath, [cliScript, 'mcp', '--host', 'cursor', '--dir', dir], {
    input: [
      { jsonrpc: '2.0', id: 7, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: 'memory://index' } },
    ].map((message) => JSON.stringify(message)).join('\n') + '\n',
    encoding: 'utf8',
    timeout: 5000,
  })
  const replies = rawOut.trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(replies.find((reply) => reply.id === 7).result.instructions, undefined)
  assert.match(replies.find((reply) => reply.id === 8).result.contents[0].text, /Use strict TypeScript types in all API handlers/)
})

test('real MCP stdio keeps a note private until locally shared and stops sharing on request', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-share-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const workspace = path.join(dir, '测试 project')
  const cli = fileURLToPath(new URL('../../bin/somnia.mjs', import.meta.url))
  const run = (args, input) => execFileSync(process.execPath, [cli, ...args, '--dir', dir], {
    input, encoding: 'utf8', timeout: 5000,
  })
  const action = (host, scope, args) => {
    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'memory', arguments: args } },
    ]
    const stdin = requests.map((request) => JSON.stringify(request)).join('\n') + '\n'
    const out = run(['mcp', '--host', host, '--workspace', scope], stdin).trim().split('\n')
    const reply = out.map((line) => JSON.parse(line)).find((message) => message.id === 2)
    assert.ok(reply?.result && !reply.result.isError)
    return JSON.parse(reply.result.content[0].text)
  }
  const text = 'Use a synthetic checklist when preparing release notes.'
  const saved = action('dsh', workspace, { action: 'save', text, pinned: true })
  assert.deepEqual(action('codex', workspace, { action: 'list' }), [])
  assert.equal(JSON.parse(run(['share', saved.id])).changed, true)
  assert.equal(action('codex', workspace, { action: 'list' })[0].text, text)
  assert.deepEqual(action('codex', path.join(dir, 'other project'), { action: 'list' }), [])
  assert.equal(JSON.parse(run(['unshare', saved.id])).changed, true)
  assert.deepEqual(action('codex', workspace, { action: 'list' }), [])
  assert.equal(action('dsh', workspace, { action: 'list' })[0].id, saved.id)
})


test('Claude Code hook with cwd injects unscoped MCP memories and same-project memories, not another project\'s', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'somnia-hook-cwd-'))
  const project = path.join(dir, 'my-project')
  const other = path.join(dir, 'other-project')
  fs.mkdirSync(project)
  fs.mkdirSync(other)
  const runHook = (cwd, prompt, event = 'UserPromptSubmit') => execFileSync(process.execPath, [hookScript, '--host', 'claude', '--dir', dir, '--event', event], {
    input: JSON.stringify({
      session_id: 'abc123',
      transcript_path: path.join(dir, 'transcript.jsonl'),
      cwd,
      permission_mode: 'default',
      hook_event_name: event,
      ...(event === 'SessionStart' ? { source: 'startup' } : {}),
      ...(prompt ? { prompt } : {}),
    }),
    encoding: 'utf8',
  })

  // Empty store: Claude Code's UserPromptSubmit payload yields no context.
  assert.deepEqual(JSON.parse(runHook(project, 'Add a stats module and get the dependencies installed')), {})

  // Default MCP install: bound to the host, no --workspace. This is how "ask the agent to remember" is stored.
  const mcp = createSomnia({ dir, access: { host: 'claude' } })
  const prettier = 'Always format code with Prettier before committing.'
  await mcp.action({ action: 'save', kind: 'preference', text: prettier, scope: { object: 'formatting', situation: 'before git commit' } })

  const afterMcp = JSON.parse(runHook(project, 'Please commit the formatting changes'))
  assert.match(afterMcp.hookSpecificOutput.additionalContext, /Prettier/)
  assert.equal(afterMcp.hookSpecificOutput.hookEventName, 'UserPromptSubmit')

  // Capture + consolidate in one project (the hook stamps the cwd as the workspace).
  const hookA = createSomnia({ dir, access: { host: 'claude', scope: project } })
  const hookB = createSomnia({ dir, access: { host: 'claude', scope: other } })
  await hookA.action({ action: 'save', kind: 'preference', text: 'This project uses pnpm. Never run npm or npx.', scope: { object: 'package manager' } })
  await hookB.action({ action: 'save', kind: 'preference', text: 'This project uses yarn.', scope: { object: 'package manager' } })

  const inA = JSON.parse(runHook(project, 'Add a stats module and get the dependencies installed'))
  assert.match(inA.hookSpecificOutput.additionalContext, /pnpm/)
  assert.match(inA.hookSpecificOutput.additionalContext, /Prettier/)
  assert.doesNotMatch(inA.hookSpecificOutput.additionalContext, /yarn/)

  const inB = JSON.parse(runHook(other, 'Add a stats module and get the dependencies installed'))
  assert.match(inB.hookSpecificOutput.additionalContext, /yarn/)
  assert.match(inB.hookSpecificOutput.additionalContext, /Prettier/)
  assert.doesNotMatch(inB.hookSpecificOutput.additionalContext, /pnpm/)

  const start = JSON.parse(runHook(project, undefined, 'SessionStart'))
  assert.match(start.hookSpecificOutput.additionalContext, /pnpm/)
  assert.equal(start.hookSpecificOutput.hookEventName, 'SessionStart')

  fs.rmSync(dir, { recursive: true, force: true })
})
