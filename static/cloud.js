// Standalone Mobile Cloud PWA Engine (100% browser-direct, zero backend required).
// Supports:
//  - Auto-detection of PC Local Server (/api/line-status) vs Cloud Standalone PWA
//  - Single-box API key auto-identification (SiliconFlow / DeepSeek / OpenRouter / Gemini / OpenAI)
//  - CORS-direct streaming SSE chat + SiliconFlow FunAudioLLM/SenseVoiceSmall WAV STT + optional Cloud TTS
//  - 100% localStorage persistence + #setup= zero-trace URL hash sync

import {
  CONTACTS,
  QUICK_SCENARIOS,
  buildCoachPrompt,
  buildDialogueSystem,
  demoCoach,
  demoReply,
  findContact,
  normalizeHint,
  normalizeReview,
  parseJsonObject,
} from './contacts.js'

const STORAGE_KEY = 'vocaflow_standalone_v2'

export const CLOUD_PROVIDERS = {
  siliconflow: {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    badge: '国内 5G 免梯 · 免费语音识别 + 免费口语模型',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    preferredModels: [
      'Qwen/Qwen2.5-7B-Instruct',
      'THUDM/glm-4-9b-chat',
      'Qwen/Qwen2.5-14B-Instruct',
      'deepseek-ai/DeepSeek-V3',
    ],
    sttModel: 'FunAudioLLM/SenseVoiceSmall',
    ttsModel: 'FunAudioLLM/CosyVoice2-0.5B',
    supportsStt: true,
    supportsTts: true,
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    badge: '国内直连 · 高性价比对话',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    preferredModels: ['deepseek-chat'],
    supportsStt: false,
    supportsTts: false,
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    badge: '国际多模型 · 含免费额度',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.0-flash-exp:free',
    preferredModels: [
      'google/gemini-2.0-flash-exp:free',
      'meta-llama/llama-3.3-70b-instruct:free',
      'qwen/qwen-2.5-7b-instruct:free',
      'openai/gpt-4o-mini',
    ],
    supportsStt: false,
    supportsTts: false,
    keyUrl: 'https://openrouter.ai/keys',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    badge: '原生极速流式',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-2.5-flash',
    preferredModels: ['gemini-2.5-flash', 'gemini-2.0-flash'],
    supportsStt: false,
    supportsTts: false,
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    badge: 'GPT-4o-mini + Whisper',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    preferredModels: ['gpt-4o-mini', 'gpt-4.1-mini'],
    sttModel: 'whisper-1',
    ttsModel: 'tts-1',
    supportsStt: true,
    supportsTts: true,
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  custom: {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    badge: '高级自定义 Base URL',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: '',
    preferredModels: [],
    supportsStt: false,
    supportsTts: false,
  },
}

const DEFAULT_SETTINGS = {
  captions: 'Blind listening',
  autoplay: true,
  pause: 1.45,
  speed: 1.0,
  temperature: 0.85,
  accent: 'US',
  stt: 'auto', // 'auto' (cloud SenseVoice if supported else browser), 'cloud', 'browser'
  tts: 'browser', // 'browser' (Smart Natural System Voices) or 'cloud' (SiliconFlow CosyVoice2 / OpenAI TTS)
  cloudTts: false,
  dismissedSetup: false,
}

function uid() {
  if (crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '')
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function readState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return {
        cloud: {
          provider: parsed.cloud?.provider || '',
          apiKey: parsed.cloud?.apiKey || '',
          baseUrl: parsed.cloud?.baseUrl || '',
          model: parsed.cloud?.model || '',
          sttModel: parsed.cloud?.sttModel || '',
          ttsModel: parsed.cloud?.ttsModel || '',
        },
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        messages: parsed.messages && typeof parsed.messages === 'object' ? parsed.messages : {},
        vocab: Array.isArray(parsed.vocab) ? parsed.vocab : [],
      }
    }
  } catch {}
  return {
    cloud: { provider: '', apiKey: '', baseUrl: '', model: '', sttModel: '', ttsModel: '' },
    settings: { ...DEFAULT_SETTINGS },
    sessions: [],
    messages: {},
    vocab: [],
  }
}

function writeState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {}
}

// Auto-detect PC Local Python Server vs Static Cloud PWA (GitHub Pages).
export async function detectRuntimeMode() {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 1600)
  try {
    const res = await fetch('./api/line-status', { cache: 'no-store', signal: ctl.signal })
    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (res.ok && ct.includes('application/json')) {
      const data = await res.json()
      if (data && typeof data.ready === 'boolean') {
        return { mode: 'local', lineStatus: data }
      }
    }
  } catch {}
  finally {
    clearTimeout(timer)
  }
  return { mode: 'cloud', lineStatus: null }
}

// URL hash zero-trace cross-device config import: #setup=<base64url(JSON)>
export function importHashSetup() {
  const hash = window.location.hash || ''
  const match = hash.match(/^#setup=([A-Za-z0-9\-_+=]+)$/)
  if (!match) return null
  // Immediately wipe hash from address bar so secrets never linger in URL or share links!
  try {
    history.replaceState(null, '', window.location.pathname + window.location.search)
  } catch {
    window.location.hash = ''
  }
  try {
    const b64 = match[1].replace(/-/g, '+').replace(/_/g, '/')
    const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : ''
    const json = decodeURIComponent(escape(atob(b64 + pad)))
    const payload = JSON.parse(json)
    if (!payload || !payload.k) return null
    const st = readState()
    const provId = payload.p && CLOUD_PROVIDERS[payload.p] ? payload.p : guessProviderFromPrefix(payload.k) || 'siliconflow'
    const spec = CLOUD_PROVIDERS[provId] || CLOUD_PROVIDERS.siliconflow
    st.cloud = {
      provider: provId,
      apiKey: String(payload.k).trim(),
      baseUrl: String(payload.b || spec.baseUrl).trim(),
      model: String(payload.m || spec.defaultModel).trim(),
      sttModel: spec.sttModel || '',
      ttsModel: spec.ttsModel || '',
    }
    st.settings.dismissedSetup = true
    writeState(st)
    return { provider: provId, providerName: spec.name, model: st.cloud.model }
  } catch {
    return null
  }
}

export function exportHashSetupUrl() {
  const st = readState()
  if (!st.cloud.apiKey) return ''
  const payload = { k: st.cloud.apiKey, p: st.cloud.provider, m: st.cloud.model }
  if (st.cloud.provider === 'custom' && st.cloud.baseUrl) payload.b = st.cloud.baseUrl
  const raw = JSON.stringify(payload)
  const b64 = btoa(unescape(encodeURIComponent(raw))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const base = window.location.origin + window.location.pathname
  return `${base}#setup=${b64}`
}

export function guessProviderFromPrefix(key) {
  const k = String(key || '').trim()
  if (/^AIza[0-9A-Za-z_-]{16,}/.test(k)) return 'gemini'
  if (/^sk-or-v1-/i.test(k)) return 'openrouter'
  if (/^sk-proj-/i.test(k)) return 'openai'
  if (/^sk-/i.test(k)) return 'siliconflow'
  return ''
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 8000) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  const outer = opts.signal
  if (outer) {
    if (outer.aborted) ctl.abort()
    else outer.addEventListener('abort', () => ctl.abort(), { once: true })
  }
  try {
    return await fetch(url, { ...opts, signal: ctl.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function probeOpenAIModels(baseUrl, apiKey, extraHeaders = {}) {
  const url = baseUrl.replace(/\/+$/, '') + '/models'
  const res = await fetchWithTimeout(url, {
    headers: { Authorization: `Bearer ${apiKey}`, ...extraHeaders },
  }, 7000)
  if (!res.ok) return { ok: false, status: res.status }
  const data = await res.json().catch(() => ({}))
  const ids = (data.data || []).map(m => m.id).filter(Boolean)
  return { ok: true, models: ids }
}

async function probeGeminiKey(apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
  const res = await fetchWithTimeout(url, {}, 7000)
  if (!res.ok) return { ok: false, status: res.status }
  const data = await res.json().catch(() => ({}))
  const ids = (data.models || []).map(m => String(m.name || '').replace(/^models\//, '')).filter(Boolean)
  return { ok: true, models: ids }
}

function pickBestModel(availableIds, preferredList, fallback) {
  if (!Array.isArray(availableIds) || !availableIds.length) return fallback
  const set = new Set(availableIds)
  for (const m of preferredList) {
    if (set.has(m)) return m
  }
  return fallback
}

// One-box smart activation: paste any key -> auto-detect vendor + verify + choose fastest free model!
export async function activateWithSingleKey(rawKey, override = null) {
  const apiKey = String(rawKey || '').trim()
  if (!apiKey || apiKey.length < 10) {
    throw Error('请粘贴完整的 API 密钥（通常以 sk- 或 AIza 开头）')
  }

  // Optional advanced custom override
  if (override?.provider === 'custom' && override.baseUrl) {
    const baseUrl = override.baseUrl.trim().replace(/\/+$/, '')
    const probe = await probeOpenAIModels(baseUrl, apiKey)
    if (!probe.ok) throw Error(`自定义接口测通失败（HTTP ${probe.status}），请检查 Base URL 与密钥`)
    const chosen = override.model?.trim() || probe.models[0] || 'gpt-4o-mini'
    return saveCloudConfig({
      provider: 'custom',
      apiKey,
      baseUrl,
      model: chosen,
      sttModel: '',
      ttsModel: '',
    })
  }

  // Build smart probe sequence from key prefix
  const candidates = []
  if (/^AIza/.test(apiKey)) {
    candidates.push('gemini')
  } else if (/^sk-or-v1-/i.test(apiKey)) {
    candidates.push('openrouter')
  } else if (/^sk-proj-/i.test(apiKey)) {
    candidates.push('openai', 'siliconflow')
  } else {
    // Generic sk-... -> SiliconFlow first (free Chinese 5G + SenseVoice STT), then DeepSeek, then OpenAI
    candidates.push('siliconflow', 'deepseek', 'openai', 'openrouter')
  }

  const errors = []
  for (const pid of candidates) {
    const spec = CLOUD_PROVIDERS[pid]
    try {
      let probe
      if (spec.protocol === 'gemini') {
        probe = await probeGeminiKey(apiKey)
      } else {
        const hdrs = pid === 'openrouter' ? { 'X-Title': 'VocaFlow' } : {}
        probe = await probeOpenAIModels(spec.baseUrl, apiKey, hdrs)
      }
      if (probe.ok) {
        const model = pickBestModel(probe.models, spec.preferredModels, spec.defaultModel)
        const saved = saveCloudConfig({
          provider: pid,
          apiKey,
          baseUrl: spec.baseUrl,
          model,
          sttModel: spec.sttModel || '',
          ttsModel: spec.ttsModel || '',
        })
        return {
          ...saved,
          providerName: spec.name,
          supportsStt: Boolean(spec.supportsStt),
          supportsTts: Boolean(spec.supportsTts),
        }
      }
      errors.push(`${spec.name}(${probe.status})`)
    } catch (err) {
      errors.push(`${spec.name}(网络不可达)`)
    }
  }
  throw Error(`未能自动测通该密钥（已尝试：${errors.join('、')}）。请确认密钥未复制多余空格，或展开高级选项指定接口。`)
}

export function saveCloudConfig(cloud) {
  const st = readState()
  st.cloud = { ...st.cloud, ...cloud }
  st.settings.dismissedSetup = true
  writeState(st)
  return st.cloud
}

export function clearCloudConfig() {
  const st = readState()
  st.cloud = { provider: '', apiKey: '', baseUrl: '', model: '', sttModel: '', ttsModel: '' }
  st.settings.dismissedSetup = false
  writeState(st)
}

export class CloudEngine {
  getState() {
    return readState()
  }

  getProviderSpec() {
    const st = readState()
    return CLOUD_PROVIDERS[st.cloud.provider] || null
  }

  hasKey() {
    return Boolean(readState().cloud.apiKey)
  }

  supportsCloudStt() {
    const st = readState()
    const spec = CLOUD_PROVIDERS[st.cloud.provider]
    return Boolean(st.cloud.apiKey && spec?.supportsStt && st.cloud.sttModel && st.settings.stt !== 'browser')
  }

  supportsCloudTts() {
    const st = readState()
    const spec = CLOUD_PROVIDERS[st.cloud.provider]
    return Boolean(st.cloud.apiKey && spec?.supportsTts && st.settings.tts === 'cloud')
  }

  lineStatus() {
    const st = readState()
    const spec = CLOUD_PROVIDERS[st.cloud.provider]
    const ready = Boolean(st.cloud.apiKey && spec)
    const sttLabel = this.supportsCloudStt()
      ? (st.cloud.provider === 'siliconflow' ? 'SenseVoice 云端收音' : 'Whisper 云端收音')
      : '手机原生语音收音'
    const ttsLabel = this.supportsCloudTts() ? '云端神经声线' : '系统精选人声'
    return {
      ready,
      runtimeMode: 'cloud',
      providerId: ready ? st.cloud.provider : 'demo',
      providerName: ready ? spec.name : '离线演示模式',
      model: ready ? (st.cloud.model || spec.defaultModel) : 'Demo',
      ttsEngine: ttsLabel,
      sttEngine: sttLabel,
      label: ready
        ? `手机直连 · ${spec.name} · ${sttLabel}`
        : '演示模式 · 点此 30 秒激活免费手机随身电话',
    }
  }

  bootstrap() {
    const st = readState()
    return {
      runtimeMode: 'cloud',
      settings: st.settings,
      cloud: {
        provider: st.cloud.provider,
        hasKey: Boolean(st.cloud.apiKey),
        keyPreview: st.cloud.apiKey ? st.cloud.apiKey.slice(0, 6) + '••••' + st.cloud.apiKey.slice(-4) : '',
        baseUrl: st.cloud.baseUrl,
        model: st.cloud.model,
        sttModel: st.cloud.sttModel,
        ttsModel: st.cloud.ttsModel,
      },
      lineStatus: this.lineStatus(),
      contacts: CONTACTS,
      quickScenarios: QUICK_SCENARIOS,
      sessions: st.sessions,
      vocab: st.vocab,
    }
  }

  updateSettings(patch) {
    const st = readState()
    st.settings = { ...st.settings, ...patch }
    writeState(st)
    return st.settings
  }

  getMessages(sid) {
    const st = readState()
    return st.messages[sid] || []
  }

  addMessage(sid, role, text) {
    const st = readState()
    const msg = { id: uid(), session: sid, role, text, feedback: null }
    st.messages[sid] = [...(st.messages[sid] || []), msg]
    const idx = st.sessions.findIndex(s => s.id === sid)
    if (idx >= 0) {
      const [sess] = st.sessions.splice(idx, 1)
      sess.updated = Date.now()
      st.sessions.unshift(sess)
    }
    writeState(st)
    return msg
  }

  startContactCall(cid) {
    const c = findContact(cid)
    if (!c) throw Error('未找到该联系人')
    const st = readState()
    const session = {
      id: uid(),
      title: c.name || c.title,
      contactId: c.id,
      ai: c.name || c.ai,
      role: c.role || '',
      mode: c.mode || 'Phone call',
      accent: c.accent || 'US',
      gender: c.gender || 'female',
      voice: c.voice || 'en-US-AvaMultilingualNeural',
      rate: c.rate || '+0%',
      pitch: c.pitch || '+0Hz',
      avatar: c.avatar || (c.name || c.title || 'A').slice(0, 1).toUpperCase(),
      gradient: c.gradient || 'linear-gradient(135deg,#6366f1,#8b5cf6)',
      setting: c.setting || '',
      persona: c.persona || '',
      goals: [...(c.goals || [])],
      opening: c.opening,
      updated: Date.now(),
    }
    st.sessions.unshift(session)
    st.sessions = st.sessions.slice(0, 40)
    const opening = { id: uid(), session: session.id, role: 'assistant', text: c.opening, feedback: null }
    st.messages[session.id] = [opening]
    writeState(st)
    return { session, opening }
  }

  async startCustomCall(idea) {
    const spec = await this.coach('custom_call', { text: idea })
    const accent = String(spec.accent || '').toUpperCase().startsWith('GB') ? 'GB' : 'US'
    const ai = String(spec.ai || 'Alex').trim()
    const openingText = String(spec.opening || "Hey! Just picked up—what's going on?").trim()
    const st = readState()
    const session = {
      id: uid(),
      title: String(spec.title || idea.slice(0, 16)).trim(),
      contactId: 'custom',
      ai,
      role: String(spec.role || '自定义来电').trim(),
      mode: 'Phone call',
      accent,
      gender: 'female',
      voice: accent === 'GB' ? 'en-GB-SoniaNeural' : 'en-US-AvaMultilingualNeural',
      rate: '+2%',
      pitch: '+0Hz',
      avatar: ai.slice(0, 1).toUpperCase() || 'C',
      gradient: 'linear-gradient(135deg, #06b6d4 0%, #6366f1 100%)',
      setting: String(spec.setting || idea).trim(),
      persona: String(spec.persona || '').trim(),
      goals: Array.isArray(spec.goals) ? spec.goals.slice(0, 3) : [],
      opening: openingText,
      updated: Date.now(),
    }
    st.sessions.unshift(session)
    st.sessions = st.sessions.slice(0, 40)
    const opening = { id: uid(), session: session.id, role: 'assistant', text: openingText, feedback: null }
    st.messages[session.id] = [opening]
    writeState(st)
    return { session, opening }
  }

  saveVocab({ text, context = '', meaning = '' }) {
    const st = readState()
    const entry = { id: uid(), text: text.trim(), context, meaning, updated: Date.now() }
    st.vocab = [entry, ...st.vocab.filter(v => v.text.toLowerCase() !== entry.text.toLowerCase())]
    writeState(st)
    return entry
  }

  deleteItem(kind, id) {
    const st = readState()
    if (kind === 'vocab') {
      st.vocab = st.vocab.filter(v => v.id !== id)
    } else if (kind === 'sessions') {
      st.sessions = st.sessions.filter(s => s.id !== id)
      delete st.messages[id]
    }
    writeState(st)
    return { ok: true }
  }

  // Stream spoken reply directly from SiliconFlow / DeepSeek / OpenRouter / Gemini / OpenAI
  async streamChat(sid, userText, { signal, onUser, onDelta, onDone }) {
    const st = readState()
    const session = st.sessions.find(s => s.id === sid)
    if (!session) throw Error('通话会话已不存在')
    const userMsg = this.addMessage(sid, 'user', userText.trim())
    onUser?.(userMsg)

    const rows = this.getMessages(sid)
    let fullReply = ''

    if (!st.cloud.apiKey) {
      const demo = demoReply(session, rows)
      const tokens = demo.match(/\S+\s*/g) || [demo]
      for (const tok of tokens) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        fullReply += tok
        onDelta?.(tok)
        await new Promise(r => setTimeout(r, 32))
      }
      const doneMsg = this.addMessage(sid, 'assistant', fullReply.trim())
      onDone?.(doneMsg)
      return doneMsg
    }

    const history = rows.slice(-24).map(r => ({ role: r.role, content: r.text }))
    let system = buildDialogueSystem(session, history)
    if (history.length && history[0].role === 'assistant') {
      system += '\nYou just opened the call by saying: ' + history.shift().content
    }
    const maxTokens = session.contactId === 'miller' ? 64 : 78
    const temp = Number(st.settings.temperature ?? 0.85)

    for await (const delta of this._streamCompletion(system, history, { temp, maxTokens, signal })) {
      fullReply += delta
      onDelta?.(delta)
    }
    const doneMsg = this.addMessage(sid, 'assistant', fullReply.trim() || 'Wait, say that again?')
    onDone?.(doneMsg)
    return doneMsg
  }

  async *_streamCompletion(system, history, { temp = 0.85, maxTokens = 80, signal } = {}) {
    const st = readState()
    const spec = CLOUD_PROVIDERS[st.cloud.provider] || CLOUD_PROVIDERS.custom
    const model = st.cloud.model || spec.defaultModel

    if (spec.protocol === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(st.cloud.apiKey)}`
      const contents = history.map(m => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }))
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          generationConfig: { temperature: temp, maxOutputTokens: maxTokens },
        }),
        signal,
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw Error(err.error?.message || `Gemini 请求失败 (${res.status})`)
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += value
        const lines = buf.split('\n')
        buf = lines.pop()
        for (const raw of lines) {
          const line = raw.trim()
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (!payload || payload === '[DONE]') continue
          try {
            const ev = JSON.parse(payload)
            const parts = ev.candidates?.[0]?.content?.parts || []
            for (const p of parts) {
              if (p.text) yield p.text
            }
          } catch {}
        }
      }
      return
    }

    // OpenAI-compatible SSE (SiliconFlow, DeepSeek, OpenRouter, OpenAI, Custom)
    const base = (st.cloud.baseUrl || spec.baseUrl).replace(/\/+$/, '')
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${st.cloud.apiKey}`,
    }
    if (st.cloud.provider === 'openrouter') {
      headers['X-Title'] = 'VocaFlow'
    }
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        stream: true,
        temperature: temp,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, ...history],
      }),
      signal,
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw Error(err.error?.message || err.message || `云端接口报错 (${res.status})`)
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buf = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buf += value
      const lines = buf.split('\n')
      buf = lines.pop()
      for (const raw of lines) {
        const line = raw.trim()
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (!payload || payload === '[DONE]') continue
        try {
          const ev = JSON.parse(payload)
          const delta = ev.choices?.[0]?.delta?.content
          if (delta) yield delta
        } catch {}
      }
    }
  }

  async _completeJson(system, userContent, temp = 0.25) {
    const st = readState()
    const spec = CLOUD_PROVIDERS[st.cloud.provider] || CLOUD_PROVIDERS.custom
    const model = st.cloud.model || spec.defaultModel

    if (spec.protocol === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(st.cloud.apiKey)}`
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: userContent }] }],
          generationConfig: { temperature: temp, maxOutputTokens: 900, responseMimeType: 'application/json' },
        }),
      }, 25000)
      if (!res.ok) throw Error(`Gemini 复盘请求失败 (${res.status})`)
      const data = await res.json()
      const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('')
      return parseJsonObject(text)
    }

    const base = (st.cloud.baseUrl || spec.baseUrl).replace(/\/+$/, '')
    const body = {
      model,
      stream: false,
      temperature: temp,
      max_tokens: 950,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userContent },
      ],
    }
    if (['siliconflow', 'deepseek', 'openai'].includes(st.cloud.provider)) {
      body.response_format = { type: 'json_object' }
    }
    const res = await fetchWithTimeout(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${st.cloud.apiKey}`,
      },
      body: JSON.stringify(body),
    }, 25000)
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw Error(err.error?.message || err.message || `云端分析失败 (${res.status})`)
    }
    const data = await res.json()
    const raw = data.choices?.[0]?.message?.content || ''
    return parseJsonObject(raw)
  }

  async coach(task, data = {}) {
    const st = readState()
    const sid = data.session
    const session = sid ? st.sessions.find(s => s.id === sid) || { title: 'Phone call' } : { title: 'Custom call' }
    const rows = sid ? this.getMessages(sid) : []
    const text = String(data.text || '')

    if (!st.cloud.apiKey) {
      return demoCoach(task, session, rows, text)
    }
    const { system, userContent } = buildCoachPrompt(task, session, rows, text)
    let result = await this._completeJson(system, userContent, task === 'translate' ? 0.35 : 0.25)
    if (task === 'hint') result = normalizeHint(result)
    if (task === 'review') result = normalizeReview(result, rows)
    return result
  }

  // Direct browser-to-cloud 16kHz WAV speech recognition (SiliconFlow FunAudioLLM/SenseVoiceSmall or OpenAI Whisper)
  async transcribeWav(wavBlob) {
    const st = readState()
    const spec = CLOUD_PROVIDERS[st.cloud.provider]
    if (!st.cloud.apiKey || !spec?.supportsStt) {
      throw Error('当前云端密钥不支持 WAV 语音转写')
    }
    const base = (st.cloud.baseUrl || spec.baseUrl).replace(/\/+$/, '')
    const fd = new FormData()
    fd.append('file', wavBlob, 'clip.wav')
    fd.append('model', st.cloud.sttModel || spec.sttModel)

    const res = await fetchWithTimeout(`${base}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${st.cloud.apiKey}` },
      body: fd,
    }, 15000)
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw Error(err.error?.message || err.message || `云端语音识别失败 (${res.status})`)
    }
    const data = await res.json()
    let text = String(data.text || '').trim()
    // Strip SenseVoice emotion/event tags if any (e.g. <|en|><|NEUTRAL|>)
    text = text.replace(/<\|[^|]+\|>/g, '').trim()
    // Filter common Whisper/SenseVoice silence hallucinations
    if (/^(?:thank you(?:\s+for\s+watching)?|thanks|bye|you|谢谢观看|字幕.*)[.!?,。！？\s]*$/i.test(text)) {
      text = ''
    }
    return { text, engine: st.cloud.provider === 'siliconflow' ? 'SenseVoice Cloud' : 'Whisper Cloud' }
  }

  // Optional Cloud Neural TTS (SiliconFlow CosyVoice2 or OpenAI TTS) with graceful fallback
  async speakCloud(text, opts = {}, signal = null) {
    const st = readState()
    const spec = CLOUD_PROVIDERS[st.cloud.provider]
    if (!st.cloud.apiKey || !spec?.supportsTts) {
      throw Error('当前云端线路未启用云端语音合成')
    }
    const base = (st.cloud.baseUrl || spec.baseUrl).replace(/\/+$/, '')
    const gender = opts.gender || (/Andrew|Brian|Ryan/i.test(opts.voice || '') ? 'male' : 'female')
    let body
    if (st.cloud.provider === 'siliconflow') {
      const voiceName = gender === 'male'
        ? (opts.voice?.includes('Brian') ? 'FunAudioLLM/CosyVoice2-0.5B:benjamin' : 'FunAudioLLM/CosyVoice2-0.5B:alex')
        : (opts.accent === 'GB' ? 'FunAudioLLM/CosyVoice2-0.5B:claire' : 'FunAudioLLM/CosyVoice2-0.5B:anna')
      body = {
        model: st.cloud.ttsModel || 'FunAudioLLM/CosyVoice2-0.5B',
        input: text,
        voice: voiceName,
        response_format: 'mp3',
        speed: Number(st.settings.speed || 1.0),
      }
    } else {
      body = {
        model: st.cloud.ttsModel || 'tts-1',
        input: text,
        voice: gender === 'male' ? 'onyx' : 'nova',
        speed: Number(st.settings.speed || 1.0),
      }
    }
    const res = await fetchWithTimeout(`${base}/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${st.cloud.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    }, 10000)
    if (!res.ok) throw Error(`云端语音合成失败 (${res.status})`)
    return res.blob()
  }
}
