// Action format: {type, payload}. SET_ENV/SET_SERVICE/SET_EVENT_KIND use enum strings,
// SET_WINDOW numeric hours, SET_SPEED numeric multiplier, SET_CURSOR UTC milliseconds,
// SELECT_EVENT a nonblank ID, APPLY_THRESHOLDS a complete four-field draft.
// PLAY, PAUSE, TICK, CLOSE_EVENT, RESET_FILTERS and RESET_THRESHOLDS omit payload.
import {META, BUCKET_MS, WINDOWS, SPEEDS, SERVICE_IDS, DEFAULT_THRESHOLDS} from './constants.mjs'
import {validateThresholds} from './alerts.mjs'

const start=Date.parse(META.dataset_start), end=Date.parse(META.dataset_end)
const filters={environment:'all',service:'all',windowHours:24,eventKind:'all'}
const immutable=s=>Object.freeze({...s,thresholds:Object.freeze({...s.thresholds})})

export function initialState(meta){
  if(meta?.dataset_start!==META.dataset_start || meta.dataset_end!==META.dataset_end)
    throw new RangeError('数据集时间范围无效')
  return immutable({...filters,cursorMs:end,thresholds:DEFAULT_THRESHOLDS,
    selectedEventId:null,playing:false,speed:1})
}

function update(state,fields){
  if(Object.keys(fields).every(k=>state[k]===fields[k]))return state
  return Object.freeze({...state,...fields})
}

export function reducer(state,action){
  const p=action?.payload
  switch(action?.type){
    case 'SET_ENV':
      return ['all','production','staging'].includes(p)?update(state,{environment:p}):state
    case 'SET_SERVICE':
      return p==='all'||SERVICE_IDS.includes(p)?update(state,{service:p}):state
    case 'SET_EVENT_KIND':
      return ['all','alert','business'].includes(p)?update(state,{eventKind:p}):state
    case 'SET_WINDOW':
      return WINDOWS.includes(p)?update(state,{windowHours:p}):state
    case 'SET_SPEED':
      return SPEEDS.includes(p)?update(state,{speed:p}):state
    case 'SET_CURSOR':
      return Number.isSafeInteger(p)&&p>=start&&p<=end&&(p-start)%BUCKET_MS===0
        ?update(state,{cursorMs:p,playing:false}):state
    case 'SELECT_EVENT':
      return typeof p==='string'&&p.length&&p===p.trim()?update(state,{selectedEventId:p}):state
    case 'APPLY_THRESHOLDS':
    case 'RESET_THRESHOLDS': {
      const reset=action.type==='RESET_THRESHOLDS'
      if(reset&&p!==undefined)return state
      const {normalized}=validateThresholds(reset?DEFAULT_THRESHOLDS:p)
      if(!normalized||Object.keys(normalized).every(k=>normalized[k]===state.thresholds[k]))return state
      return update(state,{thresholds:Object.freeze(normalized)})
    }
  }
  if(p!==undefined)return state
  switch(action?.type){
    case 'PLAY': return update(state,{playing:true,cursorMs:state.cursorMs===end?start:state.cursorMs})
    case 'PAUSE': return update(state,{playing:false})
    case 'TICK': {
      if(!state.playing)return state
      const cursorMs=Math.min(end,state.cursorMs+BUCKET_MS)
      return update(state,{cursorMs,playing:cursorMs<end})
    }
    case 'RESET_FILTERS': return update(state,filters)
    case 'CLOSE_EVENT': return update(state,{selectedEventId:null})
    default: return state
  }
}

export function createStore(initial){
  let state=immutable(initial), notifying=false
  const listeners=new Set(), queue=[]
  function subscribe(fn){
    if(typeof fn!=='function')throw new TypeError('订阅者须为函数')
    listeners.add(fn)
    return ()=>listeners.delete(fn)
  }
  // Defer a listener's CLOSE_EVENT until the current snapshot has been delivered.
  function dispatch(action){
    queue.push(action)
    if(notifying)return
    notifying=true
    try{
      while(queue.length){
        const next=reducer(state,queue.shift())
        if(next===state)continue
        state=next
        for(const fn of [...listeners])fn(state)
      }
    }finally{
      notifying=false
      queue.length=0
    }
  }
  return {getState:()=>state,dispatch,subscribe}
}
