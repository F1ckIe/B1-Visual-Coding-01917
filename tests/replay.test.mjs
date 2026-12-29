import test from 'node:test'
import assert from 'node:assert/strict'
import {META} from '../reference/src/constants.mjs'
import {initialState,createStore} from '../reference/src/state.mjs'
import {createReplayController} from '../reference/src/replay.mjs'

const time=i=>Date.UTC(2026,11,20,0,15*i)
function setup(){
  const store=createStore(initialState(META))
  let id=0
  const pending=new Map()
  const controller=createReplayController({...store,
    setTimeoutFn(fn,ms){
      assert.equal(pending.size,0)
      pending.set(id,{fn,ms})
      return id++
    },
    clearTimeoutFn:key=>pending.delete(key)
  })
  function current(){return [...pending.values()][0]}
  function fire(){
    assert.equal(pending.size,1)
    const [key,{fn}]=pending.entries().next().value
    pending.delete(key)
    fn()
  }
  return {...controller,fire,current,state:store.getState,subscribe:store.subscribe}
}
test('U19 double play, stale callbacks, seek and destroy',()=>{
  const c=setup()
  c.play()
  const a=c.current()
  c.play()
  assert.equal(c.current(),a)
  assert.equal(a.ms,800)
  assert.equal(c.state().cursorMs,time(0))
  c.pause()
  assert.equal(c.current(),undefined)
  c.play()
  a.fn()
  assert.equal(c.state().cursorMs,time(0))
  c.fire()
  assert.equal(c.state().cursorMs,time(1))
  const b=c.current()
  c.seek(time(42))
  b.fn()
  assert.equal(c.state().cursorMs,time(42))
  assert.equal(c.state().playing,false)
  assert.equal(c.current(),undefined)
  c.play()
  const old=c.current()
  c.destroy()
  const end=c.state()
  assert.equal(end.playing,false)
  c.seek(time(0)); c.play(); c.pause(); c.setSpeed(4); c.destroy(); old.fn()
  assert.equal(c.current(),undefined)
  assert.equal(c.state(),end)
})
test('U19 all 96 ticks and automatic pause, restart at zero',()=>{
  const c=setup()
  let changes=0
  c.subscribe(()=>changes++)
  c.play()
  for(let i=1;i<=96;i++){
    c.fire()
    assert.equal(c.state().cursorMs,time(i))
    assert.equal(c.state().playing,i<96)
  }
  assert.equal(changes,97)
  assert.equal(c.current(),undefined)
  c.play()
  assert.equal(c.state().cursorMs,time(0))
  c.seek(time(0))
  assert.equal(c.state().playing,false)
  assert.equal(c.current(),undefined)
})
test('U20 speed changes, invalid commands and timer identity',()=>{
  const c=setup()
  c.play()
  for(const speed of [2,4,1,4]){
    const before=c.current()
    c.setSpeed(speed)
    before.fn()
    assert.equal(c.state().cursorMs,time(0))
    assert.equal(c.current().ms,800/speed)
  }
  const saved=c.current(),state=c.state()
  for(const s of [4,3,0,'2',NaN])c.setSpeed(s)
  for(const ms of [time(-1),time(97),time(2)+1,null,Infinity])c.seek(ms)
  assert.equal(c.current(),saved)
  assert.equal(c.state(),state)
  c.fire()
  saved.fn()
  assert.equal(c.state().cursorMs,time(1))
  c.pause()
  c.setSpeed(2)
  assert.equal(c.current(),undefined)
  c.play()
  assert.equal(c.current().ms,400)
})
