// A single audio owner keeps recognition, playback and cancellation in sync.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
const synth = window.speechSynthesis
export const voices = () => (synth?.getVoices() || []).filter(v => /^en/i.test(v.lang))

function browserSpeech(text, settings) {
  const utter = new SpeechSynthesisUtterance(text)
  utter.lang = 'en-' + settings.accent
  utter.rate = settings.speed
  const rank = v => 10 * Number(v.lang === utter.lang) +
    4 * Number(/natural|online|neural/i.test(v.name)) + Number(/Aria|Jenny|Guy|Sonia/.test(v.name))
  const list = voices().sort((a, b) => rank(b) - rank(a))
  utter.voice = list.find(v => v.name === settings.voice) || list[0] || null
  return utter
}

export class Voice {
  constructor(ui) {
    this.ui = ui
    this.queue = []
    this.epoch = 0
    this.level = 0
    this.continuous = false
    this.visualize()
  }

  visualize() {
    const canvas = document.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    let last = 0, amplitude = 0
    const frame = now => {
      requestAnimationFrame(frame)
      if (canvas.offsetWidth === 0 || now - last < 32) return
      last = now
      const t = reduced ? 0 : now / 1250
      amplitude += ((this.listening ? this.level : this.playing ? .34 + .19*Math.sin(9*t) : 0) - amplitude)*.18
      ctx.clearRect(0,0,660,660)
      ctx.save()
      ctx.translate(330,330)
      const radius = 238 + Math.sin(t*2)*5 + amplitude*26
      const shape = (r,phase) => {
        ctx.beginPath()
        for (let i=0; i<=160; i++) {
          const a = i*Math.PI/80
          const q = r + (8+amplitude*12)*Math.sin(3*a+t+phase) + 5*Math.cos(5*a-1.3*t+phase)
          ctx.lineTo(q*Math.cos(a),q*Math.sin(a))
        }
        ctx.closePath()
      }
      for(let i=5;i>0;i--) {
        shape(radius+i*9,i*.72)
        ctx.fillStyle='rgba(129,116,255,.055)'
        ctx.fill()
        ctx.strokeStyle='rgba(124,105,241,.17)'
        ctx.lineWidth=1.4
        ctx.stroke()
      }
      shape(radius,0)
      ctx.clip()
      const glow = (x,y,r,from,to) => {
        const g=ctx.createRadialGradient(x,y,0,x,y,r)
        g.addColorStop(0,from)
        g.addColorStop(1,to)
        ctx.fillStyle=g
        ctx.fillRect(-310,-310,620,620)
      }
      glow(-70,-120,390,'#fafaff','#4723dd')
      glow(135*Math.cos(t*.8),-150,320,'#74efff','#52bdff00')
      glow(-125,90*Math.sin(t),290,'#e5adff','#ca90ff00')
      glow(115,115,248,'#5a53ff','#5839ff00')
      for(let i=0;i<55;i++) {
        ctx.beginPath()
        for(let x=-290;x<=290;x+=4) {
          const y=(i-27)*3.3 + Math.sin(x*.012+t+i*.036)*(68+amplitude*75) +
            34*Math.cos(x*.019-t*1.7+i*.05)
          ctx.lineTo(x,y)
        }
        ctx.strokeStyle='rgba(255,255,255,'+(.13+.26*Math.sin(i/55*Math.PI))+')'
        ctx.lineWidth=1.4
        ctx.stroke()
      }
      ctx.restore()
    }
    requestAnimationFrame(frame)
  }

  async meter(epoch) {
    if (this.stream) return
    const stream = await navigator.mediaDevices.getUserMedia({audio:{
      echoCancellation:true, noiseSuppression:true, autoGainControl:true
    }})
    if (epoch !== this.epoch) {
      stream.getTracks().forEach(t=>t.stop())
      return
    }
    this.stream = stream
    this.ctx = new AudioContext()
    await this.ctx.resume()
    if (epoch !== this.epoch) return
    const analyser = this.ctx.createAnalyser()
    analyser.fftSize = 1024
    this.ctx.createMediaStreamSource(stream).connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    let loud = 0
    this.interval = setInterval(()=>{
      analyser.getFloatTimeDomainData(samples)
      const volume = Math.sqrt(samples.reduce((sum,n)=>sum+n*n,0)/samples.length)
      this.level = Math.min(1,volume*9)
      if (this.listening) {
        if (volume > .026) this.lastSound = Date.now()
        if (this.continuous && this.lastSound &&
            Date.now()-this.lastSound > this.ui.settings().pause*1000) this.finish()
      } else if (this.continuous && this.playing) {
        loud = volume > .105 ? loud+1 : 0
        if (loud >= 5) this.ui.interrupt()
      }
    },50)
  }

  release() {
    clearInterval(this.interval)
    this.stream?.getTracks().forEach(t=>t.stop())
    this.stream = null
    this.ctx?.close().catch(()=>{})
    this.ctx = null
    this.level = 0
  }

  cancel() {
    this.epoch++
    this.continuous = this.listening = this.playing = this.busy = false
    this.queue = []
    this.recognition?.abort()
    this.recognition = null
    if (this.recorder?.state === 'recording') this.recorder.stop()
    this.recorder = null
    this.cancelPlay?.()
    this.release()
    this.ui.status('Tap to start')
  }

  fail(err) {
    this.cancel()
    this.ui.error(err.message || String(err))
  }

  async listen(hands, done) {
    this.cancel()
    const epoch = this.epoch
    this.continuous = hands
    this.done = done
    this.transcript = ''
    this.lastSound = 0
    this.listening = true
    this.ui.status('Enabling microphone…')
    const s = this.ui.settings()
    try {
      if (s.stt === 'browser' && !Recognition)
        throw Error('Use Edge or Chrome, or select an audio transcription API.')
      await this.meter(epoch)
      if (epoch !== this.epoch || !this.listening) return
      this.ui.status(hands ? 'Listening…' : 'Listening… tap to finish')
      if (s.stt === 'browser') this.recognize(epoch)
      else {
        const recorder = this.recorder = new MediaRecorder(this.stream)
        const chunks = []
        recorder.ondataavailable = e => chunks.push(e.data)
        recorder.onstop = async () => {
          if (epoch !== this.epoch) return
          try {
            const body = new Blob(chunks,{type:recorder.mimeType.split(';')[0] || 'audio/webm'})
            const res = await fetch('/api/transcribe',{method:'POST',body})
            const data = await res.json()
            if (!res.ok) throw Error(data.error)
            if (epoch === this.epoch) this.complete(data.text)
          } catch (err) { if (epoch === this.epoch) this.fail(err) }
        }
        recorder.start()
      }
    } catch (err) { if (epoch === this.epoch) this.fail(err) }
  }

  recognize(epoch) {
    const rec = this.recognition = new Recognition()
    rec.lang = 'en-' + this.ui.settings().accent
    rec.interimResults = rec.continuous = true
    const previous = this.transcript
    rec.onresult = event => {
      if (epoch !== this.epoch) return
      this.transcript = [previous,...Array.from(event.results,r=>r[0].transcript)].join(' ').trim()
      this.lastSound = Date.now()
      this.ui.interim(this.transcript)
    }
    rec.onerror = e => {
      if (epoch === this.epoch && !['no-speech','aborted'].includes(e.error))
        this.fail(Error('Recognition failed ('+e.error+'). Check mic permission or choose API transcription.'))
    }
    rec.onend = () => {
      if (epoch !== this.epoch) return
      if (this.listening) {
        try { this.recognize(epoch) } catch (err) { this.fail(err) }
      } else this.complete(this.transcript)
    }
    rec.start()
  }

  finish() {
    if (!this.listening) return
    this.listening = false
    this.busy = true
    this.ui.status('Transcribing…')
    if (this.recorder?.state === 'recording') this.recorder.stop()
    else if (this.recognition) this.recognition.stop()
    else this.cancel()
    if (!this.continuous) this.release()
  }

  complete(text) {
    this.busy = false
    this.recognition = this.recorder = null
    this.ui.interim('')
    if (!text?.trim()) return this.fail(Error('No speech detected. Please try again.'))
    this.ui.status('Tap to start')
    this.done(text.trim())
  }

  enqueue(text) {
    if (!text.trim()) return
    this.queue.push(text)
    if (!this.playing) this.drain()
  }

  async drain() {
    const epoch = this.epoch
    this.playing = true
    this.ui.status('Speaking… tap to interrupt')
    try {
      while (this.queue.length && epoch === this.epoch) {
        await this.play(this.queue.shift(),epoch)
      }
    } catch (err) {
      if (epoch !== this.epoch) return
      this.queue = []
      this.continuous = false
      this.release()
      this.ui.error(err.message)
    }
    if (epoch !== this.epoch) return
    this.playing = false
    this.ui.idle()
  }

  async play(text,epoch) {
    const s = this.ui.settings()
    let url, audio, utter
    if (s.tts === 'browser') {
      if (!synth) throw Error('Browser speech is unavailable.')
      utter = browserSpeech(text,s)
    } else {
      const controller = new AbortController()
      this.cancelPlay = ()=>controller.abort()
      const res = await fetch('/api/speech',{method:'POST',body:JSON.stringify({text}),
        headers:{'Content-Type':'application/json'},signal:controller.signal})
      if (!res.ok) throw Error((await res.json()).error)
      const blob = await res.blob()
      if (epoch !== this.epoch) return
      url = URL.createObjectURL(blob)
      audio = new Audio(url)
    }
    try {
      await new Promise((resolve,reject)=>{
        this.cancelPlay = () => {
          resolve()
          if (audio) audio.pause()
          else synth.cancel()
        }
        const fail = () => reject(Error('Playback failed. Check voice and browser permissions.'))
        if (audio) {
          audio.onended = resolve
          audio.onerror = fail
          audio.play().catch(fail)
        } else {
          utter.onend = resolve
          utter.onerror = fail
          synth.speak(utter)
        }
      })
    } finally {
      if (epoch === this.epoch) this.cancelPlay = null
      if (url) URL.revokeObjectURL(url)
    }
  }
}
