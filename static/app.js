import { Voice, voices } from './voice.js'

const $ = id => document.getElementById(id)
const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c])
const paths = {
  plus:'M12 5v14M5 12h14', x:'M6 6l12 12M6 18L18 6', menu:'M3 6h18M3 12h18M3 18h18',
  mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3',
  wave:'M3 10v4M7 6v12M12 3v18M17 7v10M21 10v4',
  chat:'M21 11a9 8 0 0 1-9 8 11 11 0 0 1-4-.7L3 20l1.4-4.8A9 8 0 1 1 21 11Z',
  book:'M12 6Q7 2 2 5v14q5-3 10 0 5-3 10 0V5q-5-3-10 1v13',
  chart:'M4 20V9m6 11V4m6 16v-7m5 7H2', up:'M12 20V4m-7 7 7-7 7 7',
  sliders:'M3 7h3m4 0h11M3 17h11m4 0h3M6 5h4v4H6zM14 15h4v4h-4z',
  bulb:'M9 18c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9ZM10 21h4',
  languages:'M2 5h13M8 2v3m4 0Q10 14 3 17M5 9l6 6m1 6 5-13 5 13m-8-4h6',
  sound:'M3 9h4l5-4v14l-5-4H3ZM16 8q4 4 0 8M19 5q6 7 0 14',
  mute:'M3 9h4l5-4v14l-5-4H3ZM16 10l5 5m-5 0 5-5',
  stop:'M6 6h12v12H6z', down:'m7 10 5 5 5-5', more:'M5 12h.5m6.5 0h.5m6.5 0h.5',
  bag:'M3 7h18v13H3zM8 7V4h8v3M3 12q9 4 18 0M12 13v2',
  cap:'M2 9l10-5 10 5-10 5ZM6 11v6q6 5 12 0v-6M22 9v8',
  spark:'M10 3q1 9 8 9-7 1-8 9-1-8-8-9 7 0 8-9ZM19 2v6m-3-3h6',
  save:'M6 4h12v17l-6-4-6 4Z'
}
const icon = name => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)))
function button(parent,label,action,symbol='',cls='') {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls
  b.innerHTML = (symbol ? icon(symbol) : '') + (label ? '<span>'+esc(label)+'</span>' : '')
  b.onclick = action
  parent.append(b)
  return b
}
let toastTimer
function toast(value) {
  clearTimeout(toastTimer)
  const el = $('toast')
  ;($('modal').open ? $('modal') : document.body).append(el)
  el.textContent = value.message || value
  el.hidden = false
  toastTimer = setTimeout(()=>el.hidden=true,5000)
}
window.addEventListener('unhandledrejection', e=>toast(e.reason))
async function api(path, data) {
  const res = await fetch('/api/'+path,data === undefined ? {} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  })
  const value = await res.json()
  if (!res.ok) throw Error(value.error)
  return value
}
function modal(title,html) {
  document.querySelector('h2').textContent = title
  $('panel').innerHTML = html
  $('modal').showModal()
  $('modal').scrollTop = 0
  $('toast').hidden = true
  closeSide()
}
function close() { $('modal').close() }
function closeSide(){ $('sidebar').classList.remove('open') }
$('close').onclick = close
$('closeSide').onclick = $('shade').onclick = closeSide
$('menu').onclick = ()=>$('sidebar').classList.add('open')
$('modal').onclick = e=>{if(e.target === $('modal')) close()}

function select(id,label,options,value) {
  return '<label>'+esc(label)+'<select id="'+id+'">'+options.map(item=>{
    const [key,name] = Array.isArray(item) ? item : [item,item]
    return '<option value="'+esc(key)+'" '+(key==value?'selected':'')+'>'+esc(name)+'</option>'
  }).join('')+'</select></label>'
}
const field = (id,label,value='',type='text',extra='') =>
  '<label>'+esc(label)+'<input autocomplete="off" id="'+id+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>'
const check = (id,label,value) => '<label><input id="'+id+'" type="checkbox" '+(value?'checked':'')+'>'+esc(label)+'</label>'
const val = id => $(id).value.trim()
const grid = html => '<div class="grid">'+html+'</div>'
const primary = (label,id='apply')=>'<button class="wide primary" id="'+id+'">'+esc(label)+'</button>'
const row = html => '<div class="row">'+html+'</div>'
const card = html => '<div class="card">'+html+'</div>'
const muted = text => '<p class="muted">'+esc(text)+'</p>'
const modeList = {'Free talk':'chat','Role-play':'bag','IELTS':'cap','Topic spark':'spark'}
let data, s, current, messages=[], studio=false, controller, clock, spaceHeld=false
const voice = new Voice({
  settings:()=>s, status, error:toast, interrupt:()=>listen(true),
  interim:text=>{
    $('live').textContent=text
    $('draft').placeholder=text || 'Type a message or hold Space to talk…'
  }, idle
})
function status(text) {
  $('state').textContent=text
  if($('repeat') && !voice.listening && !voice.busy) $('repeat').textContent='Record repetition'
  $('mic').classList.toggle('on',voice.listening)
  $('stop').hidden=!(controller || voice.playing || voice.continuous || voice.busy)
  $('micNote').textContent=(s.hands?'Hands-free · '+s.pause+'s pause':'Manual · Tap mic twice to dictate')+
    '   /   '+(studio?text:s.captions)
}
function stop() {
  controller?.abort()
  controller=null
  voice.cancel()
  $('live').textContent=''
  $('draft').placeholder='Type a message or hold Space to talk…'
}
function idle(){
  if (controller) return status('Thinking…')
  if (voice.continuous) listen(true)
  else status('Tap to start')
}
function listen(hands=s.hands,callback=null) {
  stop()
  voice.listen(hands,callback || (text=>{
    $('draft').value=[$('draft').value,text].filter(Boolean).join(' ')
    grow()
    if (hands) send()
    else $('draft').focus()
  }))
}
function toggleMic(){
  if (voice.listening) voice.finish()
  else listen()
}
function replay(text){
  stop()
  voice.enqueue(text)
}
$('mic').onclick=$('orb').onclick=toggleMic
$('stop').onclick=stop
$('draft').onkeydown=e=>{
  if(e.key==='Enter' && !e.shiftKey && !e.isComposing){e.preventDefault();send()}
}
function grow(){
  $('draft').style.height='auto'
  $('draft').style.height=$('draft').scrollHeight+'px'
}
$('draft').oninput=grow
$('composer').onsubmit=e=>{e.preventDefault();send()}
document.addEventListener('keydown',e=>{
  if (e.code!=='Space'||e.repeat||$('modal').open||e.target.matches('input,select,button,summary')) return
  if(e.target.matches('textarea') && (e.target!==$('draft') || val('draft'))) return
  e.preventDefault()
  spaceHeld=true
  listen(false)
})
document.addEventListener('keyup',e=>{
  if(e.code==='Space'&&spaceHeld){spaceHeld=false;voice.finish()}
})
function view(isStudio){
  studio=isStudio
  $('immersive').hidden=studio
  $('thread').hidden=!studio
  $('call').classList.toggle('active',!studio)
  $('studio').classList.toggle('active',studio)
  status($('state').textContent)
  scroll()
}
$('call').onclick=()=>view(false)
$('studio').onclick=()=>view(true)
function scroll(){ if(studio) $('stage').scrollTop=$('stage').scrollHeight }
function subtitle(el){
  el.classList.toggle('blind',s.captions==='Blind listening')
  el.classList.remove('reveal')
  el.tabIndex=0
  el.onclick=()=>el.classList.toggle('reveal')
}
function caption(text){
  $('caption').textContent=text
  $('caption').scrollTop=$('caption').scrollHeight
}
function coach(kind,params={}){
  return api('coach/'+kind,{session:current.id,...params})
}
function tools(parent,text,context=text) {
  button(parent,'Listen',()=>replay(text),'sound')
  button(parent,'Save',()=>saveWord(text,context),'save')
}
function feedback(el,m) {
  const f=m.feedback
  const detail=document.createElement('details')
  if(!f.natural) detail.className='fix'
  detail.innerHTML='<summary>'+(f.natural?'✓ Natural':'💡 Polish')+'</summary>'+
    card((f.fix?'<b>Correction</b><p>'+esc(f.fix)+'</p>':'')+
      '<b>Native upgrade</b><p>'+esc(f.upgrade)+'</p>'+muted(f.why))
  tools(detail.lastChild,f.upgrade,m.text)
  el.append(detail)
}
async function translate(m,el){
  if(!m.translation) m.translation=(await coach('translate',{text:m.text})).text
  el.textContent=m.translation
  if (m===messages.at(-1) && m.role==='assistant') $('live').textContent=m.translation
  scroll()
}
function bubble(m,partial=false){
  const el=document.createElement('article')
  el.className=m.role
  el.innerHTML='<div class="bubble"></div><div class="translation"></div><div class="actions"></div>'
  const [body,tr,actions]=el.children
  body.textContent=m.text
  if(m.role==='assistant') subtitle(body)
  $('thread').append(el)
  if(partial) return el
  button(actions,'Replay',()=>replay(m.text),'sound')
  button(actions,'中文',()=>translate(m,tr),'languages')
  button(actions,'Shadow',()=>shadow(m.text),'mic')
  const lookup=button(actions,'Look up & save',()=>{
    const selection=window.getSelection()
    saveWord((body.contains(selection?.anchorNode)&&selection.toString().trim())||m.text,m.text)
  },'save')
  lookup.onmousedown=e=>e.preventDefault()
  if(m.feedback) feedback(el,m)
  if(s.captions==='Bilingual' && m.role==='assistant') {
    if (m.translation || m===messages.at(-1)) translate(m,tr).catch(toast)
    else {
      const observer=new IntersectionObserver(items=>{
        if(items.some(item=>item.isIntersecting)){
          observer.disconnect()
          translate(m,tr).catch(toast)
        }
      })
      observer.observe(body)
    }
  }
  return el
}
function render(){
  $('thread').replaceChildren()
  $('live').textContent=''
  subtitle($('caption'))
  caption(messages.filter(m=>m.role==='assistant').at(-1)?.text||'')
  messages.forEach(m=>bubble(m))
  scroll()
  status($('state').textContent)
  $('sound').innerHTML=icon(s.autoplay?'sound':'mute')
  $('sound').title=s.autoplay?'Mute partner':'Enable spoken replies'
  $('demo').hidden=s.provider!=='demo' && s.coach!=='demo'
}
async function send() {
  const text=val('draft')
  if(!text||!current) return
  if(controller||voice.listening||voice.playing||voice.busy) stop()
  const ctl=controller=new AbortController()
  $('draft').value=''
  grow()
  status('Thinking…')
  $('live').textContent=''
  let pending='', reply='', el, saved=false
  const event = e=>{
    if(e.error) throw Error(e.error)
    if(e.user){
      saved=true
      const m=e.user
      messages.push(m)
      const node=bubble(m)
      if(s.feedback) coach('turn',{message:m.id}).then(f=>{
        m.feedback=f
        feedback(node,m)
        scroll()
      }).catch(toast)
      el=bubble({role:'assistant',text:''},true)
      caption('…')
    }
    if(e.delta){
      reply+=e.delta
      pending+=e.delta
      el.firstChild.textContent=reply
      caption(reply)
      let match
      while((match=pending.match(/^([\s\S]*?[.!?。！？]+["”']?)(?:\s+|$)/))){
        if(s.autoplay) voice.enqueue(match[1])
        pending=pending.slice(match[0].length)
      }
    }
    if(e.done){
      messages.push(e.done)
      el.remove()
      bubble(e.done)
      if(s.autoplay) voice.enqueue(pending)
      data.sessions=[current,...data.sessions.filter(x=>x.id!==current.id)]
      sidebar()
    }
    scroll()
  }
  try{
    const res=await fetch('/api/chat/stream',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({session:current.id,text}),signal:ctl.signal})
    if(!res.ok) throw Error((await res.json()).error)
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer=''
    let complete=false
    while(true){
      const {done,value}=await reader.read()
      if(done||controller!==ctl) break
      const frames=(buffer+value).split('\n\n')
      buffer=frames.pop()
      for(const frame of frames) {
        const payload=JSON.parse(frame.slice(6))
        event(payload)
        if(payload.done) complete=true
      }
    }
    if(!complete) throw Error('Reply interrupted. Check your provider or try again.')
  }catch(err){
    if(ctl.signal.aborted){
      if(el?.isConnected && reply){
        el.remove()
        const part={role:'assistant',text:reply}
        messages.push(part)
        bubble(part)
      } else el?.remove()
      return
    }
    if(!saved) $('draft').value=text
    el?.remove()
    caption('Try again when you’re ready.')
    stop()
    toast(err)
  }finally{
    if(controller===ctl){
      controller=null
      if(!voice.playing) idle()
      else status('Speaking… tap to interrupt')
    }
  }
}

function sidebar(){
  $('modes').replaceChildren()
  for(const [mode,symbol] of Object.entries(modeList))
    button($('modes'),mode,()=>practice(mode),symbol,current.mode===mode?'active':'')
  $('history').replaceChildren()
  for(const item of data.sessions){
    const line=document.createElement('div')
    button(line,item.title,()=>resume(item),'chat',item.id===current.id?'active':'')
    button(line,'',()=>manage(item),'more').setAttribute('aria-label','Manage '+item.title)
    $('history').append(line)
  }
  $('count').textContent=data.vocab.length
  $('title').innerHTML='<span>'+esc(current.title)+'</span>'+icon('down')
}
async function refresh(){
  data=await api('bootstrap')
  s=data.settings
}
function manage(item){
  modal('Session',field('rename','Title',item.title)+row('<button class="primary" id="renameBtn">Rename</button>'+
    '<button class="danger" id="remove">Delete session</button>'))
  $('renameBtn').onclick=async()=>{
    Object.assign(item,await api('sessions',{id:item.id,title:val('rename')}))
    if(item.id===current.id) current=item
    sidebar()
    close()
  }
  $('remove').onclick=async()=>{
    if(!confirm('Delete this session and its messages?')) return
    await api('delete',{kind:'sessions',id:item.id})
    await refresh()
    close()
    if(item.id===current.id) await home()
    else sidebar()
  }
}
async function home(){
  if(data.sessions.length) return resume(data.sessions[0])
  return create({title:'Free talk',mode:'Free talk',persona:'Warm native friend',level:'B1',style:'Casual'},false)
}
async function create(brief,play=true){
  stop()
  const item=await api('sessions',brief)
  data.sessions.unshift(item)
  await resume(item)
  if(play && s.autoplay) replay(messages[0].text)
}
let loadId=0
async function resume(item){
  const ticket=++loadId
  stop()
  close()
  closeSide()
  const rows=await api('sessions/'+item.id)
  if(ticket!==loadId) return
  current=item
  messages=rows
  $('draft').value=''
  grow()
  sidebar()
  brief()
  render()
}
function timer(seconds,label,next){
  clearInterval(clock)
  const end=Date.now()+seconds*1000
  const tick=()=>{
    const left=Math.max(0,Math.ceil((end-Date.now())/1000))
    $('timer').textContent=label+' '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0')
    if(!left){
      clearInterval(clock)
      if(next) next()
      else $('timer').textContent='Time’s up · Restart'
    }
  }
  clock=setInterval(tick,250)
  tick()
}
function brief(){
  clearInterval(clock)
  const box=$('brief')
  box.replaceChildren()
  box.hidden=current.mode==='Free talk'
  if(current.goals){
    box.textContent='You’re the '+current.user+' · '+current.setting
    const goals=document.createElement('div')
    goals.textContent=current.goals.map((g,i)=>(i+1)+'. '+g).join('   ·   ')
    box.append(goals)
  } else if(current.mode==='Topic spark'){
    box.textContent=current.words
    button(box,'Start 5:00',()=>timer(300,'Practice')).id='timer'
    button(box,'Shuffle',()=>spark((current.index+1+Math.floor(Math.random()*(data.sparks.length-1)))%data.sparks.length))
  } else if(current.mode==='IELTS'){
    box.textContent=current.part===2?current.opening:'Examiner · Part '+current.part
    if(current.part===2){
      const talk=()=>timer(120,'Speak')
      button(box,'Start prep 1:00',()=>timer(60,'Prepare',talk)).id='timer'
      button(box,'Skip to speaking',talk)
    }
  }
}
function spark(index){
  return create({mode:'Topic spark',title:'Topic spark · '+(index+1),index,
    opening:data.sparks[index][0],words:data.sparks[index][1]})
}
function practice(mode='Free talk'){
  const modes=row(Object.keys(modeList).map(m=>'<button class="choose '+(mode===m?'active':'')+'">'+m+'</button>').join(''))
  let html=''
  if(mode==='Free talk'){
    html=field('topic','Topic (optional)')+select('persona','Partner',
      ['Warm native friend','Encouraging speaking coach','Sharp debate partner','Academic peer'],current.persona)+
      grid(select('level','Target level',['A2 Elementary','B1 Intermediate','B2 Upper-Intermediate','C1 Advanced'],
        current.level?.length>2?current.level:'B1 Intermediate')+
        select('style','Style',['Casual','Slow and clear','Lively','Formal'],current.style))
  } else if(mode==='Role-play'){
    html=select('scenario','Choose a scene',data.scenarios.map((a,i)=>[i,a.category+' · '+a.title]),0)+
      '<div id="scene"></div><button id="custom">＋ Create a scenario</button>'
  } else if(mode==='IELTS'){
    html=select('part','Speaking test',[['1','Part 1 · Warm-up interview'],['2','Part 2 · Cue card'],['3','Part 3 · Discussion']],1)+
      muted('Part 2 includes one minute to prepare and two minutes to speak. Use manual mic mode for long answers.')
  } else {
    html=card(esc(data.sparks[Math.floor(Date.now()/86400000)%data.sparks.length][0]))+
      muted('Try a five-minute conversation. Shuffle for another prompt anytime.')
  }
  modal('New session',modes+html+primary('Start practice'))
  document.querySelectorAll('.choose').forEach(b=>b.onclick=()=>practice(b.textContent))
  if(mode==='Role-play'){
    $('scenario').onchange=()=>{
      const a=data.scenarios[val('scenario')]
      $('scene').innerHTML=card('<b>You · '+esc(a.user)+' &nbsp; / &nbsp; Partner · '+esc(a.ai)+'</b><p>'+
        esc(a.setting)+'</p>'+a.goals.map(g=>'<div>✓ '+esc(g)+'</div>').join('')+muted(a.opening))
    }
    $('scenario').onchange()
    $('custom').onclick=custom
  }
  $('apply').onclick=()=>{
    $('apply').disabled=true
    if(mode==='Topic spark') return spark(Math.floor(Date.now()/86400000)%data.sparks.length)
    if(mode==='Role-play') return role(data.scenarios[val('scenario')])
    if(mode==='IELTS') return create({mode,title:'IELTS · Part '+val('part'),part:+val('part'),opening:data.ielts[val('part')-1]})
    return create({mode,title:val('topic')||'Free talk',persona:val('persona'),level:val('level'),style:val('style'),
      opening:val('topic')?'Let’s talk about '+val('topic')+'. What comes to mind first?':"What's been on your mind lately?"})
  }
}
function role(a){
  const {id,...brief}=a
  return create({...brief,mode:'Role-play'})
}
function custom(){
  modal('Create a scenario',field('name','Title')+grid(field('ai','Partner role')+field('user','Your role'))+
    field('setting','Situation')+field('goals','Objectives · separate with |')+field('opening','Partner opening line')+
    primary('Save and practice'))
  $('apply').onclick=async()=>{
    if(!['name','ai','user','setting','goals','opening'].every(val)) return toast('Fill in each field.')
    const a=await api('scenarios',{category:'Custom',title:val('name'),ai:val('ai'),user:val('user'),
      setting:val('setting'),goals:val('goals').split('|').map(g=>g.trim()),opening:val('opening')})
    data.scenarios.push(a)
    role(a)
  }
}
$('new').onclick=()=>practice()
$('title').onclick=()=>practice(current.mode)
function saveWord(text,context,entry={}){
  modal('Expression book',field('word','Word or phrase',text)+
    '<label>Context<textarea id="context">'+esc(context)+'</textarea></label>'+
    '<button class="outline" id="lookup">Look up · 中文释义</button>'+
    '<label>Meaning or personal note<textarea id="meaning">'+esc(entry.meaning)+'</textarea></label>'+
    primary('Save expression'))
  $('lookup').onclick=async()=>{
    $('lookup').disabled=true
    try{
      const result=await coach('lookup',{text:val('word'),context:val('context')})
      if($('meaning')) $('meaning').value=result.text
    }finally{ if($('lookup')) $('lookup').disabled=false }
  }
  $('apply').onclick=async()=>{
    const saved=await api('vocab',{id:entry.id,text:val('word'),context:val('context'),meaning:val('meaning')})
    data.vocab=[saved,...data.vocab.filter(e=>e.id!==saved.id)]
    sidebar()
    close()
    toast('Saved to your expression book')
  }
}
function book(){
  modal('Expression book',primary('Add expression')+'<div id="entries"></div>')
  $('apply').onclick=()=>saveWord('','')
  if(!data.vocab.length) $('entries').innerHTML=muted('Select a phrase in Studio or save a coaching suggestion to review here.')
  data.vocab.forEach(entry=>{
    const el=document.createElement('div')
    el.className='card'
    el.innerHTML='<b>'+esc(entry.text)+'</b><p>'+esc(entry.meaning)+'</p>'+muted(entry.context)
    button(el,'Listen',()=>replay(entry.text),'sound')
    button(el,'Edit',()=>saveWord(entry.text,entry.context,entry))
    button(el,'Delete',async()=>{
      await api('delete',{kind:'vocab',id:entry.id})
      data.vocab=data.vocab.filter(e=>e.id!==entry.id)
      sidebar()
      book()
    })
    $('entries').append(el)
  })
}
$('book').onclick=book
function score(target,actual){
  const words=t=>t.toLowerCase().replaceAll('’',"'").match(/[a-z0-9']+/g)||[]
  const a=words(target), b=words(actual)
  const matrix=Array.from({length:a.length+1},()=>new Uint16Array(b.length+1))
  for(let i=1;i<=a.length;i++) for(let j=1;j<=b.length;j++)
    matrix[i][j]=a[i-1]===b[j-1]?matrix[i-1][j-1]+1:Math.max(matrix[i-1][j],matrix[i][j-1])
  let i=a.length,j=b.length
  const diff=[]
  const percent=Math.round(100*matrix[i][j]/Math.max(i,j,1))
  while(i||j){
    if(i&&j&&a[i-1]===b[j-1]){ diff.unshift('<span class="good">'+a[--i]+'</span>'); j-- }
    else if(i&&(!j||matrix[i-1][j]>=matrix[i][j-1])) diff.unshift('<b class="bad">'+a[--i]+'</b>')
    else diff.unshift('<del class="bad">'+b[--j]+'</del>')
  }
  return '<h3>'+percent+'% word match</h3>'+diff.join(' ')+muted('Red = missed · Struck through = extra. This measures transcript overlap, not pronunciation.')
}
function shadow(text){
  stop()
  modal('Shadowing practice',card(esc(text))+row('<button id="sample">Listen</button><button class="primary" id="repeat">Record repetition</button>')+
    '<div id="result"></div>')
  $('sample').onclick=()=>{replay(text);$('repeat').textContent='Record repetition'}
  $('repeat').onclick=()=>{
    if(voice.listening){ voice.finish();$('repeat').textContent='Processing…';return }
    $('repeat').textContent='Finish'
    listen(false,actual=>{
      if(!$('result')) return
      $('result').innerHTML=score(text,actual)
      $('repeat').textContent='Try again'
    })
  }
  $('modal').addEventListener('close',stop,{once:true})
}
async function suggestions(kind,text=''){
  const target=$('results')
  target.innerHTML=muted('Preparing suggestions…')
  const result=await coach(kind,{text})
  target.innerHTML=muted(result.note||'')
  result.items.forEach((line,i)=>{
    const el=document.createElement('div')
    el.className='card'
    el.innerHTML='<b>'+(kind==='hint'?['Simple','Natural','Detailed'][i]:'Option '+(i+1))+'</b><p>'+esc(line)+'</p>'
    tools(el,line)
    button(el,'Use reply',()=>{$('draft').value=line;grow();close();$('draft').focus()})
    target.append(el)
  })
}
$('hint').onclick=()=>{
  modal('Stuck? Try a reply','<div id="results"></div>')
  suggestions('hint')
}
$('express').onclick=()=>{
  modal('How to say it in English',field('idea','中文或关键词 · Chinese or rough English')+primary('Find two ways to say it')+'<div id="results"></div>')
  $('apply').onclick=()=>val('idea')&&suggestions('express',val('idea'))
}
$('review').onclick=async()=>{
  stop()
  modal('Session review','<div id="report">Reviewing your turns…</div>')
  const report=$('report')
  const r=await coach('review')
  const stats=r.turns+' speaking turn'+(r.turns===1?'':'s')+' · '+r.words+(r.words===1?' word':' words')
  const lines=['# '+current.title,stats,'## Strengths',r.strengths,'## Native upgrades']
  report.innerHTML=card('<b>'+stats+'</b>')+'<h3>Strengths</h3><p>'+esc(r.strengths)+'</p><h3>Native upgrades</h3>'
  for (const item of r.upgrades||[]){
    const el=document.createElement('div')
    el.className='card'
    el.innerHTML=muted('You · '+item.original)+'<b>'+esc(item.upgrade)+'</b><br>'
    tools(el,item.upgrade,item.original)
    report.append(el)
    lines.push('> '+item.original,item.upgrade)
  }
  lines.push('## Expressions')
  report.insertAdjacentHTML('beforeend','<h3>Expressions</h3>')
  for(const item of r.expressions||[]){
    const el=document.createElement('div')
    el.className='card'
    el.textContent=item
    tools(el,item)
    report.append(el)
    lines.push('- '+item)
  }
  button(report,'Export Markdown',()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([lines.join('\n\n')],{type:'text/markdown'}))
    a.download='VocaFlow-review.md'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  },'','primary wide')
}

const presets=[
  ['OpenAI','https://api.openai.com/v1','gpt-4o-mini'],
  ['DeepSeek','https://api.deepseek.com/v1','deepseek-chat'],
  ['OpenRouter','https://openrouter.ai/api/v1','openai/gpt-4o-mini'],
  ['SiliconFlow (硅基流动)','https://api.siliconflow.cn/v1',''],
  ['Aliyun DashScope / Qwen','https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus'],
  ['Groq','https://api.groq.com/openai/v1',''],
  ['Anthropic Claude','https://api.anthropic.com','claude-3-7-sonnet-latest','anthropic'],
  ['Google Gemini','https://generativelanguage.googleapis.com','gemini-2.5-flash','gemini'],
  ['Ollama (Local)','http://127.0.0.1:11434/v1','llama3.2'],
  ['LM Studio (Local)','http://127.0.0.1:1234/v1',''],
  ['Custom endpoint','','']
]
function provider(p={}){
  const editing=!!p.id
  modal(editing?'Edit provider':'Add provider',
    (editing?'':select('preset','Quick preset',presets.map(([name],i)=>[i,name]),0))+
    grid(field('pname','Profile name',p.name)+select('protocol','Protocol',
      ['openai-chat','openai-responses','anthropic','gemini'],p.protocol))+
    field('base','Base URL',p.base_url)+
    field('key','API key · optional','','password',p.hasKey?'placeholder="••••••••  Saved · type to replace"':'')+
    (p.hasKey?check('clearKey','Remove saved key',false):'')+
    '<details><summary>Custom headers JSON</summary><textarea id="headers" placeholder="'+
    (p.hasHeaders?'Saved · enter JSON to replace, {} to clear':'{}')+'"></textarea></details>'+
    field('pmodel','Default model ID',p.model,'text','list="modelList"')+'<datalist id="modelList"></datalist>'+
    row('<button class="outline" id="fetch">Fetch models</button><button class="outline" id="test">Test connection</button>')+
    '<p id="notice" class="muted" role="status"></p>'+
    primary('Save and use for conversation')+row('<button id="saveOnly">Save profile only</button>'+
      (editing?'<button id="deleteProfile" class="danger">Delete</button>':'')+'<button id="back">Back</button>')+
    muted('Keys and headers are stored locally in SQLite. Only connect to endpoints you trust.'))
  if(!editing){
    $('preset').onchange=()=>{
      const [name,url,model,protocol='openai-chat']=presets[val('preset')]
      $('pname').value=name
      $('base').value=url
      $('protocol').value=protocol
      $('pmodel').value=model
      $('key').value=$('headers').value=$('notice').textContent=''
      $('modelList').replaceChildren()
    }
    $('preset').onchange()
  }
  function values(){
    const payload={name:val('pname'),id:p.id,protocol:val('protocol'),base_url:val('base'),model:val('pmodel')}
    if($('clearKey')?.checked) payload.key=''
    else if(val('key')) payload.key=val('key')
    if(val('headers')) {
      try{payload.headers=JSON.parse(val('headers'))}catch{throw Error('Enter valid JSON headers.')}
    }
    return payload
  }
  for(const [id,path] of [['fetch','models'],['test','test']]){
    $(id).onclick=async e=>{
      const btn=e.currentTarget, note=$('notice'), list=$('modelList')
      btn.disabled=true
      note.textContent='Connecting…'
      try{
        const result=await api('providers/'+path,values())
        if(result.models){
          list.replaceChildren(...result.models.map(m=>new Option(m,m)))
          note.textContent=result.models.length+' models. Clear the model field to browse suggestions.'
          if(list.isConnected) $('pmodel').focus()
        }else note.textContent=result.ms+' ms · '+result.preview
      }catch(err){note.textContent=err.message}
      finally{btn.disabled=false}
    }
  }
  async function save(use){
    const saved=await api('providers',values())
    if(use) await api('settings',{provider:saved.id,model:saved.model})
    await refresh()
    render()
    settings()
  }
  $('apply').onclick=()=>save(true)
  $('saveOnly').onclick=()=>save(false)
  $('back').onclick=settings
  if(editing) $('deleteProfile').onclick=async()=>{
    if(!confirm('Delete this local profile and credentials?')) return
    await api('delete',{kind:'providers',id:p.id})
    await refresh()
    settings()
  }
}
function settings(){
  stop()
  const all=data.providers.map(p=>[p.id,p.name])
  const real=[['','Choose provider'],...all.slice(1)]
  const engines=[['browser','Browser · Web Speech'],['api','Audio transcriptions API']]
  const output=[['browser','Browser · SpeechSynthesis'],['api','Speech API']]
  if(data.capabilities.edge) output.push(['edge','Edge Neural TTS'])
  modal('Model Studio',
    '<h4>Provider profiles</h4><div class="row" id="profiles"></div>'+
    grid(select('provider','Conversation model',all,s.provider)+field('model','Model ID',s.model))+
    field('temperature','Temperature',s.temperature,'number','min="0" max="2" step="0.1"')+
    grid(select('coach','Coach & review',[['','Same as conversation'],...all],s.coach)+field('coachModel','Coach model ID',s.coachModel))+
    check('feedback','Auto micro-feedback per turn',s.feedback)+
    '<h4>Speech to text</h4>'+select('stt','Recognition engine',engines,s.stt)+
    '<div id="sttFields">'+grid(select('sttProvider','Provider',real,s.sttProvider)+field('sttModel','Transcription model',s.sttModel))+'</div>'+
    '<h4>Text to speech</h4>'+select('tts','Playback engine',output,s.tts)+
    '<div id="ttsFields">'+grid(select('ttsProvider','Provider',real,s.ttsProvider)+field('ttsModel','Speech model',s.ttsModel))+
    field('voiceId','Voice ID',s.voiceId)+'</div><div id="voiceField"></div>'+
    grid(select('accent','English accent',[['US','US'],['GB','UK'],['AU','AU']],s.accent)+
      field('speed','Speed · 0.75–1.4×',s.speed,'number','min=".75" max="1.4" step=".05"'))+
    '<h4>Network</h4>'+select('proxy','HTTP proxy',[['auto','Auto · Environment / Windows system'],
      ['direct','Direct'],['custom','Custom HTTP proxy']],s.proxy)+
    field('proxyUrl','Proxy URL',s.proxyUrl)+muted('Local and private network addresses always connect directly.')+
    primary('Save settings'))
  button($('profiles'),'Add provider',()=>provider(),'plus','primary')
  data.providers.slice(1).forEach(p=>button($('profiles'),p.name,()=>provider(p),'sliders','outline'))
  function populate(){
    if(!$('voiceField')) return
    const selected=$('voice')?.value||s.voice
    $('voiceField').innerHTML=select('voice','Browser voice',[['','Auto · prefer natural voices'],
      ...voices().map(v=>[v.name,v.name])],selected)
  }
  populate()
  window.speechSynthesis?.addEventListener('voiceschanged',populate,{once:true})
  function show(){
    $('sttFields').hidden=val('stt')!=='api'
    $('ttsFields').hidden=val('tts')!=='api'
    $('voiceField').hidden=val('tts')!=='browser'
    $('proxyUrl').parentNode.hidden=val('proxy')!=='custom'
    $('coachModel').disabled=!val('coach')
    $('model').disabled=val('provider')==='demo'
  }
  for(const name of ['provider','coach','stt','tts','proxy']) $(name).onchange=()=>{
    if(name==='provider'||name==='coach'){
      const p=data.providers.find(p=>p.id===val(name))
      $(name==='provider'?'model':'coachModel').value=p?.model||''
    }
    show()
  }
  show()
  $('apply').onclick=async()=>{
    if(!['temperature','speed'].every(id=>$(id).reportValidity()&&val(id))) return toast('Check temperature and speed.')
    const patch={feedback:$('feedback').checked,temperature:+val('temperature'),speed:+val('speed')}
    for(const key of ['provider','model','coach','coachModel','stt','sttProvider','sttModel','tts',
      'ttsProvider','ttsModel','voiceId','voice','accent','proxy','proxyUrl']) patch[key]=val(key)
    s=await api('settings',patch)
    close()
    render()
    toast('Model settings saved')
  }
}
$('settings').onclick=$('connect').onclick=settings
$('options').onclick=()=>{
  stop()
  modal('Call settings',select('hands','Microphone',[['manual','Manual · tap or hold Space'],['hands','Hands-free continuous call']],s.hands?'hands':'manual')+
    select('pause','Silence before sending',[[1.2,'1.2 seconds'],[2,'2.0 seconds'],[3,'3.0 seconds']],s.pause)+
    select('captions','Subtitles',['Full English','Blind listening','Bilingual'],s.captions)+
    check('autoplay','Speak partner replies',s.autoplay)+
    muted('In hands-free mode the microphone stays on for interruption. Use headphones to prevent echo. Tap Stop to end the call.')+
    primary('Apply')+'<button class="wide" id="models">Models & speech engines</button>')
  $('models').onclick=settings
  $('apply').onclick=async()=>{
    s=await api('settings',{hands:val('hands')==='hands',pause:+val('pause'),captions:val('captions'),autoplay:$('autoplay').checked})
    close()
    render()
  }
}
$('sound').onclick=async()=>{
  if(voice.playing) stop()
  s=await api('settings',{autoplay:!s.autoplay})
  $('sound').innerHTML=icon(s.autoplay?'sound':'mute')
  $('sound').title=s.autoplay?'Mute partner':'Enable spoken replies'
}
await refresh()
await home()
