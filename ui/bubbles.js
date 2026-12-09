"use strict";
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const num = n => String(n).padStart(2,"0");
const formatShare=value=>new Intl.NumberFormat("zh-CN",{style:"percent",maximumFractionDigits:1}).format(value);
function createBubbleMap(){
  const hues = [208,292,266,225,214,330,252,236];
  const activities = [
    [/徒步|绿道/,208],[/厨房|做饭|烹饪/,292],[/分区|分组|双场地/,252],
    [/桌游/,266],[/羽毛球/,225],[/野餐/,214],[/陶艺|做陶/,330],[/天文馆/,236]
  ];
  const shortTitles=new Map([["运动与安静活动分区自由选择","自由分区"],["天文馆球幕电影","天文馆"]]);
  let choices=[];
  const reducedMotion=matchMedia("(prefers-reduced-motion:reduce)");
  const glassCanvas=$("glass");
  let renderGlass=makeGlassRenderer(glassCanvas);
  let orbs=[], fieldWidth=0, fieldHeight=0, frame=0, last=0, elapsed=0;
  const light={x:0,y:0}, targetLight={x:0,y:0};
  const space=$("space");
  space.classList.toggle("optical",Boolean(renderGlass));
  glassCanvas.addEventListener("webglcontextlost",event=>{
    event.preventDefault();renderGlass=null;space.classList.remove("optical");
  });
  glassCanvas.addEventListener("webglcontextrestored",()=>{
    renderGlass=makeGlassRenderer(glassCanvas);space.classList.toggle("optical",Boolean(renderGlass));requestFrame();
  });
  function requestFrame(){
    if(!frame && space.clientWidth>0 && !document.hidden)frame=requestAnimationFrame(animate);
  }
  function animate(now){
    frame=0;
    if(!space.clientWidth||document.hidden||!fieldWidth||!fieldHeight){last=0;return}
    const dt=last?Math.min((now-last)/1000,.08):0;
    last=now;
    if(!reducedMotion.matches)elapsed+=dt;
    const smooth=1-Math.exp(-12*dt);
    light.x+=(targetLight.x-light.x)*smooth;light.y+=(targetLight.y-light.y)*smooth;
    let settling=Math.abs(targetLight.x-light.x)+Math.abs(targetLight.y-light.y)>.001;
    const dpr=window.devicePixelRatio||1;
    const chart=space.getBoundingClientRect();
    for(const o of orbs){
      const phase=elapsed*o.speed+o.phase;
      o.lift=Math.sin(phase);
      const dy=o.amplitude*o.lift, dx=o.amplitude*.47*Math.sin(phase*.78+o.phase);
      const zoom=o.held ? .974 : (o.over ? 1.022 : 1);
      o.zoom+=(zoom-o.zoom)*smooth;
      settling ||= Math.abs(zoom-o.zoom)>.0001;
      // Let the browser rasterize the labels at their display positions and normal font size.
      const left=Math.round((chart.left+o.x+dx-o.r)*dpr)/dpr-chart.left;
      const top=Math.round((chart.top+o.y+dy-o.r)*dpr)/dpr-chart.top;
      o.anchor.style.left=left+"px";o.anchor.style.top=top+"px";
      o.cx=left+o.r;o.cy=top+o.r;o.renderRadius=o.r*o.zoom;
    }
    if(renderGlass)renderGlass(orbs,light,elapsed);
    if(!reducedMotion.matches||settling)requestFrame();else last=0;
  }
  space.addEventListener("pointermove",event=>{
    const rect=space.getBoundingClientRect();
    targetLight.x=((event.clientX-rect.left)/rect.width-.5)*.60;
    targetLight.y=((event.clientY-rect.top)/rect.height-.5)*.45;
    requestFrame();
  });
  space.addEventListener("pointerleave",()=>{targetLight.x=targetLight.y=0;requestFrame()});
  document.addEventListener("visibilitychange",()=>{last=0;requestFrame()});
  function drawMap(items, interactive=true, empty="暂无发言"){
    choices=items;
    $("bubbles").innerHTML=choices.map(g=>{
      const share=formatShare(g.share);
      const label=escapeHTML(g.title)+"，"+(interactive?g.count+"人，":"")+share;
      const content=`<strong>${escapeHTML(shortTitles.get(g.title)??g.title)}</strong><span>${share}</span>`;
      const tag=interactive?"button":"div";
      const action=interactive?` data-action="group" data-id="${g.index}"`:"";
      const hue=activities.find(([pattern])=>pattern.test(g.title))?.[1]??hues[g.index%hues.length];
      return `<div class="anchor" style="--h:${hue}"><${tag} class="orb"${action} aria-label="${label}">${content}</${tag}></div>`;
    }).join("") || `<p class="empty">${escapeHTML(empty)}</p>`;
    orbs=choices.map((g,i)=>{
      const anchor=$("bubbles").children[i],button=anchor.firstElementChild;
      const hue=Number(anchor.style.getPropertyValue("--h"));
      const tint=[0,120,240].map(degrees=>.994+.005*Math.cos((hue-degrees)*Math.PI/180));
      const orb={anchor,tint,phase:i*2.399,speed:.93+(i%4)*.09,zoom:1,over:false,held:false};
      if(interactive)for(const [event,key,value] of [["pointerenter","over",true],["pointerleave","over",false],
          ["pointerdown","held",true],["pointerup","held",false],["pointercancel","held",false],["pointerleave","held",false]]){
        button.addEventListener(event,()=>{orb[key]=value;requestFrame()});
      }
      return orb;
    });
    layout();
  }
  function layout(){
    const field=$("space"),w=field.clientWidth;
    const phone=w>0 && w<580 && Boolean(field.closest("#resultsView"));
    const columns=w<430?2:3;
    // Reserve space for touch targets and outside labels on short phone screens.
    field.style.minHeight=phone?Math.max(330,Math.ceil(choices.length/columns)*103)+"px":"";
    const h=field.clientHeight;
    fieldWidth=w;fieldHeight=h;
    if(!w||!h)return;
    requestFrame();
    if(!choices.length)return;
    // A loose constellation for a small assembly. Larger sets get a regularly spaced grid.
    let points=[[.31,.38],[.63,.39],[.48,.74],[.83,.64],[.13,.69],[.79,.16],[.69,.84],[.49,.15]];
    if(choices.length===1)points=[[.5,.5]];
    else if(choices.length===2)points=[[.34,.5],[.7,.5]];
    else if(choices.length>points.length){
      const cols=Math.ceil(Math.sqrt(choices.length*w/h)), rows=Math.ceil(choices.length/cols);
      points=choices.map((_,i)=>[((i%cols)+.5)/cols,(Math.floor(i/cols)+.5)/rows]);
    }
    const portrait=phone||(w<580 && h>w);
    if(portrait && choices.length>1){
      const cols=phone?columns:choices.length<=3?1:Math.ceil(Math.sqrt(choices.length*w/h));
      const rows=Math.ceil(choices.length/cols);
      points=choices.map((_,i)=>{
        const row=Math.floor(i/cols),inRow=Math.min(cols,choices.length-row*cols);
        return [((i%cols)+.5)/inRow,(row+.5)/rows];
      });
    }
    const nodes=choices.map((g,i)=>({x:w*points[i][0],y:h*points[i][1],r:Math.sqrt(g.share)}));
    let scale=Math.min(w*(portrait?.36:.145),h*.24)/Math.max(...nodes.map(n=>n.r));
    const clearance=Math.min(16,h*.028);
    nodes.forEach((n,i)=>{
      scale=Math.min(scale,(Math.min(n.x,w-n.x,n.y,h-n.y)-clearance)/n.r);
      for(const other of nodes.slice(0,i))scale=Math.min(scale,(Math.hypot(n.x-other.x,n.y-other.y)-2*clearance)/(n.r+other.r));
    });
    nodes.forEach((n,i)=>{
      const o=orbs[i],el=o.anchor,d=Math.max(1,2*n.r*scale);
      o.x=n.x;o.y=n.y;o.r=d/2;o.amplitude=Math.min(clearance*.80,5+d*.035);
      el.style.setProperty("--d",d+"px");
      el.classList.toggle("outside-label",phone && d<74);
      if(phone)el.style.setProperty("--label-width",Math.max(44,w/columns-24)+"px");
      el.style.left=(n.x-o.r)+"px";el.style.top=(n.y-o.r)+"px";
    });
  }
  new ResizeObserver(layout).observe($("space"));
  reducedMotion.addEventListener("change",()=>{last=0;requestFrame()});
  return drawMap;
}
