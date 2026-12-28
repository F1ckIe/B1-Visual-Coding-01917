import {META,BUCKET_MS,SERVICES,SERVICE_IDS} from './constants.mjs'

const start=Date.parse(META.dataset_start)
const end=Date.parse(META.dataset_end)
const environments=new Set(['all',...SERVICES.map(s=>s.environment)])
const services=new Set(['all',...SERVICE_IDS])

function checkRange(from,to){
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||
     from<start||to>end||from>to||(from-start)%BUCKET_MS||(to-start)%BUCKET_MS){
    throw new RangeError('窗口必须在数据集内，按 UTC 15 分钟对齐且起点不晚于终点')
  }
}

// Rows come from M1. Preserve source order and use the completed bucket's timestamp.
export function selectRows(dataset,filters,fromUTCms,toUTCms){
  checkRange(fromUTCms,toUTCms)
  if(!Array.isArray(dataset?.rows))throw new TypeError('需要遥测行数组')
  if(!environments.has(filters?.environment)||!services.has(filters?.service)){
    throw new RangeError('环境或服务筛选值无效')
  }
  return dataset.rows.filter(row=>{
    if(filters.environment!=='all'&&filters.environment!==row.environment)return false
    if(filters.service!=='all'&&filters.service!==row.service_id)return false
    const time=Date.parse(row.bucket_end)
    return fromUTCms<time&&time<=toUTCms
  })
}

export function nearestRankP95(samples){
  if(!Array.isArray(samples))throw new TypeError('延迟样本必须为数组')
  if(!samples.length)return null
  for(const ms of samples){
    if(!Number.isInteger(ms)||ms<1||ms>5000)throw new RangeError('延迟必须为 1 至 5000 的整数毫秒')
  }
  const sorted=samples.slice().sort((a,b)=>a-b)
  return sorted[Math.ceil(95*sorted.length/100)-1]
}

export function summarize(rows){
  if(!Array.isArray(rows))throw new TypeError('需要遥测行数组')
  let requests=0,errors=0
  const samples=[]
  for(const row of rows){
    const {request_count:n,error_count:e,latencies_ms:values}=row
    if(!Number.isSafeInteger(n)||!Number.isSafeInteger(e)||e<0||e>n||
       !Array.isArray(values)||values.length!==n)throw new RangeError('请求、失败或样本数量无效')
    requests+=n
    errors+=e
    for(const value of values)samples.push(value)
  }
  return {requests,errors,errorRatePct:requests?100*errors/requests:null,
    p95Ms:nearestRankP95(samples),hasRequests:requests>0,hasRows:rows.length>0}
}

// Allocate every slot, including missing observations. Empty windows have no slots.
export function buildTrends(rows,from,to,bucketMs){
  checkRange(from,to)
  if(bucketMs!==BUCKET_MS)throw new RangeError('仅支持 900000 毫秒桶')
  if(!Array.isArray(rows))throw new TypeError('需要遥测行数组')
  const groups=Array.from({length:(to-from)/bucketMs},()=>[])
  for(const row of rows){
    const time=Date.parse(row.bucket_end)
    checkRange(time,time)
    if(time>from&&time<=to)groups[(time-from)/bucketMs-1].push(row)
  }
  return groups.map((group,index)=>({bucketEndMs:from+(index+1)*bucketMs,...summarize(group)}))
}
