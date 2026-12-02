"use strict";

let adminPage=null, adminSelected=null, adminSearch="", adminError="", adminLoading=false, adminRequest=0;
const adminRoles={owner:"Владелец",admin:"Администратор",player:"Игрок"};
const adminDate=new Intl.DateTimeFormat("ru-RU",{dateStyle:"short",timeStyle:"short"});
const canAdmin=()=>mode==="player" && connected && ["owner","admin"].includes(account?.role);
const recentDate=value=>value?adminDate.format(new Date(value*1000)):"Нет данных";
const metricsEndpoint="admin/metrics.csv";
let metricsUrl="", metricsFile=null;

function resetAdminPanel(){
  adminRequest++;
  adminPage=adminSelected=null;
  adminSearch=adminError="";
  adminLoading=false;
  clearMetricsExport();
}

function clearMetricsExport(){
  if(metricsUrl) URL.revokeObjectURL(metricsUrl);
  metricsUrl="";
  metricsFile=null;
}

async function showMetricsExport(){
  if(!canAdmin()) return;
  modal("Выгрузка метрик",'<p id="metrics-status" role="status">Готовим отчёт по всем игрокам…</p>'+
    '<div class="button-row spaced" id="metrics-actions">'+button("Открыть админ-панель в браузере","admin-metrics-browser","plain")+'</div>');
  const status=el("#metrics-status");
  const stillOpen=()=>status.isConnected && el("#dialog").open && canAdmin();
  try{
    const response=await playerRequest(metricsEndpoint);
    if(!response.ok){
      const error=await response.json().catch(()=>({}));
      throw Error(error.error || "Не удалось выгрузить метрики.");
    }
    if(!response.headers.get("Content-Type")?.startsWith("text/csv")) throw Error("Сервер не вернул CSV.");
    const blob=await response.blob();
    if(!stillOpen()) return;
    const filename=response.headers.get("Content-Disposition")?.match(/filename="(streaky-metrics-[0-9-]+\.csv)"/)?.[1] ??
      "streaky-metrics.csv";
    metricsUrl=URL.createObjectURL(blob);
    let share="";
    try{
      if(navigator.share && navigator.canShare){
        const file=new File([blob],filename,{type:"text/csv"});
        if(navigator.canShare({files:[file]})){
          metricsFile=file;
          share=button("Сохранить через меню устройства","admin-metrics-share","alt");
        }
      }
    }catch{}
    status.textContent="Отчёт по всем игрокам готов.";
    el("#metrics-actions").insertAdjacentHTML("afterbegin",'<a class="btn" href="'+esc(metricsUrl)+'" download="'+
      esc(filename)+'">Скачать CSV</a>'+share);
  }catch(error){if(stillOpen()) status.textContent=error.message;}
}
async function shareMetrics(){
  if(!canAdmin() || !metricsFile) return;
  try{await navigator.share({files:[metricsFile]});}
  catch(error){if(error.name!=="AbortError") notify("Не удалось открыть меню сохранения.");}
}
function openMetricsBrowser(){
  if(!canAdmin()) return;
  const url=new URL("/#admin",location.origin).href;
  const telegram=window.Telegram?.WebApp;
  try{
    if(telegram?.openLink){telegram.openLink(url);return;}
    if(window.TelegramWebviewProxy?.postEvent){
      window.TelegramWebviewProxy.postEvent("web_app_open_link",JSON.stringify({url}));
      return;
    }
  }catch{}
  window.open(url,"_blank","noopener,noreferrer");
}

function grantChoices(name, title, items, selected){
  return '<fieldset class="admin-grants"><legend>'+title+'</legend><div>'+
    items.map(([id,label])=>'<label><input type="checkbox" name="'+name+'" value="'+id+'"'+
      (selected.includes(id)?" checked":"")+'>'+esc(label)+'</label>').join("")+'</div></fieldset>';
}
function grantLevel(name, title, items, value){
  return '<label class="field">'+title+'<select name="'+name+'">'+
    items.map((item,index)=>'<option value="'+index+'"'+(index===value?" selected":"")+'>'+
      (index===0?"По игровому прогрессу":esc(item.name))+'</option>').join("")+'</select></label>';
}
function grantEditor(grants){
  return button("Открыть всё","unlock-all","alt",'type="button"')+
    '<div class="fields-pair">'+grantLevel("district","Открыть районы до",districts,grants.district??0)+
    grantLevel("room","Открыть базы до",rooms,grants.room??0)+'</div>'+
    grantChoices("postcards","Открытки",districts.map((district,i)=>[i,district.reward]),grants.postcards??[])+
    grantChoices("decor","Декор",decorItems.map(item=>[item.id,item.name]),grants.decor??[])+
    grantChoices("posters","Постеры",wallPrints.slice(1).map(item=>[item.id,item.name]),grants.posters??[]);
}
function selectAllRewards(form){
  for(const name of ["district","room"]){
    const select=form.elements.namedItem(name);
    select.selectedIndex=select.options.length-1;
  }
  for(const checkbox of form.querySelectorAll(".admin-grants input[type=checkbox]")){
    checkbox.checked=true;
  }
  const xp=form.elements.namedItem("xp");
  const equipment=[...rooms,...lights,...wallPrints,...Object.values(decorSlots)];
  const signCosts=Object.values(signOptions).flatMap(options=>Object.values(options).map(option=>option[1]));
  xp.value=Math.max(Number(xp.value)||0,...equipment.map(item=>item.xp),...slotXp,...signCosts);
}
function readGrants(form){
  return {district:Number(form.get("district")),room:Number(form.get("room")),
    postcards:form.getAll("postcards").map(Number),decor:form.getAll("decor"),posters:form.getAll("posters")};
}
function xpControl(xp){
  return '<label class="field">Всего XP<input name="xp" type="number" min="0" max="'+Math.max(xp,1000000)+
    '" step="1" value="'+xp+'" required></label>';
}
function formStatus(){
  return '<p class="form-error" role="status"></p>';
}
function showDemoControls(){
  if(mode!=="demo" || !demoTemplate) return;
  modal("Управление демо",'<form id="demo-editor"><div class="fields-pair">'+xpControl(state.xp)+
    '<label class="field">День демо<input name="day" type="number" min="1" max="'+Math.max(state.day+1,36500)+
    '" step="1" value="'+(state.day+1)+'" required></label></div>'+
    grantEditor(activeGrants())+'<div class="button-row spaced"><button class="btn" type="submit">Применить в демо</button>'+
    button("Отмена","close","plain",'type="button"')+'</div></form>');
}
function saveDemoControls(form){
  if(mode!=="demo" || !demoTemplate) return;
  const data=new FormData(form);
  const xp=Number(data.get("xp"));
  if(xp!==state.xp) state.demoXpAdjustment=xp-progressXP(state,0);
  state.demoGrants=readGrants(data);
  state.day=Number(data.get("day"))-1;
  recalculateXP();
  selected=openDistrict();
  basePreview=null;
  hideUnlock();
  unlockQueue.length=0;
  persist();
  dismiss();
  render();
  notify("Демо обновлено.");
}

function adminStats(stats){
  const days=stats.activeDays;
  const metrics=[
    ["Входы за всё время",stats.visits],
    ["Входы за 30 дней",stats.visits30],
    ["Активные дни из 30",days],
    ["Время за 30 дней ≈",Math.round(stats.seconds30/60)+" мин"],
    ["Миссии за 7 дней",stats.missions7],
    ["Миссии за 30 дней",stats.missions30],
    ["Миссии в текущей истории",stats.missions],
    ["Темп за неделю",(stats.missions7/7).toLocaleString("ru-RU",{maximumFractionDigits:1})+" в день"]
  ];
  return '<h3>Активность</h3><dl class="admin-stats">'+metrics.map(([label,value])=>
    '<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join("")+'</dl>'+
    '<p class="small">Последняя активность · '+recentDate(stats.lastSeen)+'</p>';
}
function adminPlayerCard(player){
  const subtitle=adminRoles[player.role]+(player.blocked?" · Доступ приостановлен":"");
  const fields='<label class="field">Ник игрока<input name="name" value="'+esc(player.name)+'" maxlength="24" required></label>'+
    xpControl(player.xp)+grantEditor(player.grants)+
    (player.canSetRole?'<label class="reminder-toggle"><input type="checkbox" name="admin"'+
      (player.role==="admin"?" checked":"")+'> Администратор</label>':"")+
    (player.canBlock?'<label class="reminder-toggle"><input type="checkbox" name="blocked"'+
      (player.blocked?" checked":"")+'> Приостановить доступ</label>':"");
  const editor=player.canEdit?'<form id="admin-edit" class="spaced"><h3>Аккаунт и награды</h3>'+fields+formStatus()+
    '<div class="button-row spaced"><button class="btn" type="submit">Сохранить</button>'+
    button("Обнулить прогресс…","admin-reset","danger",'type="button"')+
    (player.canDelete?button("Удалить аккаунт…","admin-delete","danger",'type="button"'):"")+'</div></form>':"";
  return '<section class="panel"><h2 id="admin-player-heading" tabindex="-1">'+esc(player.name)+'</h2>'+
    '<p class="small">Игрок №'+player.id+' · '+subtitle+' · С '+recentDate(player.joined)+'</p>'+
    '<div class="spaced">'+adminStats(player.stats)+'</div>'+editor+'</section>';
}
function adminScreen(){
  const allowed=canAdmin();
  const exportControl=miniLaunch
    ?button("Выгрузить метрики","admin-metrics","alt")
    :'<a class="btn alt" href="/api/'+metricsEndpoint+'" download>Скачать метрики CSV</a>';
  const header=renderPageHeader("","Админ-панель","Управление игроками и активность.",
    (allowed?exportControl:"")+button("В профиль","profile","alt"));
  if(!allowed){
    return header+'<section class="panel"><p role="status">'+
      (account && !connected?"Проверяем права…":"Доступ открывается администратору после входа через Telegram.")+
      '</p>'+(!account && !miniLaunch?'<div class="spaced">'+button("Войти через Telegram","telegram-login","alt")+'</div>':"")+
      '</section>';
  }
  const rows=adminPage?.rows??[];
  const list=rows.map(player=>'<li>'+button('<span><strong>'+esc(player.name)+'</strong><small>№'+player.id+' · '+
    adminRoles[player.role]+(player.blocked?" · Приостановлен":"")+'</small><small>'+recentDate(player.lastSeen)+'</small></span>'+
    '<b>'+player.xp+' XP</b>',"admin-player","plain",'data-id="'+player.id+'" aria-pressed="'+
    (adminSelected?.id===player.id)+'"')+'</li>').join("");
  const pagination=(adminPage?.page>0?button("Назад","admin-page","alt",'data-page="'+(adminPage.page-1)+'"'):"")+
    (adminPage?.more?button("Дальше","admin-page","alt",'data-page="'+(adminPage.page+1)+'"'):"");
  return header+'<div class="admin-layout"><section class="panel"><h2>Игроки</h2>'+
    (Number.isInteger(adminPage?.total)?'<p class="small">Всего игроков: '+adminPage.total+'</p>':"")+
    '<form id="admin-search"><label class="field">Ник или номер<input name="query" type="search" maxlength="80" value="'+
    esc(adminSearch)+'"></label><button class="btn alt" type="submit">Найти</button></form>'+
    (adminLoading?'<p class="small spaced" role="status">Загружаем…</p>':"")+
    (adminError?'<p class="form-error" role="status">'+esc(adminError)+'</p>':"")+
    (list?'<ul class="admin-player-list">'+list+'</ul>':adminPage?'<p class="small spaced">Игроки не найдены.</p>':"")+
    (pagination?'<div class="button-row spaced">'+pagination+'</div>':"")+'</section>'+
    (adminSelected?adminPlayerCard(adminSelected):"")+'</div>';
}
async function loadAdminPlayers(query="",page=0){
  if(!canAdmin()) return;
  const request=++adminRequest;
  adminSearch=query;
  adminLoading=true;
  adminError="";
  try{
    const data=await playerApi("admin/players?q="+encodeURIComponent(query)+"&page="+page);
    if(request===adminRequest) adminPage=data;
  }catch(error){if(request===adminRequest) adminError=error.message;}
  finally{
    if(request===adminRequest){adminLoading=false;if(view==="admin") render();}
  }
}
async function loadAdminPlayer(id){
  if(!canAdmin()) return;
  const request=++adminRequest;
  adminLoading=true;
  adminError="";
  try{
    const data=await playerApi("admin/player?id="+id);
    if(request===adminRequest) adminSelected=data;
  }catch(error){if(request===adminRequest) adminError=error.message;}
  finally{
    if(request===adminRequest){
      adminLoading=false;
      if(view==="admin"){render();el("#admin-player-heading")?.focus({preventScroll:true});}
    }
  }
}
function confirmAdminReset(){
  if(!canAdmin() || !adminSelected?.canEdit) return;
  modal("Обнулить прогресс игрока?",'<form id="admin-reset-form"><p>У игрока «'+esc(adminSelected.name)+
    '» будут сброшены миссии, XP и игровые награды.</p>'+formStatus()+
    '<div class="button-row spaced">'+button("Отмена","close","alt",'type="button" autofocus')+
    '<button class="btn danger" type="submit">Да, обнулить</button></div></form>');
}
function confirmAdminDelete(){
  const player=adminSelected;
  if(!canAdmin() || !player?.canDelete) return;
  modal("Удалить аккаунт навсегда?",'<form id="admin-delete-form" data-id="'+player.id+'" data-revision="'+player.revision+'">'+
    '<p>У игрока «'+esc(player.name)+'» (№'+player.id+') будут удалены профиль, миссии, награды, напоминания и статистика. Все сеансы завершатся. Отменить удаление невозможно.</p>'+
    formStatus()+'<div class="button-row spaced">'+button("Отмена","close","alt",'type="button" autofocus')+
    '<button class="btn danger" type="submit">Удалить навсегда</button></div></form>');
}
async function submitAdminForm(event){
  event.preventDefault();
  const form=event.target;
  if(form.id==="demo-editor"){saveDemoControls(form);return;}
  if(!canAdmin()) return;
  const data=new FormData(form);
  if(form.id==="admin-search"){loadAdminPlayers(String(data.get("query")).trim());return;}
  const player=adminSelected;
  const submit=form.querySelector('button[type="submit"]');
  if(!player?.canEdit || submit.disabled) return;
  const reset=form.id==="admin-reset-form";
  const changes=reset?{action:"reset",confirm:true}:{
    name:data.get("name"),xp:Number(data.get("xp")),grants:readGrants(data),
    ...(player.canSetRole?{admin:data.has("admin")} : {}),
    ...(player.canBlock?{blocked:data.has("blocked")} : {})
  };
  submit.disabled=true;
  const status=form.querySelector(".form-error");
  status.textContent="";
  try{
    if(form.id==="admin-delete-form"){
      const id=Number(form.dataset.id);
      await playerApi("admin/player",{id,revision:Number(form.dataset.revision),action:"delete",confirm:true});
      if(adminSelected?.id===id) adminSelected=null;
      if(form.isConnected) dismiss();
      await loadAdminPlayers(adminSearch,0);
      notify("Аккаунт удалён.");
      return;
    }
    const updated=await playerApi("admin/player",{id:player.id,revision:player.revision,...changes});
    if(adminSelected?.id===updated.id) adminSelected=updated;
    if(adminPage) adminPage.rows=adminPage.rows.map(row=>row.id===updated.id?{...row,...updated}:row);
    if(reset && form.isConnected) dismiss();
    if(account?.id===updated.id) await restoreAccount();
    if(view==="admin") render();
    notify(reset?"Прогресс обнулён.":"Игрок обновлён.");
  }catch(error){
    if(status.isConnected) status.textContent=error.message;
    else notify(error.message);
  }finally{submit.disabled=false;}
}
