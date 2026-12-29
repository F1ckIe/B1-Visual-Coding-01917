import {loadDataset} from './data.mjs'
import {initialState,createStore} from './state.mjs'
import {validateThresholds} from './alerts.mjs'
import {selectViewModel} from './selectors.mjs'
import {createReplayController} from './replay.mjs'
import {bindControls,renderDashboard,renderLoadState} from './views.mjs'

const root=document
const el=id=>root.getElementById(id)
const form=el('thresholds'),toggle=el('toggle-thresholds')
let generation=0, teardown=null, request=null

function mount(dataset){
  const store=createStore(initialState(dataset.meta))
  const controller=createReplayController(store)
  const listeners=new AbortController()
  const on=(target,event,fn)=>target.addEventListener(event,fn,{signal:listeners.signal})
  const unbind=bindControls(root,store.dispatch,controller)
  const fields=Array.from(form.querySelectorAll('input'))
  const notify=message=>{el('notice').textContent=message}
  const timeline=el('timeline')
  function updateHint(){
    const count=timeline.childElementCount
    el('timeline-hint').textContent=count
      ?count+' 条 · 最新优先'+(timeline.scrollHeight>timeline.clientHeight?' · 向下滚动查看更多':''):''
  }
  const observer=new ResizeObserver(updateHint)
  observer.observe(timeline)
  function render(state){
    const vm=selectViewModel(dataset,state)
    const previous=root.activeElement
    const wasInside=el('detail').contains(previous)
    renderDashboard(root,vm)
    updateHint()
    if(vm.selectedEventInvalid){
      notify('所选事件已不在当前范围，详情已关闭。')
      if(wasInside||!previous?.isConnected)el('event-kind').querySelector('[aria-pressed=true]').focus()
      store.dispatch({type:'CLOSE_EVENT'})
    }else if(previous?.id==='empty-reset'&&!vm.empty)el('environment').focus()
  }
  const unsubscribe=store.subscribe(render)
  function errors(messages){
    for(const field of fields){
      const message=messages[field.name]||''
      el(field.name+'-error').textContent=message
      field.setAttribute('aria-invalid',String(Boolean(message)))
    }
  }
  function editor(open){
    form.hidden=!open
    toggle.setAttribute('aria-expanded',String(open))
    errors({})
    for(const field of fields)field.value=store.getState().thresholds[field.name]
    if(open)fields[0].focus()
    else toggle.focus()
  }
  on(toggle,'click',()=>editor(form.hidden))
  on(el('cancel-thresholds'),'click',()=>editor(false))
  on(el('reset-thresholds'),'click',()=>{
    notify('已恢复默认告警阈值。')
    store.dispatch({type:'RESET_THRESHOLDS'})
    editor(false)
  })
  on(form,'submit',event=>{
    event.preventDefault()
    const result=validateThresholds(Object.fromEntries(new FormData(form)))
    errors(result.errors)
    if(!result.ok){
      fields.find(field=>result.errors[field.name])?.focus()
      return
    }
    notify('已应用告警阈值。')
    store.dispatch({type:'APPLY_THRESHOLDS',payload:result.normalized})
    editor(false)
  })
  on(root,'keydown',event=>{
    if(event.key!=='Escape')return
    if(!form.hidden&&form.contains(event.target))editor(false)
    else if(!el('detail').hidden)el('close-detail').click()
    else if(!form.hidden)editor(false)
  })
  teardown=()=>{
    observer.disconnect()
    unsubscribe()
    controller.destroy()
    unbind()
    listeners.abort()
    form.hidden=true
    toggle.setAttribute('aria-expanded','false')
  }
  renderLoadState(root,'ready')
  render(store.getState())
}

function stop(){
  generation++
  request?.abort()
  teardown?.()
  teardown=null
}
async function load(){
  stop()
  const ticket=generation
  const abort=new AbortController()
  request=abort
  el('notice').textContent=''
  renderLoadState(root,'loading')
  let dataset
  try{
    dataset=await loadDataset(url=>fetch(url,{signal:abort.signal,cache:'no-store'}))
  }catch(error){
    if(ticket!==generation)return
    abort.abort()
    const message=/请求失败|不可用/.test(error.message)
      ?'无法读取模拟数据，请检查本地服务后重试。':'模拟数据格式或完整性校验失败，请检查数据后重试。'
    renderLoadState(root,'error',message)
    el('retry').focus()
    return
  }
  if(ticket!==generation)return
  mount(dataset)
  if(ticket>1)el('environment').focus()
}
el('retry').addEventListener('click',load)
window.addEventListener('pagehide',stop)
window.addEventListener('pageshow',event=>{if(event.persisted)load()})
load()
