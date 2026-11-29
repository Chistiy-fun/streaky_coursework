const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
  today: '<rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7 3v4m10-4v4M3 11h18m-12 5 2 2 4-4"/>',
  chart: '<path d="M4 20V10m8 10V4m8 16v-7"/>',
  habits: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  settings: '<path d="m10 3-1 3-3 1-3 3 2 2-1 4 3 2 4-1 2 3 4-2v-4l3-2-1-4-4-1-2-3z"/><circle cx="12" cy="12" r="3"/>',
  water: '<path d="M12 3S5 11 5 15a7 7 0 0 0 14 0c0-4-7-12-7-12Z"/><path d="M8 15a4 4 0 0 0 4 4"/>',
  move: '<path d="m5 4 3 4m8-4-3 4M4 13l5-3h6l5 3M12 10v7m0 0-5 4m5-4 5 4"/><circle cx="12" cy="5" r="2"/>',
  read: '<path d="M12 6C8 3 4 4 3 5v15c4-2 7-1 9 1 2-2 5-3 9-1V5c-1-1-5-2-9 1Zm0 0v15"/>',
  spark: '<path d="m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6Z"/>',
  walk: '<circle cx="14" cy="4" r="2"/><path d="m7 21 3-7-2-4 5-3 3 5 4 1M8 10l-4 3m6 1 6 3 1 4m-4-14-1 7"/>',
  create: '<path d="m15 4 5 5M4 20l5-1L21 7l-5-5L4 14v6Z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  bell: '<path d="M5 17h14l-2-4V9a5 5 0 0 0-10 0v4l-2 4Zm5 4h4"/>',
  leaf: '<path d="M4 20C2 9 10 3 21 3c0 11-5 17-12 14M4 20 16 8"/>',
  telegram: '<path d="m3 10 18-7-4 18-6-5-4 3v-6l10-7-12 8-2-4Z"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  fire: '<path d="M13 2c1 6-5 6-3 11 2-1 3-3 3-5 4 3 6 6 5 10a7 7 0 0 1-13-2c0-4 3-6 4-8-1 4 0 5 1 5 1-4 4-5 3-11Z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
};
const icon = (name, cls='') => `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.spark}</svg>`;
const presets = [
  {name:'Выпить воду',icon:'water',hint:'По своему правилу'},
  {name:'Сделать зарядку',icon:'move',hint:'Движение в своём ритме'},
  {name:'Почитать',icon:'read',hint:'Время для страниц'},
];
const contexts = {busy:'Много дел',away:'Вне дома',forgot:'Забыл(а)',other:'Другое'};
const iconNames = {water:'Вода',move:'Движение',read:'Книга',spark:'Звезда',walk:'Прогулка',create:'Творчество'};
const pages = [['today','Сегодня'],['chart','Обзор недели'],['habits','Мои привычки'],['settings','Настройки']];
const fmt = (d, opts) => new Intl.DateTimeFormat('ru-RU', {timeZone:'UTC',...opts}).format(new Date(d+'T12:00:00Z'));
const dayWord = n => n%10===1 && n%100!==11 ? 'день' : n%10>=2 && n%10<=4 && (n%100<12 || n%100>14) ? 'дня' : 'дней';
const state = {data:null,page:'today',day:null,busy:false,modal:null,wizardStep:1,draft:{name:'',icon:'spark',rule:''},celebrate:null};
let previousFocus, toastTimer;

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3500);
}

async function api(path, method='GET', data) {
  const headers = {};
  const initData = window.Telegram?.WebApp?.initData;
  if (initData) headers['X-Telegram-Init-Data'] = initData;
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  const response = await fetch('/api'+path, {method,headers,body:data===undefined?undefined:JSON.stringify(data)});
  if (path==='/export' && response.ok) return response.blob();
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Не удалось сохранить. Попробуйте ещё раз.');
  return result;
}

async function refresh() {
  const oldToday=state.data?.today, wasToday=state.day===oldToday;
  state.data = await api('/state');
  if (!state.day || !state.data.days.includes(state.day) || (wasToday&&oldToday!==state.data.today)) state.day = state.data.today;
  render();
}

async function mutate(path,method,data,message) {
  if (state.busy) return false;
  state.busy = true;
  document.body.classList.add('is-busy');
  try {
    await api(path,method,data);
    await refresh();
    if (message) toast(message);
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  } finally {
    state.busy = false;
    document.body.classList.remove('is-busy');
  }
}

const active = () => state.data.habits.filter(h=>!h.archived);
const entry = (h,day=state.day) => h.entries[day];
const badge = h => `<span class="habit-icon ${esc(h.icon)}">${icon(h.icon)}</span>`;
const statusLabel = e => !e ? 'Без ответа' : e.value ? 'Да' : 'Нет';
const ruleFor = (h,day) => h.rules.filter(r=>r.effective_from<=day).at(-1)?.rule || '';
const isTracked = (h,day) => h.tracked_days.includes(day);
const newProfile = () => !state.data.user.onboarded && !state.data.habits.length;
const tomorrow = () => {
  const d=new Date(state.data.today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10);
};

function nav() {
  return pages.map(([id,label])=>`<button class="nav-item ${state.page===id?'active':''}" data-page="${id}" ${state.page===id?'aria-current="page"':''}>${icon(id)}<span>${label}</span>${state.page===id?'<i></i>':''}</button>`).join('');
}

function render() {
  const {data,page}=state;
  if (!data) return;
  const onboarding=newProfile();
  const title=onboarding?'Начало':Object.fromEntries(pages)[page];
  $('#app').innerHTML=`<div class="shell ${onboarding?'onboarding-shell':''}">
    <aside class="sidebar"><a href="/" class="brand"><span class="brand-mark">s</span>streaky<span class="brand-dot">.</span></a><div class="workspace-label">МАЛЕНЬКИЕ ШАГИ, ВАШ РИТМ</div><nav aria-label="Главная навигация">${onboarding?'':nav()}</nav><div class="sidebar-bottom"><div class="sidebar-note">${icon('leaf')}<p>Можно просто<br>быть честным с собой.</p></div><div class="profile"><span class="avatar">${esc(data.user.name.slice(0,1).toUpperCase()||'С')}</span><div><strong>${data.user.demo?'Локальный профиль':esc(data.user.name||'Ваш профиль')}</strong><small>${data.user.demo?'На этом компьютере':'Через Telegram'}</small></div></div></div></aside>
    <div class="workspace"><header class="topbar"><div class="breadcrumbs">Моё пространство <span>/</span><strong>${title}</strong></div><div class="topbar-right"><span class="local-badge"><span></span>${data.user.demo?'Локальная версия':'Telegram Mini App'}</span>${onboarding?'':`<button class="icon-button" data-page="settings" aria-label="Настройки напоминания">${icon('bell')}</button>`}</div></header>
    <main id="main">${onboarding?onboardingView():`
      <div class="page-heading"><div><div class="eyebrow">${page==='today'?fmt(data.today,{weekday:'long',day:'numeric',month:'long'}).toUpperCase():'ВАШИ ОТМЕТКИ. ВАШ РИТМ.'}</div><h1>${page==='today'?'Маленькие действия,<br>которые складываются<span>.</span>':title}</h1><p>${{today:'Одно касание для отметки. Всё остальное — по желанию.',chart:'Семь дней в числах — ровно то, что вы отметили.',habits:'До трёх привычек. У каждой — своё правило и свой огонёк.',settings:'Подстройте Streaky под свой день.'}[page]}</p></div><span class="heading-flower" aria-hidden="true">✳</span></div>
      ${data.sample_data?`<div class="demo-banner">${icon('spark')}<span>Демонстрационный пример · вымышленные отметки. Можно очистить в настройках.</span></div>`:''}
      ${{today:todayView,chart:chartView,habits:habitsView,settings:settingsView}[page]()}`}
      <footer><span>${icon('shield')} Ваши отметки. Без оценок и советов по здоровью.</span><span>в своём ритме ↗</span></footer>
    </main></div>${onboarding?'':`<nav class="mobile-nav" aria-label="Мобильная навигация">${nav()}</nav>`}</div>`;
}

function iconPicker(selected='spark') {
  return `<fieldset class="icon-picker"><legend>Значок</legend>${Object.entries(iconNames).map(([key,label])=>`<label class="icon-option"><input type="radio" name="icon" value="${key}" ${key===selected?'checked':''} aria-label="${label}"><span class="habit-icon ${key}">${icon(key)}</span></label>`).join('')}</fieldset>`;
}

function ruleField(value='') {
  return `<label class="rule-field">Что для вас означает «да»? <span>Необязательно</span><input name="rule" type="text" maxlength="160" value="${esc(value)}" placeholder="Своё понятное правило" autocomplete="off"><small>Например, для чтения: «Прочитать хотя бы страницу». Вы задаёте правило сами.</small></label>`;
}

function timezoneField(value) {
  const detected=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones=[...new Set([value,detected,'Europe/Moscow','Europe/Kaliningrad','Europe/Samara','Asia/Yekaterinburg','Asia/Omsk','Asia/Novosibirsk','Asia/Irkutsk','Asia/Yakutsk','Asia/Vladivostok','Asia/Kamchatka','Europe/Berlin','Europe/London','Asia/Almaty','Asia/Tbilisi','America/New_York','Asia/Dubai'].filter(Boolean))];
  return `<label>Часовой пояс<select name="timezone">${zones.map(z=>`<option value="${esc(z)}" ${z===value?'selected':''}>${esc(z.replaceAll('_',' '))}</option>`).join('')}</select></label>`;
}

function onboardingView() {
  const {wizardStep:step,draft}=state;
  return `<section class="onboarding"><div class="onboarding-art">${icon(step===1?'leaf':'bell')}<span>✧</span></div><div class="eyebrow">НАЧНЁМ С ОДНОГО ДЕЙСТВИЯ</div><h1>${step===1?'Что хочется<br>делать чаще?':'Когда задать<br>один вопрос?'}</h1><p class="onboarding-intro">${step===1?'Выберите привычку или назовите свою. Добавить остальные можно позже.':'Выберите удобное время. Его всегда можно изменить или поставить на паузу.'}</p>
    <ol class="onboarding-steps" aria-label="Шаги первого запуска"><li class="${step===1?'current':'complete'}">1 <span>Привычка</span></li><li class="${step===2?'current':''}">2 <span>Время</span></li><li>3 <span>Отметка</span></li></ol>
    ${step===1?`<form id="onboarding-habit-form"><div class="onboarding-presets">${presets.map((p,i)=>`<button type="button" class="preset ${draft.name===p.name?'selected':''}" data-wizard-preset="${i}">${badge(p)}<strong>${p.name}</strong></button>`).join('')}</div><label>Название привычки<input name="name" type="text" maxlength="60" value="${esc(draft.name)}" required placeholder="Например, почитать" autocomplete="off"></label><input type="hidden" name="icon" value="${esc(draft.icon)}">${ruleField(draft.rule)}<button class="button primary full" type="submit">Дальше — время вопроса ${icon('arrow')}</button></form>`:
    `<form id="onboarding-time-form"><div class="selected-habit">${badge(draft)}<div><strong>${esc(draft.name)}</strong><small>${esc(draft.rule||'Правило можно добавить позже')}</small></div><button type="button" class="text-button" data-action="onboarding-back">Изменить</button></div><div class="form-row"><label>Время вопроса<input type="time" name="reminder" required value="${esc(draft.reminder||state.data.user.reminder)}"></label>${timezoneField(draft.timezone||state.data.user.timezone)}</div><p class="form-help">${state.data.user.demo?'Локально сохраняем настройку. Для сообщений в Telegram понадобится подключить бота.':'Вопросы приходят в личный чат с ботом после команды /start.'}</p><button class="button primary full" type="submit">К первой отметке ${icon('arrow')}</button></form>`}
    ${state.data.user.demo&&step===1?'<button class="text-button onboarding-demo" data-action="demo">Сначала посмотреть пример</button>':''}</section>`;
}

function streakChip(h) {
  const n=h.streak.current;
  return `<button class="streak-chip ${n?'lit':'unlit'} ${state.celebrate===h.id?'celebrate':''}" data-action="streak-info" aria-label="Серия ${esc(h.name)}: ${n} ${dayWord(n)}. Как считаем">${icon('fire')}<span>${n} ${dayWord(n)}</span></button>`;
}

function weekStrip() {
  return `<div class="week-strip" role="group" aria-label="Выбрать день">${state.data.days.map(day=>{
    const eligible=active().filter(h=>isTracked(h,day));
    const done=eligible.filter(h=>entry(h,day));
    return `<button class="day-button ${day===state.day?'selected':''}" data-day="${day}" aria-pressed="${day===state.day}"><small>${fmt(day,{weekday:'short'})}</small><strong>${fmt(day,{day:'numeric'})}</strong><span class="day-dot ${done.length&&done.length===eligible.length?'filled':done.length?'partial':''}"></span></button>`;
  }).join('')}</div>`;
}

function todayView() {
  const habits=active(), available=habits.filter(h=>isTracked(h,state.day));
  const answered=available.filter(h=>entry(h)).length,yes=available.filter(h=>entry(h)?.value).length;
  const progress=available.length?answered/available.length:0;
  const first=habits.length===1&&!Object.keys(habits[0].entries).length&&habits[0].created===state.data.today;
  const maxStreak=Math.max(0,...habits.map(h=>h.streak.current));
  return `<div class="dashboard-grid"><section class="primary-column">
    <div class="daily-summary"><div><span class="pill">${icon('spark')} ${first?'ВАША ПЕРВАЯ ОТМЕТКА':'ОДНО КАСАНИЕ В ДЕНЬ'}</span><h2>${!habits.length?'Начнём с чего-то<br>маленького?':answered===available.length&&available.length?(state.day===state.data.today?'Всё отмечено.<br>До следующего дня.':'За этот день<br>всё отмечено.'):first?'Получилось<br>сегодня?':state.day===state.data.today?'Как сегодня<br>с привычками?':'Как было<br>в этот день?'}</h2><p>${first?'Нажмите «да» или «нет» у привычки.<br>Оба ответа сохранятся сразу.':`Отмечено ${answered} из ${available.length} привычек${state.day===state.data.today?'':` за ${fmt(state.day,{day:'numeric',month:'long'})}`}.<br>Любой ответ — часть вашей истории.`}</p></div><div class="summary-ring"><svg viewBox="0 0 140 140" aria-hidden="true"><circle class="ring-track" cx="70" cy="70" r="59"/><circle class="ring-fill" cx="70" cy="70" r="59" stroke-dasharray="${progress*371} 371"/></svg><div><strong>${answered}<span>/${available.length}</span></strong><small>отмечено</small></div><span class="ring-spark">✧</span></div></div>
    ${habits.length?`<div class="streak-ribbon"><span class="ribbon-fire ${maxStreak?'lit':''}">${icon('fire')}</span><div><strong>${maxStreak?`${maxStreak} ${dayWord(maxStreak)} подряд`:'У каждого действия — свой огонёк'}</strong><small>${maxStreak?'Самая длинная текущая серия среди ваших привычек':'Дни с «да» складываются в серию. История остаётся с вами.'}</small></div><button class="icon-button" data-action="streak-info" aria-label="Как считаются серии">?</button></div>`:''}
    <section class="habit-section"><div class="section-title"><h2>Ваши привычки <span>${habits.length}/3</span></h2><span class="quiet-label">${state.day===state.data.today?'Сегодня':fmt(state.day,{day:'numeric',month:'long'})}</span></div>${weekStrip()}<div class="habit-list">${available.map(habitCard).join('')}${!available.length&&habits.length?'<p class="inline-note">В этот день привычки не отслеживались.</p>':''}${habits.length<3?`<button class="add-habit-card" data-action="add">${icon('plus')}<div><strong>${habits.length?'Добавить привычку':'Выбрать привычку'}</strong><small>Ещё немного места для важного</small></div><span>↗</span></button>`:''}</div></section>
    <div class="day-receipt"><span>${icon('check')} За ${state.day===state.data.today?'сегодня':fmt(state.day,{day:'numeric',month:'long'})}</span><strong>${yes} да <i>·</i> ${answered-yes} нет <i>·</i> ${available.length-answered} без ответа</strong></div></section>
    <aside class="secondary-column">${reminderCard()}${weeklyPreview()}<div class="quote-card"><span>“</span><p>Маленькие действия.<br>Ваш собственный ритм.<br><em>И немного огня.</em></p></div></aside></div>`;
}

function habitCard(h) {
  const e=entry(h),rule=ruleFor(h,state.day);
  return `<article class="habit-card habit-card-v2 ${e?e.value?'answered-yes':'answered-no':''}">
    ${badge(h)}<div class="habit-description"><h3>${esc(h.name)}</h3>${rule?`<p class="habit-rule">«Да» = ${esc(rule)}</p>`:''}<small>${statusLabel(e)}</small></div>
    <div class="habit-streak">${streakChip(h)}</div><div class="answer-buttons" role="group" aria-label="${esc(h.name)}"><button class="answer yes ${e?.value===true?'chosen':''}" data-answer="1" data-hid="${h.id}" aria-pressed="${e?.value===true}">${icon('check')} Да</button><button class="answer no ${e?.value===false?'chosen':''}" data-answer="0" data-hid="${h.id}" aria-pressed="${e?.value===false}">${icon('close')} Нет</button></div>
    <button class="habit-more icon-button" data-action="entry" data-hid="${h.id}" data-date="${state.day}" aria-label="Изменить отметку для ${esc(h.name)}">···</button>
    ${e?.value===false?`<button class="context-inline" data-action="context" data-hid="${h.id}" data-date="${state.day}">${e.context?esc(contexts[e.context]):'+ Добавить обстоятельство'} <small>${e.context?'Изменить':'по желанию'}</small></button>`:''}</article>`;
}

function connectionInfo() {
  const d=state.data,c=d.connection,u=d.user;
  if(u.demo)return {label:'Локальный профиль',text:'Сообщения не отправляются. Настройки можно сохранить для знакомства с приложением.'};
  if(c.status==='not_configured')return {label:'Бот не подключён',text:'Для отправки вопросов нужен токен Telegram-бота в настройках сервера.'};
  if(c.status==='webhook_active')return {label:'Бот требует настройки',text:'У бота активен webhook. Сервер ожидает подключение через long polling.'};
  if(['error','not_running'].includes(c.status))return {label:'Бот недоступен',text:'Сервер не смог запустить бота. Проверьте подключение в терминале.'};
  if(['starting','reconnecting'].includes(c.status))return {label:'Подключаем бота',text:'Соединение с Telegram ещё не установлено. Вопросы могут задержаться.'};
  if(!c.chat_started)return {label:'Нужен первый /start',text:'Откройте личный чат с ботом и отправьте /start, чтобы он мог задавать вопросы.'};
  if(u.paused)return {label:u.pause_until?`Пауза до ${fmt(u.pause_until,{day:'numeric',month:'long'})}`:'На паузе',text:'Отметки доступны. Пауза отключает сообщения, а дни и серии считаются как обычно.'};
  return {label:'Бот подключён',text:'Один вопрос в Telegram в выбранное время, пока сервер работает.'};
}

function reminderCard() {
  const u=state.data.user,info=connectionInfo();
  return `<section class="reminder-card"><div class="card-label">${icon('telegram')} ВАШ ЕЖЕДНЕВНЫЙ ВОПРОС</div><div class="reminder-time">${esc(u.reminder)}<span>${esc(u.timezone.split('/').pop().replaceAll('_',' '))}</span></div><span class="connection-state">${esc(info.label)}</span><p>${esc(info.text)}</p><button class="text-button" data-page="settings">Настроить напоминание ${icon('arrow')}</button></section>`;
}

function totals() {
  return state.data.habits.reduce((a,h)=>({yes:a.yes+h.stats.yes,no:a.no+h.stats.no,missing:a.missing+h.stats.missing,total:a.total+h.stats.total}),{yes:0,no:0,missing:0,total:0});
}

function weeklyPreview() {
  const t=totals();
  return `<section class="weekly-preview"><div class="section-title"><h3>Последние 7 дней</h3>${icon('chart')}</div><div class="mini-bars" aria-label="Отметки по дням">${state.data.days.map(day=>{const hs=state.data.habits.filter(h=>isTracked(h,day));return `<div class="mini-bar"><div>${[0,1,2].map(i=>`<span class="${hs[i]?entry(hs[i],day)?.value===true?'bar-yes':entry(hs[i],day)?.value===false?'bar-no':'bar-missing':'bar-empty'}"></span>`).join('')}</div><small>${fmt(day,{weekday:'short'})[0]}</small></div>`;}).join('')}</div><p><strong>${t.yes}</strong> да <span>·</span> <strong>${t.no}</strong> нет <span>·</span> ${t.missing} без ответа</p><button class="text-button" data-page="chart">Посмотреть неделю ${icon('arrow')}</button></section>`;
}

function chartView() {
  const d=state.data,t=totals(),habits=d.habits.filter(h=>h.stats.total);
  const contextCount=d.contexts.reduce((sum,c)=>sum+c.count,0);
  return `<div class="stats-topline"><div class="period-label">${icon('today')} ${fmt(d.days[0],{day:'numeric',month:'short'})} — ${fmt(d.today,{day:'numeric',month:'short',year:'numeric'})}</div></div>
    <div class="stat-cards"><div><span class="stat-dot green"></span><small>Отметки «да»</small><strong>${t.yes}<span> / ${t.total}</span></strong><p>из доступных отметок</p></div><div><span class="stat-dot peach"></span><small>Отметки «нет»</small><strong>${t.no}</strong><p>ваши явные ответы</p></div><div><span class="stat-dot gray"></span><small>Без ответа</small><strong>${t.missing}</strong><p>считаем отдельно от «нет»</p></div></div>
    <section class="calendar-card"><div class="section-title"><h2>Неделя в отметках</h2><span class="quiet-label">Нажмите на день, чтобы изменить</span></div><div class="calendar-scroll"><table class="calendar"><thead><tr><th>Привычка</th>${d.days.map(day=>`<th class="${day===d.today?'is-today':''}">${fmt(day,{weekday:'short'})}<strong>${fmt(day,{day:'numeric'})}</strong></th>`).join('')}<th>Да / дни</th></tr></thead><tbody>${habits.map(h=>`<tr><th><div>${badge(h)}<span>${esc(h.name)}${h.archived?'<small>В архиве</small>':''}</span></div></th>${d.days.map(day=>{const e=entry(h,day);return `<td>${isTracked(h,day)?`<button class="calendar-cell ${e?e.value?'cell-yes':'cell-no':'cell-missing'}" data-action="entry" data-hid="${h.id}" data-date="${day}" aria-label="${esc(h.name)}, ${fmt(day,{day:'numeric',month:'long'})}: ${statusLabel(e)}">${e?icon(e.value?'check':'close'):'·'}</button>`:'<span class="not-tracked" aria-label="Не отслеживалась">—</span>'}</td>`;}).join('')}<td class="calendar-total">${h.stats.yes} <span>/ ${h.stats.total}</span></td></tr>`).join('')||'<tr><td colspan="9" class="empty-table">Здесь появятся ваши отметки.</td></tr>'}</tbody></table></div><div class="legend"><span><i class="green"></i>Да</span><span><i class="peach"></i>Нет</span><span><i class="gray"></i>Без ответа</span><span>— Не отслеживалась</span></div></section>
    ${d.habits.length?`<section class="streaks-card"><div class="section-title"><h2>${icon('fire')} Ваши серии</h2><button class="text-button" data-action="streak-info">Как считаем</button></div><p class="form-help">Текущая и лучшая серии за всё время, по состоянию на сегодня.</p>${d.habits.map(h=>`<div class="streak-record"><strong>${esc(h.name)}${h.archived?' · архив':''}</strong>${streakChip(h)}<small>Лучшая: ${h.streak.best} ${dayWord(h.streak.best)}</small></div>`).join('')}</section>`:''}
    <div class="insights-grid"><section class="context-card"><span class="card-label">ДНИ И ОБСТОЯТЕЛЬСТВА</span><h2>Где вы отметили «нет»</h2><div class="weekly-details">${habits.map(h=>{const noDays=Object.entries(h.entries).filter(([,e])=>!e.value).sort(([a],[b])=>a.localeCompare(b));return noDays.length?`<div><h3>${esc(h.name)}</h3>${noDays.map(([day,e])=>`<p><time>${fmt(day,{weekday:'short',day:'numeric',month:'short'})}</time><span>${e.context?esc(contexts[e.context]):'Обстоятельство не указано'}</span></p>`).join('')}</div>`:'';}).join('')||'<p class="empty-context">За эти семь дней нет ответов «нет».</p>'}</div></section><section class="method-card">${icon('leaf')}<h3>Только то, что известно</h3><p>Обстоятельство указано у ${contextCount} из ${t.no} ответов «нет». Это ваши отметки, а не объяснение причин.</p><small>Дни до добавления привычки и дни в архиве не считаются днями без ответа. Совпадение обстоятельств не доказывает связь.</small></section></div>`;
}

function habitsView() {
  const archived=state.data.habits.filter(h=>h.archived);
  return `<div class="manage-grid"><section><div class="section-title"><h2>Сейчас отслеживаете <span>${active().length}/3</span></h2></div><div class="manage-list">${active().map(h=>`<article class="manage-card manage-card-v2">${badge(h)}<div><h3>${esc(h.name)}</h3><p class="habit-rule">${h.rule?'«Да» = '+esc(h.rule):'Правило пока не задано'}</p>${h.next_rule?`<small class="upcoming-rule">С ${fmt(h.next_rule.effective_from,{day:'numeric',month:'long'})}: ${esc(h.next_rule.rule||'без правила')}</small>`:''}${streakChip(h)}<small>Лучшая: ${h.streak.best} ${dayWord(h.streak.best)}</small></div><div class="manage-actions"><button class="text-button" data-action="edit" data-hid="${h.id}">Изменить</button><button class="text-button muted" data-action="archive" data-hid="${h.id}">В архив</button></div></article>`).join('')}${active().length<3?`<button class="add-habit-card" data-action="add">${icon('plus')}<div><strong>Добавить привычку</strong><small>Готовый вариант или своё действие</small></div><span>↗</span></button>`:''}</div>${archived.length?`<section class="archive-section"><h2>В архиве</h2><p class="form-help">История сохранена. Возвращённая привычка продолжит отслеживаться с сегодняшнего дня.</p>${archived.map(h=>`<article class="archive-card">${badge(h)}<div><strong>${esc(h.name)}</strong><small>Лучшая серия: ${h.streak.best} ${dayWord(h.streak.best)}</small></div><button class="button secondary" data-action="restore" data-hid="${h.id}">Вернуть</button></article>`).join('')}</section>`:''}</section><aside class="method-card">${icon('fire')}<h3>Ваше правило — ваш огонёк</h3><p>Название можно изменить сразу. Новое правило «да» начнёт действовать завтра, чтобы сегодняшние и прошлые ответы сохраняли свой смысл.</p><small>Серии считаются по календарным дням с «да». Все остальные отметки остаются в истории.</small></aside></div>`;
}

function settingsView() {
  const u=state.data.user,info=connectionInfo();
  return `<div class="settings-grid"><section class="settings-card"><div class="section-title"><h2>${icon('bell')} Напоминание</h2></div><span class="connection-state">${esc(info.label)}</span><p>${esc(info.text)}</p><p>Один ежедневный вопрос по всем привычкам. По понедельникам — ещё итоги прошедшей недели.</p><form id="settings-form"><div class="form-row"><label>Время вопроса<input type="time" name="reminder" required value="${esc(u.reminder)}"></label>${timezoneField(u.timezone)}</div><label class="toggle-row"><div><strong>Пауза напоминаний</strong><small>Отметки и серии продолжают считаться</small></div><input type="checkbox" name="paused" role="switch" ${u.paused?'checked':''}><span class="toggle" aria-hidden="true"></span></label><label class="pause-date">Возобновить в эту дату <span>Необязательно</span><input type="date" name="pause_until" min="${tomorrow()}" value="${esc(u.pause_until||'')}" ${u.paused?'':'disabled'}><small>В выбранную дату вопрос снова придёт в обычное время. Без даты — пауза до ручного включения.</small></label><button class="button primary" type="submit">Сохранить настройки ${icon('check')}</button></form><div class="connection-note">${icon('telegram')}<span>${u.demo?'Локальный профиль не связан с аккаунтом Telegram. Подключение бота описано в README проекта.':'Вопросы отправляются, пока сервер запущен. При изменении часового пояса даты старых отметок сохраняются.'}</span></div></section><aside><section class="data-card"><h2>Ваши данные</h2><p>Хранятся в локальной базе SQLite. Их можно скачать или удалить.</p><button class="button secondary" data-action="export">${icon('download')} Скачать CSV</button><button class="text-button danger" data-action="delete">Удалить все мои данные</button></section><section class="privacy-note">${icon('shield')}<p>Без сторонней аналитики, медицинских и психологических интерпретаций.</p></section></aside></div>`;
}

function closeModal() {
  $('#modal-root').innerHTML='';state.modal=null;document.body.classList.remove('modal-open');
  if(previousFocus?.isConnected)previousFocus.focus();
}

function modal(title,body,type) {
  if(!state.modal)previousFocus=document.activeElement;
  state.modal=type;
  $('#modal-root').innerHTML=`<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-heading"><h2 id="modal-title">${title}</h2><button class="icon-button" data-action="close" aria-label="Закрыть">${icon('close')}</button></div>${body}</section></div>`;
  document.body.classList.add('modal-open');
  requestAnimationFrame(()=>$('.modal input:not([type="hidden"]), .modal button')?.focus());
}

function addModal() {
  modal('Одна маленькая привычка',`<p class="modal-intro">Выберите вариант: название подставится в форму, а правило задаёте вы.</p><div class="preset-list">${presets.map((p,i)=>`<button class="preset" data-preset="${i}">${badge(p)}<div><strong>${p.name}</strong><small>${p.hint}</small></div>${icon('plus')}</button>`).join('')}</div><div class="form-divider"><span>ваша привычка</span></div><form id="habit-form"><label>Название<input type="text" name="name" maxlength="60" required placeholder="Например, выйти на прогулку" autocomplete="off"></label>${ruleField()}${iconPicker()}<button class="button primary full" type="submit">Добавить привычку ${icon('plus')}</button></form>`,'add');
}

function editModal(hid) {
  const h=state.data.habits.find(h=>h.id===hid);
  modal('Настроить привычку',`<p class="modal-intro">Название и значок изменятся сразу. Изменённое правило — с ${fmt(tomorrow(),{day:'numeric',month:'long'})}.</p><form id="edit-habit-form"><input type="hidden" name="hid" value="${hid}"><label>Название<input type="text" name="name" maxlength="60" required value="${esc(h.name)}"></label>${ruleField(h.next_rule?.rule??h.rule)}${iconPicker(h.icon)}<button class="button primary full" type="submit">Сохранить изменения ${icon('check')}</button></form>`,'edit');
}

function entryModal(hid,day,contextOnly=false) {
  const h=state.data.habits.find(h=>h.id===hid);if(!h)return;
  const e=entry(h,day),readOnly=!!h.archived,rule=ruleFor(h,day);
  modal(esc(h.name),`<p class="modal-intro">${fmt(day,{weekday:'long',day:'numeric',month:'long'})}${readOnly?' · архив':''}${rule?`<br>«Да» = ${esc(rule)}`:''}</p>${!contextOnly?`<div class="entry-answer-row">${[true,false].map(v=>`<button class="answer ${v?'yes':'no'} ${e?.value===v?'chosen':''}" data-modal-answer="${v?1:0}" data-hid="${hid}" data-date="${day}" ${readOnly?'disabled':''}>${icon(v?'check':'close')} ${v?'Да':'Нет'}</button>`).join('')}</div>`:''}${e?.value===false?`<div class="context-heading"><strong>Что было в этот день?</strong><small>По желанию. Можно просто оставить «нет».</small></div><div class="context-options">${Object.entries(contexts).map(([key,label])=>`<button class="context-option ${e.context===key?'chosen':''}" data-context="${key}" data-hid="${hid}" data-date="${day}" ${readOnly?'disabled':''}>${label}${e.context===key?icon('check'):''}</button>`).join('')}</div>${e.context&&!readOnly?`<button class="text-button muted" data-context="" data-hid="${hid}" data-date="${day}">Убрать обстоятельство</button>`:''}`:''}${e&&!readOnly&&!contextOnly?`<button class="text-button muted clear-entry" data-action="clear-entry" data-hid="${hid}" data-date="${day}">Убрать отметку · оставить без ответа</button>`:''}<button class="button primary full done-button" data-action="close">Готово</button>`,{type:'entry',hid,day,contextOnly});
}

function streakModal() {
  modal(`${icon('fire')} Как считается огонёк`,`<div class="streak-explainer"><p><strong>Одна привычка — одна серия.</strong> Считаем подряд календарные дни с ответом «да» в вашем часовом поясе.</p><p>Пока сегодня нет ответа, показываем серию, закончившуюся вчера. Она может продолжиться до конца сегодняшнего дня.</p><p>Ответ «нет» или завершённый день без ответа прерывает текущую серию. Лучшая серия за всё время и все отметки остаются в истории.</p><p>Дни в архиве не заполняются задним числом. Пауза напоминаний отключает только сообщения — она не замораживает серии.</p><p>Исправление отметки пересчитывает серии. Огонёк показывает только последовательность ваших «да».</p></div><button class="button primary full done-button" data-action="close">Понятно</button>`,'streak');
}

async function answer(hid,day,value,fromModal=false) {
  if(day===state.data.today&&localDay()!==state.data.today){
    try{await refresh();toast('Начался новый день. Проверьте дату и отметьте привычку.');}catch(e){toast(e.message);}
    return;
  }
  state.celebrate=value?hid:null;
  const old=state.data.habits.find(h=>h.id===hid)?.entries[day];
  const ok=await mutate('/checkin','POST',{habit_id:hid,day,value,context:value===false&&old?.value===false?old.context:null},'Отметка сохранена');
  if(!ok){state.celebrate=null;return;}
  window.Telegram?.WebApp?.HapticFeedback?.selectionChanged();
  if(fromModal)entryModal(hid,day);
  setTimeout(()=>{state.celebrate=null;document.querySelectorAll('.celebrate').forEach(el=>el.classList.remove('celebrate'));},700);
}

async function clickHandler(event) {
  const button=event.target.closest('button');if(!button||button.disabled||state.busy)return;
  const {dataset:d}=button;
  if(d.page){state.page=d.page;render();window.scrollTo({top:0,behavior:'smooth'});return;}
  if(d.day){state.day=d.day;render();return;}
  if(d.answer!==undefined)return answer(Number(d.hid),state.day,d.answer==='1');
  if(d.modalAnswer!==undefined)return answer(Number(d.hid),d.date,d.modalAnswer==='1',true);
  if(d.context!==undefined){if(await mutate('/checkin','POST',{habit_id:Number(d.hid),day:d.date,value:false,context:d.context||null},'Обстоятельство сохранено'))closeModal();return;}
  if(d.wizardPreset!==undefined){const draft=Object.fromEntries(new FormData($('#onboarding-habit-form')));state.draft={...state.draft,...draft,...presets[Number(d.wizardPreset)]};render();return;}
  if(d.preset!==undefined){const p=presets[Number(d.preset)],form=$('#habit-form');form.elements.name.value=p.name;form.elements.icon.value=p.icon;form.elements.name.focus();return;}
  const action=d.action;
  if(action==='add')addModal();
  if(action==='edit')editModal(Number(d.hid));
  if(action==='close')closeModal();
  if(action==='streak-info')streakModal();
  if(action==='onboarding-back'){state.draft={...state.draft,...Object.fromEntries(new FormData($('#onboarding-time-form')))};state.wizardStep=1;render();window.scrollTo({top:0});}
  if(action==='entry'||action==='context')entryModal(Number(d.hid),d.date,action==='context');
  if(action==='clear-entry'&&await mutate('/checkin','POST',{habit_id:Number(d.hid),day:d.date,value:null},'Отметка убрана'))closeModal();
  if(action==='demo')modal('Посмотреть на примере','<p class="modal-intro">Добавим три привычки с вымышленными отметками за шесть дней. Они сохранятся в локальном профиле и будут помечены как пример.</p><button class="button primary full" data-action="seed-confirm">Загрузить пример</button>','demo');
  if(action==='seed-confirm'&&await mutate('/demo','POST',{},'Загружены демонстрационные отметки'))closeModal();
  if(action==='archive'){
    const h=state.data.habits.find(h=>h.id===Number(d.hid));
    modal('В архив?',`<p class="modal-intro">«${esc(h.name)}» исчезнет из текущих привычек. Отметки и лучшая серия сохранятся. Привычку можно вернуть.</p><button class="button primary full" data-action="archive-confirm" data-hid="${h.id}">В архив</button><button class="button secondary full done-button" data-action="close">Оставить</button>`,'archive');
  }
  if(action==='archive-confirm'&&await mutate('/habits/'+d.hid,'DELETE',{},'Привычка в архиве. История сохранена.'))closeModal();
  if(action==='restore')await mutate('/habits/'+d.hid+'/restore','POST',{},'Привычка возвращена');
  if(action==='delete')modal('Удалить все данные?','<p class="modal-intro">Привычки, отметки, серии и настройки этого профиля будут удалены. Восстановить их нельзя.</p><button class="button destructive full" data-action="delete-confirm">Удалить безвозвратно</button><button class="button secondary full done-button" data-action="close">Оставить данные</button>','delete');
  if(action==='delete-confirm'&&await mutate('/account','DELETE',{},'Данные удалены')){state.page='today';state.day=null;state.wizardStep=1;state.draft={name:'',icon:'spark',rule:''};closeModal();render();}
  if(action==='export'){
    try{const blob=await api('/export'),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='streaky.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);toast('CSV подготовлен.');}catch(e){toast(e.message);}
  }
}

document.addEventListener('click',clickHandler);
document.addEventListener('change',event=>{
  if(event.target.name==='paused'&&event.target.form?.id==='settings-form')event.target.form.elements.pause_until.disabled=!event.target.checked;
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['habit-form','settings-form','edit-habit-form','onboarding-habit-form','onboarding-time-form'].includes(form.id))return;
  event.preventDefault();if(state.busy)return;
  const data=Object.fromEntries(new FormData(form));
  if(form.id==='onboarding-habit-form'){state.draft={...state.draft,...data};state.wizardStep=2;render();window.scrollTo({top:0});return;}
  if(form.id==='onboarding-time-form'){
    state.draft={...state.draft,...data};
    if(await mutate('/onboarding','POST',state.draft,'Теперь первая отметка — одним касанием')){state.day=state.data.today;render();window.scrollTo({top:0});}
    return;
  }
  if(form.id==='habit-form'){if(await mutate('/habits','POST',data,'Привычка добавлена'))closeModal();return;}
  if(form.id==='edit-habit-form'){
    const h=state.data.habits.find(h=>h.id===Number(data.hid));
    if(data.rule===(h.next_rule?.rule??h.rule))delete data.rule;
    if(await mutate('/habits/'+data.hid,'POST',data,'Изменения сохранены'))closeModal();return;
  }
  data.paused=form.elements.paused.checked;
  await mutate('/settings','POST',data,'Настройки сохранены');
});
document.addEventListener('keydown',event=>{
  if(!state.modal)return;
  if(event.key==='Escape')closeModal();
  if(event.key==='Tab'){
    const items=[...document.querySelectorAll('.modal button:not(:disabled),.modal input:not([type="hidden"]),.modal select')].filter(el=>el.offsetParent!==null);
    const first=items[0],last=items.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  }
});
document.addEventListener('click',event=>{if(event.target.classList.contains('modal-backdrop'))closeModal();});
function localDay() {
  if(!state.data)return '';
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:state.data.user.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const values=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return `${values.year}-${values.month}-${values.day}`;
}
function syncVisible() {
  if(!document.hidden&&state.data&&!state.busy&&!state.modal&&['today','chart'].includes(state.page)&&!newProfile())refresh().catch(()=>{});
}
document.addEventListener('visibilitychange',syncVisible);
setInterval(()=>{if(state.data&&localDay()!==state.data.today)syncVisible();},30000);
async function init() {
  const tg=window.Telegram?.WebApp;
  if(tg?.initData){tg.ready();tg.expand();tg.setHeaderColor('#f7f6f2');tg.setBackgroundColor('#f7f6f2');}
  try{await refresh();}catch(e){$('#app').innerHTML=`<div class="error-state"><span class="brand-mark">s</span><h1>Не удалось открыть Streaky</h1><p>${esc(e.message)}</p><a class="button primary" href="/">Попробовать ещё раз</a></div>`;}
}
init();
