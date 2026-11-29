"use strict";

const cinemaStages=[
  ["Закрытая касса","На дверях фанера. У этого места явно были планы получше."],
  ["Идёт ремонт","Сняли доски с дверей и расклеили первые афиши. Соседи уже спрашивают про билеты."],
  ["Время зажечь вывеску","Фасад готов. Дай кинотеатру имя и выбери цвет огней."],
  ["Премьера","Двери открыты. Афиши твоих завершённых глав уже в фойе."]
];
const marqueeColors={gold:["Янтарь","#ffd48e"],rose:["Малина","#ff94bb"],mint:["Мята","#86eede"]};

function finishedChapters(){
  const pastTasks=state.tasks.filter(task=>task.kind==="main" && task.archived);
  const campaigns=[...state.archive].reverse().map((record,i)=>({
    task:record.id?pastTasks.find(task=>task.id===record.id):pastTasks[i],
    ...record
  }));
  const active=currentMain();
  if(active) campaigns.push({task:active,title:active.title,count:state.mainCount,target:state.target});
  return campaigns.filter(c=>c.count>=c.target).map((c,i)=>{
    const events=c.task?state.history.filter(e=>e.id===c.task.id):[];
    return {id:"chapter-"+(c.task?.id??("archive-"+i)),number:i+1,title:c.title,count:c.count,
      start:c.task?.activeFrom??events[0]?.day,end:lastItem(events)?.day,project:c.task?.project};
  });
}
function chapterDates(chapter){
  return [chapter.start,chapter.end].filter(Number.isInteger).map(dateLabel).join(" — ");
}
function chapterArt(chapter, format="full"){
  const image=chapter.number===1?"city":chapter.project==="cinema"?"cinema-3":"district-"+((chapter.number-1)%4);
  const label="Глава "+String(chapter.number).padStart(2,"0");
  const start='<span class="chapter-art" style="--poster-art:url(/assets/'+image+'.webp?v=original-1)"';
  if(format==="preview") return start+' aria-hidden="true"></span>';
  if(format==="wall"){
    return start+' role="img" aria-label="'+esc(label+": "+chapter.title)+'"><span class="chapter-type"><small>'+label+'</small><b>'+esc(chapter.title)+'</b></span></span>';
  }
  return start+'><span class="chapter-imprint">Сан-Эстеро</span><span class="chapter-type"><small>'+label+'</small><b>'+esc(chapter.title)+'</b><small>'+chapter.count+' из '+chapter.count+' · '+esc(chapterDates(chapter))+'</small></span></span>';
}
function posterCatalog(){
  return wallPrints.concat(finishedChapters().map(chapter=>({
    id:chapter.id,name:chapter.title,image:"city",xp:0,chapter
  })));
}
function cinemaProgress(){
  const chapters=finishedChapters();
  if(!chapters.length) return null;
  const completed=chapters.find(c=>c.project==="cinema");
  const task=currentMain();
  const inProgress=task?.project==="cinema";
  const stage=completed?3:inProgress?Math.min(3,Math.floor(state.mainCount*3/state.target)):0;
  const color=hasOwn(marqueeColors,state.cinema?.color)?state.cinema.color:"gold";
  return {stage,started:Boolean(completed||inProgress),name:state.cinema?.name||"Ривьера",color};
}
function cinemaFacade(cinema,previous=null){
  const stage=cinema.stage;
  const transition=Number.isInteger(previous)&&previous<stage;
  const old=transition?'<img class="cinema-before" alt="" src="assets/cinema-'+previous+'.webp?v=original-1">':"";
  const letters=Array.from(cinema.name).length;
  const sign=stage>=2?'<span class="cinema-lettering" style="--letters:'+letters+';--marquee:'+marqueeColors[cinema.color][1]+'">'+esc(cinema.name)+'</span>':"";
  return '<div class="cinema-facade'+(transition?' renovation':'')+'"><img src="assets/cinema-'+stage+'.webp?v=original-1" alt="'+cinemaStages[stage][0]+' на набережной">'+old+sign+'</div>';
}
function cinemaCard(){
  const cinema=cinemaProgress();
  if(!cinema) return "";
  return '<section class="panel cinema-card">'+cinemaFacade(cinema)+'<div class="cinema-copy"><p class="meta">Кинотеатр на набережной</p><h2>'+esc(cinema.stage>=2?cinema.name:cinemaStages[cinema.stage][0])+'</h2><p class="small">'+(cinema.started?cinemaStages[cinema.stage][1]:"Здесь можно восстановить старый кинотеатр за следующую главную миссию.")+'</p>'+button(cinema.stage===3?"Войти в фойе":"Осмотреть кинотеатр","cinema","alt")+'</div></section>';
}
function cinemaPin(){
  const cinema=cinemaProgress();
  if(!cinema) return "";
  return '<button class="pin cinema-pin is-open" style="--x:72%;--y:39%" data-action="cinema" aria-label="Кинотеатр на набережной"><span class="pin-symbol">▤</span><span class="pin-label">Кинотеатр</span></button>';
}
function showCinema(previous=null){
  const cinema=cinemaProgress();
  if(!cinema) return;
  const {stage,started}=cinema;
  let controls="";
  if(!started){
    if(currentMain() && state.mainCount<state.target){
      controls=button("Привязать к моей цели","adopt-cinema","");
    }else controls=button("Начать новую главу","new","","data-kind=main");
  }
  if(started && stage<3) controls+=button("К моей миссии","today","alt");
  if(stage>=2) controls+=button("Оформить вывеску","marquee","alt");
  const chapter=currentMain();
  const progress=started && stage<3 && chapter?'<div class="spaced"><div class="line"><strong>'+esc(chapter.title)+'</strong><span>'+state.mainCount+' / '+state.target+'</span></div>'+meter(state.mainCount,state.target)+'</div>':"";
  const foyer=stage===3?'<section class="cinema-foyer"><h3>Афиши в фойе</h3><div class="foyer-reel">'+finishedChapters().map(c=>'<button class="foyer-poster" data-action="chapter-poster" data-id="'+esc(c.id)+'" aria-label="Открыть афишу «'+esc(c.title)+'»">'+chapterArt(c)+'</button>').join("")+'</div></section>':"";
  modal(stage>=2?cinema.name:"Кинотеатр на набережной",cinemaFacade(cinema,previous)+'<div class="spaced"><p class="meta">'+cinemaStages[stage][0]+'</p><p>'+cinemaStages[stage][1]+'</p></div>'+progress+'<div class="button-row spaced">'+controls+'</div>'+foyer,{temporary:previous!==null});
}
function marqueeEditor(){
  const cinema=cinemaProgress();
  if(!cinema || cinema.stage<2) return;
  const choices=Object.entries(marqueeColors).map(([key,[label]])=>'<label><input type="radio" name="color" value="'+key+'" '+(cinema.color===key?'checked':'')+'>'+label+'</label>').join("");
  modal("Вывеска кинотеатра",cinemaFacade(cinema)+'<form id="marquee-form"><label class="field">Название<input name="name" maxlength="22" required value="'+esc(cinema.name)+'"></label><fieldset><legend>Цвет огней</legend><div class="marquee-swatches">'+choices+'</div></fieldset><button class="btn" type="submit">Зажечь вывеску</button></form>');
}
function previewMarquee(form){
  const sign=el("#dialog .cinema-lettering");
  if(!sign) return;
  sign.textContent=form.elements.name.value.trim()||"Ривьера";
  sign.style.setProperty("--letters",String(Array.from(sign.textContent).length));
  sign.style.setProperty("--marquee",marqueeColors[form.elements.color.value][1]);
}
function saveMarquee(event){
  event.preventDefault();
  const cinema=cinemaProgress();
  const form=event.target;
  const name=form.elements.name.value.trim().slice(0,22);
  const color=form.elements.color.value;
  if(!cinema || cinema.stage<2 || !hasOwn(marqueeColors,color)) return;
  if(!name){form.elements.name.focus();return;}
  state.cinema={name,color};
  persist();render();showCinema();
}
function finale(chapter,celebrate=false,extra=""){
  if(!chapter) return;
  const first=chapter.number===1;
  const premiere=chapter.project==="cinema";
  const panel=first?'<div class="finale-panorama"><img src="assets/city.webp?v=original-1" alt="Весь Сан-Эстеро"><span>Сан-Эстеро</span><b>4 / 4 района открыты</b></div>'
    :premiere?cinemaFacade(cinemaProgress(),celebrate?2:null):"";
  const next=first?"Теперь на набережной доступен городской проект.":premiere?"Первый сеанс открыт. Твои афиши уже в фойе.":"Ещё одна премьера в Сан-Эстеро.";
  const latest=lastItem(finishedChapters())?.id===chapter.id;
  const canStart=latest && (!currentMain() || state.mainCount>=state.target);
  modal(celebrate?(first?"Ключи от города":premiere?"Большая премьера":"Глава завершена"):"Афиша главы "+chapter.number,
    '<div class="chapter-finale '+(celebrate?"celebrate":"")+'">'+(celebrate?panel:"")+'<div class="finale-ticket">'+chapterArt(chapter)+'</div></div><p class="chapter-title spaced"><strong>'+esc(chapter.title)+'</strong></p><p class="small">'+(celebrate?next+" ":"")+'Афишу можно повесить на базе.</p>'+extra
    +'<div class="button-row spaced">'+chapterRewardButton()+(canStart?button("Начать новую главу","new","","data-kind=main"):"")+button("Вернуться в город","city","alt")+(cinemaProgress()?.stage===3?button("В фойе","cinema","alt"):"")+button("На базу","base","plain")+'</div>',{temporary:celebrate});
}
function fastForwardDemo(){
  const task=currentMain();
  if(mode!=="demo" || !task || !task.days.length || state.mainCount>=state.target) return;
  while(state.mainCount<state.target-1){
    while(completion(task)||!task.days.includes(dayDate(state.day).getUTCDay())) state.day++;
    recordCompletion(task);
    state.day++;
  }
  while(completion(task)||!task.days.includes(dayDate(state.day).getUTCDay())) state.day++;
  changeProgress();collectUnlocks();persist();dismiss();go("today");playNextUnlock();
  notify("Остался один шаг. Отметь главную миссию.");
}
