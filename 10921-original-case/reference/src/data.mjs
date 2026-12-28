import {SERVICES,META,BUCKET_MS} from './constants.mjs'
const start=Date.parse(META.dataset_start), end=Date.parse(META.dataset_end)
const validTime=s=>typeof s==='string' && /^2026-12-(20|21)T([01]\d|2[0-3]):(00|15|30|45):00Z$/.test(s)
  && s.length===20 && Date.parse(s)>=start && Date.parse(s)<=end
const matches=(obj,pattern)=>Object.keys(pattern).every(k=>obj?.[k]===pattern[k])
const exact=(obj,keys)=>obj && typeof obj==='object' && !Array.isArray(obj)
  && Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k))
const linked=r=>SERVICES.some(s=>r.service_id===s.service_id&&r.environment===s.environment)
const fields='bucket_start bucket_end service_id environment request_count error_count latencies_ms'.split(' ')
const business='event_id timestamp service_id environment kind title description'.split(' ')
const fail=message=>({ok:false,errors:[message]})

export function validateDataset(raw,events,options={}){
  if(!options || typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>k!=='mode'))return fail('校验选项无效')
  const mode=Object.hasOwn(options,'mode')?options.mode:'strict'
  if(!['strict','fixture'].includes(mode))return fail('校验模式无效')
  const strict=mode==='strict'
  if(!exact(raw,[...Object.keys(META),'services','rows'])||!matches(raw,META))return fail('数据集元信息无效')
  const {services,rows}=raw
  if(!Array.isArray(services)||services.length!==3||!SERVICES.every((s,i)=>exact(services[i],Object.keys(s))&&matches(services[i],s)))return fail('实例目录无效')
  if(!Array.isArray(rows)||rows.length>288||(strict&&rows.length!==288))return fail('遥测桶数量不符')
  // 严格递增的合法槽位只能来自 96 × 3 个可能位置，满长即全覆盖。
  let previous=-1
  for(const [i,r] of rows.entries()){
    const error='遥测第 '+(i+1)+' 行'
    if(!exact(r,fields)||!linked(r))return fail(error+'字段或实例错误')
    if(!validTime(r.bucket_start)||!validTime(r.bucket_end)||Date.parse(r.bucket_end)-Date.parse(r.bucket_start)!==BUCKET_MS)return fail(error+'时间错误')
    const slot=(Date.parse(r.bucket_start)-start)/BUCKET_MS*3+SERVICES.findIndex(s=>s.service_id===r.service_id)
    if(slot<=previous)return fail(error+'重复或乱序')
    previous=slot
    const {request_count:n,error_count:e,latencies_ms:a}=r
    if(!Number.isSafeInteger(n)||!Number.isSafeInteger(e)||e<0||e>n)return fail(error+'计数无效')
    if(!Array.isArray(a)||a.length!==n)return fail(error+'样本数量不符')
    for(const ms of a)if(!Number.isInteger(ms)||ms<1||ms>5000)return fail(error+'延迟无效')
  }
  if(!Array.isArray(events))return fail('事件列表无效')
  const ids=new Set(), seen=new Set(), kinds=new Set()
  let last=''
  for(const [i,e] of events.entries()){
    if(!exact(e,business)||!business.every(k=>typeof e[k]==='string'&&e[k].trim())
      ||!linked(e)||!validTime(e.timestamp)||e.timestamp===META.dataset_start
      ||!/^evt-\S+$/.test(e.event_id)||ids.has(e.event_id)||e.timestamp+e.event_id<=last
      ||!['release','config','dependency','maintenance'].includes(e.kind))return fail('业务事件第 '+(i+1)+' 条无效')
    last=e.timestamp+e.event_id
    ids.add(e.event_id)
    seen.add(e.service_id)
    kinds.add(e.kind)
  }
  if(strict&&(seen.size!==3||kinds.size!==4))return fail('业务事件覆盖不足')
  return {ok:true,errors:[]}
}

export function normalizeDataset(raw,events,options={}){
  const result=validateDataset(raw,events,options)
  if(!result.ok)throw new Error(result.errors[0])
  const {services,rows,...meta}=raw
  return structuredClone({meta,services,rows,events})
}

export async function loadDataset(fetchFn,urls={telemetry:'../assets/fixtures/telemetry.json',events:'../assets/fixtures/events.json'}){
  async function get(key){
    let response
    try{response=await fetchFn(urls[key])}catch{throw new Error(key+' 数据请求失败，请重试')}
    if(!response?.ok)throw new Error(key+' 数据不可用，请重试')
    try{return await response.json()}catch{throw new Error(key+' JSON 格式错误')}
  }
  const [raw,events]=await Promise.all([get('telemetry'),get('events')])
  return normalizeDataset(raw,events)
}
