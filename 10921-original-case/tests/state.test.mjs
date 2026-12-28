import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {normalizeDataset} from '../reference/src/data.mjs'
import {initialState,reducer,createStore} from '../reference/src/state.mjs'
import {selectViewModel} from '../reference/src/selectors.mjs'

const read=name=>JSON.parse(readFileSync(new URL('../assets/fixtures/'+name+'.json',import.meta.url)))
const data=normalizeDataset(read('telemetry'),read('events'))
const time=i=>Date.UTC(2026,11,20,0,15*i)
const base=initialState(data.meta)
const apply=(s,type,payload)=>reducer(s,{type,payload})
const view=(s,d=data)=>selectViewModel(d,s)
const at=i=>apply(base,'SET_CURSOR',time(i))
const gateway='api-gateway'

test('U17 stable details refresh and single close on invalidation',()=>{
  const copy=structuredClone(data)
  const id=view(at(17)).timeline.find(e=>e.kind==='alert').event_id
  const selected=apply(at(17),'SELECT_EVENT',id)
  const threshold=errorWarningPct=>apply(selected,'APPLY_THRESHOLDS',{...base.thresholds,errorWarningPct})
  const refreshed=view(threshold('2.50'))
  assert.equal(refreshed.selectedEvent.thresholds.errorWarningPct,2.5)
  assert.equal(refreshed.selectedEventInvalid,false)
  for(const s of [threshold(4.5),apply(selected,'SET_ENV','staging'),apply(selected,'SET_CURSOR',time(16)),
    apply(selected,'SET_EVENT_KIND','business'),apply(apply(selected,'SET_CURSOR',time(21)),'SET_WINDOW',1)]){
    const model=view(s)
    assert.equal(model.selectedEvent,null)
    assert.equal(model.selectedEventInvalid,true)
    assert.equal(s.selectedEventId,id)
    assert.equal(view(apply(s,'CLOSE_EVENT')).selectedEventInvalid,false)
  }
  assert.deepEqual(view(threshold(4.5)).timeline,view(selected).timeline.filter(e=>e.kind!=='alert'))
  assert.deepEqual(data,copy)
})
test('U18 default, UTC interval and all 48 filter combinations at 05:00',()=>{
  const v=view(base)
  assert.deepEqual([v.cards.requests,v.cards.errors,v.cards.p95Ms,v.timeline.length],[28514,187,293,17])
  assert.deepEqual(v.services.map(s=>s.service_id),[gateway,'billing','notification'])
  for(const environment of ['all','production','staging'])
    for(const service of ['all',gateway,'billing','notification'])
      for(const hours of [1,6,12,24]){
        const s=apply(apply(apply(at(20),'SET_ENV',environment),'SET_SERVICE',service),'SET_WINDOW',hours)
        const model=view(s),from=time(Math.max(0,20-hours*4))
        const matches=r=>(environment==='all'||r.environment===environment)&&(service==='all'||r.service_id===service)
        const rows=data.rows.filter(r=>matches(r)&&Date.parse(r.bucket_end)>from&&Date.parse(r.bucket_end)<=time(20))
        assert.deepEqual([model.scope.from,model.scope.to,model.scope.rowCount],[from,time(20),rows.length])
        assert.equal(model.cards.requests,rows.length?rows.reduce((n,r)=>n+r.request_count,0):null)
        assert.equal(model.cards.activeAlerts,Number(matches(data.services[0])))
        assert.deepEqual(model.services.map(r=>r.service_id),data.services.filter(matches).map(r=>r.service_id))
        assert.ok(model.timeline.every(e=>matches(e)&&Date.parse(e.timestamp)>from&&Date.parse(e.timestamp)<=time(20)))
        assert.equal(model.trends.length,rows.length?(time(20)-from)/900000:0)
      }
  const prod=apply(apply(at(20),'SET_WINDOW',1),'SET_ENV','production')
  assert.equal(view(prod).scope.rowCount,8)
  assert.equal(view(apply(prod,'SET_SERVICE',gateway)).scope.rowCount,4)
  assert.deepEqual(view(prod).timeline.map(e=>e.event_id),['evt-gateway-check',
    gateway+'|2026-12-20T04:45:00Z|escalate','evt-gateway-config',gateway+'|2026-12-20T04:15:00Z|trigger'])
})
test('U18 unmatched, start, zero requests, stale and window carry',()=>{
  const conflict=view({...base,environment:'production',service:'notification'})
  assert.deepEqual([conflict.empty,conflict.cards.requests,conflict.cards.activeAlerts,conflict.services.length],['no-match',null,0,0])
  const start=view(at(0))
  assert.equal(start.empty,'no-completed-buckets')
  assert.ok(start.services.every(s=>s.status==='unknown'&&s.requests===null))
  const s={...at(70),service:'notification'}
  const v=view(s)
  assert.equal(v.cards.activeAlerts,1)
  assert.deepEqual([v.services[0].status,v.services[0].stale,v.services[0].lastObservedAt],['critical',true,'2026-12-20T17:15:00Z'])
  assert.deepEqual([v.trends.at(-1).requests,v.trends.at(-1).p95Ms],[0,null])
  const zero=view(s,{...data,rows:data.rows.filter(r=>r.request_count===0)})
  assert.deepEqual([zero.cards.requests,zero.cards.errorRatePct,zero.cards.p95Ms],[0,null,null])
  assert.equal(zero.trends[0].requests,null)
  const {telemetry,events}=read('cases').datasets.windowCarry
  const carry=view({...at(36),service:'billing',windowHours:1},normalizeDataset(telemetry,events,{mode:'fixture'}))
  assert.deepEqual([carry.cards.activeAlerts,carry.timeline.length],[1,0])
})
test('U18 event kind isolates timeline, reset preserves clock and thresholds',()=>{
  let s=apply(at(20),'PLAY')
  s=apply(s,'APPLY_THRESHOLDS',{...s.thresholds,errorWarningPct:3})
  s=apply(apply(apply(s,'SET_SERVICE',gateway),'SET_ENV','production'),'SET_WINDOW',1)
  for(const kind of ['business','alert']){
    const next=apply(s,'SET_EVENT_KIND',kind)
    const a=view(s),b=view(next)
    assert.deepEqual(b.timeline,a.timeline.filter(e=>(e.kind==='alert')===(kind==='alert')))
    for(const k of ['cards','services','trends','replay'])assert.deepEqual(a[k],b[k])
    assert.deepEqual(apply(next,'RESET_FILTERS'),{...base,playing:true,cursorMs:time(20),thresholds:s.thresholds})
  }
  assert.deepEqual(apply(s,'RESET_THRESHOLDS').thresholds,base.thresholds)
})
test('U18 atomic rejection, frozen state and idempotent subscriptions',()=>{
  const store=createStore(base)
  const old=store.getState()
  let calls=0
  const off=store.subscribe(()=>{calls++;store.dispatch({type:'CLOSE_EVENT'})})
  for(const [type,payload] of [['BAD'],['SET_ENV','dev'],['SET_SERVICE','fake'],['SET_EVENT_KIND','release'],
    ['SELECT_EVENT',' '],['SET_WINDOW','1'],['SET_SPEED',3],['SET_CURSOR',time(1)+1],['TICK'],
    ['APPLY_THRESHOLDS',{...base.thresholds,errorWarningPct:4,p95CriticalMs:450}],['APPLY_THRESHOLDS',base.thresholds]])
    store.dispatch({type,payload})
  assert.equal(store.getState(),old)
  assert.throws(()=>{old.playing=true})
  assert.throws(()=>{old.thresholds.errorWarningPct=9})
  assert.equal(calls,0)
  store.dispatch({type:'SELECT_EVENT',payload:'evt-gateway-check'})
  assert.equal(calls,2)
  assert.equal(store.getState().selectedEventId,null)
  off()
  store.dispatch({type:'SET_WINDOW',payload:1})
  assert.equal(store.getState().windowHours,1)
  assert.equal(calls,2)
})
