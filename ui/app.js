"use strict";
let data, groups=[], choices=[], others=[], current="map", editId, oldText, timer, loading=false;
let screenVersion=0;
const drawMap=createBubbleMap();
function presentedRows(){return data.shownRows||data.rows}
function pct(count){return new Intl.NumberFormat("zh-CN",{style:"percent",maximumFractionDigits:1}).format(count/Object.keys(presentedRows()).length)}
function paint(state){
  clearTimeout(timer);
  const version=screenVersion;
  if(!state.archive&&(state.busy||state.room))timer=setTimeout(async()=>{
    try{const api=window.pywebview.api;const next=await (state.demo?api.meeting_snapshot("demo"):api.snapshot());if(version===screenVersion)paint(next)}
    catch(err){if(version===screenVersion)showError(err)}
  },1800);
  if(data && JSON.stringify(state)===JSON.stringify(data))return;
  data=state;
  const topic=data.demo?data.topic:data.room.topic;
  document.querySelector(".topic").textContent=topic;
  document.querySelector(".topic").title=topic;
  $("meetingState").textContent=data.demo?"演示":data.room.closed?"已结束":"";
  $("meetingState").hidden=!$("meetingState").textContent;
  $("hosting").hidden=!data.hasInvite;
  $("hosting").textContent=data.room?.closed?"参与链接":"邀请参与";
  $("analyze").hidden=Boolean(data.archive);
  groups=(data.result?.groups??[]).map((g,i)=>{
    const people=data.result.members.filter(m=>m.key===g.key).sort((a,b)=>a.id-b.id);
    return {...g,people,index:i,count:people.length,share:people.length/Object.keys(presentedRows()).length};
  });
  choices=groups.filter(g=>g.kind==="明确首选").sort((a,b)=>b.people.length-a.people.length);
  others=groups.filter(g=>g.kind!=="明确首选");
  $("analyze").disabled=data.busy||!Object.keys(data.rows).length;
  $("analyze").classList.toggle("busy",data.busy);
  $("analyze").lastElementChild.textContent=data.busy?"正在归纳":"重新归纳";
  const shown=data.shownRows?"；图中显示上一轮已核对的 "+Object.keys(data.shownRows).length+" 人。":"";
  $("feedback").textContent=(data.error || (data.busy?"已收到 "+Object.keys(data.rows).length+" 人发言，正在归纳…":""))+shown;
  $("feedback").hidden=!$("feedback").textContent;
  renderView();
}
function showError(error){$("feedback").hidden=false;$("feedback").textContent="操作未完成："+String(error)}
function switchTo(view){current=view;renderView()}
function renderView(){
  if(!data)return;
  document.querySelector("main").classList.toggle("map-layout",current==="map");
  document.querySelectorAll("[data-view]").forEach(b=>{b.classList.toggle("current",b.dataset.view===current);b.setAttribute("aria-current",b.dataset.view===current?"page":"false")});
  $("mapView").hidden=current!=="map";$("listView").hidden=current==="map";
  if(current==="map"){
    const empty=Object.keys(data.rows).length?(data.busy?"正在归纳发言…":"已收到发言，尚无明确首选。"):"暂无发言";
    drawMap(choices,true,empty);return;
  }
  const entry=(title,meta,action,id)=>`<button class="entry" data-action="${action}" data-id="${id}"><strong>${escapeHTML(title)}</strong><small>${escapeHTML(meta)}</small></button>`;
  let items;
  if(current==="other")items=others.map(g=>entry(g.title,`${g.kind} · ${g.people.length} 人 · ${pct(g.people.length)}`,"group",g.index));
  if(current==="people")items=Object.entries(data.rows).map(([id,text])=>data.room?
    `<article class="entry"><strong>${num(id)} 号成员</strong><small>${escapeHTML(text)}</small></article>`:
    entry(`${num(id)} 号成员`,text,"edit",id));
  $("listView").innerHTML=items.length?`<div class="entries">${items.join("")}</div>`:'<p class="empty">本轮暂无可显示的条目。</p>';
}
function openDialog(id){
  const d=$(id);d.classList.remove("closing");if(!d.open)d.showModal();d.scrollTop=0;
}
function closeDialog(d){
  if(!d.open||d.classList.contains("closing"))return;
  d.classList.add("closing");setTimeout(()=>{d.close();d.classList.remove("closing")},matchMedia("(prefers-reduced-motion: reduce)").matches?0:150);
}
function note(title,sources){
  return `<div class="note"><b>${escapeHTML(title)}</b>${sources.map(s=>`<p><span class="source">${num(s.id)} 号</span>${escapeHTML(s.quote)}</p>`).join("")}</div>`;
}
function speeches(sources){
  if(data.room)return sources.map(s=>`<article class="speech"><small>${num(s.id)} 号成员</small>${escapeHTML(presentedRows()[s.id])}</article>`).join("");
  return sources.map(s=>`<button class="speech" data-action="edit" data-id="${s.id}"><small>${num(s.id)} 号成员 · 查看或修改</small>${escapeHTML(data.rows[s.id])}</button>`).join("");
}
function openGroup(index){
  const g=groups[index];if(!g)return;
  const ids=new Set(g.people.map(s=>s.id));
  const needs=data.result.needs.map(n=>({...n,sources:n.sources.filter(s=>ids.has(s.id))})).filter(n=>n.sources.length);
  $("detailContent").innerHTML=`<div class="overline">${escapeHTML(g.kind)}</div><div class="dialog-title"><h2 id="detailHeading">${escapeHTML(g.title)}</h2></div>
  <div class="detail-stats"><div><b>${ids.size}</b><span>人</span></div><div><b>${pct(ids.size)}</b><span>占本轮 ${Object.keys(presentedRows()).length} 人</span></div></div>
  ${needs.length?'<h3 class="section-title">需求与建议</h3>'+needs.map(n=>note(n.title,n.sources)).join(""):""}
  <h3 class="section-title">成员原话</h3>${speeches(g.people)}`;
  openDialog("detail");
}
function edit(id){
  editId=id;oldText=data.rows[id];const box=$("editor").querySelector("textarea");
  $("editPerson").textContent=num(id)+" 号成员";$("editError").textContent="";box.value=oldText;openDialog("editor");box.focus();
}
document.addEventListener("click",ev=>{
  const btn=ev.target.closest("button");if(!btn)return;
  if(btn.dataset.view)switchTo(btn.dataset.view);
  const id=Number(btn.dataset.id);
  if(btn.dataset.action==="group")openGroup(id);
  if(btn.dataset.action==="edit")edit(id);
});
$("closeDetail").onclick=()=>closeDialog($("detail"));
$("cancelEdit").onclick=()=>closeDialog($("editor"));
let linkState={},hostTimer,inviteURL="";
async function refreshHost(){
  clearTimeout(hostTimer);
  if(!$("hostPanel").open)return;
  const open=Boolean(data?.room&&!data.room.closed);
  if(!data?.room){$("invite").hidden=true;return}
  $("liveTopic").textContent=data.room.topic;
  $("liveCount").textContent=Object.keys(data.rows).length+" 人已发言";
  try{
    linkState=await window.pywebview.api.connection();
    $("invite").hidden=!linkState.lan;
    if(!linkState.lan)return;
    $("finishPoll").hidden=!open;
    $("remote").hidden=!open&&!linkState.remote&&!linkState.connecting;
    const url=linkState.remote||linkState.lan||"";
    if(inviteURL!==url || $("joinQR").hidden){
      inviteURL=url;$("joinURL").value=url;
      const qr=await window.pywebview.api.qr(url);
      if(qr){$("joinQR").src=qr;$("joinQR").hidden=false}
    }
    $("linkType").textContent=linkState.remote?(linkState.verified?"异地参与 · 公网链接":"异地参与 · 公网待验证"):"现场参与 · 同一局域网";
    $("netMessage").textContent=linkState.message||(linkState.remote?"保持电脑联网和窗口开启。关闭异地入口后，此链接失效。":"异地参与者需要公网链接。");
    $("remote").textContent=linkState.connecting?"取消连接":linkState.remote?"关闭异地入口":"开启异地参与";
  }catch(e){$("hostError").textContent=String(e)}
  if($("hostPanel").open)hostTimer=setTimeout(refreshHost,1500);
}
$("hosting").onclick=()=>{openDialog("hostPanel");$("hostError").textContent="";refreshHost()};
$("closeHost").onclick=()=>closeDialog($("hostPanel"));
$("hostPanel").addEventListener("close",()=>clearTimeout(hostTimer));
let listedMeetings=[],replaceRoom=null;
function showCreateForm(show){
  $("createPoll").hidden=!show;$("meetingList").hidden=show;
  document.querySelector(".meeting-bar").hidden=show;
  if(show){
    const live=listedMeetings.find(r=>!r.closed);
    replaceRoom=live?.id??null;
    $("switchNotice").textContent=live?"开始新会议后，「"+live.topic+"」将结束收集，发言和结果会保存在会议列表中。":"";
    $("startMeeting").textContent=live?"结束当前会议并新建":"开始收集发言";
    $("newTopic").value="";$("newTopic").focus();
  }
}
async function refreshMeetings(){
  $("meetingError").textContent="";$("meetingList").textContent="正在读取会议…";$("newMeeting").disabled=true;
  try{
    listedMeetings=await window.pywebview.api.meetings();
    $("meetingList").innerHTML=listedMeetings.map(r=>{
      const info=r.demo?`${r.count} 人样本`:`第 ${r.number} 场 · ${r.count} 人已发言`;
      const status=r.demo?"演示":r.closed?"已结束":"进行中";
      const id=escapeHTML(r.id);
      const end=r.closed?"":`<button class="small" data-end="${id}">结束会议</button>`;
      const remove=r.demo?"":`<button class="small delete-meeting" data-delete="${id}">删除会议</button>`;
      return `<div class="meeting-item"><button class="meeting-row" data-room="${id}"><span><strong>${escapeHTML(r.topic)}</strong><small>${info}</small></span><span>${status} ›</span></button>${end}${remove}</div>`;
    }).join("");
    $("newMeeting").disabled=false;
  }catch(err){$("meetingError").textContent=String(err)}
}
$("meetings").onclick=()=>{openDialog("meetingPanel");showCreateForm(false);refreshMeetings()};
$("closeMeetings").onclick=()=>closeDialog($("meetingPanel"));
$("newMeeting").onclick=()=>showCreateForm(true);
$("cancelCreate").onclick=()=>showCreateForm(false);
$("meetingList").onclick=async e=>{
  const action=e.target.closest("[data-end],[data-delete]");
  if(action){
    const remove=Boolean(action.dataset.delete);
    const room=listedMeetings.find(r=>r.id===(action.dataset.delete||action.dataset.end));
    if(!room)return;
    $("applyMeetingAction").dataset.targetRoom=room.id;
    $("applyMeetingAction").dataset.action=remove?"delete":"end";
    const label=remove?"删除会议":"结束会议";
    $("confirmHeading").textContent=label;
    $("applyMeetingAction").textContent=remove?"确认删除":"确认结束";
    $("applyMeetingAction").classList.toggle("delete-meeting",remove);
    $("confirmText").textContent=`第 ${room.number} 场「${room.topic}」`+
      (remove?"将从会议列表移除，本场发言将被删除，无法撤销。":"将停止收集和修改发言，已有发言和结果仍可回看。");
    openDialog("confirmMeeting");return;
  }
  const row=e.target.closest("[data-room]");if(!row)return;
  const version=++screenVersion;
  try{
    const state=await window.pywebview.api.meeting_snapshot(row.dataset.room);
    if(version!==screenVersion)return;
    if(state.problem)throw Error(state.problem);
    paint(state);switchTo("map");$("meetingPanel").close();
  }catch(err){$("meetingError").textContent=String(err);if(data)paint(data)}
};
$("cancelMeetingAction").onclick=()=>$("confirmMeeting").close();
$("applyMeetingAction").onclick=async e=>{
  const button=e.currentTarget,id=button.dataset.targetRoom;
  if(button.disabled)return;
  button.disabled=true;
  try{
    const api=window.pywebview.api;
    const state=await (button.dataset.action==="delete"?api.delete_room(id):api.end_room(id));
    if(state.problem)throw Error(state.problem);
    if(data?.room?.id===id){screenVersion++;paint(state);switchTo("map")}
    await refreshMeetings();
  }catch(err){$("meetingError").textContent=err.message||String(err)}
  finally{button.disabled=false;$("confirmMeeting").close()}
};
$("createPoll").onsubmit=async e=>{
  e.preventDefault();const btn=$("startMeeting");btn.disabled=true;
  try{
    const state=await window.pywebview.api.start_room($("newTopic").value.trim(),replaceRoom);
    if(state.problem)throw Error(state.problem);
    screenVersion++;paint(state);switchTo("map");$("meetingPanel").close();$("hosting").click();
  }catch(err){$("meetingError").textContent=err.message}finally{btn.disabled=false}
};
$("remote").onclick=async()=>{
  const btn=$("remote");btn.disabled=true;
  try{
    const response=await window.pywebview.api.connection(linkState.remote||linkState.connecting?"local":"remote");
    if(response.problem)throw Error(response.problem);
    $("hostError").textContent="";await refreshHost();
  }catch(err){$("hostError").textContent=err.message}finally{btn.disabled=false}
};
$("copyJoin").onclick=async()=>{
  $("joinURL").select();
  try{await navigator.clipboard.writeText($("joinURL").value)}
  catch{document.execCommand("copy")}
};
$("finishPoll").onclick=async()=>{
  if(!confirm("结束本场后，参与者将不能再提交或修改发言。"))return;
  const state=await window.pywebview.api.end_room(data.room.id);
  if(state.problem){$("hostError").textContent=state.problem;return}
  screenVersion++;paint(state);closeDialog($("hostPanel"));
};
document.querySelectorAll("dialog").forEach(d=>{
  d.addEventListener("cancel",e=>{e.preventDefault();closeDialog(d)});
  d.addEventListener("click",e=>{if(e.target!==d)return;const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDialog(d)});
});
$("editForm").onsubmit=async e=>{
  e.preventDefault();const form=e.target,newText=form.querySelector("textarea").value.trim();
  if(!newText){$("editError").textContent="发言不能为空。";return}
  if(newText===oldText){closeDialog($("editor"));return}
  const save=form.querySelector("[type=submit]");save.disabled=true;
  try{
    const state=await window.pywebview.api.revise(editId,oldText,newText,data.demo?"demo":null);
    if(state.problem){$("editError").textContent=state.problem;return}
    $("editor").close();if($("detail").open)$("detail").close();paint(state);
  }catch(err){$("editError").textContent=String(err)}finally{save.disabled=false}
};
$("analyze").onclick=async()=>{if(loading)return;loading=true;const version=screenVersion;try{const state=await window.pywebview.api.analyze(data.demo?"demo":null);if(version===screenVersion)paint(state)}catch(err){showError(err)}finally{loading=false}};
window.addEventListener("pywebviewready",async()=>{try{paint(await window.pywebview.api.snapshot())}catch(err){showError(err)}},{once:true});
