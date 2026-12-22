// Terms belong to the schema. They are never added to either spelling dictionary.
const StudioTerms=(()=>{
 const clean=text=>text.replace(/[\u00ad\u200b]/g,'').trim().replace(/\s+/g,' ');
 const key=text=>clean(text).toLowerCase();
 const selector='.node-label,.block-extra-field,.cell-text,.table-title,text.edge-label,.draft-input,.editable-cell';
 const valid=t=>t&&typeof t.name==='string'&&clean(t.name)&&t.name.length<=250&&
  (t.short===undefined||typeof t.short==='string'&&clean(t.short)&&t.short.length<=80&&key(t.short)!==key(t.name))&&
  Array.isArray(t.sources)&&t.sources.every(r=>r&&typeof r==='object')&&typeof t.definition==='string'&&t.definition.trim()&&t.definition.length<=4000;
 const terms=()=>Array.isArray(S.project?.glossary)?S.project.glossary.filter(valid):[];
 const namesOf=t=>[t.name,t.short].filter(Boolean).map(key);
 let root,signature,observer,timer,flush,byName=new Map(),ranges=new WeakMap(),hint,delay;
 const citations=new WeakMap();
 function clearNumbers(el){
  const parents=new Set();
  for(const number of $$('sup.term-number',el)){
   parents.add(number.parentNode);number.remove();
  }
  for(const parent of parents)parent.normalize();
 }
 // Only decorate the rendered label. Generated content stays out of text,
 // clipboard data, spelling offsets and the saved document.
 function numberTerms(el,hits,numbers){
  if(el.isContentEditable||el.closest('[contenteditable=true]'))return;
  for(const hit of hits){
   if(!numbers.has(hit.term))numbers.set(hit.term,numbers.size+1);
   hit.number=numbers.get(hit.term);
  }
  const previous=$$('sup.term-number',el);
  if(previous.length===hits.length&&hits.every(({range},i)=>
   range.endOffset===range.endContainer.length&&range.endContainer.nextSibling===previous[i])){
   hits.forEach((hit,i)=>citations.set(previous[i],hit));
   if(hits.every((hit,i)=>previous[i].dataset.number===String(hit.number)))return;
  }
  if(previous.length)clearNumbers(el);
  for(const hit of hits.slice().reverse()){
   const sup=document.createElement('sup');
   sup.className='term-number';sup.dataset.number=hit.number;
   sup.setAttribute('role','button');sup.tabIndex=0;
   sup.setAttribute('aria-label','Глоссарий · '+hit.number+' · '+hit.term.name);
   citations.set(sup,hit);
   const end=hit.range.cloneRange();end.collapse(false);end.insertNode(sup);
  }
 }
 function hide(){
  clearTimeout(delay);delay=null;hint?.remove();hint=null;
 }
 // Inspect the document model, including folded and hidden sheets. Do not
 // match words in the glossary itself, filenames or embedded application code.
 function used(project){
  const list=(project.glossary||[]).filter(valid);
  if(!list.length)return [];
  const text=[];
  for(const pg of project.pages){
   text.push(pg.title);
   for(const n of pg.nodes){
    text.push(n.title,...(n.textFields||[]).map(f=>f.text||f.title));
    for(const row of n.table?.cells||[])for(const cell of row)if(cell)text.push(cell.text);
    for(const f of n.table?.captionFields||[])text.push(f.text||f.title);
   }
   for(const edge of pg.edges)text.push(edge.label);
   for(const bus of pg.buses||[])text.push(bus.label);
  }
  const visible=text.filter(s=>typeof s==='string').map(key).join('\n');
  return list.filter(t=>namesOf(t).some(k=>new RegExp('(?<![\\p{L}\\p{N}_])'+
   k.replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&')+'(?![\\p{L}\\p{N}_])','u').test(visible)));
 }
 function sync(off=false){
  const list=off?[]:terms(),next=list.length?document.getElementById('nodes'):null;
  const stamp=next?JSON.stringify(list):'';
  if(next===root&&stamp===signature)return;
  observer?.disconnect();clearTimeout(timer);flush=null;timer=null;hide();
  if(root)clearNumbers(root);
  root=next;signature=stamp;
  byName=new Map(list.flatMap(t=>namesOf(t).map(k=>[k,t])));
  StudioProofreading.refresh();
  if(!globalThis.CSS?.highlights||!globalThis.Highlight)return;
  CSS.highlights.delete('studio-terms');
  if(!root)return;
  const names=[...byName.keys()].sort((a,b)=>b.length-a.length);
  const pattern=new RegExp('(?<![\\p{L}\\p{N}_])(?:'+names.map(name=>
   name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replaceAll(' ','[ \\t\\u00a0]+')).join('|')+')(?![\\p{L}\\p{N}_])','giu');
  function scan(){
   clearTimeout(timer);timer=null;
   const marks=new Highlight(),blocks=new Map();
   ranges=new WeakMap();
   for(const el of $$('#nodes,#edges').flatMap(container=>$$(selector,container))){
    const {text,span}=StudioProofreading.textSpans(el);
    const hits=[];
    for(const m of text.matchAll(pattern)){
     const term=byName.get(key(m[0]));
     if(!term)continue;
     const range=span(m.index,m.index+m[0].length);
     marks.add(range);hits.push({range,term});
    }
    if(hits.length)ranges.set(el,hits);
    const owner=el.closest('[data-node]');
    if(owner&&el instanceof HTMLElement){
     if(!blocks.has(owner))blocks.set(owner,new Map());
     numberTerms(el,hits,blocks.get(owner));
    }
   }
   observer.takeRecords();
   CSS.highlights.set('studio-terms',marks);
  }
  flush=scan;
  const schedule=()=>{clearTimeout(timer);timer=setTimeout(scan,85)};
  observer=new MutationObserver(schedule);
  for(const el of [root,$('#edges')])observer.observe(el,{subtree:true,characterData:true,childList:true});
  schedule();
 }
 function at(e,range){
  return Array.from(range.getClientRects()).find(r=>e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom+2);
 }
 function fields(e){
  const owner=e.target.closest('[data-node],text.edge-label,.draft-input,.editable-cell');
  if(!owner)return [];
  return owner.matches(selector)?[owner]:$$(selector,owner);
 }
 function hit(e){
  if(timer)flush();
  const citation=citations.get(e.target);
  if(citation)return {...citation,rect:e.target.getBoundingClientRect()};
  for(const el of fields(e))for(const item of ranges.get(el)||[]){
   const rect=at(e,item.range);
   if(rect)return {...item,rect};
  }
 }
 function summary(t,abbreviation){
  const limit=160,definition=t.definition||'';
  const long=definition.length>limit||definition.split('\n').length>3;
  const cut=definition.split('\n').slice(0,3).join('\n').slice(0,limit);
  const brief=long?(cut.replace(/\s+\S*$/,'')||cut)+'…':definition;
  const body=abbreviation?t.name:brief,more=abbreviation||long||t.sources.length;
  return `<strong>${esc(abbreviation?t.short:t.name)}</strong><div>${esc(body)}</div>
   ${more?'<button type="button" data-term-details>Подробнее '+uiIcon('chevronRight')+'</button>':''}`;
 }
 function details(term,owner){
  hide();
  const view=modal('Глоссарий',`<article class="term-details">
    ${term.short?'<span>'+esc(term.short)+'</span>':''}<h3>${esc(term.name)}</h3>
    <p>${esc(term.definition)}</p>
    <div class="term-references"></div>
   </article>`,S.readOnly?'':'<button id="term-edit-card">'+uiIcon('edit')+' Изменить в глоссарии</button>',true);
  const links=$('.term-references',view);
  function draw(){
   links.replaceChildren();
   const node=owner&&page().nodes.find(n=>n.id===owner);
   for(const [index,ref] of term.sources.entries()){
    const m=ref.material&&mat(ref.material);
    const own=m&&node&&PdfFragments.get(node,m.id,term.id),spot=own||ref.spot;
    const section=document.createElement('section');
    section.innerHTML=`${ref.location?'<small>'+esc(ref.location)+'</small>':''}
     ${m?`<button class="term-open-source" ${index===0?'id="term-open-source"':''}>${fileIcon(m)}${esc(m.title||m.filename)}${uiIcon('chevronRight')}</button>`:''}`;
    links.append(section);
    if(!m)continue;
    if(spot){
     const label=document.createElement('small');
     label.textContent=PdfFragments.unit(m)+' '+spot.page+(own?' · Блок №'+node.blockNumber:' · Общее выделение');
     section.append(label);PdfFragments.thumbnail(section,spot);
    }
    $('.term-open-source',section).onclick=caught(async()=>{
     closeModal();await openMaterial(m.id,null,{spot,showPage:true});
    });
    if(!S.readOnly&&PdfFragments.supported(m)){
     const actions=document.createElement('div');actions.className='term-pdf-actions';
     function button(label,local){
      const b=document.createElement('button');b.textContent=label;b.dataset.pdfScope=local?'block':'all';actions.append(b);
      b.onclick=()=>PdfFragments.choose(m,local?own:ref.spot,next=>{
       if(!terms().includes(term))return;
       change(()=>{
        if(local)PdfFragments.set(node,m.id,term.id,'',next);
        else if(next)ref.spot=next;
        else delete ref.spot;
       });
       draw();
      },local?'Фрагмент для блока №'+node.blockNumber:'Общий фрагмент для термина');
     }
     button('Общий фрагмент',false);
     if(node&&!node.editLocked&&term.id)button('Для блока №'+node.blockNumber,true);
     section.append(actions);
    }
   }
  }
  draw();
  if(!S.readOnly)$('#term-edit-card').onclick=()=>{closeModal();edit(term.name)};
 }

 function hover(e){
  if(!root||e.buttons||currentModal||canvasMenu||!e.target.closest('#stage'))return hide();
  const found=hit(e);
  if(!found){
   if(hint&&!delay)delay=setTimeout(hide,210);
   return;
  }
  clearTimeout(delay);delay=null;
  const {term,rect,range}=found;
  if(hint?.range===range)return;
  hide();
  hint=document.createElement('aside');
  hint.id='term-hint';hint.range=range;
  hint.innerHTML=summary(term,term.short&&key(range.toString())===key(term.short));
  const more=$('button',hint);
  if(more)more.onclick=()=>details(term,range.startContainer.parentElement?.closest('[data-node]')?.dataset.node);
  hint.onpointerleave=hide;
  document.body.append(hint);
  const w=hint.offsetWidth,h=hint.offsetHeight;
  hint.style.left=Math.max(8,Math.min(innerWidth-w-8,rect.left))+'px';
  hint.style.top=(rect.bottom+8+h<innerHeight?rect.bottom+5:Math.max(8,rect.top-h-5))+'px';
 }
 function bind(){
  function activate(e){
   const item=citations.get(e.target);
   if(!item||currentModal||e.button>0||e.type==='keydown'&&!['Enter',' '].includes(e.key))return;
   e.preventDefault();e.stopPropagation();
   if(e.type==='click'||e.type==='keydown')details(item.term,e.target.closest('[data-node]').dataset.node);
  }
  for(const type of ['pointerdown','click','keydown'])window.addEventListener(type,activate,true);
  document.addEventListener('pointermove',e=>{
   if(!root)return;
   if(hint?.contains(e.target)){clearTimeout(delay);delay=null;return}
   if(hint&&!e.buttons&&!e.target.closest('#stage')){
    if(!delay)delay=setTimeout(hide,210);
    return;
   }
   hover(e);
  });
  document.addEventListener('pointerdown',e=>{if(!hint?.contains(e.target))hide()},true);
  document.addEventListener('keydown',hide,true);
  window.addEventListener('blur',hide);
  window.addEventListener('wheel',e=>{if(!hint?.contains(e.target))hide()},{passive:true});
 }
 function textAt(e){
  if(S.readOnly)return;
  const selected=getSelection();
  if(selected?.rangeCount&&!selected.isCollapsed){
   const range=selected.getRangeAt(0),text=clean(range.toString());
   if(text&&text.length<=100&&fields(e).some(el=>el.contains(range.startContainer)&&el.contains(range.endContainer))&&at(e,range))return text;
  }
  const known=hit(e);
  if(known)return clean(known.range.toString());
  for(const el of fields(e)){
   if(!at(e,el))continue;
   const {text,span}=StudioProofreading.textSpans(el);
   for(const m of text.matchAll(/[\p{L}\d]+(?:[-‑][\p{L}\d]+)*/gu)){
    if(m[0].length<=100&&at(e,span(m.index,m.index+m[0].length)))return m[0];
   }
  }
 }
 function context(e){
  const proof=StudioProofreading.wordAt(e),word=textAt(e);
  if(word||proof)return {proof,word};
 }
 function commands(menu,word){
  if(!word)return;
  const title=byName.has(key(word))?'Изменить в глоссарии':'Добавить в глоссарий';
  menu.insertAdjacentHTML('afterbegin',contextCommand(title+'…','dictionary','data-term-edit'));
  const button=$('[data-term-edit]',menu);
  button.title=word;button.onmousedown=e=>e.preventDefault();
  button.onclick=e=>{
   e.stopPropagation();
   const focus=document.activeElement;
   closeCanvasMenu();
   settingsChild(()=>edit(word),focus);
  };
 }
 function edit(word=''){StudioProofreading.editWords({glossary:true,word})}
 function setup(content,message){
  const project=S.project,items=C.clone(terms()),original=JSON.stringify(items);
  const sources=project.materials.filter(m=>!m.target);
  content.innerHTML=`<div class="term-toolbar" role="group" aria-label="Команды глоссария">
    <button id="term-new"><span aria-hidden="true">＋</span>Новая запись</button>
    <button id="term-load" title="Загрузить глоссарий JSON">${uiIcon('folder')}Импорт</button>
    <button id="term-export" title="Скачать глоссарий JSON">${uiIcon('download')}Экспорт</button>
    <button id="term-remove" title="Удалить запись" aria-label="Удалить запись">${uiIcon('trash')}</button>
    <input id="term-file" type="file" accept=".json" hidden>
   </div>
   <div class="term-layout">
    <div class="term-rail">
     <div class="term-sections"><button id="term-full">Термины</button><button id="term-short">Сокращения</button></div>
     <label class="term-search">${uiIcon('search')}<input type="search" id="term-query" placeholder="Поиск" aria-label="Поиск по глоссарию"></label>
     <div id="term-list"></div>
    </div>
    <div class="term-form">
     <label class="field" id="term-link-field">Связать с термином<select id="term-link"></select></label>
     <div class="term-names">
      <label class="field">Термин<textarea rows="1" id="term-name" maxlength="250" autocomplete="off" placeholder="Полное название"></textarea></label>
      <label class="field">Сокращение<input id="term-alias" maxlength="80" autocomplete="off" placeholder="Если есть"></label>
     </div>
     <label class="field">Определение<textarea id="term-definition" maxlength="4000" rows="4" placeholder="Что означает термин в этой схеме"></textarea></label>
     <section class="term-source-section">
      <header><span>Источники</span><button id="term-add-source"><span aria-hidden="true">＋</span> Добавить источник</button></header>
      <div id="term-sources"></div>
     </section>
     <details class="term-example"><summary>Подсказка при наведении</summary><div></div></details>
    </div>
   </div>`;
  const name=$('#term-name'),alias=$('#term-alias'),definition=$('#term-definition');
  const query=$('#term-query'),list=$('#term-list'),link=$('#term-link'),rail=$('#term-short'),full=$('#term-full');
  let active,short=false;
  const labels=()=>[...items].filter(t=>!short||t.short).sort((a,b)=>(short?a.short:a.name).localeCompare(short?b.short:b.name,'ru'));
  function preview(){
   const t=read();
   const sample=$('.term-example div',content);
   sample.innerHTML=t.name||t.short?summary(t,!!t.short):'Введите название и определение.';
   const more=$('button',sample);
   if(more)more.onclick=()=>{sample.textContent=t.definition||'Введите определение.'};
   $('.term-example',content).hidden=!t.name&&!t.short;
   $('#term-link-field').hidden=!!active||(!short&&!t.short)||!items.some(item=>!item.short);
  }
  const sourceList=$('#term-sources');
  function addSource(ref={}){
   const el=document.createElement('div');el.className='term-source-line';
   el.innerHTML=`<label class="field">Материал<select><option value="">Не выбран</option>
    ${sources.map(m=>'<option value="'+esc(m.id)+'">'+esc(m.title||m.filename)+'</option>').join('')}</select></label>
    <label class="field">Раздел или пункт<input maxlength="250" placeholder="Например, пункт 3.2"></label>
    <button class="term-row-delete" title="Убрать источник" aria-label="Убрать источник">${uiIcon('trash')}</button>
    <button class="term-pick-page" hidden></button>`;
   sourceList.append(el);
   const select=$('select',el),location=$('input',el),pick=$('.term-pick-page',el);
   select.value=ref.material||'';location.value=ref.location||'';el.spot=ref.spot;
   if(sourceList.children.length===1){select.id='term-source';location.id='term-location'}
   function sync(){
    const m=mat(select.value);
    pick.hidden=!PdfFragments.supported(m);
    if(!pick.hidden)pick.textContent=el.spot?PdfFragments.unit(m)+' '+el.spot.page+' · Изменить место':'Указать место в PDF';
    preview();
   }
   select.onchange=()=>{el.spot=null;sync()};
   pick.onclick=()=>PdfFragments.choose(mat(select.value),el.spot,value=>{el.spot=value;sync()},'Общий фрагмент для термина');
   $('.term-row-delete',el).onclick=()=>{
    el.remove();
    if(sourceList.firstElementChild){
     $('select',sourceList).id='term-source';$('input',sourceList).id='term-location';
    }
    preview();
   };
   location.oninput=preview;
   sync();
  }
  $('#term-add-source').onclick=()=>{addSource();$('select',sourceList.lastElementChild).focus()};
  function readSources(){
   const out=[];
   for(const el of sourceList.children){
    const material=$('select',el).value,location=$('input',el).value.trim();
    if(material||location)out.push({...(material?{material}:{}),...(location?{location}:{}),...(el.spot?{spot:el.spot}:{})});
   }
   return out;
  }

  function draw(){
   list.replaceChildren();
   full.textContent='Термины · '+items.length;
   rail.textContent='Сокращения · '+items.filter(t=>t.short).length;
   full.setAttribute('aria-pressed',String(!short));
   rail.setAttribute('aria-pressed',String(short));
   for(const t of labels()){
    if(!key(t.name+' '+(t.short||'')+' '+t.definition).includes(key(query.value)))continue;
    const b=document.createElement('button');b.textContent=short?t.short:t.name;
    b.setAttribute('aria-pressed',String(t===active));
    if(t.short){const small=document.createElement('small');small.textContent=short?t.name:t.short;b.append(small)}
    b.onclick=()=>{if(store())select(t)};
    list.append(b);
   }
   if(!list.children.length)list.textContent=query.value?'Совпадений нет':short?'Здесь появятся сокращения.':'Пока нет терминов.';
   link.replaceChildren(new Option('Новый термин',''));
   items.forEach((t,i)=>{if(!t.short)link.add(new Option(t.name,String(i)))});
  }
  function select(t,preset=''){
   active=t;name.value=t?.name||(!short?preset:'');alias.value=t?.short||(short?preset:'');
   definition.value=t?.definition||'';
   sourceList.replaceChildren();
   if(t?.sources.length)t.sources.forEach(addSource);
   $('#term-remove').hidden=!active;
   $('#term-new').lastChild.textContent=short?'Новое сокращение':'Новый термин';
   message.textContent='';draw();preview();
  }
  function read(){
   const t={name:clean(name.value),definition:definition.value.trim()};
   if(alias.value.trim())t.short=clean(alias.value);
   t.sources=readSources();
   return t;
  }
  const empty=t=>!t.name&&!t.short&&!t.definition&&!t.sources.length;
  const collision=t=>items.some(other=>other!==active&&namesOf(other).some(k=>namesOf(t).includes(k)));
  function store(){
   const t=read();
   if(!active&&empty(t))return true;
   const ids=t.sources.map(r=>r.material).filter(Boolean);
   if(new Set(ids).size!==ids.length){message.textContent='Материал уже добавлен к этой карточке.';return false}
   if(!valid(t)){message.textContent='Заполните полное название и определение.';return false}
   if(t.short&&key(t.name)===key(t.short)||collision(t)){
    message.textContent='Название или сокращение уже используется. Выберите существующий термин.';return false;
   }
   if(active){
    if(!t.short)delete active.short;
    Object.assign(active,t);
   }else{t.id=C.uid('term');items.push(t);active=t}
   return true;
  }
  function apply(){
   if(!store()||project!==S.project||S.readOnly)return false;
   if(JSON.stringify(items)!==original)change(()=>{
    project.glossary=items;
    for(const pg of project.pages)for(const n of pg.nodes)if(n.pdfTargets)
     n.pdfTargets=n.pdfTargets.filter(v=>!v.term||items.some(t=>t.id===v.term&&t.sources.some(r=>r.material===v.material)));
   });
   return true;
  }
  const dirty=()=>JSON.stringify(items)!==original||(active?
    ['name','short','definition'].some(k=>read()[k]!==active[k])||JSON.stringify(read().sources)!==JSON.stringify(active.sources):!empty(read()));
  function switchList(abbreviations){
   if(short===abbreviations)return;
   if(!active&&!empty(read())&&(!name.value||!definition.value)){
    short=abbreviations;draw();preview();return;
   }
   if(!store())return;
   short=abbreviations;query.value='';
   select(active&&(!short||active.short)?active:labels()[0]);
  }
  full.onclick=()=>switchList(false);rail.onclick=()=>switchList(true);
  link.onchange=()=>{
   if(!link.value)return;
   const t=items[+link.value],draft=read();
   if(draft.definition||draft.sources.length||draft.name&&key(draft.name)!==key(t.name)){
    message.textContent='Чтобы привязать сокращение, сначала сохраните или очистите остальные поля.';link.value='';return;
   }
   select(t);alias.value=draft.short||'';preview();alias.focus();
  };
  $('#term-new').onclick=()=>{if(store()){query.value='';select(null);(short?alias:name).focus()}};
  $('#term-remove').onclick=()=>{
   items.splice(items.indexOf(active),1);select(labels()[0]);
   message.textContent='Карточка и её сокращение будут удалены после применения.';
  };
  name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();alias.focus()}};
  for(const field of [name,alias,definition])field.oninput=preview;
  query.oninput=draw;
  $('#term-load').onclick=()=>$('#term-file').click();
  $('#term-file').onchange=async e=>{
   const f=e.target.files[0];e.target.value='';
   if(!f||!store())return;
   try{
    if(f.size>1024*1024)throw Error();
    const rows=JSON.parse(await f.text());
    if(!content.isConnected)return;
    if(!Array.isArray(rows)||rows.length>2000||!rows.every(valid))throw Error();
    const before=items.length;
    const known=new Set(items.flatMap(namesOf));
    for(const t of rows){
     if(namesOf(t).some(k=>known.has(k)))continue;
     const refs=t.sources.map(ref=>{
      const files=sources.filter(m=>ref.filename&&(m.filename===ref.filename||m.path===ref.filename)||ref.url&&m.url===ref.url);
      const note=typeof ref.location==='string'?ref.location.slice(0,250):'';
      return files.length===1?{material:files[0].id,...(note?{location:note}:{})}:{location:[ref.filename||ref.url,note].filter(Boolean).join(' · ').slice(0,250)};
     });
     items.push({id:C.uid('term'),name:clean(t.name),definition:t.definition.trim(),...(t.short?{short:clean(t.short)}:{}),sources:refs});
     namesOf(t).forEach(k=>known.add(k));
    }
    query.value='';short=false;select(items[before]||active||items[0]);
    message.textContent='Добавлено · '+(items.length-before)+'. Существующие определения сохранены.';
   }catch{message.textContent='Нужен список терминов JSON до 1 МБ.'}
  };
  $('#term-export').onclick=()=>{
   if(!store())return;
   const data=items.map(({name,short,definition,sources})=>({name,short,definition,sources:sources.map(({location,material})=>{
    const m=material&&mat(material);
    return {location,filename:m?.filename,url:m?.url};
   })}));
   download(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),'Глоссарий.json');
   select(active);
  };
  function choose(word){
   if(word&&dirty()&&!store())return;
   query.value='';
   const t=word&&items.find(t=>namesOf(t).includes(key(word)));
   short=!!word&&(t?key(t.short||'')===key(word):(word.match(/\p{Lu}/gu)||[]).length>word.length/2&&!/\s/.test(word));
   select(word?t:labels()[0],word);
  }
  choose('');
  return {apply,dirty,choose};
 }
 return {sync,bind,edit,setup,commands,context,known:word=>byName.has(key(word)),
  references:id=>terms().filter(t=>t.sources.some(r=>r.material===id)),details,used};
})();
