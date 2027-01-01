// Full-duplex cross-platform phone voice engine (PC Local GPU + Mobile Standalone Cloud PWA).
// Features:
//  - Synchronous iOS Safari audio & SpeechSynthesis unlock on dial tap
//  - Screen Wake Lock during active calls so phones never sleep mid-sentence
//  - WebAudio VAD + 16kHz PCM WAV ring buffer (for local faster-whisper OR cloud SenseVoiceSmall)
//  - Automatic fallback to native SpeechRecognition on text-only cloud keys
//  - Smart Natural System Voice picker (Edge Online Natural / iOS Enhanced / Android Google) + optional Cloud/Local Neural TTS
//  - Instant barge-in + ringback/connect/hangup phone tones

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
const synth = window.speechSynthesis

const TRAILING_HESITATION = /\b(and|but|so|because|like|um|uh|wait|that|which|to|the|a|an|of|for|with|or|if|when|just|really|kinda|sorta|mean|know)\s*$/i

// Tiny valid 1-sample silent WAV for iOS Safari HTML5 Audio unlock
const SILENT_WAV_DATA_URI = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA='

const ROBOTIC_VOICES = /albert|bad news|bahh|bells|boing|bubbles|cellos|eddy|flo|good news|grandma|grandpa|jester|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox|espeak|compact|fred/i
const FEMALE_PREFERRED_US = ['ava', 'aria', 'emma', 'jenny', 'samantha', 'allison', 'zoe', 'nicky', 'susan', 'victoria', 'google us english']
const MALE_PREFERRED_US = ['andrew', 'brian', 'guy', 'christopher', 'evan', 'alex', 'tom', 'nathan', 'aaron', 'daniel', 'google us english']
const FEMALE_PREFERRED_GB = ['sonia', 'libby', 'serena', 'martha', 'kate', 'stephanie', 'google uk english female']
const MALE_PREFERRED_GB = ['ryan', 'daniel', 'oliver', 'arthur', 'malcolm', 'google uk english male']

let cachedVoices = []
function refreshSystemVoices() {
  if (!synth) return []
  const list = synth.getVoices() || []
  if (list.length) cachedVoices = list
  return cachedVoices
}
if (synth) {
  refreshSystemVoices()
  synth.onvoiceschanged = refreshSystemVoices
}

export const voices = () => refreshSystemVoices().filter(v => /^en/i.test(v.lang))

export function pickBestSystemVoice(opts = {}) {
  const list = voices()
  if (!list.length) return null
  const wantAccent = (opts.accent || (/en-GB/i.test(opts.voice || '') ? 'GB' : 'US')).toUpperCase()
  const wantGender = opts.gender || (/andrew|brian|ryan|reid|liam|miller/i.test(opts.voice || '') ? 'male' : 'female')
  const wantLang = wantAccent === 'GB' ? 'en-gb' : 'en-us'

  const preferredNames = wantAccent === 'GB'
    ? (wantGender === 'male' ? MALE_PREFERRED_GB : FEMALE_PREFERRED_GB)
    : (wantGender === 'male' ? MALE_PREFERRED_US : FEMALE_PREFERRED_US)

  let best = null
  let bestScore = -1e9

  for (const v of list) {
    const name = (v.name || '').toLowerCase()
    const lang = (v.lang || '').toLowerCase()
    let score = 0

    if (lang.startsWith(wantLang)) score += 35
    else if (lang.startsWith('en-us') || lang.startsWith('en-gb')) score += 15
    else if (lang.startsWith('en')) score += 5

    if (/online\s*\(natural\)|natural|neural/i.test(v.name)) score += 110
    if (/premium/i.test(v.name)) score += 95
    if (/enhanced/i.test(v.name)) score += 85
    if (/google\s+(us|uk)\s+english/i.test(v.name)) score += 60

    const idx = preferredNames.findIndex(p => name.includes(p))
    if (idx !== -1) score += 75 - idx * 3

    // Penalize obvious wrong gender on named voices
    if (wantGender === 'male' && /\b(female|samantha|ava|sonia|serena|martha|karen|allison|emma|aria|jenny)\b/i.test(name)) {
      score -= 35
    }
    if (wantGender === 'female' && /\b(male|daniel|alex|andrew|brian|ryan|tom|evan|aaron|oliver)\b/i.test(name)) {
      score -= 35
    }
    if (ROBOTIC_VOICES.test(name)) score -= 120
    if (v.localService) score += 4

    if (score > bestScore) {
      bestScore = score
      best = v
    }
  }
  return best
}

function encodeWav16k(chunks, inputRate) {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const merged = new Float32Array(total)
  let offset = 0
  for (const c of chunks) {
    merged.set(c, offset)
    offset += c.length
  }
  const targetRate = 16000
  let samples = merged
  if (inputRate !== targetRate && total > 0) {
    const ratio = inputRate / targetRate
    const outLen = Math.max(1, Math.round(total / ratio))
    samples = new Float32Array(outLen)
    for (let i = 0; i < outLen; i++) {
      const idx = i * ratio
      const lo = Math.floor(idx)
      const hi = Math.min(total - 1, lo + 1)
      const frac = idx - lo
      samples[i] = merged[lo] * (1 - frac) + merged[hi] * frac
    }
  }
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buf)
  const str = (pos, s) => { for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i)) }
  str(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, targetRate, true)
  view.setUint32(28, targetRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  str(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  let pos = 44
  for (let i = 0; i < samples.length; i++, pos += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([buf], { type: 'audio/wav' })
}

export class PhoneVoice {
  constructor(ui) {
    this.ui = ui
    this.epoch = 0
    this.queue = []
    this.inCall = false
    this.listening = false
    this.playing = false
    this.thinking = false
    this.muted = false
    this.held = false
    this.busy = false
    this.level = 0
    this.aiLevel = 0
    this.noiseFloor = 0.008
    this.preRoll = []
    this.captureChunks = []
    this.speechStarted = false
    this.speechStartAt = 0
    this.lastVoiceAt = 0
    this.bargeFrames = 0
    this.voiceOpts = {}
    this.wakeLock = null
    this._sharedAudio = null
    this._unlockCtx = null
    this._audioUnlocked = false
    this.visualize()

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.inCall) {
        this.requestWakeLock()
      }
    })
  }

  setContactVoice(opts = {}) {
    this.voiceOpts = {
      voice: opts.voice || '',
      accent: opts.accent || (/en-GB/i.test(opts.voice || '') ? 'GB' : 'US'),
      gender: opts.gender || (/andrew|brian|ryan/i.test(opts.voice || '') ? 'male' : 'female'),
      rate: opts.rate || '',
      pitch: opts.pitch || '',
    }
  }

  // CRITICAL FOR iOS SAFARI: MUST be invoked synchronously inside the user's dial button click stack!
  unlockMobileAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      if (AC) {
        if (!this._unlockCtx || this._unlockCtx.state === 'closed') {
          this._unlockCtx = new AC()
        }
        if (this._unlockCtx.state === 'suspended') {
          this._unlockCtx.resume().catch(() => {})
        }
        const buf = this._unlockCtx.createBuffer(1, 1, 22050)
        const src = this._unlockCtx.createBufferSource()
        src.buffer = buf
        src.connect(this._unlockCtx.destination)
        src.start(0)
      }
    } catch {}

    try {
      if (!this._sharedAudio) {
        this._sharedAudio = new Audio()
        this._sharedAudio.setAttribute('playsinline', 'true')
        this._sharedAudio.preload = 'auto'
      }
      this._sharedAudio.src = SILENT_WAV_DATA_URI
      this._sharedAudio.volume = 0.01
      const p = this._sharedAudio.play()
      if (p && p.then) {
        p.then(() => {
          this._sharedAudio.pause()
          this._sharedAudio.volume = 1
        }).catch(() => {})
      }
    } catch {}

    try {
      if (synth) {
        refreshSystemVoices()
        synth.resume?.()
        const u = new SpeechSynthesisUtterance(' ')
        u.volume = 0
        u.rate = 2
        synth.speak(u)
      }
    } catch {}

    this._audioUnlocked = true
  }

  async requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !this.wakeLock) {
        this.wakeLock = await navigator.wakeLock.request('screen')
        this.wakeLock.addEventListener('release', () => { this.wakeLock = null })
      }
    } catch {}
  }

  releaseWakeLock() {
    try {
      this.wakeLock?.release().catch(() => {})
    } catch {}
    this.wakeLock = null
  }

  // Synthesized realistic phone tones via WebAudio (zero external sound files needed).
  _tone(freqs, durationMs, gainPeak = 0.06) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext
      if (!AC) return
      const ctx = this._unlockCtx && this._unlockCtx.state !== 'closed' ? this._unlockCtx : new AC()
      const owned = ctx !== this._unlockCtx
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      const gain = ctx.createGain()
      const now = ctx.currentTime
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.03)
      gain.gain.setValueAtTime(gainPeak, now + durationMs / 1000 - 0.05)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationMs / 1000)
      gain.connect(ctx.destination)
      freqs.forEach(f => {
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.value = f
        osc.connect(gain)
        osc.start(now)
        osc.stop(now + durationMs / 1000 + 0.02)
      })
      if (owned) setTimeout(() => ctx.close().catch(() => {}), durationMs + 120)
    } catch {}
  }

  playDialTone() {
    this._tone([440, 480], 820, 0.045)
  }

  playConnectChime() {
    this._tone([587.33, 880], 170, 0.04)
  }

  playHangupTone() {
    this._tone([480, 360], 220, 0.045)
  }

  visualize() {
    const frame = now => {
      requestAnimationFrame(frame)
      const canvas = document.getElementById('haloCanvas')
      if (!canvas || canvas.offsetWidth === 0) return
      const ctx = canvas.getContext('2d')
      const t = now / 1000
      const target = this.playing
        ? 0.42 + 0.22 * Math.sin(t * 7.5) + 0.14 * Math.cos(t * 12.2)
        : (this.listening && !this.muted && !this.held ? Math.max(0.08, this.level * 1.15) : 0.05)
      this.aiLevel += (target - this.aiLevel) * 0.18
      const amp = this.aiLevel

      ctx.clearRect(0, 0, 600, 600)
      ctx.save()
      ctx.translate(300, 300)

      let stroke = 'rgba(148,163,184,.28)'
      let fill = 'rgba(148,163,184,.08)'
      if (this.playing) {
        stroke = 'rgba(167,139,250,.48)'
        fill = 'rgba(139,92,246,.11)'
      } else if (this.listening && !this.muted && !this.held) {
        stroke = 'rgba(74,222,128,.5)'
        fill = 'rgba(34,197,94,.1)'
      } else if (this.thinking) {
        stroke = 'rgba(251,191,36,.45)'
        fill = 'rgba(245,158,11,.09)'
      }

      for (let ring = 4; ring >= 1; ring--) {
        const baseR = 148 + ring * 23 + amp * (20 + ring * 10)
        ctx.beginPath()
        for (let i = 0; i <= 120; i++) {
          const a = (i / 120) * Math.PI * 2
          const wobble = Math.sin(a * 3 + t * (2.2 + ring * 0.4)) * (4 + amp * 12) +
            Math.cos(a * 5 - t * 1.8) * (2.5 + amp * 6)
          const r = baseR + wobble
          const x = r * Math.cos(a), y = r * Math.sin(a)
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.closePath()
        ctx.fillStyle = fill
        ctx.fill()
        ctx.strokeStyle = stroke
        ctx.lineWidth = ring === 1 ? 2.2 : 1.3
        ctx.stroke()
      }
      ctx.restore()
    }
    requestAnimationFrame(frame)
  }

  async ensureMic() {
    if (this.stream && this.audioCtx && this.audioCtx.state !== 'closed') {
      if (this.audioCtx.state === 'suspended') await this.audioCtx.resume()
      return true
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Error('当前浏览器不支持麦克风采集，请用 HTTPS 打开或使用下方打字')
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    })
    this.stream = stream
    const AC = window.AudioContext || window.webkitAudioContext
    this.audioCtx = new AC()
    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume()
    this.sampleRate = this.audioCtx.sampleRate || 48000

    this.source = this.audioCtx.createMediaStreamSource(stream)
    const proc = this.processor = this.audioCtx.createScriptProcessor(2048, 1, 1)
    const silentGain = this.audioCtx.createGain()
    silentGain.gain.value = 0
    this.source.connect(proc)
    proc.connect(silentGain)
    silentGain.connect(this.audioCtx.destination)

    this.preRoll = []
    this.captureChunks = []
    this.noiseFloor = 0.008
    proc.onaudioprocess = ev => this._onAudioFrame(ev.inputBuffer.getChannelData(0))
    return true
  }

  _onAudioFrame(frame) {
    if (!this.inCall) return
    let sum = 0
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i]
    const rms = Math.sqrt(sum / frame.length)
    this.level = Math.min(1, rms * 10)

    const copy = new Float32Array(frame)
    this.preRoll.push(copy)
    const maxPre = Math.max(6, Math.ceil((0.42 * this.sampleRate) / frame.length))
    while (this.preRoll.length > maxPre) this.preRoll.shift()

    if (this.muted || this.held) {
      this.bargeFrames = 0
      return
    }

    // 1. Instant Barge-In while AI is speaking
    if (this.playing) {
      const bargeThresh = Math.max(0.055, this.noiseFloor * 4.2)
      if (rms > bargeThresh) {
        this.bargeFrames++
        if (this.bargeFrames >= 4) {
          this.bargeFrames = 0
          this.bargeIn()
        }
      } else {
        this.bargeFrames = Math.max(0, this.bargeFrames - 1)
      }
      return
    }

    if (!this.listening || this.busy) return

    if (this._shouldUseBrowserStt()) {
      if (rms > Math.max(0.022, this.noiseFloor * 2.5)) this.lastVoiceAt = Date.now()
      this._checkBrowserSilence()
      return
    }

    // 2. Cross-browser WebAudio WAV VAD (PC faster-whisper OR Cloud SenseVoiceSmall / Whisper)
    const startThresh = Math.max(0.022, this.noiseFloor * 2.7)
    const keepThresh = Math.max(0.015, this.noiseFloor * 2.0)
    const now = Date.now()

    if (!this.speechStarted) {
      if (rms < startThresh) {
        this.noiseFloor = this.noiseFloor * 0.96 + rms * 0.04
      } else {
        this.speechStarted = true
        this.speechStartAt = now
        this.lastVoiceAt = now
        this.captureChunks = [...this.preRoll]
        this.ui.live('🎙 正在收音…')
      }
    } else {
      this.captureChunks.push(copy)
      if (rms >= keepThresh) {
        this.lastVoiceAt = now
      }
      const pauseMs = Math.round((this.ui.settings().pause || 1.45) * 1000)
      const spokenMs = now - this.speechStartAt
      const silentMs = now - this.lastVoiceAt
      if ((silentMs >= pauseMs && spokenMs >= 320) || spokenMs >= 18000) {
        this._flushPcmCapture()
      }
    }
  }

  _shouldUseBrowserStt() {
    const s = this.ui.settings()
    if (this.ui.isCloudMode?.()) {
      // Cloud mode: prefer SenseVoice/Whisper WAV upload when active key supports it; else native SpeechRecognition
      if (this.ui.supportsCloudStt?.()) return false
      return Boolean(Recognition)
    }
    return s.stt === 'browser' && Boolean(Recognition)
  }

  _canUseWavStt() {
    if (this.ui.isCloudMode?.()) return Boolean(this.ui.supportsCloudStt?.())
    return this.ui.settings().stt !== 'browser'
  }

  _checkBrowserSilence() {
    if (!this.transcript || !this.lastVoiceAt) return
    const baseMs = Math.round((this.ui.settings().pause || 1.45) * 1000)
    const extraMs = TRAILING_HESITATION.test(this.transcript) ? 650 : 0
    if (Date.now() - this.lastVoiceAt > baseMs + extraMs) {
      this.finishTurn()
    }
  }

  async _flushPcmCapture() {
    if (!this.speechStarted || this.busy) return
    const epoch = this.epoch
    const chunks = this.captureChunks
    this.speechStarted = false
    this.captureChunks = []
    this.listening = false
    this.busy = true
    this.ui.status('thinking', '识别刚才那句话…')

    try {
      const wav = encodeWav16k(chunks, this.sampleRate)
      let data
      if (this.ui.isCloudMode?.()) {
        data = await this.ui.transcribeCloudWav(wav)
      } else {
        const res = await fetch('./api/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'audio/wav' },
          body: wav,
        })
        data = await res.json()
        if (!res.ok) throw Error(data.error || '语音识别失败')
      }
      if (epoch !== this.epoch || !this.inCall) return
      this.busy = false
      const text = (data.text || '').trim()
      if (!text) {
        this.ui.live('')
        this.resumeListening()
        return
      }
      this.ui.live('你：' + text)
      this.ui.onUtterance(text)
    } catch (err) {
      if (epoch !== this.epoch) return
      this.busy = false
      this.ui.error(err.message || String(err))
      if (this.inCall) this.resumeListening()
    }
  }

  beginCallSession() {
    this.endCall()
    this.inCall = true
    this.muted = false
    this.held = false
    this.callToken = (this.callToken || 0) + 1
    this.epoch++
    this.requestWakeLock()
    return this.callToken
  }

  async attachMic(token = this.callToken) {
    // In cloud mode without cloud STT and without SpeechRecognition, skip mic error gracefully
    if (this.ui.isCloudMode?.() && !this._canUseWavStt() && !Recognition) {
      return { ok: false, reason: '当前浏览器不支持原生语音识别，激活硅基流动免费 Key 可全浏览器直连收音，或先用打字对话' }
    }
    try {
      await this.ensureMic()
      if (!this.inCall || token !== this.callToken) return false
      if (!this.playing && !this.thinking && !this.muted && !this.held && !this.listening) {
        this.resumeListening()
      }
      return true
    } catch (err) {
      if (!this.inCall || token !== this.callToken) return false
      return { ok: false, reason: err?.message || String(err) }
    }
  }

  async startCall() {
    const ep = this.beginCallSession()
    const res = await this.attachMic(ep)
    return res === true
  }

  resumeListening() {
    if (!this.inCall || this.muted || this.held || this.playing || this.thinking) return
    if (!this.stream && !this._shouldUseBrowserStt()) {
      this.ui.status('paused', '麦克风未开启 · 可点击下方「打字」继续')
      return
    }
    if (this.ui.isCloudMode?.() && !this._canUseWavStt() && !Recognition) {
      this.ui.status('paused', '请点下方「打字」对话，或激活硅基流动 Key 开启云端收音')
      return
    }
    this.listening = true
    this.speechStarted = false
    this.captureChunks = []
    this.transcript = ''
    this.lastVoiceAt = 0
    this.ui.status('listening', '正在听你说…（说完自动接话）')
    if (this._shouldUseBrowserStt()) {
      this._startBrowserRecognition(this.epoch)
    }
  }

  _startBrowserRecognition(epoch) {
    if (!Recognition) return
    try { this.recognition?.abort() } catch {}
    const rec = this.recognition = new Recognition()
    rec.lang = 'en-' + (this.voiceOpts.accent || this.ui.settings().accent || 'US')
    rec.interimResults = true
    rec.continuous = true
    const prior = this.transcript
    rec.onresult = ev => {
      if (epoch !== this.epoch || !this.listening) return
      this.transcript = [prior, ...Array.from(ev.results, r => r[0].transcript)].join(' ').trim()
      this.lastVoiceAt = Date.now()
      this.ui.live('你：' + this.transcript)
    }
    rec.onerror = e => {
      if (epoch === this.epoch && !['no-speech', 'aborted'].includes(e.error)) {
        this.ui.live('')
      }
    }
    rec.onend = () => {
      if (epoch !== this.epoch) return
      if (this.listening && !this.muted && !this.held) {
        try { this._startBrowserRecognition(epoch) } catch {}
      } else if (this.busy && this.transcript.trim()) {
        const text = this.transcript.trim()
        this.busy = false
        this.transcript = ''
        this.ui.onUtterance(text)
      }
    }
    try { rec.start() } catch {}
  }

  finishTurn() {
    if (!this.listening) return
    if (this._shouldUseBrowserStt()) {
      this.listening = false
      this.busy = true
      this.ui.status('thinking', '发送中…')
      this.recognition?.stop()
    } else if (this.speechStarted) {
      this._flushPcmCapture()
    }
  }

  setMuted(flag) {
    this.muted = flag
    if (flag) {
      this.listening = false
      this.speechStarted = false
      this.captureChunks = []
      try { this.recognition?.abort() } catch {}
      this.ui.status('paused', '已静音 · 点击静音键恢复收音')
    } else if (!this.held && !this.playing && !this.thinking) {
      this.resumeListening()
    }
  }

  setHeld(flag) {
    this.held = flag
    if (flag) {
      this.listening = false
      this.speechStarted = false
      this.captureChunks = []
      try { this.recognition?.abort() } catch {}
      this.ui.status('paused', '已暂停收音 · 慢慢想词，准备好再点继续')
    } else if (!this.muted && !this.playing && !this.thinking) {
      this.resumeListening()
    }
  }

  bargeIn() {
    this.stopPlaybackOnly()
    this.ui.onBargeIn?.()
    if (this.inCall && !this.muted && !this.held) {
      this.listening = true
      this.speechStarted = true
      this.speechStartAt = Date.now()
      this.lastVoiceAt = Date.now()
      this.captureChunks = [...this.preRoll]
      this.ui.status('listening', '已打断 · 正在听你说…')
      this.ui.live('🎙 正在收音…')
      if (this._shouldUseBrowserStt()) this._startBrowserRecognition(this.epoch)
    }
  }

  stopPlaybackOnly() {
    this.epoch++
    for (const item of this.queue) item.controller?.abort()
    this.queue = []
    this.playing = false
    this.cancelCurrentAudio?.()
    this.cancelCurrentAudio = null
  }

  _shouldUseAudioBlobTts() {
    const s = this.ui.settings()
    if (this.ui.isCloudMode?.()) {
      return Boolean(this.ui.supportsCloudTts?.())
    }
    return s.tts !== 'browser'
  }

  _fetchAudioBlob(text, opts, signal) {
    if (this.ui.isCloudMode?.()) {
      return this.ui.speakCloud(text, opts, signal)
    }
    return fetch('./api/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        voice: opts.voice || undefined,
        rate: opts.rate || undefined,
        pitch: opts.pitch || undefined,
      }),
      signal,
    }).then(async res => {
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Speech failed' }))
        throw Error(err.error || 'Speech failed')
      }
      return res.blob()
    })
  }

  enqueue(text, voiceOverride = null) {
    const clean = (text || '').trim()
    if (!clean) return
    const s = this.ui.settings()
    if (!s.autoplay) return
    const opts = { ...this.voiceOpts, ...(voiceOverride || {}) }
    const item = { text: clean, opts, controller: null, blobPromise: null }
    if (this._shouldUseAudioBlobTts()) {
      const controller = new AbortController()
      item.controller = controller
      item.blobPromise = this._fetchAudioBlob(clean, opts, controller.signal)
    }
    this.queue.push(item)
    if (!this.playing) this._drain()
  }

  async _drain() {
    const epoch = this.epoch
    this.playing = true
    this.listening = false
    this.speechStarted = false
    this.captureChunks = []
    try { this.recognition?.abort() } catch {}
    this.ui.status('speaking', '对方正在说话 · 随时开口可打断')

    try {
      while (this.queue.length && epoch === this.epoch) {
        const item = this.queue.shift()
        await this._playItem(item, epoch)
      }
    } catch (err) {
      if (epoch === this.epoch && err.name !== 'AbortError') {
        this.ui.error(err.message || String(err))
      }
    }
    if (epoch !== this.epoch) return
    this.playing = false
    this.ui.onPlaybackIdle?.()
  }

  async _speakSystemVoice(text, opts, epoch) {
    if (!synth || epoch !== this.epoch) return
    const s = this.ui.settings()
    const utter = new SpeechSynthesisUtterance(text)
    const best = pickBestSystemVoice(opts)
    if (best) {
      utter.voice = best
      utter.lang = best.lang
    } else {
      utter.lang = 'en-' + (opts.accent || s.accent || 'US')
    }
    const baseRate = Number(s.speed || 1.0)
    const rateOffset = opts.rate === '+4%' ? 1.04 : (opts.rate === '-2%' ? 0.96 : 1.0)
    utter.rate = Math.max(0.75, Math.min(1.4, baseRate * rateOffset))
    utter.pitch = opts.gender === 'male' ? 0.94 : 1.02

    await new Promise(resolve => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        if (epoch === this.epoch) this.cancelCurrentAudio = null
        resolve()
      }
      this.cancelCurrentAudio = () => {
        try { synth.cancel() } catch {}
        finish()
      }
      utter.onend = finish
      utter.onerror = finish
      try {
        synth.resume?.()
        synth.speak(utter)
      } catch {
        finish()
      }
    })
  }

  async _playItem(item, epoch) {
    if (!item.blobPromise) {
      return this._speakSystemVoice(item.text, item.opts, epoch)
    }
    let blob
    try {
      blob = await item.blobPromise
    } catch (err) {
      if (epoch !== this.epoch || err.name === 'AbortError') return
      // In Cloud mode, gracefully fall back to Smart System Voices so a call NEVER goes silent!
      if (this.ui.isCloudMode?.()) {
        return this._speakSystemVoice(item.text, item.opts, epoch)
      }
      throw err
    }
    if (epoch !== this.epoch) return
    const url = URL.createObjectURL(blob)
    const audio = this._sharedAudio || new Audio()
    audio.setAttribute('playsinline', 'true')
    audio.src = url
    audio.volume = 1
    try {
      await new Promise((resolve, reject) => {
        this.cancelCurrentAudio = () => {
          audio.pause()
          audio.removeAttribute('src')
          audio.load()
          resolve()
        }
        audio.onended = resolve
        audio.onerror = () => reject(Error('音频播放失败，请检查浏览器音频权限'))
        audio.play().catch(err => {
          if (this.ui.isCloudMode?.()) {
            resolve('fallback')
          } else {
            reject(Error('浏览器拦截了自动播放，请点页面任意处后重试: ' + err.message))
          }
        })
      }).then(res => {
        if (res === 'fallback' && epoch === this.epoch) {
          return this._speakSystemVoice(item.text, item.opts, epoch)
        }
      })
    } finally {
      if (epoch === this.epoch) this.cancelCurrentAudio = null
      URL.revokeObjectURL(url)
    }
  }

  async playPreview(text, voiceOverride = null) {
    this.unlockMobileAudio()
    this.stopPlaybackOnly()
    const epoch = this.epoch
    const opts = { ...this.voiceOpts, ...(voiceOverride || {}) }
    const item = { text, opts, controller: new AbortController(), blobPromise: null }
    if (this._shouldUseAudioBlobTts()) {
      item.blobPromise = this._fetchAudioBlob(text, opts, item.controller.signal)
    }
    await this._playItem(item, epoch)
  }

  endCall() {
    this.inCall = false
    this.callToken = (this.callToken || 0) + 1
    this.listening = false
    this.thinking = false
    this.busy = false
    this.muted = false
    this.held = false
    this.speechStarted = false
    this.captureChunks = []
    this.preRoll = []
    this.stopPlaybackOnly()
    this.releaseWakeLock()
    try { this.recognition?.abort() } catch {}
    this.recognition = null
    if (this.processor) {
      this.processor.disconnect()
      this.processor.onaudioprocess = null
      this.processor = null
    }
    if (this.source) {
      this.source.disconnect()
      this.source = null
    }
    this.stream?.getTracks().forEach(t => t.stop())
    this.stream = null
    this.audioCtx?.close().catch(() => {})
    this.audioCtx = null
    this.level = 0
  }
}
