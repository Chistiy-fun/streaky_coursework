
"use strict";
const rooms = [
  {name:"Комната в мотеле",xp:0,detail:"Первый ключ. Места в самый раз для одного нового дела.",alt:"Номер мотеля с открытым бирюзовым окном и видом на пальмы",image:"assets/room-0.webp?v=original-1"},
  {name:"Рабочий уголок",xp:200,detail:"Стол, полка и лампа. Теперь у твоих планов есть адрес.",alt:"Рабочий стол у светло-зелёной стены, книги и вид на побережье",image:"assets/room-1.webp?v=original-1"},
  {name:"Неоновая студия",xp:400,detail:"Неон, диван и вид на город. По соседству больше никто не спрашивает, чем ты занят.",alt:"Музыкальная студия с кожаным диваном и ночным городом за окном",image:"assets/room-2.webp?v=original-1"},
  {name:"Терраса над городом",xp:600,detail:"Теперь весь Сан-Эстеро как на ладони.",alt:"Терраса с каменной стеной, льняными подушками и видом на океан",image:"assets/room-3.webp?v=original-1"}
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
const hasOwn=(record,key)=>Object.prototype.hasOwnProperty.call(record,key);
const lastItem=items=>items[items.length-1];
const currentTab = view => view === "missions" ? "today" : view;
const storageKey = "streaky-city-v1";
const appearanceKey = storageKey+"-appearance";
const appearanceModes = {classic:"Классическое",winter:"Зимнее без снега",snow:"Зимнее со снегом"};
function localNoon(){
  const now=new Date();
  return Date.UTC(now.getFullYear(),now.getMonth(),now.getDate(),12);
}
let mode="player";
const dateFormatter = new Intl.DateTimeFormat("ru-RU",{weekday:"long",day:"numeric",month:"long",timeZone:"UTC"});
const briefDate = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",timeZone:"UTC"});

function newGame(){
  return {origin:localNoon(),day:0,mainCount:0,target:12,xp:0,sequence:0,highest:0,history:[],
    tasks:[],selectedBase:0,contracts:{},archive:[],light:"amber",seenFirst:false};
}
function hydrateGame(saved){
  const game={...saved};
  // Older saves can have mission history without the fields used by the current UI.
  for(const [key,value] of Object.entries(newGame())){
    if(game[key]==null) game[key]=value;
  }
  if(!Number.isFinite(saved.origin) || !Number.isFinite(new Date(saved.origin).getTime())){
    const origin=localNoon()-game.day*864e5;
    game.origin=Number.isSafeInteger(game.day) && Number.isFinite(new Date(origin).getTime())?origin:localNoon();
  }
  if(!Number.isInteger(saved.selectedBase) || !rooms[saved.selectedBase]){
    game.selectedBase=highestBase(game.xp);
  }
  return game;
}
function loadDemo(){
  try{
    const saved=readCache(gameKey());
    if(saved && Array.isArray(saved.tasks) && Array.isArray(saved.history) && saved.contracts){
      return hydrateGame(saved);
    }
  }catch{}
  return mode==="demo"?JSON.parse(JSON.stringify(demoTemplate)):newGame();
}
recoverLocalProfile();
let state=miniLaunch?newGame():loadDemo();
if(mode==="player" && account) lastLocal=JSON.stringify(state);
const routes=["today","city","base","profile","missions","players","admin"];
const readRoute=()=>routes.includes(location.hash.slice(1))?location.hash.slice(1):"today";
let view=readRoute();
let basePreview=null;
let wallCloseup=false;
let selected=openDistrict();
let filter="all";
const noticeDuration=5000;
let toastTimer;
let modalTimer;
let dialogFrom;
let welcomeReady=false;

function updateSnowfall(){
  const snowfall=el("#snowfall");
  snowfall.hidden=document.hidden || document.documentElement.dataset.appearance!=="snow";
  if(snowfall.hidden || snowfall.childElementCount) return;
  const flakes=document.createDocumentFragment();
  const count=27;
  for(let i=0;i<count;i++){
    const flake=document.createElement("span");
    const duration=15+Math.random()*13;
    flake.style.setProperty("--flake-left",((i+Math.random())/count*100)+"%");
    flake.style.setProperty("--flake-size",(1.6+Math.random()*2)+"px");
    flake.style.setProperty("--flake-opacity",.2+Math.random()*.38);
    flake.style.setProperty("--flake-drift",((Math.random()-.5)*60)+"px");
    flake.style.setProperty("--flake-duration",duration+"s");
    flake.style.setProperty("--flake-delay",(-duration*Math.random())+"s");
    flakes.append(flake);
  }
  snowfall.append(flakes);
}

function mobilePicture(name, img){
  return '<picture class="responsive-art"><source media="(max-width: 720px)" srcset="assets/'+name+'-small.webp?v=original-1">'+img+'</picture>';
}
const districtArt=index=>mobilePicture("district-"+index,'<img class="art postcard-art" src="assets/district-'+index+'.webp?v=original-1" alt="">');
const art=() => mobilePicture("city",'<img class="art" src="assets/city.webp?v=original-1" alt="">');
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
const levelStatuses=[
  "Подозрительно новый", "Районный стажёр", "Сосед с амбициями", "Угроза прокрастинации",
  "Ходячий дедлайн", "Диспетчер в панике", "Свой у неона", "Мэр без выборов",
  "Гроза выходных", "Заноза мэрии", "Легенда под прикрытием", "Причина продлить отпуск"
];
function levelProgress(total=state.xp){
  let number=1, cost=200, earned=total;
  while(earned>=cost){
    earned-=cost;
    number++;
    cost+=10;
  }
  const status=levelStatuses[(number-1)%levelStatuses.length];
  const rank=Math.floor((number-1)/levelStatuses.length)+1;
  return {number,cost,earned,status:rank===1?status:status+" · ранг "+rank};
}
const level=()=>levelProgress().number;
function highestBase(xp){
  return Math.max(0,rooms.filter(room=>xp>=room.xp).length-1);
}
function activeGrants(){return (mode==="demo"?state.demoGrants:account?.grants)??{};}
function progressXP(game,adjustment){
  return Math.max(0,game.history.reduce((total,event)=>total+(event.kind==="main"?50:20),0)+adjustment);
}
function recalculateXP(){
  state.xp=progressXP(state,(mode==="demo"?state.demoXpAdjustment:account?.xpAdjustment)??0);
}
function openDistrict(){return Math.max(state.highest,activeGrants().district??0,...(activeGrants().postcards??[]));}
function hasPostcard(index){return Boolean(activeContract(index)?.claimed || activeGrants().postcards?.includes(index));}
const baseLevel=()=>Math.max(highestBase(state.xp),activeGrants().room??0);
const currentBase=()=>Math.min(state.selectedBase,baseLevel());
const getLighting=()=>lights.find(light=>light.id===state.light&&state.xp>=light.xp)||lights[0];
const rewardCount=()=>districts.filter((_,index)=>hasPostcard(index)).length;
const meter=(num,total)=>'<div class="bar" role="progressbar" aria-label="Прогресс" aria-valuenow="'+Math.min(num,total)+'" aria-valuemax="'+total+'"><span style="--fill:'+Math.min(100,100*num/total)+'%"></span></div>';

function persist(completedMission){
  if(miniLaunch && !miniLaunch.session) return;
  const serialized=JSON.stringify(state);
  cache(gameKey(),state);
  rememberGame(serialized,completedMission);
}
function notify(message, undoId){
  clearTimeout(toastTimer);
  const toast=el("#toast");
  toast.innerHTML='<span>'+esc(message)+'</span>'+(undoId?button("Отменить","undo","alt",'data-id="'+undoId+'"'):"");
  toast.hidden=false;
  toastTimer=setTimeout(()=>{toast.hidden=true;},noticeDuration);
}
function modal(title,content,{temporary=false}={}){
  clearTimeout(modalTimer);
  clearMetricsExport();
  const dialog=el("#dialog");
  dialog.classList.remove("room-viewer");
  if(!dialog.open) dialogFrom=document.activeElement;
  dialog.innerHTML='<div class="dialog-head"><h2 id="dialog-title">'+esc(title)+'</h2><button class="close-button" data-action="close" aria-label="Закрыть">×</button></div>'+content;
  if(activeUnlock){
    unlockQueue.unshift(activeUnlock);
    hideUnlock();
  }
  if(!dialog.open){
    try{dialog.showModal();}
    catch(error){
      if(dialog.hasAttribute("data-fallback")) throw error;
      installDialogFallback(dialog);
      dialog.showModal();
    }
  }
  if(temporary) modalTimer=setTimeout(dismiss,noticeDuration);
}
function dismiss(){clearTimeout(modalTimer);el("#dialog").close();}
function installDialogFallback(dialog){
  dialog.dataset.fallback="";
  dialog.setAttribute("role","dialog");
  dialog.setAttribute("aria-modal","true");
  Object.defineProperty(dialog,"open",{get:()=>dialog.hasAttribute("open")});
  dialog.showModal=()=>{
    dialog.setAttribute("open","");
    document.body.classList.add("dialog-open");
    const first=dialog.querySelector("[autofocus]")||dialog.querySelector(".close-button");
    first?.focus();
  };
  dialog.close=()=>{
    if(!dialog.open) return;
    dialog.removeAttribute("open");
    document.body.classList.remove("dialog-open");
    dialog.dispatchEvent(new Event("close"));
  };
  document.addEventListener("keydown",event=>{
    if(!dialog.open) return;
    if(event.key==="Escape"){event.preventDefault();dismiss();}
    if(event.key!=="Tab") return;
    const controls=[...dialog.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')]
      .filter(control=>control.getClientRects().length);
    if(!controls.length) return;
    const first=controls[0],last=lastItem(controls);
    const active=document.activeElement;
    if(!dialog.contains(active) || (event.shiftKey?active===first:active===last)){
      event.preventDefault();
      (event.shiftKey?last:first).focus();
    }
  });
}
if(typeof el("#dialog").showModal!=="function") installDialogFallback(el("#dialog"));
el("#dialog").addEventListener("close",()=>{
  if(el("#dialog").open) return;
  clearTimeout(modalTimer);
  clearMetricsExport();
  if(dialogFrom?.isConnected) dialogFrom.focus();
  showOnboarding();
  requestAnimationFrame(playNextUnlock);
});
function showWelcome(){
  const start=currentMain()?"К миссиям":"Создать главную миссию";
  modal("Добро пожаловать в Сан-Эстеро",`
    <div class="welcome-guide">
      <p>Streaky — игровой трекер привычек. Выбирай реальные дела, выполняй их и развивай свой уголок города.</p>
      <ul class="welcome-steps">
        <li><span aria-hidden="true">◉</span><div><strong>Сегодня</strong>Создай главную миссию для привычки, которую хочешь развить. Выбери дни и отмечай выполнение.</div></li>
        <li><span aria-hidden="true">◈</span><div><strong>Город</strong>Главная миссия открывает районы. В районах можно брать контракты и получать открытки.</div></li>
        <li><span aria-hidden="true">⌂</span><div><strong>База</strong>За миссии начисляется XP. С опытом открываются новые комнаты, постеры и подсветка.</div></li>
      </ul>
      <div class="button-row">${button("Пройти гайд","guide","",'data-step="0" autofocus')}${button(start,"welcome-start","alt")}${button("Позже","close","plain")}</div>
    </div>`);
}
const guideSteps=[
  ["Начни с главной миссии", [
    "В Streaky реальные дела становятся миссиями. Открой «Сегодня», нажми «Создать главную миссию» и добавь привычку, например «Читать 10 страниц».",
    "Выбери дни недели и цель кампании — сколько раз нужно выполнить миссию. Когда дело сделано, вернись в «Сегодня» и нажми «Отметить выполнение»."
  ]],
  ["Добавь другие дела", [
    "В «Сегодня» нажми «+ Задание». Для регулярного дела выбери побочную миссию и укажи дни. Для одной задачи выбери «Разовая» и при желании поставь дату.",
    "Через «Все задания» можно редактировать и архивировать миссии. Недавнюю отметку можно отменить в истории профиля."
  ]],
  ["Открой город и возьми контракт", [
    "Полоса в главной миссии показывает, сколько выполнений осталось до следующего района. Посмотреть открытые районы можно во вкладке «Город».",
    "Выбери район и нажми «Взять контракт». Выполни его условия, затем забери открытку. Некоторые контракты также дают декор для базы."
  ]],
  ["Обстрой базу", [
    "Открой «База → Выбор базы». Выбери доступную комнату и нажми «Переехать сюда» под списком.",
    "В «Декоре комнаты» настраиваются стол, лампа и окно. Ниже можно повесить постеры и оформить вывеску. Новые комнаты и места для декора открываются за XP."
  ]],
  ["Закончи главу и забери награду", [
    "Когда наберёшь нужное число выполнений главной миссии, глава завершится. Её афишу можно повесить на базе.",
    "На финальном экране или в разделе «Декор комнаты» нажми «Выбрать награду главы». Затем в «Сегодня» можно запустить новую главу."
  ]],
  ["Сохрани прогресс и включи напоминания", [
    "Если играешь в браузере, зайди в «Игроки → Войти через Telegram». С этим профилем можно продолжить игру на другом устройстве.",
    "В «Профиль → Настройки → Напоминания» выбери время и часовой пояс. Если на сегодня остались миссии, бот напишет в Telegram."
  ]]
];
function showGuide(step){
  if(!Number.isInteger(step) || !guideSteps[step]) return;
  const [title, paragraphs]=guideSteps[step];
  const back=step>0?button("Назад","guide","plain",'data-step="'+(step-1)+'"'):"";
  const forward=step+1<guideSteps.length
    ?button("Дальше","guide","",'data-step="'+(step+1)+'"')
    :button("Готово","close","");
  modal(title,'<div class="guide-page"><p class="meta">Гайд · '+(step+1)+' из '+guideSteps.length+'</p>'+
    paragraphs.map(paragraph=>"<p>"+esc(paragraph)+"</p>").join("")+
    '<div class="button-row">'+back+forward+'</div></div>');
  const heading=el("#dialog-title");
  heading.tabIndex=-1;
  el("#dialog").scrollTop=0;
  heading.focus({preventScroll:true});
}
const tabHints={
  today:["Начни с привычки","Создай главную миссию для привычки и отмечай её выполнение здесь. Через «+ Задание» можно добавить другие привычки и разовые дела."],
  city:["Выбери район на карте","Открой район и возьми контракт. За выполнение его условий получишь открытку. Новые районы открываются по мере выполнения главной миссии."],
  base:["Обстрой свой уголок","В «Декоре комнаты» можно менять обстановку, а на стене развешивать постеры. Выполняй миссии, чтобы накопить XP на переезд."],
  players:["Посмотри, кто впереди","В топе игроки отсортированы по XP. Войди через Telegram, чтобы увидеть своё место и выбрать игровой ник."],
  profile:["Проверь свой прогресс","Здесь видны уровень, достижения и история миссий. В настройках можно выбрать время напоминаний от бота."]
};
function showOnboarding(){
  if(!welcomeReady || (miniLaunch && !miniLaunch.session) || mode!=="player" || conflict ||
     document.body.classList.contains("city-opening") || el("#dialog").open) return;
  if(!state.welcomeSeen && !state.tasks.length && !state.history.length && !state.archive.length){
    showWelcome();
    state.welcomeSeen=true;
    state.dismissedTabHints=[];
    persist();
    return;
  }
  const tab=currentTab(view);
  const tip=tabHints[tab];
  // Older profiles recorded impressions without distinguishing a click on «Понятно».
  if(!tip || (!Array.isArray(state.dismissedTabHints) && !Array.isArray(state.seenTabHints))) return;
  if(state.dismissedTabHints?.includes(tab) || el("#tab-hint")) return;
  const head=el("#stage .page-head");
  if(!head) return;
  const [title,description]=tip;
  head.insertAdjacentHTML("afterend",'<aside id="tab-hint" class="tab-hint" aria-labelledby="tab-hint-title">'+
    '<div><h2 id="tab-hint-title">'+esc(title)+'</h2><p>'+esc(description)+'</p></div>'+
    button("Понятно","dismiss-tab-hint","plain", 'type="button"')+'</aside>');
}
function dismissTabHint(){
  const hint=el("#tab-hint");
  if(!hint) return;
  const tab=currentTab(view);
  if(!Array.isArray(state.dismissedTabHints)) state.dismissedTabHints=[];
  if(!state.dismissedTabHints.includes(tab)){
    state.dismissedTabHints.push(tab);
    persist();
  }
  hint.remove();
  const heading=el("main h1");
  if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
}
function renderNav(){
  const markup=navItems.map(item=>'<button class="nav-btn" data-nav="'+item.id+'" '+((currentTab(view)===item.id)?'aria-current="page"':'')+'><span class="nav-symbol" aria-hidden="true">'+item.icon+'</span>'+item.name+'</button>').join("");
  el("#demo-controls").hidden=mode!=="demo";
  el(".demo").hidden=!demoTemplate;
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
  if(next==="base"){basePreview=preview;editingSlot=0;decorFocus="";}
  render();
  if(next==="players") refreshBoard();
  if(changed) enterPage();
  if(focus){
    window.scrollTo({top:0,behavior:"instant"});
    const heading=el("main h1");
    if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}
  }
}
function renderPageHeader(kicker,title,description,side=""){
  return '<header class="page-head"><div>'+(kicker?'<div class="overline">'+kicker+'</div>':"")+'<h1>'+title+'</h1><p>'+description+'</p></div>'+(side?'<div class="head-side">'+side+'</div>':"")+'</header>';
}
function districtState(index){
  if(hasPostcard(index)) return "Открытка в коллекции";
  if(index<=openDistrict()) return index===0?"Стартовая точка":"Район открыт";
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
  return Boolean(contract && !hasPostcard(index) && index<=openDistrict() && contractProgress(index)>=districts[index].count);
}
function getNext(){
  const index=openDistrict()+1;
  return districts[index]?{district:districts[index],index,remaining:Math.max(0,threshold(index)-state.mainCount)}:null;
}
function cityScreen(){
  const next=getNext();
  const unlocked=openDistrict();
  const mapLegend='<div class="map-legend"><strong>●</strong> Открыто '+(unlocked+1)+' из 4</div>';
  const links=[
    "M18 66 C35 69 44 72 48 62 C52 55 51 49 64 53",
    "M64 53 C59 53 55 50 56 42 C56 36 57 29 59 24",
    "M59 24 C64 31 50 42 49 54 C45 65 51 74 59 77 C69 82 75 78 85 72"
  ];
  const route='<svg class="route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'+links.map((d,i)=>'<path d="'+d+'" class="route-mark '+(i<unlocked?"done":"")+'"/>').join("")+'</svg>';
  const pins=districts.map((d,i)=>'<button class="pin '+(i<=unlocked?"is-open":"")+'" style="--x:'+d.x+'%;--y:'+d.y+'%" data-action="zone" data-zone="'+i+'" aria-pressed="'+(i===selected)+'" aria-label="'+d.name+', '+districtState(i)+'"><span class="pin-symbol" aria-hidden="true">'+(hasPostcard(i)?"✓":d.icon)+'</span><span class="pin-label" aria-hidden="true">'+d.short+'</span></button>').join("");
  const key=districts.map((d,i)=>'<button class="zone-pick" data-action="zone" data-zone="'+i+'" aria-pressed="'+(i===selected)+'"><strong>'+d.short+'</strong><span>'+districtState(i)+'</span></button>').join("");
  const count='<span class="counter"><strong>'+state.mainCount+' / '+state.target+'</strong> · главная миссия</span>';
  const collection='<section class="panel collection"><div><h3>Открытки города</h3><p class="small">'+rewardCount()+' из '+districts.length+' в коллекции</p></div>'+button("Коллекция","collection","alt")+'</section>';
  return renderPageHeader("","Город","Главная миссия открывает районы. В каждом есть контракт и награда.",count)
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
  const open=index<=openDistrict();
  let content='<section id="district-panel" class="panel district"><div class="status '+(open?"":"locked")+'"><span aria-hidden="true">'+(open?"●":"○")+'</span>'+districtState(index)+'</div><h2 tabindex="-1">'+d.name+'</h2><p class="small">'+d.desc+'</p><div class="district-preview" style="--position:'+d.crop+'">'+districtArt(index)+'</div>';
  if(!open){
    const target=threshold(index);
    return content+'<p class="meta">Как открыть</p><p class="spaced">Выполни главную миссию '+target+' раз.</p><div class="contract-progress">'+meter(state.mainCount,target)+'<strong>'+state.mainCount+' / '+target+'</strong></div>'+button(currentMain()?"Перейти к миссиям":"Создать главную миссию",currentMain()?"today":"new", "alt block",currentMain()?"":'data-kind="main"')+'</section>';
  }
  const active=activeContract(index);
  const progress=contractProgress(index);
  const done=progress>=d.count;
  let action=button("Взять контракт","take","block",'data-zone="'+index+'"');
  if(hasPostcard(index)) action=button("Открыть открытку","postcard","alt block",'data-zone="'+index+'"');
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
function missionRow(task,manage=false,day=state.day){
  const event=completion(task,day);
  const done=event && (!manage || !missionDate || event.day===day)?event:null;
  const date=task.kind==="once"?(task.due===null?"Без даты":task.due<state.day&&!done?"Просрочено · "+dateLabel(task.due):dateLabel(task.due)):task.days.map(d=>weekDays[d]).join(", ");
  let note=labels[task.kind]+(date?" · "+date:"");
  if(!manage&&!done&&task.kind!=="main") note+=" · +20 XP";
  if(task.archived) note+=" · Архив";
  if(done&&!manage) note="✓ Выполнено · +"+done.xp+" XP";
  const mainDone=task.kind==="main"&&state.mainCount>=state.target;
  let action;
  if(manage) action=button("Редактировать","edit","alt",'data-id="'+esc(task.id)+'"');
  else if(task.archived) action='<span class="small">Архив</span>';
  else if(done) action=button("Отменить","undo","plain",'data-id="'+done.key+'"');
  else action=button(mainDone?"Кампания завершена":"Отметить","complete",task.kind==="main"?"":"alt",'data-id="'+task.id+'" '+(mainDone?"disabled":""));
  return '<div class="mission-row '+(done?"done":"")+'"><span class="type-icon" aria-hidden="true">'+(done?"✓":symbols[task.kind])+'</span><div><h3>'+esc(task.title)+'</h3><p class="small">'+esc(note)+'</p>'+(task.detail?'<p class="small">'+esc(task.detail)+'</p>':"")+'</div>'+action+'</div>';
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
  return hasOwn(signOptions,key) && hasOwn(signOptions[key],id) && state.xp>=signOptions[key][id][1];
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
  return activeGrants().posters?.includes(print.id) ||
    (state.xp>=print.xp && (print.zone===undefined || hasPostcard(print.zone)));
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
function baseImage(index,classes="base-thumb",activeSlot=null){
  const poster=roomPosters(index).map((print,slot)=>print.chapter
    ?'<span class="wall-print wall-chapter" data-slot="'+slot+'">'+chapterArt(print.chapter,"wall")+'</span>'
    :print.image
    ?'<img class="wall-print" data-slot="'+slot+'" alt="'+esc(print.name)+'" src="assets/'+print.image+'-small.webp?v=original-1">'
    :"").join("");
  const sign=state.xp>=signUnlockXp?neonSign(state.roomSign||""):"";
  const name="room-"+index;
  const full=classes==="base-view";
  const prizes=earnedChapterDecor();
  const desk=activeDecor(index,"desk",prizes);
  const art=(full && deskArtwork(index,desk)) || (full?rooms[index].image:"assets/"+name+"-small.webp?v=original-1");
  const marker=activeSlot===null?"":'<span class="wall-print wall-slot-marker" data-slot="'+activeSlot+'" aria-hidden="true"></span>';
  const room='<img class="room-art" alt="'+esc(rooms[index].alt+(full&&desk?". Декор: "+desk.name:""))+'" width="1536" height="1024" src="'+art+'">';
  return '<figure class="'+classes+' room-scene room-scene-'+index+'" data-desk-decor="'+(desk?.id||"")+'" style="--lighting:'+getLighting().tint+'">'
    +'<div class="room-window"><div class="room-plane">'+room+poster+marker+sceneDecor(index,prizes)
    +'<span class="wall-sign" data-finish="'+signSetting("finish")+'" data-color="'+signSetting("color")+'" data-size="'+signSetting("size")+'" data-power="'+signSetting("power")+'" dir="auto" '+(sign?'':'hidden')+'>'+sign+'</span></div></div></figure>';
}
function signControl(key,label){
  const choices=Object.entries(signOptions[key]).map(([id,[name,xp]])=>
    '<option value="'+id+'" '+(signSetting(key)===id?'selected ':'')+(state.xp<xp?'disabled':'')+'>'+name+(state.xp<xp?' · '+xpHint(xp):'')+'</option>').join("");
  return '<label class="field">'+label+'<select data-sign-setting="'+key+'">'+choices+'</select></label>';
}
function activePosterSlot(index){
  return editingSlot<posterSlots[index] && state.xp>=slotXp[editingSlot]?editingSlot:0;
}
function roomEditor(index){
  const arrangement=roomPosters(index);
  const slot=activePosterSlot(index);
  const current=arrangement[slot];
  const slots=arrangement.map((print,i)=>{
    const locked=state.xp<slotXp[i];
    const name=locked?xpHint(slotXp[i]):print.image?esc(print.name):"Пусто";
    return button('<strong>Место '+(i+1)+'</strong><span>'+name+'</span>',"poster-slot","plain",
      'data-slot="'+i+'" aria-pressed="'+(slot===i)+'" '+(locked?'disabled':''));
  }).join("");
  const prints=posterCatalog().map(print=>{
    const available=printAvailable(print);
    const picture=print.chapter?'<span class="print-chapter">'+chapterArt(print.chapter,"preview")+'</span>':print.image?'<img src="assets/'+print.image+'-small.webp?v=original-1" loading="lazy" alt="">':'<span aria-hidden="true">∅</span>';
    const tipId="unlock-"+print.id;
    const attributes=available?'':' aria-disabled="true" aria-describedby="'+tipId+'"';
    const card='<button class="print-option" data-action="wall-print" data-print="'+print.id+'" aria-pressed="'+(current.id===print.id)+'"'+attributes+'>'+picture+'<strong>'+esc(print.name)+'</strong></button>';
    if(available) return card;
    const requirements=[];
    if(state.xp<print.xp) requirements.push('Набери '+print.xp+' XP. Осталось '+(print.xp-state.xp)+' XP.');
    if(print.zone!==undefined && !hasPostcard(print.zone)) requirements.push('Забери открытку за контракт «'+districts[print.zone].contract+'».');
    return '<div class="locked-print">'+card+'<div class="print-tip" id="'+tipId+'" role="tooltip" hidden>'+requirements.join(' ')+'</div></div>';
  }).join("");
  const signEditor=state.xp<signUnlockXp
    ?'<p class="small">Своя надпись · '+xpHint(signUnlockXp)+'</p>'
    :'<label class="field">Текст вывески<input id="room-sign-input" maxlength="18" value="'+esc(state.roomSign||"")+'" placeholder="Например, После смены" autocomplete="off"></label>'
      +'<p class="small">До 18 символов. Сотри надпись, чтобы снять вывеску.</p><div class="sign-controls">'+signControl("finish","Оформление")+signControl("color","Цвет надписи")+signControl("size","Размер")+(signSetting("finish")==="glass"?signControl("power","Свечение"):"")+'</div>';
  return '<section class="panel room-editor"><h2>Оформление базы</h2><p class="small">Декор открывается за суммарный XP. Опыт не тратится.</p>'
    +'<fieldset><legend>Постеры на стене</legend><div class="poster-slots">'+slots+'</div>'
    +(current.chapter?button("Открыть афишу","chapter-poster","plain",'data-id="'+esc(current.chapter.id)+'"'):"")
    +'<div class="print-options">'+prints+'</div></fieldset>'
    +'<fieldset><legend>Вывеска</legend>'+signEditor+'</fieldset></section>';
}
function nextBaseMessage(next){
  return next?'Ещё '+(next.xp-state.xp)+' XP до улучшения':'Все улучшения открыты';
}
function openRoomViewer(index){
  modal(rooms[index].name,'<div class="room-canvas">'+baseImage(index,"base-view")+'</div>'+
    '<div class="zoom-bar"><button type="button" aria-label="Уменьшить">−</button><output>100%</output>'+
    '<button type="button" aria-label="Увеличить">+</button></div>');
  const dialog=el("#dialog");
  dialog.classList.add("room-viewer");
  const canvas=dialog.querySelector(".room-canvas"), scene=canvas.firstElementChild;
  const [minus,plus]=dialog.querySelectorAll(".zoom-bar button");
  const output=dialog.querySelector("output");
  const points=new Map();
  let scale=1,x=0,y=0;
  function paint(){
    const limitX=Math.max(0,(scene.offsetWidth*scale-canvas.clientWidth)/2);
    const limitY=Math.max(0,(scene.offsetHeight*scale-canvas.clientHeight)/2);
    x=Math.max(-limitX,Math.min(limitX,x));
    y=Math.max(-limitY,Math.min(limitY,y));
    scene.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
    output.value=Math.round(scale*100)+"%";
    minus.disabled=scale<=1;
    plus.disabled=scale>=4;
  }
  function zoom(factor,fromX=0,fromY=0,toX=fromX,toY=fromY){
    const next=Math.min(4,Math.max(1,scale*factor));
    x=toX+(x-fromX)*next/scale;
    y=toY+(y-fromY)*next/scale;
    scale=next;
    paint();
  }
  function position(e){
    const r=canvas.getBoundingClientRect();
    return {x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2};
  }
  function gesture(){
    const [a,b=a]=points.values();
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)};
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0 || points.size>=2) return;
    canvas.setPointerCapture(e.pointerId);
    points.set(e.pointerId,position(e));
  };
  canvas.onpointermove=e=>{
    if(!points.has(e.pointerId)) return;
    const before=gesture();
    points.set(e.pointerId,position(e));
    const after=gesture();
    zoom(before.d && after.d?after.d/before.d:1,before.x,before.y,after.x,after.y);
  };
  canvas.onlostpointercapture=canvas.onpointercancel=canvas.onpointerup=e=>points.delete(e.pointerId);
  canvas.ondragstart=()=>false;
  canvas.addEventListener("wheel",e=>{
    e.preventDefault();
    const p=position(e);
    zoom(Math.exp(-Math.sign(e.deltaY)*0.15),p.x,p.y);
  },{passive:false});
  minus.onclick=()=>zoom(1/1.5);
  plus.onclick=()=>zoom(1.5);
  const resize=new ResizeObserver(paint);
  resize.observe(canvas);
  dialog.addEventListener("close",()=>resize.disconnect(),{once:true});
  paint();
}
function baseScreen(){
  const index=baseLevel();
  const active=currentBase();
  const shown=basePreview??active;
  const room=rooms[shown], current=rooms[active], next=rooms[index+1];
  const unlocked=shown<=index;
  const zoomed=wallCloseup;
  const angles='<div class="room-angles" role="group" aria-label="Масштаб базы">'+
    button("Вся база","room-angle","plain",'data-angle="room" aria-pressed="'+(!zoomed&&!decorFocus)+'"')+
    button("Стена крупно","room-angle","plain",'data-angle="wall" aria-pressed="'+zoomed+'"')+'</div>';
  const list=rooms.map((stage,i)=>{
    const status=i===active?'Текущая база':i<=index?'Открыта':stage.xp+' XP';
    return '<button class="room-choice" data-action="preview-room" data-room="'+i+'" aria-pressed="'+(i===shown)+'"><img src="assets/room-'+i+'-small.webp?v=original-1" alt=""><span><strong>'+stage.name+'</strong><small>'+status+'</small></span></button>';
  }).join("");
  const move=unlocked && shown!==active?button("Переехать сюда","choose-room","",'data-room="'+shown+'"'):"";
  const lighting=lights.map(light=>{
    const available=state.xp>=light.xp;
    return '<button class="light-item" data-action="lighting" data-light="'+light.id+'" aria-pressed="'+(getLighting().id===light.id)+'" '+(available?'':'disabled')+'><span class="swatch" style="--swatch:'+light.color+'" aria-hidden="true"></span><strong>'+light.name+'</strong><span class="stage-tag">'+(available?(getLighting().id===light.id?'Выбрано':'Доступно'):xpHint(light.xp))+'</span></button>';
  }).join("");
  const progress=next?'<section class="panel"><div class="line"><h3>Следующее улучшение</h3><span class="gold-text">'+state.xp+' / '+next.xp+' XP</span></div><p class="next-home spaced">'+next.name+'</p><p class="small">'+nextBaseMessage(next)+'.</p><div class="spaced">'+meter(state.xp,next.xp)+'</div><div class="spaced">'+button("К заданиям","today","alt")+'</div></section>':'<section class="panel"><h3>База полностью улучшена</h3><p class="small spaced">Открыты все виды подсветки.</p></section>';
  return renderPageHeader("","Моя база","",'<span class="counter"><strong>'+state.xp+' XP</strong> · '+current.name+'</span>')
    +'<div class="room-studio"><div class="room-monitor" data-closeup="'+zoomed+'" data-decor-focus="'+decorFocus+'">'
    +baseImage(shown,"base-view",unlocked&&zoomed&&!decorFocus?activePosterSlot(shown):null)+button("⛶ Развернуть","room-expand","room-expand",'type="button"')+angles+'</div><div class="stack room-tools">'
    +'<section class="panel base-picker"><h2>Выбор базы</h2><div class="room-choices">'+list+'</div></section>'
    +'<section class="panel"><div class="meta">'+(shown===active?'Твоя база':unlocked?'Открыто':'Предпросмотр')+'</div><h2>'+room.name+'</h2><p class="small">'+(unlocked?room.detail:(room.xp-state.xp)+' XP до открытия')+'</p>'+move+'</section>'
    +(unlocked?decorEditor(shown)+roomEditor(shown):"")
    +'<section class="panel"><h2>Подсветка</h2><div class="light-options">'+lighting+'</div></section>'
    +progress+'</div></div>';
}
function todayScreen(){
  const main=currentMain();
  const next=getNext();
  const finished=main&&state.mainCount>=state.target;
  const chapters=finishedChapters();
  const chapterIndex=Math.max(0,chapters.length-Number(finished || !main));
  const locations=["boulevard","district-1","district-2","district-3"];
  const skyline=["city","room-3"];
  const locationArt=locations[chapterIndex] ?? skyline[(chapterIndex-locations.length)%skyline.length];
  cache(storageKey+"-hero",locationArt);
  const completed=main?completion(main):null;
  const planned=main?.days.includes(dayDate(state.day).getUTCDay());
  const title=main?esc(main.title):"Твой первый рейс";
  let heroAction;
  if(finished) heroAction=button("Начать новую главу","new","","data-kind=main")+button("Афиша главы","chapter-poster","alt",'data-id="'+esc(lastItem(chapters).id)+'"');
  else if(completed) heroAction='<span class="status">✓ Выполнено · +50 XP</span>'+button("Отменить","undo","alt",'data-id="'+completed.key+'"');
  else if(planned) heroAction=button("Отметить выполнение · +50 XP","complete","",'data-id="'+main.id+'"');
  else if(main) heroAction=button("Карта кампании","city","alt");
  else heroAction=button("Создать главную миссию","new","","data-kind=main");
  const subtitle=finished?"Кампания завершена. Маяк уже в курсе.":main?esc(!planned&&!completed?"Сегодня у главной миссии выходной.":main.detail||(main.project==="cinema"?"Каждое выполнение приближает открытие кинотеатра.":"Ещё один шаг к твоей цели.")):"Выбери одну привычку. За каждое выполнение получишь 50 XP и станешь ближе к следующему району.";
  const progress=next
    ? '<div class="hero-progress"><div>До района «'+next.district.short+'» · '+state.mainCount+' из '+threshold(next.index)+'</div>'+meter(state.mainCount,threshold(next.index))+'</div>'
    : '<div class="hero-progress"><div>Кампания · '+state.mainCount+' из '+state.target+'</div>'+meter(state.mainCount,state.target)+'</div>';
  const hero='<section class="hero today-main">'+mobilePicture(locationArt,'<img class="art" src="assets/'+locationArt+'.webp?v=original-1" fetchpriority="high" alt="">')+'<div class="location"><i></i>Сан-Эстеро</div><div class="meta">Главная миссия</div><h2>'+title+'</h2><p>'+subtitle+'</p>'
    +(main?progress:'<div class="spaced"></div>')
    +'<div class="main-actions">'+heroAction+'</div></section>';
  const actions=(mode==="demo"?button("Следующий день","next-day","quiet"):"")+button("+ Задание","new","alt","data-kind=habit");
  const tasks=itemsForToday().filter(task=>task.kind!=="main");
  const open=tasks.filter(t=>!completion(t)).length;
  const saveTip=!miniLaunch && !connected && !account
    ? '<section class="panel guest-save"><div><h2>Сохрани прогресс</h2><p class="small">Войди через Telegram, чтобы сохранять миссии и награды в профиле и видеть их на других устройствах.</p></div>'
      +button("Войти через Telegram","telegram-login","alt")+'</section>'
    : "";
  return renderPageHeader("","Сегодня",todayLabel(),actions)
    +'<div class="stack">'+hero+saveTip+'<section class="panel missions"><header class="section-head"><h2>Побочные миссии'+(tasks.length?' · '+open+' осталось':"")+'</h2>'+button("Все задания","missions","")+'</header>'
    +(tasks.length?tasks.map(t=>missionRow(t)).join(""):'<div class="empty">На сегодня свободно. Добавь дело на один раз или привычку по расписанию.<div class="button-row spaced">'+button("Добавить привычку","new","alt","data-kind=habit")+button("Разовое дело","new","plain","data-kind=once")+'</div></div>')
    +'</section></div>';
}
let missionDate="";
function datedMissions(){
  const day=Math.round((Date.parse(missionDate+"T12:00:00Z")-state.origin)/864e5);
  const weekday=dayDate(day).getUTCDay();
  const events=state.history.filter(event=>event.day===day);
  const completed=new Set(events.map(event=>event.id));
  const scheduled=state.tasks.filter(task=>{
    if(completed.has(task.id)) return true;
    if(day<(task.activeFrom??-Infinity) || (task.archived && day>=(task.archivedOn??state.day))) return false;
    if(task.kind==="once") return task.due===day || (task.due==null && day===state.day && !completion(task));
    if(task===currentMain() && state.mainCount>=state.target && day>=state.day) return false;
    return task.days.includes(weekday);
  });
  const rows=scheduled.map(task=>missionRow(task,true,day));
  for(const event of events){
    if(!state.tasks.some(task=>task.id===event.id)){
      rows.push('<div class="mission-row done"><span class="type-icon">✓</span><div><h3>'+esc(event.title)+'</h3><p class="small">Выполнено · +'+esc(event.xp)+' XP</p></div></div>');
    }
  }
  return '<section class="panel missions"><h2>'+dateLabel(day)+'</h2>'+
    (rows.join("")||'<p class="empty">На эту дату миссий нет.</p>')+'</section>';
}
function missionsScreen(){
  const active=state.tasks.filter(t=>!t.archived);
  const archive=state.tasks.filter(t=>t.archived);
  const header=renderPageHeader("Управление","Все миссии","Расписания, разовые дела и архив.",button("← Сегодня","today","plain")+button("+ Миссия","new","","data-kind=habit"));
  const dateFilter='<div class="panel mission-date-filter"><label class="field" for="mission-date">Миссии на дату<input id="mission-date" type="date" value="'+missionDate+'"></label>'+
      '<div class="button-row">'+button("Сегодня","mission-today","plain")+button("Все даты","mission-all","plain")+'</div></div>';
  const layout=header+'<div class="stack">'+dateFilter;
  if(missionDate) return layout+datedMissions()+'</div>';
  return layout+'<section class="panel missions"><header class="section-head"><h2>Активные · '+active.length+'</h2></header>'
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
  medal.style.backgroundImage='url("assets/'+artwork+'-small.webp?v=original-1")';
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
  },noticeDuration);
}
function historyBlock(){
  const choices=[["all","Все"],["main","Главные"],["habit","Побочные"],["once","Разовые"]];
  const filters=choices.map(([id,text])=>button(text,"filter","plain",'data-filter="'+id+'" aria-pressed="'+(filter===id)+'"')).join("");
  const rows=[...state.history].filter(e=>filter==="all"||filter===e.kind).sort((a,b)=>b.day-a.day||b.key-a.key).slice(0,10);
  return '<section class="panel missions"><header class="section-head"><h2>История миссий</h2><div class="filter">'+filters+'</div></header>'
    +(rows.length?rows.map(e=>{
      const task=state.tasks.find(t=>t.id===e.id);
      const canUndo=e.day>=state.day-6&&task&&!task.archived;
      return '<div class="mission-row done"><span class="type-icon" aria-hidden="true">✓</span><div><h3>'+esc(task?.title||e.title)+'</h3><p class="small">'+dateLabel(e.day)+' · +'+e.xp+' XP</p></div>'+(canUndo?button("Отменить","undo","plain",'data-id="'+e.key+'"'):'<span class="small">Готово</span>')+'</div>';
    }).join(""):'<p class="empty">Здесь появятся выполненные миссии.</p>')+'</section>';
}
function profileScreen(){
  const {number,cost,earned,status}=levelProgress();
  return renderPageHeader("","Профиль","Уровень, выполненные дела и награды.",button("Топ игроков","players","alt")+button("Настройки","settings","alt"))
    +'<div class="grid profile-layout"><section class="panel profile-card"><div class="meta gold-text">Уровень игрока</div><div class="line"><div class="level-mark">'+number+'</div><strong class="gold-text">'+state.xp+' XP</strong></div><h2 class="spaced">'+esc(status)+'</h2>'+meter(earned,cost)+'<p class="small">'+(cost-earned)+' XP до уровня '+(number+1)+'</p></section>'
    +'<div class="stack profile-rewards"><section class="panel"><h2>Достижения</h2><div class="badges spaced">'+achievementList()+'</div></section><section class="panel collection"><div><h3>Открытки города</h3><p class="small">'+rewardCount()+' из 4 в коллекции</p></div>'+button("Коллекция","collection","alt")+'</section>'
    +(state.archive.length?'<section class="panel"><h3>Архив кампаний</h3>'+state.archive.map(a=>'<p class="small spaced">'+esc(a.title)+' · '+a.count+' из '+a.target+'</p>').join("")+'</section>':"")+'</div>'+historyBlock()+'</div>';
}
function render(){
  if(miniLaunch && !miniLaunch.session){
    if(miniLaunch.error){
      el("#stage").innerHTML=miniAppGate();
      arrivalComplete();
    }else{
      document.body.classList.add("city-opening");
    }
    return;
  }
  hidePrintTip();
  const color=getLighting().color;
  const theme=document.documentElement.style;
  theme.setProperty("--neon",color);
  theme.setProperty("--neon-edge",color+"63");
  theme.setProperty("--neon-glow",color+"29");
  renderNav();
  el("#stage").innerHTML=({today:todayScreen,city:cityScreen,profile:profileScreen,players:playersScreen,base:baseScreen,missions:missionsScreen,admin:adminScreen}[view]||cityScreen)();
  arrivalComplete();
  showOnboarding();
  if(view==="admin" && canAdmin() && !adminPage && !adminLoading && !adminError) loadAdminPlayers();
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
    +(task?button("Удалить миссию","mission-delete-ask","danger",'type="button" data-id="'+esc(task.id)+'"'):"")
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
  if(form.dataset.id && !task) return setFormError("Миссия уже удалена.");
  if(task){
    Object.assign(task,fields);
    const campaign=state.archive.find(record=>record.id===task.id);
    if(campaign) campaign.title=title;
  }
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
  recalculateXP();
  if(task.kind==="main") state.mainCount++;
  return {xp,key};
}
function complete(task){
  if(!task||task.archived||completion(task)) return;
  if(task.kind==="main"&&state.mainCount>=state.target) return;
  if(task.kind!=="once"&&!task.days.includes(dayDate(state.day).getUTCDay())) return;
  const before=openDistrict();
  const previousLevel=level();
  const previousRoom=baseLevel();
  const oldStage=task.project==="cinema"?cinemaProgress()?.stage:null;
  const {xp,key}=recordCompletion(task);
  changeProgress();
  collectUnlocks();
  persist({id:task.id,date:dayISO(state.day)});
  if(el("#dialog").open) dismiss();
  render();
  let note="Миссия выполнена · +"+xp+" XP";
  if(level()>previousLevel) note+=" · Уровень "+level()+" · "+levelProgress().status;
  const newRoom=baseLevel()>previousRoom?rooms[baseLevel()]:null;
  const newDistrict=openDistrict()>before?districts[openDistrict()]:null;
  if(newDistrict) selected=openDistrict();
  if(task.kind==="main" && state.mainCount===state.target){
    const extra=newRoom?'<p class="small spaced">Также открыта база «'+esc(newRoom.name)+'».</p>':"";
    finale(lastItem(finishedChapters()),true,extra);
  }else if(Number.isInteger(oldStage) && cinemaProgress().stage>oldStage){
    showCinema(oldStage);
    if(newRoom) note+=" · Открыта база «"+newRoom.name+"»";
  }else if(newRoom||newDistrict){
    const roomMarkup=newRoom?baseImage(baseLevel(),"base-thumb base-toast-art")+'<h3>'+newRoom.name+'</h3><p class="small">'+newRoom.detail+'</p>':"";
    const districtMarkup=newDistrict?'<div class="spaced"><h3>'+newDistrict.name+'</h3><p class="small">Открыт контракт «'+newDistrict.contract+'».</p></div>':"";
    const roomButton=newRoom?button("Посмотреть базу","visit-room","",'data-room="'+baseLevel()+'"'):"";
    const districtButton=newDistrict?button("Открыть район","city-zone",newRoom?"alt":"",'data-zone="'+selected+'"'):"";
    modal(newRoom?"Открыта новая база":"Новый район",roomMarkup+districtMarkup+'<div class="button-row spaced">'+roomButton+districtButton+button("Продолжить","close","alt")+'</div>',{temporary:true});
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
  if(!event||!task||task.archived||event.day<state.day-6) return;
  state.history=state.history.filter(e=>e.key!==key);
  recalculateXP();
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
    const earned=hasPostcard(i);
    return '<button class="postcard '+(earned?"":"is-locked")+'" data-action="'+(earned?"postcard":"city-zone")+'" data-zone="'+i+'" style="--position:'+d.crop+'">'+districtArt(i)+'<strong>'+d.reward+'</strong><span>'+(earned?"В коллекции":"Контракт · "+d.short)+'</span></button>';
  }).join("")+'</div>');
}
function showPostcard(index,gained=false){
  const d=districts[index];
  if(!d||!hasPostcard(index)) return;
  const prize=decorItems.find(item=>item.zone===index);
  modal(d.reward,'<div class="district-preview" style="height:230px;--position:'+d.crop+'">'+districtArt(index)+'</div><div class="status">'+(gained?"Открытка получена":"В коллекции")+'</div><p>'+d.name+' · «'+d.contract+'»</p>'+
    (prize?'<p class="small spaced">Декор для базы · '+prize.name+'</p>':"")+
    '<div class="button-row spaced">'+button("К коллекции","collection","alt")+(prize?button("На базу","base","plain"):"")+'</div>',{temporary:gained});
}
function switchMode(){
  if(!demoTemplate) return;
  hideUnlock();
  unlockQueue.length=0;
  persist();
  mode=mode==="demo"?"player":"demo";
  activityContinued=false;
  lastActivity=0;
  state=loadDemo();
  rememberExistingAchievements();
  syncDay();
  collectUnlocks();
  selected=openDistrict();
  filter="all";
  if(el("#dialog").open) dismiss();
  el("#toast").hidden=true;
  persist();
  go("today");
  playNextUnlock();
  reportActivity();
  notify(mode==="demo"?"Демо открыто. Попробуй выполнить миссию.":"Твой профиль открыт.");
}
function showSettings(focusReset=false){
  const canReset=mode==="player" && connected && account;
  const description=canReset?"Миссии и прогресс сохраняются в твоём профиле.":"Миссии и прогресс сохраняются в этом браузере.";
  const currentAppearance=document.documentElement.dataset.appearance;
  const options=Object.entries(appearanceModes).map(([id,label])=>
    '<option value="'+id+'"'+(id===currentAppearance?' selected':'')+'>'+label+'</option>').join("");
  modal("Настройки",'<p class="small">'+description+'</p>'+
    '<label class="field">Оформление<select id="appearance-mode">'+options+'</select></label><div class="button-row spaced">'+
    (mode==="player"?button("Напоминания","reminders","alt"):"")+button("Пройти гайд","guide","alt",'data-step="0"')+
    (demoTemplate?button(mode==="demo"?"В свой профиль":"Открыть демо","demo","plain"):"")+
    (canAdmin() && mode==="player"?button("Админ-панель","admin","alt"):"")+'</div>'+
    (canReset?'<div class="button-row spaced">'+button("Обнулить аккаунт","account-reset-ask","danger")+'</div>':""));
  if(focusReset) el('[data-action="account-reset-ask"]')?.focus();
}
function askAccountReset(){
  if(mode!=="player" || !connected || !account || resetting) return;
  modal("Обнулить аккаунт?",'<p>Это удалит миссии, историю, XP, награды и оформление базы на всех твоих устройствах. Ты начнёшь с первого дня.</p>'+
    '<p id="account-reset-status" class="form-error" role="status"></p><div class="button-row spaced">'+
    button("Отмена","account-reset-cancel","alt",'id="account-reset-cancel"')+button("Да, обнулить аккаунт","account-reset","danger")+'</div>');
  el("#account-reset-cancel").focus();
}
async function showReminders(){
  if(!connected){
    modal("Напоминания",'<p>Войди через Telegram, чтобы бот мог присылать тебе напоминания о миссиях.</p>'+
      '<div class="button-row spaced">'+button("Войти через Telegram","telegram-login","")+
      button("Назад","settings","plain")+'</div>');
    return;
  }
  modal("Напоминания",'<p id="reminder-loading" role="status">Загружаем настройки…</p>');
  const loading=el("#reminder-loading");
  try{
    const settings=await playerApi("reminders");
    if(!loading.isConnected || !el("#dialog").open) return;
    const deviceZone=Intl.DateTimeFormat().resolvedOptions().timeZone || "Etc/UTC";
    const zone=esc(settings.timezone || deviceZone);
    const days=settings.days??[0,1,2,3,4,5,6];
    const kinds=settings.kinds??["main","habit","once"];
    const times=settings.extra_times??[];
    const frequency=times.length+1;
    modal("Напоминания",`
      <form id="reminder-form">
        <p class="small">Бот напишет в Telegram, если на сегодня остались невыполненные миссии.</p>
        <label class="reminder-toggle"><input type="checkbox" name="enabled" ${settings.enabled?"checked":""}> Напоминать о миссиях</label>
        <fieldset class="reminder-choices">
          <legend>Дни недели</legend>
          <div class="days">${[1,2,3,4,5,6,0].map(day=>`<label><input type="checkbox" name="days" value="${day}" ${days.includes(day)?"checked":""}><span>${weekDays[day]}</span></label>`).join("")}</div>
        </fieldset>
        <fieldset class="reminder-choices">
          <legend>О каких миссиях</legend>
          <div class="days">${Object.entries(labels).map(([id,label])=>`<label><input type="checkbox" name="kinds" value="${id}" ${kinds.includes(id)?"checked":""}><span>${label}</span></label>`).join("")}</div>
        </fieldset>
        <label class="field">Уведомлений в день<select name="frequency">${[1,2,3].map(count=>`<option value="${count}" ${count===frequency?"selected":""}>${count}</option>`).join("")}</select></label>
        <div class="reminder-times">
          <label class="field">Первое<input type="time" name="time" value="${esc(settings.time)}" required></label>
          ${[2,3].map((number,index)=>`<label class="field" data-reminder-time="${number}" ${number>frequency?"hidden":""}>${number===2?"Второе":"Третье"}<input type="time" name="extra_times" value="${esc(times[index]??"")}" ${number>frequency?"disabled":"required"}></label>`).join("")}
        </div>
        <label class="field">Часовой пояс<input name="timezone" value="${zone}" list="reminder-zones" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="64" required></label>
        <datalist id="reminder-zones">${[...new Set([deviceZone,"Europe/Moscow","Etc/UTC"])].map(z=>'<option value="'+esc(z)+'">').join("")}</datalist>
        <label class="field">Тон<select name="tone"><option value="bold">Дерзкий</option><option value="calm" ${settings.tone==="calm"?"selected":""}>Спокойный</option></select></label>
        <p class="small">${settings.blocked?"Бот не смог написать. Открой чат с ним и отправь /start.":"Если ещё не писал боту, отправь ему /start в Telegram."}</p>
        <p class="form-error" role="status"></p>
        <div class="button-row"><button type="submit" class="btn">Сохранить</button>${button("Назад","settings","plain",'type="button"')}</div>
      </form>`);
    const form=el("#reminder-form");
    form.elements.frequency.addEventListener("change",()=>{
      const count=Number(form.elements.frequency.value);
      for(const field of form.querySelectorAll("[data-reminder-time]")){
        field.hidden=Number(field.dataset.reminderTime)>count;
        const time=field.querySelector("input");
        time.disabled=field.hidden;
        time.required=!field.hidden;
      }
    });
  }catch(error){
    if(loading.isConnected && el("#dialog").open) loading.textContent=error.message;
  }
}
async function saveReminders(event){
  event.preventDefault();
  const form=event.target;
  const submit=form.querySelector('[type="submit"]');
  const data=new FormData(form);
  submit.disabled=true;
  form.querySelector(".form-error").textContent="";
  try{
    const settings=await playerApi("reminders",{
      enabled:form.elements.enabled.checked,
      time:form.elements.time.value,
      timezone:form.elements.timezone.value.trim(),
      days:data.getAll("days").map(Number),
      kinds:data.getAll("kinds"),
      tone:form.elements.tone.value,
      extra_times:data.getAll("extra_times")
    });
    if(form.isConnected && el("#dialog").open) dismiss();
    notify(settings.enabled?"Напоминания включены.":"Напоминания выключены.");
  }catch(error){
    form.querySelector(".form-error").textContent=error.message;
  }finally{
    submit.disabled=false;
  }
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
    if(trigger.dataset.action==="mini-close") closeMiniApp();
    return;
  }
  const {action:kind,nav,id,zone,template}=trigger.dataset;
  if(nav){if(el("#dialog").open)dismiss();go(nav);return;}
  const index=Number(zone);
  const task=()=>state.tasks.find(t=>t.id===id);
  switch(kind){
    case "guide": showGuide(Number(trigger.dataset.step)); break;
    case "dismiss-tab-hint": dismissTabHint(); break;
    case "welcome-start":
      dismiss();
      go("today");
      if(!currentMain()) formScreen(null,"main");
      break;
    case "telegram-login": startLogin(); break;
    case "telegram-code": startLogin(true); break;
    case "rank-refresh": refreshBoard();flushGame();break;
    case "rank-logout": logoutPlayer();break;
    case "rank-name":
      if(account && mode==="player") modal("Игровой ник",'<form id="rank-nick"><label class="field">Ник<input name="nick" maxlength="24" required value="'+esc(account.name)+'"></label><button class="btn" type="submit">Сохранить</button></form>');
      break;
    case "rank-remote":
      if(conflict) acceptRemote(conflict);
      break;
    case "rank-local":
      if(conflict && account){
        const draft=readCache(pendingKey(account.id))??{id:account.id,name:account.name,game:state};
        draft.revision=conflict.revision;
        draft.game.xp=progressXP(draft.game,conflict.xpAdjustment??0);
        cache(pendingKey(account.id),draft);
        activateAccount(conflict);
      }
      break;
    case "players": case "city": case "today": case "base": case "missions": case "admin": case "profile":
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
    case "room-expand": openRoomViewer(basePreview??currentBase()); break;
    case "room-angle":
      wallCloseup=trigger.dataset.angle==="wall";
      decorFocus="";
      render();
      el('[data-angle="'+trigger.dataset.angle+'"]')?.focus({preventScroll:true});
      break;
    case "decor-zone": focusDecor(trigger.dataset.decorZone); break;
    case "equip-decor": equipDecor(trigger.dataset.decor); break;
    case "decor-rewards": showDecorRewards(); break;
    case "choose-decor-prize": chooseDecorPrize(trigger.dataset.decor,trigger.dataset.chapter); break;
    case "preview-room": {
      const room=Number(trigger.dataset.room);
      if(!rooms[room]) return;
      basePreview=room;
      editingSlot=0;
      decorFocus="";
      render();
      el('[data-room="'+room+'"]')?.focus({preventScroll:true});
      break;
    }
    case "poster-slot": {
      const slot=Number(trigger.dataset.slot);
      const room=basePreview??currentBase();
      if(!Number.isInteger(slot)||slot<0||slot>=posterSlots[room]||room>baseLevel()||state.xp<slotXp[slot]) return;
      editingSlot=slot;
      decorFocus="";
      wallCloseup=true;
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
      const slot=activePosterSlot(room);
      ids[slot]=print.id;
      state.roomPosters??={};
      state.roomPosters[room]=ids;
      decorFocus="";
      wallCloseup=true;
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
      if(index>openDistrict()||activeContract(index)||hasPostcard(index)) return;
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
    case "mission-today": missionDate=dayISO(state.day); render(); break;
    case "mission-all": missionDate=""; render(); break;
    case "mission-delete-ask":
      if(task()) modal("Удалить миссию?",'<p>«'+esc(task().title)+'» исчезнет из списка заданий. История выполнений и заработанный XP сохранятся.</p><div class="button-row spaced">'+button("Отмена","close","alt")+button("Удалить","mission-delete","danger",'data-id="'+esc(id)+'"')+'</div>');
      break;
    case "mission-delete":
      if(!task()) break;
      if(task().kind==="main") archiveTask(task());
      state.tasks=state.tasks.filter(item=>item.id!==id);
      persist();dismiss();render();notify("Миссия удалена.");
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
    case "account-reset-ask": askAccountReset(); break;
    case "account-reset-cancel": showSettings(true); break;
    case "account-reset": resetAccount(trigger); break;
    case "demo-controls": showDemoControls(); break;
    case "admin-player": loadAdminPlayer(Number(id)); break;
    case "admin-page": loadAdminPlayers(adminSearch,Number(trigger.dataset.page)); break;
    case "admin-metrics": showMetricsExport(); break;
    case "admin-metrics-share": shareMetrics(); break;
    case "admin-metrics-browser": openMetricsBrowser(); break;
    case "admin-delete": confirmAdminDelete(); break;
    case "unlock-all": selectAllRewards(trigger.form); break;
    case "admin-reset": confirmAdminReset(); break;
    case "reminders": showReminders(); break;
    case "demo-reset-ask":
      if(mode==="demo") modal("Сбросить демо?",'<p class="small">Демо вернётся к первому дню и 380 XP. Добавленные в демо миссии, отметки и награды будут сброшены.</p><div class="button-row spaced">'+button("Отмена","close","alt")+button("Сбросить демо","demo-reset","")+'</div>');
      break;
    case "demo-reset":
      if(mode!=="demo") return;
      hideUnlock();
      unlockQueue.length=0;
      el("#unlock-live").textContent="";
      state=JSON.parse(JSON.stringify(demoTemplate));
      rememberExistingAchievements();
      selected=openDistrict();
      filter="all";
      basePreview=null;
      persist();
      dismiss();
      go("today");
      notify("Демо сброшено. У тебя снова 380 XP.");
      break;
    case "demo": switchMode(); break;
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
document.addEventListener("visibilitychange",()=>{
  updateSnowfall();
  if(document.hidden){activityContinued=false;lastActivity=0;}
  else{refreshDay();reportActivity();}
});
setInterval(refreshDay,30000);
window.addEventListener("hashchange",()=>go(readRoute()));
document.addEventListener("click",action);
document.addEventListener("change",event=>{
  if(event.target.id==="mission-date"){missionDate=event.target.value;render();return;}
  if(event.target.id==="appearance-mode"){
    const appearance=event.target.value;
    if(!hasOwn(appearanceModes,appearance)) return;
    document.documentElement.dataset.appearance=appearance;
    cache(appearanceKey,appearance);
    updateSnowfall();
    return;
  }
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
  else if(["admin-search","admin-edit","admin-reset-form","admin-delete-form","demo-editor"].includes(event.target.id)) submitAdminForm(event);
  else if(event.target.id==="marquee-form") saveMarquee(event);
  else if(event.target.id==="reminder-form") saveReminders(event);
  else submitMission(event);
});
rememberExistingAchievements();
syncDay();
collectUnlocks();
playNextUnlock();
persist();
updateSnowfall();
render();
if(!miniLaunch) enterPage();

if(miniLaunch) enterMiniApp();
else restoreAccount().finally(()=>{
  welcomeReady=true;
  showOnboarding();
});
window.addEventListener("online",()=>{
  if(connected) flushGame();
  else if(miniLaunch) enterMiniApp();
  else restoreAccount();
});
setInterval(()=>{if(!document.hidden){flushGame();if(view==="players") refreshBoard();}},30000);
setInterval(reportActivity,60000);
