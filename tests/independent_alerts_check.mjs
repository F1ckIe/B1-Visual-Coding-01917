// The oracle reads raw inputs and has no dependency on the application.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const read=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)))
const raw=read('../assets/fixtures/telemetry.json')
const hand=read('./expected_results.json')
const limits={errorWarningPct:2,errorCriticalPct:5,p95WarningMs:450,p95CriticalMs:700}
const ids=['api-gateway','billing','notification']
const clock=i=>Date.UTC(2026,11,20,0,i*15)
const stamp=i=>new Date(clock(i)).toISOString().replace('.000','')
const levels=['unknown','healthy','warning','critical']
const actions=[
  [null,null,'trigger','trigger'],
  [null,null,'trigger','trigger'],
  [null,'recover',null,'escalate'],
  [null,'recover','downgrade',null]
]

// Derive observed levels using descending rank and raw rate, independent of M2/M3.
function observation(row){
  const {latencies_ms,request_count:requests,error_count:errors}=row
  const p95Ms=requests?[...latencies_ms].sort((a,b)=>b-a)[Math.floor(requests/20)]:null
  const errorRatePct=requests?errors*100/requests:null
  const metrics={requests,errors,p95Ms,errorRatePct,hasRequests:requests>0,hasRows:true}
  const matched=[]
  if(errorRatePct>=2)matched.push('errorRatePct')
  if(p95Ms>=450)matched.push('p95Ms')
  const level=!requests?0:errorRatePct>=5||p95Ms>=700?3:matched.length?2:1
  return {row,metrics,matched,level}
}
const observations=raw.rows.map(observation)
function reference(i){
  const events=[],byService={}
  let active=0
  for(const service_id of ids){
    const valid=observations.filter(o=>o.row.service_id===service_id&&o.level&&o.row.bucket_end<=stamp(i))
    const last=valid.at(-1)
    const lastObservedAt=last?.row.bucket_end??null
    byService[service_id]={status:levels[last?.level??0],lastObservedAt,
      lastMetrics:last?.metrics??null,stale:lastObservedAt!==stamp(i)}
    if(last?.level>=2)active++
    for(let j=0;j<valid.length;j++){
      const {row,level,matched,metrics}=valid[j]
      const from=valid[j-1]?.level??0
      const transition=actions[from][level]
      if(!transition)continue
      const timestamp=row.bucket_end
      events.push({event_id:[service_id,timestamp,transition].join('|'),timestamp,service_id,
        environment:row.environment,kind:'alert',transition,previous:levels[from],current:levels[level],
        severity:levels[level],errorRatePct:metrics.errorRatePct,p95Ms:metrics.p95Ms,matched,thresholds:{...limits}})
    }
  }
  events.sort((a,b)=>Date.parse(a.timestamp)-Date.parse(b.timestamp)||(a.event_id<b.event_id?-1:1))
  return {events,byService,active}
}

// Only the test harness supplies the two functions under test.
export function audit(derive,classify){
  let checks=0
  function compare(a,b,label){checks++;assert.deepEqual(a,b,label)}
  for(const o of observations)compare(classify(o.metrics,limits),levels[o.level],o.row.bucket_end+' '+o.row.service_id)
  for(let i=0;i<=96;i++){
    const expected=reference(i)
    const actual=derive(raw,limits,clock(i))
    for(const id of ids)compare(actual.byService[id],expected.byService[id],stamp(i)+' '+id)
    compare(actual.events,expected.events,stamp(i)+' events')
    const n=Object.values(actual.byService).filter(s=>['warning','critical'].includes(s.status)).length
    compare(n,expected.active,stamp(i)+' active')
  }
  return {cursors:97,observations:observations.length,checks,mismatches:0}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const start=performance.now()
  let checks=0
  function check(a,b){checks++;assert.deepEqual(a,b)}
  check(observations.length,288)
  const final=reference(96)
  check(final.events.length,9)
  for(const id of ids){
    const transitions=final.events.filter(e=>e.service_id===id).map(e=>e.timestamp.slice(11,16)+' '+e.transition)
    check(transitions,hand.defaultTransitions[id])
  }
  for(let i=0;i<=96;i++){
    const {events,active,byService}=reference(i)
    const cut=stamp(i)
    check(events,final.events.filter(e=>e.timestamp<=cut))
    const open=new Set()
    for(const event of events){
      if(event.transition==='trigger')open.add(event.service_id)
      if(event.transition==='recover')open.delete(event.service_id)
    }
    check(open.size,active)
    for(const id of ids)check(open.has(id),['warning','critical'].includes(byService[id].status))
    const hhmm=cut.slice(11,16)
    if(Object.hasOwn(hand.activeAll,hhmm))check(active,hand.activeAll[hhmm])
  }
  for(const e of final.events)console.log(e.timestamp,e.service_id,e.transition,e.previous,'->',e.current,e.errorRatePct,e.p95Ms)
  console.log('independent 97 cursors, self-checks',checks,'failures 0, ms',(performance.now()-start).toFixed(2))
}
