"use strict";

// Capture the launch parameters before the game's hash router takes over.
const miniLaunch=(()=>{
  const params=new URLSearchParams(location.hash.slice(1));
  const key="streaky-tg-launch";
  let launch=params.has("tgWebAppData") || params.has("tgWebAppVersion");
  let data=params.get("tgWebAppData")||"";
  try{
    if(launch) sessionStorage.setItem(key,data);
    else if(performance.getEntriesByType("navigation")[0]?.type==="reload" && sessionStorage.getItem(key)!==null){
      launch=true;data=sessionStorage.getItem(key);
    }else sessionStorage.removeItem(key);
  }catch{}
  if(!launch) return null;
  return {data,session:"",busy:false,error:"",pending:null};
})();

function showMiniApp(){
  if(!miniLaunch) return;
  const bridge=window.TelegramWebviewProxy;
  if(bridge && typeof bridge.postEvent==="function"){
    try{
      bridge.postEvent("web_app_ready","{}");
      bridge.postEvent("web_app_expand","{}");
      return;
    }catch{}
  }
  const sdk=document.createElement("script");
  sdk.src="https://telegram.org/js/telegram-web-app.js?65";
  sdk.onload=()=>{
    const app=window.Telegram?.WebApp;
    app?.ready();
    app?.expand();
  };
  document.head.append(sdk);
}

async function playerApi(path,data,signal){
  const headers={};
  if(miniLaunch?.session) headers.Authorization="Bearer "+miniLaunch.session;
  if(data!==undefined) headers["Content-Type"]="application/json";
  const response=await fetch("/api/"+path,{method:data===undefined?"GET":"POST",headers,
    signal,cache:"no-store",credentials:miniLaunch?"omit":"same-origin",body:JSON.stringify(data)});
  if(!response.headers.get("content-type")?.includes("application/json")) throw Error("Перезапусти сайт через start.command, чтобы подключить базу игроков.");
  const result=await response.json();
  if(!response.ok) throw Object.assign(Error(result.error||"Не удалось обновить профиль."),{status:response.status,result});
  return result;
}
async function requestMiniLogin(){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),30000);
  try{
    return {result:await playerApi("miniapp",{initData:miniLaunch.data},controller.signal)};
  }catch(error){
    return {error:controller.signal.aborted?"Соединение с игрой заняло слишком много времени. Попробуй ещё раз.":error.message};
  }finally{clearTimeout(timer);}
}

// Start verifying the player while styles and the game scripts are downloading.
if(miniLaunch) miniLaunch.pending=requestMiniLogin();

async function enterMiniApp(){
  if(miniLaunch.busy) return;
  miniLaunch.busy=true;miniLaunch.error="";
  render();
  try{
    const {result,error}=await (miniLaunch.pending || requestMiniLogin());
    miniLaunch.pending=null;
    if(error) throw Error(error);
    miniLaunch.session=result.session;
    activateAccount(result.player);
    if(view==="players") refreshBoard();
    playNextUnlock();
  }catch(error){
    miniLaunch.error=error.message;
    render();
  }finally{miniLaunch.busy=false;}
}
function miniAppGate(){
  return '<section class="panel"><h1>Сан-Эстеро</h1><p class="spaced" role="status">'+esc(miniLaunch.error||"Открываем твой профиль…")+'</p>'
    +(miniLaunch.error?button("Повторить вход","mini-retry","alt"):"")+'</section>';
}
