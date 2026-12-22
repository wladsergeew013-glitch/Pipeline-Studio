/* Offline Russian proofreading. The document and its editable markup stay untouched. */
const StudioProofreading=(()=>{
 const normalize=s=>s.toLowerCase().replaceAll('ё','е');
 const supported=()=>!!(globalThis.CSS?.highlights&&globalThis.Highlight&&globalThis.DecompressionStream);
 const storage='pipeline-studio:ru-words';
 // Keep the edit separate from the highlighted text. A blue underline on
 // "где" inserts a comma before the space, leaving the styled word intact.
 const edits=new WeakMap();
 const colors=['studio-spelling','studio-typography'];
 let dictionary,loading,activeRoot=null,observers=[];
 const scopes=[
  ['nodes','.node-label,.block-extra-field,.table-title,.cell-text'],
  ['edges','text.edge-label'],
  ['modal-root','.draft-input,.editable-cell']
 ];

 // This edition of ru_RU uses single-character flags and one suffix per stem.
 // Index suffixes in reverse to avoid expanding millions of inflected forms.
 async function load(){
  const bytes=Uint8Array.from(atob(STUDIO_RU_DICTIONARY),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const [aff,dic]=(await new Response(stream).text()).split('\0');
  const stems=new Map(),suffixes=new Map(),cache=new Map();
  let longest=0;
  for(const line of aff.split(/\r?\n/)){
   const [kind,flag,strip,add,condition]=line.trim().split(/\s+/);
   if(kind!=='SFX'||!condition)continue;
   const ending=add==='0'?'':normalize(add);
   longest=Math.max(longest,ending.length);
   if(!suffixes.has(ending))suffixes.set(ending,[]);
   suffixes.get(ending).push({flag,strip:strip==='0'?'':normalize(strip),test:new RegExp(normalize(condition)+'$')});
  }
  for(const line of dic.split(/\r?\n/).slice(1)){
   if(!line)continue;
   const [stem,flags='']=line.split('/'),word=normalize(stem);
   stems.set(word,(stems.get(word)||'')+flags);
  }
  function lookup(word){
   if(stems.has(word))return true;
   for(let size=0;size<=Math.min(longest,word.length);size++){
    const end=word.length-size,rules=suffixes.get(word.slice(end));
    if(!rules)continue;
    const base=word.slice(0,end);
    for(const rule of rules){
     const root=base+rule.strip;
     if(stems.get(root)?.includes(rule.flag)&&rule.test.test(root))return true;
    }
   }
   return false;
  }
  return word=>{
   if(!cache.has(word)){
    if(cache.size>=20000)cache.clear();
    cache.set(word,lookup(word));
   }
   return cache.get(word);
  };
 }

 const validWord=word=>typeof word==='string'&&/^[а-яё]{1,64}$/i.test(word);
 const wordMap=words=>new Map(words.filter(validWord).map(word=>[normalize(word),word]));
 const bundled=wordMap(STUDIO_SHARED_WORDS);
 let shared=new Map(bundled),personal=new Map();
 // Only keep local changes to the common list so updates can add new terms.
 try{
  const saved=JSON.parse(localStorage.getItem(storage)||'{}');
  personal=wordMap(saved.local||[]);
  for(const key of saved.removed||[])shared.delete(key);
  for(const [k,v] of wordMap(saved.added||[]))shared.set(k,v);
 }catch{}
 function persist(){
  refresh();
  try{
   localStorage.setItem(storage,JSON.stringify({
    local:[...personal.values()],
    added:[...shared].filter(([k,v])=>bundled.get(k)!==v).map(([,v])=>v),
    removed:[...bundled.keys()].filter(k=>!shared.has(k))
   }));
   return true;
  }catch{toast('Словарь доступен только до закрытия окна.');return false}
 }
 function issues(text,emit){
  // Keep the original offsets while excluding addresses, paths and identifiers.
  text=text.replace(/(?:https?:\/\/|www\.|[\wа-яё.+-]{1,64}@|[a-z]:\\|(?<![\p{L}\d])\/(?=\S))\S*/giu,s=>'\ufffc'.repeat(s.length));
  const consumed=new Set();
  let last;
  for(const m of text.matchAll(/[\p{L}\d_]+/gu)){
   const s=m[0],word=normalize(s);
   if(last&&word===last.word&&/^[а-я]+$/.test(word)&&/^[ \t\u00a0]+$/.test(text.slice(last.end,m.index))){
    consumed.add(last.end);
    emit(1,m.index,s.length,{kind:'repeat',from:last.end,to:m.index+s.length,replacement:'',action:'Убрать повтор'});
   }else if(/^[а-я]{2,64}$/.test(word)&&!(s.length<=6&&s===s.toUpperCase())&&!personal.has(word)&&!shared.has(word)&&!StudioTerms.known(s)&&!dictionary(word))
    emit(0,m.index,s.length);
   last={word,end:m.index+s.length};
  }
  // Only flag explicit subordinate clauses. Do not infer a comma from
  // every instance of "что", "как" or "и".
  for(const pattern of [
   /(?:^|[^а-яё])если[ \t]+[а-яё][^,;:.!?\n]{1,160}?(?<![аиеяуы]ть|[ \t])([ \t]+то)(?=[ \t]+(?!(?:же|есть)(?:\s|$))[а-яё])/giu,
   /(?:^|[^а-яё])(?:там|везде)([ \t]+где)(?=[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:тот|те|тем|тех)([ \t]+кто)(?=[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:о том|в том|с тем)([ \t]+что)(?=[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:заявк[аиу]|инициатив[ау]|документ[ыа]?|анкет[ауы]|схем[ау]|сотрудник[аи]?|проект[ыа]?)([ \t]+котор(?:ый|ая|ые|ую|ого|ых|ому|ым|ыми|ой))(?=[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:проверьте|проверить|убедитесь|убедиться|сообщите|укажите|подтвердите|напишите|считаю|считаем|известно|важно|необходимо|нужно)([ \t]+чтобы)(?=[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:убедитесь|убедиться|подтвердите|считаю|считаем|известно|уведомляем|сообщаем|сообщите|оказалось|полагаю|проверьте|обратите внимание)([ \t]+что)(?=[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:узнайте|уточните|проверьте|сообщите|укажите|выясните|уточнить|выяснить|проверить)([ \t]+(?:кто|когда|где|почему|куда|откуда))(?=[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:узнайте|уточните|проверьте|сообщите|выясните|проверить|уточнить|выяснить)([ \t]+(?:есть|можно|нужно|требуется|будет|готов[аы]?))(?=[ \t]+ли[ \t]+[а-яё])/giu,
   /(?:^|[^а-яё])(?:сообщите|напишите|позвоните|обратитесь|предупредите)([ \t]+если)(?=[ \t]+[а-яё])/giu
  ])for(const m of text.matchAll(pattern)){
   const from=m.index+m[0].length-m[1].length;
   if(consumed.has(from))continue;
   consumed.add(from);
   const word=m[1].trim();
   emit(1,from,m[1].length,{kind:'comma',from,to:from+m[1].length-word.length-1,replacement:',',action:'Поставить запятую перед «'+word+'»'});
  }
  for(const m of text.matchAll(/(?<=[а-яё])[ \t]+[,;:!?]/gi)){
   emit(1,m.index,m[0].length,{kind:'space',from:m.index,to:m.index+m[0].length-1,replacement:'',action:'Убрать пробел перед знаком'});
  }
  for(const m of text.matchAll(/(?<=[а-яёА-ЯЁ])[,;:!?](?=[а-яёА-ЯЁ])|(?<=[а-яё]{2})\.(?=[А-ЯЁ][а-яё])/g)){
   emit(1,m.index,1,{kind:'space',from:m.index+1,to:m.index+1,replacement:' ',action:'Добавить пробел после знака'});
  }
  for(const m of text.matchAll(/(?<=[а-яё,;:!?]) {2,}(?=[а-яё])/gi)){
   if(consumed.has(m.index))continue;
   emit(1,m.index,m[0].length,{kind:'space',from:m.index+1,to:m.index+m[0].length,replacement:'',action:'Оставить один пробел'});
  }
 }

 // Join inline runs before checking a word. Translate offsets back to the
 // original text nodes, including soft hyphens added for Russian wrapping.
 function textSpans(element){
  const nodes=[];
  let text='';
  function visit(el){
   if(el.nodeType===3){
    nodes.push({start:text.length,node:el});
    text+=el.data;
    return;
   }
   if(el.nodeType!==1)return;
   const line=el!==element&&el.matches('div,p,br,li,tspan[x]');
   if(line)text+='\n';
   for(const child of el.childNodes)visit(child);
   if(line)text+='\n';
  }
  visit(element);
  const breaks=[];
  text=text.replace(/[\u00ad\u200b]/g,(_,i)=>{breaks.push(i-breaks.length);return ''});
  let part=0;
  function point(index,end){
   let offset=index;
   for(const b of breaks){if(b>index||(end&&b===index))break;offset++}
   while(part>0&&nodes[part].start>=offset)part--;
   while(part+1<nodes.length&&nodes[part+1].start<offset+(end?0:1))part++;
   return [nodes[part].node,offset-nodes[part].start];
  }
  function span(start,end){
   const range=new Range();
   range.setStart(...point(start,false));
   if(start===end)range.collapse(true);
   else range.setEnd(...point(end,true));
   return range;
  }
  return {text,span};
 }
 function scan(element,marks){
  const {text,span}=textSpans(element);
  issues(text,(kind,start,length,edit)=>{
   const range=span(start,start+length);
   if(edit)edits.set(range,{...edit,range:span(edit.from,edit.to)});
   else edits.set(range,{kind:'spelling',spellingChange(replacement){
    // Touch only the changed letters. Keep adjacent links, emphasis and
    // the original case of the unchanged parts of a formatted word.
    const word=text.slice(start,start+length);
    let a=0,b=length,c=replacement.length;
    while(a<b&&a<c&&word[a]===replacement[a])a++;
    while(b>a&&c>a&&word[b-1]===replacement[c-1]){b--;c--}
    // At either end, replace one adjacent letter too so the inserted
    // letter remains inside the word's link and formatting span.
    if(a===b){
     if(a>0)a--;
     else{b++;c++}
    }
    return {range:span(start+a,start+b),replacement:replacement.slice(a,c)};
   }});
   marks[kind].add(range);
  });
 }
 // Chromium does not draw custom underlines on SVG text. Keep the waves in
 // a separate non-interactive layer so the connection geometry is unchanged.
 function edgeWaves(root){
  const svg=name=>document.createElementNS(root.namespaceURI,name);
  const layer=svg('svg');
  layer.setAttribute('class','proof-waves');
  layer.setAttribute('aria-hidden','true');
  root.after(layer);
  function draw(marks){
   const paths=[];
   marks.forEach((set,k)=>{
    for(const range of set){
     const label=range.startContainer.parentElement.closest('text.edge-label');
     if(!label)continue;
     const before=new Range();
     before.selectNodeContents(label);
     before.setEnd(range.startContainer,range.startOffset);
     const start=before.toString().length,end=start+range.toString().length-1;
     if(end<start||end>=label.getNumberOfChars())continue;
     const a=label.getStartPositionOfChar(start),b=label.getEndPositionOfChar(end);
     const path=svg('path'),width=Math.max(5,b.x-a.x);
     let d='M'+a.x+' '+(a.y+3);
     const n=Math.max(1,Math.min(2000,Math.round(width/6))),step=width/n/4;
     for(let i=0;i<n;i++)d+='q'+step+' -2 '+(2*step)+' 0t'+(2*step)+' 0';
     path.setAttribute('d',d);
     path.setAttribute('transform',label.getAttribute('transform')||'');
     path.setAttribute('stroke',k?'#145cff':'#dc2236');
     paths.push(path);
    }
   });
   layer.replaceChildren(...paths);
  }
  return {draw,clear:()=>layer.replaceChildren(),close:()=>layer.remove()};
 }
 function watch(root,selector){
  let timer;
  const waves=root.id==='edges'?edgeWaves(root):null;
  // Dots make otherwise invisible duplicate spaces readable at any canvas
  // zoom. Keep them out of the editable text, clipboard and document model.
  const gaps=root.id==='nodes'?document.createElement('div'):null;
  if(gaps){
   gaps.className='proof-spaces';gaps.setAttribute('aria-hidden','true');
   root.after(gaps);
  }
  // Selecting a block replaces its markup. Keep highlights on all the
  // untouched blocks, including the hundreds of cells in a large table.
  const surfaces=new Map(),dirty=new Set();
  function invalidate(records){
   for(const {target} of records){
    const el=target.nodeType===1?target:target.parentElement;
    const field=el?.closest(selector);
    if(field)dirty.add(field);
   }
  }
  function check(){
   clearTimeout(timer);timer=null;
   invalidate(observer.takeRecords());
   if(!dictionary)return;
   const highlights=colors.map(name=>CSS.highlights.get(name));
   const fields=new Set(root.querySelectorAll(selector));
   for(const [el,marks] of surfaces){
    if(fields.has(el)&&!dirty.has(el))continue;
    marks.forEach((set,k)=>{for(const r of set)highlights[k].delete(r)});
    surfaces.delete(el);
   }
   dirty.clear();
   for(const el of fields){
    if(surfaces.has(el))continue;
    const marks=colors.map(()=>new Set());
    scan(el,marks);
    marks.forEach((set,k)=>{for(const r of set)highlights[k].add(r)});
    surfaces.set(el,marks);
   }
   if(waves)waves.draw(colors.map((_,k)=>Array.from(surfaces.values()).flatMap(m=>[...m[k]])));
   if(gaps){
    const dots=[],origin=root.getBoundingClientRect(),z=S.view.z;
    for(const marks of surfaces.values())for(const range of marks[1]){
     const text=range.toString();
     if(!/^ {2,}$/.test(text))continue;
     for(const r of range.getClientRects()){
      if(!r.width||!r.height)continue;
      const dot=document.createElement('i');
      const count=Math.min(text.length,Math.max(1,Math.round(r.width/(r.height*.24))));
      dot.style.cssText='left:'+(r.left-origin.left)/z+'px;top:'+(r.top-origin.top)/z+'px;width:'+r.width/z+'px;height:'+r.height/z+'px;background-size:'+100/count+'% 100%';
      dots.push(dot);
     }
    }
    gaps.replaceChildren(...dots);
    updateCount();
   }
  }
  function schedule(records){
   if(records)invalidate(records);
   else for(const el of surfaces.keys())dirty.add(el); // Dictionary changed.
   waves?.clear();gaps?.replaceChildren();clearTimeout(timer);timer=setTimeout(check,140);
  }
  const observer=new MutationObserver(schedule);
  observer.observe(root,{childList:true,characterData:true,subtree:true});
  if(dictionary)schedule();
  return {
   id:root.id,schedule,
   flush(){
    const records=observer.takeRecords();
    if(timer||records.length){invalidate(records);check()}
   },
   close(){clearTimeout(timer);observer.disconnect();waves?.close();gaps?.remove()}
  };
 }
 function refresh(){for(const item of observers)item.schedule()}
 function enable(on){
  const root=on&&supported()?document.getElementById('nodes'):null;
  if(review&&(root!==activeRoot||review.pageId!==page()?.id))closeReview();
  if(root===activeRoot)return;
  for(const item of observers)item.close();
  observers=[];activeRoot=root;
  stopHover?.();
  stopHover=root?watchHover():null;
  for(const color of colors){
   if(root)CSS.highlights.set(color,new Highlight());
   else CSS.highlights.delete(color);
  }
  if(!root)return;
  for(const [id,selector] of scopes)observers.push(watch(document.getElementById(id),selector));
  if(!loading)loading=load().then(check=>{dictionary=check;refresh()}).catch(()=>{
   loading=null;enable(false);
   toast('Не удалось открыть русский словарь. Выключите и снова включите проверку.');
  });
 }
 // A single, dictionary-verified edit. Prefer removing an accidental
 // duplicate, then transposition, deletion, substitution and insertion.
 function suggest(word){
  const key=normalize(word),letters='оеаинтсрвлкмдпуяызьбгчйхжшюцщэфъ';
  const known=s=>personal.has(s)||shared.has(s)||dictionary(s);
  function* candidates(){
   for(let i=1;i<key.length;i++)if(key[i]===key[i-1])yield key.slice(0,i)+key.slice(i+1);
   for(let i=1;i<key.length;i++)yield key.slice(0,i-1)+key[i]+key[i-1]+key.slice(i+1);
   for(let i=0;i<key.length;i++)yield key.slice(0,i)+key.slice(i+1);
   for(const c of letters)for(let i=0;i<key.length;i++)yield key.slice(0,i)+c+key.slice(i+1);
   for(const c of letters)for(let i=0;i<=key.length;i++)yield key.slice(0,i)+c+key.slice(i);
  }
  if(key.length<3||(/[А-ЯЁ]/.test(word.slice(1))&&/[а-яё]/.test(word)))return '';
  for(const candidate of candidates()){
   if(candidate===key||!known(candidate))continue;
   const s=personal.get(candidate)||shared.get(candidate)||candidate;
   if(word===word.toUpperCase())return s.toUpperCase();
   return word[0]===word[0].toUpperCase()?s[0].toUpperCase()+s.slice(1):s;
  }
  return '';
 }

 // Capture the exact occurrence before selecting a block redraws the canvas.
 function correction({range,replacement}){
  const word=range.toString();
  const surface=range.startContainer.parentElement?.closest('.draft-input,.editable-cell,.cell-text,.node-label,.block-extra-field,.table-title,text.edge-label');
  if(!surface||(!word&&!replacement))return null;
  if(surface.isContentEditable)return ()=>{
   if(!surface.isConnected||range.toString()!==word)return;
   surface.focus({preventScroll:true});
   const options={bubbles:true,inputType:'insertReplacementText',data:replacement};
   if(!surface.dispatchEvent(new InputEvent('beforeinput',{...options,cancelable:true})))return;
   const selection=getSelection();
   selection.removeAllRanges();selection.addRange(range);
   range.deleteContents();
   if(replacement){
    const text=document.createTextNode(replacement);
    range.insertNode(text);selection.collapse(text,replacement.length);
   }else selection.collapse(range.startContainer,range.startOffset);
   surface.dispatchEvent(new InputEvent('input',options));
  };
  const obj=protectedTarget(surface);
  if(!obj||obj.editLocked||obj.phantomOf||S.readOnly)return null;
  const edge=surface.matches('text.edge-label'),td=surface.closest('[data-table-cell]');
  if((edge&&page().buses.some(b=>b.id===obj.bus&&b.editLocked))||(td&&obj.summaryRows))return null;
  const [row,col]=td?.dataset.tableCell.split(',').map(Number)||[];
  const field=td?obj.table?.cells[row]?.[col]:surface.matches('.block-extra-field')?obj.textFields?.find(f=>f.id===surface.dataset.blockField):obj;
  const key=edge?'label':td?'text':'title',before=field?.[key];
  if(!before)return null;
  const prefix=new Range();
  prefix.selectNodeContents(surface);prefix.setEnd(range.startContainer,range.startOffset);
  const omit=/[\n\r\u00ad\u200b]/g;
  const visible=prefix.toString().replace(omit,'');
  let offset=0,seen=0;
  while(offset<before.length&&seen<visible.length){
   if(!/[\n\r\u00ad\u200b]/.test(before[offset]))seen++;
   offset++;
  }
  while(/[\r\n]/.test(before[offset]||''))offset++;
  const plain=word.replace(omit,'');
  if(before.slice(0,offset).replace(omit,'')!==visible||!before.startsWith(plain,offset))return null;
  const end=offset+plain.length,delta=replacement.length-plain.length;
  const value=before.slice(0,offset)+replacement+before.slice(end);
  const links=edge?[]:readTextLinks(before,field.html);
  for(const link of links){
   if(link.end<=offset)continue;
   if(link.start>=end)link.start+=delta;
   // Do not silently detach a material when removing a linked repetition.
   else if(link.start>offset||link.end<end||link.start===offset&&link.end===end&&!replacement)return null;
   link.end+=delta;
  }
  return ()=>{
   if(field[key]!==before||obj.editLocked||S.readOnly||!(edge?page().edges:page().nodes).includes(obj))return;
   const styles=characterStyles(before,edge?field.labelRuns:blockTextRuns({...field,title:before}));
   const style=plain?styles[offset]:styles[offset-1];
   styles.splice(offset,plain.length,...Array(replacement.length).fill(style));
   const runs=styleRanges(styles);
   change(()=>{
    if(edge){setEdgeLabelText(field,value);field.labelRuns=runs;return}
    field[key]=value;
    field.html=formattedText(value,links,runs);
    if(td)obj.h=C.tableMetrics(obj).total;
    else field.styleRuns=runs;
   });
  };
 }
 const categories={spelling:'Орфография',comma:'Пунктуация',repeat:'Повтор слова',space:'Пробелы'};
 function proposal(range){
  const edit=edits.get(range);
  if(!edit||!range.startContainer.isConnected)return;
  const word=range.toString().replace(/[\u00ad\u200b]/g,'').trim();
  const spelling=edit.kind==='spelling';
  if(spelling&&!validWord(word))return;
  const action=spelling?suggest(word):edit.action;
  const fix=spelling&&action?edit.spellingChange(action):edit;
  return {word,spelling,category:categories[edit.kind],action,apply:action?correction(fix):null};
 }
 function issueAt(e){
  if(!activeRoot)return;
  const owner=e.target.closest('.draft-input,.editable-cell,[data-node],text.edge-label');
  if(!owner)return;
  for(const color of colors)for(const range of CSS.highlights.get(color)||[]){
   if(!owner.contains(range.startContainer))continue;
   for(const r of range.getClientRects()){
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom+4)continue;
    return {range,rect:r};
   }
  }
 }
 function wordAt(e){
  const hit=issueAt(e);
  if(hit)return proposal(hit.range);
 }
 let stopHover;
 function watchHover(){
  const controller=new AbortController(),opts={signal:controller.signal,capture:true};
  let timer,hint,range;
  function clear(){
   clearTimeout(timer);hint?.remove();hint=range=null;
  }
  function hover(e){
   if(e.buttons||canvasMenu||!e.target.closest?.('#nodes,#edges,.draft-input,.editable-cell'))return clear();
   const hit=issueAt(e);
   if(!hit)return clear();
   if(range===hit.range)return;
   clear();range=hit.range;
   timer=setTimeout(()=>{
    if(!range?.startContainer.isConnected||document.getElementById('term-hint'))return;
    const item=proposal(range);
    if(!item)return;
    const gap=/^ {2,}$/.test(range.toString());
    const title=gap?'Лишний пробел':item.category;
    const detail=item.spelling?(item.action?'Возможно, «'+item.action+'»':'Слова нет в словаре'):item.action;
    hint=document.createElement('aside');
    hint.id='proof-hint';hint.setAttribute('role','tooltip');
    hint.classList.toggle('is-spelling',item.spelling);
    hint.innerHTML=uiIcon('spelling')+'<strong>'+esc(title)+'</strong><span>'+esc(detail)+'</span>'+
     (item.apply?'<small>Правая кнопка мыши для исправления</small>':'');
    document.body.append(hint);
    const r=hit.rect;
    hint.style.left=Math.max(6,Math.min(innerWidth-hint.offsetWidth-6,(r.left+r.right-hint.offsetWidth)/2))+'px';
    hint.style.top=(r.bottom+hint.offsetHeight+12<innerHeight?r.bottom+8:Math.max(6,r.top-hint.offsetHeight-8))+'px';
   },310);
  }
  document.addEventListener('pointermove',hover,opts);
  for(const name of ['pointerdown','keydown','scroll','wheel','blur','resize'])window.addEventListener(name,clear,opts);
  document.documentElement.addEventListener('pointerleave',clear,{signal:controller.signal});
  return ()=>{clear();controller.abort()};
 }
 const dictionaryChoices=()=>contextCommand('Личный','person','data-proof-add="local"')+
  contextCommand('Общий','people','data-proof-add="shared"');
 function addWord(word,target){
  if(!validWord(word)||!['local','shared'].includes(target))return;
  const local=target==='local';
  (local?personal:shared).set(normalize(word),word);
  if(persist())toast('«'+word+'» '+(local?'добавлено в личный словарь':'добавлено в общий словарь на этом устройстве. Для передачи выберите «Словари → Скачать для Git».'));
 }
 function addActions(menu,{word,spelling,category,action,apply}){
  const entry=document.createElement('button'),popup=document.createElement('div');
  entry.className='context-command';
  entry.dataset.category='proof';
  entry.innerHTML=uiIcon(spelling?'spelling':'quotes')+'<span>'+category+'</span>'+uiIcon('chevronDown');
  menu.prepend(entry);
  popup.className='proof-submenu';
  popup.innerHTML=`<div class="proof-caption">${spelling?'Слово вне словаря':category}${word?' · <strong>'+esc(word)+'</strong>':''}</div>
   ${action?contextCommand(action,'check','data-proof-fix '+(apply?'':'disabled title="Измените текст в исходном блоке"')):'<div class="proof-caption">Нет подходящей замены</div>'}
   ${!spelling?'':`<button class="context-command" data-proof-choose aria-expanded="false">${uiIcon('dictionary')}<span>Добавить в словарь</span>${uiIcon('chevronDown')}</button>
   <div class="proof-choices" hidden>${dictionaryChoices()}</div>`}`;
  const position=contextSubmenu(menu,entry,popup);
  // Keep the editor selection when using the mouse.
  entry.onmousedown=popup.onmousedown=e=>e.preventDefault();
  popup.onclick=e=>{
   e.stopPropagation();
   const button=e.target.closest('button');
   if(!button)return;
   if(button.hasAttribute('data-proof-choose')){
    const list=$('.proof-choices',popup);
    list.hidden=!list.hidden;button.setAttribute('aria-expanded',String(!list.hidden));position();return;
   }
   closeCanvasMenu(true);
   if(button.hasAttribute('data-proof-fix'))return apply?.();
   addWord(word,button.dataset.proofAdd);
  };
 }

 // A review is bound to the visible sheet. Store a block and occurrence,
 // never a DOM range across renders (selection can replace entire nodes).
 let review=null;
 const accent='studio-current-issue';
 function closeReview(){
  if(!review)return;
  if(canvasMenu?.el.id==='proof-add-menu')closeCanvasMenu();
  review.bar.remove();review=null;
  CSS.highlights.delete(accent);
 }
 function findings(){
  const nodes=new Map(S.display.nodes.map(n=>[n.id,n]));
  const groups=new Map();
  for(const name of colors)for(const range of CSS.highlights.get(name)||[]){
   const block=range.startContainer.parentElement?.closest('#nodes [data-node]');
   const id=block?.dataset.node;
   if(!nodes.has(id)||range.collapsed)continue;
   if(!groups.has(id))groups.set(id,[]);
   groups.get(id).push(range);
  }
  const ids=[...groups.keys()].sort((a,b)=>nodes.get(a).blockNumber-nodes.get(b).blockNumber);
  const items=ids.flatMap(id=>groups.get(id)
   .sort((a,b)=>a.compareBoundaryPoints(Range.START_TO_START,b))
   .map((range,ordinal)=>({id,ordinal,range,number:nodes.get(id).blockNumber})));
  return {ids,items};
 }
 function updateCount(){
  const button=document.getElementById('proof-show-blocks');
  if(!button&&!review)return;
  const {ids,items}=findings();
  if(button){
   button.disabled=!ids.length;
   button.querySelector('b').textContent=ids.length;
  }
  if(!review)return;
  if(!items.length){closeReview();return}
  Object.assign(review,{ids,items});
  drawReview();
 }
 function drawReview(){
  const {bar,items,cursor}=review;
  const index=cursor?items.findIndex(i=>i.id===cursor.id&&i.ordinal===cursor.ordinal):-1;
  const item=items[index],info=item&&proposal(item.range);
  const counter=$('[data-proof-counter]',bar),action=$('[data-review=apply]',bar);
  const overview=$('[data-review=overview]',bar);
  const add=$('[data-review=add]',bar);
  add.hidden=!info?.spelling;
  if(!add.hidden)add.title='Добавить «'+info.word+'» в словарь';
  overview.setAttribute('aria-pressed',String(!info));
  CSS.highlights.delete(accent);
  if(!info){
   review.cursor=null;
   counter.textContent='Замечаний · '+items.length;
   action.disabled=false;
   action.textContent='К первому замечанию';
   action.title='Приблизить первое место с подчёркиванием';
   return;
  }
  CSS.highlights.set(accent,new Highlight(item.range));
  counter.textContent=(item.number?'№'+item.number+' · ':'')+(index+1)+' из '+items.length;
  const label=info.spelling?info.word+(info.action?' → '+info.action:''):info.action;
  action.disabled=!info.apply;
  action.textContent=label;
  action.title=info.category+' · '+label+(info.apply?' — применить':info.action?' — измените текст в исходном блоке':' — нет подходящей замены');
 }
 function selectForReview(ids){
  const wanted=new Set(ids);
  replaceCanvasSelection(S.display.nodes.filter(n=>wanted.has(n.id)).map(obj=>({kind:'node',obj})));
  flushNodes();
 }
 function jump(index){
  const {items}=review;
  const item=items[(index+items.length)%items.length];
  review.cursor={id:item.id,ordinal:item.ordinal};
  if(S.selected.size!==1||!S.selected.has(item.id))selectForReview([item.id]);
  if(!review)return;
  drawReview();
  const range=review.items.find(i=>i.id===item.id&&i.ordinal===item.ordinal)?.range;
  if(!range)return;
  // A large table or a long route can be unreadable even at "fit block".
  // Center the precise text on the canvas, without scrolling the document.
  const rect=range.getBoundingClientRect(),stage=$('#stage').getBoundingClientRect();
  const center=worldPoint({clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2});
  const z=Math.min(2,Math.max(1.15,20*S.view.z/Math.max(1,rect.height)));
  S.view={z,x:stage.width/2-center.x*z,y:stage.height/2-center.y*z};
  transform();
 }
 function chooseDictionary(word,index){
  const button=$('[data-review=add]',review.bar);
  if(canvasMenu?.anchor===button)return closeCanvasMenu(true);
  const r=button.getBoundingClientRect();
  const menu=openCanvasMenu('proof-add-menu','<strong>«'+esc(word)+'» в словарь</strong>'+dictionaryChoices(),r.left,r.bottom+5,()=>button.focus());
  canvasMenu.anchor=button;button.setAttribute('aria-expanded','true');
  canvasMenu.onClose=()=>button.setAttribute('aria-expanded','false');
  menu.onclick=e=>{
   const target=e.target.closest('[data-proof-add]')?.dataset.proofAdd;
   if(!target||!review)return;
   closeCanvasMenu(true);
   const next=review.items.slice(0,index).filter(i=>normalize(i.range.toString())!==normalize(word)).length;
   addWord(word,target);flushNodes();
   if(review)jump(next);
  };
  $('button',menu).focus({preventScroll:true});
 }
 function reviewCommand(command){
  const previous=review?.cursor;
  flushNodes();
  if(!review||currentModal||S.readOnly)return;
  const {ids,items,cursor}=review;
  if(command==='close')return closeReview();
  if(command==='overview'){
   review.cursor=null;selectForReview(ids);fit(ids);
   if(review)drawReview();
   return;
  }
  const index=cursor?items.findIndex(i=>i.id===cursor.id&&i.ordinal===cursor.ordinal):-1;
  if(command==='previous')return jump(index<0?-1:index-1);
  if(command==='next'||index<0)return jump(index+1);
  if(previous!==cursor)return;
  const info=proposal(items[index].range);
  if(command==='add'&&info?.spelling)return chooseDictionary(info.word,index);
  if(command!=='apply')return;
  if(!info?.apply)return;
  info.apply();
  flushNodes();
  if(review)jump(index);
  else toast('В видимых блоках листа больше нет замечаний.');
 }
 const flushNodes=()=>observers.find(item=>item.id==='nodes')?.flush();
 function openReview(){
  closeReview();flushNodes();
  const {ids,items}=findings();
  if(!ids.length)return;
  closePopover();
  const bar=document.createElement('div');
  bar.id='proof-review';bar.className='inline-command';
  bar.setAttribute('role','group');bar.setAttribute('aria-label','Проверка текста на листе');
  const button=(key,title,icon,label='')=>`<button data-review="${key}" title="${title}" aria-label="${title}">${uiIcon(icon)}${label}</button>`;
  bar.innerHTML=button('overview','Показать все проблемные блоки','fit','Обзор')+
   button('previous','Предыдущее замечание','chevronLeft')+'<span data-proof-counter aria-live="polite"></span>'+
   button('next','Следующее замечание','chevronRight')+'<button data-review="apply"></button>'+
   button('add','Добавить в словарь','dictionary')+button('close','Закрыть проверку на листе','close');
  $('#stage').parentElement.append(bar);
  bar.onclick=e=>{
   const b=e.target.closest('[data-review]');
   if(!b||b.disabled||b.dataset.review==='apply'&&e.detail>1)return;
   reviewCommand(b.dataset.review);
  };
  bar.onkeydown=e=>{
   if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
   e.preventDefault();e.stopPropagation();reviewCommand(e.key==='ArrowLeft'?'previous':'next');
  };
  review={bar,ids,items,pageId:page().id,cursor:null};
  reviewCommand('overview');
  $('[data-review=next]',bar).focus({preventScroll:true});
 }
 function controls(panel,on){
  if(!supported()){
   panel.insertAdjacentHTML('beforeend','<small>Для проверки русского текста обновите браузер.</small>');
   return;
  }
  panel.insertAdjacentHTML('beforeend',`<section class="view-section">
   ${visibilitySwitch('visibility-proofreading','Проверка русского текста',on,'spelling')}
   <div class="proof-key"><span>Орфография</span><span>Пунктуация и повторы</span></div>
   ${on?`<button id="proof-show-blocks" title="Показать блоки с замечаниями на текущем листе">${uiIcon('fit')}Показать проблемные блоки <b class="view-count">0</b></button>`:''}
  </section>`);
  if(!on)return;
  updateCount();
  panel.querySelector('#proof-show-blocks').onclick=openReview;
 }
 function settings(anchor,placement='afterend'){
  anchor.insertAdjacentHTML(placement,`<button type="button" class="settings-dictionaries" id="proof-words">${uiIcon('dictionary')}Словари русского языка${uiIcon('chevronRight')}</button>`);
  const button=$('#proof-words');
  button.onclick=()=>settingsChild(editWords,button);
 }
 function list(words){
  return [...words.values()].sort((a,b)=>a.localeCompare(b,'ru')).join('\n');
 }
 function editWords({glossary=false,word=''}={}){
  const editable=!!(S.project&&!S.home&&!S.readOnly);
  if(glossary){
   if(!editable)return;
   const content=modal('Глоссарий проекта','<div id="glossary-panel"></div><div id="proof-message" role="status"></div>',
    '<button id="proof-apply" class="primary">Применить</button>');
   const editor=StudioTerms.setup($('#glossary-panel'),$('#proof-message'));
   if(word)editor.choose(word);
   const apply=()=>{if(editor.apply())closeModal()};
   $('#proof-apply').onclick=apply;
   guardDraftClose(content.parentElement,editor.dirty,apply);
   return;
  }
  const content=modal('Словари русского языка',`
  <div id="words-panel"><div class="proof-lists">
   <section><label for="proof-local">Личный словарь</label>
    <p>Только на этом устройстве.</p>
    <textarea id="proof-local" rows="7" spellcheck="false" placeholder="Например, фамилии"></textarea>
   </section>
   <section><label for="proof-shared">Общий словарь</label>
    <p>Слова для всей команды.</p>
    <textarea id="proof-shared" rows="7" spellcheck="false" placeholder="Термины команды"></textarea>
    <div class="proof-actions"><button id="proof-import">${uiIcon('folder')}Импорт TXT</button>
    <button id="proof-export" title="Выгрузить общий словарь в ru-words.txt">${uiIcon('download')}Скачать для Git</button><input id="proof-file" type="file" accept=".txt" hidden></div>

   </section>
  </div>
  ${editable?'<button id="describe-word" hidden>Описать в глоссарии проекта</button>':''}
  <p class="proof-info">Указывайте каждую форму слова отдельно. Регистр букв значения не имеет.</p>
  </div>
  <div id="proof-message" role="status"></div>`,'<button id="proof-apply" class="primary">Применить</button>');
  const dialog=content.parentElement,local=$('#proof-local'),global=$('#proof-shared'),msg=$('#proof-message');
  const initialLocal=local.value=list(personal),initialShared=global.value=list(shared);
  function checked(text){
   const tokens=text.trim().split(/\s+/).filter(Boolean);
   const bad=tokens.find(s=>!validWord(s));
   if(bad)throw Error('Введите отдельные русские слова длиной до 64 букв. Проверьте «'+bad.slice(0,68)+'».');
   return wordMap(tokens);
  }
  const dirtyWords=()=>local.value!==initialLocal||global.value!==initialShared;
  if(editable){
   const describe=$('#describe-word');
   let picked='';
   const update=e=>{
    const f=e.target,from=f.selectionStart,to=f.selectionEnd;
    const value=(from===to?f.value.slice(0,from).match(/[а-яё]*$/i)[0]+f.value.slice(to).match(/^[а-яё]*/i)[0]:f.value.slice(from,to)).trim();
    picked=validWord(value)?value:'';
    describe.hidden=!picked;
    describe.textContent=picked?'Описать «'+picked+'» в глоссарии':'Описать выделенное слово в глоссарии';
   };
   for(const f of [local,global])for(const event of ['click','select','keyup','input'])f.addEventListener(event,update);
   describe.onclick=()=>settingsChild(()=>StudioTerms.edit(picked),describe);
  }
  function apply(){
   let next,common;
   try{next=checked(local.value);common=checked(global.value)}
   catch(e){msg.textContent=e.message;return}
   if(!dirtyWords())return closeModal();
   personal=next;shared=common;
   if(persist())closeModal();
   else msg.textContent='Изменения действуют до закрытия окна. Проверьте доступ к локальному хранилищу.';
  }
  $('#proof-apply').onclick=apply;
  guardDraftClose(dialog,dirtyWords,apply);
  $('#proof-export').onclick=()=>{
   try{
    const text=list(checked(global.value));
    download(new Blob([text?text+'\n':''],{type:'text/plain;charset=utf-8'}),'ru-words.txt');
    msg.textContent='В файл для Git включён только общий список. Чтобы сохранить изменения здесь, нажмите «Применить».';
   }catch(e){msg.textContent=e.message}
  };
  const file=$('#proof-file');
  $('#proof-import').onclick=()=>file.click();
  file.onchange=async()=>{
   const selected=file.files[0];file.value='';
   if(!selected)return;
   try{
    if(selected.size>1024*1024)throw Error('Выберите текстовый файл до 1 МБ.');
    const extra=checked(await selected.text()),merged=checked(global.value),before=merged.size;
    for(const [key,value] of extra)if(!merged.has(key))merged.set(key,value);
    global.value=list(merged);
    msg.textContent='Новых слов в общем списке — '+(merged.size-before)+'.';
   }catch(e){msg.textContent=e.message}
  };
 }
 return {enable,controls,wordAt,addActions,settings,closeReview,textSpans,refresh,editWords};
})();
