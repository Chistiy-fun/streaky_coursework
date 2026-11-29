"use strict";

const accountKey=miniLaunch?"streaky-city-mini-account":"streaky-city-account";
const temporaryCache=new Map();
function readCache(key){
  if(temporaryCache.has(key)) return JSON.parse(temporaryCache.get(key));
  try{return JSON.parse(localStorage.getItem(key));}catch{return null;}
}
let account=readCache(accountKey);
function recoverLocalProfile(){
  if(!account || Number.isSafeInteger(account.id) && account.id>0) return;
  // Older clients stored guest progress under this key after reading a wrapped response.
  const guestKey=storageKey+"-player";
  const orphan=readCache(storageKey+"-account-undefined");
  if(orphan && !readCache(guestKey)) cache(guestKey,orphan);
  account=null;
  cache(accountKey,null);
}
let demoTemplate=null;
let connected=false, sending=false, resetting=false, conflict=null, challenge=null, board=null, boardError="";
let searchName="", requestId=0, saveTimer;
const gameKey=()=>storageKey+"-"+(account?(mode==="demo"?"demo-":"account-")+account.id:mode);
const pendingKey=id=>accountKey+"-pending-"+id;
let lastLocal="", accountGeneration=0;
function cache(key,value){
  const serialized=JSON.stringify(value);
  try{
    if(value===null) localStorage.removeItem(key);else localStorage.setItem(key,serialized);
    temporaryCache.delete(key);
  }catch{temporaryCache.set(key,serialized);}
}
function rememberGame(serialized,completedMission){
  if(mode!=="player" || !account || (!completedMission && serialized===lastLocal)) return;
  lastLocal=serialized;
  const key=pendingKey(account.id);
  const completions=readCache(key)?.completions??[];
  if(completedMission) completions.push(completedMission);
  cache(key,{id:account.id,revision:account.revision,name:account.name,game:state,completions});
  clearTimeout(saveTimer);
  saveTimer=setTimeout(flushGame,120);
}
function resetPlayerView(){
  selected=openDistrict();basePreview=null;editingSlot=0;filter="all";
  hideUnlock();unlockQueue.length=0;rememberExistingAchievements();syncDay();collectUnlocks();persist();render();
}
function activateAccount(remote){
  if(!Number.isSafeInteger(remote?.id) || remote.id<=0 || !Number.isSafeInteger(remote.revision)) return false;
  const resetRevision=remote.resetRevision??0;
  if(connected && account?.id===remote.id && remote.revision<(account.resetRevision??0)) return false;
  demoTemplate=remote.demo??null;
  if(!demoTemplate) mode="player";
  const draftKey=pendingKey(remote.id);
  let draft=readCache(draftKey);
  if(draft && draft.revision<resetRevision){
    cache(draftKey,null);
    draft=null;
  }
  const guest=miniLaunch || resetRevision?null:readCache(storageKey+"-player");
  if(demoTemplate && remote.role!=="admin" && !readCache(storageKey+"-demo-"+remote.id)){
    const oldDemo=readCache(storageKey+"-demo");
    if(oldDemo){cache(storageKey+"-demo-"+remote.id,oldDemo);cache(storageKey+"-demo",null);}
  }
  const {xpAdjustment=0,grants={},role="player"}=remote;
  if(account?.id!==remote.id || account?.role!==role) resetAdminPanel();
  account={id:remote.id,name:draft?.name??remote.name,revision:draft?.revision??remote.revision,resetRevision,
    xpAdjustment,grants,role};
  cache(accountKey,account);
  const saved=draft?.game||remote.game||guest||{...newGame(),welcomeSeen:resetRevision>0};
  const game=hydrateGame({...saved,xp:progressXP(saved,xpAdjustment)});
  const key=storageKey+"-account-"+account.id;
  cache(key,game);
  if(!remote.game && !draft && guest) cache(storageKey+"-player",null);
  connected=true;conflict=null;lastLocal=JSON.stringify(game);
  if(!remote.game && !draft && !resetRevision) cache(draftKey,{...account,game});
  if(mode==="player"){state=game;resetPlayerView();}else render();
  if(draft && draft.revision!==remote.revision){
    if(remote.game && JSON.stringify(draft.game)===JSON.stringify(remote.game) && draft.name===remote.name){
      if(draft.completions?.length){
        account.revision=remote.revision;cache(accountKey,account);
        cache(draftKey,{...draft,revision:remote.revision});
      }else acceptRemote(remote);
    }else{conflict=remote;render();}
  }
  flushGame();
  reportActivity();
  return true;
}
function acceptRemote(remote){
  cache(pendingKey(remote.id),null);
  activateAccount(remote);
}
function detachAccount(){
  ++accountGeneration;
  clearTimeout(saveTimer);
  if(account){
    cache(storageKey+"-account-"+account.id,null);
    cache(storageKey+"-demo-"+account.id,null);
    cache(pendingKey(account.id),null);
    if(readCache(accountKey)?.id===account.id) cache(accountKey,null);
  }
  if(miniLaunch){
    miniLaunch.session="";miniLaunch.data="";
    try{sessionStorage.removeItem("streaky-tg-launch");}catch{}
    miniLaunch.error="Сессия завершена. Открой профиль заново."; }
  mode="player";demoTemplate=null;
  el(".demo").hidden=true;el("#demo-controls").hidden=true;
  connected=false;account=null;conflict=null;lastLocal="";
  activityContinued=false;lastActivity=0;resetAdminPanel();
  if(mode==="player"){state=loadDemo();resetPlayerView();}else render();
}
window.addEventListener("storage",event=>{
  if(event.key!==accountKey || event.newValue!==null || !account) return;
  let previous;
  try{previous=JSON.parse(event.oldValue);}catch{return;}
  if(previous?.id===account.id){
    detachAccount();
    if(el("#dialog").open) dismiss();
    go("players");
  }
});
async function restoreAccount(){
  const generation=accountGeneration;
  try{
    const remote=await playerApi("account");
    if(generation===accountGeneration) activateAccount(remote);
  }
  catch(error){if(generation===accountGeneration && [401,403].includes(error.status) && account) detachAccount();}
  const url=new URL(location.href);
  const loginIssue=url.searchParams.get("login");
  if(["telegram-error","telegram-blocked"].includes(loginIssue)){
    url.searchParams.delete("login");
    history.replaceState(null,"",url);
    notify(loginIssue==="telegram-blocked"?"Доступ к профилю приостановлен.":"Вход не завершён. Попробуй снова или войди по коду из бота.");
  }
  if(view==="players") refreshBoard();
}
async function flushGame(){
  if(!connected || !account || sending || resetting || conflict) return;
  const {id,resetRevision}=account;
  const key=pendingKey(id), draft=readCache(key);
  if(!draft) return;
  sending=true;
  let saved=false, reset=null;
  try{
    let result;
    try{result=await playerApi("save",draft);}
    catch(error){
      // A lost response may leave the exact same snapshot already committed.
      const remote=error.result;
      if(error.status!==409 || remote?.id!==id || remote.revision!==draft.revision+1 ||
         remote.name!==draft.name || JSON.stringify(remote.game)!==JSON.stringify(draft.game)) throw error;
      result=remote;
    }
    if(account?.id!==id || account.resetRevision!==resetRevision) return;
    account.revision=result.revision;cache(accountKey,account);
    let latest=readCache(key);
    if(latest) cache(key,{...latest,revision:result.revision});
    if(draft.completions?.length){
      const award=await playerApi("completions",{id,revision:result.revision,completions:draft.completions,
        timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC"});
      if(account?.id!==id || account.resetRevision!==resetRevision) return;
      account.revision=award.revision;cache(accountKey,account);
    }
    if(account?.id!==id || account.resetRevision!==resetRevision) return;
    latest=readCache(key);
    if(latest && (JSON.stringify(latest.game)!==JSON.stringify(draft.game) || latest.name!==draft.name)){
      cache(key,{...latest,revision:account.revision,completions:(latest.completions??[]).slice(draft.completions?.length??0)});
    }else cache(key,null);
    saved=true;
  }catch(error){
    if(account?.id!==id || account.resetRevision!==resetRevision) return;
    if(error.status===409 && error.result?.id===id && error.result.resetRevision>draft.revision){
      reset=error.result;
    }else if(error.status===409 && error.result?.id===id){conflict=error.result;render();notify("Профиль обновился. Выбери сохранение в разделе «Игроки».");}
    else if([401,403,409].includes(error.status)){detachAccount();notify(error.message);}
    else if(view==="players"){boardError=error.message;render();}
  }finally{sending=false;}
  if(reset){
    activateAccount(reset);
    notify("Игровой прогресс обнулён на другом устройстве.");
    return;
  }
  if(saved){
    if(readCache(key)) flushGame();
    else if(view==="players") refreshBoard();
  }
}
let activityPending=false, activityContinued=false, lastActivity=0;
async function reportActivity(){
  if(!connected || !account || mode!=="player" || document.hidden || activityPending || Date.now()-lastActivity<55000) return;
  const id=account.id;
  activityPending=true;
  lastActivity=Date.now();
  const continued=activityContinued;
  activityContinued=true;
  try{
    const remote=await playerApi("activity",{continued});
    if(account?.id===id && !sending && !resetting && !conflict &&
       (remote.revision>account.revision || remote.role!==account.role)) await restoreAccount();
  }catch(error){
    if(account?.id===id && [401,403].includes(error.status)) detachAccount();
    activityContinued=false;
  }finally{activityPending=false;}
}
async function resetAccount(confirmButton){
  if(resetting || mode!=="player" || !connected || !account) return;
  const {id,resetRevision}=account;
  const status=el("#account-reset-status");
  resetting=true;
  confirmButton.disabled=true;
  status.textContent="Обнуляем прогресс…";
  try{
    const remote=await playerApi("account/reset",{id,resetRevision,confirm:true});
    if(account?.id!==id) return;
    activateAccount(remote);
    if(confirmButton.isConnected && el("#dialog").open) dismiss();
    go("today");
    notify("Игровой прогресс обнулён.");
  }catch(error){
    if(status.isConnected && el("#dialog").open) status.textContent=error.message;
    else notify(error.message);
  }finally{
    resetting=false;
    confirmButton.disabled=false;
    flushGame();
  }
}
async function refreshBoard(){
  const sequence=++requestId;
  try{
    const result=await playerApi("players?q="+encodeURIComponent(searchName));
    if(sequence!==requestId) return;
    board=result;boardError="";
  }catch(error){if(sequence!==requestId) return;boardError=error.message;}
  if(view==="players"){
    const list=el("#rank-results");
    if(list) list.innerHTML=rankResults();
  }
}
function rankResults(){
  if(boardError) return '<p class="small spaced">'+esc(boardError)+'</p>'+button("Обновить","rank-refresh","alt");
  if(!board) return '<p class="small spaced" role="status">Загружаем игроков…</p>';
  const rows=board.rows.map(row=>{
    const own=mode==="player" && row.id===account?.id;
    const {number,status}=levelProgress(row.xp);
    return '<li class="rank-row'+(own?' rank-own':'')+'"><b class="rank-place">'+row.place+'</b><span><strong>'+esc(row.name)+(own?' · ты':'')+'</strong><small>№'+row.id+' · Ур. '+number+' · '+esc(status)+'</small></span><b>'+row.xp.toLocaleString("ru-RU")+' XP</b></li>';
  }).join("");
  const me=mode==="player" && board.me?.id===account?.id && board.me;
  return (me?'<p class="rank-self">Твоё место <strong>№'+me.place+'</strong> из '+board.total+' · '+me.xp+' XP</p>':"")
    +(rows?'<ol class="rank-list">'+rows+'</ol>':'<p class="small spaced">'+(searchName?'Игроки с таким ником не найдены.':'Пока никто не вошёл. Первое место свободно.')+'</p>');
}
function playersScreen(){
  const member=mode==="player" && account;
  let controls=mode==="demo"?'<p class="small">В демо можно смотреть рейтинг. Для участия открой свой профиль.</p>'+button("В свой профиль","demo","alt"):
    member?'<p class="small">Игрок №'+member.id+'</p><h2>'+esc(member.name)+'</h2><p class="small">'+esc(levelProgress().status)+'</p><div class="button-row spaced">'+button("Изменить ник","rank-name","alt")+(miniLaunch?"":button("Выйти","rank-logout","plain"))+'</div>':
    '<h2>Твоё место в городе</h2><p class="small spaced">Войди через Telegram, чтобы сохранить прогресс и участвовать в рейтинге.</p>'+button("Войти через Telegram","telegram-login","");
  if(member && conflict) controls+='<p class="small spaced">Профиль обновился. Здесь '+(readCache(pendingKey(member.id))?.game?.xp??0)+' XP, на сервере '+(conflict.game?.xp??Math.max(0,conflict.xpAdjustment??0))+' XP.</p><div class="button-row">'+button("Загрузить с сервера","rank-remote","alt")+button("Сохранить с этого устройства","rank-local","plain")+'</div>';
  return renderPageHeader("","Игроки","За день в рейтинге учитываются одна главная и до 20 других миссий. Синхронизируй завершения в день выполнения.")
    +'<div class="stack"><section class="panel rank-account">'+controls+'</section><section class="panel"><div class="line"><h2>Топ-10 города</h2>'+button("Обновить","rank-refresh","quiet")+'</div><form id="rank-search" class="rank-search"><input name="query" type="search" maxlength="80" aria-label="Ник или номер игрока" placeholder="Ник или номер игрока" value="'+esc(searchName)+'"><button class="btn alt">Найти</button></form><div id="rank-results">'+rankResults()+'</div></section></div>';
}
async function startLogin(codeOnly=false){
  if(mode==="demo") return;
  modal("Вход через Telegram",'<p id="login-loading" role="status">Подключаем Telegram…</p>');
  const loading=el("#login-loading");
  try{
    const result=await playerApi("login",codeOnly?{method:"code"}:{});
    if(!loading.isConnected || !el("#dialog").open) return;
    if(result.oidc){
      modal("Вход через Telegram",'<p>Подтверди вход в Telegram, чтобы открыть свой профиль Streaky.</p>'+
        '<div class="button-row spaced"><a class="btn" href="/auth/telegram/start">Продолжить в Telegram</a>'+
        '<a class="btn alt" href="/auth/telegram/start?mode=qr">Войти по QR</a>'+
        button("Код из бота","telegram-code","plain")+'</div>');
      return;
    }
    challenge=result;
    modal("Код из бота",'<p>Отсканируй QR телефоном или открой бота по кнопке. Нажми «Старт» и введи сюда шестизначный код из чата.</p>'+
      loginQrImage(result.qr,"QR для открытия чата с ботом")+
      '<p class="spaced"><a class="btn" href="'+esc(result.link)+'" rel="noopener noreferrer" target="_blank">Открыть Telegram ↗</a></p><form id="rank-code"><label class="field">Код из бота<input name="code" inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6}" maxlength="6"></label><p class="form-error" role="status"></p><div class="button-row"><button class="btn" type="submit">Войти</button>'+button("Новый код","telegram-code","plain",'type="button"')+'</div></form>');
  }catch(error){if(loading.isConnected && el("#dialog").open) loading.textContent=error.message;}
}
function loginQrImage(svg,alt){
  return svg?'<img class="login-qr-image" width="216" height="216" src="data:image/svg+xml;base64,'+esc(svg)+'" alt="'+esc(alt)+'">':"";
}
async function rankSubmit(event){
  const form=event.target;
  event.preventDefault();
  if(form.id==="rank-search"){searchName=form.elements.query.value.trim();refreshBoard();return;}
  if(form.id==="rank-nick"){
    const name=form.elements.nick.value.trim();
    if(!name || !account) return;
    account.name=name;cache(accountKey,account);lastLocal="";persist();dismiss();render();return;
  }
  if(!challenge) return;
  const submit=form.querySelector('[type="submit"]');submit.disabled=true;
  try{
    const data=await playerApi("verify",{ticket:challenge.ticket,verifier:challenge.verifier,code:form.elements.code.value.trim()});
    challenge=null;dismiss();mode="player";activateAccount(data.player);go("players");
  }catch(error){form.querySelector(".form-error").textContent=error.message;}
  finally{submit.disabled=false;}
}
async function logoutPlayer(){
  try{
    await flushGame();
    if(account && (sending || readCache(pendingKey(account.id)))){notify("Сначала синхронизируй изменения профиля.");return;}
    await playerApi("logout",{});detachAccount();go("players");
  }catch(error){notify(error.message);}
}
