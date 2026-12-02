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
  return {data,session:"",busy:false,error:"",errorCode:"",reopen:false,pending:null};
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
  sdk.async=true;
  sdk.src="https://telegram.org/js/telegram-web-app.js?65";
  sdk.onload=()=>{
    const app=window.Telegram?.WebApp;
    app?.ready();
    app?.expand();
  };
  document.head.append(sdk);
}

function playerRequest(path,data,signal){
  if(!window.isSecureContext && path.split("?")[0]!=="players"){
    throw Error("Для входа открой игру через HTTPS или на localhost.");
  }
  const headers={};
  if(miniLaunch?.session) headers.Authorization="Bearer "+miniLaunch.session;
  if(data!==undefined) headers["Content-Type"]="application/json";
  return fetch("/api/"+path,{method:data===undefined?"GET":"POST",headers,
    signal,cache:"no-store",credentials:miniLaunch?"omit":"same-origin",body:JSON.stringify(data)});
}

async function playerApi(path,data,signal){
  const response=await playerRequest(path,data,signal);
  if(!response.headers.get("content-type")?.includes("application/json")) throw Error("Перезапусти сайт через start.command, чтобы подключить базу игроков.");
  const result=await response.json();
  if(!response.ok) throw Object.assign(Error(result.error||"Не удалось обновить профиль."),{status:response.status,result});
  return result;
}
async function requestMiniLogin(){
  if(!miniLaunch.data){
    return {error:"Telegram не передал данные для входа. Закрой мини-апп и открой его через меню бота.",reopen:true};
  }
  const controller=typeof AbortController==="function"?new AbortController():null;
  let timer;
  const timeout=new Promise(resolve=>{
    timer=setTimeout(()=>{
      resolve({error:"Сервер не ответил на запрос входа. Проверь соединение и попробуй снова."});
      controller?.abort();
    },12000);
  });
  const login=playerApi("miniapp",{initData:miniLaunch.data},controller?.signal)
    .then(result=>({result}),error=>{
      if(error.status===401) return {error:"Данные входа устарели. Закрой мини-апп и открой его через меню бота.",reopen:true};
      if(error.status===403) return {error:error.message,reopen:true};
      return {error:"Не удалось связаться с сервером игры. Проверь соединение и попробуй снова."};
    });
  try{
    return await Promise.race([login,timeout]);
  }finally{clearTimeout(timer);}
}

// Begin the verification before the game initializes.
if(miniLaunch){
  showMiniApp();
  miniLaunch.pending=requestMiniLogin();
}

async function enterMiniApp(){
  if(miniLaunch.busy) return;
  miniLaunch.busy=true;miniLaunch.error="";miniLaunch.errorCode="";miniLaunch.reopen=false;
  let step="SESSION";
  try{
    render();
    arrivalStart("Проверяем вход через Telegram…");
    const {result,error,reopen}=await (miniLaunch.pending || requestMiniLogin());
    miniLaunch.pending=null;
    if(error){
      miniLaunch.error=error;
      miniLaunch.reopen=Boolean(reopen);
      render();
      return;
    }
    if(typeof result?.session!=="string" || !result.session) throw Error("Invalid session");
    arrivalStart("Открываем твой профиль…");
    miniLaunch.session=result.session;
    step="PROFILE";
    if(!activateAccount(result.player)) throw Error("Invalid profile");
  }catch(error){
    miniLaunch.session="";
    connected=false;
    miniLaunch.error="Не удалось открыть профиль. Попробуй ещё раз.";
    const name=error?.name;
    const known=["RangeError","TypeError","ReferenceError","InvalidStateError","SecurityError"];
    miniLaunch.errorCode=step+"-"+(known.includes(name)?name:"Error");
    render();
    return;
  }finally{miniLaunch.busy=false;}
  welcomeReady=true;
  if(view==="players") refreshBoard();
  setTimeout(showOnboarding,0);
  setTimeout(playNextUnlock,0);
}
function closeMiniApp(){
  const app=window.Telegram?.WebApp;
  if(typeof app?.close==="function"){app.close();return;}
  const bridge=window.TelegramWebviewProxy;
  if(typeof bridge?.postEvent==="function") bridge.postEvent("web_app_close","{}");
}
function miniAppGate(){
  return '<section class="panel"><h1>Сан-Эстеро</h1><p class="spaced" role="status">'+esc(miniLaunch.error||"Открываем твой профиль…")+'</p>'
    +(miniLaunch.errorCode?'<p class="small">Код ошибки: '+esc(miniLaunch.errorCode)+'</p>':"")
    +'<div class="button-row spaced">'+
    (miniLaunch.reopen?button("Закрыть мини-апп","mini-close","alt"):button("Повторить вход","mini-retry","alt"))+
    '<a class="btn plain" href="/#today" target="_blank" rel="noopener noreferrer">Открыть сайт</a></div></section>';
}
