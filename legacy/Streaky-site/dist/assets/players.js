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
let connected=false, sending=false, conflict=null, challenge=null, board=null, boardError="";
let searchName="", requestId=0, saveTimer;
const gameKey=()=>storageKey+"-"+(mode==="player" && account?"account-"+account.id:mode);
const pendingKey=id=>accountKey+"-pending-"+id;
let lastLocal="";
function cache(key,value){
  const serialized=JSON.stringify(value);
  try{
    if(value===null) localStorage.removeItem(key);else localStorage.setItem(key,serialized);
    temporaryCache.delete(key);
  }catch{temporaryCache.set(key,serialized);}
}
function rememberGame(serialized){
  if(mode!=="player" || !account || serialized===lastLocal) return;
  lastLocal=serialized;
  cache(pendingKey(account.id),{id:account.id,revision:account.revision,name:account.name,game:state});
  clearTimeout(saveTimer);
  saveTimer=setTimeout(flushGame,120);
}
function resetPlayerView(){
  selected=state.highest;basePreview=null;editingSlot=0;filter="all";
  hideUnlock();unlockQueue.length=0;rememberExistingAchievements();syncDay();collectUnlocks();persist();render();
}
function activateAccount(remote){
  if(!Number.isSafeInteger(remote?.id) || remote.id<=0 || !Number.isSafeInteger(remote.revision)) return;
  const draft=readCache(pendingKey(remote.id));
  const guest=miniLaunch?null:readCache(storageKey+"-player");
  account={id:remote.id,name:draft?.name??remote.name,revision:draft?.revision??remote.revision};
  cache(accountKey,account);
  const game=draft?.game||remote.game||guest||seed(true);
  const key=storageKey+"-account-"+account.id;
  cache(key,game);
  if(!remote.game && !draft && guest) cache(storageKey+"-player",null);
  connected=true;conflict=null;lastLocal=JSON.stringify(game);
  if(!remote.game && !draft) cache(pendingKey(account.id),{...account,game});
  if(mode==="player"){state=loadDemo();resetPlayerView();}else render();
  if(draft && remote.game && draft.revision!==remote.revision){
    if(JSON.stringify(draft.game)===JSON.stringify(remote.game) && draft.name===remote.name){
      acceptRemote(remote);
    }else{conflict=remote;render();}
  }
  flushGame();
}
function acceptRemote(remote){
  cache(pendingKey(remote.id),null);
  activateAccount(remote);
}
function detachAccount(){
  if(miniLaunch){miniLaunch.session="";miniLaunch.error="Сессия завершена. Открой профиль заново."; }
  connected=false;account=null;conflict=null;lastLocal="";cache(accountKey,null);
  if(mode==="player"){state=loadDemo();resetPlayerView();}else render();
}
async function restoreAccount(){
  try{activateAccount(await playerApi("account"));}
  catch(error){if(error.status===401 && account) detachAccount();}
  if(view==="players") refreshBoard();
}
async function flushGame(){
  if(!connected || !account || sending || conflict) return;
  const id=account.id, key=pendingKey(id), draft=readCache(key);
  if(!draft) return;
  sending=true;
  let saved=false;
  try{
    const result=await playerApi("save",draft);
    if(account?.id!==id) return;
    account.revision=result.revision;cache(accountKey,account);
    const latest=readCache(key);
    if(latest && JSON.stringify(latest)!==JSON.stringify(draft)) cache(key,{...latest,revision:result.revision});
    else cache(key,null);
    saved=true;
  }catch(error){
    if(account?.id!==id) return;
    if(error.status===409 && error.result?.game){conflict=error.result;render();notify("На другом устройстве есть изменения. Выбери сохранение в разделе «Игроки».");}
    else if(error.status===401 || error.status===409){detachAccount();notify("Сессия изменилась. Войди через Telegram.");}
    else if(view==="players"){boardError=error.message;render();}
  }finally{sending=false;}
  if(saved){
    if(readCache(key)) flushGame();
    else if(view==="players") refreshBoard();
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
    return '<li class="rank-row'+(own?' rank-own':'')+'"><b class="rank-place">'+row.place+'</b><span><strong>'+esc(row.name)+(own?' · ты':'')+'</strong><small>Игрок №'+row.id+'</small></span><b>'+row.xp.toLocaleString("ru-RU")+' XP</b></li>';
  }).join("");
  const me=mode==="player" && board.me?.id===account?.id && board.me;
  return (me?'<p class="rank-self">Твоё место <strong>№'+me.place+'</strong> из '+board.total+' · '+me.xp+' XP</p>':"")
    +(rows?'<ol class="rank-list">'+rows+'</ol>':'<p class="small spaced">'+(searchName?'Игроки с таким ником не найдены.':'Пока никто не вошёл. Первое место свободно.')+'</p>');
}
function playersScreen(){
  const member=mode==="player" && account;
  let controls=mode==="demo"?'<p class="small">В демо можно смотреть рейтинг. Для участия открой свой профиль.</p>'+button("В свой профиль","demo","alt"):
    member?'<p class="small">Игрок №'+member.id+'</p><h2>'+esc(member.name)+'</h2><div class="button-row spaced">'+button("Изменить ник","rank-name","alt")+(miniLaunch?"":button("Выйти","rank-logout","plain"))+'</div>':
    '<h2>Твоё место в городе</h2><p class="small spaced">Войди через Telegram, чтобы сохранить прогресс и участвовать в рейтинге.</p>'+button("Войти через Telegram","telegram-login","");
  if(member && conflict) controls+='<p class="small spaced">Профиль изменился на другом устройстве. Здесь '+(readCache(pendingKey(member.id))?.game?.xp??0)+' XP, на сервере '+conflict.game.xp+' XP.</p><div class="button-row">'+button("Загрузить с сервера","rank-remote","alt")+button("Сохранить с этого устройства","rank-local","plain")+'</div>';
  return head("","Игроки","Рейтинг Сан-Эстеро по суммарному XP.")
    +'<div class="grid"><section class="panel"><div class="line"><h2>Топ-10 города</h2>'+button("Обновить","rank-refresh","quiet")+'</div><form id="rank-search" class="rank-search"><input name="query" type="search" maxlength="80" aria-label="Ник или номер игрока" placeholder="Ник или номер игрока" value="'+esc(searchName)+'"><button class="btn alt">Найти</button></form><div id="rank-results">'+rankResults()+'</div></section><section class="panel rank-account">'+controls+'</section></div>';
}
async function startLogin(){
  if(mode==="demo") return;
  modal("Вход через Telegram",'<p role="status">Подключаем бота…</p>');
  try{
    const result=await playerApi("login",{});
    if(!el("#dialog").open) return;
    challenge=result;
    modal("Вход через Telegram",'<p>Открой бота, нажми «Старт» и введи здесь шестизначный код. Он действует пять минут.</p><p class="spaced"><a class="btn" href="'+esc(result.link)+'" rel="noopener noreferrer" target="_blank">Открыть Telegram ↗</a></p><form id="rank-code"><label class="field">Код из бота<input name="code" inputmode="numeric" autocomplete="one-time-code" required pattern="[0-9]{6}" maxlength="6"></label><p class="form-error" role="status"></p><div class="button-row"><button class="btn" type="submit">Войти</button>'+button("Новый код","telegram-login","plain",'type="button"')+'</div></form>');
  }catch(error){modal("Вход через Telegram",'<p>'+esc(error.message)+'</p>');}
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
