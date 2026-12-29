// Independent oracle: group by UTC bucket start, then count latency frequencies.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const start=Date.UTC(2026,11,20)
const step=15*60*1000
const {rows}=JSON.parse(readFileSync(new URL('../assets/fixtures/telemetry.json',import.meta.url)))
function count(input){
  const histogram=new Uint32Array(5001)
  let requests=0,errors=0
  for(const row of input){
    requests+=row.latencies_ms.length
    errors+=row.error_count
    for(const ms of row.latencies_ms)histogram[ms]++
  }
  let p95Ms=null
  if(requests){
    let remaining=requests-Math.floor(requests/20)
    for(let ms=1;ms<histogram.length;ms++){
      remaining-=histogram[ms]
      if(remaining<=0){p95Ms=ms;break}
    }
  }
  return {requests,errors,errorRatePct:requests?errors*100/requests:null,p95Ms,hasRows:input.length>0,hasRequests:requests>0}
}

export function* windows(){
  for(const environment of ['all','production','staging']){
    for(const service of ['all','api-gateway','billing','notification']){
      const buckets=Array.from({length:96},()=>[])
      for(const r of rows){
        if(environment!=='all'&&environment!==r.environment)continue
        if(service!=='all'&&service!==r.service_id)continue
        buckets[(Date.parse(r.bucket_start)-start)/step].push(r)
      }
      const points=buckets.map((b,i)=>({bucketEndMs:start+(i+1)*step,...count(b)}))
      for(let cursor=0;cursor<=96;cursor++){
        for(const hours of [1,6,12,24]){
          const left=Math.max(0,cursor-hours*4)
          const group=buckets.slice(left,cursor).flat()
          yield {filters:Object.freeze({environment,service}),from:start+left*step,to:start+cursor*step,
            keys:group.map(r=>r.bucket_end+r.service_id),kpi:count(group),trend:points.slice(left,cursor)}
        }
      }
    }
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const begin=performance.now()
  let cases=0,checks=0
  for(const {trend,kpi,keys} of windows()){
    assert.equal(trend.reduce((n,p)=>n+p.requests,0),kpi.requests)
    assert.equal(trend.reduce((n,p)=>n+p.errors,0),kpi.errors)
    assert.equal(kpi.hasRows,keys.length>0)
    assert.equal(kpi.hasRequests,kpi.p95Ms!==null)
    checks+=4
    cases++
  }
  const day=count(rows)
  assert.deepEqual([day.requests,day.errors,day.p95Ms],[28514,187,293])
  assert.equal(cases,4656)
  console.log('independent oracle',day)
  console.log('windows',cases,'self-checks',checks+2,'failures 0','ms',(performance.now()-begin).toFixed(2))
}
