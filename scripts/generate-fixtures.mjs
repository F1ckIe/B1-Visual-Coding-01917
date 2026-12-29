import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {META,SERVICES,BUCKET_MS} from '../reference/src/constants.mjs'
import {validateDataset} from '../reference/src/data.mjs'

let state=META.seed>>>0
function draw(limit){
  state=(state^(state<<13))>>>0
  state=(state^(state>>>17))>>>0
  state=(state^(state<<5))>>>0
  return state%limit
}
const time=i=>new Date(Date.parse(META.dataset_start)+i*BUCKET_MS).toISOString().replace('.000','')
function row(i,s,n,e,values){
  const {service_id,environment}=SERVICES[s]
  return {bucket_start:time(i),bucket_end:time(i+1),service_id,environment,
    request_count:n,error_count:e,latencies_ms:values}
}
const rows=[]
for(let i=0;i<96;i++)for(let s=0;s<3;s++){
  const n=60+Math.floor((48-Math.abs(i-48))*0.9)+draw(38)
  const e=draw(2)
  const values=Array.from({length:n},()=>45+s*38+draw(120)+draw(100))
  rows.push(row(i,s,n,e,values))
}
// Preserve draw order. Use 100 requests for exact error percentages.
for(const i of [16,17,18,19,20,68]){
  const notification=i===68
  const errors=notification?8:[3,4,6,7,3][i-16]
  const values=Array.from({length:100},()=>notification?710+draw(160):70+draw(200))
  rows[3*i+(notification?2:0)]=row(i,notification?2:0,100,errors,values)
}
for(let i=36;i<40;i++){
  const r=rows[3*i+1]
  r.latencies_ms=r.latencies_ms.map(()=>i<38?500+draw(101):750+draw(120))
}
rows[3*69+2]=row(69,2,0,0,[])
function event(i,s,id,kind,title,description){
  const {service_id,environment}=SERVICES[s]
  return {event_id:'evt-'+id,timestamp:time(i),service_id,environment,kind,title,description}
}
const events=[
  event(16,0,'gateway-release','release','网关灰度','模拟切换第一批路由, 标记为 "A"。'),
  event(19,0,'gateway-config','config','缩小灰度范围','模拟将试运行流量降至一成。'),
  event(20,0,'gateway-check','maintenance','核对路由','复核两组路由的请求分布。'),
  event(38,1,'billing-queue','config','计费队列调整','模拟缩短批量等待时间。'),
  event(40,1,'billing-cache','dependency','缓存分流','让模拟只读请求使用备用缓存。'),
  event(41,1,'billing-check','maintenance','计费恢复检查','抽查新一批模拟账单。'),
  event(69,2,'notification-drill','dependency','通知通道演练','暂停模拟队列。\n保留待发消息。'),
  event(71,2,'notification-check','maintenance','恢复检查','模拟通道重新接收通知。')
]
const dataset=rows=>({...META,services:SERVICES,rows})
const sample=(i,n,e,ms=100,s=0)=>row(i,s,n,e,Array(n).fill(ms))
const small=(rows,events=[])=>({telemetry:dataset(rows),events})
const cases={
  datasets:{
    single:small([sample(0,200,4)]),
    weighted:small([sample(0,10,1),sample(1,190,3)]),
    zero:small([sample(0,0,0)]),empty:small([]),
    boundary:small(rows.slice(45,60),[events[0],events[2]]),
    thresholds:small([sample(0,100,2),sample(1,100,5),sample(2,100,0,450),sample(3,100,0,700),sample(4,10000,199,449)]),
    initialCritical:small([sample(0,100,5),sample(1,100,0)]),
    stale:small([sample(0,0,0),sample(1,100,6,750),sample(2,0,0),sample(3,100,0)]),
    noAlerts:small([sample(0,100,0),sample(1,100,1)]),
    windowCarry:small(Array.from({length:5},(_,i)=>sample(i+31,100,0,800,1)))
  },
  samples:{five:[10,20,30,40,50],numeric:[1000,9,10,100],single:[42],empty:[],repeat:[8,8,8],
    twenty:Array.from({length:20},(_,i)=>i+1),twentyOne:Array.from({length:21},(_,i)=>i+1),merged:[1000,...Array(19).fill(10)]}
}
function check(d,e,mode){
  const result=validateDataset(d,e,{mode})
  if(!result.ok)throw Error(result.errors.join(','))
}
check(dataset(rows),events,'strict')
for(const c of Object.values(cases.datasets))check(c.telemetry,c.events,'fixture')
function cell(value){
  const text=Array.isArray(value)?JSON.stringify(value):String(value)
  return /[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text
}
function csv(records){
  const keys=Object.keys(records[0])
  return [keys.join(',').replace('latencies_ms','latencies_ms_json'),
    ...records.map(r=>keys.map(k=>cell(r[k])).join(','))].join('\n')+'\n'
}
const json=x=>JSON.stringify(x)+'\n'
const files={'telemetry.json':json(dataset(rows)),'telemetry.csv':csv(rows),
  'events.json':json(events),'events.csv':csv(events),'cases.json':json(cases)}
const dir=process.argv[2]?resolve(process.argv[2]):fileURLToPath(new URL('../assets/fixtures/',import.meta.url))
mkdirSync(dir,{recursive:true})
for(const name of Object.keys(files))if(existsSync(join(dir,name)))throw Error('Refusing overwrite: '+name)
for(const [name,content] of Object.entries(files))writeFileSync(join(dir,name),content,{flag:'wx'})
console.log('seed',META.seed,'rows',rows.length,'events',events.length,'files',Object.keys(files).length)
