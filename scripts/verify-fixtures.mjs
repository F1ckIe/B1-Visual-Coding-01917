// Independent audit. Only Node built-ins, no runtime or generator imports.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const dir=process.argv[2]||fileURLToPath(new URL('../assets/fixtures/',import.meta.url))
function read(name){
  const bytes=readFileSync(resolve(dir,name))
  const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  assert.ok(Buffer.from(s).equals(bytes)&&s.endsWith('\n')&&!s.includes('\r'))
  return s
}
// Quoted fields may include delimiters, doubled quotes and line breaks.
function decode(text){
  const records=[]
  let record=[],field='',quoted=false,closed=false
  for(let i=0;i<text.length;i++){
    const ch=text[i]
    if(quoted){
      if(ch!=='"')field+=ch
      else if(text[i+1]==='"'){field+='"';i++}
      else{quoted=false;closed=true}
    }else if(ch===','||ch==='\n'){
      record.push(field)
      field=''
      closed=false
      if(ch==='\n'){records.push(record);record=[]}
    }else{
      assert.ok(!closed)
      if(ch==='"'){assert.equal(field,'');quoted=true}
      else field+=ch
    }
  }
  assert.ok(!quoted&&!closed&&!record.length&&!field)
  return records
}
const data=JSON.parse(read('telemetry.json')), events=JSON.parse(read('events.json'))
const cases=JSON.parse(read('cases.json'))
const expected=JSON.parse(readFileSync(new URL('../tests/expected_results.json',import.meta.url)))
const {rows,...meta}=data
const names=['api-gateway','billing','notification']
const env=['production','production','staging']
assert.deepEqual(meta,{schema_version:1,dataset_id:'tide-20261220-v1',seed:1092101917,
  dataset_start:'2026-12-20T00:00:00Z',dataset_end:'2026-12-21T00:00:00Z',bucket_minutes:15,
  services:names.map((service_id,i)=>({service_id,display_name:['API 网关','计费服务','通知服务'][i],environment:env[i]}))})
const keys='bucket_start,bucket_end,service_id,environment,request_count,error_count,latencies_ms'.split(',')
const eventKeys='event_id,timestamp,service_id,environment,kind,title,description'.split(',')
const [header,...csv]=decode(read('telemetry.csv'))
assert.deepEqual(header,[...keys.slice(0,6),'latencies_ms_json'])
assert.equal(rows.length,288)
assert.equal(csv.length,288)
const iso=i=>new Date(Date.UTC(2026,11,20,0,15*i)).toISOString().slice(0,19)+'Z'
const rank=a=>a.length?[...a].sort((x,y)=>x-y)[Math.ceil(a.length*95/100)-1]:null
const anomalies=[]
for(const [i,r] of rows.entries()){
  const k=Math.floor(i/3),s=i%3
  assert.deepEqual(Object.keys(r),keys)
  const {bucket_start:start,bucket_end:end,service_id:id,environment:environment,request_count:n,error_count:e,latencies_ms:a}=r
  assert.deepEqual([start,end,id,environment],[iso(k),iso(k+1),names[s],env[s]])
  assert.ok(Number.isSafeInteger(n)&&Number.isSafeInteger(e)&&e>=0&&e<=n)
  assert.ok(Array.isArray(a)&&a.length===n&&a.every(ms=>Number.isInteger(ms)&&ms>=1&&ms<=5000))
  assert.deepEqual(csv[i],[start,end,id,environment,String(n),String(e),JSON.stringify(a)])
  const t=start.slice(11,16),p=rank(a)
  if(s===0&&t>='04:00'&&t<'05:15'){
    assert.ok(n>0&&p<450)
    assert.ok(t>='04:30'&&t<'05:00'?100*e>=6*n:100*e>=3*n&&100*e<=4*n)
  }else if(s===1&&t>='09:00'&&t<'10:00'){
    assert.ok(100*e<2*n&&(t<'09:30'?p>=500&&p<=600:p>=750))
  }else if(s===2&&t==='17:00')assert.ok(n>0&&100*e>=5*n&&p>=700)
  else if(s===2&&t==='17:15')assert.deepEqual([n,e,a,p],[0,0,[],null])
  else{assert.ok(n>0&&100*e<2*n&&p<450);continue}
  anomalies.push([id,t,n,e,p])
}
assert.equal(anomalies.length,11)
console.log('service,startUTC,requests,errors,p95ms')
for(const a of anomalies)console.log(a.join(','))
const eventCSV=decode(read('events.csv'))
assert.deepEqual(eventCSV,[eventKeys,...events.map(e=>eventKeys.map(k=>e[k]))])
const ids=new Set(),services=new Set(),kinds=new Set()
let last=''
for(const e of events){
  assert.deepEqual(Object.keys(e),eventKeys)
  assert.ok(Object.values(e).every(x=>typeof x==='string'&&x.trim()))
  assert.ok(/^evt-\S+$/.test(e.event_id)&&!ids.has(e.event_id))
  assert.ok(Array.from({length:96},(_,i)=>iso(i+1)).includes(e.timestamp))
  assert.ok(e.timestamp+e.event_id>last)
  last=e.timestamp+e.event_id
  assert.equal(env[names.indexOf(e.service_id)],e.environment)
  ids.add(e.event_id);services.add(e.service_id);kinds.add(e.kind)
}
assert.equal(services.size,3)
assert.deepEqual([...kinds].sort(),['config','dependency','maintenance','release'])
const totals=rs=>[rs.reduce((a,r)=>a+r.request_count,0),rs.reduce((a,r)=>a+r.error_count,0)]
for(const name of ['single','weighted']){
  const rs=cases.datasets[name].telemetry.rows
  assert.deepEqual(rs.map(r=>[r.request_count,r.error_count]),expected.counts[name])
  assert.deepEqual(totals(rs),[200,4])
  assert.ok(rs.every(r=>r.latencies_ms.length===r.request_count))
}
const samples=cases.samples
assert.deepEqual(samples.five,[10,20,30,40,50])
assert.deepEqual(['five','numeric','single','empty','repeat','twenty','twentyOne','merged'].map(k=>rank(samples[k])),expected.p95.map(x=>x[1]))
assert.deepEqual(cases.datasets.boundary.events.map(e=>e.timestamp.slice(11,16)),expected.boundary.events)
for(const [i,r] of cases.datasets.thresholds.telemetry.rows.entries()){
  assert.deepEqual([100*r.error_count/r.request_count,rank(r.latencies_ms)],expected.severityPctMs[i].slice(0,2))
}
console.log('seed',meta.seed,'rows',rows.length,'events',events.length,'JSON/CSV equal')
console.log('fixture 4/200 =',100*4/200,'% five p95',rank(samples.five),'ms')
const all=[...totals(rows),rank(rows.flatMap(r=>r.latencies_ms))]
console.log('whole day requests/errors/p95ms',...all)
