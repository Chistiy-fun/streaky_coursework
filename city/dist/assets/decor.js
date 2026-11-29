"use strict";

const decorSlots={
  desk:{name:"Стол",xp:20},
  lamp:{name:"Лампа",xp:50},
  window:{name:"Окно",xp:100}
};
const decorItems=[
  {id:"radio",slot:"desk",name:"Радио с пирса",zone:1},
  {id:"record",slot:"desk",name:"Винил после полуночи"},
  {id:"amber",slot:"lamp",name:"Мотельный янтарь",zone:0},
  {id:"mint",slot:"lamp",name:"Мятный неон"},
  {id:"violet",slot:"window",name:"Полночные стёкла",zone:2},
  {id:"sunset",slot:"window",name:"Персиковый закат"}
];
let decorSlot="desk";
let decorFocus="";

function earnedChapterDecor(){
  return new Set(finishedChapters().map(chapter=>state.chapterDecor?.[chapter.id]).filter(Boolean));
}
function decorAvailable(item, prizes){
  return decorGranted(item) || (item.zone===undefined?prizes.has(item.id):hasPostcard(item.zone));
}
function decorGranted(item){return activeGrants().decor?.includes(item.id);}
function decorSlotAvailable(slot){
  return state.xp>=decorSlots[slot].xp || decorItems.some(item=>item.slot===slot && decorGranted(item));
}
function decorSource(item){
  return item.zone===undefined?"Награда за главу":"Контракт «"+districts[item.zone].contract+"»";
}
function activeDecor(index, slot, prizes){
  return decorItems.find(item=>item.slot===slot && item.id===state.roomDecor?.[index]?.[slot] &&
    (state.xp>=decorSlots[slot].xp || decorGranted(item)) && decorAvailable(item,prizes));
}
function sceneDecor(index, prizes){
  return ["lamp","window"].map(slot=>{
    const item=activeDecor(index,slot,prizes);
    return item?'<span class="room-prop prop-'+slot+' decor-'+item.id+'" role="img" aria-label="'+item.name+'"></span>':"";
  }).join("");
}
function deskArtwork(index, item){
  return item?'assets/room-'+index+'-desk-'+item.id+'.webp':null;
}
function decorCard(item, action, attrs, available=true, selected=false){
  const swatch=item?'<span class="decor-sample decor-'+item.id+'" aria-hidden="true"></span>':'<span class="decor-sample" aria-hidden="true">∅</span>';
  return button(swatch+'<span><strong>'+(item?.name??"Как было")+'</strong>'+
    (item?'<small>'+decorSource(item)+'</small>':"")+'</span>',action,"plain decor-choice",
    attrs+' aria-pressed="'+selected+'" '+(available?"":"disabled"));
}
function pendingDecorChapter(){
  return finishedChapters().find(chapter=>!state.chapterDecor?.[chapter.id]);
}
function availableChapterDecor(){
  const earned=earnedChapterDecor();
  return decorItems.filter(item=>item.zone===undefined&&!earned.has(item.id));
}
function chapterRewardButton(){
  return pendingDecorChapter() && availableChapterDecor().length
    ?button("Выбрать награду главы","decor-rewards","alt"):"";
}
function decorEditor(index){
  const prizes=earnedChapterDecor();
  const slot=decorSlots[decorSlot];
  const unlocked=decorSlotAvailable(decorSlot);
  const selected=activeDecor(index,decorSlot,prizes);
  const tabs=Object.entries(decorSlots).map(([key,config])=>button(config.name,"decor-zone","plain",
    'data-decor-zone="'+key+'" aria-pressed="'+(key===decorSlot)+'"')).join("");
  const options=decorItems.filter(item=>item.slot===decorSlot).map(item=>
    decorCard(item,"equip-decor",'data-decor="'+item.id+'"',
      (state.xp>=slot.xp || decorGranted(item))&&decorAvailable(item,prizes),selected?.id===item.id)).join("");
  return '<section class="panel room-editor decor-editor"><h2>Декор комнаты</h2>'+
    '<div class="button-row decor-zones" role="group" aria-label="Зона декора">'+tabs+'</div>'+
    (unlocked?"":'<p class="small spaced">Откроется при '+slot.xp+' XP.</p>')+
    '<div class="decor-options">'+decorCard(null,"equip-decor",'data-decor=""',unlocked,!selected)+options+'</div>'+
    chapterRewardButton()+'</section>';
}
function showDecorRewards(){
  const chapter=pendingDecorChapter();
  const options=availableChapterDecor();
  if(!chapter || !options.length) return;
  modal("Награда за главу",'<p>«'+esc(chapter.title)+'» завершена. Выбери один предмет для базы.</p>'+
    '<div class="decor-options">'+options.map(item=>decorCard(item,"choose-decor-prize",
      'data-decor="'+item.id+'" data-chapter="'+esc(chapter.id)+'"')).join("")+'</div>');
}
function chooseDecorPrize(id, chapterId){
  const chapter=pendingDecorChapter();
  const item=availableChapterDecor().find(option=>option.id===id);
  if(!item || !chapter || chapter.id!==chapterId) return;
  state.chapterDecor={...state.chapterDecor,[chapter.id]:item.id};
  persist();
  dismiss();
  go("base");
  focusDecor(item.slot);
  notify("В коллекции · "+item.name);
}
function focusDecor(slot){
  if(!hasOwn(decorSlots,slot)) return;
  decorSlot=slot;
  decorFocus=slot;
  wallCloseup=false;
  render();
  el('[data-decor-zone="'+slot+'"]')?.focus({preventScroll:true});
}
function equipDecor(id){
  const room=basePreview??currentBase();
  if(room>baseLevel() || !decorSlotAvailable(decorSlot)) return;
  const item=decorItems.find(option=>option.id===id && option.slot===decorSlot);
  if(id && (!item || !decorAvailable(item,earnedChapterDecor()) ||
    state.xp<decorSlots[decorSlot].xp && !decorGranted(item))) return;
  state.roomDecor??={};
  state.roomDecor[room]={...state.roomDecor[room],[decorSlot]:id};
  decorFocus=decorSlot;
  wallCloseup=false;
  persist();
  render();
  el('[data-action="equip-decor"][data-decor="'+id+'"]')?.focus({preventScroll:true});
}
