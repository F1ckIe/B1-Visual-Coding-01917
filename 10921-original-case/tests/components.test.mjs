// Edge component harness. The shipped HTML stays untouched.
import {readFileSync,mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import {normalizeDataset} from '../reference/src/data.mjs'
import {initialState} from '../reference/src/state.mjs'
import {selectViewModel} from '../reference/src/selectors.mjs'
const read=name=>JSON.parse(readFileSync('assets/fixtures/'+name+'.json'))
const data=normalizeDataset(read('telemetry'),read('events'))
const base=initialState(data.meta)
const vm=(i,fields={})=>selectViewModel(data,{...base,cursorMs:Date.UTC(2026,11,20,0,i*15),...fields})
const gateway=vm(20,{service:'api-gateway',windowHours:1})
const notification={service:'notification',windowHours:1}
const models={day:vm(96),gateway,detail:vm(20,{service:'api-gateway',windowHours:1,selectedEventId:gateway.timeline[1].event_id}),
 stale:vm(70,notification),gap:vm(71,notification),start:vm(0),none:vm(96,{...notification,environment:'production'}),
 zero:selectViewModel({...data,rows:data.rows.filter(r=>!r.request_count)},{...base,...notification,cursorMs:Date.UTC(2026,11,20,17,30)})}
const dir=mkdtempSync(join(tmpdir(),'tide-components-'))
const files=['styles/base.css','styles/layout.css','styles/components.css','src/charts.mjs','src/views.mjs']
const results=[]
const server=createServer((req,res)=>{
  const url=req.url
  if(url==='/report'){
    let body=''
    req.on('data',x=>body+=x)
    req.on('end',()=>{results.push(JSON.parse(body));res.end('ok')})
    return
  }
  if(url==='/models'){res.end(JSON.stringify(models));return}
  if(url==='/reference/'||files.some(f=>url==='/reference/'+f)){
    const file=url==='/reference/'?'reference/index.html':url.slice(1)
    res.setHeader('Content-Type',file.endsWith('html')?'text/html; charset=utf-8':file.endsWith('css')?'text/css':'text/javascript')
    res.end(readFileSync(file,'utf8').replace('<script type="module" src="src/app.mjs"></script>',''))
    return
  }
  if(url!=='/'){res.writeHead(404).end();return}
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(`<!doctype html><style>body{margin:0;display:flex;gap:8px;background:#111}iframe{border:none;flex:none}</style>
  <iframe src="/reference/" width="1280" height="844"></iframe>
  <iframe src="/reference/" width="390" height="844"></iframe>
  <script type="module">
  import {renderDashboard,renderLoadState,bindControls} from '/reference/src/views.mjs'
  const report=x=>fetch('/report',{method:'POST',body:JSON.stringify(x)})
  window.addEventListener('error',e=>report({error:e.message}))
  window.onload=async()=>{
   try{
    const models=await (await fetch('/models')).json()
    for(const frame of document.querySelectorAll('iframe')){
      const d=frame.contentDocument, q=s=>d.querySelector(s), all=s=>[...d.querySelectorAll(s)]
      let checks=0
      function check(ok,msg){if(!ok)throw Error(msg);checks++}
      const widths=[]
      function show(name){
        renderDashboard(d,models[name])
        const diff=d.documentElement.scrollWidth-d.documentElement.clientWidth
        widths.push(diff)
        check(diff<=1,'overflow '+name)
      }
      renderLoadState(d,'ready')
      const cleanup=bindControls(d,a=>{
        if(a.type==='SELECT_EVENT')show('detail')
        if(a.type==='CLOSE_EVENT')show('gateway')
      },{})
      show('day')
      const cards=all('.metric dd:first-of-type').map(e=>e.textContent)
      check(cards.join('|')==='28,514|0.66%|293|0'&&q('#note-errorRatePct').textContent.includes('187'),'cards')
      check(all('#volume-plot .requests').length===96,'96 bars')
      check(all('#timeline li').length===17,'events')
      check(all('#latency-plot .tick').length===(frame.width==='390'?4:7),'ticks')
      const input=q('#volume-bucket')
      input.focus()
      input.value='2'
      input.dispatchEvent(new Event('input',{bubbles:true}))
      check(q('#volume-reading').textContent.includes('00:45'),'keyboard range input')
      const plot=q('#volume-plot'), rect=plot.getBoundingClientRect()
      plot.dispatchEvent(new PointerEvent('click',{clientX:rect.left+48,pointerType:'touch',bubbles:true}))
      check(input.value==='0','tap')
      show('gateway')
      check(d.activeElement===input&&q('#volume-bucket')===input,'stable range')
      check(all('#volume-plot .tick').length===4&&q('#card-requests').textContent==='400','gateway')
      check(all('#timeline li')[1].dataset.key===models.detail.selectedEvent.event_id,'event order')
      const button=all('[data-event]')[1]
      button.focus()
      button.click()
      check(q('#detail-fields').textContent.includes(models.detail.selectedEvent.event_id)&&d.activeElement===q('#close-detail'),'open')
      q('#close-detail').click()
      check(d.activeElement===button&&q('#detail').hidden,'restore')
      show('stale')
      check(q('#services').textContent.includes('本桶无观测')&&q('#services').textContent.includes('17:15')&&q('#card-activeAlerts').textContent==='1','stale')
      show('gap')
      check(q('.series').getAttribute('d').split('M').length===3,'series gap')
      show('zero')
      check(!q('.series')&&q('#card-requests').textContent==='0'&&q('#card-p95Ms').textContent==='—','zero')
      for(const name of ['start','none']){
        show(name)
        check(!q('.plot svg')&&!q('#empty').hidden&&q('#card-requests').textContent==='—',name)
      }
      show('day')
      const item=models.day.timeline.find(e=>e.kind!=='alert')
      const old=item.title
      item.title='<img src=x onerror=alert(1)>'
      show('day')
      check(!q('#timeline img')&&q('#timeline').textContent.includes(item.title),'safe text')
      item.title=old
      show('day')
      check(all('button,input,select').filter(e=>e.offsetHeight).every(e=>e.offsetWidth>=44&&e.offsetHeight>=44),'touch size')
      await report({width:frame.contentWindow.innerWidth,checks,cards,maxOverflow:Math.max(...widths)})
      d.activeElement?.blur()
      frame.height='2250'
      d.documentElement.scrollTop=0
      q('#timeline').scrollTop=0
      cleanup()
    }
   }catch(e){await report({error:e.stack})}
  }
  </script>`)
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const screenshot=join(dir,'components.png')
try{
  await promisify(execFile)(process.argv[2]||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',[
    '--headless=new','--disable-background-networking','--disable-sync','--no-first-run','--disable-gpu',
    '--user-data-dir='+join(dir,'profile'),'--hide-scrollbars','--window-size=1678,2250','--force-device-scale-factor=1',
    '--virtual-time-budget=6500','--screenshot='+screenshot,'http://127.0.0.1:'+server.address().port+'/'
  ],{windowsHide:true,timeout:25000})
  console.log(screenshot)
  console.log(JSON.stringify(results))
  assert.deepEqual(results.map(x=>x.width),[1280,390])
}finally{server.close();server.closeAllConnections()}
