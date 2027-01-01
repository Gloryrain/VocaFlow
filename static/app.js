import { PhoneVoice, pickBestSystemVoice } from './voice.js'
import {
  CLOUD_PROVIDERS,
  CloudEngine,
  activateWithSingleKey,
  clearCloudConfig,
  detectRuntimeMode,
  exportHashSetupUrl,
  guessProviderFromPrefix,
  importHashSetup,
  saveCloudConfig,
} from './cloud.js'

const $ = id => document.getElementById(id)
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])

const ICONS = {
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7A2 2 0 0 1 22 16.9Z',
  hangup: 'M10.7 13.7a16 16 0 0 1 2.6 0l1.9 1.9a2 2 0 0 0 2.5.3l2.7-1.7a2 2 0 0 0 .5-3.1 19 19 0 0 0-17.8 0 2 2 0 0 0 .5 3.1l2.7 1.7a2 2 0 0 0 2.5-.3l1.9-1.9Z',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3',
  micOff: 'M2 2l20 20M9 5a3 3 0 0 1 6 0v5M5 10v2a7 7 0 0 0 11.9 5M12 19v3',
  pause: 'M9 5v14M15 5v14',
  play: 'M6 4l14 8-14 8Z',
  bulb: 'M9 18c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9ZM10 21h4',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  keyboard: 'M3 6h18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8',
  chat: 'M21 11a9 8 0 0 1-9 8 11 11 0 0 1-4-.7L3 20l1.4-4.8A9 8 0 1 1 21 11Z',
  book: 'M12 6Q7 2 2 5v14q5-3 10 0 5-3 10 0V5q-5-3-10 1v13',
  clock: 'M12 6v6l4 2M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z',
  sliders: 'M3 7h3m4 0h11M3 17h11m4 0h3M6 5h4v4H6zM14 15h4v4h-4z',
  spark: 'M10 3q1 9 8 9-7 1-8 9-1-8-8-9 7 0 8-9ZM19 2v6m-3-3h6',
  languages: 'M2 5h13M8 2v3m4 0Q10 14 3 17M5 9l6 6m1 6 5-13 5 13m-8-4h6',
  sound: 'M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8M19 5q6 7 0 14',
  save: 'M6 4h12v17l-6-4-6 4Z',
  x: 'M6 6l12 12M6 18L18 6',
  up: 'M12 20V4m-7 7 7-7 7 7',
}
const icon = name => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + (ICONS[name] || '') + '"/></svg>'
document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)))

// Register Service Worker for offline-resilient PWA shell (relative path works on /VocaFlow/ and /)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  })
}

let deferredInstallPrompt = null
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  deferredInstallPrompt = e
})

let toastTimer
function toast(msg) {
  clearTimeout(toastTimer)
  const el = $('toast')
  ;($('modal').open ? $('modal') : document.body).append(el)
  el.textContent = msg?.message || String(msg)
  el.hidden = false
  toastTimer = setTimeout(() => { el.hidden = true }, 4200)
}
window.addEventListener('unhandledrejection', e => toast(e.reason))

const cloud = new CloudEngine()
let runtimeMode = 'local' // 'local' (PC server.py + Local GPU) or 'cloud' (Mobile Standalone PWA)
let boot = null
let settings = {}
let activeSession = null
let messages = []
let callStartTs = 0
let timerInterval = null
let streamCtl = null
let blindMode = true
let showTranscript = false

async function localApi(path, body) {
  const res = await fetch('./api/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({ error: '响应解析失败' }))
  if (!res.ok) throw Error(data.error || '请求失败')
  return data
}

// Unified dual-mode API facade: transparently routes to local Python backend OR Standalone Cloud PWA Engine
async function api(path, body) {
  if (runtimeMode === 'local') {
    return localApi(path, body)
  }
  if (path === 'bootstrap') return cloud.bootstrap()
  if (path === 'autoconnect') return cloud.lineStatus()
  if (path === 'settings') return cloud.updateSettings(body || {})
  if (path === 'calls/start') return cloud.startContactCall(body.contactId)
  if (path === 'calls/custom') return cloud.startCustomCall(body.idea)
  if (path === 'vocab') return cloud.saveVocab(body)
  if (path === 'delete') return cloud.deleteItem(body.kind, body.id)
  if (path.startsWith('sessions/')) return cloud.getMessages(path.slice('sessions/'.length))
  if (path.startsWith('coach/')) return cloud.coach(path.slice('coach/'.length), body || {})
  throw Error('未知请求：' + path)
}

function openModal(title, html) {
  $('modalTitle').textContent = title
  $('panel').innerHTML = html
  $('modal').showModal()
  $('modal').scrollTop = 0
}
function closeModal() { $('modal').close() }
$('closeModal').onclick = closeModal
$('modal').onclick = e => { if (e.target === $('modal')) closeModal() }

const voice = new PhoneVoice({
  settings: () => settings,
  isCloudMode: () => runtimeMode === 'cloud',
  supportsCloudStt: () => cloud.supportsCloudStt(),
  supportsCloudTts: () => cloud.supportsCloudTts(),
  transcribeCloudWav: wav => cloud.transcribeWav(wav),
  speakCloud: (text, opts, signal) => cloud.speakCloud(text, opts, signal),
  status: setCallStatus,
  live: text => { $('userLive').textContent = text || '' },
  error: toast,
  onUtterance: text => sendUtterance(text),
  onBargeIn: () => {
    if (streamCtl) {
      streamCtl.abort()
      streamCtl = null
      voice.thinking = false
    }
  },
  onPlaybackIdle: () => {
    if (streamCtl) {
      setCallStatus('thinking', '对方正在回应…')
      return
    }
    if (voice.inCall && !voice.muted && !voice.held) {
      voice.resumeListening()
    }
  },
})

function setCallStatus(kind, text) {
  const box = $('callStatus')
  box.className = 'callStatus ' + (kind || '')
  $('callStatusText').textContent = text
}

function fmtDuration(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0')
  const s = String(sec % 60).padStart(2, '0')
  return `${m}:${s}`
}

async function refreshBootstrap() {
  boot = await api('bootstrap')
  settings = boot.settings
  blindMode = settings.captions === 'Blind listening'
  renderHome()
}

function renderLineStatus(ls) {
  const badge = $('lineBadge')
  const label = $('lineText')
  const mBar = $('mobileLineBar')
  const mLabel = $('mobileLineText')
  if (!ls) return

  const isCloud = runtimeMode === 'cloud'
  $('brandTag').textContent = isCloud ? 'MOBILE PWA' : 'PC LOCAL 2.0'
  $('heroSubtitle').textContent = isCloud
    ? '手机独立云端直连 · 电脑关机 24 小时可拨 · 全双工免按键连续对话 · 挂断即出地道度复盘'
    : '免配 API · 本地显卡直驱 · 全双工免按键连续对话 · 微软神经真人声线 · 挂断即出地道度复盘'

  badge.className = 'lineBadge ' + (ls.ready ? '' : 'warn')
  mBar.className = 'mobileLineBar ' + (ls.ready ? '' : 'warn')

  let text
  if (isCloud) {
    text = ls.ready
      ? `手机直连 · ${ls.providerName} · ${ls.sttEngine}`
      : '演示模式 · 点此 30 秒激活手机云端电话'
    mBar.querySelector('.mobileLineAction').textContent = ls.ready ? '设置/同步' : '去激活'
  } else {
    text = ls.ready
      ? `本地已就绪 · ${ls.model} · ${ls.ttsEngine} · ${ls.sttEngine}`
      : '演示模式 · 点此刷新自动连接本地 Ollama'
    mBar.querySelector('.mobileLineAction').textContent = '刷新线路'
  }
  label.textContent = text
  mLabel.textContent = text

  // Show the 30-second activation card in Cloud mode when user hasn't added a key or dismissed it
  const showBanner = isCloud && !ls.ready && !settings.dismissedSetup
  $('cloudSetupBanner').hidden = !showBanner
}

function renderHome() {
  renderLineStatus(boot.lineStatus)
  $('bookCount').textContent = String(boot.vocab.length)

  const cGrid = $('contactsGrid')
  cGrid.replaceChildren()
  boot.contacts.forEach(c => {
    const card = document.createElement('div')
    card.className = 'contactCard'
    const voiceLabel = runtimeMode === 'cloud'
      ? (cloud.supportsCloudTts() ? '云端神经声线' : (c.accent === 'GB' ? '精选英音人声' : '精选美音人声'))
      : c.voice.replace('MultilingualNeural', '').replace('Neural', '')
    card.innerHTML = `
      <div class="contactTop">
        <div class="avatar" style="background:${esc(c.gradient)}">${esc(c.avatar)}</div>
        <div>
          <div class="contactName">${esc(c.name)} <span class="badge">${esc(c.badge)}</span></div>
          <div class="contactRole">${esc(c.role)}</div>
        </div>
      </div>
      <p class="contactDesc">${esc(c.tagline)}</p>
      <div class="contactMeta">
        <span>声线：${esc(voiceLabel)}</span>
        <span>${esc(c.accent === 'GB' ? '英式' : '美式')}</span>
      </div>
    `
    const btn = document.createElement('button')
    btn.className = 'dialBtn'
    btn.innerHTML = icon('phone') + '<span>拨通电话</span>'
    btn.onclick = () => {
      // CRITICAL: synchronous iOS Safari audio unlock right inside user gesture!
      voice.unlockMobileAudio()
      dialContact(c.id)
    }
    card.append(btn)
    cGrid.append(card)
  })

  const qGrid = $('quickGrid')
  qGrid.replaceChildren()
  boot.quickScenarios.forEach(sc => {
    const btn = document.createElement('button')
    btn.className = 'quickCard'
    btn.innerHTML = `
      <div class="quickTop">
        <span class="quickAvatar" style="background:${esc(sc.gradient)}">${esc(sc.avatar)}</span>
        <span class="badge">${esc(sc.accent === 'GB' ? 'UK' : 'US')}</span>
      </div>
      <div class="quickTitle">${esc(sc.title)}</div>
      <div class="quickSub">${esc(sc.role)}</div>
      <div class="quickCallHint">📞 点击直接拨通</div>
    `
    btn.onclick = () => {
      voice.unlockMobileAudio()
      dialContact(sc.id)
    }
    qGrid.append(btn)
  })
}

async function handleLineBadgeClick() {
  if (runtimeMode === 'cloud') {
    openCloudSettingsModal()
    return
  }
  $('lineBadge').className = 'lineBadge loading'
  $('lineText').textContent = '正在重检本地 Ollama 与神经语音…'
  try {
    const ls = await api('autoconnect', {})
    boot.lineStatus = ls
    await refreshBootstrap()
    toast(ls.ready ? '本地线路已就绪，可直接拨号' : '未检测到本地 Ollama，已保持演示模式')
  } catch (err) {
    toast(err)
  }
}
$('lineBadge').onclick = handleLineBadgeClick
$('mobileLineBar').onclick = handleLineBadgeClick

// ── 30-SECOND SINGLE-BOX CLOUD ACTIVATION BANNER ──
$('quickApiKey').oninput = () => {
  const val = $('quickApiKey').value.trim()
  const guess = guessProviderFromPrefix(val)
  const msg = $('quickActivateMsg')
  if (!val) {
    msg.hidden = true
    return
  }
  msg.hidden = false
  msg.className = 'setupMsg'
  if (guess === 'gemini') msg.textContent = '已识别密钥格式：Google Gemini（点击激活立即测通）'
  else if (guess === 'openrouter') msg.textContent = '已识别密钥格式：OpenRouter（点击激活立即测通）'
  else if (guess === 'openai') msg.textContent = '已识别密钥格式：OpenAI（点击激活立即测通）'
  else if (guess === 'siliconflow') msg.textContent = '已识别密钥格式：将自动探测硅基流动（免费语音+对话）/ DeepSeek'
  else msg.textContent = '粘贴完整 API Key 后点击「自动识别并激活」'
}

$('quickActivateForm').onsubmit = async e => {
  e.preventDefault()
  const key = $('quickApiKey').value.trim()
  const btn = $('quickActivateBtn')
  const msg = $('quickActivateMsg')
  btn.disabled = true
  btn.querySelector('span').textContent = '正在自动识别测通…'
  msg.hidden = false
  msg.className = 'setupMsg'
  msg.textContent = '正在连接云端检测最快可用模型…'
  try {
    const res = await activateWithSingleKey(key)
    $('quickApiKey').value = ''
    await refreshBootstrap()
    toast(`✅ 已激活 ${res.providerName}（${res.model}）${res.supportsStt ? ' + 免费云端语音识别' : ''}`)
  } catch (err) {
    msg.className = 'setupMsg err'
    msg.textContent = err.message
  } finally {
    btn.disabled = false
    btn.querySelector('span').textContent = '自动识别并激活'
  }
}

$('dismissSetupBanner').onclick = async () => {
  await api('settings', { dismissedSetup: true })
  await refreshBootstrap()
  toast('已切换到离线演示模式，随时可点顶部状态栏激活云端')
}
$('tryDemoModeBtn').onclick = $('dismissSetupBanner').onclick
$('openInstallGuide').onclick = () => openInstallGuideModal()

async function dialContact(contactId) {
  try {
    const created = await api('calls/start', { contactId })
    await enterCall(created.session, [created.opening], true)
  } catch (err) {
    toast(err)
  }
}

$('customCallForm').onsubmit = async e => {
  e.preventDefault()
  voice.unlockMobileAudio()
  const idea = $('customIdea').value.trim()
  if (!idea) return toast('先输入一句话场景，例如：海外租房跟房东谈押金')
  const btn = $('customDialBtn')
  btn.disabled = true
  btn.querySelector('span').textContent = '正在接通…'
  try {
    const created = await api('calls/custom', { idea })
    $('customIdea').value = ''
    await enterCall(created.session, [created.opening], true)
  } catch (err) {
    toast(err)
  } finally {
    btn.disabled = false
    btn.querySelector('span').textContent = '立刻拨通'
  }
}

async function enterCall(session, initialMessages, isFreshDial = true) {
  activeSession = session
  messages = initialMessages || await api('sessions/' + session.id)
  showTranscript = false
  $('homeView').hidden = true
  $('callView').hidden = false
  $('hintDrawer').hidden = true
  $('typeDrawer').hidden = true
  $('transcriptDrawer').hidden = true
  $('phoneStage').hidden = false
  $('toggleTranscript').classList.remove('active')
  $('userLive').textContent = ''

  const grad = session.gradient || 'linear-gradient(135deg,#6366f1,#8b5cf6)'
  const avatar = session.avatar || (session.ai || session.title || 'A').slice(0, 1).toUpperCase()
  $('callAvatarMini').style.background = grad
  $('callAvatarMini').textContent = avatar
  $('callAvatarBig').style.background = grad
  $('callAvatarBig').textContent = avatar
  $('callName').textContent = session.ai || session.title
  $('callRole').textContent = session.role || session.setting || '英语电话陪练'

  voice.setContactVoice({
    voice: session.voice,
    accent: session.accent,
    gender: session.gender,
    rate: session.rate,
    pitch: session.pitch,
  })

  if (runtimeMode === 'cloud') {
    if (cloud.supportsCloudTts()) {
      $('callVoiceBadge').textContent = '云端神经声线'
    } else {
      const picked = pickBestSystemVoice(voice.voiceOpts)
      $('callVoiceBadge').textContent = picked
        ? picked.name.replace(/Microsoft |Google |\(Natural\)|Online/gi, '').trim().slice(0, 16)
        : (session.accent === 'GB' ? '英音人声' : '美音人声')
    }
  } else {
    $('callVoiceBadge').textContent = (session.voice || 'Edge Neural').replace('MultilingualNeural', '').replace('Neural', '')
  }
  $('callTimer').textContent = '00:00'

  applyBlindUI()
  updateMuteHoldUI()
  renderThread()

  const lastAi = messages.filter(m => m.role === 'assistant').at(-1)
  setCaption(lastAi?.text || 'Hey!')

  const callEpoch = voice.beginCallSession()
  setCallStatus('thinking', isFreshDial ? '正在拨号… 嘟——' : '正在重新接通…')
  $('callFootNote').textContent = '正在连接麦克风…（如弹出权限提示请点允许，也可点下方「打字」）'
  if (isFreshDial) voice.playDialTone()

  voice.attachMic(callEpoch).then(res => {
    if (!voice.inCall) return
    if (res === true) {
      const engineHint = runtimeMode === 'cloud'
        ? (cloud.supportsCloudStt() ? 'SenseVoice 云端收音' : '手机原生语音收音')
        : '免按键全双工'
      $('callFootNote').textContent =
        `${engineHint}已开启（停顿 ${settings.pause || 1.45}s 自动接话）· 随时开口或点头像打断`
    } else if (res && res.ok === false) {
      $('callFootNote').textContent = '当前未开启麦克风，请点下方「打字」继续通话，或授予浏览器麦克风权限'
      toast(res.reason)
    }
  })

  if (isFreshDial) {
    await new Promise(r => setTimeout(r, 820))
    if (!voice.inCall) return
    voice.playConnectChime()
  }

  callStartTs = Date.now()
  clearInterval(timerInterval)
  timerInterval = setInterval(() => {
    const sec = Math.max(0, Math.floor((Date.now() - callStartTs) / 1000))
    $('callTimer').textContent = fmtDuration(sec)
  }, 500)

  if (lastAi?.text && settings.autoplay) {
    voice.enqueue(lastAi.text)
  } else {
    voice.resumeListening()
  }
}

// Tap glowing halo/avatar on mobile to immediately barge-in or send current utterance!
$('haloWrap').onclick = () => {
  if (!voice.inCall) return
  if (voice.playing) {
    voice.bargeIn()
  } else if (voice.listening && (voice.speechStarted || voice.transcript)) {
    voice.finishTurn()
  } else if (!voice.muted && !voice.held && !voice.thinking) {
    voice.resumeListening()
  }
}

function setCaption(text) {
  $('captionText').textContent = text || ''
  $('captionZh').hidden = true
  $('captionZh').textContent = ''
  $('captionCard').classList.remove('reveal')
}

function applyBlindUI() {
  $('captionCard').classList.toggle('blind', blindMode)
  $('btnBlind').classList.toggle('active', !blindMode)
  $('btnBlind').querySelector('span').textContent = blindMode ? '盲听字幕' : '明文字幕'
}

$('captionCard').onclick = () => $('captionCard').classList.toggle('reveal')
$('peekCaption').onclick = () => $('captionCard').classList.toggle('reveal')
$('btnBlind').onclick = () => {
  blindMode = !blindMode
  applyBlindUI()
  api('settings', { captions: blindMode ? 'Blind listening' : 'Full English' }).then(s => { settings = s }).catch(() => {})
}

$('translateCaption').onclick = async () => {
  const text = $('captionText').textContent.trim()
  if (!text || !activeSession) return
  $('captionZh').hidden = false
  $('captionZh').textContent = '翻译中…'
  try {
    const res = await api('coach/translate', { session: activeSession.id, text })
    $('captionZh').textContent = res.text
  } catch (err) {
    $('captionZh').textContent = '翻译失败：' + err.message
  }
}

$('replayCaption').onclick = () => {
  const text = $('captionText').textContent.trim()
  if (!text) return
  voice.unlockMobileAudio()
  voice.stopPlaybackOnly()
  voice.enqueue(text)
}

$('saveCaption').onclick = async () => {
  const text = $('captionText').textContent.trim()
  if (!text) return
  await saveToPhrasebook(text, activeSession?.title || '通话摘录')
}

function updateMuteHoldUI() {
  $('btnMute').classList.toggle('muted', voice.muted)
  $('btnMute').innerHTML = icon(voice.muted ? 'micOff' : 'mic') + '<span>' + (voice.muted ? '已静音' : '静音') + '</span>'
  $('btnHold').classList.toggle('active', voice.held)
  $('btnHold').innerHTML = icon(voice.held ? 'play' : 'pause') + '<span>' + (voice.held ? '继续说话' : '想词暂停') + '</span>'
}

$('btnMute').onclick = () => {
  voice.setMuted(!voice.muted)
  updateMuteHoldUI()
}

$('btnHold').onclick = () => {
  voice.setHeld(!voice.held)
  updateMuteHoldUI()
}

$('btnType').onclick = () => {
  const opening = $('typeDrawer').hidden
  if (opening) $('hintDrawer').hidden = true
  $('typeDrawer').hidden = !opening
  if (opening) $('draft').focus()
}

$('toggleTranscript').onclick = () => {
  showTranscript = !showTranscript
  $('phoneStage').hidden = showTranscript
  $('transcriptDrawer').hidden = !showTranscript
  $('toggleTranscript').classList.toggle('active', showTranscript)
  if (showTranscript) $('transcriptDrawer').scrollTop = $('transcriptDrawer').scrollHeight
}

function renderThread() {
  const el = $('thread')
  el.replaceChildren()
  messages.forEach(m => {
    const art = document.createElement('div')
    art.className = 'msg ' + m.role
    art.innerHTML = `<div class="msgBubble">${esc(m.text)}</div><div class="msgActs"></div>`
    const acts = art.lastElementChild
    if (m.role === 'assistant') {
      const b1 = document.createElement('button')
      b1.className = 'miniBtn'
      b1.innerHTML = icon('sound') + '<span>重听</span>'
      b1.onclick = () => { voice.unlockMobileAudio(); voice.stopPlaybackOnly(); voice.enqueue(m.text) }
      const b2 = document.createElement('button')
      b2.className = 'miniBtn'
      b2.innerHTML = icon('save') + '<span>收藏</span>'
      b2.onclick = () => saveToPhrasebook(m.text, activeSession?.title || '通话摘录')
      acts.append(b1, b2)
    }
    el.append(art)
  })
}

// ── MID-CALL RESCUE HINT ──
$('btnHint').onclick = async () => {
  if (!activeSession) return
  $('typeDrawer').hidden = true
  if (!voice.held) {
    voice.setHeld(true)
    updateMuteHoldUI()
  }
  $('hintDrawer').hidden = false
  $('hintCards').innerHTML = '<div class="muted" style="color:#cbd5e1">正在生成 2 句地道接话提示…</div>'
  try {
    const res = await api('coach/hint', { session: activeSession.id })
    const cards = (res.cards && res.cards.length ? res.cards : (res.items || []).map(x => ({ english: x, zh: '', tip: '' }))).slice(0, 2)
    $('hintCards').replaceChildren()
    cards.forEach(c => {
      const box = document.createElement('div')
      box.className = 'hintCard'
      box.innerHTML = `
        <div class="hintEn">${esc(c.english)}</div>
        ${c.zh ? `<div class="hintZh">${esc(c.zh)}</div>` : ''}
        ${c.tip ? `<div class="hintTip">✨ ${esc(c.tip)}</div>` : ''}
        <div class="hintBtns"></div>
      `
      const btns = box.querySelector('.hintBtns')
      const listen = document.createElement('button')
      listen.className = 'miniBtn'
      listen.innerHTML = icon('sound') + '<span>听示范</span>'
      listen.onclick = () => voice.playPreview(c.english)
      const use = document.createElement('button')
      use.className = 'miniBtn'
      use.style.background = 'rgba(99,102,241,.4)'
      use.style.color = '#fff'
      use.innerHTML = icon('up') + '<span>直接说出这句</span>'
      use.onclick = () => {
        voice.unlockMobileAudio()
        $('hintDrawer').hidden = true
        voice.setHeld(false)
        updateMuteHoldUI()
        sendUtterance(c.english)
      }
      btns.append(listen, use)
      $('hintCards').append(box)
    })
  } catch (err) {
    $('hintCards').innerHTML = '<div class="muted" style="color:#fca5a5">' + esc(err.message) + '</div>'
  }
}
$('closeHint').onclick = () => {
  $('hintDrawer').hidden = true
  if (voice.held) {
    voice.setHeld(false)
    updateMuteHoldUI()
  }
}

// ── SEND UTTERANCE & STREAM CHUNKED VOICE ──
$('typeDrawer').onsubmit = e => {
  e.preventDefault()
  voice.unlockMobileAudio()
  const text = $('draft').value.trim()
  if (!text) return
  $('draft').value = ''
  sendUtterance(text)
}

async function sendUtterance(text) {
  if (!activeSession || !text.trim()) return
  $('hintDrawer').hidden = true
  if (streamCtl) { streamCtl.abort(); streamCtl = null }
  voice.stopPlaybackOnly()
  voice.thinking = true
  voice.listening = false
  setCallStatus('thinking', '对方正在回应…')
  $('userLive').textContent = '你：' + text.trim()

  const ctl = streamCtl = new AbortController()
  let pending = ''
  let reply = ''
  let firstChunkSent = false

  const flushSpeakable = (force = false) => {
    if (force) {
      if (pending.trim()) {
        voice.enqueue(pending.trim())
        pending = ''
      }
      return
    }
    let m
    while ((m = pending.match(/^([\s\S]*?[.!?。！？]+["”']?)(?:\s+|$)/))) {
      voice.enqueue(m[1].trim())
      pending = pending.slice(m[0].length)
      firstChunkSent = true
    }
    if (!firstChunkSent) {
      const clause = pending.match(/^([\s\S]*?(?:—|–|,\s+))/)
      if (clause && clause[1].trim().split(/\s+/).length >= 3) {
        voice.enqueue(clause[1].replace(/[—–,]\s*$/, '').trim())
        pending = pending.slice(clause[0].length)
        firstChunkSent = true
      }
    }
  }

  try {
    if (runtimeMode === 'cloud') {
      await cloud.streamChat(activeSession.id, text.trim(), {
        signal: ctl.signal,
        onUser: userMsg => {
          messages.push(userMsg)
          renderThread()
          setCaption('…')
        },
        onDelta: delta => {
          if (streamCtl !== ctl) return
          reply += delta
          pending += delta
          $('captionText').textContent = reply
          flushSpeakable(false)
        },
        onDone: doneMsg => {
          if (streamCtl !== ctl) return
          messages.push(doneMsg)
          setCaption(doneMsg.text)
          renderThread()
          flushSpeakable(true)
        },
      })
    } else {
      const res = await fetch('./api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: activeSession.id, text: text.trim() }),
        signal: ctl.signal,
      })
      if (!res.ok) throw Error((await res.json().catch(() => ({}))).error || '回复失败')
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done || streamCtl !== ctl) break
        const frames = (buf + value).split('\n\n')
        buf = frames.pop()
        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue
          const ev = JSON.parse(frame.slice(6))
          if (ev.error) throw Error(ev.error)
          if (ev.user) {
            messages.push(ev.user)
            renderThread()
            setCaption('…')
          }
          if (ev.delta) {
            reply += ev.delta
            pending += ev.delta
            $('captionText').textContent = reply
            flushSpeakable(false)
          }
          if (ev.done) {
            messages.push(ev.done)
            setCaption(ev.done.text)
            renderThread()
            flushSpeakable(true)
          }
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') toast(err)
  } finally {
    if (streamCtl === ctl) {
      streamCtl = null
      voice.thinking = false
      if (!voice.playing && voice.inCall && !voice.muted && !voice.held) {
        voice.resumeListening()
      }
    }
  }
}

// ── HANG UP -> AUTOMATIC POST-CALL REVIEW REPORT ──
$('btnHangup').onclick = async () => {
  const session = activeSession
  const elapsedSec = callStartTs ? Math.max(1, Math.floor((Date.now() - callStartTs) / 1000)) : 0
  const userTurns = messages.filter(m => m.role === 'user').length

  if (streamCtl) { streamCtl.abort(); streamCtl = null }
  clearInterval(timerInterval)
  voice.playHangupTone()
  voice.endCall()

  $('callView').hidden = true
  $('homeView').hidden = false
  activeSession = null
  await refreshBootstrap()

  if (session && userTurns > 0) {
    showReviewModal(session, elapsedSec)
  }
}

async function showReviewModal(session, elapsedSec = 0) {
  openModal('📞 通话复盘报告 · ' + (session.ai || session.title), `
    <div class="muted">正在分析你的口语地道度、流利度并生成母语者升级对照卡…</div>
  `)
  try {
    const r = await api('coach/review', { session: session.id })
    const sc = r.scores || { nativeness: 78, fluency: 80, range: 76, flow: 82 }
    const panel = $('panel')
    panel.innerHTML = `
      <div class="muted">
        ${elapsedSec ? `通话时长 ${fmtDuration(elapsedSec)} · ` : ''}你说出 ${r.turns} 轮 · 共 ${r.words} 词
      </div>
      <div class="scoreGrid">
        <div class="scoreBox"><div class="scoreVal">${sc.nativeness}</div><div class="scoreLbl">地道度</div></div>
        <div class="scoreBox"><div class="scoreVal">${sc.fluency}</div><div class="scoreLbl">流利度</div></div>
        <div class="scoreBox"><div class="scoreVal">${sc.range}</div><div class="scoreLbl">表达丰富度</div></div>
        <div class="scoreBox"><div class="scoreVal">${sc.flow}</div><div class="scoreLbl">交互自然度</div></div>
      </div>
      <div class="reviewCard">
        <strong>🎯 整体点评</strong>
        <p style="margin:6px 0 4px">${esc(r.summary || r.strengths)}</p>
        ${r.strengths && r.strengths !== r.summary ? `<p class="muted" style="margin:4px 0 0">✨ 亮点：${esc(r.strengths)}</p>` : ''}
      </div>
      <h3 style="margin:16px 0 8px">🔥 地道度升级对照卡</h3>
      <div id="revUpgrades"></div>
      <h3 style="margin:16px 0 8px">💎 值得收藏的地道表达</h3>
      <div id="revExpr"></div>
      <div class="row" style="margin-top:18px">
        ${session.contactId && session.contactId !== 'custom' ? '<button id="redialBtn" class="primaryBtn">再打一通</button>' : ''}
        <button id="exportMdBtn" class="softBtn">导出复盘 Markdown</button>
        <button id="doneRevBtn" class="softBtn">返回主页</button>
      </div>
    `
    const upWrap = $('revUpgrades')
    if (!(r.upgrades || []).length) {
      upWrap.innerHTML = '<p class="muted">这通电话说得很顺，暂无明显需要改写的中式表达！</p>'
    } else {
      r.upgrades.forEach(item => {
        const box = document.createElement('div')
        box.className = 'reviewCard'
        box.innerHTML = `
          ${item.original ? `<div class="origLine">你说的：${esc(item.original)}</div>` : ''}
          <div class="upLine">地道说法：${esc(item.upgrade)}</div>
          ${item.why ? `<p class="whyLine">💡 ${esc(item.why)}</p>` : ''}
          <div class="cardActs"></div>
        `
        const acts = box.querySelector('.cardActs')
        const play = document.createElement('button')
        play.className = 'softBtn'
        play.innerHTML = icon('sound') + '<span>语音跟读</span>'
        play.onclick = () => voice.playPreview(item.upgrade, { voice: session.voice, accent: session.accent, gender: session.gender })
        const save = document.createElement('button')
        save.className = 'softBtn'
        save.innerHTML = icon('save') + '<span>收藏到短语本</span>'
        save.onclick = () => saveToPhrasebook(item.upgrade, item.original || session.title, item.why)
        acts.append(play, save)
        upWrap.append(box)
      })
    }

    const exWrap = $('revExpr')
    ;(r.expressions || []).forEach(item => {
      const box = document.createElement('div')
      box.className = 'reviewCard'
      box.innerHTML = `
        <strong>${esc(item.phrase)}</strong>
        ${item.meaning ? `<span class="muted"> — ${esc(item.meaning)}</span>` : ''}
        ${item.example ? `<p style="margin:6px 0 8px;color:#334155">“${esc(item.example)}”</p>` : ''}
        <div class="cardActs"></div>
      `
      const acts = box.querySelector('.cardActs')
      const play = document.createElement('button')
      play.className = 'softBtn'
      play.innerHTML = icon('sound') + '<span>听发音</span>'
      play.onclick = () => voice.playPreview(item.example || item.phrase, { voice: session.voice, accent: session.accent, gender: session.gender })
      const save = document.createElement('button')
      save.className = 'softBtn'
      save.innerHTML = icon('save') + '<span>收藏</span>'
      save.onclick = () => saveToPhrasebook(item.phrase, item.example || session.title, item.meaning)
      acts.append(play, save)
      exWrap.append(box)
    })

    if ($('redialBtn')) {
      $('redialBtn').onclick = () => {
        voice.unlockMobileAudio()
        closeModal()
        dialContact(session.contactId)
      }
    }
    $('doneRevBtn').onclick = closeModal
    $('exportMdBtn').onclick = () => {
      const md = [
        `# VocaFlow 通话复盘 · ${session.ai || session.title}`,
        `地道度 ${sc.nativeness} | 流利度 ${sc.fluency} | 丰富度 ${sc.range} | 自然度 ${sc.flow}`,
        '## 整体点评', r.summary || r.strengths,
        '## 地道度升级对照',
        ...(r.upgrades || []).map(u => `- **你说**：${u.original}\n  **地道**：${u.upgrade}\n  **解析**：${u.why}`),
        '## 精选地道表达',
        ...(r.expressions || []).map(e => `- **${e.phrase}**：${e.meaning}（${e.example}）`),
      ].join('\n\n')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }))
      a.download = `VocaFlow-review-${Date.now()}.md`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }
  } catch (err) {
    $('panel').innerHTML = `<p class="muted">复盘生成失败：${esc(err.message)}</p>`
  }
}

// ── PHRASEBOOK ──
async function saveToPhrasebook(text, context = '', meaning = '') {
  try {
    let finalMeaning = meaning
    if (!finalMeaning && activeSession) {
      try { finalMeaning = (await api('coach/lookup', { session: activeSession.id, text, context })).text } catch {}
    }
    const saved = await api('vocab', { text, context, meaning: finalMeaning })
    boot.vocab = [saved, ...boot.vocab.filter(v => v.id !== saved.id)]
    $('bookCount').textContent = String(boot.vocab.length)
    toast('已收藏到地道短语本 ★')
  } catch (err) {
    toast(err)
  }
}

function openPhrasebook() {
  openModal('📖 地道短语收藏本', '<div id="vocabList"></div>')
  const wrap = $('vocabList')
  if (!boot.vocab.length) {
    wrap.innerHTML = '<p class="muted">通话中点「收藏这句」，或在挂断复盘卡中一键收藏地道表达，即可在这里随时跟读（仅保存在本机）。</p>'
    return
  }
  boot.vocab.forEach(entry => {
    const box = document.createElement('div')
    box.className = 'reviewCard'
    box.innerHTML = `
      <div style="font-size:16px;font-weight:750">${esc(entry.text)}</div>
      ${entry.meaning ? `<p style="margin:5px 0">${esc(entry.meaning)}</p>` : ''}
      ${entry.context ? `<p class="muted">${esc(entry.context)}</p>` : ''}
      <div class="cardActs"></div>
    `
    const acts = box.querySelector('.cardActs')
    const play = document.createElement('button')
    play.className = 'softBtn'
    play.innerHTML = icon('sound') + '<span>语音跟读</span>'
    play.onclick = () => voice.playPreview(entry.text)
    const del = document.createElement('button')
    del.className = 'softBtn danger'
    del.textContent = '删除'
    del.onclick = async () => {
      await api('delete', { kind: 'vocab', id: entry.id })
      boot.vocab = boot.vocab.filter(v => v.id !== entry.id)
      $('bookCount').textContent = String(boot.vocab.length)
      openPhrasebook()
    }
    acts.append(play, del)
    wrap.append(box)
  })
}
$('openBook').onclick = openPhrasebook

// ── CALL HISTORY ──
function openCallHistory() {
  openModal('🕒 最近通话记录', '<div id="histList"></div>')
  const wrap = $('histList')
  if (!boot.sessions.length) {
    wrap.innerHTML = '<p class="muted">还没有通话记录，快去拨通第一通电话吧！</p>'
    return
  }
  boot.sessions.slice(0, 20).forEach(sess => {
    const box = document.createElement('div')
    box.className = 'reviewCard'
    box.innerHTML = `
      <strong>${esc(sess.ai || sess.title)}</strong>
      <span class="muted"> · ${esc(sess.role || sess.mode || '通话')}</span>
      <div class="cardActs" style="margin-top:8px"></div>
    `
    const acts = box.querySelector('.cardActs')
    const resume = document.createElement('button')
    resume.className = 'softBtn'
    resume.textContent = '继续通话'
    resume.onclick = () => { voice.unlockMobileAudio(); closeModal(); enterCall(sess, null, false) }
    const rev = document.createElement('button')
    rev.className = 'softBtn'
    rev.textContent = '查看复盘'
    rev.onclick = () => showReviewModal(sess)
    const del = document.createElement('button')
    del.className = 'softBtn danger'
    del.textContent = '删除'
    del.onclick = async () => {
      await api('delete', { kind: 'sessions', id: sess.id })
      await refreshBootstrap()
      openCallHistory()
    }
    acts.append(resume, rev, del)
    wrap.append(box)
  })
}
$('openHistory').onclick = openCallHistory

// ── PWA INSTALL GUIDE MODAL ──
function openInstallGuideModal() {
  openModal('📲 添加到手机桌面（全屏独立电话 App）', `
    <div class="reviewCard">
      <strong>🍎 iPhone / iPad (Safari)</strong>
      <p class="muted" style="margin:6px 0 0">1. 用手机 Safari 打开本页面<br>2. 点击底部中间的 <strong>分享图标 (□↑)</strong><br>3. 下滑点击 <strong>「添加到主屏幕」</strong> -> 右上角「添加」<br>4. 之后从桌面点 VocaFlow 图标即可全屏秒开打电话，电脑关机照常可用！</p>
    </div>
    <div class="reviewCard">
      <strong>🤖 Android (Chrome / Edge)</strong>
      <p class="muted" style="margin:6px 0 0">1. 点击浏览器右上角菜单 <strong>⋮</strong><br>2. 选择 <strong>「添加到主屏幕」/「安装应用」</strong><br>3. 建议用手机 Edge / Chrome，可获得更自然的英文神经人声。</p>
    </div>
    <div class="row" style="margin-top:14px">
      ${deferredInstallPrompt ? '<button id="triggerPwaInstall" class="primaryBtn wide">一键安装到手机桌面</button>' : '<button id="closeInstallBtn" class="primaryBtn wide">知道了</button>'}
    </div>
  `)
  if ($('triggerPwaInstall')) {
    $('triggerPwaInstall').onclick = async () => {
      deferredInstallPrompt.prompt()
      await deferredInstallPrompt.userChoice.catch(() => {})
      deferredInstallPrompt = null
      closeModal()
    }
  }
  if ($('closeInstallBtn')) $('closeInstallBtn').onclick = closeModal
}

// ── CLOUD STANDALONE SETTINGS & SINGLE-BOX ACTIVATION MODAL ──
function openCloudSettingsModal() {
  const c = boot.cloud || {}
  const spec = CLOUD_PROVIDERS[c.provider]
  const pauseOpts = [
    [1.2, '1.2 秒（快节奏）'],
    [1.45, '1.45 秒（防抢话推荐）'],
    [1.6, '1.6 秒（从容想词）'],
    [2, '2.0 秒（超宽容停顿）'],
    [3, '3.0 秒'],
  ].map(([k, l]) => `<option value="${k}" ${Number(settings.pause) === k ? 'selected' : ''}>${l}</option>`).join('')

  openModal('📱 手机随身线路与设置', `
    <div class="reviewCard" style="margin-top:0">
      <strong>当前状态：${c.hasKey && spec ? `✅ 已连接 ${esc(spec.name)}` : '⚡ 离线演示模式'}</strong>
      <p class="muted" style="margin:4px 0 0">
        ${c.hasKey && spec
          ? `模型：${esc(c.model || spec.defaultModel)} · 密钥：${esc(c.keyPreview)}（仅存本机浏览器，不经任何第三方服务器）`
          : '粘贴任意硅基流动 / DeepSeek / OpenRouter / Gemini / OpenAI 密钥，自动识别并测通。'}
      </p>
    </div>

    <label>一键粘贴 API 密钥（自动识别厂商 · 留空保持原密钥）
      <input id="cApiKey" type="password" autocomplete="off" spellcheck="false"
             placeholder="粘贴 sk- 或 AIza 密钥（推荐硅基流动免费 Key）">
    </label>
    <div class="row" style="margin-top:4px;justify-content:space-between">
      <a class="setupLink" href="https://cloud.siliconflow.cn/account/ak" target="_blank" rel="noopener noreferrer">免费领取硅基流动 Key（免梯 + 免费语音）→</a>
      <button type="button" id="cActivateBtn" class="primaryBtn">自动识别并测通</button>
    </div>
    <div id="cProbeMsg" class="setupMsg" hidden></div>

    <div class="grid2" style="margin-top:12px">
      <label>语音识别 (STT)
        <select id="cStt">
          <option value="auto" ${settings.stt !== 'browser' ? 'selected' : ''}>自动优先云端 SenseVoice（推荐）</option>
          <option value="browser" ${settings.stt === 'browser' ? 'selected' : ''}>仅用手机浏览器原生收音</option>
        </select>
      </label>
      <label>人声发声 (TTS)
        <select id="cTts">
          <option value="browser" ${settings.tts !== 'cloud' ? 'selected' : ''}>手机系统精选自然人声（免费极速）</option>
          <option value="cloud" ${settings.tts === 'cloud' ? 'selected' : ''}>云端神经语音（需硅基流动/OpenAI，失败自动降级）</option>
        </select>
      </label>
    </div>

    <div class="grid2">
      <label>句末防抢话停顿<select id="cPause">${pauseOpts}</select></label>
      <label>语速 (0.75 - 1.4)<input id="cSpeed" type="number" step="0.05" min="0.75" max="1.4" value="${esc(settings.speed)}"></label>
    </div>
    <label><input id="cAutoplay" type="checkbox" ${settings.autoplay ? 'checked' : ''}>自动播放对方人声</label>

    <details class="advDetails">
      <summary>高级选项（自定义模型 / Base URL / 跨设备免输同步）</summary>
      <div class="grid2">
        <label>自定义模型 ID<input id="cModel" type="text" value="${esc(c.model || '')}" placeholder="自动选择，可留空"></label>
        <label>自定义 Base URL（可选）<input id="cBaseUrl" type="text" value="${esc(c.baseUrl || '')}" placeholder="https://api.siliconflow.cn/v1"></label>
      </div>
      ${c.hasKey ? `
        <div class="row" style="margin-top:10px">
          <button type="button" id="copySyncLinkBtn" class="softBtn">🔗 复制跨设备免输配置链接</button>
          <button type="button" id="clearKeyBtn" class="softBtn danger">清除本机密钥</button>
        </div>
        <p class="muted">提示：跨设备链接包含你的密钥（通过 #setup 传递，打开后会自动从地址栏抹除），请仅发给自己（如微信文件传输助手），切勿公开分享。</p>
      ` : ''}
    </details>

    <div class="row" style="margin-top:16px">
      <button type="button" id="cInstallBtn" class="softBtn">📲 添加到手机桌面</button>
      <button type="button" id="cSaveBtn" class="primaryBtn" style="flex:1">保存通话偏好</button>
    </div>
  `)

  $('cActivateBtn').onclick = async () => {
    const key = $('cApiKey').value.trim()
    const msg = $('cProbeMsg')
    const btn = $('cActivateBtn')
    msg.hidden = false
    msg.className = 'setupMsg'
    msg.textContent = '正在探测厂商并校验可用免费模型…'
    btn.disabled = true
    try {
      const customBase = $('cBaseUrl').value.trim()
      const customModel = $('cModel').value.trim()
      const override = customBase && !Object.values(CLOUD_PROVIDERS).some(p => p.baseUrl === customBase)
        ? { provider: 'custom', baseUrl: customBase, model: customModel }
        : null
      const res = await activateWithSingleKey(key, override)
      await refreshBootstrap()
      closeModal()
      toast(`✅ 已激活 ${res.providerName}（${res.model}）`)
    } catch (err) {
      msg.className = 'setupMsg err'
      msg.textContent = err.message
    } finally {
      btn.disabled = false
    }
  }

  $('cSaveBtn').onclick = async () => {
    const customModel = $('cModel').value.trim()
    const customBase = $('cBaseUrl').value.trim()
    if (c.hasKey && (customModel !== (c.model || '') || customBase !== (c.baseUrl || ''))) {
      saveCloudConfig({
        ...(customModel ? { model: customModel } : {}),
        ...(customBase ? { baseUrl: customBase } : {}),
      })
    }
    settings = await api('settings', {
      stt: $('cStt').value,
      tts: $('cTts').value,
      pause: Number($('cPause').value),
      speed: Number($('cSpeed').value),
      autoplay: $('cAutoplay').checked,
    })
    await refreshBootstrap()
    closeModal()
    toast('设置已保存在本机')
  }

  $('cInstallBtn').onclick = openInstallGuideModal

  if ($('copySyncLinkBtn')) {
    $('copySyncLinkBtn').onclick = async () => {
      const url = exportHashSetupUrl()
      if (!url) return
      try {
        await navigator.clipboard.writeText(url)
        toast('已复制跨设备同步链接！发到手机微信打开即可免输 Key')
      } catch {
        prompt('复制下方链接发送到手机浏览器打开（打开后地址栏密钥会自动清除）：', url)
      }
    }
  }

  if ($('clearKeyBtn')) {
    $('clearKeyBtn').onclick = async () => {
      clearCloudConfig()
      await refreshBootstrap()
      closeModal()
      toast('已清除本机保存的密钥')
    }
  }
}

// ── LOCAL PC ADVANCED SETTINGS (COMPATIBILITY FOR LOCAL OLLAMA GPU MODE) ──
function openAdvancedSettings() {
  if (runtimeMode === 'cloud') {
    openCloudSettingsModal()
    return
  }
  const providers = boot.providers.map(p => `<option value="${esc(p.id)}" ${p.id === settings.provider ? 'selected' : ''}>${esc(p.name)}</option>`).join('')
  const voicesOpts = `<option value="">按联系人自动匹配（推荐）</option>` + boot.voices.map(
    v => `<option value="${esc(v.id)}" ${v.id === settings.edgeVoice ? 'selected' : ''}>${esc(v.label)}</option>`
  ).join('')
  const sttOpts = [
    ['local', '本地 faster-whisper（Firefox/全浏览器免配推荐）'],
    ['browser', '浏览器 Web Speech（仅 Chrome/Edge）'],
  ].map(([k, l]) => `<option value="${k}" ${settings.stt === k ? 'selected' : ''}>${l}</option>`).join('')
  const ttsOpts = [
    ['edge', '微软 Edge Neural 真人神经语音（推荐 · 免 Key）'],
    ['browser', '浏览器原生朗读（备用）'],
  ].map(([k, l]) => `<option value="${k}" ${settings.tts === k ? 'selected' : ''}>${l}</option>`).join('')
  const pauseOpts = [
    [1.2, '1.2 秒（快节奏）'],
    [1.45, '1.45 秒（防抢话推荐）'],
    [1.6, '1.6 秒（从容想词）'],
    [2, '2.0 秒（超宽容停顿）'],
    [3, '3.0 秒'],
  ].map(([k, l]) => `<option value="${k}" ${Number(settings.pause) === k ? 'selected' : ''}>${l}</option>`).join('')

  openModal('⚙ 本地电脑引擎与通话设置', `
    <p class="muted">当前运行在 PC 本地模式（自动接通本机 Ollama GPU 模型与微软神经语音）。出门想用手机关机打电话？直接用手机打开公开 GitHub Pages 网址即可。</p>
    <div class="grid2">
      <label>对话模型引擎<select id="sProvider">${providers}</select></label>
      <label>模型 ID<input id="sModel" type="text" value="${esc(settings.model)}"></label>
    </div>
    <div class="grid2">
      <label>语音识别 (STT)<select id="sStt">${sttOpts}</select></label>
      <label>语音合成 (TTS)<select id="sTts">${ttsOpts}</select></label>
    </div>
    <label>默认神经声线覆盖<select id="sVoice">${voicesOpts}</select></label>
    <div class="grid2">
      <label>句末防抢话停顿<select id="sPause">${pauseOpts}</select></label>
      <label>语速 (0.75 - 1.4)<input id="sSpeed" type="number" step="0.05" min="0.75" max="1.4" value="${esc(settings.speed)}"></label>
    </div>
    <div class="grid2">
      <label>口语自由度 Temperature<input id="sTemp" type="number" step="0.05" min="0" max="1.5" value="${esc(settings.temperature)}"></label>
      <label>网络代理<select id="sProxy">
        <option value="auto" ${settings.proxy === 'auto' ? 'selected' : ''}>自动跟随系统</option>
        <option value="direct" ${settings.proxy === 'direct' ? 'selected' : ''}>直连</option>
      </select></label>
    </div>
    <label><input id="sAutoplay" type="checkbox" ${settings.autoplay ? 'checked' : ''}>自动播放对方神经语音</label>
    <div class="row" style="margin-top:16px">
      <button id="saveSettingsBtn" class="primaryBtn wide">保存设置</button>
    </div>
  `)
  $('sProvider').onchange = () => {
    const p = boot.providers.find(x => x.id === $('sProvider').value)
    if (p) $('sModel').value = p.model || ''
  }
  $('saveSettingsBtn').onclick = async () => {
    try {
      settings = await api('settings', {
        provider: $('sProvider').value,
        model: $('sModel').value.trim(),
        stt: $('sStt').value,
        tts: $('sTts').value,
        edgeVoice: $('sVoice').value,
        pause: Number($('sPause').value),
        speed: Number($('sSpeed').value),
        temperature: Number($('sTemp').value),
        proxy: $('sProxy').value,
        autoplay: $('sAutoplay').checked,
      })
      await refreshBootstrap()
      closeModal()
      toast('设置已保存')
    } catch (err) {
      toast(err)
    }
  }
}
$('openSettings').onclick = openAdvancedSettings

// ── BOOTSTRAP: #setup= ZERO-TRACE IMPORT + HASHCHANGE + DUAL-MODE AUTO-ROUTING ──
window.addEventListener('hashchange', async () => {
  const res = importHashSetup()
  if (res) {
    await refreshBootstrap()
    toast(`✅ 已自动导入 ${res.providerName} 配置（地址栏密钥已抹除）`)
  }
})
const imported = importHashSetup()
const detected = await detectRuntimeMode()
runtimeMode = detected.mode
await refreshBootstrap()
if (imported) {
  toast(`✅ 已自动导入 ${imported.providerName} 配置（地址栏密钥已抹除）`)
}
