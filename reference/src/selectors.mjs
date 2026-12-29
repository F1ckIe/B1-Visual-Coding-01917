import {BUCKET_MS} from './constants.mjs'
import {selectRows,summarize,buildTrends} from './metrics.mjs'
import {deriveAlerts} from './alerts.mjs'

// Preserve M2 flags. Absent rows have no numeric display value, unlike real zero traffic.
function readings(summary){
  return summary.hasRows?summary:{...summary,requests:null,errors:null}
}
function newestFirst(a,b){
  if(a.timestamp!==b.timestamp)return a.timestamp>b.timestamp?-1:1
  return a.event_id<b.event_id?-1:a.event_id>b.event_id?1:0
}
export function selectViewModel(dataset,state){
  const {environment,service,windowHours,cursorMs:to,eventKind,thresholds,playing,speed,selectedEventId}=state
  const start=Date.parse(dataset.meta.dataset_start)
  const end=Date.parse(dataset.meta.dataset_end)
  const from=Math.max(start,to-windowHours*3600000)
  const rows=selectRows(dataset,{environment,service},from,to)
  const scope={environment,service,windowHours,from,to,rowCount:rows.length}
  const history=deriveAlerts(dataset,thresholds,to)
  const matches=s=>(environment==='all'||s.environment===environment)&&
    (service==='all'||s.service_id===service)
  const services=dataset.services.filter(matches).map(s=>{
    const subset=rows.filter(r=>r.service_id===s.service_id)
    return {...s,...readings(summarize(subset)),...history.byService[s.service_id]}
  })
  const activeAlerts=services.filter(s=>s.status==='warning'||s.status==='critical').length
  const cards={...readings(summarize(rows)),activeAlerts}
  const empty=!services.length?'no-match':to===start?'no-completed-buckets':!rows.length?'no-rows':null
  const trends=empty?[]:buildTrends(rows,from,to,BUCKET_MS).map(readings)
  const timeline=[...dataset.events,...history.events].filter(e=>{
    const t=Date.parse(e.timestamp)
    return t>from&&t<=to&&matches(e)&&
      (eventKind==='all'||eventKind===(e.kind==='alert'?'alert':'business'))
  }).sort(newestFirst).map(e=>({...e}))
  const selectedEvent=timeline.find(e=>e.event_id===selectedEventId)??null
  const selectedEventInvalid=selectedEventId!==null&&selectedEvent===null
  return {scope,cards,trends,services,timeline,eventKind,selectedEvent,selectedEventInvalid,
    empty,thresholds,replay:{playing,speed,cursorMs:to,start,end,bucketMs:BUCKET_MS}}
}
