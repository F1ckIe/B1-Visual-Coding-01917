import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {validateDataset,normalizeDataset,loadDataset} from '../reference/src/data.mjs'

const root=fileURLToPath(new URL('../assets/fixtures/',import.meta.url))
const read=name=>JSON.parse(readFileSync(join(root,name+'.json'),'utf8'))
const raw=read('telemetry'), events=read('events'), cases=read('cases')
const fixture={mode:'fixture'}
test('U01 two independent runs and packaged bytes',t=>{
  const dirs=[1,2].map(()=>mkdtempSync(join(tmpdir(),'tide-10921-')))
  t.after(()=>dirs.forEach(dir=>rmSync(dir,{recursive:true,force:true})))
  const run=dir=>execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/generate-fixtures.mjs',import.meta.url)),dir],{stdio:'pipe'})
  dirs.forEach(run)
  assert.throws(()=>run(dirs[0]))
  for(const name of ['telemetry.json','telemetry.csv','events.json','events.csv','cases.json']){
    const hashes=[...dirs,root].map(dir=>createHash('sha256').update(readFileSync(join(dir,name))).digest('hex'))
    assert.equal(new Set(hashes).size,1)
    console.log(name,'A=B=package',hashes[0])
  }
})
test('U01 strict coverage, explicit subsets, zero and immutable output',()=>{
  assert.equal(raw.rows.length,288)
  const out=normalizeDataset(raw,events)
  out.rows[0].latencies_ms[0]=0
  assert.ok(raw.rows[0].latencies_ms[0]>0)
  for(const {telemetry,events:e} of Object.values(cases.datasets)){
    assert.ok(validateDataset(telemetry,e,fixture).ok)
    assert.equal(validateDataset(telemetry,e).ok,false)
  }
  const subset={...raw,rows:raw.rows.slice(1)}
  assert.ok(validateDataset(subset,events,fixture).ok)
  assert.throws(()=>normalizeDataset(subset,events))
  assert.throws(()=>normalizeDataset(raw,events,{mode:'other'}))
  assert.throws(()=>normalizeDataset({...raw,rows:[...raw.rows,raw.rows[0]]},events))
  assert.equal(raw.rows.filter(r=>!r.request_count).length,1)
})
test('U02 reject invalid data in both modes',()=>{
  for(const change of [
    d=>d.seed++,d=>delete d.services[1].display_name,d=>d.schema_version='1',
    d=>d.rows[1]=d.rows[0],d=>d.rows.reverse(),d=>d.rows[0]=null,
    (_,r)=>r.bucket_start='2026-02-30T00:00:00Z',(_,r)=>r.bucket_end='2026-12-20T00:16:00Z',
    (_,r)=>r.bucket_start='2026-12-19T23:45:00Z',(_,r)=>r.environment='staging',
    (_,r)=>r.service_id='unknown',(_,r)=>r.error_count=r.request_count+1,
    (_,r)=>r.error_count=-1,(_,r)=>r.request_count=NaN,(_,r)=>r.latencies_ms.pop(),
    ...[0,5001,1.5,'1'].map(x=>(_,r)=>r.latencies_ms[0]=x),
    (d,r,e)=>e.reverse(),(d,r,e)=>e[0].timestamp=d.dataset_start,
    (d,r,e)=>e[0].event_id=e[1].event_id,(d,r,e)=>e[0].kind='alert',
    (d,r,e)=>e[0].environment='other',(d,r,e)=>e[0].title=' '
  ]){
    const [d,e]=structuredClone([raw,events])
    change(d,d.rows[0],e)
    for(const opts of [undefined,fixture])assert.equal(validateDataset(d,e,opts).ok,false,String(change))
  }
})
test('U02 fetch success, strict rejection, redacted errors',async()=>{
  const urls={telemetry:'t',events:'e'}
  const mock=d=>async url=>({ok:true,json:async()=>url==='t'?d:events})
  assert.deepEqual((await loadDataset(mock(raw),urls)).events,events)
  await assert.rejects(loadDataset(mock(cases.datasets.zero.telemetry),urls,fixture))
  for(const fetch of [async()=>{throw Error('PRIVATE')},async()=>({ok:false,status:404}),async()=>({ok:true,json:async()=>{throw Error('PRIVATE')}})])
    await assert.rejects(loadDataset(fetch,urls),err=>!!err.message&&!err.message.includes('PRIVATE'))
})
