// Capture the actual JS view stream for a separate cross-language comparison.
// No reference math here. Use the exact binary64 encoding for the displayed model rate.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {initialState} from '../reference/src/state.mjs'
import {normalizeDataset} from '../reference/src/data.mjs'
import {selectViewModel} from '../reference/src/selectors.mjs'
const read=name=>JSON.parse(readFileSync(new URL('../assets/fixtures/'+name+'.json',import.meta.url)))
const dataset=normalizeDataset(read('telemetry'),read('events'))
const init=initialState(dataset.meta)
const hash=createHash('sha256')
const rate=n=>{
  if(n===null)return null
  const buf=Buffer.alloc(8)
  buf.writeDoubleBE(n)
  return buf.toString('hex')
}
const metrics=p=>[p.requests,p.errors,rate(p.errorRatePct),p.p95Ms,p.hasRows,p.hasRequests]
let windows=0
for(let i=0;i<=96;i++)
  for(const environment of ['all','production','staging'])
    for(const service of ['all','api-gateway','billing','notification'])
      for(const windowHours of [1,6,12,24]){
        const cursorMs=Date.parse(dataset.meta.dataset_start)+900000*i
        const v=selectViewModel(dataset,{...init,environment,service,windowHours,cursorMs})
        const record=[i,environment,service,windowHours,metrics(v.cards),v.cards.activeAlerts,
          v.services.map(s=>[s.service_id,s.status,s.lastObservedAt,s.stale]),
          v.timeline.map(e=>e.event_id),v.trends.map(metrics)]
        hash.update(JSON.stringify(record)+'\n')
        windows++
      }
console.log(JSON.stringify({windows,sha256:hash.digest('hex')}))
