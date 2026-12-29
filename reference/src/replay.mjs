import {reducer} from './state.mjs'

// Route playback commands through this controller. The reducer owns all clock state.
// seek(Date.parse(meta.dataset_start)) rewinds and pauses in one update.
export function createReplayController({getState,dispatch,setTimeoutFn=setTimeout,clearTimeoutFn=clearTimeout}){
  let pending=null, destroyed=false
  function cancel(){
    const old=pending
    pending=null
    if(old)clearTimeoutFn(old.id)
  }
  function schedule(){
    const state=getState()
    if(destroyed||pending||!state.playing)return
    // Object identity also rejects callbacks from a previous timer with a reused ID.
    const token={}
    pending=token
    token.id=setTimeoutFn(()=>{
      if(destroyed||pending!==token)return
      pending=null
      if(!getState().playing)return
      dispatch({type:'TICK'})
      schedule()
    },800/state.speed)
  }
  function command(type,payload){
    if(destroyed)return
    const action={type,payload}
    const current=getState()
    if(reducer(current,action)===current){
      if(type==='PLAY')schedule()
      return
    }
    cancel()
    dispatch(action)
    schedule()
  }
  function destroy(){
    if(destroyed)return
    destroyed=true
    cancel()
    if(getState().playing)dispatch({type:'PAUSE'})
  }
  return {play:()=>command('PLAY'),pause:()=>command('PAUSE'),
    seek:ms=>command('SET_CURSOR',ms),setSpeed:speed=>command('SET_SPEED',speed),destroy}
}
