/**
 * @cliping2077/somnia — Zero-dependency MCP server + OpenAI Codex CLI 0.171+ sleeping-dot statusline.
 *
 * Exposes host-bound memory actions. Store administration stays in the local CLI and journal.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  createSomnia,
  normalizeHostId,
  resolveSomniaDir,
} from './core.js'
import { createEnvGenerator } from './llm.js'
import { semanticFor } from './semantic.js'

export const SERVER_NAME = 'somnia-memory'
export const SERVER_VERSION = '1.3.6'
export const STATUSLINE_URI = 'ui://somnia/footer'
export const MEMORY_RESOURCE_URI = 'memory://index'

const DREAM_COOLDOWN_MS = 6 * 60 * 60 * 1000
const MAX_TIMEOUT_MS = 2_147_483_647
const LEGACY_MCP_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'])
const DEFAULT_MCP_VERSION = '2025-11-25'
const MODEL_TIMEOUT_MS = 60_000

export const SAFE_MEMORY_ACTIONS = [
  'save', 'search', 'recall', 'list', 'hide', 'show', 'pin', 'forget', 'edit', 'source',
  'dream', 'state',
]

const BREATHING_DOTS = [
  { glyph: '●', color: '#94a3b8' },
  { glyph: '•', color: '#64748b' },
  { glyph: '◦', color: '#52525b' },
]

export function readHostActivity(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'host-activity.json'), 'utf8')) || {}
  } catch {
    return {}
  }
}

export function writeHostActivity(dir, host, patch) {
  const key = normalizeHostId(host) || 'mcp'
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, 'host-activity.json')
  const current = readHostActivity(dir)
  current[key] = { ...(current[key] || {}), ...patch }
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(temp, JSON.stringify(current, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return current[key]
}

export function formatSleepStatusText(brandName, elapsedMs, locale = 'en') {
  const totalMinutes = Math.floor(Math.max(0, elapsedMs) / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  const isZh = /^zh/i.test(String(locale || ''))
  if (isZh) {
    if (totalMinutes === 0) return `${brandName} 正在睡眠，刚睡着`
    if (hours === 0) return `${brandName} 正在睡眠，已睡 ${minutes} 分钟`
    return `${brandName} 正在睡眠，已睡 ${hours} 小时 ${minutes} 分钟`
  }
  const unit = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
  const prefix = `${brandName} is sleeping · `
  if (totalMinutes === 0) return prefix + 'Just fell asleep'
  if (hours === 0) return prefix + unit(minutes, 'minute')
  return prefix + (minutes === 0 ? unit(hours, 'hour') : `${unit(hours, 'hour')} ${unit(minutes, 'minute')}`)
}

export function renderCodexSleepFooter({ somnia, dir, now = Date.now(), locale = process.env.LANG || 'en', frameSeed } = {}) {
  if (!somnia.isHostEnabled('codex') || !somnia.hostConfig('codex').sleepIndicator) {
    return { type: 'text', children: [] }
  }
  const st = somnia.state()
  if (st.idleMinutes <= 0) return { type: 'text', children: [] }
  const act = readHostActivity(dir).codex || {}
  if (act.running === true) return { type: 'text', children: [] }
  const idleSince = Number(act.idleSince || act.lastActivityAt || st.since || now)
  const idleThresholdMs = st.idleMinutes * 60_000
  const idleElapsed = now - idleSince
  if (idleElapsed < idleThresholdMs) return { type: 'text', children: [] }

  const asleepFor = idleElapsed - idleThresholdMs
  const step = Number.isInteger(frameSeed) ? Math.abs(frameSeed) % BREATHING_DOTS.length : Math.floor(now / 1500) % BREATHING_DOTS.length
  const dot = BREATHING_DOTS[step]
  const label = formatSleepStatusText('Codex', asleepFor, locale)
  return {
    type: 'text',
    children: [
      { type: 'text', props: { color: dot.color, weight: 'bold' }, children: [dot.glyph] },
      ' ',
      { type: 'text', props: { color: '#71717a' }, children: [label] },
      ' ',
      { type: 'text', props: { color: '#52525b' }, children: ['zzz'] },
    ],
  }
}

export function memoryToolSchema() {
  return {
    name: 'memory',
    title: 'Somnia Sleep-Stage Memory',
    description:
      'Inspect memories available to this client, and maintain its own private memories. '
      + 'Cross-client sharing is controlled by the user in the local journal.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: SAFE_MEMORY_ACTIONS },
        text: { type: 'string', description: 'Statement to save, or replacement text for edit.' },
        scope: {
          type: 'object',
          additionalProperties: false,
          properties: {
            object: { type: 'string' },
            situation: { type: 'string' },
            excludes: { type: 'string' },
          },
        },
        cues: { type: 'array', items: { type: 'string' } },
        kind: { type: 'string', enum: ['fact', 'preference', 'feedback', 'procedure', 'lesson', 'note'] },
        confidence: { type: 'number' },
        pinned: { type: 'boolean' },
        subject: { type: 'string' },
        query: { type: 'string' },
        id: { type: 'string' },
        status: { type: 'string', enum: ['foreground', 'background'] },
        limit: { type: 'number' },
        contextWindow: { type: 'number' },
      },
      required: ['action'],
    },
  }
}

export function statuslineToolSchema() {
  return {
    name: 'somnia_statusline',
    title: 'Somnia Sleep Status Line',
    description: 'Native Codex CLI sleeping-dot statusline provider.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: {
      'openai/ui': {
        entrypoints: [{ type: 'statusline', resourceUri: STATUSLINE_URI }],
      },
    },
  }
}

export function createMcpServer({
  dir = resolveSomniaDir(),
  host = process.env.SOMNIA_HOST || 'mcp',
  scope,
  generate,
  allowProvider = false,
  allowSampling = false,
  now = Date.now,
  locale = process.env.LANG || 'en',
  enableIdleTimer = true,
  cooldownMs = DREAM_COOLDOWN_MS,
  // Optional local semantic recall: only when the user opted in (`somnia semantic on`) and the model is installed.
  semantic = semanticFor(dir, { onError: (error) => process.stderr.write(`Somnia: ${error.message}\n`) }),
} = {}) {
  const callerHost = normalizeHostId(host) || 'mcp'
  const envGenerator = generate !== undefined ? generate : allowProvider ? createEnvGenerator() : null
  const samplingModelHint = typeof process.env.SOMNIA_CONSOLIDATION_MODEL === 'string' ? process.env.SOMNIA_CONSOLIDATION_MODEL.trim() : ''
  let clientSupportsSampling = false
  let initialized = false
  let requestClient = null

  const sendToModel = async (genArgs) => {
    if (typeof envGenerator === 'function') {
      return envGenerator(genArgs)
    }
    if (initialized && clientSupportsSampling && typeof requestClient === 'function' && !genArgs?.signal?.aborted) {
      try {
        const res = await requestClient('sampling/createMessage', {
          systemPrompt: genArgs.system,
          messages: [{ role: 'user', content: { type: 'text', text: genArgs.user } }],
          maxTokens: genArgs.maxTokens || 4000,
          temperature: 0.1,
          // Advisory only: the client chooses the model. Sent only when SOMNIA_CONSOLIDATION_MODEL is set.
          ...(samplingModelHint ? { modelPreferences: { hints: [{ name: samplingModelHint }] } } : {}),
        }, genArgs.signal)
        const content = res?.content
        const text = typeof content?.text === 'string'
          ? content.text
          : (Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('') : '')
        return { text, usage: null }
      } catch {
        return { text: '', usage: null }
      }
    }
    return { text: '', usage: null }
  }

  const compositeGenerator = async (genArgs) => {
    if (!canConsolidate() || genArgs.signal?.aborted) return { text: '', usage: null }
    const busy = () => Object.values(readHostActivity(dir)).some((item) => item?.running === true)
    if (busy()) return { text: '', usage: null }
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const lock = path.join(dir, '.model-generation.lock')
    let lease
    try {
      lease = fs.openSync(lock, 'wx', 0o600)
    } catch (error) {
      if (error.code === 'EEXIST') return { text: '', usage: null }
      throw error
    }
    const watchdog = new AbortController()
    const deadline = AbortSignal.timeout(MODEL_TIMEOUT_MS)
    const signal = AbortSignal.any([genArgs.signal, watchdog.signal, deadline].filter(Boolean))
    const activity = setInterval(() => {
      if (busy()) watchdog.abort()
    }, 250)
    activity.unref()
    try {
      fs.writeFileSync(lease, String(process.pid), 'utf8')
      const result = await sendToModel({ ...genArgs, signal })
      return signal.aborted ? { text: '', usage: null } : result
    } finally {
      clearInterval(activity)
      fs.closeSync(lease)
      fs.rmSync(lock, { force: true })
    }
  }

  const scopePath = scope ? path.resolve(scope) : undefined
  const somnia = createSomnia({
    dir,
    now,
    access: { host: callerHost, scope: scopePath },
    generate: typeof envGenerator === 'function' || allowSampling ? compositeGenerator : undefined,
    ...(semantic ? { semantic } : {}),
  })

  let frameCounter = 0
  let idleTimer = null
  let idleSince = now()
  let dreamAttempted = false
  let idleEpoch = 0

  const clearIdleTimer = () => {
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = null
  }

  const canConsolidate = () => initialized && (typeof envGenerator === 'function'
    || (clientSupportsSampling && typeof requestClient === 'function'))

  const dreamDeadline = () => {
    if (!enableIdleTimer || !canConsolidate() || !somnia.isHostEnabled(callerHost)) return null
    const { idleMinutes, lastDreamAt, lastAttemptAt, paused } = somnia.state()
    if (idleSince === null || dreamAttempted || paused || idleMinutes <= 0) return null
    const allHosts = readHostActivity(dir)
    if (Object.values(allHosts).some((h) => h && h.running === true)) return now() + 1_000
    const startedIdle = Math.max(idleSince, Number(allHosts[callerHost]?.idleSince) || 0)
    const idleDelay = idleMinutes * 60_000
    const lastRun = Math.max(lastDreamAt, lastAttemptAt)
    return Math.max(startedIdle + idleDelay, lastRun ? lastRun + cooldownMs : 0)
  }

  const scheduleIdleDream = () => {
    clearIdleTimer()
    const dueAt = dreamDeadline()
    if (dueAt === null) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      const currentDue = dreamDeadline()
      if (currentDue === null) return
      if (now() < currentDue) {
        scheduleIdleDream()
        return
      }
      dreamAttempted = true
      const startedEpoch = idleEpoch
      somnia.setState('asleep')
      void somnia.dream('idle').then((res) => {
        if (idleEpoch !== startedEpoch || idleSince === null || !(res?.backlogRemaining > 0)) return
        if (res.engine !== 'model' && res.engine !== 'gated') return
        dreamAttempted = false
        scheduleIdleDream()
      }).catch(() => {})
    }, Math.min(MAX_TIMEOUT_MS, Math.max(0, dueAt - now())))
    idleTimer.unref?.()
  }

  const recordActivityAndWake = () => {
    clearIdleTimer()
    idleEpoch += 1
    idleSince = now()
    dreamAttempted = false
    somnia.interruptDream()
    somnia.setState('awake')
    writeHostActivity(dir, callerHost, { idleSince, lastActivityAt: idleSince })
    scheduleIdleDream()
  }

  async function handleRequest(request) {
    if (!request || typeof request !== 'object' || typeof request.method !== 'string') {
      return { error: { code: -32600, message: 'Invalid Request' } }
    }
    const { method, params = {} } = request

    if (method === 'initialize') {
      initialized = false
      const protocolVersion = LEGACY_MCP_VERSIONS.has(params?.protocolVersion) ? params.protocolVersion : DEFAULT_MCP_VERSION
      clientSupportsSampling = allowSampling && protocolVersion === params?.protocolVersion
        && params?.capabilities?.sampling != null
      recordActivityAndWake()
      return {
        result: {
          protocolVersion,
          capabilities: { tools: {}, resources: {}, prompts: {} },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        },
      }
    }
    if (method === 'notifications/initialized') {
      initialized = true
      scheduleIdleDream()
      return {}
    }
    if (method === 'ping') return { result: {} }
    if (method === 'prompts/list') {
      return {
        result: {
          prompts: [{
            name: 'memory-context',
            description: 'Inject active scoped Somnia long-term memories for this host and workspace.',
          }],
        },
      }
    }
    if (method === 'prompts/get') {
      const text = somnia.injectText(scopePath || '') || 'No active foreground memories yet.'
      return {
        result: {
          description: 'Active Somnia memory context',
          messages: [{ role: 'user', content: { type: 'text', text } }],
        },
      }
    }
    if (method === 'tools/list') {
      return { result: { tools: [memoryToolSchema(), statuslineToolSchema()] } }
    }
    if (method === 'tools/call') {
      const toolName = params?.name
      if (toolName === 'somnia_statusline') {
        return { result: { content: [{ type: 'text', text: `Statusline resource: ${STATUSLINE_URI}` }] } }
      }
      if (toolName !== 'memory') {
        return { error: { code: -32602, message: `Unknown tool: ${String(toolName)}` } }
      }
      const args = params?.arguments || {}
      if (!SAFE_MEMORY_ACTIONS.includes(args?.action)) {
        return { error: { code: -32602, message: 'Unsupported or disallowed memory action' } }
      }
      recordActivityAndWake()
      try {
        const out = await somnia.action(args)
        return {
          result: {
            content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          },
        }
      } catch (err) {
        return {
          result: {
            isError: true,
            content: [{ type: 'text', text: String(err?.message || err) }],
          },
        }
      }
    }
    if (method === 'resources/list') {
      return {
        result: {
          resources: [
            {
              name: 'memory-index',
              uri: MEMORY_RESOURCE_URI,
              mimeType: 'text/markdown',
              description: 'Active scoped Somnia long-term memory block for the current host.',
            },
            {
              name: 'footer',
              uri: STATUSLINE_URI,
              mimeType: 'application/json',
              description: 'Native Codex CLI sleeping-dot statusline node.',
            },
          ],
        },
      }
    }
    if (method === 'resources/templates/list') {
      return { result: { resourceTemplates: [] } }
    }
    if (method === 'resources/read') {
      const uri = params?.uri
      if (uri === MEMORY_RESOURCE_URI) {
        const text = somnia.injectText(scopePath || '')
        return {
          result: {
            contents: [{ uri: MEMORY_RESOURCE_URI, mimeType: 'text/markdown', text }],
          },
        }
      }
      if (uri === STATUSLINE_URI) {
        frameCounter += 1
        const node = renderCodexSleepFooter({ somnia, dir, now: now(), locale, frameSeed: frameCounter })
        return {
          result: {
            contents: [{ uri: STATUSLINE_URI, mimeType: 'application/json', text: JSON.stringify(node) }],
          },
        }
      }
      return { error: { code: -32602, message: `Unknown resource URI: ${String(uri)}` } }
    }
    return { error: { code: -32601, message: `Method not found: ${method}` } }
  }

  const attachClientRequester = (fn) => {
    requestClient = fn
    scheduleIdleDream()
  }

  const dispose = () => {
    clearIdleTimer()
    somnia.interruptDream()
  }

  return { somnia, dir, host: callerHost, handleRequest, attachClientRequester, dispose }
}

/** Attach bidirectional dual-mode (Content-Length + newline JSON-RPC) transport to readable/writable streams. */
export function serveStdio(server, input = process.stdin, output = process.stdout) {
  let buffer = Buffer.alloc(0)
  let useContentLength = null
  let nextRpcId = 1
  const pendingClientCalls = new Map()

  const send = (payload) => {
    const json = JSON.stringify(payload)
    if (useContentLength) {
      const byteLen = Buffer.byteLength(json, 'utf8')
      output.write(`Content-Length: ${byteLen}\r\n\r\n${json}`)
    } else {
      output.write(json + '\n')
    }
  }

  if (typeof server.attachClientRequester === 'function') {
    server.attachClientRequester((method, params, signal) => new Promise((resolve, reject) => {
      const id = `somnia-req-${nextRpcId++}`
      if (signal?.aborted) {
        reject(new Error('Sampling already cancelled'))
        return
      }
      const cancel = (reason) => {
        clearTimeout(timer)
        pendingClientCalls.delete(id)
        signal?.removeEventListener('abort', onAbort)
        send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: id, reason } })
        reject(new Error(reason))
      }
      const onAbort = () => cancel('Sampling cancelled')
      const timer = setTimeout(() => cancel('Sampling deadline elapsed'), MODEL_TIMEOUT_MS)
      timer.unref?.()
      signal?.addEventListener('abort', onAbort, { once: true })
      pendingClientCalls.set(id, {
        resolve: (val) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          resolve(val)
        },
        reject: (err) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          reject(err)
        },
      })
      send({ jsonrpc: '2.0', id, method, params })
    }))
  }

  const dispatch = async (rawText) => {
    let parsed
    try {
      parsed = JSON.parse(rawText)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    if (!parsed || typeof parsed !== 'object') return
    // Handle JSON-RPC response to our outgoing sampling/createMessage call
    if (!('method' in parsed) && 'id' in parsed && pendingClientCalls.has(parsed.id)) {
      const pending = pendingClientCalls.get(parsed.id)
      pendingClientCalls.delete(parsed.id)
      if (parsed.error) pending.reject(new Error(parsed.error.message || 'RPC error'))
      else pending.resolve(parsed.result)
      return
    }
    if (!('id' in parsed)) {
      if (parsed.method === 'notifications/initialized') await server.handleRequest(parsed)
      return
    }
    const outcome = await server.handleRequest(parsed)
    send({ jsonrpc: '2.0', id: parsed.id, ...outcome })
  }

  input.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
    while (buffer.length > 0) {
      const preview = buffer.subarray(0, Math.min(buffer.length, 64)).toString('utf8')
      if (useContentLength === null) {
        const trimmed = preview.trimStart()
        if (trimmed.length === 0) break
        useContentLength = /^Content-Length:/i.test(trimmed)
      }
      if (useContentLength) {
        const headerEnd = buffer.indexOf('\r\n\r\n')
        if (headerEnd < 0) break
        const header = buffer.subarray(0, headerEnd).toString('utf8')
        const match = header.match(/Content-Length:\s*(\d+)/i)
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4)
          continue
        }
        const len = Number(match[1])
        const total = headerEnd + 4 + len
        if (buffer.length < total) break
        const body = buffer.subarray(headerEnd + 4, total).toString('utf8')
        buffer = buffer.subarray(total)
        void dispatch(body)
      } else {
        const nl = buffer.indexOf(0x0a)
        if (nl < 0) break
        const line = buffer.subarray(0, nl).toString('utf8').trim()
        buffer = buffer.subarray(nl + 1)
        if (line.length > 0) void dispatch(line)
      }
    }
  })

  input.on('close', () => {
    server.dispose?.()
  })
}
