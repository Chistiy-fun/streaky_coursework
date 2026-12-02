// Single-line lettering keeps the lit glass and the shadow on the same path.
const neonSign = (() => {
  const strokes = {
    A:"M1 13L5 1L9 13M2.6 8H7.4", B:"M1 13V1H5Q9 1 9 4Q9 7 5 7H1M5 7Q9 7 9 10Q9 13 5 13H1",
    C:"M9 3Q8 1 5 1Q1 1 1 7T5 13Q8 13 9 11", D:"M1 13V1H4Q9 1 9 7T4 13Z",
    E:"M9 1H1V13H9M1 7H7", F:"M1 13V1H9M1 7H7", G:"M9 3Q8 1 5 1Q1 1 1 7T5 13Q9 13 9 10V7H6",
    H:"M1 1V13M9 1V13M1 7H9", I:"M3 1H7M5 1V13M3 13H7", J:"M9 1V9Q9 13 5 13Q1 13 1 10",
    K:"M1 1V13M9 1L1 8M4 6L9 13", L:"M1 1V13H9", M:"M1 13V1L5 8L9 1V13",
    N:"M1 13V1L9 13V1", O:"M5 1Q1 1 1 5V9Q1 13 5 13T9 9V5Q9 1 5 1Z",
    P:"M1 13V1H5Q9 1 9 4.5T5 8H1", Q:"M5 1Q1 1 1 6V8Q1 13 5 13T9 8V6Q9 1 5 1ZM6 10L10 14",
    R:"M1 13V1H5Q9 1 9 4.5T5 8H1M5 8L9 13", S:"M9 3Q8 1 5 1Q1 1 1 4Q1 6 5 7T9 10Q9 13 5 13Q2 13 1 11",
    T:"M0 1H10M5 1V13", U:"M1 1V9Q1 13 5 13T9 9V1", V:"M1 1L5 13L9 1",
    W:"M0 1L2 13L5 6L8 13L10 1", X:"M1 1L9 13M9 1L1 13", Y:"M1 1L5 7L9 1M5 7V13",
    Z:"M1 1H9L1 13H9",
    Б:"M9 1H1V13H5Q9 13 9 9.5T5 6H1", Г:"M1 13V1H9", Д:"M0 15V12H10V15M1 12Q3 9 3 1H8V12",
    Ё:"M9 2H1V13H9M1 7H7M3 -1V-.6M7 -1V-.6", Ж:"M0 1L4 7L0 13M5 1V13M10 1L6 7L10 13M4 7H6",
    З:"M1 3Q2 1 5 1Q9 1 9 4Q9 7 5 7H4M5 7Q9 7 9 10Q9 13 5 13Q2 13 1 11",
    И:"M1 1V13L9 1V13", Й:"M1 2V13L9 2V13M3 -1Q5 1 7 -1", Л:"M0 13Q3 13 3 7V1H9V13",
    П:"M1 13V1H9V13", У:"M1 1L5.5 9M9 1L5 10Q4 13 1 13",
    Ф:"M5 0V14M5 3Q0 3 0 7T5 11Q10 11 10 7T5 3Z", Ц:"M1 1V12H8V1M8 12H10V15",
    Ч:"M1 1V5Q1 9 9 7M9 1V13", Ш:"M1 1V13H9V1M5 1V13", Щ:"M0 1V12H8V1M4 1V12M8 12H10V15",
    Ъ:"M0 1H3V13H6Q10 13 10 9.5T6 6H3", Ы:"M0 1V13H3Q6 13 6 9.5T3 6H0M9 1V13",
    Ь:"M1 1V13H5Q9 13 9 9.5T5 6H1", Э:"M1 3Q2 1 5 1Q9 1 9 7T5 13Q2 13 1 11M4 7H9",
    Ю:"M0 1V13M0 7H3M6.5 1Q3 1 3 6V8Q3 13 6.5 13T10 8V6Q10 1 6.5 1Z",
    Я:"M9 13V1H5Q1 1 1 4.5T5 8H9M5 8L1 13",
    0:"M5 1Q1 1 1 5V9Q1 13 5 13T9 9V5Q9 1 5 1Z",1:"M2 4L5 1V13M2 13H8",
    2:"M1 4Q1 1 5 1Q9 1 9 4Q9 6 6 8L1 13H9",3:"M1 1H9L5 6Q9 6 9 10Q9 13 5 13Q2 13 1 11",
    4:"M8 13V1L1 9H10",5:"M9 1H2L1 7Q3 6 5 6Q9 6 9 9.5T5 13Q2 13 1 11",
    6:"M8 2Q7 1 5 1Q1 1 1 8V9Q1 13 5 13T9 9Q9 6 5 6Q2 6 1 8",
    7:"M1 1H9L3 13",8:"M5 7Q1 7 1 4T5 1Q9 1 9 4T5 7Q1 7 1 10T5 13Q9 13 9 10T5 7",
    9:"M2 12Q3 13 5 13Q9 13 9 6V5Q9 1 5 1T1 5Q1 8 5 8Q8 8 9 6",
    "-":"M2 7H8",".":"M5 12.5V13","!":"M5 1V9M5 12.5V13","?":"M1 4Q1 1 5 1Q9 1 9 4Q9 6 6 7Q5 8 5 9M5 12.5V13"
  };
  const aliases = {А:"A",В:"B",Е:"E",К:"K",М:"M",Н:"H",О:"O",Р:"P",С:"C",Т:"T",Х:"X"};
  let serial=0;
  return function renderSign(value){
    if(!value) return "";
    const letters=Array.from(value.normalize("NFC").toUpperCase());
    const width=letters.length*13+6;
    const id="neon-tubes-"+(++serial);
    const glyphs=letters.map((letter,i)=>{
      if(letter===" ") return "";
      const path=strokes[aliases[letter]||letter];
      const x=i*13+4;
      return path?'<path transform="translate('+x+' 2)" d="'+path+'"/>'
        :'<text x="'+(x+5)+'" y="15" text-anchor="middle" font-size="13" fill="currentColor" stroke="none">'+esc(letter)+'</text>';
    }).join("");
    return '<svg class="tube-sign" viewBox="0 -3 '+width+' 24" width="'+width+'" height="24" role="img" aria-label="'+esc(value)+'" style="--tube-width:'+width*.23+'cqw">'
      +'<defs><g id="'+id+'">'+glyphs+'</g></defs>'
      +'<g fill="none" stroke-linecap="round" stroke-linejoin="round">'
      +'<use class="tube-shadow" href="#'+id+'" transform="translate(.4 1.1)"/>'
      +'<use class="tube-clips" href="#'+id+'"/><use class="tube-glass" href="#'+id+'"/><use class="tube-core" href="#'+id+'"/></g></svg>';
  };
})();
