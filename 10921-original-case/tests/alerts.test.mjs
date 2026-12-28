import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DEFAULT_THRESHOLDS as defaults} from '../reference/src/constants.mjs'
import {normalizeDataset} from '../reference/src/data.mjs'
import {summarize} from '../reference/src/metrics.mjs'
import {validateThresholds, severityFor, deriveAlerts} from '../reference/src/alerts.mjs'
import {audit} from './independent_alerts_check.mjs'

const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url)))
const input=name=>read('../assets/fixtures/'+name+'.json')
const raw=input('telemetry'), data=normalizeDataset(raw,input('events'))
const {datasets}=input('cases'), expected=read('./expected_results.json')
const time=i=>Date.UTC(2026,11,20,0,15*i)
const iso=i=>new Date(time(i)).toISOString().replace('.000','')
const derive=(d,i,t=defaults)=>deriveAlerts(d,t,time(i))
const fixture=rows=>normalizeDataset({...raw,rows},[],{mode:'fixture'})
const gateway='api-gateway'
const active=states=>Object.values(states).filter(s=>['critical','warning'].includes(s.status)).length
function row(i,errors,service=0,ms=120){
  const n=errors===null?0:100
  return {...raw.rows[service],bucket_start:iso(i-1),bucket_end:iso(i),
    request_count:n,error_count:errors??0,latencies_ms:Array(n).fill(ms)}
}

test('U11 inclusive thresholds, exact counts and highest severity',()=>{
  const level=(errors,p95Ms,requests=10000,t=defaults)=>severityFor({requests,errors,p95Ms},t)
  const levels=['healthy','warning','warning','critical']
  assert.deepEqual([199,200,499,500].map(n=>level(n,100)),levels)
  assert.deepEqual([449,450,699,700].map(ms=>level(0,ms)),levels)
  assert.equal(level(200,700),'critical')
  assert.equal(level(500,450),'critical')
  assert.equal(level(19999,449,1000000),'healthy')
  assert.equal(level(29,100,10000,{...defaults,errorWarningPct:'0.29'}),'warning')
  assert.equal(severityFor(summarize([]),defaults),'unknown')
  assert.equal(severityFor(summarize([row(1,null)]),defaults),'unknown')
  assert.equal(severityFor(null,defaults),'unknown')
})
test('U12 same level emits nothing, each change emits once',()=>{
  const dataset=fixture([0,2,3,5,6,4,0,0].map((e,i)=>row(i+1,e)))
  const {events}=derive(dataset,8)
  assert.deepEqual(events.map(e=>[e.timestamp,e.transition]),[
    [iso(2),'trigger'],[iso(4),'escalate'],[iso(6),'downgrade'],[iso(7),'recover']])
  assert.deepEqual(events.map(e=>e.severity),['warning','critical','warning','healthy'])
  assert.deepEqual(events[3].matched,[])
})
test('U13 zero requests and absent slots preserve real readings and time',()=>{
  const d=fixture([row(1,2),row(2,null),row(3,6),row(5,0)])
  for(const i of [2,4]){
    const now=derive(d,i), before=derive(d,i-1)
    assert.deepEqual(now.byService[gateway],{...before.byService[gateway],stale:true})
    assert.equal(now.byService[gateway].lastObservedAt,iso(i-1))
    assert.deepEqual(now.events,before.events)
  }
  const result=derive(d,5)
  assert.equal(result.byService[gateway].stale,false)
  assert.deepEqual(result.events.map(e=>e.transition),['trigger','escalate','recover'])
  assert.equal(result.events.at(-1).errorRatePct,0)
  assert.equal(result.events.at(-1).p95Ms,120)
})
test('U14 initial states, same-time order, service isolation and direct recovery',()=>{
  const d=fixture([row(1,0),row(1,5,1,700),row(1,2,2),row(2,0,1),row(2,null,2)])
  const first=derive(d,1),second=derive(d,2)
  assert.equal(first.byService[gateway].status,'healthy')
  assert.deepEqual(first.events.map(e=>e.service_id),['billing','notification'])
  assert.deepEqual(first.events[0].matched,['errorRatePct','p95Ms'])
  assert.deepEqual(first.events.map(e=>[e.previous,e.current,e.transition]),
    [expected.initialCritical,['unknown','warning','trigger']])
  assert.equal(second.events.length,3)
  const e=second.events.at(-1)
  assert.deepEqual([e.previous,e.current,e.transition],expected.directRecovery)
  assert.equal(active(second.byService),1)
  assert.equal(second.byService.notification.status,'warning')
  assert.equal(second.byService.notification.stale,true)
})
test('U15 active before visible interval, no visible transition',()=>{
  const {byService,events}=derive(datasets.windowCarry.telemetry,36)
  assert.equal(byService.billing.status,'critical')
  assert.equal(active(byService),1)
  assert.deepEqual(events.map(e=>e.timestamp),[iso(32)])
  assert.equal(events.filter(e=>e.timestamp>iso(32)&&e.timestamp<=iso(36)).length,0)
})
test('U16 atomic validation, strict strings, range and field errors',()=>{
  const form=Object.freeze({errorWarningPct:'0.01',errorCriticalPct:'100.00',p95WarningMs:'1',p95CriticalMs:'5000'})
  assert.deepEqual(validateThresholds(form),{ok:true,normalized:{errorWarningPct:0.01,errorCriticalPct:100,p95WarningMs:1,p95CriticalMs:5000},errors:{}})
  for(const bad of ['',null,undefined,false,true,[],{},NaN,Infinity,-1,0,' ',' 2','2 ','2\n','2.','+2','2%','0x2','2e0','2.000',1.999]){
    const draft=Object.freeze({...defaults,errorWarningPct:bad})
    const v=validateThresholds(draft)
    assert.equal(v.ok,false,String(bad))
    assert.equal(v.normalized,null)
    assert.ok(v.errors.errorWarningPct)
  }
  for(const patch of [{errorCriticalPct:100.01},{errorCriticalPct:2},{errorWarningPct:6},
    {p95CriticalMs:5001},{p95CriticalMs:450},{p95WarningMs:701},{p95WarningMs:0},{p95WarningMs:2.1},{p95WarningMs:'45.0'}]){
    const v=validateThresholds({...defaults,...patch})
    assert.ok(!v.ok&&v.errors[Object.keys(patch)[0]])
  }
  assert.equal(Object.keys(validateThresholds({}).errors).length,4)
  const invalid={...defaults,errorWarningPct:4.5,p95CriticalMs:450}
  assert.equal(validateThresholds(invalid).normalized,null)
  assert.throws(()=>derive(data,17,invalid),RangeError)
})
test('U17 threshold change removes prior ID without altering input or snapshots',()=>{
  const before=structuredClone(data),draft={...defaults}
  const old=derive(data,17,draft)
  assert.equal(old.events[0].event_id,gateway+'|'+iso(17)+'|trigger')
  draft.errorWarningPct='4.50'
  const next=derive(data,17,draft)
  assert.equal(next.events.length,0)
  assert.equal(next.byService[gateway].status,'healthy')
  assert.deepEqual(old.events[0].thresholds,defaults)
  assert.deepEqual(derive(data,17),old)
  assert.deepEqual(data,before)
})
test('Full history, valid cursor, default nine events and stale notification',()=>{
  const initial=derive(data,0)
  assert.deepEqual(initial.events,[])
  for(const state of Object.values(initial.byService))
    assert.deepEqual(state,{status:'unknown',lastObservedAt:null,lastMetrics:null,stale:true})
  for(const t of [time(-1),time(97),time(1)+1,NaN,Infinity,iso(3),null])
    assert.throws(()=>deriveAlerts(data,defaults,t),RangeError)
  const {events}=derive(data,96)
  assert.equal(events.length,9)
  for(const [id,list] of Object.entries(expected.defaultTransitions))
    assert.deepEqual(events.filter(e=>e.service_id===id).map(e=>e.timestamp.slice(11,16)+' '+e.transition),list)
  const s=derive(data,70).byService.notification
  assert.deepEqual([s.status,s.stale,s.lastObservedAt],['critical',true,iso(69)])
  assert.equal(derive(data,71).events.at(-1).transition,'recover')
  assert.equal(derive(data,71).byService.notification.status,'healthy')
})
test('Independent full cursor cross-check',()=>{
  console.log(audit(deriveAlerts,severityFor))
})
