// The plot owns its local inspection cursor, never the dashboard replay cursor.
const plots=new WeakMap()
const clock=t=>new Date(t).toISOString().slice(11,16)
function svg(doc,name,attrs={},text){
  const node=doc.createElementNS('http://www.w3.org/2000/svg',name)
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value))
  if(text!==undefined)node.textContent=text
  return node
}
function createPlot(box,latency){
  const doc=box.ownerDocument, panel=box.closest('.chart')
  const range=panel.querySelector('input'), summary=panel.querySelector('.note')
  const reading=panel.querySelector('.reading')
  const key=latency?'p95Ms':'requests', unit=latency?'ms':'次'
  let data=[],limits,marker,point,x,y,width,selected=null,signature
  const format=p=>p?.[key]==null?'暂无观测':p[key]+' '+unit+(latency?'':' · 失败 '+p.errors+' 次')
  function inspect(index){
    const p=data[index]
    if(!p)return
    selected=p.bucketEndMs
    range.value=String(index)
    reading.textContent=clock(selected)+' UTC　'+format(p)
    range.setAttribute('aria-valuetext',reading.textContent)
    if(marker){
      marker.setAttribute('transform','translate('+x(index)+' 0)')
      point.setAttribute('visibility',p[key]==null?'hidden':'visible')
      if(p[key]!=null)point.setAttribute('cy',y(p[key]))
    }
  }
  function draw(){
    width=box.clientWidth
    marker=null
    const n=data.length
    const valid=data.filter(p=>p[key]!=null)
    if(!valid.length){
      box.textContent=n?'暂无观测':'当前范围无数据'
      box.classList.add('blank')
      return
    }
    box.classList.remove('blank')
    const w=Math.max(width,260), left=48,right=w-26,base=168
    const step=(right-left)/n
    const refs=latency?[limits.p95WarningMs,limits.p95CriticalMs]:[]
    const high=Math.max(1,...refs,...valid.map(p=>p[key]))
    const scale=10**Math.floor(Math.log10(high/4))
    const tick=Math.max(1,[1,1.5,2,2.5,3,4,5,6,8,10].find(a=>a*scale>=high/4)*scale)
    const top=tick*4
    x=i=>left+step*(i+.5)
    y=v=>base-v/top*144
    const graph=svg(doc,'svg',{viewBox:'0 0 '+w+' 202',role:'img','aria-label':panel.querySelector('h2').textContent})
    const add=(tag,attrs,t)=>graph.appendChild(svg(doc,tag,attrs,t))
    add('title',{},summary.textContent)
    for(let i=0;i<=4;i++){
      const yy=y(tick*i)
      add('line',{x1:left,x2:right,y1:yy,y2:yy,stroke:'var(--line)'})
      add('text',{x:left-7,y:yy+4,'text-anchor':'end'},String(tick*i))
    }
    const count=Math.min(n,w<400?4:7)
    for(let j=0;j<count;j++){
      const i=n===96?Math.max(0,j*n/(count-1)-1):count===1?0:Math.round(j*(n-1)/(count-1))
      add('text',{class:'tick',x:x(i),y:192,'text-anchor':'middle'},clock(data[i].bucketEndMs))
    }
    if(latency){
      refs.forEach((value,i)=>add('line',{x1:left,x2:right,y1:y(value),y2:y(value),
        stroke:i?'var(--red)':'var(--amber)','stroke-dasharray':i?'3 4':'8 5'}))
      let line=''
      data.forEach((p,i)=>{
        if(p.p95Ms==null)return
        const start=data[i-1]?.p95Ms==null
        line+=(start?'M':'L')+x(i)+' '+y(p.p95Ms)+' '
        if(n<=12||start||data[i+1]?.p95Ms==null)add('circle',{cx:x(i),cy:y(p.p95Ms),r:3,fill:'var(--green)'})
      })
      add('path',{class:'series',d:line,fill:'none',stroke:'var(--green)','stroke-width':2.5,'stroke-linejoin':'round'})
    }else{
      const bw=Math.min(54,step*.76)
      data.forEach((p,i)=>{
        if(p.requests==null)return
        for(const field of ['requests','errors']){
          if(!p[field])continue
          const bar=add('rect',{class:field,x:x(i)-bw/2,width:bw,y:y(p[field]),height:base-y(p[field]),
            fill:field==='errors'?'var(--red)':'var(--blue)'})
          bar.append(svg(doc,'title',{},clock(p.bucketEndMs)+' UTC '+format(p)))
        }
        if(p.errors>0)add('line',{x1:x(i)-bw/2,x2:x(i)+bw/2,y1:y(p.errors),y2:y(p.errors),stroke:'var(--red)','stroke-width':2})
      })
    }
    marker=add('g',{class:'marker'})
    point=svg(doc,'circle',{cx:0,r:5,fill:'var(--bg)',stroke:'white','stroke-width':2})
    marker.append(svg(doc,'line',{x1:0,x2:0,y1:12,y2:base,stroke:'white','stroke-dasharray':'3 3'}),point)
    box.replaceChildren(graph)
    const index=data.findIndex(p=>p.bucketEndMs===selected)
    inspect(index<0?n-1:index)
  }
  function onInput(){inspect(range.valueAsNumber)}
  function onTap(e){
    if(!marker)return
    const rect=box.getBoundingClientRect()
    const ratio=((e.clientX-rect.left)*Math.max(width,260)/rect.width-48)/(Math.max(width,260)-74)
    inspect(Math.max(0,Math.min(data.length-1,Math.floor(data.length*ratio))))
  }
  range.addEventListener('input',onInput)
  box.addEventListener('click',onTap)
  const observer=new ResizeObserver(()=>{if(box.clientWidth!==width)draw()})
  observer.observe(box)
  function update(trend,options){
    const next=JSON.stringify([trend,latency?options.thresholds:null])
    if(signature===next)return
    signature=next
    if(selected===data.at(-1)?.bucketEndMs&&doc.activeElement!==range)selected=null
    data=trend
    limits=options.thresholds
    range.disabled=!data.length
    range.max=String(Math.max(0,data.length-1))
    const values=data.map(p=>p[key]).filter(v=>v!=null)
    const peak=values.length?Math.max(...values)+' '+unit:'—'
    summary.textContent=data.length?'最新 '+format(data.at(-1))+'　峰值 '+peak:'暂无时间桶'
    if(latency)summary.textContent+='　警告 '+limits.p95WarningMs+' / 严重 '+limits.p95CriticalMs+' ms'
    reading.textContent='—'
    range.removeAttribute('aria-valuetext')
    draw()
    if(!marker&&data.length)inspect(data.length-1)
  }
  return {update,destroy(){
    observer.disconnect()
    range.removeEventListener('input',onInput)
    box.removeEventListener('click',onTap)
    plots.delete(box)
  }}
}
function render(box,trend,options,latency){
  if(!plots.has(box))plots.set(box,createPlot(box,latency))
  plots.get(box).update(trend,options)
}
export const renderRequestsChart=(box,trend,options)=>render(box,trend,options,false)
export const renderLatencyChart=(box,trend,options)=>render(box,trend,options,true)
export const destroyChart=box=>plots.get(box)?.destroy()
