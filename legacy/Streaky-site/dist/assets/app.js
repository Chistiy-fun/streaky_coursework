
"use strict";
const rooms = [
  {name:"Комната в мотеле",xp:0,detail:"Первый ключ. Места в самый раз для одного нового дела.",alt:"Номер мотеля с открытым бирюзовым окном и видом на пальмы",image:"assets/room-0.webp?v=coastal-rooms"},
  {name:"Рабочий уголок",xp:200,detail:"Стол, полка и лампа. Теперь у твоих планов есть адрес.",alt:"Рабочий стол у светло-зелёной стены, книги и вид на побережье",image:"assets/room-1.webp?v=coastal-rooms"},
  {name:"Неоновая студия",xp:400,detail:"Неон, диван и вид на город. По соседству больше никто не спрашивает, чем ты занят.",alt:"Музыкальная студия с кожаным диваном и ночным городом за окном",image:"assets/room-2.webp?v=coastal-rooms"},
  {name:"Терраса над городом",xp:600,detail:"Теперь весь Сан-Эстеро как на ладони.",alt:"Терраса с каменной стеной, льняными подушками и видом на океан",image:"assets/room-3.webp?v=coastal-rooms"}
];
const lights = [
  {id:"amber",name:"Янтарный свет",xp:0,color:"#ffcb8b",tint:"#e78a3f45"},
  {id:"pink",name:"Розовый неон",xp:400,color:"#ff91c7",tint:"#f74fab62"},
  {id:"cyan",name:"Бирюзовый неон",xp:600,color:"#9be8dd",tint:"#46eec465"}
];
const districts = [
  {name:"Мотель у трассы",short:"Мотель",x:18,y:66,icon:"⌂",crop:"22% 68%",desc:"Здесь выдают ключи и слишком много советов. Отличная точка старта.",contract:"Первый рейс",requirement:"Выполни любую миссию после принятия контракта.",type:"any",count:1,reward:"Ключ от мотеля"},
  {name:"Пальмовая набережная",short:"Набережная",x:64,y:53,icon:"✦",crop:"66% 55%",desc:"Здесь даже будни выглядят как выходные. У местных для тебя есть дело.",contract:"Двойная смена",requirement:"Закрой любые две свои побочные или разовые миссии после принятия контракта.",type:"side",count:2,reward:"Закат на пирсе"},
  {name:"Неоновый квартал",short:"Неоновый квартал",x:59,y:24,icon:"◆",crop:"58% 27%",desc:"Улицы просыпаются, когда остальной город собирается спать.",contract:"Чистый эфир",requirement:"Закрой любую свою разовую миссию после принятия контракта.",type:"once",count:1,reward:"После полуночи"},
  {name:"Южный маяк",short:"Южный маяк",x:85,y:72,icon:"△",crop:"82% 76%",desc:"Видно весь город. Даже тот поворот, который ты когда-то пропустил.",contract:"Последний свет",requirement:"Выполни любые две миссии после принятия контракта.",type:"any",count:2,reward:"Огни маяка"}
];
const labels = {main:"Главная",habit:"Побочная",once:"Разовая"};
const symbols = {main:"✦",habit:"↻",once:"↗"};
const weekDays = ["Вс","Пн","Вт","Ср","Чт","Пт","Сб"];
const navItems = [{id:"today",name:"Сегодня",icon:"◉"},{id:"city",name:"Город",icon:"◈"},{id:"base",name:"База",icon:"⌂"},{id:"players",name:"Игроки",icon:"★"},{id:"profile",name:"Профиль",icon:"✦"}];
const el = selector => document.querySelector(selector);
const currentTab = view => view === "missions" ? "today" : view;
const demoDate = Date.UTC(2026,10,25,12);
const storageKey = "streaky-city-v1";
function localNoon(){
  const now=new Date();
  return Date.UTC(now.getFullYear(),now.getMonth(),now.getDate(),12);
}
function readMode(){
  try{return localStorage.getItem(storageKey+"-mode")==="demo"?"demo":"player";}catch{return "player";}
}
let mode=miniLaunch?"player":readMode();
const dateFormatter = new Intl.DateTimeFormat("ru-RU",{weekday:"long",day:"numeric",month:"long",timeZone:"UTC"});
const briefDate = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",timeZone:"UTC"});

function seed(empty=false){
  const history=[];
  if(!empty){
    const sample=[
      ["main","main","Разборка с дискреткой",50,[-9,-7,-5,-2]],
      ["read","habit","Читать 10 страниц",20,[-12,-7,-5,-2]],
      ["run","habit","Пробежать 2 км",20,[-11,-8,-6,-4,-1]]
    ];
    sample.forEach(([id,kind,title,xp,days])=>days.forEach(day=>history.push({id,kind,title,xp,day})));
    history.sort((a,b)=>a.day-b.day).forEach((event,index)=>{event.key=index+1;});
  }
  return {
    origin:empty?localNoon():demoDate, day:0, mainCount:empty?0:4, target:12, xp:empty?0:380, sequence:history.length, highest:empty?0:1, history,
    tasks:empty?[]:[
      {id:"main",kind:"main",title:"Разборка с дискреткой",detail:"Решать задачи 25 минут",days:[1,3,5],due:null,archived:false,activeFrom:-14},
      {id:"read",kind:"habit",title:"Читать 10 страниц",detail:"",days:[1,3,5],due:null,archived:false,activeFrom:-14},
      {id:"lab",kind:"once",title:"Сдать лабу по Python",detail:"",days:[],due:0,archived:false,activeFrom:0},
      {id:"run",kind:"habit",title:"Пробежать 2 км",detail:"",days:[2,4,6],due:null,archived:false,activeFrom:-14}
    ],
    selectedBase:empty?0:1, contracts:{}, archive:[], light:"amber", seenFirst:!empty
  };
}
function loadDemo(){
  try{
    const saved=readCache(gameKey());
    if(saved && Array.isArray(saved.tasks) && Array.isArray(saved.history) && saved.contracts){
      if(!Number.isInteger(saved.selectedBase)||!rooms[saved.selectedBase]){
        saved.selectedBase=highestBase(saved.xp);
      }
      return saved;
    }
  }catch{}
  return seed(mode==="player");
}
recoverLocalProfile();
let state=miniLaunch?seed(true):loadDemo();
if(mode==="player" && account) lastLocal=JSON.stringify(state);
const routes=["today","city","base","profile","missions","players"];
const readRoute=()=>routes.includes(location.hash.slice(1))?location.hash.slice(1):"today";
let view=readRoute();
let basePreview=null;
let selected=state.highest;
let filter="all";
let toastTimer;
let dialogFrom;

function mobilePicture(name, img){
  return '<picture class="responsive-art"><source media="(max-width: 720px)" srcset="assets/'+name+'-small.webp">'+img+'</picture>';
}
const districtArt=index=>mobilePicture("district-"+index,'<img class="art postcard-art" src="assets/district-'+index+'.webp" alt="">');
const art=() => mobilePicture("city",'<img class="art" src="assets/city.webp" alt="">');
const esc=str=>String(str??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const button=(text,action,style="alt",args="")=>'<button class="btn '+style+'" data-action="'+action+'" '+args+'>'+text+'</button>';
const dayDate=day=>new Date(state.origin+day*864e5);
const todayLabel=()=>{const t=dateFormatter.format(dayDate(state.day));return t[0].toUpperCase()+t.slice(1)};
const dateLabel=day=>briefDate.format(dayDate(day));
const dayISO=day=>dayDate(day).toISOString().slice(0,10);
const currentMain=()=>state.tasks.find(t=>t.kind==="main"&&!t.archived);
const threshold=index=>index===0?0:Math.ceil(state.target*index/3);
const activeContract=index=>state.contracts[index];
const matches=(rule,kind)=>rule==="any"||(rule==="side"&&kind!=="main")||rule===kind;
const completion=(task,day=state.day)=>state.history.find(e=>e.id===task.id&&(task.kind==="once"||e.day===day));
const level=()=>1+Math.floor(state.xp/200);
function highestBase(xp){
  return Math.max(0,rooms.filter(room=>xp>=room.xp).length-1);
}
const baseLevel=()=>highestBase(state.xp);
const currentBase=()=>Math.min(state.selectedBase,baseLevel());
const getLighting=()=>lights.find(light=>light.id===state.light&&state.xp>=light.xp)||lights[0];
const rewardCount=()=>districts.filter((_,index)=>activeContract(index)?.claimed).length;
const meter=(num,total)=>'<div class="bar" role="progressbar" aria-label="Прогресс" aria-valuenow="'+Math.min(num,total)+'" aria-valuemax="'+total+'"><span style="--fill:'+Math.min(100,100*num/total)+'%"></span></div>';

function persist(){
  if(miniLaunch && !miniLaunch.session) return;
  const serialized=JSON.stringify(state);
  try{localStorage.setItem(storageKey+"-mode",mode);}catch{}
  cache(gameKey(),state);
  rememberGame(serialized);
}
function notify(message, undoId){
  clearTimeout(toastTimer);
  const toast=el("#toast");
  toast.innerHTML='<span>'+esc(message)+'</span>'+(undoId?button("Отменить","undo","alt",'data-id="'+undoId+'"'):"");
  toast.hidden=false;
  toastTimer=setTimeout(()=>{toast.hidden=true;},7200);
}
function modal(title,content){
  const dialog=el("#dialog");
  if(!dialog.open) dialogFrom=document.activeElement;
  dialog.innerHTML='<div class="dialog-head"><h2 id="dialog-title">'+esc(title)+'</h2><button class="close-button" data-action="close" aria-label="Закрыть">×</button></div>'+content;
  if(activeUnlock){
    unlockQueue.unshift(activeUnlock);
    hideUnlock();
  }
  if(!dialog.open) dialog.showModal();
}
function dismiss(){el("#dialog").close();}
el("#dialog").addEventListener("close",()=>{if(dialogFrom?.isConnected) dialogFrom.focus();requestAnimationFrame(playNextUnlock);});
function renderNav(){
  const markup=navItems.map(item=>'<button class="nav-btn" data-nav="'+item.id+'" '+((currentTab(view)===item.id)?'aria-current="page"':'')+'><span class="nav-symbol" aria-hidden="true">'+item.icon+'</span>'+item.name+'</button>').join("");
  el("#demo-controls").hidden=mode!=="demo";
  el(".demo").textContent=mode==="demo"?"В свой профиль":"Демо";
  el("#demo-finale").hidden=mode!=="demo" || !currentMain() || state.mainCount>=state.target;
  el("#topnav").innerHTML=markup;
  el("#mobilenav").innerHTML=markup;
  el("#headerxp").innerHTML='<span aria-hidden="true">✦</span> Ур. '+level()+' · '+state.xp+' XP';
}
function go(next,focus=true,preview=null){
  const changed=view!==next;
  view=next;
  if(location.hash!=="#"+next) history.pushState(null,"","#"+next);
  if(next==="base"){basePreview=preview;editingSlot=0;}
  render();
  if(next==="players") refreshBoard();
  if(changed) enterPage();
  if(focus){
    window.scrollTo({top:0,behavior:"instant"});
    const heading=el("main h1");
    if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
  }
}
function head(kicker,title,description,side=""){
  return '<header class="page-head"><div>'+(kicker?'<div class="overline">'+kicker+'</div>':"")+'<h1>'+title+'</h1><p>'+description+'</p></div>'+(side?'<div class="head-side">'+side+'</div>':"")+'</header>';
}
function districtState(index){
  if(index<=state.highest&&activeContract(index)?.claimed) return "Открытка в коллекции";
  if(index<=state.highest) return index===0?"Стартовая точка":"Район открыт";
  const remaining=Math.max(0,threshold(index)-state.mainCount);
  return currentMain()?remaining+" до открытия":"Нужна кампания";
}
function contractProgress(index){
  const active=activeContract(index);
  if(!active) return 0;
  return Math.min(districts[index].count,state.history.filter(e=>e.key>active.after&&matches(districts[index].type,e.kind)).length);
}
function postcardReady(index){
  const contract=activeContract(index);
  return Boolean(contract && !contract.claimed && index<=state.highest && contractProgress(index)>=districts[index].count);
}
function getNext(){
  const index=state.highest+1;
  return districts[index]?{district:districts[index],index,remaining:Math.max(0,threshold(index)-state.mainCount)}:null;
}
function cityScreen(){
  const next=getNext();
  const mapLegend='<div class="map-legend"><strong>●</strong> Открыто '+(state.highest+1)+' из 4</div>';
  const links=[
    "M18 66 C35 69 44 72 48 62 C52 55 51 49 64 53",
    "M64 53 C59 53 55 50 56 42 C56 36 57 29 59 24",
    "M59 24 C64 31 50 42 49 54 C45 65 51 74 59 77 C69 82 75 78 85 72"
  ];
  const route='<svg class="route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+links.map((d,i)=>'<path d="'+d+'" class="route-mark '+(i<state.highest?"done":"")+'"/>').join("")+'</svg>';
  const pins=districts.map((d,i)=>'<button class="pin '+(i<=state.highest?"is-open":"")+'" style="--x:'+d.x+'%;--y:'+d.y+'%" data-action="zone" data-zone="'+i+'" aria-pressed="'+(i===selected)+'" aria-label="'+d.name+', '+districtState(i)+'"><span class="pin-symbol" aria-hidden="true">'+(activeContract(i)?.claimed?"✓":d.icon)+'</span><span class="pin-label" aria-hidden="true">'+d.short+'</span></button>').join("");
  const key=districts.map((d,i)=>'<button class="zone-pick" data-action="zone" data-zone="'+i+'" aria-pressed="'+(i===selected)+'"><strong>'+d.short+'</strong><span>'+districtState(i)+'</span></button>').join("");
  const count='<span class="counter"><strong>'+state.mainCount+' / '+state.target+'</strong> · главная миссия</span>';
  const collection='<section class="panel collection"><div><h3>Открытки города</h3><p class="small">'+rewardCount()+' из '+districts.length+' в коллекции</p></div>'+button("Коллекция","collection","alt")+'</section>';
  return head("","Город","Главная миссия открывает районы. В каждом есть контракт и награда.",count)
    +'<div class="grid"><div class="stack"><div class="map" aria-label="Интерактивная карта Сан-Эстеро">'+art()+'<div class="map-head"><div class="meta">Карта</div><strong>Сан-Эстеро</strong></div>'+mapLegend+route+pins+cinemaPin()+'</div><div class="route-list" aria-label="Районы">'+key+'</div></div>'
    +'<div class="stack">'+cinemaCard()+districtCard(selected)+collection+(next?nextDistrictCard(next):"")+'</div></div>';
}
function nextDistrictCard(next){
  const main=currentMain();
  if(!main) return "";
  return '<section class="panel next-grid"><p class="meta">Следующий район</p><h3>'+next.district.name+'</h3>'+meter(state.mainCount,threshold(next.index))+'<p class="small">'+state.mainCount+' из '+threshold(next.index)+' выполнений главной миссии</p></section>';
}
function districtCard(index){
  const d=districts[index];
  const open=index<=state.highest;
  let content='<section id="district-panel" class="panel district"><div class="status '+(open?"":"locked")+'"><span aria-hidden="true">'+(open?"●":"○")+'</span>'+districtState(index)+'</div><h2 tabindex="-1">'+d.name+'</h2><p class="small">'+d.desc+'</p><div class="district-preview" style="--position:'+d.crop+'">'+districtArt(index)+'</div>';
  if(!open){
    const target=threshold(index);
    return content+'<p class="meta">Как открыть</p><p class="spaced">Выполни главную миссию '+target+' раз.</p><div class="contract-progress">'+meter(state.mainCount,target)+'<strong>'+state.mainCount+' / '+target+'</strong></div>'+button(currentMain()?"Перейти к миссиям":"Создать главную миссию",currentMain()?"today":"new", "alt block",currentMain()?"":'data-kind="main"')+'</section>';
  }
  const active=activeContract(index);
  const progress=contractProgress(index);
  const done=progress>=d.count;
  let action=button("Взять контракт","take","block",'data-zone="'+index+'"');
  if(active?.claimed) action=button("Открыть открытку","postcard","alt block",'data-zone="'+index+'"');
  else if(done) action=button("Забрать открытку","claim","block",'data-zone="'+index+'"');
  else if(active) action=button("Перейти к миссиям","today","alt block");
  return content+'<div class="rule"></div><div class="contract"><p class="meta">Контракт района</p><h3 class="contract-title">'+d.contract+'</h3><p class="small">'+d.requirement+'</p>'
    +(active?'<div class="contract-progress"><div class="line"><strong>'+progress+' / '+d.count+'</strong><span>'+ (active.claimed?"Награда получена":done?"Можно забрать":"В работе")+'</span></div>'+meter(progress,d.count)+'</div>':"")
    +'<div class="reward-line"><span class="reward-icon" aria-hidden="true">▧</span><span>Открытка «'+d.reward+'»</span></div>'+action+'</div></section>';
}
function itemsForToday(){
  const weekday=dayDate(state.day).getUTCDay();
  return [...state.tasks].filter(t=>{
    if(t.archived) return false;
    const event=completion(t);
    if(t.kind==="once") return event?event.day===state.day:t.due===null||t.due<=state.day;
    if(t.kind==="main"&&state.mainCount>=state.target&&!event) return false;
    return t.days.includes(weekday)||Boolean(event);
  }).sort((a,b)=>Number(Boolean(completion(a)))-Number(Boolean(completion(b)))||["main","habit","once"].indexOf(a.kind)-["main","habit","once"].indexOf(b.kind));
}
function missionRow(task,manage=false){
  const done=completion(task);
  const date=task.kind==="once"?(task.due===null?"Без даты":task.due<state.day&&!done?"Просрочено · "+dateLabel(task.due):dateLabel(task.due)):task.days.map(d=>weekDays[d]).join(", ");
  let note=labels[task.kind]+(date?" · "+date:"");
  if(!manage&&!done&&task.kind!=="main") note+=" · +20 XP";
  if(task.archived) note+=" · Архив";
  if(done&&!manage) note="✓ Выполнено · +"+done.xp+" XP";
  const mainDone=task.kind==="main"&&state.mainCount>=state.target;
  let action;
  if(task.archived) action='<span class="small">Архив</span>';
  else if(manage) action=button("Открыть","edit","alt",'data-id="'+task.id+'"');
  else if(done) action=button("Отменить","undo","plain",'data-id="'+done.key+'"');
  else action=button(mainDone?"Кампания завершена":"Отметить","complete",task.kind==="main"?"":"alt",'data-id="'+task.id+'" '+(mainDone?"disabled":""));
  return '<div class="mission-row '+(done?"done":"")+'"><span class="type-icon" aria-hidden="true">'+(done?"✓":symbols[task.kind])+'</span><div><h3>'+esc(task.title)+'</h3><p class="small">'+esc(note)+'</p>'+(task.detail?'<p class="small">'+esc(task.detail)+'</p>':"")+'</div>'+action+'</div>';
}
function currentContractCard(){
  const open=districts.map((d,i)=>({d,i,active:activeContract(i)})).filter(({active})=>active&&!active.claimed);
  if(!open.length) return '<section class="panel contracts-intro"><div class="contract-art" aria-hidden="true"></div><h3>Контракты районов</h3><p class="small spaced">Возьми контракт на карте. Он будет учитывать выполненные миссии.</p><div class="spaced">'+button("Открыть карту","city","alt")+'</div></section>';
  return '<section class="panel"><div class="section-head" style="padding:0 0 8px"><h2>Контракты районов</h2></div>'+open.map(({d,i})=>{
    const current=contractProgress(i);
    return '<div class="contract-progress"><div class="line"><strong>'+d.contract+'</strong><span>'+current+' / '+d.count+'</span></div>'+meter(current,d.count)+(postcardReady(i)?'<p class="small">Контракт выполнен. Доступна открытка «'+d.reward+'».</p>':"")+button(postcardReady(i)?"Забрать открытку":"Район на карте",postcardReady(i)?"claim":"city-zone","alt",'data-zone="'+i+'"')+'</div>';
  }).join("")+'</section>';
}
const posterSlots=[2,3,2,3];
const slotXp=[0,160,360];
const signUnlockXp=100;
let editingSlot=0;
const signOptions={
  finish:{glass:["Неоновые трубки",signUnlockXp],paint:["Роспись по стене",220]},
  color:{base:["В цвет базы",signUnlockXp],cream:["Сливочный",120],coral:["Коралловый",200],aqua:["Мятный",320],pink:["Розовый",400]},
  size:{compact:["Компактная",140],medium:["Средняя",signUnlockXp],large:["Крупная",280]},
  power:{soft:["Мягкое",160],normal:["Обычное",signUnlockXp],bright:["Яркое",350]}
};
const signDefaults={finish:"glass",color:"base",size:"medium",power:"normal"};
function xpHint(xp){
  return xp+" XP · ещё "+Math.max(0,xp-state.xp)+" XP";
}
function signAvailable(key,id){
  return Object.hasOwn(signOptions,key) && Object.hasOwn(signOptions[key],id) && state.xp>=signOptions[key][id][1];
}
function signSetting(key){
  const value=state.signStyle?.[key];
  return signAvailable(key,value)?value:signDefaults[key];
}
const postcardXp=[50,180,320,480];
const wallPrints=[
  {id:"bare",name:"Без постера",xp:0},
  {id:"boulevard",name:"Ночной рейс",image:"boulevard",xp:20},
  {id:"skyline",name:"Панорама города",image:"city",xp:80},
  {id:"terrace",name:"Вечер у моря",image:"room-3",xp:180},
  ...districts.map((district,zone)=>({id:"card-"+zone,name:district.reward,image:"district-"+zone,zone,xp:postcardXp[zone]}))
];
function printAvailable(print){
  return state.xp>=print.xp && (print.zone===undefined || Boolean(activeContract(print.zone)?.claimed));
}
function storedPosters(index){
  const saved=state.roomPosters?.[index];
  return Array.from({length:posterSlots[index]},(_,slot)=>
    (Array.isArray(saved)?saved[slot]:slot===0 && state.wallPrint)||"bare");
}
function roomPosters(index){
  const catalog=posterCatalog();
  return storedPosters(index).map((id,slot)=>
    (state.xp>=slotXp[slot] && catalog.find(print=>print.id===id && printAvailable(print))) || wallPrints[0]);
}
function baseImage(index,classes="base-thumb",caption=""){
  const poster=roomPosters(index).map((print,slot)=>print.chapter
    ?'<span class="wall-print wall-chapter" data-slot="'+slot+'">'+chapterArt(print.chapter)+'</span>'
    :print.image
    ?'<img class="wall-print" data-slot="'+slot+'" alt="'+esc(print.name)+'" src="assets/'+print.image+'-small.webp">'
    :"").join("");
  const sign=state.xp>=signUnlockXp?neonSign(state.roomSign||""):"";
  const name="room-"+index;
  const full=classes==="base-view";
  const room='<img class="room-art" alt="'+esc(rooms[index].alt)+'" width="1536" height="1024" src="'+(full?rooms[index].image:"assets/"+name+"-small.webp")+'">';
  return '<figure class="'+classes+' room-scene room-scene-'+index+'" style="--lighting:'+getLighting().tint+'">'
    +'<div class="room-window"><div class="room-plane">'+(full?mobilePicture(name,room):room)+poster
    +'<span class="wall-sign" data-finish="'+signSetting("finish")+'" data-color="'+signSetting("color")+'" data-size="'+signSetting("size")+'" data-power="'+signSetting("power")+'" dir="auto" '+(sign?'':'hidden')+'>'+sign+'</span></div></div>'+caption+'</figure>';
}
function signControl(key,label){
  const choices=Object.entries(signOptions[key]).map(([id,[name,xp]])=>
    '<option value="'+id+'" '+(signSetting(key)===id?'selected ':'')+(state.xp<xp?'disabled':'')+'>'+name+(state.xp<xp?' · '+xpHint(xp):'')+'</option>').join("");
  return '<label class="field">'+label+'<select data-sign-setting="'+key+'">'+choices+'</select></label>';
}
function roomEditor(index){
  const arrangement=roomPosters(index);
  const slot=editingSlot<arrangement.length && state.xp>=slotXp[editingSlot]?editingSlot:0;
  const current=arrangement[slot];
  const slots=arrangement.map((print,i)=>{
    const locked=state.xp<slotXp[i];
    return button('Место '+(i+1)+' · '+(locked?xpHint(slotXp[i]):print.image?esc(print.name):"Пусто"),"poster-slot","plain",
      'data-slot="'+i+'" aria-pressed="'+(slot===i)+'" '+(locked?'disabled':''));
  }).join("");
  const prints=posterCatalog().map(print=>{
    const available=printAvailable(print);
    const picture=print.chapter?'<span class="print-chapter">'+chapterArt(print.chapter)+'</span>':print.image?'<img src="assets/'+print.image+'-small.webp" loading="lazy" alt="">':'<span aria-hidden="true">∅</span>';
    const tipId="unlock-"+print.id;
    const attributes=available?'':' aria-disabled="true" aria-describedby="'+tipId+'"';
    const card='<button class="print-option" data-action="wall-print" data-print="'+print.id+'" aria-pressed="'+(current.id===print.id)+'"'+attributes+'>'+picture+'<strong>'+esc(print.name)+'</strong></button>';
    if(available) return card;
    const requirements=[];
    if(state.xp<print.xp) requirements.push('Набери '+print.xp+' XP. Осталось '+(print.xp-state.xp)+' XP.');
    if(print.zone!==undefined && !activeContract(print.zone)?.claimed) requirements.push('Забери открытку за контракт «'+districts[print.zone].contract+'».');
    return '<div class="locked-print">'+card+'<div class="print-tip" id="'+tipId+'" role="tooltip" hidden>'+requirements.join(' ')+'</div></div>';
  }).join("");
  const signEditor=state.xp<signUnlockXp
    ?'<p class="small">Своя надпись · '+xpHint(signUnlockXp)+'</p>'
    :'<label class="field">Текст вывески<input id="room-sign-input" maxlength="18" value="'+esc(state.roomSign||"")+'" placeholder="Например, После смены" autocomplete="off"></label>'
      +'<p class="small">До 18 символов. Сотри надпись, чтобы снять вывеску.</p><div class="sign-controls">'+signControl("finish","Оформление")+signControl("color","Цвет надписи")+signControl("size","Размер")+(signSetting("finish")==="glass"?signControl("power","Свечение"):"")+'</div>';
  return '<section class="panel room-editor"><h2>Оформление базы</h2><p class="small">Декор открывается за суммарный XP. Опыт не тратится.</p>'
    +'<fieldset><legend>Постеры на стене</legend><div class="button-row poster-slots">'+slots+'</div><p class="small">Выбери постер для места '+(slot+1)+'.</p><div class="print-options">'+prints+'</div></fieldset>'
    +'<fieldset><legend>Вывеска</legend>'+signEditor+'</fieldset></section>';
}
function nextBaseMessage(next){
  return next?'Ещё '+(next.xp-state.xp)+' XP до улучшения':'Все улучшения открыты';
}
function baseToday(){
  const index=currentBase();
  const current=rooms[index],next=rooms[baseLevel()+1];
  return '<section class="panel today-base">'+baseImage(index)
    +'<div class="base-today-content"><div class="base-banner">Моя база</div><h2>'+esc(current.name)+'</h2>'
    +'<p class="small">'+(next?'Далее — '+next.name+' · '+(next.xp-state.xp)+' XP':nextBaseMessage(next))+'</p>'
    +(next?meter(state.xp,next.xp):"")
    +'<div class="button-row">'+button("Открыть базу","base","alt")+'</div></div></section>';
}
function baseScreen(){
  const index=baseLevel();
  const active=currentBase();
  const shown=basePreview??active;
  const room=rooms[shown], current=rooms[active], next=rooms[index+1];
  const unlocked=shown<=index;
  const caption='<figcaption><div class="meta">'+(shown===active?'Твоя база':unlocked?'Открыто':'Предпросмотр')+'</div><h2>'+room.name+'</h2><p class="small">'+(unlocked?room.detail:(room.xp-state.xp)+' XP до открытия')+'</p></figcaption>';
  const list=rooms.map((stage,i)=>{
    const status=i===active?'Текущая база':i<=index?'Открыта':stage.xp+' XP';
    return '<button class="room-choice" data-action="preview-room" data-room="'+i+'" aria-pressed="'+(i===shown)+'"><img src="assets/room-'+i+'-small.webp" alt=""><span><strong>'+stage.name+'</strong><small>'+status+'</small></span></button>';
  }).join("");
  const move=unlocked && shown!==active?button("Переехать сюда","choose-room","",'data-room="'+shown+'"'):"";
  const lighting=lights.map(light=>{
    const available=state.xp>=light.xp;
    return '<button class="light-item" data-action="lighting" data-light="'+light.id+'" aria-pressed="'+(getLighting().id===light.id)+'" '+(available?'':'disabled')+'><span class="swatch" style="--swatch:'+light.color+'" aria-hidden="true"></span><strong>'+light.name+'</strong><span class="stage-tag">'+(available?(getLighting().id===light.id?'Выбрано':'Доступно'):xpHint(light.xp))+'</span></button>';
  }).join("");
  const progress=next?'<section class="panel"><div class="line"><h3>Следующее улучшение</h3><span class="gold-text">'+state.xp+' / '+next.xp+' XP</span></div><p class="next-home spaced">'+next.name+'</p><p class="small">'+nextBaseMessage(next)+'.</p><div class="spaced">'+meter(state.xp,next.xp)+'</div><div class="spaced">'+button("К заданиям","today","alt")+'</div></section>':'<section class="panel"><h3>База полностью улучшена</h3><p class="small spaced">Открыты все виды подсветки.</p></section>';
  return head("","Моя база","Выбери комнату, чтобы осмотреть её. Новые базы открываются за XP.",'<span class="counter"><strong>'+state.xp+' XP</strong> · '+current.name+'</span>')
    +'<section class="panel base-picker"><h2>Выбор базы</h2><div class="room-choices">'+list+'</div></section>'
    +'<div class="grid"><div class="stack">'+baseImage(shown,"base-view",caption)+move+(unlocked?roomEditor(shown):"")+'</div><div class="stack">'+progress
    +'<section class="panel"><h2>Подсветка</h2><p class="small">Выбранный свет меняет подсветку базы, кнопки выполнения и окантовки карточек.</p><div class="light-options">'+lighting+'</div></section></div></div>';
}
function todayScreen(){
  const main=currentMain();
  const next=getNext();
  const finished=main&&state.mainCount>=state.target;
  const completed=main?completion(main):null;
  const planned=main?.days.includes(dayDate(state.day).getUTCDay());
  const title=main?esc(main.title):"Твой первый рейс";
  let heroAction;
  if(finished) heroAction=button("Начать новую главу","new","","data-kind=main")+button("Афиша главы","chapter-poster","alt",'data-id="'+esc(finishedChapters().at(-1).id)+'"');
  else if(completed) heroAction='<span class="status">✓ Выполнено · +50 XP</span>'+button("Отменить","undo","alt",'data-id="'+completed.key+'"');
  else if(planned) heroAction=button("Отметить выполнение · +50 XP","complete","",'data-id="'+main.id+'"');
  else if(main) heroAction=button("Карта кампании","city","alt");
  else heroAction=button("Создать главную миссию","new","","data-kind=main");
  const subtitle=finished?"Кампания завершена. Маяк уже в курсе.":main?esc(!planned&&!completed?"Сегодня у главной миссии выходной.":main.detail||(main.project==="cinema"?"Каждое выполнение приближает открытие кинотеатра.":"Ещё один шаг к твоей цели.")):"Выбери одну привычку. За каждое выполнение получишь 50 XP и станешь ближе к следующему району.";
  const hero='<section class="hero today-main">'+mobilePicture("boulevard",'<img class="art" src="assets/boulevard.webp" fetchpriority="high" alt="">')+'<div class="location"><i></i>Сан-Эстеро</div><div class="meta">Главная миссия</div><h2>'+title+'</h2><p>'+subtitle+'</p>'
    +(main?'<div class="hero-progress"><div>'+state.mainCount+' из '+state.target+' · '+(finished?"Финиш":next?"Далее — "+next.district.short:(main?.project==="cinema"?"Проект · кинотеатр":"Все районы открыты"))+'</div>'+meter(state.mainCount,state.target)+'</div>':'<div class="spaced"></div>')
    +'<div class="main-actions">'+heroAction+'</div></section>';
  const actions=(mode==="demo"?button("Следующий день","next-day","quiet"):"")+button("+ Задание","new","alt","data-kind=habit");
  const tasks=itemsForToday().filter(task=>task.kind!=="main");
  const open=tasks.filter(t=>!completion(t)).length;
  return head("","Сегодня",todayLabel(),actions)
    +'<div class="today-grid">'+hero+baseToday()+'<section class="panel missions today-tasks"><header class="section-head"><h2>Побочные миссии'+(tasks.length?' · '+open+' осталось':"")+'</h2>'+button("Все задания","missions","quiet")+'</header>'
    +(tasks.length?tasks.map(t=>missionRow(t)).join(""):'<div class="empty">На сегодня свободно. Добавь дело на один раз или привычку по расписанию.<div class="button-row spaced">'+button("Добавить привычку","new","alt","data-kind=habit")+button("Разовое дело","new","plain","data-kind=once")+'</div></div>')
    +'</section><div class="stack today-extra">'+(next?nextDistrictCard(next):cinemaCard())+currentContractCard()+'</div></div>';
}
function missionsScreen(){
  const active=state.tasks.filter(t=>!t.archived);
  const archive=state.tasks.filter(t=>t.archived);
  return head("Управление","Все миссии","Расписания, разовые дела и архив.",button("← Сегодня","today","plain")+button("+ Миссия","new","","data-kind=habit"))
    +'<div class="stack"><section class="panel missions"><header class="section-head"><h2>Активные · '+active.length+'</h2></header>'
    +(active.length?active.map(t=>missionRow(t,true)).join(""):'<p class="empty">Создай миссию, чтобы увидеть её здесь.</p>')+'</section>'
    +(archive.length?'<section class="panel missions"><header class="section-head"><h2>Архив</h2></header>'+archive.map(t=>missionRow(t,true)).join("")+'</section>':"")+'</div>';
}
function achievements(){
  const mainTasks=state.tasks.filter(t=>t.kind==="main");
  const successfulDays=task=>new Set(state.history.filter(e=>e.id===task.id).map(e=>e.day));
  const isScheduled=(task,day)=>day>=(task.activeFrom??-14)&&task.days.includes(dayDate(day).getUTCDay());
  const backInStory=mainTasks.some(task=>{
    const checked=successfulDays(task);
    return [...checked].some(day=>{
      for(let earlier=day-1;earlier>=day-7;earlier--){
        if(isScheduled(task,earlier)) return !checked.has(earlier);
      }
      return false;
    });
  });
  const cleanWeek=mainTasks.some(task=>{
    const checked=successfulDays(task);
    const last=Math.min(state.day,task.archivedOn??state.day);
    for(let start=(task.activeFrom??-14);start+6<=last;start++){
      if(dayDate(start).getUTCDay()!==1) continue;
      const planned=Array.from({length:7},(_,i)=>start+i).filter(day=>isScheduled(task,day));
      if(planned.length>=2&&planned.every(day=>checked.has(day))) return true;
    }
    return false;
  });
  return [
    ["first","✦","Вышел из меню","Первая выполненная миссия",state.history.length>0],
    ["week","✓","Понедельник в шоке","Закрой все главные миссии за полную неделю",cleanWeek],
    ["ten-habits","↻","Диспетчер уже узнаёт","Закрой 10 побочных привычек",state.history.filter(e=>e.kind==="habit").length>=10],
    ["comeback","↗","Вернулся в сюжет","Выполни миссию после пропуска",backInStory],
    ["campaign","◆","Ключи от города","Заверши первую кампанию",state.mainCount>=state.target||state.archive.some(a=>a.count>=a.target)]
  ];
}
function achievementList(){
  return achievements().map(([id,icon,name,description,earned])=>'<div class="badge" id="badge-'+id+'" tabindex="-1"><span class="type-icon" aria-hidden="true">'+icon+'</span><div><strong>'+name+'</strong><p class="small">'+description+'</p></div><span class="status '+(earned?"":"locked")+'">'+(earned?"Открыто":"Закрыто")+'</span></div>').join("");
}
const achievementArt={
  first:"district-0", week:"district-1", "ten-habits":"district-2",
  comeback:"boulevard", campaign:"district-3"
};
const unlockQueue=[];
let unlockTimer;
let activeUnlock=null;
function earnedAchievements(){
  return achievements().filter(item=>item[4]);
}
function rememberExistingAchievements(){
  if(!Array.isArray(state.announced)){
    state.announced=earnedAchievements().map(item=>item[0]);
  }
}
function collectUnlocks(){
  for(const item of earnedAchievements()){
    if(state.announced.includes(item[0])) continue;
    state.announced.push(item[0]);
    const [achievementId,icon,name,description]=item;
    unlockQueue.push({achievementId,icon,name,description});

  }
}
function hideUnlock(){
  clearTimeout(unlockTimer);
  activeUnlock=null;
  el("#unlock").hidden=true;
}
function unlockStillValid(item){
  if(item.zone!==undefined) return postcardReady(item.zone);
  return earnedAchievements().some(achievement=>achievement[0]===item.achievementId);
}
function playNextUnlock(){
  if(activeUnlock || el("#dialog").open || document.hidden) return;
  const zone=districts.findIndex((district,i)=>postcardReady(i) && !activeContract(i).notified);
  if(zone>=0){
    const district=districts[zone];
    activeUnlock={zone, name:district.contract, description:"Доступна новая открытка «"+district.reward+"»."};
    activeContract(zone).notified=true;
    persist();
  }else{
    while(unlockQueue.length && !unlockStillValid(unlockQueue[0])) unlockQueue.shift();
    if(!unlockQueue.length) return;
    activeUnlock=unlockQueue.shift();
  }
  const {icon,name,description}=activeUnlock;
  const isPostcard=activeUnlock.zone!==undefined;
  const banner=el("#unlock");
  const actionButton=el("#unlock-action");
  const label=isPostcard?"Контракт выполнен":"Достижение открыто";
  banner.classList.toggle("unlock-postcard",isPostcard);
  banner.setAttribute("aria-hidden","false");
  el("#unlock-label").textContent=label;
  const medal=el("#unlock-icon");
  const artwork=isPostcard?"district-"+activeUnlock.zone:achievementArt[activeUnlock.achievementId];
  medal.style.backgroundImage='url("assets/'+artwork+'-small.webp")';
  medal.textContent=icon||"";
  el("#unlock-name").textContent=name;
  el("#unlock-detail").textContent=description;
  actionButton.textContent=isPostcard?"Забрать открытку":"К достижениям";
  actionButton.dataset.action=isPostcard?"claim":"view-achievement";
  if(isPostcard) actionButton.dataset.zone=String(activeUnlock.zone);
  else delete actionButton.dataset.zone;
  banner.hidden=false;
  el("#unlock-live").textContent=label+". "+name+". "+description;
  unlockTimer=setTimeout(()=>{
    hideUnlock();
    requestAnimationFrame(playNextUnlock);
  },10000);
}
function historyBlock(){
  const choices=[["all","Все"],["main","Главные"],["habit","Побочные"],["once","Разовые"]];
  const filters=choices.map(([id,text])=>button(text,"filter","plain",'data-filter="'+id+'" aria-pressed="'+(filter===id)+'"')).join("");
  const rows=[...state.history].filter(e=>filter==="all"||filter===e.kind).sort((a,b)=>b.day-a.day||b.key-a.key).slice(0,10);
  return '<section class="panel missions"><header class="section-head"><h2>История миссий</h2><div class="filter">'+filters+'</div></header>'
    +(rows.length?rows.map(e=>{
      const task=state.tasks.find(t=>t.id===e.id);
      const canUndo=e.day>=state.day-6&&!task?.archived;
      return '<div class="mission-row done"><span class="type-icon" aria-hidden="true">✓</span><div><h3>'+esc(task?.title||e.title)+'</h3><p class="small">'+dateLabel(e.day)+' · +'+e.xp+' XP</p></div>'+(canUndo?button("Отменить","undo","plain",'data-id="'+e.key+'"'):'<span class="small">Готово</span>')+'</div>';
    }).join(""):'<p class="empty">Здесь появятся выполненные миссии.</p>')+'</section>';
}
function profileScreen(){
  const within=state.xp%200;
  return head("","Профиль","Уровень, выполненные дела и награды.",button("Топ игроков","players","alt")+button("Настройки","settings","alt"))
    +'<div class="grid"><div class="stack"><section class="panel profile-card"><div class="meta gold-text">Уровень игрока</div><div class="line"><div class="level-mark">'+level()+'</div><strong class="gold-text">'+state.xp+' XP</strong></div>'+meter(within,200)+'<p class="small">'+(200-within)+' XP до уровня '+(level()+1)+'</p></section>'+historyBlock()+'</div>'
    +'<div class="stack"><section class="panel"><h2>Достижения</h2><div class="badges spaced">'+achievementList()+'</div></section><section class="panel collection"><div><h3>Открытки города</h3><p class="small">'+rewardCount()+' из 4 в коллекции</p></div>'+button("Коллекция","collection","alt")+'</section>'
    +(state.archive.length?'<section class="panel"><h3>Архив кампаний</h3>'+state.archive.map(a=>'<p class="small spaced">'+esc(a.title)+' · '+a.count+' из '+a.target+'</p>').join("")+'</section>':"")+'</div></div>';
}
function render(){
  if(miniLaunch && !miniLaunch.session){
    el("#stage").innerHTML=miniAppGate();
    return;
  }
  hidePrintTip();
  const color=getLighting().color;
  const theme=document.documentElement.style;
  theme.setProperty("--neon",color);
  theme.setProperty("--neon-edge",color+"63");
  theme.setProperty("--neon-glow",color+"29");
  renderNav();
  el("#stage").innerHTML=({today:todayScreen,city:cityScreen,profile:profileScreen,players:playersScreen,base:baseScreen,missions:missionsScreen}[view]||cityScreen)();
}
function formScreen(task=null,kind="habit",template=""){
  const readyMain=currentMain();
  if(kind==="main"&&readyMain&&state.mainCount<state.target&&!task){
    notify("Сначала заверши или архивируй текущую кампанию.");
    kind="habit";
  }
  const taskKind=task?.kind||kind;
  const formId=task?.id||"";
  const repeat=(task?.days||[1,2,3,4,5,6,0]);
  const options=Object.entries(labels).map(([id,title])=>{
    const unavailable=id==="main"&&readyMain&&state.mainCount<state.target;
    return '<option value="'+id+'" '+(id===taskKind?"selected ":"")+(unavailable&&taskKind!==id?"disabled":"")+'>'+title+'</option>';
  }).join("");
  const choices=[1,2,3,4,5,6,0].map(d=>'<label><input type="checkbox" name="days" value="'+d+'" '+(repeat.includes(d)?"checked":"")+'><span>'+weekDays[d]+'</span></label>').join("");
  const lockedType=task?'<input type="hidden" name="kind" value="'+taskKind+'">':'<label class="field">Тип миссии<select name="kind">'+options+'</select></label>';
  const content='<form id="mission-form" data-id="'+formId+'">'+lockedType
    +'<label class="field">Название<input name="title" maxlength="80" required value="'+esc(task?.title||template)+'" placeholder="Например, читать 10 страниц"></label>'
    +'<label class="field">Условие · необязательно<input name="detail" maxlength="200" value="'+esc(task?.detail||"")+'" placeholder="Что считается выполнением?"></label>'
    +'<fieldset id="repeat-field"><legend>Дни недели</legend><div class="days">'+choices+'</div></fieldset>'
    +'<label class="field" id="target-field">Цель кампании<input name="target" type="number" min="3" max="90" value="'+(task?state.target:12)+'" '+(task?"readonly":"")+'></label>'
     +(!task && cinemaProgress() && !cinemaProgress().started?'<label class="field" id="project-field">Городской проект<select name="project"><option value="cinema">Восстановить кинотеатр на набережной</option><option value="">Только моя цель</option></select></label>':"")
    +'<label class="field" id="date-field">Дата · необязательно<input name="date" type="date" value="'+(Number.isInteger(task?.due)?dayISO(task.due):"")+'"></label>'
    +'<p id="form-error" class="form-error" aria-live="polite"></p>'
    +'<div class="button-row"><button type="submit" class="btn">'+(task?"Сохранить":taskKind==="main"?"Начать кампанию":"Создать миссию")+'</button>'
    +(task&&!task.archived?button("В архив","archive-ask","plain",'type="button" data-id="'+task.id+'"'):"")
    +(task?.kind==="once"&&!task.archived&&!completion(task)?button("Выполнено","complete","alt",'type="button" data-id="'+task.id+'"'):"")+'</div></form>';
  modal(task?"Миссия":kind==="main" && finishedChapters().length?"Новая глава":"Новая миссия",content);
  syncFields();
  el("#mission-form [name=title]").focus();
}
function syncFields(){
  const form=el("#mission-form");
  if(!form) return;
  const kind=form.elements.kind.value;
  if(form.elements.project) el("#project-field").hidden=kind!=="main";
  el("#repeat-field").hidden=kind==="once";
  el("#target-field").hidden=kind!=="main";
  el("#date-field").hidden=kind!=="once";
  form.elements.target.disabled=kind!=="main";
  form.elements.date.disabled=kind!=="once";
  if(!form.dataset.id) form.querySelector('[type="submit"]').textContent=kind==="main"?"Начать кампанию":"Создать миссию";
}
function setFormError(text){
  el("#form-error").textContent=text;
}
function archiveTask(task){
  if(task.archived) return;
  if(task.kind==="main"){
    state.archive.unshift({id:task.id,title:task.title,count:state.mainCount,target:state.target});
    state.mainCount=0;
    state.target=12;
  }
  task.archived=true;
  task.archivedOn=state.day;
}
function submitMission(event){
  const form=event.target;
  if(form.id!=="mission-form") return;
  event.preventDefault();
  const data=new FormData(form);
  const title=String(data.get("title")||"").trim();
  const detail=String(data.get("detail")||"").trim();
  const kind=data.get("kind");
  const task=state.tasks.find(t=>t.id===form.dataset.id);
  const days=data.getAll("days").map(Number);
  const target=Number(data.get("target"));
  const rawDate=data.get("date");
  const due=rawDate?Math.round((Date.parse(rawDate+"T12:00:00Z")-state.origin)/864e5):null;
  if(!title) return setFormError("Введи название миссии.");
  if(kind!=="once"&&!days.length) return setFormError("Выбери хотя бы один день.");
  if(kind==="main"&&!task&&(!Number.isInteger(target)||target<3||target>90)) return setFormError("Укажи цель от 3 до 90 выполнений.");
  if(kind==="once"&&due!==null&&due<state.day&&due!==task?.due) return setFormError("Выбери сегодняшнюю или будущую дату.");
  const main=currentMain();
  if(kind==="main"&&!task&&main&&state.mainCount<state.target) return setFormError("У тебя уже есть активная кампания.");
  const fields={kind,title,detail,days:kind==="once"?[]:days,due:kind==="once"?due:null};
  if(task) Object.assign(task,fields);
  else{
    if(kind==="main"){
      if(data.get("project")==="cinema" && cinemaProgress() && !cinemaProgress().started) fields.project="cinema";
      if(main) archiveTask(main);
      state.target=target;
      state.mainCount=0;
    }
    state.tasks.push({id:"mission-"+(crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(36)).join("-")),...fields,archived:false,activeFrom:state.day});
  }
  state.seenFirst=true;

  persist();
  dismiss();
  go(view==="missions"?"missions":"today");
  notify(task?"Изменения сохранены.":kind==="main"?"Кампания началась. Город в курсе.":"Миссия добавлена.");
}
function changeProgress(){
  const earned=(count,target)=>Math.min(3,Math.floor(count*3/target));
  state.highest=Math.max(earned(state.mainCount,state.target),...state.archive.map(a=>earned(a.count,a.target)));
}
function recordCompletion(task){
  const xp=task.kind==="main"?50:20;
  const key=++state.sequence;
  state.history.push({key,id:task.id,title:task.title,kind:task.kind,day:state.day,xp});
  state.xp+=xp;
  if(task.kind==="main") state.mainCount++;
  return {xp,key};
}
function complete(task){
  if(!task||task.archived||completion(task)) return;
  if(task.kind==="main"&&state.mainCount>=state.target) return;
  if(task.kind!=="once"&&!task.days.includes(dayDate(state.day).getUTCDay())) return;
  const before=state.highest;
  const previousLevel=level();
  const previousRoom=baseLevel();
  const oldStage=task.project==="cinema"?cinemaProgress()?.stage:null;
  const {xp,key}=recordCompletion(task);
  changeProgress();
  collectUnlocks();
  persist();
  if(el("#dialog").open) dismiss();
  render();
  let note="Миссия выполнена · +"+xp+" XP";
  if(level()>previousLevel) note+=" · Уровень "+level();
  const newRoom=baseLevel()>previousRoom?rooms[baseLevel()]:null;
  const newDistrict=state.highest>before?districts[state.highest]:null;
  if(newDistrict) selected=state.highest;
  if(task.kind==="main" && state.mainCount===state.target){
    const extra=newRoom?'<p class="small spaced">Также открыта база «'+esc(newRoom.name)+'».</p>':"";
    finale(finishedChapters().at(-1),true,extra);
  }else if(Number.isInteger(oldStage) && cinemaProgress().stage>oldStage){
    showCinema(oldStage);
    if(newRoom) note+=" · Открыта база «"+newRoom.name+"»";
  }else if(newRoom||newDistrict){
    const roomMarkup=newRoom?baseImage(baseLevel(),"base-thumb base-toast-art")+'<h3>'+newRoom.name+'</h3><p class="small">'+newRoom.detail+'</p>':"";
    const districtMarkup=newDistrict?'<div class="spaced"><h3>'+newDistrict.name+'</h3><p class="small">Открыт контракт «'+newDistrict.contract+'».</p></div>':"";
    const roomButton=newRoom?button("Посмотреть базу","visit-room","",'data-room="'+baseLevel()+'"'):"";
    const districtButton=newDistrict?button("Открыть район","city-zone",newRoom?"alt":"",'data-zone="'+selected+'"'):"";
    modal(newRoom?"Открыта новая база":"Новый район",roomMarkup+districtMarkup+'<div class="button-row spaced">'+roomButton+districtButton+button("Продолжить","close","alt")+'</div>');
    if(newRoom) note+=" · Открыта новая база";
    if(newDistrict) note+=" · Новый район";
  }
  notify(note,key);
  pulse(el("#headerxp"));
  pulse(el("#toast"));
  playNextUnlock();

}
function undo(key){
  const event=state.history.find(e=>e.key===key);
  const task=state.tasks.find(t=>t.id===event?.id);
  if(!event||task?.archived||event.day<state.day-6) return;
  state.history=state.history.filter(e=>e.key!==key);
  state.xp-=event.xp;
  if(event.kind==="main") state.mainCount--;
  changeProgress();
  districts.forEach((district,i)=>{
    const contract=activeContract(i);
    if(contract && contractProgress(i)<district.count){
      contract.claimed=false;
      contract.notified=false;
    }
  });
  for(let i=unlockQueue.length-1;i>=0;i--){
    if(!unlockStillValid(unlockQueue[i])) unlockQueue.splice(i,1);
  }
  persist();
  render();
  if(activeUnlock && !unlockStillValid(activeUnlock)) hideUnlock();
  playNextUnlock();
  notify("Отметка отменена. Прогресс пересчитан.");
}
function collectionScreen(){
  modal("Открытки города",'<p class="small">'+rewardCount()+' из 4 · За выполнение контрактов районов</p><div class="cards spaced">'+districts.map((d,i)=>{
    const earned=activeContract(i)?.claimed;
    return '<button class="postcard '+(earned?"":"is-locked")+'" data-action="'+(earned?"postcard":"city-zone")+'" data-zone="'+i+'" style="--position:'+d.crop+'">'+districtArt(i)+'<strong>'+d.reward+'</strong><span>'+(earned?"В коллекции":"Контракт · "+d.short)+'</span></button>';
  }).join("")+'</div>');
}
function showPostcard(index,gained=false){
  const d=districts[index];
  if(!d||!activeContract(index)?.claimed) return;
  modal(d.reward,'<div class="district-preview" style="height:230px;--position:'+d.crop+'">'+districtArt(index)+'</div><div class="status">'+(gained?"Открытка получена":"В коллекции")+'</div><p>'+d.name+' · «'+d.contract+'»</p><div class="spaced">'+button("К коллекции","collection","alt")+'</div>');
}
function switchMode(){
  hideUnlock();
  unlockQueue.length=0;
  persist();
  mode=mode==="demo"?"player":"demo";
  state=loadDemo();
  rememberExistingAchievements();
  syncDay();
  collectUnlocks();
  selected=state.highest;
  filter="all";
  if(el("#dialog").open) dismiss();
  el("#toast").hidden=true;
  persist();
  go("today");
  playNextUnlock();
  notify(mode==="demo"?"Демо открыто. Попробуй выполнить миссию.":"Твой профиль открыт.");
}
function showSettings(){
  modal("Настройки",'<p class="small">Миссии и прогресс сохраняются в этом браузере. У демо отдельный профиль.</p><div class="button-row spaced">'+button("Скачать данные","export","alt")+button(mode==="demo"?"В свой профиль":"Открыть демо","demo","plain")+'</div>');
}
function exportState(){
  const url=URL.createObjectURL(new Blob([JSON.stringify({format:"streaky-v1",data:state},null,2)],{type:"application/json"}));
  const link=document.createElement("a");
  link.href=url;
  link.download="streaky-"+mode+".json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
  notify("Копия данных подготовлена.");
}
function focusDistrict(){
  const panel=el("#district-panel");
  panel?.querySelector("h2")?.focus({preventScroll:true});
  if(innerWidth<=720) panel?.scrollIntoView({block:"start",behavior:"instant"});
}
let visiblePrintTip=null;
function hidePrintTip(){
  if(visiblePrintTip) visiblePrintTip.hidden=true;
  visiblePrintTip=null;
}
function showPrintTip(wrapper){
  const tip=wrapper.querySelector(".print-tip");
  if(visiblePrintTip===tip) return;
  hidePrintTip();
  visiblePrintTip=tip;
  tip.hidden=false;
  const card=wrapper.getBoundingClientRect();
  const grid=wrapper.parentElement.getBoundingClientRect();
  const left=Math.min(grid.right-tip.offsetWidth,Math.max(grid.left,card.left+(card.width-tip.offsetWidth)/2));
  tip.style.left=(left-card.left)+"px";
  tip.classList.toggle("below",card.top<tip.offsetHeight+12);
}
document.addEventListener("pointerover",event=>{
  const wrapper=event.target.closest(".locked-print");
  if(wrapper && event.pointerType!=="touch") showPrintTip(wrapper);
});
document.addEventListener("pointerout",event=>{
  const wrapper=event.target.closest(".locked-print");
  if(wrapper && event.pointerType!=="touch" && wrapper.contains(visiblePrintTip) && !wrapper.contains(event.relatedTarget)) hidePrintTip();
});
document.addEventListener("focusin",event=>{
  const wrapper=event.target.closest(".locked-print");
  if(wrapper && event.target.matches(":focus-visible")) showPrintTip(wrapper);
});
document.addEventListener("focusout",event=>{
  if(visiblePrintTip?.parentElement.contains(event.target)) hidePrintTip();
});
document.addEventListener("pointerdown",event=>{
  if(visiblePrintTip && !visiblePrintTip.parentElement.contains(event.target)) hidePrintTip();
});
document.addEventListener("keydown",event=>{
  if(event.key==="Escape") hidePrintTip();
});
function action(event){
  const trigger=event.target.closest("button[data-action],button[data-nav]");
  if(!trigger||trigger.disabled) return;
  if(miniLaunch && !miniLaunch.session){
    if(trigger.dataset.action==="mini-retry") enterMiniApp();
    return;
  }
  const {action:kind,nav,id,zone,template}=trigger.dataset;
  if(nav){if(el("#dialog").open)dismiss();go(nav);return;}
  const index=Number(zone);
  const task=()=>state.tasks.find(t=>t.id===id);
  switch(kind){
    case "telegram-login": startLogin(); break;
    case "rank-refresh": refreshBoard();flushGame();break;
    case "rank-logout": logoutPlayer();break;
    case "rank-name":
      if(account && mode==="player") modal("Игровой ник",'<form id="rank-nick"><label class="field">Ник<input name="nick" maxlength="24" required value="'+esc(account.name)+'"></label><button class="btn" type="submit">Сохранить</button></form>');
      break;
    case "rank-remote":
      if(conflict) acceptRemote(conflict);
      break;
    case "rank-local":
      if(conflict && account){account.revision=conflict.revision;conflict=null;cache(accountKey,account);lastLocal="";persist();render();flushGame();}
      break;
    case "players": case "city": case "today": case "base": case "missions":
      if(el("#dialog").open)dismiss();
      go(kind);
      break;
    case "cinema": showCinema(); break;
    case "chapter-poster": finale(finishedChapters().find(c=>c.id===id)); break;
    case "marquee": marqueeEditor(); break;
    case "adopt-cinema": {
      const current=currentMain();
      const cinema=cinemaProgress();
      if(!current || !cinema || cinema.started || state.mainCount>=state.target) return;
      current.project="cinema";
      persist();render();showCinema();
      break;
    }
    case "demo-finale-ask":
      if(mode==="demo" && currentMain() && state.mainCount<state.target) modal("Перейти к последнему шагу?",'<p>В демо будут отмечены предыдущие выполнения этой главы. Последнюю галочку поставишь сам.</p><div class="button-row spaced">'+button("Перемотать демо","demo-finale","")+button("Отмена","close","plain")+'</div>');
      break;
    case "demo-finale": fastForwardDemo(); break;
    case "view-achievement": {
      const id=activeUnlock?.achievementId;
      if(!id) return;
      hideUnlock();
      go("profile");
      const badge=el("#badge-"+id);
      badge?.focus({preventScroll:true});
      badge?.scrollIntoView({block:"center"});
      requestAnimationFrame(playNextUnlock);
      break;
    }
    case "city-zone":
      selected=index;
      if(el("#dialog").open)dismiss();
      go("city");
      focusDistrict();
      break;
    case "zone":
      selected=index;
      render();
      focusDistrict();
      break;
    case "visit-room": {
      const room=Number(trigger.dataset.room);
      if(!rooms[room]) return;
      if(el("#dialog").open) dismiss();
      go("base",true,room);
      break;
    }
    case "choose-room": {
      const room=Number(trigger.dataset.room);
      if(!Number.isInteger(room)||!rooms[room]||room>baseLevel()) return;
      state.selectedBase=room;
      basePreview=null;
      editingSlot=0;
      persist();
      render();
      el('[data-action="preview-room"][data-room="'+room+'"]')?.focus({preventScroll:true});
      notify("Твоя база — "+rooms[room].name+".");
      break;
    }
    case "preview-room": {
      const room=Number(trigger.dataset.room);
      if(!rooms[room]) return;
      basePreview=room;
      editingSlot=0;
      render();
      el('[data-room="'+room+'"]')?.focus({preventScroll:true});
      break;
    }
    case "poster-slot": {
      const slot=Number(trigger.dataset.slot);
      const room=basePreview??currentBase();
      if(!Number.isInteger(slot)||slot<0||slot>=posterSlots[room]||room>baseLevel()||state.xp<slotXp[slot]) return;
      editingSlot=slot;
      render();
      el('[data-action="poster-slot"][data-slot="'+slot+'"]')?.focus({preventScroll:true});
      break;
    }
    case "wall-print": {
      const print=posterCatalog().find(item=>item.id===trigger.dataset.print);
      if(!print) return;
      if(!printAvailable(print)){
        const wrapper=trigger.closest?.(".locked-print");
        if(wrapper) showPrintTip(wrapper);
        return;
      }
      const room=basePreview??currentBase();
      if(room>baseLevel()) return;
      const ids=storedPosters(room);
      const slot=editingSlot<ids.length && state.xp>=slotXp[editingSlot]?editingSlot:0;
      ids[slot]=print.id;
      state.roomPosters??={};
      state.roomPosters[room]=ids;
      persist();
      render();
      el('[data-print="'+print.id+'"]')?.focus({preventScroll:true});
      break;
    }
    case "lighting": {
      const light=lights.find(item=>item.id===trigger.dataset.light);
      if(!light||state.xp<light.xp) return;
      state.light=light.id;
      persist();
      render();
      el('[data-light="'+light.id+'"]')?.focus({preventScroll:true});
      notify("Подсветка изменена.");
      break;
    }
    case "take":
      if(index>state.highest||activeContract(index)) return;
      state.contracts[index]={after:state.sequence,claimed:false};
      persist();
      render();
      notify("Контракт принят. Следующие миссии идут в зачёт.");
      break;
    case "claim":
      if(!postcardReady(index)) return;
      if(activeUnlock?.zone===index) hideUnlock();
      activeContract(index).claimed=true;
      persist();
      render();
      showPostcard(index,true);
      break;
    case "collection": collectionScreen(); break;
    case "postcard": showPostcard(index); break;
    case "new": formScreen(null,trigger.dataset.kind);break;
    case "edit": if(task()) formScreen(task());break;
    case "complete": complete(task());break;
    case "undo": undo(Number(id));break;
    case "next-day":
      if(mode!=="demo") break;
      state.day++;
      collectUnlocks();
      playNextUnlock();
      persist();
      render();
      notify(todayLabel());
      break;
    case "filter":
      filter=trigger.dataset.filter;
      render();
      el('[data-filter="'+filter+'"]')?.focus({preventScroll:true});
      break;
    case "archive-ask":
      if(task()) modal("Архивировать миссию?",'<p class="small">Миссия исчезнет из расписания. Отметки, XP и открытые районы сохранятся.</p><div class="button-row spaced">'+button("В архив","archive","",'data-id="'+id+'"')+button("Оставить","close","alt")+'</div>');
      break;
    case "archive":
      if(task()) archiveTask(task());
      persist();
      dismiss();
      render();
      notify("Миссия в архиве.");
      break;
    case "settings": showSettings(); break;
    case "demo-reset-ask":
      if(mode==="demo") modal("Сбросить демо?",'<p class="small">Демо вернётся к первому дню и 380 XP. Добавленные в демо миссии, отметки и награды будут сброшены.</p><div class="button-row spaced">'+button("Отмена","close","alt")+button("Сбросить демо","demo-reset","")+'</div>');
      break;
    case "demo-reset":
      if(mode!=="demo") return;
      hideUnlock();
      unlockQueue.length=0;
      el("#unlock-live").textContent="";
      state=seed();
      rememberExistingAchievements();
      selected=state.highest;
      filter="all";
      basePreview=null;
      persist();
      dismiss();
      go("today");
      notify("Демо сброшено. У тебя снова 380 XP.");
      break;
    case "demo": switchMode(); break;
    case "export": exportState();break;
    case "close": dismiss();break;
  }
}
function pulse(node){
  if(node?.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches){
    node.animate([{scale:"1"},{scale:"1.065",offset:.38},{scale:"1"}],{duration:460,easing:"ease-out"});
  }
}
function enterPage(){
  if(matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const stage=el("#stage");
  stage.animate?.([{opacity:.45,transform:"translateY(8px)"},{opacity:1,transform:"none"}],{duration:290,easing:"ease-out"});
}
function syncDay(){
  if(mode==="demo") return false;
  const day=Math.round((localNoon()-state.origin)/864e5);
  if(day===state.day) return false;
  state.day=day;
  return true;
}
function refreshDay(){if(syncDay()){collectUnlocks();persist();render();}playNextUnlock();}
window.addEventListener("focus",refreshDay);
document.addEventListener("visibilitychange",()=>{if(!document.hidden) refreshDay();});
setInterval(refreshDay,30000);
window.addEventListener("hashchange",()=>go(readRoute()));
document.addEventListener("click",action);
document.addEventListener("change",event=>{
  if(event.target.matches("#mission-form [name=kind]")) syncFields();
  const key=event.target.dataset.signSetting;
  if(!signAvailable(key,event.target.value)) return;
  state.signStyle??={};
  state.signStyle[key]=event.target.value;
  persist();
  render();
  el('[data-sign-setting="'+key+'"]')?.focus({preventScroll:true});
});
document.addEventListener("input",event=>{
  if(event.target.form?.id==="marquee-form") return previewMarquee(event.target.form);
  if(event.target.id!=="room-sign-input"||state.xp<signUnlockXp) return;
  state.roomSign=event.target.value.slice(0,18).trim();
  const sign=el(".base-view .wall-sign");
  sign.innerHTML=neonSign(state.roomSign);
  sign.hidden=!state.roomSign;
  persist();
});
document.addEventListener("submit",event=>{
  if(["rank-search","rank-code","rank-nick"].includes(event.target.id)) rankSubmit(event);
  else if(event.target.id==="marquee-form") saveMarquee(event);
  else submitMission(event);
});
rememberExistingAchievements();
syncDay();
collectUnlocks();
playNextUnlock();
persist();
render();
enterPage();

if(miniLaunch) enterMiniApp();
else restoreAccount();
window.addEventListener("online",()=>{
  if(connected) flushGame();
  else if(miniLaunch) enterMiniApp();
  else restoreAccount();
});
setInterval(()=>{if(!document.hidden){flushGame();if(view==="players") refreshBoard();}},30000);
