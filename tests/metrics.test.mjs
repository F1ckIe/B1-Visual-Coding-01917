import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {selectRows,nearestRankP95,summarize,buildTrends} from '../reference/src/metrics.mjs'
import {windows} from './independent_metrics_check.mjs'

const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url)))
const data=read('../assets/fixtures/telemetry.json')
const {datasets,samples}=read('../assets/fixtures/cases.json')
const expected=read('./expected_results.json')
const all=Object.freeze({environment:'all',service:'all'})
const start=Date.UTC(2026,11,20), step=900000, end=start+96*step
const rows=name=>datasets[name].telemetry.rows

test('U03 single count and unrounded rate',()=>{
  const {requests,errors,errorRatePct}=summarize(rows('single'))
  assert.deepEqual([requests,errors,errorRatePct],[200,4,2])
  assert.equal(summarize(rows('weighted').slice(1)).errorRatePct,300/190)
})
test('U04 unequal traffic',()=>{
  const result=summarize(rows('weighted'))
  assert.deepEqual([result.requests,result.errors,result.errorRatePct],[200,4,2])
})
test('U05 numeric rank, immutable input, invalid samples',()=>{
  assert.equal(nearestRankP95(samples.five),50)
  assert.equal(nearestRankP95(Object.freeze(samples.numeric)),1000)
  assert.equal(nearestRankP95([42]),42)
  assert.equal(nearestRankP95([]),null)
  for(const x of [null,'1',[0],[-1],[5001],[NaN],[Infinity],[2.1],['10'],Array(1)])
    assert.throws(()=>nearestRankP95(x))
})
test('U06 nearest rank and pooled raw samples',()=>{
  assert.deepEqual([samples.twenty,samples.twentyOne,samples.repeat,samples.merged].map(nearestRankP95),[19,20,8,10])
  const pair=[1000,10].map((ms,i)=>({...data.rows[i],request_count:i?19:1,error_count:0,latencies_ms:Array(i?19:1).fill(ms)}))
  assert.equal(summarize(pair).p95Ms,10)
  assert.equal(buildTrends(pair,start,start+step,step)[0].p95Ms,10)
})
test('U07 no rows, zero requests and trend gaps',()=>{
  assert.deepEqual(summarize([]),expected.empty)
  assert.deepEqual(summarize(rows('zero')),expected.zero)
  assert.deepEqual(buildTrends(rows('zero'),start,start+2*step,step),[
    {bucketEndMs:start+step,...expected.zero},{bucketEndMs:start+2*step,...expected.empty}])
})
test('U08 all filters and cursors, U10 per-bucket equivalence',()=>{
  const snapshot=structuredClone(data)
  let combinations=0,checks=0,mismatches=0,points=0
  for(const w of windows()){
    const selected=selectRows(data,w.filters,w.from,w.to)
    const kpi=summarize(selected)
    const trend=buildTrends(selected,w.from,w.to,step)
    const sums=trend.reduce(([n,e],p)=>[n+p.requests,e+p.errors],[0,0])
    for(const [actual,wanted] of [[selected.map(r=>r.bucket_end+r.service_id),w.keys],
      [kpi,w.kpi],[trend,w.trend],[sums,[kpi.requests,kpi.errors]]]){
      checks++
      try{assert.deepEqual(actual,wanted)}catch(error){
        if(++mismatches===1)console.error(w.filters,w.from,w.to,error.message.slice(0,500))
      }
    }
    combinations++
    points+=trend.length
  }
  console.log({combinations,checks,mismatches,points})
  assert.equal(combinations,4656)
  assert.equal(mismatches,0)
  assert.deepEqual(data,snapshot)
})
test('U09 UTC endpoints, event fixture and invalid ranges',()=>{
  const from=start+16*step,to=start+20*step
  const selected=selectRows(datasets.boundary.telemetry,all,from,to)
  assert.equal(selected.length,12)
  assert.deepEqual([...new Set(selected.map(r=>r.bucket_end.slice(11,16)))],expected.boundary.ends)
  assert.deepEqual(datasets.boundary.events.filter(e=>Date.parse(e.timestamp)>from&&Date.parse(e.timestamp)<=to)
    .map(e=>e.timestamp.slice(11,16)),['05:00'])
  assert.deepEqual(selectRows(data,all,end,end),[])
  assert.deepEqual(buildTrends([],start,start,step),[])
  for(const [a,b] of [[start-step,end],[start,end+step],[from+1,to],[from,to-1],[end,start],[NaN,end],[start,'0']]){
    assert.throws(()=>selectRows(data,all,a,b),RangeError)
    assert.throws(()=>buildTrends([],a,b,step),RangeError)
  }
  for(const size of [0,60000,step*2,undefined])assert.throws(()=>buildTrends([],from,to,size),RangeError)
  for(const bad of [{service:'X'},{environment:'dev'}])assert.throws(()=>selectRows(data,{...all,...bad},from,to))
})
test('U10 full day, clipping and combined counts',()=>{
  assert.deepEqual(summarize(data.rows),{requests:28514,errors:187,errorRatePct:18700/28514,p95Ms:293,hasRows:true,hasRequests:true})
  const [point]=buildTrends(data.rows,end-step,end,step)
  assert.deepEqual(point,{bucketEndMs:end,...summarize(data.rows.slice(-3))})
})
