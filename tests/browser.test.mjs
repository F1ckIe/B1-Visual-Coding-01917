// Run from the case root with Node 22 and a locally installed Chromium-based Edge.
// Only the temporary loopback server and this test's isolated profile are used.
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {readFileSync,writeFileSync,mkdtempSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'

const folder=mkdtempSync(join(tmpdir(),'tide-entry-'))
const profile=join(folder,'profile')
console.log('Evidence',folder)
const requested=[],faults=[],external=[],missing=[]
let mode='normal',telemetryRequests=0
const server=createServer((req,res)=>{
  const path=req.url==='/reference/'?'reference/index.html':req.url.slice(1)
  if(!/^(reference\/(index\.html|styles\/[a-z]+\.css|src\/[a-z]+\.mjs)|assets\/fixtures\/(telemetry|events)\.json)$/.test(path)||!existsSync(path)){
    missing.push(path)
    res.writeHead(404).end()
    return
  }
  requested.push(path)
  const mime={html:'text/html',css:'text/css',mjs:'text/javascript',json:'application/json'}
  res.setHeader('Content-Type',mime[path.split('.').at(-1)]+'; charset=utf-8')
  res.setHeader('Cache-Control','no-store')
  const bytes=readFileSync(path)
  if(path.endsWith('telemetry.json')){
    telemetryRequests++
    if(mode==='slow')return setTimeout(()=>res.end(bytes),900)
    if(mode==='delayed-bad')return setTimeout(()=>res.end('{'),700)
    if(mode==='broken')return res.end('{')
    if(mode==='offline')return res.writeHead(503).end()
    if(mode==='short'){
      const partial=JSON.parse(bytes)
      partial.rows.pop()
      return res.end(JSON.stringify(partial))
    }
  }
  res.end(bytes)
})
// --python uses a separately started loopback Python server. No Node file serving or fault injection.
const python=process.argv[2]==='--python'
if(!python)await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
const origin='http://127.0.0.1:'+(python?8000:server.address().port)
const browser=spawn(process.argv[python?3:2]||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
  '--headless=new','--disable-background-networking','--disable-sync','--no-first-run',
  '--disable-gpu','--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0','--hide-scrollbars','about:blank'
],{windowsHide:true,stdio:'ignore'})
let socket,id=0,checks=0
const pending=new Map()
function check(value,name){assert.ok(value,name);checks++}
async function waitFor(fn,label){
  for(let i=0;i<150;i++){if(await fn())return;await delay(60)}
  throw Error('Timeout: '+label)
}
function send(method,params={}){
  return new Promise((ok,fail)=>{
    const key=++id
    const timer=setTimeout(()=>fail(Error(method+' timed out')),12000)
    pending.set(key,msg=>{clearTimeout(timer);msg.error?fail(Error(msg.error.message)):ok(msg.result)})
    socket.send(JSON.stringify({id:key,method,params}))
  })
}
async function evaluate(expression){
  const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
  if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text)
  return r.result.value
}
const query=s=>'document.querySelector('+JSON.stringify(s)+')'
const value=s=>evaluate(query(s)+'.value')
const text=s=>evaluate(query(s)+'.textContent')
const click=s=>evaluate(query(s)+'.click()')
const focus=s=>evaluate(query(s)+'.focus()')
const focused=s=>evaluate('document.activeElement==='+query(s))
const change=(s,v,event='change')=>evaluate('(()=>{const e='+query(s)+';e.value='+JSON.stringify(v)+';e.dispatchEvent(new Event("'+event+'",{bubbles:true}))})()')
const seek=n=>change('#seek',String(n),'input')
const hidden=s=>evaluate(query(s)+'.hidden')
const cards=()=>evaluate('Array.from(document.querySelectorAll(".metric dd:first-of-type"),e=>e.textContent).join("/")')
async function key(key,code,modifiers=0){
  for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,key,windowsVirtualKeyCode:code,modifiers,
    text:type==='keyDown'?(code===13?'\r':code===32?' ':''):''})
}
async function viewport(width,height){
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false})
  await delay(100)
  const dims=await evaluate('[innerWidth,innerHeight,document.documentElement.scrollWidth]')
  check(dims[0]===width&&dims[1]===height&&dims[2]<=width+1,'viewport '+dims)
}
async function layout(label,ticks){
  const result=await evaluate(`(()=>{
    const all=s=>[...document.querySelectorAll(s)]
    const shown=e=>e.getClientRects().length&&getComputedStyle(e).visibility==='visible'
    const luminance=c=>{
      const [r,g,b]=c.match(/[0-9.]+/g).slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
      return .2126*r+.7152*g+.0722*b
    }
    function contrast(c,e){
      while(e&&getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)')e=e.parentElement
      const a=luminance(c),b=luminance(getComputedStyle(e).backgroundColor)
      return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
    }
    const controls=all('button,input,select').filter(shown)
    const text=all('body *').filter(e=>shown(e)&&!e.matches('.sr,.skip,option,title,script')&&
      (e.matches('select,input:not([type=range])')||[...e.childNodes].some(n=>n.nodeType===3&&n.data.trim())))
    const ratios=text.map(e=>contrast(getComputedStyle(e)[e.matches('svg text')?'fill':'color'],e))
    const boundaries=controls.filter(e=>!e.matches('[type=range],.segments button:not([aria-pressed=true])'))
      .map(e=>contrast(getComputedStyle(e).borderTopColor,e.parentElement))
    for(const e of all('.plot .requests,.plot .errors,.plot .series,.plot line[stroke-dasharray],.metric svg').filter(shown))
      boundaries.push(contrast(getComputedStyle(e)[e.matches('rect')?'fill':'stroke'],e))
    const cols=s=>new Set(all(s+' > *').map(e=>e.getBoundingClientRect().left)).size
    const sizes=controls.map(e=>Math.min(e.getBoundingClientRect().width,e.getBoundingClientRect().height))
    return {width:innerWidth,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
      cols:['.metrics','.charts','.records'].map(cols),controls:sizes.length,minSize:Math.min(...sizes),
      text:text.length,minFont:Math.min(...text.map(e=>parseFloat(getComputedStyle(e).fontSize))),
      textRatio:Math.min(...ratios),nonText:boundaries.length,edgeRatio:Math.min(...boundaries),
      ticks:all('.plot').map(e=>e.querySelectorAll('.tick').length),
      zero:all('.plot').every(p=>[...p.querySelectorAll('text')].some(e=>e.textContent==='0'))}
  })()`)
  console.log(label,JSON.stringify(result))
  check(result.overflow<=1&&result.minSize>=44&&result.minFont>=14,label+' sizes')
  check(result.textRatio>=4.5&&result.edgeRatio>=3,label+' contrast')
  check(result.cols.join() === (result.width===390?'2,1,1':'4,2,2'),label+' columns')
  check(result.zero&&result.ticks.every(n=>ticks.includes(n)),label+' ticks')
}
async function shot(name){
  const {cssContentSize:size}=await send('Page.getLayoutMetrics')
  const result=await send('Page.captureScreenshot',{captureBeyondViewport:true,clip:{x:0,y:0,width:size.width,height:size.height,scale:1}})
  writeFileSync(join(folder,name+'.png'),Buffer.from(result.data,'base64'))
  console.log(name,size.width,size.height)
}
async function open(){
  await send('Page.navigate',{url:origin+'/reference/'})
  await waitFor(()=>evaluate('document.readyState==="complete" && !!document.querySelector("#filters")'),'document')
}
const ready=()=>waitFor(()=>evaluate('!document.querySelector("#filters")?.disabled && document.querySelector("#card-requests")?.textContent==="28,514"'),'dashboard')

try{
  const portFile=join(profile,'DevToolsActivePort')
  await waitFor(()=>existsSync(portFile),'temporary Edge profile')
  const port=Number(readFileSync(portFile,'utf8').split('\n')[0])
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
  const page=pages.find(p=>p.type==='page'&&p.url==='about:blank')
  socket=new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail})
  socket.onmessage=({data})=>{
    const msg=JSON.parse(data),p=msg.params
    if(msg.id){pending.get(msg.id)?.(msg);pending.delete(msg.id);return}
    if(msg.method==='Runtime.exceptionThrown'||(msg.method==='Runtime.consoleAPICalled'&&p.type==='error'))faults.push(msg.method)
    if(msg.method==='Log.entryAdded'&&p.entry.level==='error')faults.push(p.entry.text)
    if(python&&msg.method==='Network.responseReceived'&&p.response.url.startsWith(origin+'/')){
      const path=p.response.url.slice(origin.length)
      requested.push(path)
      if(path==='/assets/fixtures/telemetry.json')telemetryRequests++
      if(p.response.status!==200)missing.push([path,p.response.status])
      if(!Object.entries(p.response.headers).some(([k,v])=>k.toLowerCase()==='server'&&v.includes('SimpleHTTP/')&&v.includes('Python/')))faults.push('Unexpected HTTP server')
    }
    if(msg.method==='Network.requestWillBeSent'&&!p.request.url.startsWith(origin+'/')&&!p.request.url.startsWith('data:'))external.push(p.request.url)
  }
  for(const domain of ['Page','Runtime','Network','Log'])await send(domain+'.enable')
  console.log((await send('Browser.getVersion')).product)
  await viewport(1280,844)
  mode='slow'
  await open()
  if(!python)check(await evaluate('document.querySelector("#filters").disabled && !document.querySelector("#loading").hidden'),'loading')
  mode='normal'
  await ready()
  check(await cards()==='28,514/0.66%/293/0'&&(await text('#note-errorRatePct')).includes('187'),'default')
  await layout('desktop24',[6,7,8])
  await shot('desktop')
  for(const width of [320,768,390])await viewport(width,844)
  await layout('mobile24',[4])
  await shot('mobile')
  await send('Emulation.setTouchEmulationEnabled',{enabled:true})
  const touch=await evaluate('(()=>{const p=document.querySelector("#volume-plot");p.scrollIntoView({block:"center"});const r=p.getBoundingClientRect();return {x:r.left+48,y:r.top+40}})()')
  await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[touch]})
  await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await delay(150)
  check((await text('#volume-reading')).includes('00:15'),'touch inspection')
  await send('Emulation.setTouchEmulationEnabled',{enabled:false})
  await click('[data-event]')
  check(await focused('#close-detail')&&!await hidden('#detail'),'mobile detail')
  await key('Escape',27)
  check(await focused('[data-event]'),'focus returned')
  await change('#environment','production')
  await change('#service','notification')
  check(await cards()==='—/—/—/0'&&!await hidden('#empty'),'no match')
  await shot('empty')
  await click('#empty-reset')
  await change('#environment','production')
  await change('#service','billing')
  await click('[data-hours="6"]')
  check(await evaluate('document.querySelectorAll("#services li").length===1&&document.querySelectorAll(".requests").length===24'),'billing 6h')
  await click('#reset-filters')
  await change('#service','notification')
  await click('[data-hours="1"]')
  await seek(69)
  check(await text('#card-activeAlerts')==='1','17:15')
  await seek(70)
  check((await text('#services')).includes('本桶无观测')&&(await text('#services')).includes('17:15')&&await text('#card-activeAlerts')==='1','17:30')
  check((await text('#latency-reading')).includes('暂无观测')&&(await text('#volume-reading')).includes('0 次'),'zero bucket')
  await click('[data-kind="alert"]')
  await click('[data-event]')
  check((await text('#detail-fields')).includes('863 ms'),'critical details')
  await shot('severe')
  await click('#toggle-thresholds')
  await layout('mobile1-expanded',[4])
  await click('#cancel-thresholds')
  await seek(71)
  check(await text('#card-activeAlerts')==='0'&&(await text('#timeline')).includes('恢复'),'17:45')
  await click('#close-detail')
  await click('#reset-filters')
  await viewport(1280,900)
  await change('#environment','production')
  await click('[data-hours="1"]')
  await seek(20)
  check(await value('#service')==='all'&&await evaluate('document.querySelectorAll("#services li").length===2'),'production all')
  console.log('production 05:00',await cards())
  const unchanged=await cards()
  await click('[data-kind="business"]')
  check(await cards()===unchanged&&await evaluate('Array.from(document.querySelectorAll("[data-event]"),e=>e.dataset.event).join() === "evt-gateway-check,evt-gateway-config"'),'business only')
  await click('[data-event]')
  await click('[data-kind="alert"]')
  check(await hidden('#detail')&&await focused('[data-kind="alert"]')&&(await text('#notice')).includes('关闭'),'automatic close and focus')
  await click('[data-kind="all"]')
  await change('#service','api-gateway')
  await click('[data-hours="1"]')
  await seek(20)
  check(await text('#card-requests')==='400'&&(await text('#timeline')).includes('05:00')&&!(await text('#timeline')).includes('04:00'),'UTC boundary')
  await layout('desktop1',[4])
  for(const [slot,label,status] of [[17,'触发','警告'],[19,'升级','严重'],[21,'降级','警告'],[22,'恢复','健康']]){
    await seek(slot)
    const newest=await text('#timeline li:first-child')
    console.log('gateway',await text('#cursor'),newest)
    check(newest.includes(label)&&newest.includes(status)&&(await text('#services')).includes(status),'gateway step '+slot)
  }
  await seek(20)
  await focus('#volume-bucket')
  await key('ArrowLeft',37)
  check((await text('#volume-reading')).includes('04:45')&&await evaluate('!!document.querySelector("#volume-plot .marker")'),'chart left')
  await seek(17)
  await click('[data-kind="alert"]')
  await click('[data-event]')
  check((await text('#detail-fields')).includes('3.00%'),'trigger detail')
  await click('#toggle-thresholds')
  await change('#errorWarningPct','4.5','input')
  await change('#p95CriticalMs','450','input')
  await click('#thresholds [type=submit]')
  check(await evaluate('document.querySelector("#p95CriticalMs").ariaInvalid==="true"')&&await text('#card-activeAlerts')==='1','atomic rejection')
  await layout('desktop1-expanded',[4])
  await shot('threshold')
  await click('#cancel-thresholds')
  await click('#toggle-thresholds')
  check(await value('#p95CriticalMs')==='700'&&await value('#errorWarningPct')==='2','discard')
  await change('#errorWarningPct','4.5','input')
  await click('#thresholds [type=submit]')
  check(await hidden('#detail')&&(await text('#notice')).includes('关闭')&&await text('#card-activeAlerts')==='0','invalidated')
  await click('#reset-filters')
  check(await value('#seek')==='17'&&await text('#card-activeAlerts')==='0','reset preserves threshold')
  await click('#toggle-thresholds')
  await click('#reset-thresholds')
  check(await text('#card-activeAlerts')==='1','defaults')
  await focus('#environment')
  await key('Tab',9)
  check(await focused('#service'),'Tab')
  await key('Tab',9,8)
  check(await focused('#environment'),'Shift Tab')
  await focus('#toggle-thresholds')
  await key('Enter',13)
  check(await focused('#errorWarningPct'),'Enter')
  await key('Escape',27)
  check(await hidden('#thresholds'),'Escape')
  await focus('#rewind')
  await key(' ',32)
  check(await value('#seek')==='0'&&await cards()==='—/—/—/0','Space rewind')
  await seek(1)
  check(await evaluate('!!document.querySelector("#latency-plot circle")&&!/NaN|undefined/.test(document.querySelector("#results").innerHTML)'),'single point')
  await seek(96)
  const before=telemetryRequests
  await click('#play')
  check(await value('#seek')==='0','replay from end')
  await change('#speed','2')
  await change('#speed','4')
  await click('#toggle-thresholds')
  await change('#errorWarningPct','3.21','input')
  await waitFor(async()=>Number(await value('#seek'))>=1,'tick')
  await click('#play')
  const frozen=await value('#seek')
  await delay(480)
  check(frozen==='1'&&await value('#seek')===frozen&&await value('#errorWarningPct')==='3.21','single tick, pause and draft')
  await click('#cancel-thresholds')
  await click('#play')
  await seek(95)
  await delay(300)
  check(await value('#seek')==='95','drag stops timer')
  await click('#play')
  await delay(450)
  check(await value('#seek')==='96'&&(await text('#play')).includes('播放')&&before===telemetryRequests,'end')
  const max=await evaluate(`(()=>{
    let max=0
    const e=document.querySelector('#environment')
    for(let i=0;i<20;i++){
      const t=performance.now()
      e.value=i%2?'staging':'production'
      e.dispatchEvent(new Event('change',{bubbles:true}))
      document.body.getBoundingClientRect()
      max=Math.max(max,performance.now()-t)
    }
    return max
  })()`)
  console.log('20 filter changes max synchronous render+layout ms',max)
  await send('Page.reload',{ignoreCache:true})
  await waitFor(()=>telemetryRequests>before,'reload request')
  await ready()
  check(await value('#environment')==='all'&&await value('#speed')==='1','reload')
  console.log('normal phase',checks,'checks',requested.length,'requests',faults,external,missing)
  assert.deepEqual([faults,external,missing],[[],[],[]])
  if(python){
    const unique=[...new Set(requested)]
    console.log('SimpleHTTP Python 200',unique.join(' '))
    check(unique.length===16&&telemetryRequests===2,'16 Python resources and reload')
    console.log('PASS',checks,'Python normal checks, external 0, 404 0')
  }else{
  mode='broken'
  await open()
  await waitFor(async()=>!await hidden('#load-error'),'malformed JSON')
  check(await evaluate('document.querySelector("#filters").disabled')&&!(await text('#error-message')).includes('/'),'safe error')
  for(const fault of ['short','offline']){
    mode=fault
    await click('#retry')
    await waitFor(async()=>!await hidden('#load-error'),fault)
    check((await text('#error-message')).includes(fault==='short'?'校验':'读取'),fault)
  }
  mode='delayed-bad'
  const old=telemetryRequests
  await click('#retry')
  await waitFor(()=>telemetryRequests>old,'slow retry')
  check(await evaluate('document.querySelector("#retry").disabled'),'retry locked')
  mode='normal'
  // Simulate a second event already queued before the button became disabled.
  await evaluate('document.querySelector("#retry").dispatchEvent(new Event("click"))')
  await ready()
  await delay(850)
  check(await hidden('#load-error')&&await cards()==='28,514/0.66%/293/0','recovered')
  console.log('fault phase (one intentional HTTP 503)',faults)
  assert.ok(faults.every(x=>x.includes('503')))
  assert.deepEqual([external,missing],[[],[]])
  console.log('PASS',checks,'checks, external 0, 404 0')
  }
}finally{
  if(socket?.readyState===1){
    socket.send(JSON.stringify({id:++id,method:'Browser.close'}))
    socket.close()
  }else browser.kill()
  if(!python){
    server.close()
    server.closeAllConnections()
  }
}
