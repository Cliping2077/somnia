/**
 * Zero-dependency LLM adapter for background sleep consolidation outside DSH.
 * Supports OpenAI-compatible (DeepSeek / OpenAI) and Anthropic / Gemini REST endpoints
 * when an API key is present in environment variables.
 */
/**
 * Model used for consolidation requests. SOMNIA_CONSOLIDATION_MODEL wins, then SOMNIA_MODEL, then the
 * provider default. Unset means the same behavior as before this setting existed.
 */
export function consolidationModel(env = process.env, fallback) {
  const pick = (value) => (typeof value === 'string' && value.trim() ? value.trim() : '')
  return pick(env.SOMNIA_CONSOLIDATION_MODEL) || pick(env.SOMNIA_MODEL) || fallback
}

export function createEnvGenerator(env = process.env, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return undefined

  const deepseekKey = env.SOMNIA_API_KEY || env.DEEPSEEK_API_KEY
  const openaiKey = env.OPENAI_API_KEY
  const anthropicKey = env.ANTHROPIC_API_KEY
  const geminiKey = env.GEMINI_API_KEY

  if (!deepseekKey && !openaiKey && !anthropicKey && !geminiKey) return undefined

  return async ({ system, user, maxTokens = 4000, signal }) => {
    if (signal?.aborted) return { text: '', usage: null }
    if (deepseekKey || openaiKey) {
      const baseUrl = (env.SOMNIA_BASE_URL || (deepseekKey ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1')).replace(/\/+$/, '')
      const apiKey = deepseekKey || openaiKey
      const model = consolidationModel(env, deepseekKey ? 'deepseek-chat' : 'gpt-4o-mini')
      const res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal,
      })
      if (!res.ok) return { text: '', usage: null }
      const data = await res.json()
      return {
        text: data?.choices?.[0]?.message?.content || '',
        usage: data?.usage || null,
      }
    }
    if (anthropicKey) {
      const model = consolidationModel(env, 'claude-3-5-haiku-latest')
      const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': anthropicKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          temperature: 0.1,
          system,
          messages: [{ role: 'user', content: user }],
        }),
        signal,
      })
      if (!res.ok) return { text: '', usage: null }
      const data = await res.json()
      const text = Array.isArray(data?.content)
        ? data.content.filter((b) => b?.type === 'text').map((b) => b.text).join('')
        : ''
      return { text, usage: data?.usage || null }
    }
    if (geminiKey) {
      const model = consolidationModel(env, 'gemini-2.5-flash')
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: maxTokens },
        }),
        signal,
      })
      if (!res.ok) return { text: '', usage: null }
      const data = await res.json()
      const text = data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('') || ''
      return { text, usage: null }
    }
    return { text: '', usage: null }
  }
}

/**
 * Where a configured provider sends excerpts, for notices shown before any data leaves the machine.
 * Returns null when no provider key is present.
 */
export function describeEnvProvider(env = process.env) {
  const deepseekKey = env.SOMNIA_API_KEY || env.DEEPSEEK_API_KEY
  if (deepseekKey || env.OPENAI_API_KEY) {
    const baseUrl = env.SOMNIA_BASE_URL || (deepseekKey ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1')
    try { return new URL(baseUrl).host } catch { return baseUrl }
  }
  if (env.ANTHROPIC_API_KEY) return 'api.anthropic.com'
  if (env.GEMINI_API_KEY) return 'generativelanguage.googleapis.com'
  return null
}
