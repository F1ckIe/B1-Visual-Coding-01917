import {renderRequestsChart,renderLatencyChart,destroyChart} from './charts.mjs'
const number=new Intl.NumberFormat('zh-CN')
const count=n=>n==null?'—':number.format(n)
const pct=n=>n==null?'—':n.toFixed(2)+'%'
const ms=n=>n==null?'—':n+' ms'
const stamp=t=>new Date(t).toISOString().slice(5,16).replace('T',' ')
const states={healthy:'✓ 健康',warning:'▲ 警告',critical:'◆ 严重',unknown:'○ 无观测'}
const actions={trigger:'触发',escalate:'升级',downgrade:'降级',recover:'恢复'}
const kinds={release:'发布',config:'配置',dependency:'依赖',maintenance:'维护'}
const emptyText={'no-match':'没有匹配的实例，请检查环境和服务。','no-completed-buckets':'尚无完成的时间桶。','no-rows':'当前范围无数据。'}
const get=(root,id)=>root.querySelector('#'+id)
function text(el,value){if(el.textContent!==String(value))el.textContent=value}
function make(parent,tag,value,cls){
  const el=parent.ownerDocument.createElement(tag)
  if(cls)el.className=cls
  text(el,value)
  parent.append(el)
  return el
}
function keyed(list,items,key,paint){
  const nodes=new Map(Array.from(list.children,n=>[n.dataset.key,n]))
  const keep=new Set(items.map(i=>i[key]))
  for(const [id,node] of nodes)if(!keep.has(id))node.remove()
  items.forEach((item,i)=>{
    const id=item[key]
    const li=nodes.get(id)??list.ownerDocument.createElement('li')
    li.dataset.key=id
    if(list.children[i]!==li)list.insertBefore(li,list.children[i]??null)
    paint(li,item)
  })
}
function service(li,s){
  if(!li.children.length){
    make(li,'strong',s.display_name+' · '+s.service_id)
    make(li,'span','')
    make(li,'span','','note')
    make(li,'span','','note')
    const b=make(li,'button','查看服务')
    b.type='button'
    b.dataset.service=s.service_id
    b.setAttribute('aria-label','查看服务 '+s.display_name)
  }
  const [,status,values,last]=li.children
  status.className=s.status
  text(status,states[s.status]+(s.stale&&s.lastObservedAt?'（本桶无观测）':''))
  text(values,s.environment+'　'+count(s.requests)+' 次 · 错误率 '+pct(s.errorRatePct)+' · p95 '+ms(s.p95Ms))
  text(last,s.lastObservedAt?'最近观测 '+stamp(s.lastObservedAt)+' UTC':'暂无有效观测')
}
function eventRow(li,e,selected){
  if(!li.children.length){
    const time=make(li,'time',stamp(e.timestamp)+' UTC','note')
    time.dateTime=e.timestamp
    make(li,'strong','')
    make(li,'span',e.service_id)
    const b=make(li,'button','详情')
    b.type='button'
    b.dataset.event=e.event_id
    b.setAttribute('aria-controls','detail')
    b.setAttribute('aria-label',stamp(e.timestamp)+' '+e.service_id+' 事件详情')
  }
  const [,title,,button]=li.children
  title.className=e.kind==='alert'?e.current:'blue'
  text(title,e.kind==='alert'?states[e.current]+' · '+actions[e.transition]:'◇ '+kinds[e.kind]+' · '+e.title)
  button.setAttribute('aria-expanded',String(selected))
}
function detail(root,e){
  const panel=get(root,'detail'), fields=get(root,'detail-fields')
  const signature=JSON.stringify(e)
  if(fields.dataset.snapshot===signature)return
  fields.dataset.snapshot=signature
  panel.hidden=!e
  fields.replaceChildren()
  if(!e)return
  const field=(k,v)=>{make(fields,'dt',k);make(fields,'dd',v)}
  field('事件编号',e.event_id)
  field('来源',e.kind==='alert'?'派生告警':'模拟业务 · '+kinds[e.kind])
  field('时间',e.timestamp)
  field('实例',e.service_id+' / '+e.environment)
  if(e.kind!=='alert'){
    field('标题',e.title)
    field('说明',e.description)
    return
  }
  field('状态',states[e.previous]+' → '+states[e.current]+' · '+actions[e.transition])
  field('实测','错误率 '+pct(e.errorRatePct)+' · p95 '+ms(e.p95Ms))
  const t=e.thresholds
  field('警告阈值',pct(t.errorWarningPct)+' / '+ms(t.p95WarningMs))
  field('严重阈值',pct(t.errorCriticalPct)+' / '+ms(t.p95CriticalMs))
  field('判定',e.matched.length?e.matched.map(m=>m==='p95Ms'?'p95 延迟':'错误率').join('、')+' 达到阈值':'两项均低于警告阈值')
}
export function renderLoadState(root,phase,message=''){
  const ready=phase==='ready', error=phase==='error'
  get(root,'loading').hidden=phase!=='loading'
  get(root,'load-error').hidden=!error
  text(get(root,'error-message'),message)
  get(root,'retry').disabled=!error
  get(root,'results').setAttribute('aria-busy',String(phase==='loading'))
  for(const id of ['filters','threshold-fields','replay','event-kind','close-detail','empty-reset'])get(root,id).disabled=!ready
  get(root,'results').inert=!ready
}
export function renderDashboard(root,vm){
  const {scope:s,cards:c,replay:r}=vm
  const set=(id,value)=>text(get(root,id),value)
  set('dataset-range',new Date(r.start).getUTCFullYear()+' · '+stamp(r.start)+' — '+stamp(r.end))
  set('scope-range',stamp(s.from)+' — '+stamp(s.to))
  set('cursor',stamp(r.cursorMs))
  get(root,'play').dataset.playing=String(r.playing)
  get(root,'seek').dataset.start=String(r.start)
  get(root,'seek').dataset.stepMs=String(r.bucketMs)
  set('play',r.playing?'Ⅱ 暂停':'▶ 播放')
  for(const [id,value] of Object.entries({environment:s.environment,service:s.service,speed:r.speed,seek:(r.cursorMs-r.start)/r.bucketMs})){
    const control=get(root,id)
    if(control.value!==String(value))control.value=String(value)
  }
  get(root,'seek').setAttribute('aria-valuetext',stamp(r.cursorMs)+' UTC')
  for(const b of root.querySelectorAll('[data-hours]'))b.setAttribute('aria-pressed',String(+b.dataset.hours===s.windowHours))
  for(const b of root.querySelectorAll('[data-kind]'))b.setAttribute('aria-pressed',String(b.dataset.kind===vm.eventKind))
  get(root,'empty').hidden=!vm.empty
  set('empty-message',emptyText[vm.empty]??'')
  set('card-requests',count(c.requests))
  set('card-errorRatePct',pct(c.errorRatePct))
  set('note-errorRatePct',c.hasRows?count(c.errors)+' 失败 / '+count(c.requests)+' 请求':'失败 / 请求')
  set('card-p95Ms',count(c.p95Ms))
  set('card-activeAlerts',count(c.activeAlerts))
  renderRequestsChart(get(root,'volume-plot'),vm.trends,vm)
  renderLatencyChart(get(root,'latency-plot'),vm.trends,vm)
  keyed(get(root,'services'),vm.services,'service_id',service)
  keyed(get(root,'timeline'),vm.timeline,'event_id',(li,e)=>eventRow(li,e,vm.selectedEvent?.event_id===e.event_id))
  get(root,'services-empty').hidden=!!vm.services.length
  get(root,'events-empty').hidden=!!vm.timeline.length
  detail(root,vm.selectedEvent)
}

// Local UI adapter only. The host handles threshold drafts, retry and invalid selections.
export function bindControls(root,dispatch,controller){
  const send=(type,payload)=>dispatch({type,payload})
  function click(e){
    const b=e.target.closest('button')
    if(!b||b.matches(':disabled'))return
    if(b.dataset.hours)return send('SET_WINDOW',+b.dataset.hours)
    if(b.dataset.kind)return send('SET_EVENT_KIND',b.dataset.kind)
    if(b.dataset.service)return send('SET_SERVICE',b.dataset.service)
    if(b.dataset.event){
      send('SELECT_EVENT',b.dataset.event)
      if(!get(root,'detail').hidden)get(root,'close-detail').focus()
    }
    if(b.id==='close-detail'){
      const opener=root.querySelector('[data-event][aria-expanded=true]')
      send('CLOSE_EVENT')
      opener?.focus()
    }
    if(b.id==='reset-filters'||b.id==='empty-reset')send('RESET_FILTERS')
    if(b.id==='play')(b.dataset.playing==='true'?controller.pause():controller.play())
    if(b.id==='rewind')controller.seek(+get(root,'seek').dataset.start)
  }
  function change({target:t}){
    if(t.id==='environment')send('SET_ENV',t.value)
    if(t.id==='service')send('SET_SERVICE',t.value)
    if(t.id==='speed')controller.setSpeed(+t.value)
  }
  function input({target:t}){
    if(t.id==='seek')controller.seek(+t.dataset.start+t.valueAsNumber*Number(t.dataset.stepMs))
  }
  root.addEventListener('click',click)
  root.addEventListener('change',change)
  root.addEventListener('input',input)
  return ()=>{
    root.removeEventListener('click',click)
    root.removeEventListener('change',change)
    root.removeEventListener('input',input)
    for(const id of ['volume-plot','latency-plot'])destroyChart(get(root,id))
  }
}
