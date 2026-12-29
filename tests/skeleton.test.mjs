// Run from the case directory with node tests/skeleton.test.mjs <Edge executable>.
// S4a checks only. No application code or live data is injected.
import {createServer} from 'node:http'
import {readFileSync,mkdtempSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'

const folder=mkdtempSync(join(tmpdir(),'tide-s4a-'))
const edge=process.argv[2]||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const files=new Map([['/reference/','index.html'],...['base','layout','components'].map(n=>['/reference/styles/'+n+'.css','styles/'+n+'.css'])])
const root=resolve('reference')
const reports=[]
const server=createServer((req,res)=>{
  const url=req.url
  if(url==='/report'&&req.method==='POST'){
    let text=''
    req.on('data',chunk=>text+=chunk)
    req.on('end',()=>{reports.push(JSON.parse(text));res.end('ok')})
    return
  }
  if(files.has(url)){
    res.setHeader('Content-Type',url.endsWith('.css')?'text/css':'text/html; charset=utf-8')
    res.end(readFileSync(join(root,files.get(url)),'utf8').replace('<script type="module" src="src/app.mjs"></script>',''))
    return
  }
  if(url!=='/'){res.writeHead(404).end();return}
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(`<!doctype html><style>body{margin:0;display:flex;background:#222;gap:8px}iframe{border:none;flex:none}</style>
  <iframe width="1280" height="844" src="/reference/"></iframe>
  <iframe width="390" height="844" src="/reference/"></iframe>
  <script>
  onload=()=>{
    const result=[...document.querySelectorAll('iframe')].map(frame=>{
      const d=frame.contentDocument, q=s=>d.querySelector(s), list=s=>[...d.querySelectorAll(s)]
      const size=e=>e.getBoundingClientRect()
      const shown=e=>size(e).height>0
      const controls=()=>list('button,input,select').filter(shown)
      const columns=s=>new Set(list(s+' > *').map(e=>size(e).left)).size
      const overflow=()=>d.documentElement.scrollWidth-d.documentElement.clientWidth
      const initial={width:frame.contentWindow.innerWidth,height:frame.contentWindow.innerHeight,
        overflow:overflow(),disabled:controls().every(e=>e.matches(':disabled')),
        cards:columns('.metrics'),charts:columns('.charts'),records:columns('.records'),
        unique:new Set(list('[id]').map(e=>e.id)).size===list('[id]').length,
        values:list('.metric dd[id^=card-]').map(e=>e.textContent)}
      for(const id of ['thresholds','detail','load-error','empty'])q('#'+id).hidden=false
      q('#detail-fields').innerHTML='<dt>事件编号</dt><dd>api-gateway|2026-12-20T04:15:00Z|trigger</dd>'
      list('.error').forEach(e=>e.textContent='请检查阈值范围')
      const expanded={overflow:overflow(),small:controls().filter(e=>size(e).width<44||size(e).height<44).map(e=>e.id||e.textContent),
        labels:list('input,select').every(e=>e.labels.length||e.hasAttribute('aria-label')),
        fields:list('#threshold-fields input').filter(shown).length,
        detail:shown(q('#detail')),minText:Math.min(...list('button,p,label,dd,dt,span').filter(shown).map(e=>parseFloat(getComputedStyle(e).fontSize)))}
      for(const id of ['thresholds','detail','load-error','empty'])q('#'+id).hidden=true
      return {initial,expanded}
    })
    fetch('/report',{method:'POST',body:JSON.stringify(result)})
  }
  </script>`)
})
await new Promise(done=>server.listen(0,'127.0.0.1',done))
const image=join(folder,'loading.png')
try{
  const {stderr}=await promisify(execFile)(edge,['--headless=new','--no-first-run','--disable-background-networking',
    '--disable-sync','--disable-gpu','--user-data-dir='+join(folder,'profile'),'--hide-scrollbars',
    '--window-size=1678,844','--force-device-scale-factor=1','--virtual-time-budget=2500',
    '--screenshot='+image,'http://127.0.0.1:'+server.address().port+'/'],{windowsHide:true,timeout:25000})
  console.log('Edge stderr lines',stderr.trim().split('\n').length)
  console.log('Screenshot',image,statSync(image).size,'bytes')
  console.log(JSON.stringify(reports))
  assert.equal(reports.length,1)
  for(const [i,{initial:a,expanded:b}] of reports[0].entries()){
    assert.equal(a.width,i?390:1280)
    assert.equal(a.height,844)
    assert.deepEqual([a.cards,a.charts,a.records],i?[2,1,1]:[4,2,2])
    assert.ok(a.unique&&a.disabled&&a.overflow<=1)
    assert.deepEqual(a.values,Array(4).fill('—'))
    assert.deepEqual(b.small,[])
    assert.ok(b.labels&&b.fields===4&&b.detail&&b.overflow<=1&&b.minText>=14)
  }
}finally{
  server.close()
  server.closeAllConnections()
}
