/**
 * DSH adapter for @somnia/core.
 *
 * The sleep loop lives in ./core.js, a copy of packages/core/src/somnia.js kept
 * in sync by scripts/sync-core.mjs (edit the core, then run `npm run sync-core`).
 * This file only wires DSH events, the model, prompt injection, and the memory
 * tool. Porting to another host means replacing this file, not core.js.
 */
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { captureChunks, createSomnia, normalizeText, redactSecrets, resolveSomniaDir, salienceOf, toWellFormedString } from './core.js'

export const name = 'memory'
export const inject = ['tools', 'systemPrompt']

const DREAM_COOLDOWN_MS = 6 * 60 * 60 * 1000
const MAX_TIMEOUT_MS = 2_147_483_647
const MEMORY_ACTIONS = [
  'save', 'search', 'recall', 'list', 'hide', 'show', 'pin', 'forget', 'edit', 'source',
  'dream', 'state',
]

export const RECALL_MARKER = '[long-term memory]'
const AUTO_RECALL_K = 6
const AUTO_RECALL_MAX_CHARS = 1400

export function messageText(message) {
  if (!message) return ''
  if (typeof message.content === 'string') return message.content.trim()
  const blocks = Array.isArray(message.content) ? message.content : []
  return blocks.filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text).join(' ').trim()
}

function userTextForMemory(message, minLength = 1) {
  const text = messageText(message)
  if (text.length < minLength || /^[/<\[]/.test(text)) return ''
  return toWellFormedString(normalizeText(redactSecrets(text)))
}

/**
 * Build a recall preview for diagnostic and test callers. The DSH adapter
 * exposes live recall through the memory tool and system prompt section.
 */
export function buildRecallMessage(messages, somnia, opts = {}) {
  const k = Number(opts.k) > 0 ? Number(opts.k) : AUTO_RECALL_K
  const maxChars = Number(opts.maxChars) > 0 ? Number(opts.maxChars) : AUTO_RECALL_MAX_CHARS
  if (!Array.isArray(messages)) return null
  if (messages.some((message) => messageText(message).includes(RECALL_MARKER))) return null
  const text = messages
    .filter((message) => message && message.role === 'user' && (!message.source || message.source.kind === 'user'))
    .map(messageText)
    .join('\n')
    .trim()
  if (text.length < 8) return null
  const recall = somnia.retrieve(text, k, { host: opts.host })
  const entries = (recall.entries || []).filter((entry) => !entry.superseded)
  // Raw episodes are evidence, not memory: only durable, non-question episodes may be
  // injected, and at most two. Chatter ("...怎么样", "...吗？") stays out.
  const episodes = (recall.episodes || [])
    .filter((episode) => typeof episode.text === 'string'
      && episode.text.length <= 200
      && !/[?？]\s*$/.test(episode.text)
      && salienceOf(episode.text) >= 1.5)
    .slice(0, 2)
  const parts = [...entries, ...episodes]
    .map((entry) => entry && entry.text)
    .filter((value) => typeof value === 'string' && value.length > 0)
  if (parts.length === 0) return null
  const block = `${RECALL_MARKER} relevant long-term memory (use silently; do not repeat it to the user):\n`
    + parts.map((value) => `- ${value}`).join('\n')
  return {
    id: randomUUID(),
    role: 'user',
    source: { kind: 'user' },
    content: [{ type: 'text', text: block.slice(0, maxChars) }],
  }
}

/**
 * Optional `consolidationModel` config: "provider/model" or { provider, model }. Unset or invalid means the
 * agent's default model, as before.
 */
export function parseConsolidationModel(value) {
  if (value && typeof value === 'object' && typeof value.provider === 'string' && typeof value.model === 'string'
      && value.provider.trim() && value.model.trim()) return { provider: value.provider.trim(), model: value.model.trim() }
  if (typeof value !== 'string') return undefined
  const slash = value.indexOf('/')
  if (slash <= 0 || slash === value.length - 1) return undefined
  const provider = value.slice(0, slash).trim()
  const model = value.slice(slash + 1).trim()
  return provider && model ? { provider, model } : undefined
}

async function callModel(services, system, userText, maxTokens, signal) {
  const llm = services.llm
  const selection = services.consolidationModel || (services.defaultModel && typeof services.defaultModel.currentSelection === 'function'
    ? services.defaultModel.currentSelection()
    : undefined)
  if (typeof llm?.stream !== 'function' || !selection?.provider || !selection.model || signal?.aborted) return null
  const controller = new AbortController()
  const interrupt = () => controller.abort()
  signal?.addEventListener('abort', interrupt, { once: true })
  const timer = setTimeout(() => controller.abort(), 90000)
  timer.unref()
  let text = ''
  let usage = null
  try {
    const stream = llm.stream({
      provider: selection.provider,
      model: selection.model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
      maxTokens: maxTokens || 4000,
      temperature: 0.1,
      signal: controller.signal,
    })
    for await (const chunk of stream) {
      if (controller.signal.aborted) break
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      if (chunk && chunk.usage) usage = chunk.usage
      else if (chunk && chunk.data && chunk.data.usage) usage = chunk.data.usage
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', interrupt)
  }
  return { text, usage }
}

export function apply(ctx, config) {
  const dir = resolveSomniaDir(config && typeof config.dir === 'string' && config.dir.length > 0 ? config.dir : undefined)
  const consolidationModel = parseConsolidationModel(config?.consolidationModel)
  const somnia = createSomnia({
    dir,
    access: { host: 'dsh', scope: typeof config?.workspace === 'string' && config.workspace ? path.resolve(config.workspace) : undefined },
    embed: (config && typeof config.embed === 'function') ? config.embed : undefined,
    generate: async ({ system, user, maxTokens, signal }) => {
      const services = { llm: ctx.get('llm'), defaultModel: ctx.get('agentDefaultModel'), consolidationModel }
      const result = await callModel(services, system, user, maxTokens, signal)
      return result || { text: '', usage: null }
    },
  })

  const configuredIdle = Number(config?.idleMinutes ?? NaN)
  if (Number.isFinite(configuredIdle) && configuredIdle >= 0) somnia.setIdleMinutes(configuredIdle)
  const configuredCooldown = Number(config?.dreamCooldownMinutes) * 60 * 1000
  const cooldownMs = Number.isFinite(configuredCooldown)
    ? Math.max(DREAM_COOLDOWN_MS, configuredCooldown)
    : DREAM_COOLDOWN_MS

  // The adapter has one shared memory store, so it may dream only when every
  // agent with an observed status is idle.
  const statuses = new Map()
  const recentQueries = new Map()
  const rememberQuery = (sessionId, text) => {
    if (!sessionId || !text) return
    recentQueries.delete(sessionId)
    const end = text.codePointAt(299) > 0xffff ? 299 : 300
    recentQueries.set(sessionId, text.slice(0, end))
    if (recentQueries.size > 32) recentQueries.delete(recentQueries.keys().next().value)
  }
  let timer = null
  let idleSince = null
  let dreamAttempted = false
  let idleEpoch = 0

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const dreamDeadline = () => {
    const { idleMinutes, lastDreamAt, lastAttemptAt, paused } = somnia.state()
    if (idleSince === null || dreamAttempted || paused || !somnia.isHostEnabled('dsh') || idleMinutes <= 0) return null
    const idleDelay = idleMinutes * 60 * 1000
    if (!Number.isFinite(idleDelay)) return null
    const lastRun = Math.max(lastDreamAt, lastAttemptAt)
    return Math.max(idleSince + idleDelay, lastRun ? lastRun + cooldownMs : 0)
  }

  const scheduleDream = () => {
    clearTimer()
    const dueAt = dreamDeadline()
    if (dueAt === null) return
    timer = setTimeout(() => {
      timer = null
      const currentDeadline = dreamDeadline()
      if (currentDeadline === null) return
      if (Date.now() < currentDeadline) {
        scheduleDream()
        return
      }
      dreamAttempted = true
      const startedIn = idleEpoch
      void somnia.dream('idle').then((result) => {
        if (idleEpoch !== startedIn || idleSince === null || !(result.backlogRemaining > 0)) return
        if (result.engine !== 'model' && result.engine !== 'gated') return
        dreamAttempted = false
        scheduleDream()
      }).catch(() => console.warn('Somnia idle consolidation failed.'))
    }, Math.min(MAX_TIMEOUT_MS, Math.max(0, dueAt - Date.now())))
    timer.unref()
  }

  const beginIdle = () => {
    if (idleSince !== null || statuses.size === 0 || [...statuses.values()].some((status) => status !== 'idle')) return
    idleSince = Date.now()
    dreamAttempted = false
    somnia.setState('asleep')
    scheduleDream()
  }

  const wake = () => {
    clearTimer()
    idleEpoch += 1
    idleSince = null
    somnia.interruptDream()
    somnia.setState('awake')
  }

  ctx.on('agent/status', ({ agent, status }) => {
    if (agent?.id === undefined) return
    statuses.set(agent.id, status)
    if (status === 'idle') beginIdle()
    else wake()
  })
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (message?.source?.kind !== 'user') return
    if (agent?.id !== undefined) statuses.set(agent.id, 'running')
    const sid = agent?.session?.id ?? agent?.session
    if (sid) rememberQuery(String(sid), userTextForMemory(message))
    wake()
  })
  // Broad capture; chunk detailed user messages (>600 chars, up to 3,300 chars) rather than dropping them.
  ctx.on('session/event', (session, event) => {
    if (event === null || typeof event !== 'object' || event.type !== 'user/message') return
    const message = event.data
    if (message === null || typeof message !== 'object') return
    if (message.source && message.source.kind !== 'user') return
    const text = userTextForMemory(message, 6)
    if (!text) return
    const sessionId = session && session.id ? String(session.id) : ''
    rememberQuery(sessionId, text)
    for (const chunk of captureChunks(text)) somnia.capture(sessionId, chunk, { host: 'dsh' })
  })
  ctx.on('agent/disposed', ({ agent }) => {
    if (!statuses.delete(agent?.id)) return
    if (statuses.size === 0) wake()
    else beginIdle()
  })
  ctx.effect(() => () => {
    clearTimer()
    idleSince = null
    statuses.clear()
    recentQueries.clear()
    somnia.interruptDream()
  }, 'memory: dream timers')

  ctx.systemPrompt.section({
    name: 'memory:index',
    order: 850,
    // Pass the session's working directory so scope-relevant entries rank first; a context that an
    // entry explicitly excludes drops it from the injection.
    text: () => {
      const parts = []
      try {
        const agent = ctx.agents && typeof ctx.agents.currentInitiator === 'function' ? ctx.agents.currentInitiator() : undefined
        const session = agent && agent.session ? agent.session : undefined
        if (session && ctx.workingDirectory && typeof ctx.workingDirectory.get === 'function') {
          parts.push(String(ctx.workingDirectory.get(session)))
        }
        const sid = session?.id ?? (typeof session === 'string' ? session : undefined)
        if (sid && recentQueries.has(String(sid))) parts.push(recentQueries.get(String(sid)))
      } catch (error) {
        /* fallback to global profile injection */
      }
      return somnia.injectText(parts.filter(Boolean).join(' '), { host: 'dsh' })
    },
  })

  // NOTE: per-step retrieval used to prepend a user-role message here, which the Web
  // transcript rendered as a visible bubble. User-role messages are surface events, not
  // hidden context; use the invisible channels instead (system prompt section + the
  // memory tool's recall action). Do not re-add a user message here.

  ctx.tools.register({
    name: 'memory',
    description:
      'Inspect and maintain long-term memory. Pinned and profile entries are injected verbatim; the rest is a summary. '
      + 'Actions: save, search, recall, list, pin, hide, show, forget, edit, source, dream, state. Use the Somnia CLI or Dream Journal for store settings, sharing and snapshots.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: MEMORY_ACTIONS, description: 'Memory operation.' },
        text: { type: 'string', description: 'Statement to save, or the replacement text for edit.' },
        scope: {
          type: 'object',
          additionalProperties: false,
          description: 'Applicability for edit: the object it applies to and the situation.',
          properties: {
            object: { type: 'string' },
            situation: { type: 'string' },
            excludes: { type: 'string' },
          },
        },
        cues: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional retrieval cues (synonyms, hypernyms, aliases) for save or edit.',
        },
        kind: { type: 'string', enum: ['fact', 'preference', 'feedback', 'procedure', 'lesson', 'note'], description: 'Entry class; default note.' },
        confidence: { type: 'number', description: '0–1 confidence for save.' },
        pinned: { type: 'boolean', description: 'Pin on save/pin: pinned entries survive rewrites and are injected verbatim.' },
        subject: { type: 'string', description: 'Subject key for related factual entries; recall groups newer and older values within the same section and scope.' },
        query: { type: 'string', description: 'Search query.' },
        id: { type: 'string', description: 'Entry id for pin/hide/show/forget/edit/source.' },
        status: { type: 'string', enum: ['foreground', 'background'], description: 'Filter for list.' },
        limit: { type: 'number', description: 'Result cap.' },
        contextWindow: { type: 'number', description: 'Adjacent intra-session turns to include on recall (0–3).' },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          result: { description: 'Action-specific JSON result.' },
        },
        required: ['ok', 'action'],
      },
      render: (_args, value) => {
        const text = typeof value.result === 'string' ? value.result : JSON.stringify(value.result, null, 2)
        return [{ type: 'text', text: text.length > 16000 ? `${text.slice(0, 16000)}\n…[truncated]` : text }]
      },
    },
    timeoutMs: 120000,
    isConcurrencySafe: () => true,
    async execute(args) {
      if (!MEMORY_ACTIONS.includes(args?.action)) throw new Error('Unknown memory action')
      const result = await somnia.action(args)
      const payload = args.action === 'dream' ? { lastDreamAt: somnia.state().lastDreamAt, ...result } : result
      // Harness validates canonical tool output before rendering it. Optional core
      // fields can be undefined in memory and are omitted in the JSON representation.
      return { ok: true, action: args.action, result: JSON.parse(JSON.stringify(payload ?? null)) }
    },
  })
}
