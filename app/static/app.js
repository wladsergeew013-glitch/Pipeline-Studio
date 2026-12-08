/* Pipeline Studio — browser editor and publication viewer.
   No external scripts, fonts, analytics or cloud viewers are loaded.
   Persistence is either the local Python server, or IndexedDB in portable mode. */
'use strict';
const C=Core,$=(q,r=document)=>r.querySelector(q),$$=(q,r=document)=>[...r.querySelectorAll(q)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const STATE={project:null,pageIndex:0,selected:new Set(),selectedEdge:null,selectedDrawing:null,collapsed:{},folded:new Set(),compact:true,readOnly:false,server:false,role:'editor',tool:'select',view:{x:20,y:20,z:.8},display:null,history:[],redo:[],saving:false,dirty:false,editVersion:0,search:'',drawColor:'#606bea',drawWidth:3,pub:null,drag:null};
const S=STATE;S.visibility={status:true,lock:true,relative:true,protection:true,icons:true,sources:true,blockNumbers:true};S.dialogSizes={};
const volatileStore=new Map();
let DB=null,saveTimer=null,toastTimer=null,lastFocus=null,liveAssets=new Map(),sessionViewers=[],currentModal=null;
const symbols={select:'↖',pan:'✥',block:'▭',decision:'◇',text:'T',table:'▦',image:'▧',emoji:'☺',pen:'✎',line:'╱',arrow:'↗',rect:'□',ellipse:'○',undo:'↶',redo:'↷',link:'↗',video:'▶',pdf:'▤',document:'▤',page:'⇢',audio:'♫',close:'×',more:'···',fit:'⛶'};
const sign=t=>symbols[t]||'▤';
const portLabels={left:'Слева',right:'Справа',top:'Сверху',bottom:'Снизу'};
const guid=()=>C.uid('x').replace(/[^a-f0-9]/g,'').padEnd(32,'0').slice(0,32);
function page(){return S.project.pages[S.pageIndex];}
function selected(){return page()?.nodes.find(n=>S.selected.has(n.id));}
function legacyCollapsed(){const id=page().id;if(!S.collapsed[id])S.collapsed[id]=new Set(page().groups.map(g=>g.id));return S.collapsed[id];}
function toast(message,ms=4200){const el=$('#toast');el.textContent=message;el.style.display='block';clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.style.display='none',ms);}
async function request(path,options={}){const r=await fetch(path,{credentials:'same-origin',...options});if(!r.ok){let err;try{err=await r.json();}catch{err={error:'Ошибка сервера '+r.status};}throw Error(err.error||'Ошибка '+r.status);}return r.json();}
function apiPut(path,data){return request(path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}
function idbOpen(){return new Promise((resolve,reject)=>{const q=indexedDB.open('pipeline-studio-v1',1);q.onupgradeneeded=()=>q.result.createObjectStore('store');q.onsuccess=()=>{DB=q.result;resolve(DB);};q.onerror=()=>reject(q.error);});}
function dbGet(key){if(!DB)return Promise.resolve(volatileStore.get(key));return new Promise((resolve,reject)=>{const q=DB.transaction('store').objectStore('store').get(key);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});}
function dbPut(key,val){if(!DB){volatileStore.set(key,val);return Promise.resolve();}return new Promise((resolve,reject)=>{const t=DB.transaction('store','readwrite');t.objectStore('store').put(val,key);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);});}
const dataURL=blob=>new Promise((res,rej)=>{const f=new FileReader();f.onload=()=>res(f.result);f.onerror=()=>rej(f.error);f.readAsDataURL(blob);});
function dataBlob(url){const [meta,s]=url.split(',');const str=atob(s),buf=new Uint8Array(str.length);for(let i=0;i<str.length;i++)buf[i]=str.charCodeAt(i);return new Blob([buf],{type:meta.match(/^data:([^;]+)/)?.[1]||'application/octet-stream'});}
function legacyCheckpoint(){if(S.readOnly)return;S.history.push(C.clone(S.project));if(S.history.length>50)S.history.shift();S.redo=[];}
function change(fn){
 if(S.readOnly)return;const before=historySnapshot(),view=S.project.viewState,hasView=Object.hasOwn(S.project,'viewState'),selection={pageIndex:S.pageIndex,selected:new Set(S.selected),selectedEdges:new Set(S.selectedEdges),selectedDrawings:new Set(S.selectedDrawings||[]),selectedBuses:new Set(S.selectedBuses||[]),selectedEdge:S.selectedEdge,selectedBus:S.selectedBus,selectedDrawing:S.selectedDrawing};
 try{fn();C.validatePresentation(S.project);for(const pg of before.pages){const next=S.project.pages.find(p=>p.id===pg.id);if(next)C.assertProtectedMembership(pg,next);}for(const pg of S.project.pages)C.ensureBlockNumbers(pg);S.project=reconcileCommentSources(S.project);}
 catch(err){S.project=before;if(hasView)S.project.viewState=view;else delete S.project.viewState;Object.assign(S,selection);render();throw err;}
 S.history.push(before);if(S.history.length>80)S.history.shift();S.redo=[];changed();render();
}
function legacyChanged(){S.dirty=true;S.editVersion++;clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(e=>toast(e.message,7000)),750);updateStatus();}
function legacyUpdateStatus(){const el=$('#save-status');if(el)el.textContent=S.readOnly?(S.pub?'Опубликованная версия · только просмотр':'Предпросмотр · изменения отключены'):S.saving?'Сохраняю…':S.dirty?'Есть несохранённые изменения':(S.server?'Сохранено на сервере':S.volatile?'Временная сессия: выгрузите JSON':'Сохранено в этом браузере')+' · ред. '+(S.project?.revision||0);}
async function legacySave(){
 if(S.readOnly||!S.dirty)return;
 if(S.saving){await new Promise(r=>setTimeout(r,150));return save();}
 S.saving=true;updateStatus();const version=S.editVersion;
 try{if(S.server){const p=C.clone(S.project);const ans=await apiPut('/api/project',p);S.project.revision=ans.revision;}else{S.project.revision=(S.project.revision||0)+1;await dbPut('project',C.clone(S.project));}if(version===S.editVersion)S.dirty=false;}
 finally{S.saving=false;updateStatus();}
 if(S.dirty){clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(e=>toast(e.message,8000)),700);}
}
async function legacyUndo(){if(S.readOnly||!S.history.length)return;S.redo.push(C.clone(S.project));{const revision=S.project.revision;S.project=S.history.pop();S.project.revision=revision;}S.selected.clear();changed();render();}
async function legacyRedo(){if(S.readOnly||!S.redo.length)return;S.history.push(C.clone(S.project));{const revision=S.project.revision;S.project=S.redo.pop();S.project.revision=revision;}S.selected.clear();changed();render();}
function emojiURL(g){
 if(typeof g!=='string')return null;
 const known=EMOJI[g]||EMOJI[g+'\uFE0F']||EMOJI[g.replace(/\uFE0F/g,'')];if(typeof known==='string')return known;
 if(!/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(g))return null;
 const image=rasterSymbol(g,true);if(image)EMOJI[g]=image;
 return image;
}
function rasterSymbol(g,emoji=false){
 try{
  const canvas=document.createElement('canvas');canvas.width=canvas.height=128;
  const ctx=canvas.getContext('2d');ctx.font=emoji?'96px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif':'86px "Segoe UI", "DejaVu Sans", sans-serif';
  ctx.textBaseline='middle';ctx.textAlign='center';ctx.fillStyle='#24324a';ctx.fillText(g,64,70,120);
  return canvas.toDataURL('image/png');
 }catch{return null;}
}
const symbolArtworkCache=new Map();
function symbolArtwork(glyph){
 if(typeof glyph!=='string'||!glyph||glyph.length>48)return null;
 const emoji=emojiURL(glyph);if(emoji)return emoji;
 if(!symbolArtworkCache.has(glyph)){
  if(symbolArtworkCache.size>=128)symbolArtworkCache.delete(symbolArtworkCache.keys().next().value);
  symbolArtworkCache.set(glyph,rasterSymbol(glyph));
 }
 return symbolArtworkCache.get(glyph);
}
const emojiText=/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3\uFE0F]/u;
const graphemeSegmenter=globalThis.Intl?.Segmenter?new Intl.Segmenter('ru',{granularity:'grapheme'}):null;
function richText(text){
 const value=String(text||'');
 if(!emojiText.test(value))return esc(value);
 const parts=graphemeSegmenter?Array.from(graphemeSegmenter.segment(value),item=>item.segment):[...value];
 return parts.map(g=>{const url=emojiURL(g);return url?`<img class="emoji" alt="${esc(g)}" src="${url}">`:esc(g);}).join('');
}
function cleanHTML(raw){
 const doc=new DOMParser().parseFromString(String(raw||''),'text/html');
 const allowed=new Set(['B','STRONG','I','EM','U','S','BR','P','DIV','SPAN','FONT','UL','OL','LI','A']);
 function clean(n){if(n.nodeType===3)return richText(n.nodeValue);if(n.nodeType!==1)return '';if(n.tagName==='IMG'&&n.classList.contains('emoji'))return richText(n.getAttribute('alt')||'');if(['SCRIPT','STYLE','IFRAME','OBJECT','SVG','MATH','IMG'].includes(n.tagName))return '';const inner=[...n.childNodes].map(clean).join('');if(!allowed.has(n.tagName))return inner;let tag=n.tagName.toLowerCase();if(tag==='font')tag='span';let attrs='';if(tag==='a'){const id=n.getAttribute('data-open-material');if(id&&/^[a-zA-Z0-9_.:-]{1,200}$/.test(id)){attrs=` data-open-material="${esc(id)}" href="#material" class="inline-material"`;return `<a${attrs}>${inner}</a>`;}const u=n.getAttribute('href')||'';if(/^https?:\/\//i.test(u))attrs=` href="${esc(u)}" target="_blank" rel="noopener noreferrer"`;else tag='span';}const st=[];for(const k of ['color','background-color','font-weight','font-style','text-decoration','text-align']){const v=n.style?.getPropertyValue(k);if(v&&/^[#a-zA-Z0-9(),.%\s-]+$/.test(v)&&!v.includes('url'))st.push(k+':'+v);}if(st.length)attrs+=` style="${esc(st.join(';'))}"`;return `<${tag}${attrs}>${inner}${tag==='br'?'':`</${tag}>`}`;}
 return [...doc.body.childNodes].map(clean).join('');
}
const label=n=>n.html?cleanHTML(n.html):richText(n.title);
function mat(id){return S.project.materials.find(m=>m.id===id);}
function legacyAssetURL(m,preview=false){
 if(!m)return '';
 const aid=preview&&m.previewAsset?m.previewAsset:m.asset;if(aid){if(S.server)return '/media/'+aid+(S.pub?'?view='+encodeURIComponent(S.pub):'');return liveAssets.get(aid)||'';}
 return /^https?:\/\//i.test(m.url||'')?m.url:'';
}
async function hydrateAssets(project=S.project,server=S.server,assets=liveAssets){
 for(const m of project.materials)for(const key of ['asset','previewAsset']){const aid=m[key];if(!aid||server)continue;const data=project.portableAssets?.[aid];let blob;if(data){blob=dataBlob(data);await dbPut('asset:'+aid,blob);}else blob=await dbGet('asset:'+aid);if(blob)assets.set(aid,URL.createObjectURL(blob));}
 delete project.portableAssets;return assets;
}

function button(action,title,text=title,cls=''){return `<button type="button" data-action="${action}" title="${esc(title)}" class="${cls}">${text}</button>`;}
function legacyRenderShell(){
 $('#app').innerHTML=`<header class="topbar"><div class="brand"><span class="logo">⌁</span><div><strong>Pipeline Studio <span class="version-tag">0.2</span></strong><small>ИНТЕРАКТИВНЫЕ ПРОЦЕССЫ</small></div></div><div class="project-head"><strong id="project-title"></strong><div id="save-status" class="save-status"></div></div><div class="spacer"></div><div id="top-actions" class="row"></div></header><main class="workspace"><aside class="leftbar" id="left"></aside><section class="center"><div id="subbar" class="subbar"></div><div class="canvas-wrap"><div id="stage"><div id="world"><div id="frames"></div><svg id="edges"></svg><svg id="ink"></svg><div id="nodes"></div></div></div><div id="tools" class="toolrail"></div><div class="canvas-hint">Колесо — масштаб · пробел / средняя кнопка — панорама · Shift — выделение</div><div class="zoom-tools">${button('zoom-out','Уменьшить','−')}<span class="zoom-label" id="zoom-label"></span>${button('zoom-in','Увеличить','+')}${button('fit','Вписать видимую схему','⛶')}</div></div></section><aside id="inspector" class="rightbar"></aside></main>`;
 $('#app').addEventListener('click',onAppClick);$('#modal-root').addEventListener('click',e=>{const x=e.target.closest('[data-open-material]');if(x)openMaterial(x.dataset.openMaterial);});$('#app').addEventListener('change',onChange);$('#stage').addEventListener('pointerdown',onPointerDown);$('#stage').addEventListener('wheel',onWheel,{passive:false});$('#stage').addEventListener('dblclick',onDoubleClick);$('#stage').addEventListener('contextmenu',contextMenu);$('#stage').addEventListener('dragover',e=>e.preventDefault());$('#stage').addEventListener('drop',onDrop);
 document.addEventListener('keydown',onKey);document.addEventListener('keyup',e=>{if(e.code==='Space')S.space=false;});
 window.addEventListener('resize',()=>renderScene());window.addEventListener('beforeunload',e=>{if(S.dirty){e.preventDefault();e.returnValue='';}});
}
function legacyRender(){if(!S.project)return;$('#project-title').textContent=S.project.title;$('#app').classList.toggle('read-only',S.readOnly);renderTop();renderLeft();renderSubbar();renderTools();renderScene();renderInspector();updateStatus();}
function legacyRenderTop(){
 $('#top-actions').innerHTML=(S.locked?'<span class="reader-label">Опубликовано · просмотр</span>':button('preview',S.readOnly?'Вернуться к редактированию':'Режим просмотра',S.readOnly?'В редактор':'Режим просмотра'))+button('registry','Реестр материалов',`Материалы <span class="badge">${S.project.materials.length}</span>`)+(S.readOnly?'':button('publish','Опубликовать текущую версию','Опубликовать','primary'))+button('menu','Проект и экспорт','···','icon');
}
function legacyRenderSubbar(){const p=page();$('#subbar').innerHTML=`<span>${esc(p.title)}</span><small>${p.nodes.length} блоков · ${p.edges.length} связей</small><div class="spacer"></div><label class="row muted" style="font-size:11px"><input id="compact" type="checkbox" ${S.compact?'checked':''}> Уплотнять ветки</label>${button('expand-all','Раскрыть все группы','Раскрыть всё')}${button('collapse-all','Свернуть все группы','Свернуть всё')}`;}
function legacyRenderLeft(){
 const p=page(),h=C.hierarchy(p),q=S.search.toLowerCase();const results=q?p.nodes.filter(n=>(n.title+' '+(n.table?.cells.flat().filter(Boolean).map(c=>c.text).join(' ')||'')).toLowerCase().includes(q)):[];
 const nodeItem=(n,depth=0)=>`<span class="outline-node" style="padding-left:${8+depth*12}px" data-focus="${esc(n.id)}">${richText(n.title||'Без названия')}</span>`;
 const branch=(g,depth)=>`<div class="nav-row" style="padding-left:${depth*12}px"><button class="nav-item" data-toggle-group="${esc(g.id)}" aria-expanded="${!collapsed().has(g.id)}"><span>${collapsed().has(g.id)?'›':'⌄'}</span><span class="dot" style="background:${esc(g.color||'#7376e6')}"></span><strong>${esc(g.title)}</strong><span class="count">${h.members(g.id).length}</span></button>${S.readOnly?'':`<button class="nav-gear" data-edit-group="${esc(g.id)}" title="Настроить подпроцесс">···</button>`}</div>${collapsed().has(g.id)?'':(g.members||[]).map(id=>p.nodes.find(n=>n.id===id)).filter(Boolean).map(n=>nodeItem(n,depth+1)).join('')+h.children.get(g.id).map(c=>branch(c,depth+1)).join('')}`;
 $('#left').innerHTML=`<div class="caps row spread">Проект ${!S.readOnly?button('new-page','Добавить страницу','+','icon ghost'):''}</div><div class="pages">${S.project.pages.map((p,i)=>`<button class="page-item ${i===S.pageIndex?'active':''}" data-page="${i}">▱ &nbsp; ${esc(p.title)}</button>`).join('')}</div><div class="divider"></div><div class="caps row spread">Навигация ${S.readOnly?'':button('groups','Управление вложенными подпроцессами','⚙','icon ghost')}</div><input id="search" placeholder="Найти блок или текст…" value="${esc(S.search)}" style="margin:12px 0"><div id="outline">${q?`<small>Найдено: ${results.length}</small>`+results.map(n=>nodeItem(n)).join(''):h.roots.map(g=>branch(g,0)).join('')+`<small style="display:block;margin:14px 0 6px">Вне подпроцессов</small>`+p.nodes.filter(n=>!h.owner.has(n.id)&&!n.anchorId).map(n=>nodeItem(n)).join('')}</div><div class="left-footer">${button('help','Как пользоваться','? &nbsp; Как пользоваться','ghost')}<p>${S.server?'● Серверное хранилище':'● Локальный режим браузера'}<br>Без внешних библиотек и CDN</p></div>`;
 $('#search').addEventListener('input',e=>{S.search=e.target.value;const start=e.target.selectionStart;renderLeft();$('#search').focus();$('#search').setSelectionRange(start,start);renderScene();});
}
function legacyRenderTools(){
 const tools=[['select','Выделение (V)'],['pan','Панорама (H)'],['block','Добавить блок (B)'],['decision','Добавить условие'],['text','Добавить текстовое поле (T)'],['table','Добавить таблицу'],['image','Изображение'],['emoji','Эмодзи'],['pen','Карандаш (P)'],['line','Линия'],['arrow','Стрелка'],['rect','Прямоугольник'],['ellipse','Эллипс']];
 $('#tools').innerHTML=tools.filter(([t])=>!S.readOnly||['select','pan'].includes(t)).map(([t,title])=>`<button data-tool="${t}" title="${title}" class="${S.tool===t?'active':''}">${sign(t)}</button>`).join('')+(S.readOnly?'':`<div class="sep"></div>${button('undo','Отменить (Ctrl+Z)','↶')}${button('redo','Повторить (Ctrl+Y)','↷')}`);
}
function legacyTableHTML(n){const table=n.table;if(!table)return '';const cols=table.cells[0]?.length||1;const widths=table.widths||Array(cols).fill(1);const sum=widths.reduce((a,b)=>a+b,0)||cols;return `<table><colgroup>${Array.from({length:cols},(_,i)=>`<col style="width:${100*(widths[i]||1)/sum}%">`).join('')}</colgroup><tbody>${table.cells.map(row=>'<tr>'+row.map(c=>!c?'':`<td rowspan="${c.rowspan||1}" colspan="${c.colspan||1}" style="background:${esc(c.fill||'#ffffff')};text-align:${esc(c.align||'left')};font-weight:${c.bold?'700':'inherit'}">${c.html?cleanHTML(c.html):richText(c.text)}${c.material?` <span data-open-material="${esc(c.material)}" title="Открыть связанный материал" style="cursor:pointer;color:#555ce9">↗</span>`:''}</td>`).join('')+'</tr>').join('')}</tbody></table>`;}
function legacyNodeHTML(n,print=false){
 const summary=n.type==='summary';const icon=n.type==='image'?assetURL(mat(n.imageMaterial)):null;const picked=S.selected.has(n.id);const badges=(n.materials||[]).filter(id=>mat(id));const counts={};for(const id of badges){const k=mat(id).kind;counts[k]=(counts[k]||0)+1;}
 const body=summary?`<div class="node-label">${richText(n.title)}</div><div class="summary-sub">${n.count} блоков · нажмите, чтобы раскрыть</div>`:n.type==='table'?`<div class="table-title">${label(n)}</div>${S.folded.has(n.id)?`<div class="summary-sub" style="padding:8px 12px">${n.table.cells.length} строк · таблица свёрнута</div>`:tableHTML(n)}`:n.type==='image'?`<img class="photo" alt="${esc(n.title)}" src="${esc(icon||'')}">`:`<div class="node-label" style="text-align:${esc(n.align||'center')};font-weight:${n.bold?'700':'400'};font-style:${n.italic?'italic':'normal'};${n.underline?'text-decoration:underline;':''}${safe?`width:${safe.x*100}%;max-height:${safe.y*100}%;margin-top:${(safe.offset||0)*n.h*2}px`:''}">${label(n)}</div>`;
 const handles=print||S.readOnly||summary?'':C.ports(n).map(p=>`<span class="port ${p.id.includes('-')?'special':''}" data-port="${esc(p.id)}" data-owner="${esc(n.id)}" title="Фиксированный порт: ${esc(portLabels[p.side]||p.side)}" style="left:${p.x*100}%;top:${p.y*100}%"></span>`).join('')+`<span class="resize" data-resize="${esc(n.id)}" ${n.autoSize?'hidden':''}></span>`;
 const attached=(n.icons||[]).map(ic=>`<img class="attached-icon" alt="Иконка" src="${esc(ic.src||assetURL(mat(ic.material)))}" style="left:${ic.x??-18}px;top:${ic.y??-18}px;width:${ic.w||36}px;height:${ic.h||36}px">`).join('');
 const mh=!print&&badges.length?`<div class="material-badges">${Object.entries(counts).map(([k,c])=>`<button data-node-material="${esc(n.id)}" data-kind="${esc(k)}" title="${esc(k==='video'?'Смотреть видео':k==='image'?'Изображения':k==='link'?'Ссылки':'Материалы')}">${sign(k)} ${c}</button>`).join('')}</div>`:'';
 return `<div class="node ${esc(n.type)} ${picked&&!print?'selected':''} ${badges.length?'has-materials':''} ${S.search&&n.title.toLowerCase().includes(S.search.toLowerCase())?'search-hit':''}" data-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px;background:${esc(n.fill||'#fff')};border-color:${esc(n.stroke||'#9aa8bf')};font-size:${n.fontSize||13}px"><div class="node-body">${body}</div>${attached}${mh}${handles}</div>`;
}
function legacyRenderScene(){
 if(!page())return;S.display=C.display(page(),collapsed(),S.compact,S.folded,{collapsedRows:collapsedRows()});
 const d=S.display;$('#frames').innerHTML=d.frames.map(f=>`<div class="group-frame" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px;border-color:${esc(f.color)}55"><button class="group-label" data-toggle-group="${esc(f.id)}" style="color:${esc(f.color)}" title="Свернуть / раскрыть подпроцесс">${collapsed().has(f.id)?"›":"⌄"} ${esc(f.title)}</button></div>`).join('');
 $('#nodes').innerHTML=d.nodes.map(n=>nodeHTML(n)).join('');renderEdges();renderInk();transform();
}
function legacyRenderEdges(){
 const ns=new Map(S.display.nodes.map(n=>[n.id,n]));
 $('#edges').innerHTML=`<defs><marker id="arrowhead" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto-start-reverse" markerUnits="strokeWidth"><path d="M0 0L8 4L0 8Z" fill="context-stroke"/></marker></defs>`+S.display.edges.map(e=>{
  const p=C.edgePath(e,ns);if(!p)return '';const selected=S.selectedEdge===e.id;
  return `<path style="${e.stroke?'stroke:'+esc(color):''}" class="edge ${selected?'selected':''}" d="${p.d}" ${e.arrow?'marker-end="url(#arrowhead)"':''} ${e.dashed?'stroke-dasharray="6 4"':''}/><path class="edge-hit" data-edge="${esc(e.id)}" d="${p.d}"/><text class="edge-label" data-edge="${esc(e.id)}" x="${p.x}" y="${p.y-7}" text-anchor="middle">${esc(e.label||'')}${e.count>1?' ×'+e.count:''}</text>${selected&&!S.readOnly&&!e.proxy?p.controls.map((w,i)=>`<circle class="route-handle" data-route-edge="${esc(e.id)}" data-route-index="${i}" cx="${w.x}" cy="${w.y}" r="${6/Math.max(.3,S.view.z)}"><title>Точка ${i+1}: перетащить; Shift + двойной щелчок — удалить</title></circle>`).join(''):''}`;
 }).join('');
}
function inkData(stroke){let pts=stroke.points;if(stroke.anchor){const host=S.display.nodes.find(n=>n.id===stroke.anchor);if(!host)return null;pts=pts.map(p=>({x:p.x+host.x,y:p.y+host.y}));}if(!pts?.length)return null;const a=pts[0],b=pts.at(-1);if(stroke.type==='rect')return {tag:'rect',attrs:`x="${Math.min(a.x,b.x)}" y="${Math.min(a.y,b.y)}" width="${Math.abs(b.x-a.x)}" height="${Math.abs(b.y-a.y)}"`};if(stroke.type==='ellipse')return {tag:'ellipse',attrs:`cx="${(a.x+b.x)/2}" cy="${(a.y+b.y)/2}" rx="${Math.abs(b.x-a.x)/2}" ry="${Math.abs(b.y-a.y)/2}"`};return {tag:'path',attrs:`d="${pts.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join(' ')}"`};}
function strokeHTML(s,print=false){const d=inkData(s);return d?`<${d.tag} ${d.attrs} fill="none" stroke="${esc(s.color)}" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round" ${s.type==='arrow'?'marker-end="url(#ink-arrow)"':''} data-drawing="${esc(s.id)}" style="pointer-events:${print?'none':isClosedDrawing(s)?'visible':'stroke'};cursor:${S.readOnly||s.editLocked?'pointer':'move'}"/>`:'';}
const sceneMarkup=new WeakMap(),nodeMarkup=new WeakMap();
function setSceneMarkup(el,markup){if(sceneMarkup.get(el)===markup)return;el.innerHTML=markup;sceneMarkup.set(el,markup);}
function v074RenderInk(overrides){
 const list=page().drawings||[];setSceneMarkup($('#ink'),`<defs><marker id="ink-arrow" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z" fill="context-stroke"/></marker></defs>`+list.filter(s=>(!S.display.labelScope||s.anchor)&&(!s.legacy||(!S.compact&&collapsed().size===0))).map(s=>strokeHTML(overrides?.has(s.id)?{...s,points:overrides.get(s.id)}:s)).join('')+'<path id="draft-stroke" fill="none" stroke="#555ce9" stroke-width="3" stroke-linecap="round"/>');
}
function transform({translationOnly=false}={}){const v=S.view;$('#world').style.transform=`translate(${v.x}px,${v.y}px) scale(${v.z})`;
 const grid=$('#stage');if(S.editModes?.grid){const unit=Math.max(2,Number(S.editModes.gridSize)||20)*v.z,step=unit*Math.max(1,Math.ceil(8/unit));grid.style.backgroundSize=`${step}px ${step}px`;grid.style.backgroundPosition=`${v.x}px ${v.y}px`;}else{grid.style.backgroundSize='22px 22px';grid.style.backgroundPosition='0 0';}
 if(translationOnly)return;
 $('#zoom-label').textContent=Math.round(v.z*100)+'%';
 updateNodeControls();renderConnectionPreview();renderSourceLeaders();
}
function legacySceneBounds(p,d){
 const rects=[...d.nodes,...d.frames];const edgeNodes=new Map(d.nodes.map(n=>[n.id,n]));for(const e of d.edges){const path=C.edgePath(e,edgeNodes);for(const pt of path?.points||[])rects.push({x:pt.x-4,y:pt.y-4,w:8,h:8});}for(const n of d.nodes)for(const ic of n.icons||[])rects.push({x:n.x+(ic.x||0),y:n.y+(ic.y||0),w:ic.w||36,h:ic.h||36});
 for(const stroke of p.drawings||[]){if(d.labelScope&&!stroke.anchor)continue;if(stroke.legacy&&(S.compact||(S.collapsed[p.id]?.size||0)>0))continue;const host=stroke.anchor?d.nodes.find(n=>n.id===stroke.anchor):null;if(stroke.anchor&&!host)continue;for(const pt of stroke.points||[])rects.push({x:pt.x+(host?.x||0)-4,y:pt.y+(host?.y||0)-4,w:8,h:8});}
 return C.bounds(rects);
}
function fit(ids){const nodes=ids?S.display.nodes.filter(n=>ids.includes(n.id)):S.display.nodes;if(!nodes.length)return;const b=ids?C.bounds(nodes):sceneBounds(page(),S.display,true),st=$('#stage').getBoundingClientRect();const z=Math.max(.025,Math.min(1.3,(st.width-140)/(b.w+40),(st.height-100)/(b.h+40)));S.view={z,x:(st.width-b.w*z)/2-b.x*z+25,y:(st.height-b.h*z)/2-b.y*z};transform();}
function legacyFocusNode(id){const n=page().nodes.find(n=>n.id===id);if(!n)return;const h=C.hierarchy(page()),owner=h.owner.get(n.anchorId||id);for(const gid of h.ancestors(owner))collapsed().delete(gid);S.selected=new Set([id]);S.selectedEdge=null;S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();render();const d=S.display.nodes.find(n=>n.id===id);if(d){const st=$('#stage').getBoundingClientRect(),z=Math.min(1.2,Math.max(.45,(st.width-100)/d.w));S.view={z,x:st.width/2-(d.x+d.w/2)*z,y:st.height/2-(d.y+d.h/2)*z};transform();}}
function legacyToggleGroup(id){
 const old=S.display.frames.find(f=>f.id===id),before=old?{x:old.x,y:old.y}:null;
 if(!S.readOnly)checkpoint();if(collapsed().has(id))collapsed().delete(id);else collapsed().add(id);
 S.selected.clear();S.selectedEdge=null;S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();render();
 const after=S.display.frames.find(f=>f.id===id);if(before&&after){S.view.x+=(before.x-after.x)*S.view.z;S.view.y+=(before.y-after.y)*S.view.z;transform();}
}
function field(label,id,value,type='text'){return `<label class="field">${label}<input id="${id}" type="${type}" value="${esc(value)}"></label>`;}
function legacyRenderInspector(){
 const p=page(),n=selected();
 if(S.selectedDrawing){const s=p.drawings.find(s=>s.id===S.selectedDrawing);if(s){$('#inspector').innerHTML=`<div class="caps">Рисунок</div><h2 style="margin-top:12px">${esc(s.type)}</h2><p class="muted">${s.anchor?'Привязан к блоку':'Свободный объект на холсте'}</p>${S.readOnly?'':`<div class="grid2">${field('Цвет','stroke-color',s.color,'color')}${field('Толщина','stroke-width',s.width,'number')}</div>${button('delete','Удалить рисунок','Удалить','danger full')}`}`;return;}}
 if(S.selectedEdge){const e=p.edges.find(e=>e.id===S.selectedEdge);if(e){const src=p.nodes.find(n=>n.id===e.source),dst=p.nodes.find(n=>n.id===e.target);$('#inspector').innerHTML=`<div class="caps">Фиксированная связь</div><h3 style="margin:15px 0">${esc(src.title)} → ${esc(dst.title)}</h3><p class="muted">Стороны подключения сохраняются при перемещении. Здесь можно изменить их вручную.</p>${S.readOnly?`<p>${esc(e.label)}</p>`:`<div class="stack">${field('Подпись','edge-label',e.label)}<label class="field">Выход<select id="edge-source-port">${C.ports(src).map(p=>`<option value="${esc(p.id)}" ${p.id===e.sourcePort?'selected':''}>${esc(portLabels[p.side]||p.side)} · ${Math.round((p.side==='left'||p.side==='right'?p.y:p.x)*100)}%</option>`).join('')}</select></label><label class="field">Вход<select id="edge-target-port">${C.ports(dst).map(p=>`<option value="${esc(p.id)}" ${p.id===e.targetPort?'selected':''}>${esc(portLabels[p.side]||p.side)} · ${Math.round((p.side==='left'||p.side==='right'?p.y:p.x)*100)}%</option>`).join('')}</select></label><label><input id="edge-arrow" type="checkbox" ${e.arrow?'checked':''}> Стрелка</label><label><input id="edge-dashed" type="checkbox" ${e.dashed?'checked':''}> Пунктир</label>${routeInspector(e)}${button('delete','Удалить связь','Удалить связь','danger')}</div>`}`;return;}}
 if(S.selected.size>1){$('#inspector').innerHTML=`<div class="caps">Множественное выделение</div><h2 style="margin-top:15px">${S.selected.size} блоков</h2><p class="table-editor-hint muted">Shift + щелчок добавляет блок к выделению. Shift + движение по пустому холсту выделяет рамкой.</p>${S.readOnly?'':`<div class="stack">${button('group','Объединить выбранные блоки в подпроцесс','Создать подпроцесс','primary')}${arrangeButtons()}${button('duplicate','Дублировать выделение','Дублировать')}${button('delete','Удалить выделенные блоки','Удалить','danger')}</div>`}`;return;}
 if(!n){$('#inspector').innerHTML=`<div class="empty-inspector"><div class="empty-icon">◇</div><h3>Ваш процесс, наглядно</h3><p class="muted">Выберите блок, чтобы ${S.readOnly?'открыть связанные материалы.':'изменить оформление, прикрепить материалы или настроить таблицу.'}</p><div class="stat-grid"><div class="stat"><strong>${p.nodes.length}</strong><small>блоков на странице</small></div><div class="stat"><strong>${p.edges.length}</strong><small>фиксированных связей</small></div></div></div><div class="caps">Возможности</div><div class="tip">✓ Видео поверх схемы<br>✓ Центральный реестр материалов<br>✓ Объединение ячеек<br>✓ Цветные эмодзи в PDF<br>✓ Привязанные изображения<br>✓ Рисование на холсте</div><div class="divider"></div>${S.readOnly?'':button('import','Импорт схемы или проекта','Импорт draw.io / JSON','full')}<p class="tip">${S.server?'Загруженные файлы хранятся под устойчивыми ID на этом сервере.':'Файлы и схема сохраняются в этом браузере. Для передачи используйте экспорт с файлами.'}</p>`;return;}
 const mats=(n.materials||[]).map(mat).filter(Boolean);const base=`<div class="row spread"><span class="caps">${esc(n.type==='table'?'Таблица':n.type==='image'?'Изображение':'Блок процесса')}</span>${S.readOnly?'':button('duplicate','Дублировать','⧉','icon ghost')}</div>`;
 const ms=`<div class="divider"></div><div class="row spread"><h3>Материалы <span class="badge">${mats.length}</span></h3>${S.readOnly?'':button('attach','Прикрепить материал','+','icon')}</div><div class="stack">${mats.map(m=>`<div class="material-row"><span>${sign(m.kind)}</span><div class="info"><strong>${esc(m.title)}</strong><small>${esc(m.kind)} · версия ${m.version||1}</small></div><button class="icon" data-open-material="${esc(m.id)}" title="Открыть">↗</button>${S.readOnly?'':`<button class="icon ghost" data-detach="${esc(m.id)}" title="Отвязать от блока">×</button>`}</div>`).join('')||'<small>Материалов пока нет</small>'}</div>`;
 if(S.readOnly){$('#inspector').innerHTML=base+`<h2 style="margin-top:20px;font-size:17px">${richText(n.title)}</h2>`+(n.type==='table'?button('table-view','Открыть таблицу','Открыть таблицу','full'):'')+ms;return;}
 $('#inspector').innerHTML=base+`<div class="stack" style="margin-top:14px"><label class="field">Название / текст<textarea id="node-title" rows="4">${esc(n.title)}</textarea></label><div class="row">${button('emoji-text','Вставить эмодзи в текст','☺ Эмодзи')}${button('edit-text','Расширенный редактор текста','Текст')}</div><div class="grid2">${field('Заливка','node-fill',n.fill==='transparent'?'#ffffff':n.fill,'color')}${field('Обводка','node-stroke',n.stroke==='transparent'?'#ffffff':n.stroke,'color')}</div><div class="grid2">${field('Ширина','node-width',n.w,'number')}${field('Высота','node-height',n.h,'number')}</div><div class="grid2">${field('Размер текста','node-font',n.fontSize||13,'number')}<label class="field">Выравнивание<select id="node-align">${['left','center','right'].map((v,i)=>`<option value="${v}" ${n.align===v||!n.align&&v==='center'?'selected':''}>${['Слева','По центру','Справа'][i]}</option>`).join('')}</select></label></div><div class="row">${button('bold','Полужирный','<b>B</b>',n.bold?'active':'')}${button('italic','Курсив','<i>I</i>',n.italic?'active':'')}${button('auto-height','Подобрать высоту по содержимому','Автовысота')}</div>${n.type==='table'?`<div class="row">${button('table-edit','Редактор таблицы: объединение и разъединение','Редактор таблицы','primary')}${button('table-fold','Свернуть / раскрыть таблицу',S.folded.has(n.id)?'⌄':'−')}</div>`:''}<div class="row">${button('icon-upload','Загрузить иконку, связанную с блоком','▧ Иконка')}${button('icon-emoji','Прикрепить эмодзи как иконку','☺')}</div>${(n.icons||[]).length?`<div class="notice">Иконок: ${n.icons.length}. Настройте смещение и размер ниже.<div class="grid2">${field('X иконки','icon-x',n.icons.at(-1).x??-18,'number')}${field('Y иконки','icon-y',n.icons.at(-1).y??-18,'number')}${field('Размер','icon-size',n.icons.at(-1).w||36,'number')}${button('remove-icon','Удалить последнюю иконку','Удалить')}</div></div>`:''}${n.type==='image'?`<label class="field">Привязка изображения к блоку<select id="image-anchor"><option value="">Свободное изображение</option>${p.nodes.filter(x=>x.id!==n.id&&!x.anchorId&&x.type!=='image').map(x=>`<option value="${esc(x.id)}" ${n.anchorId===x.id?'selected':''}>${esc(x.title.slice(0,60))}</option>`).join('')}</select></label>`:''}<label class="field">Подпроцесс<select id="node-group"><option value="">Вне подпроцессов</option>${C.hierarchy(p).flat.map(({group:g,path})=>`<option value="${esc(g.id)}" ${g.members.includes(n.id)?'selected':''}>${esc(path)}</option>`).join('')}</select></label></div>`+ms+`<div class="divider"></div><div class="row">${button('group','Создать подпроцесс из выделения','Подпроцесс')}${button('group-edit','Настроить родительский подпроцесс','⚙')}${button('delete','Удалить блок','Удалить','danger')}</div><div class="node-id" style="margin-top:18px">ID: ${esc(n.id)}</div>`;
}
function worldPoint(e){const r=$('#stage').getBoundingClientRect();return {x:(e.clientX-r.left-S.view.x)/S.view.z,y:(e.clientY-r.top-S.view.y)/S.view.z};}
function nodeCenter(){const r=$('#stage').getBoundingClientRect();return {x:(r.width/2-S.view.x)/S.view.z,y:(r.height/2-S.view.y)/S.view.z};}
function legacyMakeNode(type,x,y){
 const title={block:'',decision:'Условие',text:'Текст',table:'Новая таблица',ellipse:'Событие',image:'Изображение'}[type]||'';
 const n={id:C.uid('node'),type,title,html:'',x,y,w:type==='table'?510:200,h:type==='table'?170:type==='text'?70:90,fill:type==='text'?'transparent':'#ffffff',stroke:type==='text'?'transparent':'#a5b2c9',fontSize:14,materials:[],icons:[],ports:C.ports({}),group:null};
 if(type==='table')n.table={cells:Array.from({length:3},(_,r)=>Array.from({length:3},(_,c)=>({text:r===0?['Этап','Результат','Комментарий'][c]:'',rowspan:1,colspan:1,fill:r===0?'#eff2ff':'#ffffff'}))),widths:[170,170,170]};
 return n;
}
function legacyAddNode(type,point=nodeCenter()){change(()=>{const n=makeNode(type,point.x,point.y);page().nodes.push(n);S.selected=new Set([n.id]);if(S.compact){S.compact=false;collapsed().clear();}S.tool='select';});fit([...S.selected]);}
function v4SetTool(t){if(S.readOnly&&!['select','pan'].includes(t))return;if(t==='image'){pickFiles('image/*',false).then(fs=>fs.length&&insertImages(fs));return;}if(t==='emoji'){emojiPicker(g=>{const p=nodeCenter();change(()=>{const n=makeNode('text',p.x,p.y);n.title=g;n.w=100;n.h=100;n.fontSize=54;page().nodes.push(n);S.selected=new Set([n.id]);S.compact=false;collapsed().clear();});fit([...S.selected]);});return;}S.tool=t;renderTools();$('#stage').style.cursor=t==='pan'?'grab':['pen','line','arrow','rect','ellipse'].includes(t)?'crosshair':'default';}
async function legacyOnAppClick(e){
 try{
  const tool=e.target.closest('[data-tool]');if(tool)return setTool(tool.dataset.tool);
  const pp=e.target.closest('[data-page]');if(pp){switchPage(Number(pp.dataset.page));S.selected.clear();S.selectedEdge=null;S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();S.search='';render();fit();return;}
  const ge=e.target.closest('[data-edit-group]');if(ge)return groupEditor(ge.dataset.editGroup);const tg=e.target.closest('[data-toggle-group]');if(tg)return toggleGroup(tg.dataset.toggleGroup);
  const focus=e.target.closest('[data-focus]');if(focus)return focusNode(focus.dataset.focus);
  const om=e.target.closest('[data-open-material]');if(om)return openMaterial(om.dataset.openMaterial);
  const detach=e.target.closest('[data-detach]');if(detach){if(selected()?.editLocked)return;change(()=>selected().materials=selected().materials.filter(id=>id!==detach.dataset.detach));return;}
  const badge=e.target.closest('[data-node-material]');if(badge){e.stopPropagation();const n=S.display.nodes.find(n=>n.id===badge.dataset.nodeMaterial);if(n)showNodeMaterials(n,badge.dataset.kind);return;}
  const a=e.target.closest('[data-action]');if(a)return await action(a.dataset.action);
  if(S.justDragged){S.justDragged=false;return;}
  const nd=e.target.closest('[data-node]');if(nd){const n=S.display.nodes.find(n=>n.id===nd.dataset.node);if(n?.type==='summary')toggleGroup(n.groupId);}
 }catch(err){toast(err.message,7000);}
}
async function legacyAction(a){
 const n=selected();
 if(S.readOnly&&['group-edit','groups','route-add','route-clear'].includes(a))return;
 if(a==='fit')return fit();if(a==='zoom-in'||a==='zoom-out'){const r=$('#stage').getBoundingClientRect();zoom(a==='zoom-in'?1.2:1/1.2,r.width/2,r.height/2);return;}
 if(a==='undo')return undo();if(a==='redo')return redo();
 if(a==='preview'){if(S.locked)return;if(!S.readOnly)await save();S.readOnly=!S.readOnly;S.tool='select';render();return;}
 if(a==='expand-all'){collapsed().clear();render();fit();return;}if(a==='collapse-all'){page().groups.forEach(g=>collapsed().add(g.id));render();fit();return;}
 if(a==='groups')return groupsDialog();if(a==='group-edit')return groupEditor(C.hierarchy(page()).owner.get(n?.id));if(a.startsWith('arrange-'))return arrangeSelection(a.slice(8));if(a==='route-add')return addRoutePoint();if(a==='route-clear')return resetRoute();if(a==='menu')return projectMenu();if(a==='help')return help();if(a==='registry')return registry();if(a==='publish')return publish();if(a==='import')return importFile();
 if(a==='new-page'){inputDialog('Новая страница','Название', 'Новый процесс',title=>change(()=>{S.project.pages.push(C.createPage(title));switchPage(S.project.pages.length-1);S.selected.clear();}));return;}
 if(a==='rename-project'){inputDialog('Название проекта','Название',S.project.title,title=>change(()=>S.project.title=title));return;}
 if(a==='rename-page'){inputDialog('Название страницы','Название',page().title,title=>change(()=>page().title=title));return;}
 if(a==='layout'){closeModal();change(()=>{S.project.pages[S.pageIndex]=C.autoLayout(page());collapsed().clear();S.compact=false;});fit();return;}
 if(a==='layout-group'&&n){const g=page().groups.find(g=>g.members.includes(n.id));change(()=>S.project.pages[S.pageIndex]=C.autoLayout(page(),g?.id));render();fit();return;}
 if(a==='original-positions'){change(()=>{page().nodes.forEach(n=>{if(n.original&&!n.editLocked){n.x=n.original.x;n.y=n.original.y;n.offsetX=0;n.offsetY=0;}});S.compact=false;collapsed().clear();});closeModal();fit();return;}
 if(a==='save'){await save();toast('Сохранено');return;}
 if(a==='export-json')return exportJSON();if(a==='portable-view')return exportHTML(true);if(a==='portable-edit')return exportHTML(false);
 if(a==='server-backup'){await save();downloadURL('/api/backup','pipeline-backup.zip');return;}
 if(a==='print')return printDialog();if(a==='report')return importReport();
 if(a==='delete'){if(S.readOnly)return;if(S.selectedDrawing){change(()=>{page().drawings=page().drawings.filter(s=>s.id!==S.selectedDrawing);S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();});return;}if(S.selectedEdge){change(()=>{page().edges=page().edges.filter(e=>e.id!==S.selectedEdge);S.selectedEdge=null;});return;}if(!S.selected.size)return;confirmDialog('Удалить выделение?',`Блоков: ${S.selected.size}. Связанные линии также будут удалены. Самих материалов это не удалит.`,()=>change(()=>{const ids=new Set(S.selected);for(const v of page().nodes)if(ids.has(v.anchorId))ids.add(v.id);page().nodes=page().nodes.filter(v=>!ids.has(v.id));page().edges=page().edges.filter(e=>!ids.has(e.source)&&!ids.has(e.target));page().groups.forEach(g=>g.members=g.members.filter(id=>!ids.has(id)));page().drawings=page().drawings.filter(s=>!ids.has(s.anchor));S.selected.clear();}));return;}
 if(a==='duplicate'&&S.selected.size){change(()=>{const result=C.duplicateSelection(page(),S.selected);S.project.pages[S.pageIndex]=result.page;S.selected=new Set(result.ids);});return;}
 if(a==='group'&&S.selected.size){
  const ids=page().nodes.filter(n=>S.selected.has(n.id)&&!n.anchorId).map(n=>n.id);if(!ids.length)return toast('Выберите текстовый блок или самостоятельный этап');
  const h=C.hierarchy(page()),owners=new Set(ids.map(id=>h.owner.get(id)||null)),parentId=owners.size===1?[...owners][0]:null;
  inputDialog('Новый подпроцесс','Название'+(parentId?' · внутри '+h.byId.get(parentId).title:''),'Подпроцесс',title=>change(()=>{
   const gid=C.uid('group');page().groups.forEach(g=>g.members=g.members.filter(id=>!ids.includes(id)));page().groups.push({id:gid,title,members:ids,parentId,color:parentId?h.byId.get(parentId).color:'#7376e6',order:page().groups.length});
   ids.forEach(id=>page().nodes.find(n=>n.id===id).group=gid);for(const id of h.ancestors(parentId))collapsed().delete(id);S.selected.clear();collapsed().add(gid);S.compact=true;
  }));return;
 }
 if(a==='ungroup'&&n){change(()=>{page().groups.forEach(g=>g.members=g.members.filter(id=>id!==n.id));n.group=null;});return;}
 if(a==='attach'&&n)return attachDialog(n.id);
 if(a==='table-edit'&&n?.table)return tableEditor(n);if(a==='table-view'&&n?.table){modal(n.title,`<div class="node table" style="position:static;width:100%;height:auto;user-select:text">${tableHTML(n)}</div>`,'');return;}
 if(a==='table-fold'&&n){if(S.folded.has(n.id))S.folded.delete(n.id);else S.folded.add(n.id);render();return;}
 if(a==='bold'&&n){change(()=>{n.bold=!n.bold;});return;}if(a==='italic'&&n){change(()=>{n.italic=!n.italic;});return;}
 if(a==='auto-height'&&n){autoHeight(n);return;}
 if(a==='edit-text'&&n){editText(n);return;}
 if(a==='emoji-text'&&n){emojiPicker(g=>change(()=>{n.title+=g;n.html='';}));return;}
 if(a==='icon-emoji'&&n){emojiPicker(g=>change(()=>n.icons.push({id:C.uid('icon'),src:emojiURL(g),x:-18,y:-18,w:36,h:36})));return;}
 if(a==='remove-icon'&&n){change(()=>n.icons.pop());return;}
 if(a==='icon-upload'&&n){const fs=await pickFiles('image/*',false);if(!fs.length)return;const m=await uploadFile(fs[0]);change(()=>n.icons.push({id:C.uid('icon'),material:m.id,x:-18,y:-18,w:40,h:40}));return;}
 if(a==='draw-settings'){drawingSettings();return;}
}
function autoHeight(n){const el=$(`[data-node="${CSS.escape(n.id)}"]`);if(!el)return;const height=n.table?(el.querySelector('table')?.scrollHeight||40)+el.querySelector('.table-title').offsetHeight+((n.materials||[]).length?30:4):(el.querySelector('.node-label')?.scrollHeight||30)+28+((n.materials||[]).length?28:0);change(()=>n.h=Math.max(40,height));}
function legacyOnChange(e){
 if(e.target.id==='compact'){S.compact=e.target.checked;render();fit();return;}if(S.readOnly)return;
 const n=selected(),id=e.target.id,v=e.target.value;
 if(id.startsWith('node-')&&n){change(()=>{if(id==='node-title'){n.title=v;n.html='';}if(id==='node-fill')n.fill=v;if(id==='node-stroke')n.stroke=v;if(id==='node-width')n.w=Math.max(40,Math.min(4000,Number(v)||200));if(id==='node-height')n.h=Math.max(25,Math.min(10000,Number(v)||80));if(id==='node-font')n.fontSize=Math.max(8,Math.min(160,Number(v)||14));if(id==='node-align')n.align=v;if(id==='node-group'){page().groups.forEach(g=>g.members=g.members.filter(id=>id!==n.id));if(v){const g=page().groups.find(g=>g.id===v);g.members.push(n.id);for(const gid of C.hierarchy(page()).ancestors(v))collapsed().delete(gid);}n.group=v||null;}});return;}
 if(id.startsWith('icon-')&&n?.icons.length){change(()=>{const ic=n.icons.at(-1);if(id==='icon-x')ic.x=Number(v)||0;if(id==='icon-y')ic.y=Number(v)||0;if(id==='icon-size')ic.w=ic.h=Math.max(12,Math.min(600,Number(v)||36));});return;}
 if(id==='image-anchor'&&n){const target=S.display.nodes.find(nn=>nn.id===v),self=S.display.nodes.find(nn=>nn.id===n.id);change(()=>{n.anchorId=v||null;if(target){n.anchorX=self.x-target.x;n.anchorY=self.y-target.y;}else if(self){n.x=self.x;n.y=self.y;}n.offsetX=n.offsetY=0;});return;}
 if(id.startsWith('edge-')&&S.selectedEdge){const edge=page().edges.find(x=>x.id===S.selectedEdge);if(edge)change(()=>{if(id==='edge-label')edge.label=v;if(id==='edge-source-port')edge.sourcePort=v;if(id==='edge-target-port')edge.targetPort=v;if(id==='edge-arrow')edge.arrow=e.target.checked;if(id==='edge-dashed')edge.dashed=e.target.checked;});return;}
 if(id.startsWith('stroke-')&&S.selectedDrawing){const d=page().drawings.find(s=>s.id===S.selectedDrawing);if(d)change(()=>{if(id==='stroke-color')d.color=v;if(id==='stroke-width')d.width=Math.max(1,Math.min(30,Number(v)||3));});}
}
function zoom(factor,cx,cy){const old=S.view.z,z=Math.max(.025,Math.min(4,old*factor));S.view.x=cx-(cx-S.view.x)*z/old;S.view.y=cy-(cy-S.view.y)*z/old;S.view.z=z;transform();}
function onWheel(e){if(e.target.closest('textarea,input'))return;e.preventDefault();const r=$('#stage').getBoundingClientRect();if(e.shiftKey&&!e.ctrlKey){S.view.x-=e.deltaY;transform();return;}zoom(Math.exp(-e.deltaY*.0015),e.clientX-r.left,e.clientY-r.top);}
function legacyOnPointerDown(e){
 if(e.target.closest('button,a'))return;const target=e.target,wp=worldPoint(e);S.justDragged=false;
 if(e.button===1||S.space||S.tool==='pan'){
  e.preventDefault();const initial={...S.view};startDrag(e,ev=>{S.view.x=initial.x+ev.clientX-e.clientX;S.view.y=initial.y+ev.clientY-e.clientY;transform();});return;
 }
 if(e.button!==0)return;
 const routeHandle=target.closest('[data-route-index]');
 if(routeHandle&&!S.readOnly){
  e.preventDefault();
  const edge=page().edges.find(x=>x.id===routeHandle.dataset.routeEdge),i=Number(routeHandle.dataset.routeIndex);
  if(!edge?.waypoints?.[i]||edge.editLocked)return;
  const source=S.display.nodes.find(x=>x.id===edge.source),shown=S.display.edges.find(x=>x.id===edge.id);
  if(!source||!shown)return;
  const origin=C.endpoint(source,edge.sourcePort,'right');
  dragConnectionRoute(e,edge,event=>{
   const point=worldPoint(event),candidate=C.clone(shown);
   candidate.waypoints[i]={dx:point.x-origin.x,dy:point.y-origin.y};
   return candidate;
  },'Точка остановлена у блока или другой связи.');
  return;
 }
 const handle=target.closest('[data-port]');
 if(handle&&!S.readOnly){e.preventDefault();const owner=handle.dataset.owner,pid=handle.dataset.port;const d=S.display.nodes.find(n=>n.id===owner);const p=C.endpoint(d,pid,'right');startDrag(e,ev=>{const q=worldPoint(ev);$('#draft-stroke').setAttribute('d',`M${p.x},${p.y}L${q.x},${q.y}`);},ev=>{const t=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('[data-port]');$('#draft-stroke').setAttribute('d','');if(t&&(t.dataset.owner!==owner||t.dataset.port!==pid))change(()=>page().edges.push({id:C.uid('edge'),source:owner,target:t.dataset.owner,sourcePort:pid,targetPort:t.dataset.port,label:'',arrow:true,dashed:false}));});return;}
 if(['pen','line','arrow','rect','ellipse'].includes(S.tool)&&!S.readOnly){
  e.preventDefault();const st={id:C.uid('stroke'),type:S.tool,points:[wp],color:S.drawColor,width:S.drawWidth,anchor:null};const anchor=S.anchorDrawing&&selected()?S.display.nodes.find(n=>n.id===selected().id):null;
  startDrag(e,ev=>{const q=worldPoint(ev);if(st.type==='pen'){const prev=st.points.at(-1);if(Math.hypot(q.x-prev.x,q.y-prev.y)>1.5/S.view.z)st.points.push(q);}else st.points=[wp,q];$('#ink').querySelector('.draft-ink')?.remove();$('#ink').insertAdjacentHTML('beforeend',strokeHTML(st).replace('data-drawing=', 'class="draft-ink" data-drawing='));},event=>{
   if(event.type!=='pointerup'||st.points.length<2){$('#ink .draft-ink')?.remove();renderInk();return;}
   if(anchor){st.anchor=anchor.id;st.points=st.points.map(p=>({x:p.x-anchor.x,y:p.y-anchor.y}));}
   change(()=>{page().drawings.push(st);S.selectedDrawing=st.id;S.selected.clear();if(isClosedDrawing(st)){S.tool='select';$('#stage').style.cursor='default';}});
  });return;
 }
 if(['block','decision','text','table'].includes(S.tool)&&!S.readOnly){addNode(S.tool,wp);return;}
 const resize=target.closest('[data-resize]');if(resize&&!S.readOnly){const n=page().nodes.find(n=>n.id===resize.dataset.resize);const orig={w:n.w,h:n.h};checkpoint();startDrag(e,ev=>{const p=worldPoint(ev);n.w=Math.max(40,orig.w+p.x-wp.x);n.h=Math.max(25,orig.h+p.y-wp.y);const el=$(`[data-node="${CSS.escape(n.id)}"]`);el.style.width=n.w+'px';el.style.height=n.h+'px';const dn=S.display.nodes.find(x=>x.id===n.id);dn.w=n.w;dn.h=n.h;renderEdges();},()=>{changed();render();});return;}
 const nd=target.closest('[data-node]');
 if(nd){const id=nd.dataset.node,n=S.display.nodes.find(n=>n.id===id);if(n?.type==='summary')return;
  S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();S.selectedEdge=null;
  if(e.shiftKey){if(S.selected.has(id))S.selected.delete(id);else S.selected.add(id);}else if(!S.selected.has(id))S.selected=new Set([id]);
  $$('.node').forEach(el=>el.classList.toggle('selected',S.selected.has(el.dataset.node)));renderInspector();
  if(S.readOnly||e.shiftKey)return;
  e.preventDefault();const before=new Map(page().nodes.filter(n=>S.selected.has(n.id)).map(n=>[n.id,{x:n.offsetX||0,y:n.offsetY||0,anchorX:n.anchorX||0,anchorY:n.anchorY||0}]));const visual=structuredClone(S.display.nodes);let moved=false;
  startDrag(e,ev=>{const p=worldPoint(ev),dx=p.x-wp.x,dy=p.y-wp.y;if(!moved&&Math.hypot(dx,dy)*S.view.z<3)return;if(!moved){checkpoint();moved=true;}
   for(const vn of S.display.nodes){const original=visual.find(x=>x.id===vn.id);const actual=page().nodes.find(n=>n.id===vn.id);const follows=S.selected.has(vn.id)||actual?.anchorId&&S.selected.has(actual.anchorId);if(follows){vn.x=original.x+dx;vn.y=original.y+dy;const el=$(`[data-node="${CSS.escape(vn.id)}"]`);if(el){el.style.left=vn.x+'px';el.style.top=vn.y+'px';}}}
   S.dragDelta={dx,dy};renderEdges();renderInk();
  },()=>{if(moved){const {dx,dy}=S.dragDelta;for(const [id,o] of before){const actual=page().nodes.find(n=>n.id===id);if(actual.anchorId){if(!S.selected.has(actual.anchorId)){actual.anchorX=o.anchorX+dx;actual.anchorY=o.anchorY+dy;}}else{actual.offsetX=o.x+dx;actual.offsetY=o.y+dy;}}changed();render();}});return;
 }
 const ed=target.closest('[data-edge]');if(ed){S.selectedEdge=ed.dataset.edge;S.selected.clear();S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();renderInspector();renderEdges();return;}
 const drawing=target.closest('[data-drawing]');if(drawing){S.selectedDrawing=drawing.dataset.drawing;S.selected.clear();S.selectedEdge=null;renderInspector();renderInk();return;}
 if(e.shiftKey&&!S.readOnly){const start=wp;const rect=document.createElement('div');rect.className='selection-box';$('#world').append(rect);startDrag(e,ev=>{const p=worldPoint(ev);Object.assign(rect.style,{left:Math.min(p.x,start.x)+'px',top:Math.min(p.y,start.y)+'px',width:Math.abs(p.x-start.x)+'px',height:Math.abs(p.y-start.y)+'px'});},ev=>{const p=worldPoint(ev),x0=Math.min(p.x,start.x),x1=Math.max(p.x,start.x),y0=Math.min(p.y,start.y),y1=Math.max(p.y,start.y);rect.remove();S.selected=new Set(S.display.nodes.filter(n=>n.type!=='summary'&&n.x>=x0&&n.x+n.w<=x1&&n.y>=y0&&n.y+n.h<=y1).map(n=>n.id));render();});return;}
 S.selected.clear();S.selectedEdge=null;S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();renderInspector();$$('.selected').forEach(n=>n.classList.remove('selected'));
 const v={...S.view};startDrag(e,ev=>{S.view.x=v.x+ev.clientX-e.clientX;S.view.y=v.y+ev.clientY-e.clientY;transform();});
}
let abortStageDrag=null;
function startDrag(initial,move,end){
 const stage=initial.target?.closest?.('#stage');
 if(stage)abortStageDrag?.();
 let raf=null,last=null;
 const mm=e=>{
  if(e.pointerId!==initial.pointerId)return;
  last=e;if(Math.abs(e.clientX-initial.clientX)+Math.abs(e.clientY-initial.clientY)>3)S.justDragged=true;
  if(!raf)raf=requestAnimationFrame(()=>{raf=null;move(last);});
 };
 const stop=()=>{
  document.removeEventListener('pointermove',mm);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',up);
  if(raf)cancelAnimationFrame(raf);
  if(abortStageDrag===abort)abortStageDrag=null;
 };
 const abort=()=>{stop();end?.(new PointerEvent('pointercancel',{pointerId:initial.pointerId}));};
 const up=e=>{if(e.pointerId!==initial.pointerId)return;stop();if(e.type==='pointerup'&&raf&&last)move(last);end?.(e);};
 document.addEventListener('pointermove',mm);document.addEventListener('pointerup',up);document.addEventListener('pointercancel',up);
 if(stage)abortStageDrag=abort;
 return stop;
}
function cancelCanvasGesture(){
 const cancel=abortStageDrag||cancelSourceBadgeDrag||cancelNodeControlDrag;
 if(!cancel)return false;
 cancel();S.justDragged=false;return true;
}
function legacyOnDoubleClick(e){
 if(S.readOnly)return;const handle=e.target.closest('[data-route-index]');if(handle){if(e.shiftKey){const edge=page().edges.find(x=>x.id===handle.dataset.routeEdge);change(()=>edge.waypoints.splice(Number(handle.dataset.routeIndex),1));}return;}
 const edge=e.target.closest('[data-edge]');if(edge){S.selectedEdge=edge.dataset.edge;addRoutePoint(worldPoint(e));return;}
 const nd=e.target.closest('[data-node]');if(!nd)return;const n=page().nodes.find(n=>n.id===nd.dataset.node);if(n)n.type==='table'?tableEditor(n):editText(n);
}
function legacyOnKey(e){
 const editable=e.target.closest('input,textarea,select,[contenteditable=true]');if(e.key==='Escape'){if(currentModal){dismissModal();return;}S.tool='select';S.selected.clear();S.selectedEdge=null;render();return;}if(currentModal||editable)return;
 if(e.code==='Space'){e.preventDefault();S.space=true;return;}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();save().catch(err=>toast(err.message));return;}
 if(S.readOnly)return;
 if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)&&S.selected.size){e.preventDefault();nudge(e.key,e.shiftKey?10:1);return;}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();return;}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='y'){e.preventDefault();redo();return;}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'){e.preventDefault();action('duplicate');return;}
 if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();action('delete');return;}
 const tools={v:'select',h:'pan',b:'block',t:'text',p:'pen'};if(tools[e.key.toLowerCase()])setTool(tools[e.key.toLowerCase()]);
}
async function onDrop(e){
 e.preventDefault();if(S.readOnly)return;
 const files=[...e.dataTransfer.files];if(!files.length)return;
 const ctx=operationContext(),node=selected(),target=page();
 try{
  if(files.every(file=>file.type.startsWith('image/')))return await insertImages(files,worldPoint(e));
  for(const file of files){
   requireContext(ctx);
   const material=await uploadFile(file);
   requireContext(ctx);
   if(node&&target.nodes.includes(node)&&!node.editLocked)change(()=>{node.materials=[...new Set([...node.materials,material.id])];});
  }
  render();toast(node&&target.nodes.includes(node)&&!node.editLocked?'Файлы прикреплены к выбранному блоку':'Файлы добавлены в реестр материалов');
 }catch(err){if(err.name!=='AbortError')toast(err.message,8000);}
}
let dialogViewportBound=false;
function modal(title,content,footer='',small=false,resizeKey=null,previousResizeKey=null){
 if(moveCommand)cancelMoveCommand();
 cancelCanvasGesture();
 lastFocus=document.activeElement;$('#modal-root').innerHTML=`<div class="modal-overlay"><section class="modal ${small?'small':''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header class="modal-head"><h2>${esc(title)}</h2><div class="spacer"></div><button type="button" data-close class="close-button" aria-label="Закрыть" title="Закрыть">${uiIcon('close')}</button></header><div class="modal-content">${content}</div>${footer?`<footer class="modal-foot">${footer}</footer>`:''}</section></div>`;currentModal={title};const dialog=$('.modal');makeDialogResizable(dialog,resizeKey||JSON.stringify(['dialog',title]),previousResizeKey);
 if(!dialogViewportBound){dialogViewportBound=true;window.addEventListener('resize',()=>{const active=$('.modal.modal-floating');if(active&&!active.closest('.table-fullscreen')){const box=active.getBoundingClientRect();positionDialog(active,box.left,box.top);}});}
 $('[data-close]').onclick=dismissModal;const focus=$('input,textarea,button,select',$('.modal'));focus?.focus();$('.modal').addEventListener('keydown',e=>{if(e.key==='Escape'&&!S.eventsBound){e.preventDefault();dismissModal();return;}if(e.key==='Tab'){const elements=$$('button,input,textarea,select,a[href],[contenteditable=true],[tabindex="0"]',$('.modal')).filter(x=>!x.disabled&&!x.closest('[inert]')&&x.getClientRects().length);const first=elements[0],last=elements.at(-1);if(e.shiftKey&&document.activeElement===first){last.focus();e.preventDefault();}else if(!e.shiftKey&&document.activeElement===last){first.focus();e.preventDefault();}}});return $('.modal-content');
}
function materialPreviewDialog(title,content,actions,sizeKey){
 const body=modal(title,content,'',false,sizeKey),dialog=body.parentElement;
 dialog.classList.add('material-preview');
 dialog.parentElement.classList.add('preview-overlay');
 $('.modal-head h2',dialog).title=title;
 $('[data-close]',dialog).insertAdjacentHTML('beforebegin',`<div class="preview-actions">${actions}</div>`);
 return dialog;
}
function closeModal(){closeCanvasMenu();currentModal?.onDispose?.();const video=$('video');if(video)video.pause();$('#modal-root').innerHTML='';currentModal=null;if(lastFocus?.isConnected)lastFocus.focus();}
function dismissModal(){if(currentModal?.beforeDismiss?.()===false)return;const back=currentModal?.onDismiss;closeModal();back?.();}
function guardDraftClose(dialog,isDirty,save,discard=closeModal){
 let prompt;
 currentModal.beforeDismiss=()=>{
  if(prompt)return false;
  if(!isDirty())return true;
  const active=document.activeElement,body=[...dialog.children];
  for(const el of body)el.inert=true;
  dialog.insertAdjacentHTML('beforeend',`<div class="draft-close-overlay"><section id="draft-close" role="alertdialog" aria-modal="true" aria-labelledby="draft-close-title" aria-describedby="draft-close-message"><h3 id="draft-close-title">Сохранить изменения?</h3><p id="draft-close-message">Если выйти сейчас, правки не сохранятся.</p><div class="row wrap"><button type="button" id="draft-resume">Продолжить редактирование</button><button type="button" id="draft-discard" class="danger">Выйти без сохранения</button><button type="button" id="draft-save" class="primary">Сохранить</button></div></section></div>`);
  prompt=$('.draft-close-overlay',dialog);
  const resume=()=>{prompt.remove();prompt=null;for(const el of body)el.inert=false;if(active?.isConnected)active.focus();};
  $('#draft-resume',prompt).onclick=resume;
  $('#draft-discard',prompt).onclick=discard;
  $('#draft-save',prompt).onclick=()=>{resume();save();};
  $('#draft-resume',prompt).focus();
  return false;
 };
}
function registryReturn(){
 if(currentModal?.kind!=='registry')return null;
 const {section,lists}=currentModal.registryView;
 return {section,lists:{...lists,[section]:{...lists[section],scroll:$('.registry-scroll').scrollTop}},attachNodeId:currentModal.attachNodeId,docKey:DOC.key};
}
function restoreRegistry(view){if(view&&view.docKey===DOC.key)registry(view.attachNodeId,view);}
function inputDialog(title,fieldLabel,value,done){modal(title,`<label class="field">${esc(fieldLabel)}<input id="dialog-input" value="${esc(value)}"></label>`,`<button id="dialog-save" class="primary">Сохранить</button>`,true);$('#dialog-save').onclick=()=>{const val=$('#dialog-input').value.trim();if(!val)return toast('Введите название');closeModal();done(val);};$('#dialog-input').onkeydown=e=>{if(e.key==='Enter')$('#dialog-save').click();};$('#dialog-input').select();}
function confirmDialog(title,content,done){modal(title,`<p>${esc(content)}</p>`,'<button id="yes-confirm" class="primary">Подтвердить</button>',true);$('#yes-confirm').onclick=()=>{closeModal();done();};}
function emojiPicker(done){modal('Цветные эмодзи',`<p class="muted">144 встроенных изображения. Они сохраняют цвет при PDF-печати и не требуют подключения к интернету.</p><div class="emoji-picker">${Object.entries(EMOJI).map(([g,url])=>`<button data-emoji="${esc(g)}" title="${esc(g)}"><img alt="${esc(g)}" src="${url}"></button>`).join('')}</div>`,'',true);$$('[data-emoji]').forEach(b=>b.onclick=()=>{const g=b.dataset.emoji;closeModal();done(g);});}
const symbolGroups=[
 ['Типографика',['«','»','„','“','”','‘','’','…','—','–','•','·','№','©','®','™','§','¶']],
 ['Стрелки и отметки',['←','→','↑','↓','↔','↕','↗','↳','⇄','✓','✗','☐','☑','★','☆','◆']],
 ['Математика и единицы',['±','×','÷','≈','≠','≤','≥','∞','°','℃','µ','Ω','Ø','∅','²','³','¼','½','¾','₽','€']]
];
function symbolPicker(anchor,insert,restore){
 const box=anchor.getBoundingClientRect?.(),x=box?.left??anchor.x,y=box?box.bottom+5:anchor.y;
 const item=(g,url)=>`<button type="button" data-symbol="${esc(g)}" aria-label="${esc(g)}" title="${esc(g)}">${url?`<img alt="" src="${url}">`:esc(g)}</button>`;
 const group=(name,items)=>`<section><h3>${name}</h3><div class="symbol-grid">${items}</div></section>`;
 const menu=openCanvasMenu('symbol-picker',symbolGroups.map(([name,items])=>group(name,items.map(g=>item(g)).join(''))).join('')+group('Эмодзи',Object.entries(EMOJI).map(([g,url])=>item(g,url)).join('')),x,y,restore);
 menu.setAttribute('role','dialog');menu.setAttribute('aria-label','Вставить символ');
 menu.onclick=e=>{const pick=e.target.closest('[data-symbol]');if(!pick)return;closeCanvasMenu();insert(pick.dataset.symbol);};
 menu.querySelector('button').focus({preventScroll:true});
}
function captureSymbolInsertion(el){
 if(el.matches('input,textarea')){
  const start=el.selectionStart,end=el.selectionEnd;
  if(start===null)return null;
  return g=>{if(!el.isConnected||el.disabled||el.readOnly)return;el.focus();el.setRangeText(g,start,end,'end');el.dispatchEvent(new Event('input',{bubbles:true}));};
 }
 if(!el.isContentEditable)return null;
 const sel=getSelection(),active=sel?.rangeCount?sel.getRangeAt(0):null,range=active&&el.contains(active.commonAncestorContainer)?active.cloneRange():document.createRange();
 if(!active||!el.contains(active.commonAncestorContainer)){range.selectNodeContents(el);range.collapse(false);}
 return g=>{
  if(!el.isConnected||!el.isContentEditable)return;
  el.focus();range.deleteContents();const text=document.createTextNode(g);range.insertNode(text);range.setStartAfter(text);range.collapse(true);
  sel.removeAllRanges();sel.addRange(range);
  el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:g}));
 };
}
function editorText(el){
 if(!el.querySelector('img.emoji'))return el.innerText.replace(/\u00ad/g,'');
 const probe=el.cloneNode(true);probe.removeAttribute('contenteditable');probe.removeAttribute('id');
 probe.style.cssText='position:fixed;left:-100000px;top:0;white-space:pre-wrap;visibility:hidden';
 for(const img of probe.querySelectorAll('img.emoji'))img.replaceWith(document.createTextNode(img.alt));
 document.body.append(probe);
 const value=probe.innerText.replace(/\u00ad/g,'');probe.remove();return value;
}
function cellDecoration(cell){return [cell.underline?'underline':'',cell.strike?'line-through':''].filter(Boolean).join(' ')||'none';}
function readTextLinks(title,html){
 if(!html)return [];
 const doc=new DOMParser().parseFromString(cleanHTML(html),'text/html'),links=[];
 for(const img of $$('img.emoji',doc))img.replaceWith(doc.createTextNode(img.alt));
 for(const br of $$('br',doc))br.replaceWith(doc.createTextNode('\n'));
 let cursor=0;
 for(const link of $$('a[data-open-material]',doc)){
  const content=link.textContent;if(!content)continue;
  const before=doc.createRange();before.setStart(doc.body,0);before.setEndBefore(link);
  const offset=before.toString().length,start=title.slice(offset,offset+content.length)===content?offset:title.indexOf(content,cursor);
  if(start>=cursor){cursor=start+content.length;links.push({start,end:cursor,id:link.dataset.openMaterial});}
 }
 return links;
}
function textLinksAfterEdit(links,before,after){
 if(before===after)return links;
 let start=0,oldEnd=before.length,newEnd=after.length;
 while(start<oldEnd&&start<newEnd&&before[start]===after[start])start++;
 while(oldEnd>start&&newEnd>start&&before[oldEnd-1]===after[newEnd-1]){oldEnd--;newEnd--;}
 const delta=newEnd-oldEnd;
 return links.flatMap(link=>{
  if(link.end<=start)return [link];
  if(link.start>=oldEnd)return [{...link,start:link.start+delta,end:link.end+delta}];
  if(link.start<start)return [{...link,end:link.end>oldEnd?link.end+delta:start}];
  return link.end>oldEnd?[{...link,start:newEnd,end:link.end+delta}]:[];
 });
}
function textWithLinks(text,links){
 if(!links.length)return '';
 let cursor=0,html='';
 for(const {start,end,id} of links){
  html+=richText(text.slice(cursor,start))+`<a href="#material" class="inline-material" data-open-material="${esc(id)}">${richText(text.slice(start,end))}</a>`;
  cursor=end;
 }
 return html+richText(text.slice(cursor));
}
function blockLinkPicker({materials,pages,hasLink,apply,restore}){
 const labels=pages.flatMap(pg=>pg.nodes.filter(n=>n.type==='label').map(n=>({id:JSON.stringify([pg.id,n.id]),title:n.title||'Кулиса',detail:pg.title,icon:uiIcon('label')})));
 const options={
  material:materials.map(m=>({id:m.id,title:m.title,detail:locationText(m),type:typeName[m.kind]||'Материал',icon:fileIcon(m)})),
  page:pages.map(pg=>({id:pg.id,title:pg.title,detail:pg.nodes.length+' блоков',icon:uiIcon('pages')})),label:labels
 };
 const sheet=document.createElement('dialog');sheet.className='block-link-dialog';
 sheet.setAttribute('aria-labelledby','block-link-heading');
 sheet.innerHTML=`<div class="modal-head"><h2 id="block-link-heading">Ссылка в тексте блока</h2><span class="spacer"></span><button type="button" class="close-button" data-link-close aria-label="Закрыть">${uiIcon('close')}</button></div><div class="modal-content"><div class="row"><label class="field">Тип ссылки<select id="block-link-kind"><option value="material" ${materials.length?'':'disabled'}>Материал проекта</option><option value="page">Лист</option>${labels.length?'<option value="label">Кулиса</option>':''}</select></label><label class="field">Поиск<input id="block-link-search" type="search" placeholder="Название или расположение"></label></div><div id="block-link-results"></div></div><div class="modal-foot"><button id="block-link-remove" ${hasLink?'':'hidden'}>Снять ссылку</button><span class="spacer"></span><button id="block-link-add" class="primary">Вставить ссылку</button></div>`;
 const [kind,search,results,add]=['#block-link-kind','#block-link-search','#block-link-results','#block-link-add'].map(sel=>$(sel,sheet));
 let selected='';
 if(!materials.length)kind.value='page';
 const refresh=()=>{
  const q=search.value.trim().toLowerCase(),items=options[kind.value].filter(item=>[item.title,item.detail,item.type].some(v=>v?.toLowerCase().includes(q)));
  if(!items.some(item=>item.id===selected))selected=items[0]?.id||'';
  results.innerHTML=items.map(item=>`<label class="block-link-choice"><input type="radio" name="link-target" value="${esc(item.id)}" ${item.id===selected?'checked':''}>${item.icon}<span><strong title="${esc(item.title)}">${esc(item.title)}</strong><small title="${esc(item.detail)}">${esc([item.type,item.detail].filter(Boolean).join(' · '))}</small></span></label>`).join('')||'<p class="muted">Совпадений нет.</p>';
  add.disabled=!selected;
 };
 const close=()=>{sheet.close();sheet.remove();restore();};
 sheet.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}});
 sheet.addEventListener('cancel',e=>{e.preventDefault();close();});
 $('[data-link-close]',sheet).onclick=close;
 kind.onchange=()=>{selected='';search.value='';refresh();};search.oninput=refresh;
 results.onchange=e=>{selected=e.target.value;};
 add.onclick=()=>{if(selected){close();apply(kind.value,selected);}};
 $('#block-link-remove',sheet).onclick=()=>{close();apply('',null);};
 $('#modal-root').append(sheet);makeDialogResizable(sheet,'block-link-dialog');refresh();sheet.showModal();search.focus();
}
function blockFieldRect(n){
 const shape=blockShapeText(n)||(!C.nodeOutline(n)&&n.type==='decision'?{x:.55,y:.42}:null);
 if(shape)return {x:(1-shape.x)/2+(shape.offsetX||0),y:(1-shape.y)/2+(shape.offset||0),w:shape.x,h:shape.y};
 return {x:.08,y:.08,w:.84,h:.84};
}
function fieldRectStyle(rect){
 return `left:${rect.x*100}%;top:${rect.y*100}%;width:${rect.w*100}%;height:${rect.h*100}%`;
}
const blockTextKeys=['title','html','fontSize','color','align','verticalAlign','bold','italic','underline','textField','textFields','icons','w','h','autoSize'];
const blockImageAccept='image/png,image/jpeg,image/gif,image/webp,image/x-icon,image/vnd.microsoft.icon,.ico';
function editText(n,session=null,active='main'){
 if(S.readOnly||n.editLocked)return;
 const pageId=page().id,originalNode=n;
 session??={node:C.clone(n),original:JSON.stringify(n),pendingPages:new Map()};
 n=session.node;
 const useFields=!n.table&&!['image','label'].includes(n.type);
 const extras=n.textFields||[],icons=n.icons||[];
 const iconIndex=active.startsWith('image:')?Number(active.slice(6)):-1;
 const icon=icons[iconIndex],field=active==='main'?n:extras.find(f=>f.id===active);
 const editable=field||n,initial={title:editable.title||'',fontSize:editable.fontSize||14,color:editable.color||'#18283f',align:editable.align||'center',verticalAlign:editable.verticalAlign||'middle',bold:!!editable.bold,italic:!!editable.italic,underline:!!editable.underline};
 const formats=[['bold','Ж','Полужирный'],['italic','К','Курсив'],['underline','Ч','Подчёркнутый']];
 const fields=[['main','text','Основной текст'],
  ...extras.map((item,i)=>[item.id,'text',item.title.trim()||'Текст '+(i+1)]),
  ...icons.map((item,i)=>['image:'+i,'image',item.label||findMaterial(item.material)?.title||'Изображение '+(i+1)])];
 let shownSize=useFields&&n.autoSize?measureNode(n):n;
 const getRect=()=>icon?{x:(icon.x??Math.max(0,shownSize.w-(icon.w||36)-8))/shownSize.w,y:(icon.y??Math.max(0,shownSize.h-(icon.h||36)-8))/shownSize.h,w:(icon.w||36)/shownSize.w,h:(icon.h||icon.w||36)/shownSize.h}:
  active==='main'?(n.textField||blockFieldRect(n)):field.rect;
 const dimensions=getRect();
 const panel=useFields?`<div class="block-field-bar">
  <div class="block-field-list" role="group" aria-label="Поля блока">${fields.map(([id,type,title])=>`<button type="button" class="block-field-item" data-edit-field="${esc(id)}" aria-pressed="${id===active}" title="${esc(title)}">${uiIcon(type)}<span>${esc(title)}</span></button>`).join('')}</div>
  <div class="block-field-actions"><button id="add-block-field" type="button" aria-haspopup="true" aria-expanded="false">${uiIcon('zoomIn')} Добавить поле ${uiIcon('chevronDown')}</button></div>
 </div>`:'';
 const geometry=`<section class="block-position-panel"><strong>Размер блока</strong>
  <div class="block-size-controls" ${n.locked?'title="Координаты блока зафиксированы"':''}>
   ${[['w','Ширина',60],['h','Высота',30]].map(([key,title,min])=>`<label class="field">${title}, px<input type="number" step="1" min="${min}" max="10000" data-preview-size="${key}" value="${Math.round(shownSize[key])}" ${n.locked?'disabled':''}></label>`).join('')}
  </div>
  <strong>Положение поля</strong><div class="block-field-geometry" role="group" aria-label="Положение поля, проценты">
  ${[['x','Слева'],['y','Сверху'],['w','Ширина'],['h','Высота']].map(([key,title])=>`<label class="field">${title}, %<input type="number" step="1" min="${key==='w'||key==='h'?1:0}" max="100" data-field-rect="${key}" value="${Math.round(dimensions[key]*100)}"></label>`).join('')}
  ${active==='main'?'<button type="button" id="reset-block-rect" title="Сбросить положение текстового поля">Авто</button>':''}
  </div></section>`;
 const textAlignment=`<label class="field">По горизонтали<select id="block-text-align"><option value="left">Слева</option><option value="center">По центру</option><option value="right">Справа</option></select></label>
  <label class="field">По вертикали<select id="block-text-vertical"><option value="top">Сверху</option><option value="middle">Посередине</option><option value="bottom">Снизу</option></select></label>`;
 const imageMaterials=S.project.materials.filter(m=>m.kind==='image');
 const imageControls=icon?`<div class="block-image-controls"><label class="field">Изображение проекта<select id="block-field-image"><option value="">Выберите изображение</option>${imageMaterials.map(m=>`<option value="${esc(m.id)}" ${icon.material===m.id?'selected':''}>${esc(m.title)}</option>`).join('')}</select></label><div class="row"><button id="block-field-file" type="button">${uiIcon('folder')} Выбрать файл…</button><button id="block-software-icons" type="button" aria-expanded="false" aria-controls="software-icon-picker">${uiIcon('image')} Значки программ</button></div>
  <small id="block-field-filename">${esc(icon.label||'')}</small>
  <div id="software-icon-picker" class="software-icon-picker" role="group" aria-label="Значки программ" hidden>${Object.entries(softwareIcons).map(([id,[label,src]])=>`<button type="button" data-software-icon="${id}" title="${label}"><img width="24" height="24" src="${src}" alt="">${label}</button>`).join('')}</div>
 </div>`:'';
 const imageAlignment=`<label class="field">По горизонтали<select id="field-image-align"><option value="left">Слева</option><option value="center">По центру</option><option value="right">Справа</option></select></label>
  <label class="field">По вертикали<select id="field-image-vertical"><option value="top">Сверху</option><option value="center">Посередине</option><option value="bottom">Снизу</option></select></label>`;
 const textControls=`<div class="block-text-toolbar" role="group" aria-label="Формат текста">
  ${formats.map(([key,text,label])=>`<button type="button" class="block-text-${key}" data-text-format="${key}" aria-label="${label}" title="${label}" aria-pressed="${initial[key]}">${text}</button>`).join('')}
  <label class="field">Размер<input id="block-text-size" type="number" min="9" max="96" value="${esc(initial.fontSize)}"></label>
  <label class="field">Цвет<input id="block-text-color" type="color" value="${esc(initial.color)}"></label>
  ${useFields?'':textAlignment}
  <button type="button" id="text-quotes" aria-label="Кавычки-ёлочки" title="Вставить кавычки-ёлочки">«»</button>
  <button type="button" id="text-symbol">${uiIcon('symbol')} Вставить символ</button>
  <button type="button" id="text-link">${uiIcon('chain')} Ссылка</button>
 </div><div class="block-text-input"><div class="block-text-mirror" aria-hidden="true"></div><textarea id="text-edit" rows="7" aria-label="Текст блока">${esc(initial.title)}</textarea></div>`;
 modal(useFields?'Редактор блока':'Текст блока',`<div class="stack${useFields?' block-field-editor':''}">${panel}<div class="block-text-workbench"><div class="stack">${icon?imageControls:textControls}</div><div class="block-layout-side"><div class="block-text-preview"><span>Предпросмотр</span><div id="block-text-preview" aria-label="Контур блока и его поля"></div></div>${useFields?geometry+`<section class="block-position-panel"><strong>${icon?'Картинка внутри поля':'Текст внутри поля'}</strong><div class="block-content-alignment">${icon?imageAlignment:textAlignment}</div></section>`:''}</div></div></div>`,
 '<span class="spacer"></span><button id="text-save" class="primary">Применить</button>',true,'block-text-editor');
 const dialog=$('.modal'),context=currentModal;
 const reopen=key=>{
  const floating=dialog.classList.contains('modal-floating')&&dialog.getBoundingClientRect();
  context.onDispose?.();editText(originalNode,session,key);
  if(floating)positionDialog($('.modal'),floating.left,floating.top);
 };
 const sample=$('#block-text-preview');
 let sampleWidth=0,sampleHeight=0;
 function renderSample(shown){
  shown={...shown,x:0,y:0};
  if(shown.autoSize&&!shown.table)Object.assign(shown,measureNode(shown));
  shownSize=shown;
  for(const input of $$('[data-preview-size]',dialog))if(input!==document.activeElement)input.value=Math.round(shown[input.dataset.previewSize]);
  sampleWidth=sample.clientWidth;sampleHeight=sample.clientHeight;
  const z=Math.min(1,(sampleWidth-36)/shown.w,(sampleHeight-36)/shown.h);
  if(!(z>0))return;
  const template=document.createElement('template');template.innerHTML=nodeHTML(shown,true);
  const block=template.content.firstElementChild;block.removeAttribute('data-node');block.style.transform=`scale(${z})`;
  for(const image of $$('.icon-object img[src=""]',block)){
   image.insertAdjacentHTML('beforebegin',`<span class="block-image-placeholder" aria-hidden="true">${uiIcon('image')}</span>`);image.remove();
  }
  const item=icon?$(`[data-icon-index="${iconIndex}"]`,block):$('[data-block-field="'+CSS.escape(active)+'"]',block);
  if(useFields&&item){
   item.classList.add('is-active-block-field');
   item.insertAdjacentHTML('beforeend','<span class="block-field-grip" title="Растянуть поле"></span>');
  }
  const box=document.createElement('div');box.className='block-text-sample';box.style.width=shown.w*z+'px';box.style.height=shown.h*z+'px';box.append(block);
  if(useFields&&!n.locked)box.insertAdjacentHTML('beforeend', [['e','Ширина блока'],['s','Высота блока'],['se','Размер блока']].map(([side,title])=>`<span class="preview-block-grip preview-block-grip-${side}" data-preview-block-grip="${side}" title="${title}"></span>`).join(''));
  sample.replaceChildren(box);
 }
 let preview=()=>renderSample(n),sync=()=>{},textDirty=()=>false;
 function reflectRect(){
  const rect=getRect();
  for(const input of $$('[data-field-rect]',dialog))input.value=Math.round(rect[input.dataset.fieldRect]*100);
 }
 function assignRect(candidate,reflect=false){
  const limit=(v,min,max)=>Math.round(Math.max(min,Math.min(max,v))*10000)/10000;
  const w=limit(candidate.w,.01,1),h=limit(candidate.h,.01,1);
  const rect={x:limit(candidate.x,0,1-w),y:limit(candidate.y,0,1-h),w,h};
  if(icon)Object.assign(icon,{x:rect.x*shownSize.w,y:rect.y*shownSize.h,w:w*shownSize.w,h:h*shownSize.h});
  else if(active==='main')n.textField=rect;else field.rect=rect;
  if(reflect)reflectRect();
  preview();
 }
 function assignBlockSize(w,h){
  if(n.locked||w===shownSize.w&&h===shownSize.h)return;
  Object.assign(n,{w,h,autoSize:false});
  preview();reflectRect();
 }
 if(useFields){
  const addField=(type,source=null)=>{
   sync();const rect={x:.55,y:.15,w:.35,h:.28};
   if(type==='image'){
    const {w,h}=shownSize;
    const copy=source?{...C.clone(source),x:(source.x??0)+8,y:(source.y??0)+8}:{x:rect.x*w,y:rect.y*h,w:rect.w*w,h:rect.h*h};
    n.icons||=[];n.icons.push({...copy,id:C.uid('icon')});reopen('image:'+(n.icons.length-1));return;
   }
   if(extras.length>=40)return toast('В блоке уже 40 дополнительных текстовых полей');
   const copy=source?{...C.clone(source),rect:{...source.rect,x:Math.min(1-source.rect.w,source.rect.x+.04),y:Math.min(1-source.rect.h,source.rect.y+.04)}}:{title:'',rect};
   n.textFields||=[];const id=C.uid('text-field');n.textFields.push({...copy,id});reopen(id);
  };
  const add=$('#add-block-field');
  add.onclick=()=>{
   if(canvasMenu?.el.id==='new-block-field-menu')return closeCanvasMenu(true);
   const box=add.getBoundingClientRect();
   const menu=openCanvasMenu('new-block-field-menu',contextCommand('Текст','text','data-new-block-field="text"')+contextCommand('Изображение','image','data-new-block-field="image"'),box.left,box.bottom+3,()=>add.focus());
   canvasMenu.anchor=add;add.setAttribute('aria-expanded','true');
   canvasMenu.onClose=()=>add.setAttribute('aria-expanded','false');
   $('button',menu).focus();
   menu.onclick=e=>{const type=e.target.closest('[data-new-block-field]')?.dataset.newBlockField;if(type){closeCanvasMenu();addField(type);}};
  };
  const selectField=id=>{if(id!==active){sync();reopen(id);}else $('#text-edit,#block-field-image')?.focus();};
  for(const button of $$('[data-edit-field]',dialog))button.onclick=()=>selectField(button.dataset.editField);
  dialog.addEventListener('contextmenu',e=>{
   const target=e.target.closest('[data-edit-field],#block-text-preview [data-block-field],#block-text-preview [data-icon-index]');
   if(!target)return;
   e.preventDefault();
   const id=target.dataset.editField||target.dataset.blockField||'image:'+target.dataset.iconIndex;
   const tab=$(`[data-edit-field="${CSS.escape(id)}"]`,dialog),box=tab.getBoundingClientRect();
   const commands=[['edit','rename','Редактировать поле']];
   if(id==='main')commands.push(['reset','undo','Сбросить положение']);
   else commands.push(['copy','duplicate','Дублировать поле'],['delete','trash','Удалить поле']);
   const menu=openCanvasMenu('block-field-menu',commands.map(([key,icon,title])=>contextCommand(title,icon,`data-block-field-command="${key}"`)).join(''),e.clientX||box.left,e.clientY||box.bottom,()=>tab.focus());
   $('button',menu).focus();
   menu.onclick=event=>{
    const command=event.target.closest('[data-block-field-command]')?.dataset.blockFieldCommand;
    if(!command)return;
    closeCanvasMenu();
    if(command==='edit')return selectField(id);
    sync();
    if(command==='reset'){delete n.textField;return reopen('main');}
    const isImage=id.startsWith('image:'),index=isImage?Number(id.slice(6)):extras.findIndex(f=>f.id===id);
    const items=isImage?n.icons:n.textFields;
    if(command==='copy')return addField(isImage?'image':'text',items[index]);
    items.splice(index,1);reopen('main');
   };
  });
  for(const input of $$('[data-preview-size]',dialog)){
   const key=input.dataset.previewSize;
   input.oninput=()=>{
    if(!input.value||!input.validity.valid)return;
    const w=key==='w'?Number(input.value):shownSize.w,h=key==='h'?Number(input.value):shownSize.h;
    assignBlockSize(w,h);
   };
   input.onchange=()=>{input.value=Math.round(shownSize[key]);};
  }
  for(const input of $$('[data-field-rect]',dialog)){
   const key=input.dataset.fieldRect;
   input.oninput=()=>{
    if(input.value&&input.validity.valid)assignRect({...getRect(),[key]:Number(input.value)/100});
   };
   input.onchange=()=>{input.value=Math.round(getRect()[key]*100);};
  }
  if($('#reset-block-rect'))$('#reset-block-rect').onclick=()=>{sync();delete n.textField;reopen('main');};
 }
 if(useFields)sample.onpointerdown=e=>{
  const grip=e.target.closest('[data-preview-block-grip]');
  if(grip&&e.button===0){
   e.preventDefault();
   const box=$('.block-text-sample',sample).getBoundingClientRect(),{w,h}=shownSize,side=grip.dataset.previewBlockGrip;
   startDrag(e,event=>{
    if(currentModal!==context||Math.hypot(event.clientX-e.clientX,event.clientY-e.clientY)<3)return;
    const width=side.includes('e')?Math.max(60,Math.min(10000,Math.round(w+(event.clientX-e.clientX)*w/box.width))):w;
    const height=side.includes('s')?Math.max(30,Math.min(10000,Math.round(h+(event.clientY-e.clientY)*h/box.height))):h;
    assignBlockSize(width,height);
   });
   return;
  }
  const selected=e.target.closest('.is-active-block-field');if(!selected||e.button!==0)return;
  const block=$('.block-text-sample .node',sample).getBoundingClientRect(),initial=selected.getBoundingClientRect();
  const resize=!!e.target.closest('.block-field-grip');
  const base={x:(initial.left-block.left)/block.width,y:(initial.top-block.top)/block.height,w:initial.width/block.width,h:initial.height/block.height};
  e.preventDefault();
  startDrag(e,event=>{
   if(currentModal!==context)return;
   const dx=(event.clientX-e.clientX)/block.width,dy=(event.clientY-e.clientY)/block.height;
   if(Math.hypot(event.clientX-e.clientX,event.clientY-e.clientY)<3)return;
   assignRect(resize?{...base,w:Math.min(1-base.x,base.w+dx),h:Math.min(1-base.y,base.h+dy)}:{...base,x:base.x+dx,y:base.y+dy},true);
  });
 };
 sample.onclick=e=>{
  if(e.target.closest('[data-open-material]')){e.preventDefault();e.stopPropagation();}
  if(!useFields)return;
  const img=e.target.closest('[data-icon-index]'),text=e.target.closest('[data-block-field]');
  const id=img?'image:'+img.dataset.iconIndex:text?.dataset.blockField;
  if(id&&id!==active){sync();reopen(id);}
 };
 const observed=new ResizeObserver(()=>{
  if(sample.clientWidth!==sampleWidth||sample.clientHeight!==sampleHeight)preview();
 });
 observed.observe(sample);context.onDispose=()=>observed.disconnect();
 if(icon){
  const align=$('#field-image-align'),vertical=$('#field-image-vertical');
  align.value=icon.imageAlign||'center';vertical.value=icon.imageVerticalAlign||'center';
  align.onchange=()=>{icon.imageAlign=align.value;preview();};vertical.onchange=()=>{icon.imageVerticalAlign=vertical.value;preview();};
  const setImage=(material,src,label)=>{
   delete icon.material;delete icon.src;delete icon.label;delete icon.glyph;
   if(material)icon.material=material;
   if(src)Object.assign(icon,{src,label});
   $('#block-field-image').value=material||'';
   $('#block-field-filename').textContent=icon.label||'';
   const tab=$(`[data-edit-field="image:${iconIndex}"]`,dialog);
   tab.title=$('span',tab).textContent=label||findMaterial(material)?.title||'Изображение '+(iconIndex+1);
   preview();
  };
  $('#block-field-image').onchange=e=>setImage(e.target.value);
  const library=$('#software-icon-picker'),libraryButton=$('#block-software-icons');
  libraryButton.onclick=()=>{library.hidden=!library.hidden;libraryButton.setAttribute('aria-expanded',String(!library.hidden));};
  library.onclick=e=>{
   const choice=e.target.closest('[data-software-icon]');if(!choice)return;
   const [label,src]=softwareIcons[choice.dataset.softwareIcon];
   setImage(null,src,label);libraryButton.onclick();libraryButton.focus();
  };
  $('#block-field-file').onclick=caught(async()=>{
   const [file]=await pickFiles(blockImageAccept,false);if(!file||currentModal!==context)return;
   const ico=/\.ico$/i.test(file.name)||['image/x-icon','image/vnd.microsoft.icon'].includes(file.type);
   if(!(ico||/^image\/(?:png|jpeg|gif|webp)$/.test(file.type))||file.size>2*1024*1024)return toast('Выберите ICO, PNG, JPEG, GIF или WebP размером до 2 МБ');
   const url=await dataURL(ico?new Blob([file],{type:'image/x-icon'}):file),image=new Image();
   image.src=url;
   try{await image.decode();}catch{return toast('Не удалось прочитать изображение');}
   if(currentModal===context)setImage(null,url,file.name);
  });
 }else{
 const text=$('#text-edit'),align=$('#block-text-align'),vertical=$('#block-text-vertical'),size=$('#block-text-size'),color=$('#block-text-color');
 const pendingPages=session.pendingPages,initialLinks=readTextLinks(initial.title,editable.html),initialLinkKey=JSON.stringify(initialLinks);
 let links=initialLinks,lastText=initial.title;
 align.value=initial.align;vertical.value=initial.verticalAlign;
 const controls=$$('[data-text-format]',$('.modal'));
 const values=()=>({title:text.value,fontSize:Math.min(96,Math.max(9,Number(size.value)||14)),color:color.value,align:align.value,verticalAlign:vertical.value,
  ...Object.fromEntries(controls.map(button=>[button.dataset.textFormat,button.getAttribute('aria-pressed')==='true']))});
 const mirror=$('.block-text-mirror');
 const scrollMirror=()=>{mirror.scrollTop=text.scrollTop;mirror.scrollLeft=text.scrollLeft;};text.onscroll=scrollMirror;
 const updateLinks=()=>{links=textLinksAfterEdit(links,lastText,text.value);lastText=text.value;};
 preview=()=>{
  updateLinks();
  const v=values(),font={fontSize:v.fontSize+'px',textAlign:v.align,fontWeight:v.bold?'700':'400',fontStyle:v.italic?'italic':'normal'};
  Object.assign(text.style,font,{caretColor:v.color});Object.assign(mirror.style,font,{color:v.color,textDecoration:v.underline?'underline':'none'});
  let start=0;mirror.innerHTML=links.map(link=>{const before=esc(v.title.slice(start,link.start));start=link.end;return before+'<mark>'+esc(v.title.slice(link.start,link.end))+'</mark>';}).join('')+esc(v.title.slice(start))+'\n';
  scrollMirror();
  const html=editable.title===v.title&&JSON.stringify(links)===initialLinkKey?editable.html:textWithLinks(v.title,links);
  const shown=active==='main'?{...n,...v,html}:{...n,textFields:n.textFields.map(item=>item===field?{...item,...v,html}:item)};
  renderSample(shown);
 };
 const originalValues=JSON.stringify(values());
 textDirty=()=>{updateLinks();return JSON.stringify(values())!==originalValues||JSON.stringify(links)!==initialLinkKey;};
 sync=()=>{
  if(!textDirty())return;
  const next=values();
  if(editable.title!==next.title||JSON.stringify(links)!==initialLinkKey)editable.html=textWithLinks(next.title,links);
  Object.assign(editable,next);
 };
 for(const button of controls)button.onclick=()=>{button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')!=='true'));preview();text.focus();};
 for(const input of [align,vertical,size,color,text])input.oninput=preview;
 $('#text-quotes').onpointerdown=e=>e.preventDefault();
 $('#text-quotes').onclick=()=>{
  const start=text.selectionStart,end=text.selectionEnd;
  const picked=text.value.slice(start,end).replace(/^"([\s\S]*)"$/,'$1');
  text.setRangeText('«'+picked+'»',start,end,'end');
  if(start===end)text.setSelectionRange(start+1,start+1);
  preview();text.focus();
 };
 $('#text-symbol').onpointerdown=e=>e.preventDefault();
 $('#text-symbol').onclick=e=>symbolPicker(e.currentTarget,captureSymbolInsertion(text),()=>text.focus());
 $('#text-link').onpointerdown=e=>e.preventDefault();
 $('#text-link').onclick=e=>{
  const start=text.selectionStart,end=text.selectionEnd;
  if(start===end){text.focus();return toast('Выделите текст для ссылки');}
  const overlapping=link=>link.start<end&&link.end>start;
  const restore=()=>{text.focus();text.setSelectionRange(start,end);};
  blockLinkPicker({materials:[...S.project.materials,...pendingPages.values()],pages:S.project.pages,hasLink:links.some(overlapping),restore,apply:(kind,id)=>{
   let material=id;
   if(kind==='page'){
    const sheet=S.project.pages.find(pg=>pg.id===id);if(!sheet)return restore();
    const existing=S.project.materials.find(m=>m.kind==='page'&&m.target?.pageId===id)||pendingPages.get(id);
    if(existing)material=existing.id;
    else{material=C.uid('m');pendingPages.set(id,{id:material,kind:'page',title:sheet.title,target:{pageId:id},version:1});}
   }
   if(kind==='label'){
    const [pageId,nodeId]=JSON.parse(id),pg=S.project.pages.find(p=>p.id===pageId),node=pg?.nodes.find(n=>n.id===nodeId&&n.type==='label');if(!node)return restore();
    const reference=pendingPages.get(id)||labelReference(pg,node);
    if(!S.project.materials.includes(reference))pendingPages.set(id,reference);
    material=reference.id;
   }
   links=links.flatMap(link=>overlapping(link)?[
    ...(link.start<start?[{...link,end:start}]:[]),
    ...(link.end>end?[{...link,start:end}]:[])
   ]:[link]);
   if(material)links.push({start,end,id:material});
   links.sort((a,b)=>a.start-b.start);
   restore();preview();
  }});
 };
 }
 $('#text-save').onclick=()=>{
  sync();const real=page().id===pageId&&page().nodes.find(x=>x.id===n.id);closeModal();
  if(!real||real.editLocked||S.readOnly||JSON.stringify(n)===session.original)return;
  change(()=>{
   const ids=new Set(C.inlineMaterialIds(n));
   for(const material of session.pendingPages.values())if(ids.has(material.id))S.project.materials.push(material);
   for(const key of blockTextKeys){if(n[key]===undefined)delete real[key];else real[key]=n[key];}
  });
 };
 guardDraftClose(dialog,()=>textDirty()||JSON.stringify(n)!==session.original,()=>$('#text-save').click());
 preview();if(!icon)$('#text-edit').focus();
}
function legacyTableEditor(node){
 let t=C.clone(node.table),a={r:0,c:0},b={r:0,c:0},history=[],future=[];const remember=()=>{history.push(C.clone(t));if(history.length>60)history.shift();future=[];};
 const footer='<small style="margin-right:auto">Изменения попадут в блок только после «Применить».</small><button id="table-save" class="primary">Применить</button>';
 modal('Таблица — '+node.title,`<div class="table-editor-toolbar"><button id="merge-cells">Объединить</button><button id="split-cell">Разъединить</button><span class="spacer"></span><button id="table-undo" title="Отмена изменения таблицы">↶</button><button id="table-redo" title="Повтор">↷</button><button id="row-before" title="Перед выбранной строкой">Строка ↑</button><button id="add-row" title="После выбранной строки">Строка ↓</button><button id="col-before" title="Перед выбранным столбцом">Столбец ←</button><button id="add-col" title="После выбранного столбца">Столбец →</button><button id="remove-row">− Строка</button><button id="remove-col">− Столбец</button><input id="cell-color" type="color" value="#ffffff" title="Заливка диапазона"><button id="cell-bold"><b>B</b></button><select id="cell-align" title="Выравнивание диапазона" style="width:105px"><option value="left">Слева</option><option value="center">По центру</option><option value="right">Справа</option></select><button id="cell-emoji">☺</button><label class="row muted">Столбец, px <input id="col-width" type="number" min="40" max="1200" style="width:75px" value="170"></label></div><p class="muted">Пишите сразу в ячейке. Диапазон: щелчок по первой → Shift + щелчок по последней. Можно вставлять прямоугольный диапазон из Excel (Ctrl+V).</p><div class="cell-link-editor" id="cell-link-editor" hidden></div><div class="table-editor-wrap" id="table-grid"></div>`,footer,false,'table-editor');
 currentModal.kind='table';
 function sync(){for(const el of $$('[data-cell]')){const [r,c]=el.dataset.cell.split(',').map(Number);const cell=t.cells[r]?.[c];if(cell&&el.innerText!==cell.text){cell.text=el.innerText;cell.html='';}}}
 function selection(){const q=C.normalizedRange(a,b);$$('[data-cell]').forEach(el=>{const [r,c]=el.dataset.cell.split(',').map(Number);el.classList.toggle('cell-selected',r>=q.r0&&r<=q.r1&&c>=q.c0&&c<=q.c1);});$('#col-width').value=t.widths?.[a.c]||170;}
 function draw(){
  const cols=t.cells[0].length;$('#table-grid').innerHTML=`<table lang="ru" class="table-editor wrap-${t.wordWrap||'words'}" style="width:${Math.max(700,(t.widths||[]).reduce((a,b)=>a+b,0))}px"><colgroup>${Array.from({length:cols},(_,i)=>`<col style="width:${t.widths?.[i]||170}px">`).join('')}</colgroup><tbody>${t.cells.map((row,r)=>'<tr>'+row.map((cell,c)=>!cell?'':`<td contenteditable="true" spellcheck="false" data-cell="${r},${c}" rowspan="${cell.rowspan||1}" colspan="${cell.colspan||1}" style="background-color:${esc(cell.fill||'#ffffff')};color:${esc(cell.color||node.color||'#18283f')};font-size:${cell.fontSize||node.fontSize||13}px;font-style:${cell.italic?'italic':'normal'};font-weight:${cell.bold?'700':'400'};text-align:${esc(cell.align||'left')}">${esc(cell.text)}</td>`).join('')+'</tr>').join('')}</tbody></table>`;selection();
  $$('[data-cell]').forEach(el=>{
   el.onpointerdown=e=>{const [r,c]=el.dataset.cell.split(',').map(Number);if(e.shiftKey){e.preventDefault();b={r,c};}else{a=b={r,c};}selection();};
   el.onfocus=()=>{el.dataset.before=el.innerText;};
   el.onblur=()=>{const [r,c]=el.dataset.cell.split(',').map(Number);if(t.cells[r][c].text!==el.innerText){remember();t.cells[r][c].text=el.innerText.replace(/\u00ad/g,'');t.cells[r][c].html=cleanHTML(el.innerHTML);}};
   el.onpaste=e=>{
    e.preventDefault();const raw=e.clipboardData.getData('text/plain');const [r0,c0]=el.dataset.cell.split(',').map(Number);if(!raw.includes('\t')){document.execCommand('insertText',false,raw);return;}
    sync();const values=raw.replace(/\r/g,'').replace(/\n$/,'').split('\n').map(l=>l.split('\t'));remember();let newt=C.clone(t);
    try{const colCount=Math.max(newt.cells[0].length,c0+Math.max(...values.map(r=>r.length)));while(newt.cells.length<r0+values.length)newt.cells.push(Array.from({length:newt.cells[0].length},()=>({text:'',rowspan:1,colspan:1})));for(const row of newt.cells)while(row.length<colCount)row.push({text:'',rowspan:1,colspan:1});while(newt.widths.length<colCount)newt.widths.push(170);values.forEach((row,r)=>row.forEach((text,c)=>{const cell=newt.cells[r+r0][c+c0];if(!cell||(cell.rowspan||1)>1||(cell.colspan||1)>1)throw Error('Вставка пересекает объединенные ячейки. Сначала разъедините их.');cell.text=text;cell.html='';}));C.validateTable(newt);t=newt;draw();}catch(err){toast(err.message);}
   };
  });
 }
 const operate=fn=>{try{sync();remember();fn();C.validateTable(t);draw();}catch(err){if(history.length)t=history.pop();toast(err.message,6000);draw();}};
 $('#row-before').onclick=()=>operate(()=>{t=C.tableAxis(t,'row',a.r);a=b={r:a.r+1,c:a.c};});$('#col-before').onclick=()=>operate(()=>{t=C.tableAxis(t,'col',a.c);a=b={r:a.r,c:a.c+1};});
 $('#merge-cells').onclick=()=>operate(()=>t=C.mergeTable(t,a,b));$('#split-cell').onclick=()=>operate(()=>t=C.splitTable(t,a.r,a.c));
 $('#table-undo').onclick=()=>{sync();if(history.length){future.push(C.clone(t));t=history.pop();draw();}};$('#table-redo').onclick=()=>{if(future.length){history.push(C.clone(t));t=future.pop();draw();}};
 $('#add-row').onclick=()=>operate(()=>{t=C.tableAxis(t,'row',a.r+1);});
 $('#add-col').onclick=()=>operate(()=>{t=C.tableAxis(t,'col',a.c+1);});
 $('#remove-row').onclick=()=>operate(()=>{t=C.tableAxis(t,'row',a.r,true);a=b={r:Math.min(a.r,t.cells.length-1),c:Math.min(a.c,t.cells[0].length-1)};});
 $('#remove-col').onclick=()=>operate(()=>{t=C.tableAxis(t,'col',a.c,true);a=b={r:Math.min(a.r,t.cells.length-1),c:Math.min(a.c,t.cells[0].length-1)};});
 function mapSelection(fn){const q=C.normalizedRange(a,b);for(let r=q.r0;r<=q.r1;r++)for(let c=q.c0;c<=q.c1;c++)if(t.cells[r]?.[c])fn(t.cells[r][c]);}
 $('#cell-color').onchange=e=>operate(()=>mapSelection(c=>c.fill=e.target.value));$('#cell-bold').onclick=()=>operate(()=>mapSelection(c=>c.bold=!c.bold));
 $('#cell-align').onchange=e=>operate(()=>mapSelection(c=>c.align=e.target.value));
 $('#col-width').onchange=e=>operate(()=>t.widths[a.c]=Math.max(40,Math.min(1200,Number(e.target.value)||170)));
 $('#cell-emoji').onclick=()=>{const box=document.createElement('div');box.className='emoji-picker notice';box.innerHTML=Object.entries(EMOJI).slice(0,70).map(([g,u])=>`<button title="${esc(g)}" data-insert-cell-emoji="${esc(g)}"><img width="24" src="${u}" alt="${esc(g)}"></button>`).join('');$('#table-grid').before(box);$$('[data-insert-cell-emoji]',box).forEach(btn=>btn.onclick=()=>{operate(()=>{t.cells[a.r][a.c].text+=btn.dataset.insertCellEmoji;t.cells[a.r][a.c].html='';});box.remove();});};
 $('#table-save').onclick=()=>{try{sync();C.validateTable(t);const measured=$('.table-editor').offsetHeight;const real=page().nodes.find(n=>n.id===node.id);closeModal();change(()=>{real.table=t;real.w=Math.max(180,t.widths.reduce((a,b)=>a+b,0));real.h=Math.max(80,measured+42+(real.materials.length?28:0));});const visual=$(`[data-node="${CSS.escape(real.id)}"]`);if(visual?.querySelector('table')){real.h=visual.querySelector('table').offsetHeight+visual.querySelector('.table-title').offsetHeight+6+(real.materials.length?28:0);changed();render();}}catch(err){toast(err.message);}};draw();
}
function pickFiles(accept='',multiple=true){return new Promise(resolve=>{const input=document.createElement('input');input.type='file';input.accept=accept;input.multiple=multiple;input.style.display='none';document.body.append(input);input.onchange=()=>{resolve([...input.files]);input.remove();};input.oncancel=()=>{resolve([]);input.remove();};input.click();});}
async function legacyUploadFile(file,replaceId,options={}){
 const ctx=operationContext();if(file.size>512*1024*1024)throw Error('Файл больше 512 МБ');toast('Загрузка: '+file.name,10000);let m;
 const apply=()=>{acceptServerReceipt(ctx.doc,m);if(DOC!==ctx.doc||S.server!==ctx.server||S.home)throw new DOMException('Контекст документа изменился','AbortError');const samePage=S.project.pages[S.pageIndex]?.id===ctx.page;delete m.projectRevision;if(options.title)m.title=options.title;checkpoint();const i=S.project.materials.findIndex(x=>x.id===m.id);if(i>=0)S.project.materials[i]=m;else S.project.materials.push(m);if(options.attachNodeId&&samePage){const n=page().nodes.find(n=>n.id===options.attachNodeId);if(n)n.materials=[...new Set([...n.materials,m.id])];}changed();renderTop();renderInspector();toast('Загружено: '+m.title+(options.attachNodeId&&!samePage?' · добавлено в реестр, страница изменилась':''));return m;};
 if(S.server){await save();return serverMutation(ctx,async()=>{requireContext(ctx);m=await request('/api/upload',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name),'X-Project-Revision':String(S.project.revision),...(replaceId?{'X-Replace-Material':replaceId}:{})},body:file});return apply();});}
 else{const aid=guid();await dbPut('asset:'+aid,file);liveAssets.set(aid,URL.createObjectURL(file));const kind=file.type.startsWith('video/')?'video':file.type.startsWith('audio/')?'audio':file.type.startsWith('image/')?'image':file.type==='application/pdf'||/\.pdf$/i.test(file.name)?'pdf':'document';const prev=replaceId?mat(replaceId):null;m={id:replaceId||C.uid('material'),title:prev?.title||file.name,kind,asset:aid,filename:file.name,mime:file.type||'application/octet-stream',size:file.size,version:(prev?.version||0)+1,status:'Загружен'};}

 return apply();
}
async function v4InsertImages(files,point=nodeCenter()){
 for(let i=0;i<files.length;i++){const m=await uploadFile(files[i]);const image=new Image();image.src=assetURL(m);try{await image.decode();}catch{}const w=Math.min(250,image.naturalWidth||200),h=w*(image.naturalHeight||200)/(image.naturalWidth||200);change(()=>{const n=makeNode('image',point.x+i*40,point.y+i*40);n.title=m.title;n.w=w;n.h=h;n.imageMaterial=m.id;n.materials=[];n.fill='transparent';n.stroke='transparent';page().nodes.push(n);S.selected=new Set([n.id]);S.compact=false;collapsed().clear();});}fit([...S.selected]);}
function usage(id){const out=[];S.project.pages.forEach((p,i)=>p.nodes.forEach(n=>{if((n.materials||[]).includes(id)||n.imageMaterial===id||n.icons?.some(ic=>ic.material===id)||n.table?.cells.flat().some(c=>C.cellMaterialIds(c).includes(id))||C.inlineMaterialIds(n).includes(id))out.push({pageIndex:i,page:p.title,id:n.id,title:n.title});}));return out;}
function legacyRegistry(attachNodeId=null){
 const materials=S.project.materials;modal(attachNodeId?'Прикрепить материал':'Реестр материалов',`<div class="registry-tools row"><input id="registry-search" placeholder="Поиск по названию или адресу…"><div class="spacer"></div>${S.readOnly?'':'<button id="material-relink">Перепривязка адресов</button><button id="material-new-link">+ Ссылка</button><button id="material-upload" class="primary">Загрузить файлы</button>'}</div><div class="notice">Блоки ссылаются на ID материала. «Заменить файл» или изменение адреса в реестре обновляет источник сразу для всех его привязок. Внешние адреса не проверяются автоматически.</div><div style="overflow:auto"><table class="registry"><thead><tr><th>Материал</th><th>Тип / версия</th><th>Привязки</th><th>Действия</th></tr></thead><tbody id="registry-body"></tbody></table></div>`);
 function rows(query=''){const filtered=materials.filter(m=>(m.title+' '+(m.url||'')).toLowerCase().includes(query.toLowerCase()));$('#registry-body').innerHTML=filtered.map(m=>`<tr><td class="title-col">${sign(m.kind)} &nbsp; ${esc(m.title)}<small style="display:block;font-weight:400">${m.asset?(assetURL(m)?'В хранилище приложения':'Файл недоступен в этом браузере'):esc(m.url||'Без адреса')}</small></td><td><span class="badge">${esc(m.kind)}</span><br><small>версия ${m.version||1}</small></td><td><button data-usage="${esc(m.id)}">${usage(m.id).length} блоков</button></td><td><div class="row wrap"><button data-mopen="${esc(m.id)}">Открыть</button>${S.readOnly?'':`<button data-medit="${esc(m.id)}">Изменить</button><button data-mreplace="${esc(m.id)}">Заменить файл</button>`}${attachNodeId?`<button class="primary" data-mattach="${esc(m.id)}">Прикрепить</button>`:''}</div></td></tr>`).join('')||'<tr><td colspan="4">Материалы не найдены</td></tr>';
  $$('[data-mopen]').forEach(b=>b.onclick=()=>openMaterial(b.dataset.mopen));$$('[data-medit]').forEach(b=>b.onclick=()=>editMaterial(b.dataset.medit,attachNodeId));$$('[data-mreplace]').forEach(b=>b.onclick=async()=>{try{const fs=await pickFiles('',false);if(fs.length){await uploadFile(fs[0],b.dataset.mreplace);registry(attachNodeId);renderScene();}}catch(err){toast(err.message);}});$$('[data-mattach]').forEach(b=>b.onclick=()=>{const id=b.dataset.mattach;closeModal();change(()=>{const n=page().nodes.find(n=>n.id===attachNodeId);if(n&&!n.materials.includes(id))n.materials.push(id);});toast('Материал прикреплён');});$$('[data-usage]').forEach(b=>b.onclick=()=>showUsage(b.dataset.usage));
 }
 $('#registry-search').oninput=e=>rows(e.target.value);if(!S.readOnly){$('#material-relink').onclick=bulkRelink;$('#material-new-link').onclick=()=>editMaterial(null,attachNodeId);$('#material-upload').onclick=async()=>{try{const fs=await pickFiles();const ids=[];for(const f of fs)ids.push((await uploadFile(f)).id);if(attachNodeId&&ids.length){change(()=>{const n=page().nodes.find(n=>n.id===attachNodeId);n.materials=[...new Set([...n.materials,...ids])];});}registry(attachNodeId);}catch(err){toast(err.message);}};}rows();
}
const attachDialog=id=>registry(id);
function legacyEditMaterial(id,attachNodeId){
 const m=id?mat(id):{title:'',kind:'link',url:'',startAt:0};modal(id?'Изменить материал':'Новый материал-ссылка',`<div class="stack">${field('Название','mat-title',m.title)}<label class="field">Тип<select id="mat-kind">${[['link','Сайт / ссылка'],['video','Видео (прямая ссылка на файл)'],['pdf','PDF'],['document','Документ / презентация'],['image','Изображение'],['audio','Аудио'],['page','Страница внутри проекта']].map(([k,v])=>`<option value="${k}" ${m.kind===k?'selected':''}>${v}</option>`).join('')}</select></label>${field('Адрес HTTP / HTTPS или data:page/id,…','mat-url',m.url||'')}${field('Начать видео с секунды','mat-time',m.startAt||0,'number')}<label class="row"><input id="mat-embed" type="checkbox" ${m.embed?'checked':''}> Разрешить встраивание сайта в окно</label><p class="muted">${m.asset?'У материала уже есть загруженный файл. Чтобы переключиться на внешний адрес, заполните поле адреса. Старая копия останется в хранилище.':'Сайты могут запрещать встраивание. Для YouTube и подобных сервисов используйте разрешённую ссылку встраивания и тип «Сайт», либо открывайте их в новой вкладке.'}</p></div>`,`<button id="mat-save" class="primary">Сохранить</button>`,true);
 $('#mat-save').onclick=()=>{const title=$('#mat-title').value.trim(),url=$('#mat-url').value.trim(),kind=$('#mat-kind').value,startAt=Math.max(0,Number($('#mat-time').value)||0),embed=$('#mat-embed').checked;if(!title)return toast('Введите название');if(url&&!/^(https?:\/\/|data:page\/id,)/i.test(url))return toast('Разрешены только HTTP / HTTPS и внутренние страницы');if(!url&&!m.asset)return toast('Введите адрес или загрузите файл');closeModal();change(()=>{if(id){Object.assign(m,{title,kind,url,startAt,embed,version:(m.version||1)+1});if(url){delete m.asset;delete m.previewAsset;}}else{const mid=C.uid('material');S.project.materials.push({id:mid,title,kind,url,startAt,embed,version:1,status:'Не проверено'});if(attachNodeId){const n=page().nodes.find(n=>n.id===attachNodeId);if(n)n.materials.push(mid);}}});registry(attachNodeId);};
}
function showUsage(id){const us=usage(id);modal('Где используется материал',`<div class="stack">${us.map(u=>`<button class="full" style="justify-content:flex-start;white-space:normal;text-align:left" data-go-page="${u.pageIndex}" data-go-node="${esc(u.id)}"><span>${esc(u.title)}</span><small>${esc(u.page)}</small></button>`).join('')||'<p>Нет привязок в текущем черновике. Материал может использоваться в ранее опубликованных версиях.</p>'}</div>`,'',true);$$('[data-go-node]').forEach(b=>b.onclick=()=>{closeModal();switchPage(Number(b.dataset.goPage));render();focusNode(b.dataset.goNode);});}
function legacyShowNodeMaterials(n,kind){const ms=(n.materials||[]).map(mat).filter(m=>m&&(!kind||m.kind===kind));if(ms.length===1)return openMaterial(ms[0].id);modal(n.title,`<div class="stack">${ms.map(m=>`<button data-view-material="${esc(m.id)}" style="justify-content:flex-start">${sign(m.kind)} ${esc(m.title)}</button>`).join('')}</div>`,'',true);$$('[data-view-material]').forEach(b=>b.onclick=()=>openMaterial(b.dataset.viewMaterial));}
async function legacyOpenMaterial(id){
 if(S.server){try{if(!S.readOnly)await save();const latest=S.pub?(await request('/api/published/'+encodeURIComponent(S.pub))).materials:await request('/api/materials');S.project.materials=latest;}catch(err){toast(err.message,8000);return;}}
 const m=mat(id);if(!m)return toast('Материал не найден');
 if(m.kind==='page'||m.url?.startsWith('data:page/id,')){const pid=m.url.split(',')[1],index=S.project.pages.findIndex(p=>p.id===pid);if(index<0)return toast('Связанная страница отсутствует');closeModal();switchPage(index);S.selected.clear();render();fit();return;}
 const url=assetURL(m),preview=m.previewAsset?assetURL(m,true):m.previewMaterial?assetURL(mat(m.previewMaterial)):null;
 if(!url&&!preview)return modal(m.title,'<div class="notice warn">Файл недоступен. Откройте реестр и замените файл, либо импортируйте проект вместе с материалами.</div>','',true);
 let content='';const meta=`<p class="muted">${esc(m.filename||m.kind)} · версия ${m.version||1}${m.size?' · '+(m.size/1024/1024).toFixed(1)+' МБ':''}</p>`;
 if(m.kind==='video')content=`<video controls preload="metadata" playsinline src="${esc(url)}"></video><p class="muted" id="media-error"></p>`;
 else if(m.kind==='audio')content=`<audio controls src="${esc(url)}"></audio>`;
 else if(m.kind==='image')content=`<img class="viewer-img" alt="${esc(m.title)}" src="${esc(url)}">`;
 else if(m.kind==='pdf'||preview)content=`<iframe title="${esc(m.title)}" src="${esc(preview||url)}"></iframe>`;
 else if(m.kind==='link'&&m.embed)content=`<iframe title="${esc(m.title)}" sandbox="allow-scripts allow-forms allow-popups" referrerpolicy="no-referrer" src="${esc(url)}"></iframe><p class="muted">Пустое окно может означать, что сайт запрещает встраивание. Используйте «Открыть отдельно».</p>`;
 else if(m.kind==='document')content=`<div class="notice"><h3>Документ / презентация</h3><p>Исходный файл сохранён. Для просмотра внутри окна нужно статическое PDF-превью.</p>${S.readOnly?'':'<div class="row"><button id="create-preview">Создать PDF-превью</button><button id="manual-preview">Прикрепить готовое PDF</button></div>'}<p class="muted">Автоматическая конвертация работает в серверном режиме при установленном LibreOffice. Анимации и встроенные видео презентаций в статическом PDF не воспроизводятся.</p></div>`;
 else content=`<div class="notice"><p>Внешний ресурс:</p><p style="overflow-wrap:anywhere">${esc(m.url)}</p><p class="muted">Ссылка открывается отдельно. В редакторе материала можно разрешить просмотр внутри окна, когда сайт это поддерживает.</p></div>`;
 modal(m.title,meta+content,`<a class="badge" href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="padding:9px 13px;text-decoration:none">Открыть отдельно</a>${m.asset?`<a href="${esc(url+(S.server?(url.includes('?')?'&':'?')+'download=1':''))}" download="${esc(m.filename||m.title)}">Получить исходный файл</a>`:''}`);
 const video=$('video');if(video){video.onloadedmetadata=()=>{if(m.startAt&&m.startAt<video.duration)video.currentTime=m.startAt;};video.onerror=()=>{$('#media-error').textContent='Браузер не смог воспроизвести этот файл. Проверьте кодек (рекомендуется MP4 H.264/AAC или WebM) либо откройте исходный файл.';};}
 if($('#create-preview'))$('#create-preview').onclick=async()=>{if(!S.server)return toast('Автоконвертация доступна после запуска start.cmd / start.sh. Здесь можно прикрепить готовый PDF.');const ctx=operationContext();try{$('#create-preview').disabled=true;$('#create-preview').textContent='Конвертирую…';await save();await serverMutation(ctx,async()=>{const updated=await request('/api/preview/'+encodeURIComponent(m.id),{method:'POST',headers:{'X-Project-Revision':String(S.project.revision)}});acceptServerReceipt(ctx.doc,updated);requireContext(ctx);const current=findMaterial(m.id);if(current){if(current.asset===updated.asset)current.previewAsset=updated.previewAsset;current.version=updated.version;current.baseVersion=updated.baseVersion;changed();}});if(contextCurrent(ctx))openMaterial(m.id);}catch(err){if(contextCurrent(ctx)){toast(err.message,9000);openMaterial(m.id);}}};
 if($('#manual-preview'))$('#manual-preview').onclick=async()=>{try{const files=await pickFiles('.pdf',false);if(files.length){const previewMat=await uploadFile(files[0]);change(()=>{m.previewAsset=previewMat.asset;m.version=(m.version||1)+1;});openMaterial(m.id);}}catch(err){toast(err.message);}};
}
function drawingSettings(){modal('Параметры рисования',`<div class="stack"><div class="grid2">${field('Цвет','draw-color',S.drawColor,'color')}${field('Толщина линии','draw-width',S.drawWidth,'number')}</div><label class="row"><input id="draw-anchor" type="checkbox" ${S.anchorDrawing?'checked':''}> Привязывать рисунок к выбранному блоку</label><p class="muted">Привязанный рисунок перемещается и скрывается вместе с блоком. Для свободного рисунка снимите флажок.</p></div>`,`<button id="draw-settings-save" class="primary">Применить</button>`,true);$('#draw-settings-save').onclick=()=>{S.drawColor=$('#draw-color').value;S.drawWidth=Math.max(1,Math.min(30,Number($('#draw-width').value)||3));S.anchorDrawing=$('#draw-anchor').checked;closeModal();setTool('pen');};}
function legacyProjectMenu(){
 const edit=!S.readOnly;modal('Проект и экспорт',`<div class="grid2">${edit?`${button('save','Сохранить','Сохранить')}${button('rename-project','Название проекта','Название проекта')}${button('rename-page','Название страницы','Название страницы')}${button('import','Импорт XML draw.io / JSON','Импорт draw.io / JSON')}${button('layout','Автоматически расставить блоки всей страницы','Автораскладка страницы')}${button('original-positions','Вернуть импортированные координаты','Исходные координаты')}${button('groups','Вложенность, порядок и названия подпроцессов','Подпроцессы')}${button('draw-settings','Цвет, толщина и привязка рисунка','Настройки рисования')}${button('portable-edit','Автономный редактор с материалами','Автономный HTML-редактор')}`:''}${button('portable-view','Автономная копия для чтения','HTML для пользователей')}${button('export-json','Экспорт проекта и файлов в JSON','JSON с материалами')}${button('print','Подготовить PDF / печать','PDF / печать')}${button('report','Отчёт импорта','Отчёт импорта')}${S.server&&edit?button('server-backup','Резервная копия данных, файлов и публикаций','Резервная копия ZIP'):''}</div><div class="notice">HTML — переносимый снимок, а не автоматически обновляемая публикация. Для актуальных материалов используйте ссылку на серверную публикацию. Видеофайлы увеличивают размер экспорта.</div>`,'',true);$$('[data-action]',$('.modal')).forEach(b=>b.onclick=()=>action(b.dataset.action).catch(err=>toast(err.message,8000)));}
function download(blob,name){const u=URL.createObjectURL(blob);downloadURL(u,name);setTimeout(()=>URL.revokeObjectURL(u),60000);}
function downloadURL(url,name){const a=document.createElement('a');a.href=url;a.download=name;a.rel='noopener';document.body.append(a);a.click();a.remove();}
async function legacyPortableProject(){
 const p=C.clone(S.project);p.portableAssets={};const materialBytes=p.materials.reduce((s,m)=>s+(m.size||0),0);if(materialBytes>150*1024*1024)throw Error('Для HTML/JSON размер материалов ограничен 150 МБ. Используйте серверную публикацию или резервную копию ZIP.');
 for(const m of p.materials)for(const key of ['asset','previewAsset']){const id=m[key];if(!id||p.portableAssets[id])continue;let blob;if(S.server){const response=await fetch(assetURL(m,key==='previewAsset'));if(!response.ok)throw Error('Не удалось включить файл '+m.title);blob=await response.blob();}else blob=await dbGet('asset:'+id);if(blob)p.portableAssets[id]=await dataURL(blob);else throw Error('В экспорте отсутствует файл: '+m.title);}
 return p;
}
async function legacyExportJSON(){toast('Подготавливаю проект с материалами…',30000);const p=await portableProject();download(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}),'pipeline-project.json');toast('JSON содержит схему и загруженные материалы');}
async function legacySourceText(name,element){if(S.server)return (await fetch('/'+name)).text();const node=document.getElementById(element);if(!node)throw Error('Исходник для автономного экспорта не найден');return node.textContent;}
async function legacyExportHTML(readOnly){
 toast('Подготавливаю автономную копию…',30000);const p=await portableProject();const [css,core,app]=await Promise.all([sourceText('style.css','style-source'),sourceText('core.js','core-source'),sourceText('app.js','app-source')]);
 const safe=o=>JSON.stringify(o).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');const scriptEnd='</scr'+'ipt>';
 const html='<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(p.title)+' — Pipeline Studio</title><style id="style-source">'+css+'</style></head><body><div id="app"></div><div id="modal-root"></div><div id="toast" role="status"></div><script>window.SEED='+safe(p)+';window.PORTABLE_READONLY='+readOnly+';window.EMOJI='+safe(EMOJI)+';'+scriptEnd+'<script id="core-source">'+core.replace(/<\/script/gi,'<\\/script')+scriptEnd+'<script id="app-source">'+app.replace(/<\/script/gi,'<\\/script')+scriptEnd+'</body></html>';
 download(new Blob([html],{type:'text/html;charset=utf-8'}),readOnly?'Pipeline-Viewer.html':'Pipeline-Studio.html');toast(readOnly?'Автономный просмотрщик создан':'Автономный редактор создан');
}
async function importFile(){
 closeModal();const fs=await pickFiles('.json,.xml,.drawio',false);if(!fs.length)return;const f=fs[0];let p;
 try{const txt=await f.text();if(txt.trim().startsWith('{'))p=JSON.parse(txt);else{if(!S.server)throw Error('Импорт нового XML draw.io доступен в серверном режиме (start.cmd). Автономный редактор открывает JSON; исходная схема уже встроена.');p=await request('/api/import',{method:'POST',headers:{'Content-Type':'application/xml'},body:txt});}
  p=normalize(p);if(p.format!=='pipeline-studio'||!p.pages?.length)throw Error('Неверный формат проекта');for(const pg of p.pages){if(!Array.isArray(pg.nodes)||!Array.isArray(pg.edges))throw Error('Повреждённая страница');for(const n of pg.nodes)if(n.table)C.validateTable(n.table);}
  confirmDialog('Открыть импортированный проект?',`Текущий черновик будет заменён. Файл: ${f.name}. Перед подтверждением текущую схему можно сохранить через экспорт.`,async()=>{
   try{
    const old=C.clone(S.project),revision=S.project.revision;
    if(S.server&&p.portableAssets){for(const m of p.materials||[]){const originalId=m.id;for(const key of ['asset','previewAsset']){const aid=m[key];if(!aid||!p.portableAssets[aid])continue;const blob=dataBlob(p.portableAssets[aid]);const file=new File([blob],key==='previewAsset'?'preview.pdf':m.filename||'file',{type:blob.type});const uploaded=await request('/api/upload',{method:'POST',headers:{'X-File-Name':encodeURIComponent(file.name)},body:file});m[key]=uploaded.asset;}m.id=originalId;}}
    S.history.push(old);S.redo=[];S.project=p;S.project.revision=revision;const existing=new Map(old.materials.map(m=>[m.id,m]));for(const m of p.materials||[])existing.set(m.id,m);S.project.materials=[...existing.values()];S.pageIndex=0;S.selected.clear();S.collapsed={};await hydrateAssets();changed();render();fit();await save();toast('Проект импортирован');
   }catch(err){toast(err.message,9000);}
  });
 }catch(err){toast(err.message,9000);}
}
async function publish(){
 commitActiveEditors(); if(!S.server){modal('Публикация',`<p>Сейчас открыт автономный редактор. Создайте HTML для просмотра или запустите сервер, чтобы получить общую ссылку.</p><button id="publish-offline" class="primary">Создать HTML для пользователей</button>`,'',true);$('#publish-offline').onclick=()=>exportHTML(true).catch(err=>toast(err.message));return;}
 await save();const pub=await request('/api/publish',{method:'POST'});const url=location.origin+pub.path;modal('Версия опубликована',`<p>Публикация хранит снимок схемы. Реестр материалов остаётся общим: обновлённый источник доступен по тому же ID.</p><input id="publication-url" readonly value="${esc(url)}"><div class="notice">Адрес 127.0.0.1 работает только на этом компьютере. Для коллег запустите сервер в локальной сети с паролем и используйте сетевое имя компьютера. На Google Диске хранится архив проекта, а не запущенный сервер.</div>`,`<button id="copy-publication">Копировать</button><a href="${esc(url)}" target="_blank" rel="noopener noreferrer" class="badge" style="padding:9px">Открыть публикацию</a>`,true);$('#copy-publication').onclick=async()=>{try{await navigator.clipboard.writeText(url);toast('Ссылка скопирована');}catch{$('#publication-url').select();toast('Нажмите Ctrl+C для копирования');}};
}
function importReport(){const reports=S.project.importReport||[];modal('Отчёт импорта',`<table class="registry"><thead><tr><th>Страница</th><th>Элементы XML</th><th>Блоки</th><th>Связи</th><th>Таблицы</th></tr></thead><tbody>${reports.map(r=>`<tr><td>${esc(r.page)}</td><td>${esc(r.source_cells)}</td><td>${esc(r.nodes)}</td><td>${esc(r.edges)}</td><td>${esc(r.tables)}</td></tr>`).join('')}</tbody></table><div class="notice">Тексты и данные таблиц перенесены из исходника. Ячейки и строки входят в состав таблиц, а подписи связей — в связи; поэтому число блоков меньше числа XML-элементов. Внешние адреса не проверялись. Декоративные стили draw.io нормализованы. Исходные разделительные линии видны в свободном режиме при раскрытых группах.</div><p class="muted">Неразрешённые связи: ${reports.reduce((s,r)=>s+(Array.isArray(r.unresolved_edges)?r.unresolved_edges.length:0),0)}. Сохраните свой исходный XML для точного исходного оформления.</p>${reports.flatMap(r=>r.simplifications||[]).map(item=>`<p class="notice">${esc(item.id)}: ${esc(item.message)}</p>`).join('')}`);}
function printDialog(){modal('PDF / печать',`<div class="stack"><button id="print-visible" class="primary">Видимая схема целиком · A3</button><button id="print-detail" ${selected()?'':'disabled'}>Выбранный блок / таблица · подробно</button><button id="print-pages">Все страницы: текущая видимость групп</button><div class="notice">В диалоге браузера выберите «Сохранить как PDF». Цветные эмодзи представлены PNG-изображениями. Большую раскрытую схему лучше печатать отдельными подпроцессами, иначе текст при вписывании будет очень мелким. Видео остаётся интерактивным только в HTML / приложении.</div></div>`,'',true);$('#print-visible').onclick=()=>{closeModal();preparePrint('visible');window.print();};$('#print-detail').onclick=()=>{closeModal();preparePrint('detail');window.print();};$('#print-pages').onclick=()=>{closeModal();preparePrint('pages');window.print();};}
function legacyPreparePrint(mode='visible'){
 $$('.print-area').forEach(el=>el.remove());const area=document.createElement('div');area.className='print-area';document.body.append(area);
 if(mode==='detail'&&selected()){
  const n=selected();area.innerHTML=`<section class="print-sheet"><h1>${esc(S.project.title)}</h1><h2>${esc(page().title)}</h2><h3>${richText(n.title)}</h3>${n.table?`<div class="node table" style="position:relative;width:100%;height:auto;border:0;line-height:1.4;user-select:text">${tableHTML(n)}</div>`:`<div style="white-space:pre-wrap;font-size:17px;max-width:100%">${label(n)}</div>`}<div class="print-legend">Pipeline Studio · Материалы: ${(n.materials||[]).map(mat).filter(Boolean).map(m=>esc(m.title)).join(' · ')}</div></section>`;return area;
 }
 const pages=mode==='pages'?S.project.pages:[page()];
 pages.forEach((p,i)=>{const d=C.display(p,S.collapsed[p.id]||new Set(p.groups.map(g=>g.id)),S.compact,S.folded),b=sceneBounds(p,d),w=1450,h=910,z=Math.min(w/(b.w+50),h/(b.h+50),1.4),ns=new Map(d.nodes.map(n=>[n.id,n]));const svg=`<svg style="position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible"><defs><marker id="print-arrow-${i}" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="#96a3ba"/></marker></defs>${d.edges.map(e=>{const ep=C.edgePath(e,ns);return ep?`<path d="${ep.d}" fill="none" stroke="#96a3ba" stroke-width="1.8" ${e.arrow?`marker-end="url(#print-arrow-${i})"`:''} ${e.arrowStart?`marker-start="url(#print-arrow-${i})"`:''}/><text x="${ep.x}" y="${ep.y-7}" text-anchor="middle" font-size="11">${esc(e.label)}</text>`:'';}).join('')}</svg>`;
  const previous=S.display;S.display=d;const ink=`<svg style="position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible"><defs><marker id="print-ink-arrow-${i}" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z" fill="context-stroke"/></marker></defs>`+(p.drawings||[]).filter(st=>!st.legacy||(!S.compact&&(S.collapsed[p.id]?.size||0)===0)).map(s=>strokeHTML(s,true).replaceAll('url(#ink-arrow)',`url(#print-ink-arrow-${i})`)).join('')+'</svg>';S.display=previous;const section=document.createElement('section');section.className='print-sheet';section.innerHTML=`<h1>${esc(S.project.title)}</h1><h2>${esc(p.title)}</h2><div class="diagram-print" style="width:${w}px;height:${Math.min(h,(b.h+50)*z)}px"><div style="position:absolute;transform-origin:0 0;transform:scale(${z}) translate(${25-b.x}px,${25-b.y}px)">${d.frames.map(f=>`<div class="group-frame" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px;border-color:${esc(f.color)};background:transparent"><span class="group-label" style="color:${esc(f.color)};background:white">${richText(f.title)}</span></div>`).join('')}${labelFrames(d)}${svg}${d.nodes.map(n=>nodeHTML(n,true,p)).join('')}${ink}</div></div><div class="print-legend">Pipeline Studio · Масштаб схемы ${Math.round(z*100)}% · ${d.nodes.length} видимых блоков · Цветные эмодзи — изображения</div>`;area.append(section);
 });return area;
}
function legacyHelp(){modal('Как пользоваться',`<div class="grid2"><div><h3>Схема</h3><p>Нажмите на название подпроцесса слева или его карточку, чтобы свернуть / раскрыть ветку. «Уплотнять ветки» убирает пустые горизонтальные полосы.</p><p>Блок добавляется инструментом ▭ и щелчком по холсту. Двойной щелчок — текст или таблица. Перетаскивайте блоки; размер меняется за нижний правый угол.</p><p>Связь: перетащите синюю точку одного блока к синей точке другого. При перемещении блоков порты остаются теми же. Линию можно выбрать и изменить её подпись или стороны справа.</p><p>Shift + щелчки — несколько блоков. Shift + рамка на пустом холсте — прямоугольное выделение. Из выделения можно сделать новый подпроцесс.</p></div><div><h3>Материалы и оформление</h3><p>В правой панели нажмите «+» рядом с материалами. Загрузите файл или выберите запись из реестра. Видео и PDF открываются поверх схемы. «Заменить файл» в реестре сохраняет ID и все привязки.</p><p>Таблица: пишите прямо в ячейках, выделяйте диапазон через Shift, объединяйте и разъединяйте. Для иконки выберите эмодзи или загрузите изображение. Самостоятельное изображение можно привязать к текстовому блоку.</p><p>Карандаш, линия, стрелка, прямоугольник и эллипс — инструменты на холсте. Цвет, толщина и привязка рисунка — в меню «··· → Настройки рисования».</p></div></div><div class="notice"><strong>Клавиши:</strong> Ctrl+S — сохранить; Ctrl+Z / Ctrl+Y — отменить / повторить; Ctrl+D — дубликат; Delete — удалить; V — выделение; H или пробел — панорама; B — блок; T — текст; P — карандаш. Колесо меняет масштаб вокруг указателя.</div><h3>Новое в 0.2</h3><p>Подпроцессы: кнопка ⚙ слева или ··· у ветки. Можно менять родителя, порядок и название; расформирование контейнера сохраняет его блоки. Из выделения внутри группы создаётся вложенный подпроцесс.</p><p>Стрелки: двойной щелчок по линии добавляет точку маршрута. Перетащите круглый маркер, чтобы обойти блок; Shift + двойной щелчок по маркеру удаляет точку. Порты остаются фиксированными. Автоматического обхода всех препятствий пока нет.</p><p>Shift-выделение нескольких блоков открывает выравнивание и распределение. Стрелки клавиатуры сдвигают на 1 px, Shift + стрелки — на 10 px. Правый щелчок по блоку открывает команды.</p><p>В таблице строки и столбцы вставляются рядом с выбранной ячейкой; объединения пересчитываются при вставке и удалении. Содержимое объединённой ячейки сохраняется, пока остаётся хотя бы часть её диапазона.</p><h3>Хранение и публикации</h3><p>Автономный HTML сохраняет проект и файлы в IndexedDB этого браузера. Очистка данных браузера удаляет такую копию. Регулярно выгружайте JSON с материалами. Сервер хранит данные в app/data; резервная копия ZIP включает публикации и файлы. Публикация не меняет черновик и доступна только для чтения; пароль читателя не даёт доступ к редакторскому API.</p><p class="muted">Версия 0.2.0 · Цветные изображения эмодзи получены растеризацией Noto Color Emoji (Google / Noto contributors); файл шрифта не поставляется. Это пилотная версия, не аттестованная корпоративная система.</p>`);}
function legacyNormalize(p){
 if(!p||p.format!=='pipeline-studio'||!Array.isArray(p.pages)||!p.pages.length)throw Error('Неверный формат проекта');
 for(const pg of p.pages){for(const n of pg.nodes||[]){for(const k of ['x','y','w','h']){if(!Number.isFinite(n[k])||Math.abs(n[k])>1e7)throw Error('Некорректный размер или координаты блока');}n.fontSize=Math.max(8,Math.min(160,Number(n.fontSize)||13));n.type=['block','decision','comment','text','table','note','ellipse','image','label'].includes(n.type)?n.type:'block';for(const ic of n.icons||[])for(const k of ['x','y','w','h'])ic[k]=Number.isFinite(ic[k])?ic[k]:36;for(const row of n.table?.cells||[])for(const cell of row)if(cell){cell.rowspan=Number(cell.rowspan)||1;cell.colspan=Number(cell.colspan)||1;if(!Number.isInteger(cell.rowspan)||!Number.isInteger(cell.colspan))throw Error('Неверное объединение ячеек');}}
 for(const st of pg.drawings||[])for(const pt of st.points||[])if(!Number.isFinite(pt.x)||!Number.isFinite(pt.y))throw Error('Некорректный рисунок');}
 p.materials=p.materials||[];p.format='pipeline-studio';p.schemaVersion=2;p.pages.forEach(pg=>{pg.groups=pg.groups||[];pg.drawings=(pg.drawings||[]).map(s=>({...s,legacy:s.legacy??!!s.id.match(/^(NMVc|Nyj)/)}));pg.nodes.forEach(n=>{n.materials=n.materials||[];n.icons=n.icons||[];n.ports=C.ports(n);if(n.table){const cols=Math.max(...n.table.cells.map(r=>r.length));n.table.cells.forEach(row=>{while(row.length<cols)row.push({text:'',rowspan:1,colspan:1});});n.table.widths=n.table.widths||[];while(n.table.widths.length<cols)n.table.widths.push(150);}});C.hierarchy(pg);for(const e of pg.edges||[]){if(e.waypoints&&(!Array.isArray(e.waypoints)||e.waypoints.length>64||e.waypoints.some(w=>!Number.isFinite(w.dx)||!Number.isFinite(w.dy)||Math.abs(w.dx)>1e7||Math.abs(w.dy)>1e7)))throw Error('Некорректные точки маршрута связи');}});return p;
}
async function login(){
 $('#app').innerHTML=`<form class="login" id="login-form"><div class="logo">⌁</div><h1 style="margin-top:20px">Pipeline Studio</h1><p class="muted">Введите пароль редактора или читателя сервера.</p><label class="field">Пароль<input type="password" id="login-password" autocomplete="current-password" required></label><button class="primary full" style="margin-top:15px" type="submit">Войти</button><p class="muted" id="login-error"></p></form>`;
 $('#login-form').onsubmit=async e=>{e.preventDefault();try{const session=await request('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:$('#login-password').value})});S.role=session.role;await loadServer();}catch(err){$('#login-error').textContent=err.message;}};
}
async function legacyLoadServer(){
 if(S.pub){S.project=normalize(await request('/api/published/'+encodeURIComponent(S.pub)));S.readOnly=true;}
 else if(S.role==='reader'){
  const list=await request('/api/publications');$('#app').innerHTML=`<div class="login"><h1>Опубликованные процессы</h1>${list.map(p=>`<a style="display:block;padding:14px 0" href="/?view=${p.id}">${esc(p.title)}</a>`).join('')||'<p>Публикаций пока нет.</p>'}</div>`;return;
 }else S.project=normalize(await request('/api/project'));
 renderShell();render();fit();
}
async function legacyInit(){
 try{
  try{await idbOpen();}catch{S.volatile=true;console.warn('IndexedDB unavailable; use file export to preserve this session.');}
 S.pub=new URLSearchParams(location.search).get('view');S.locked=!!S.pub||!!window.PORTABLE_READONLY;
  if(window.SEED){S.readOnly=!!window.PORTABLE_READONLY;const stored=!S.readOnly?await dbGet('project'):null;S.project=normalize(C.clone(stored?.id===window.SEED.id?stored:window.SEED));await hydrateAssets();renderShell();render();fit();if(!S.readOnly){S.dirty=true;await save();}}
  else{S.server=true;const session=await request('/api/session');S.role=session.role;if(!session.role)await login();else await loadServer();}
 }catch(err){$('#app').innerHTML=`<div class="login"><h1>Не удалось открыть проект</h1><p>${esc(err.message)}</p><p>Для серверной версии запустите start.cmd / start.sh. Автономный HTML открывается без сервера в современном браузере.</p><button onclick="location.reload()">Повторить</button></div>`;console.error(err);}
}
/** Nested subprocess editing is structural; collapse/zoom is only personal presentation. */
function groupsDialog(){
 if(S.readOnly)return;closeModal();const h=C.hierarchy(page());
 modal('Подпроцессы',`<p class="muted">Вложенность не изменяет связи между этапами. Расформирование удаляет только контейнер, но не его содержимое.</p><div class="group-manager">${h.flat.map(({group:g,depth})=>`<div class="group-manager-row" style="padding-left:${depth*22+12}px"><span class="dot" style="background:${esc(g.color||'#7376e6')}"></span><strong>${esc(g.title)}</strong><small>${h.members(g.id).length} блоков · уровень ${depth+1}</small><button data-config-group="${esc(g.id)}">Настроить</button></div>`).join('')||'<p>Выделите блоки и нажмите «Создать подпроцесс».</p>'}</div>`, '<button id="group-new-empty">+ Пустой подпроцесс</button>',true);
 $$('[data-config-group]').forEach(b=>b.onclick=()=>groupEditor(b.dataset.configGroup));
 $('#group-new-empty').onclick=()=>inputDialog('Создать подпроцесс','Название','Подпроцесс',title=>{change(()=>page().groups.push({id:C.uid('group'),title,members:[],parentId:null,order:page().groups.length,color:'#7376e6'}));groupsDialog();});
}
function groupEditor(id){
 if(S.readOnly)return;const h=C.hierarchy(page()),g=h.byId.get(id);if(!g)return groupsDialog();
 const parents=h.flat.filter(({group:x})=>!h.ancestors(x.id).includes(id));
 modal('Подпроцесс: '+g.title,`<div class="stack">${field('Название','group-title',g.title)}<label class="field">Внутри подпроцесса<select id="group-parent"><option value="">Верхний уровень</option>${parents.map(({group:x,path})=>`<option value="${esc(x.id)}" ${g.parentId===x.id?'selected':''}>${esc(path)}</option>`).join('')}</select></label><div class="grid2">${field('Порядок среди соседей','group-order',g.order||0,'number')}${field('Цвет','group-color',g.color||'#7376e6','color')}</div><div class="notice">${g.members.length} прямых блоков; ${h.members(id).length} всего, включая вложенные. Общие этапы лучше оставлять у общего родителя, а не дублировать.</div></div>`,`<button id="group-dissolve" class="danger">Расформировать</button><span class="spacer"></span><button id="group-save" class="primary">Применить</button>`,true);
 $('#group-save').onclick=()=>{try{const title=$('#group-title').value.trim();if(!title)return toast('Введите название');const parentId=$('#group-parent').value,order=Number($('#group-order').value)||0,color=$('#group-color').value;const updated=C.reparentGroup(page(),id,parentId);Object.assign(updated.groups.find(x=>x.id===id),{title,order,color});change(()=>S.project.pages[S.pageIndex]=updated);closeModal();}catch(err){toast(err.message);}};
 $('#group-dissolve').onclick=()=>confirmDialog('Расформировать подпроцесс?',`«${g.title}»: блоки и вложенные группы перейдут к его родителю. Линии и материалы останутся.`,()=>{change(()=>{S.project.pages[S.pageIndex]=C.dissolveGroup(page(),id);collapsed().delete(id);});groupsDialog();});
}
function legacyArrangeButtons(){return `<div class="arrange-panel"><small>Выровнять блоки</small><div class="grid3">${[['left','По левому краю','⇤'],['center','Центры по горизонтали','↔'],['right','По правому краю','⇥'],['top','По верхнему краю','⤒'],['middle','Центры по вертикали','↕'],['bottom','По нижнему краю','⤓']].map(([id,title,symbol])=>button('arrange-'+id,title,symbol)).join('')}</div><div class="row">${button('arrange-horizontal','Равные горизонтальные промежутки','⇹')}${button('arrange-vertical','Равные вертикальные промежутки','⇵')}<small>Распределить</small></div><small>Уплотнённый вид будет зафиксирован для точного размещения.</small></div>`;}
function arrangeSelection(mode){
 if(S.readOnly)return;const p=S.compact?C.materializeLayout(page(),S.display):page(),result=C.arrange(p,[...S.selected],mode),before=new Map(p.nodes.map(n=>[n.id,n])),after=new Map(result.nodes.map(n=>[n.id,n]));
 for(const [id,owner] of S.display?.hiddenOwner||[]){const n=after.get(id),a=before.get(owner),b=after.get(owner);if(n&&!n.locked&&!n.anchorId&&a&&b){n.x+=b.x-a.x+(b.offsetX||0)-(a.offsetX||0);n.y+=b.y-a.y+(b.offsetY||0)-(a.offsetY||0);}}
 change(()=>{S.project.pages[S.pageIndex]=result;S.compact=false;});
}
function legacyNudge(key,step){
 if(S.readOnly)return;const dx=key==='ArrowLeft'?-step:key==='ArrowRight'?step:0,dy=key==='ArrowUp'?-step:key==='ArrowDown'?step:0;
 change(()=>{if(S.compact){S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);S.compact=false;}for(const n of page().nodes)if(S.selected.has(n.id)){if(n.anchorId){if(!S.selected.has(n.anchorId)){n.anchorX=(n.anchorX||0)+dx;n.anchorY=(n.anchorY||0)+dy;}}else{n.offsetX=(n.offsetX||0)+dx;n.offsetY=(n.offsetY||0)+dy;}}});
}
function legacyRouteInspector(edge){
 const shown=S.display.edges.find(e=>e.id===edge.id);if(shown?.proxy)return '<div class="notice">Это сводная связь свёрнутых групп. Раскройте подпроцессы, чтобы редактировать исходные линии.</div>';
 return `<div class="divider"></div><h3>Маршрут</h3><small>Точек: ${(edge.waypoints||[]).length}. Двойной щелчок по линии добавляет точку. Круглые маркеры можно перетаскивать.</small><div class="row">${button('route-add','Добавить точку обхода','+ Точка')}${button('route-clear','Убрать все ручные точки','Сброс')}</div><small>Shift + двойной щелчок по точке — удалить. Точки хранятся относительно выхода; в свёрнутом виде временно используется сводная линия.</small>`;
}
function addRoutePoint(point){
 if(S.readOnly)return;const edge=page().edges.find(e=>e.id===S.selectedEdge),shown=S.display.edges.find(e=>e.id===S.selectedEdge);if(!edge||!shown)return;
 if(shown.proxy)return toast('Сначала раскройте подпроцессы этой связи');
 if((edge.waypoints||[]).length>=64)return toast('Не более 64 точек на связь');
 const ns=new Map(S.display.nodes.map(n=>[n.id,n])),route=C.edgePath(shown,ns),origin=C.endpoint(ns.get(edge.source),edge.sourcePort,'right');const pt=point||{x:route.x,y:route.y-50};
 let insert=(edge.waypoints||[]).length;
 if(point&&route.controls.length){let best=Infinity,position=0;for(let j=1;j<route.points.length;j++){const a=route.points[j-1],b=route.points[j],vx=b.x-a.x,vy=b.y-a.y,den=vx*vx+vy*vy,f=den?Math.max(0,Math.min(1,((pt.x-a.x)*vx+(pt.y-a.y)*vy)/den)):0,d=(pt.x-a.x-vx*f)**2+(pt.y-a.y-vy*f)**2;if(d<best){best=d;insert=position;}if(position<route.controls.length&&Math.hypot(b.x-route.controls[position].x,b.y-route.controls[position].y)<.001)position++;}}
 const next=C.clone(shown);delete next.manualRoute;delete next.manualRouteMode;next.waypoints=next.waypoints||[];next.waypoints.splice(insert,0,{dx:pt.x-origin.x,dy:pt.y-origin.y});if(!C.routeEditAllowed(S.display,edge.id,next))return toast('Точка создаёт наложение блока или пересечение связи.');change(()=>copyRoute(edge,next));
}
function resetRoute(){if(S.readOnly)return;const edge=page().edges.find(e=>e.id===S.selectedEdge);if(edge){const next=C.clone(edge);delete next.waypoints;delete next.manualRoute;delete next.manualRouteMode;if(!C.routeEditAllowed(S.display,edge.id,next))return toast('Автоматический маршрут создаёт пересечение. Прежний маршрут сохранён.');change(()=>copyRoute(edge,next));}}
function legacyContextMenu(e){
 if(S.readOnly||currentModal)return;e.preventDefault();document.getElementById('canvas-context')?.remove();
 const nd=e.target.closest('[data-node]'),ed=e.target.closest('[data-edge]');let choices=[];
 if(nd){const n=page().nodes.find(n=>n.id===nd.dataset.node);if(!n)return;if(!S.selected.has(n.id))S.selected=new Set([n.id]);S.selectedEdge=null;S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();renderInspector();choices=[[n.table?'table-edit':'edit-text',n.table?'Редактировать таблицу':'Редактировать текст'],['attach','Прикрепить материалы'],['duplicate','Дублировать'],['group','Создать подпроцесс'],['delete','Удалить']];}
 else if(ed){S.selectedEdge=ed.dataset.edge;S.selected.clear();renderInspector();renderEdges();choices=[['route-add','Добавить точку маршрута'],['route-clear','Сбросить маршрут'],['delete','Удалить связь']];}
 else {choices=[['context-block','Добавить блок здесь'],['context-table','Добавить таблицу здесь'],['groups','Управление подпроцессами'],['fit','Вписать схему']];}
 const point=worldPoint(e),menu=document.createElement('div');menu.id='canvas-context';menu.className='canvas-context';menu.setAttribute('role','menu');menu.style.left=Math.min(e.clientX,innerWidth-245)+'px';menu.style.top=Math.min(e.clientY,innerHeight-250)+'px';menu.innerHTML=choices.map(([id,title])=>`<button role="menuitem" data-context="${id}">${title}</button>`).join('');document.body.append(menu);
 function close(){menu.remove();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',escape,true);}
 const outside=ev=>{if(!menu.contains(ev.target))close();},escape=ev=>{if(ev.key==='Escape')close();};document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',escape,true);
 $$('[data-context]',menu).forEach(b=>b.onclick=async()=>{const cmd=b.dataset.context;close();try{if(cmd.startsWith('context-'))addNode(cmd.slice(8),point);else await action(cmd);}catch(err){toast(err.message);}});menu.querySelector('button')?.focus();
}
function legacyBulkRelink(){
 if(S.readOnly)return;modal('Массовая перепривязка адресов',`<div class="stack">${field('Старое начало адреса','relink-old','')}${field('Новое начало адреса','relink-new','')}<p class="muted">Только внешние HTTP/HTTPS-источники. Загруженные файлы, ID материалов и привязки блоков не изменяются. Проверка доступности новых адресов не выполняется.</p><button id="relink-preview">Показать изменения</button><div id="relink-preview-list"></div></div>`,`<button id="relink-apply" class="primary" disabled>Применить</button>`,true);
 let changes=[];const reset=()=>{changes=[];$('#relink-apply').disabled=true;$('#relink-preview-list').textContent='';};$('#relink-old').oninput=reset;$('#relink-new').oninput=reset;
 $('#relink-preview').onclick=()=>{const from=$('#relink-old').value.trim(),to=$('#relink-new').value.trim();try{for(const u of [from,to]){const parsed=new URL(u);if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw Error();}}catch{return toast('Введите начало HTTP / HTTPS-адреса без учётных данных');}changes=S.project.materials.filter(m=>!m.asset&&m.url?.startsWith(from)).map(m=>({id:m.id,title:m.title,before:m.url,after:to+m.url.slice(from.length)}));if(changes.some(c=>{try{return !['http:','https:'].includes(new URL(c.after).protocol);}catch{return true;}}))return toast('Некорректный итоговый адрес');$('#relink-preview-list').innerHTML=`<strong>Материалов: ${changes.length}</strong>`+changes.map(c=>`<div class="relink-item"><b>${esc(c.title)}</b><del>${esc(c.before)}</del><span>${esc(c.after)}</span></div>`).join('');$('#relink-apply').disabled=!changes.length;};
 $('#relink-apply').onclick=()=>{if(changes.some(c=>mat(c.id)?.url!==c.before))return toast('Источник изменился: повторите предпросмотр');change(()=>{for(const c of changes){const m=mat(c.id);m.url=c.after;m.version=(m.version||1)+1;m.status='Адрес изменён, не проверен';}});registry();toast('Обновлены адреса: '+changes.length);};
}


/* 0.3: The editor is an application. A document and its referenced files are separate.
   All filesystem access is explicitly granted by the user; imported HTML is parsed, never run. */
const RELEASE='__STUDIO_RELEASE__';
function desktopAvailable(){return typeof window.STUDIO_DESKTOP?.call==='function';}
function setUIScale(percent){
 const value=Math.min(130,Math.max(80,Number(percent)||100));
 const root=document.documentElement;
 root.style.setProperty('--ui-scale',value/100);
 root.toggleAttribute('data-scaled-ui',value!==100);
 return value;
}
function interfaceSettings(){
 const current=Math.round(Number(document.documentElement.style.getPropertyValue('--ui-scale')||1)*100);
 modal('Настройки интерфейса',`<div class="ui-scale-picker"><label for="ui-scale">Масштаб интерфейса</label><output id="ui-scale-value" for="ui-scale">${current}%</output><input id="ui-scale" type="range" min="80" max="130" step="5" value="${current}"><button type="button" id="ui-scale-reset">${uiIcon('undo')} Сбросить</button></div>`,'',true,'interface-settings');
 const slider=$('#ui-scale'),output=$('#ui-scale-value');
 const apply=value=>{
  const dialog=slider.closest('.modal-floating'),position=dialog?.getBoundingClientRect();
  const percent=setUIScale(value);
  if(position)positionDialog(dialog,position.left,position.top);
  slider.value=percent;output.textContent=percent+'%';
  try{localStorage.setItem('pipeline-studio:ui-scale',String(percent));}catch{}
 };
 slider.oninput=()=>apply(slider.value);
 $('#ui-scale-reset').onclick=()=>apply(100);
}
function nativeAvailable(){return desktopAvailable()||!!window.STUDIO_NATIVE?.token&&location.hostname==='127.0.0.1';}
async function nativeCall(route,data={}){if(desktopAvailable())return window.STUDIO_DESKTOP.call(route,data);if(!nativeAvailable())throw Error('Открытие оригиналов доступно в приложении Pipeline Studio');const response=await fetch('/native/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Studio-Token':window.STUDIO_NATIVE.token},body:JSON.stringify(data),cache:'no-store'});const result=await response.json();if(!response.ok)throw Error(result.error||'Не удалось обратиться к исходному файлу');return result;}
async function applicationSettings(){
 if(!desktopAvailable())return;
 const {selected,options,previewBundled}=await nativeCall('office-viewer-settings');
 const choices=options.map(({id,label,available})=>`<option value="${esc(id)}" ${id===selected?'selected':''} ${available?'':'disabled'}>${esc(label)}${available?'':' · не найдено'}</option>`).join('');
 const help=previewBundled?'Для предпросмотра Studio использует LibreOffice из portable-сборки.':'Для предпросмотра Studio использует установленный LibreOffice.';
 modal('Просмотр офисных файлов',`<div class="stack"><label class="field">Открывать оригиналы офисных файлов в<select id="office-viewer" aria-describedby="office-viewer-help">${choices}</select></label><p class="muted" id="office-viewer-help">${help}</p><p id="office-viewer-error" class="notice warn" role="alert" hidden></p></div>`,
  '<button id="office-viewer-save" class="primary">Сохранить</button>',true);
 const select=$('#office-viewer'),save=$('#office-viewer-save'),error=$('#office-viewer-error');
 const update=()=>{save.disabled=!options.some(option=>option.id===select.value&&option.available);error.hidden=true;};
 select.onchange=update;
 save.onclick=async()=>{
  save.disabled=select.disabled=true;
  try{
   await nativeCall('set-office-viewer',{id:select.value});
   if(save.isConnected)closeModal();
  }catch(e){
   save.disabled=select.disabled=false;
   error.textContent=e.message;
   error.hidden=false;
  }
 };
 update();
}
function nativeSource(m,preview=false){return {nativePath:preview?m.previewNativePath:m.nativePath,path:materialPath(m,preview),documentPath:DOC.nativePath||''};}
async function nativeSourceURL(m,preview=false){const info=await nativeCall('stat',nativeSource(m,preview));if(info.state!=='ok')throw Error(info.detail+': '+info.nativePath);if(desktopAvailable())return info.fileURL;return '/native/content?path='+encodeURIComponent(info.nativePath)+'&token='+encodeURIComponent(window.STUDIO_NATIVE.token)+'&v='+info.lastModified;}
function originalFileHelp(m){const parent=registryReturn();modal('Открыть исходный файл',`<p><strong>${esc(m.title||m.filename)}</strong></p><p>Откройте этот HTML в <strong>Pipeline Studio</strong> и выберите оригинал источника. Приложение сможет открыть его в системной программе и показать в папке.</p><p class="muted">PDF, видео и картинки можно просматривать и в браузере.</p>`,'',true);currentModal.onDismiss=()=>restoreRegistry(parent);}
let DOC={key:null,name:'',handle:null,root:null,files:new Map(),sessionFiles:new Map(),urls:new Map(),direct:false,exportedAt:0};
let finishInitialization;const editorReady=new Promise(resolve=>finishInitialization=resolve);
let recentDocuments=[];
let documentOpenVersion=0;
function reserveDocumentOpen(){return ++documentOpenVersion;}
const sourceHistory=new WeakMap();
function operationContext(){return {doc:DOC,project:S.project,page:S.project?.pages[S.pageIndex]?.id,server:S.server};}
function contextCurrent(ctx,withPage=false){return DOC===ctx.doc&&S.project===ctx.project&&S.server===ctx.server&&!S.home&&(!withPage||S.project?.pages[S.pageIndex]?.id===ctx.page);}
function requireContext(ctx,withPage=false){if(!contextCurrent(ctx,withPage)||S.readOnly)throw new DOMException('Контекст документа изменился','AbortError');}
function serverMutation(ctx,work){const run=()=>{requireContext(ctx);return work();},job=(ctx.doc.serverQueue||Promise.resolve()).then(run,run);ctx.doc.serverQueue=job.catch(()=>{});return job;}
function commitActiveEditors(){
 const active=document.activeElement;
 if(active?.dataset?.blockTitle)setBlockTitle(active);
 else if(active?.closest?.('#inspector')&&active.matches?.('input,textarea,select'))active.dispatchEvent(new Event('change',{bubbles:true}));
 if(quickEdit)finishQuickEdit();if(quickEdgeEdit)finishEdgeLabel();
}
// A receipt is transport state, not undoable document content.
function applyServerBases(doc,project){
 project.revision=doc.serverRevision??project.revision;
 for(const m of project.materials){const v=doc.materialBases?.get(m.id);if(v!==undefined)m.baseVersion=v;else delete m.baseVersion;}
 return project;
}
function acceptServerReceipt(doc,receipt,full=false){
 const revision=receipt.revision??receipt.projectRevision;if(!Number.isSafeInteger(revision)||revision<(doc.serverRevision||0))return;
 doc.serverRevision=revision;if(full)doc.materialBases=new Map();doc.materialBases||=new Map();
 for(const [id,v] of Object.entries(receipt.materialVersions||{}))if(Number.isSafeInteger(v)&&v>0)doc.materialBases.set(id,v);
 if(receipt.id&&Number.isSafeInteger(receipt.baseVersion??receipt.version))doc.materialBases.set(receipt.id,receipt.baseVersion??receipt.version);
 if(DOC===doc&&S.server)applyServerBases(doc,S.project);
}
function serverSnapshot(doc){
 const p=applyServerBases(doc,documentSnapshot());
 p.deletedMaterials=(p.deletedMaterials||[]).filter(m=>doc.materialBases.has(m.id)).map(m=>({...m,version:doc.materialBases.get(m.id)}));return p;
}
function switchPage(index){
 if(!Number.isInteger(index)||!S.project?.pages[index])throw Error('Страница не найдена');
 closeCanvasMenu();
 stopMoveCommand();cancelCanvasGesture();stopSourceLeader();
 sourceLeaderSelection=null;
 commitActiveEditors();resetConnectionCommand();S.drag=null;S.connectionCycle=null;S.selectedSegment=null;stopPlacement();
 S.selected.clear();S.selectedEdges.clear();S.selectedDrawings?.clear();S.selectedBuses?.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.search='';S.labelScope=null;S.pageIndex=index;
}
function historySnapshot(){const p=documentSnapshot();sourceHistory.set(p,{doc:DOC,files:new Map(DOC.sessionFiles),handles:new Map(DOC.sourceHandles||[])});return p;}
Object.assign(S,{home:false,leftHidden:false,rightHidden:false,selectedEdges:new Set(),selectedBus:null,pendingPort:null,iconEdit:false,selectedIcon:0});
const safeJSON=o=>JSON.stringify(o).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const prettyName=s=>String(s||'Новый процесс').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,150);
const typeName={video:'Видео',pdf:'PDF',link:'Сайт',document:'Документ',image:'Изображение',audio:'Аудио',page:'Внутренняя ссылка на лист',node:'Внутренняя ссылка на блок'};
function caught(fn){return (...args)=>Promise.resolve().then(()=>fn(...args)).catch(e=>{if(e?.name!=='AbortError')toast(e.message||String(e),8500);});}
function documentSnapshot(){const p=C.clone(S.project);p.viewState={compact:S.compact,collapsed:Object.fromEntries(Object.entries(S.collapsed).map(([k,v])=>[k,[...v]])),page:S.pageIndex,collapsedRows:Object.fromEntries(Object.entries(S.collapsedRows||{}).map(([k,v])=>[k,[...v]]))};return p;}
function setDirtyFile(){S.fileDirty=true;}
function changed(){S.dirty=true;S.fileDirty=true;S.editVersion++;clearTimeout(saveTimer);saveTimer=setTimeout(()=>save().catch(e=>toast(e.message,8000)),700);updateStatus();}
function updateStatus(){const el=$('#save-status');if(!el)return;
 const label=S.readOnly?'Просмотр документа':S.saving?'Сохраняю черновик…':S.dirty?'Сохраняется в браузере…':S.server?'Черновик на сервере':S.volatile?'Временная сессия: сохраняйте HTML':'Черновик в браузере';
 el.textContent=label+(!S.readOnly?(S.fileDirty?' · файл ещё не обновлён':' · файл сохранён'):'');el.title=DOC.name||'Документ ещё не сохранён отдельным файлом';
}
function recentFilePath(path){
 const file=nativeFilePath(path);
 return !file?'':file.windows?path.replaceAll('\\','/').toLowerCase():path;
}
function distinctRecents(rows,handleAliases){
 const keys=new Set(),files=new Map(),newest=(a,b)=>(b.modified||0)-(a.modified||0);
 for(const r of [...rows].sort(newest)){
  if(keys.has(r.key))continue;
  keys.add(r.key);
  const path=!r.server&&recentFilePath(r.nativePath||r.path),id=path?JSON.stringify(['file',path,r.importDigest||'']):'draft:'+(handleAliases?.get(r.key)||r.key);
  let group=files.get(id);
  if(!group){group={latest:r,pending:null,exportedAt:0};files.set(id,group);}
  if(r.fileDirty&&!group.pending)group.pending=r;
  group.exportedAt=Math.max(group.exportedAt,r.exportedAt||0);
 }
 // Opening an unchanged original in an older Studio created a newer clean card.
 // Keep recoverable edits unless a later explicit write already superseded them.
 return [...files.values()].map(g=>g.pending?.modified>g.exportedAt?g.pending:g.latest).sort(newest);
}
async function recentHandleAliases(){
 const rows=(await dbGet('recent-v3')||[]).filter(r=>!r.server&&!recentFilePath(r.nativePath||r.path));
 const aliases=new Map(),known=[];
 for(const r of rows){
  if(!rows.some(other=>other.key!==r.key&&other.name===r.name))continue;
  const handle=await dbGet('handle:'+r.key);
  if(!handle?.isSameEntry)continue;
  for(const other of known){
   if(other.name!==r.name||other.importDigest!==r.importDigest)continue;
   try{if(await handle.isSameEntry(other.handle)){aliases.set(r.key,other.key);break;}}catch{}
  }
  if(!aliases.has(r.key))known.push({key:r.key,name:r.name,importDigest:r.importDigest,handle});
 }
 return aliases;
}
async function updateRecents(record=null,forget=null,handleAliases){
 const merge=rows=>{
  if(record)rows=[record,...rows.filter(r=>r.key!==record.key)];
  return distinctRecents(rows,handleAliases).filter(r=>r.key!==forget).slice(0,30);
 };
 // Keep changes made by different editor windows in the same IndexedDB transaction.
 if(!DB){
  const rows=merge(volatileStore.get('recent-v3')||[]);
  volatileStore.set('recent-v3',rows);return rows;
 }
 return new Promise((resolve,reject)=>{
  const tx=DB.transaction('store','readwrite'),store=tx.objectStore('store'),read=store.get('recent-v3');
  let rows;
  read.onsuccess=()=>{
   const previous=read.result||[];rows=merge(previous);
   if(record||rows.length!==previous.length||rows.some((r,i)=>r!==previous[i]))store.put(rows,'recent-v3');
  };
  tx.oncomplete=()=>resolve(rows);tx.onabort=()=>reject(tx.error);
 });
}
async function findRecentFile(path,handle,importDigest=''){
 const identity=recentFilePath(path);
 if(!identity&&!handle?.isSameEntry)return;
 const rows=distinctRecents(await dbGet('recent-v3')||[]);
 for(const r of rows){
  if(r.server||(r.importDigest||'')!==importDigest)continue;
  if(identity&&recentFilePath(r.nativePath||r.path)===identity)return r;
  if(handle?.isSameEntry){
   const previous=await dbGet('handle:'+r.key);
   if(previous)try{if(await handle.isSameEntry(previous))return r;}catch{}
  }
 }
}
async function rememberDocument(){
 if(!DOC.key||S.readOnly)return;
 const doc=DOC;
 const rec={key:DOC.key,title:S.project.title,name:DOC.name||'Документ не сохранён',modified:Date.now(),exportedAt:DOC.exportedAt||0,server:!!S.server,path:DOC.path||'',folderName:DOC.folderName||'',fileDirty:!!S.fileDirty,nativePath:DOC.nativePath||'',nativeDigest:DOC.nativeDigest||''};
 if(doc.editableHTML)rec.editableHTML=true;
 if(doc.browserURL)rec.browserURL=doc.browserURL;
 if(doc.importDigest&&!doc.exportedAt)rec.importDigest=doc.importDigest;
 recentDocuments=await updateRecents(rec);
 if(doc.handle)try{await dbPut('handle:'+rec.key,doc.handle);}catch{}
 if(doc.root)try{await dbPut('root:'+rec.key,doc.root);}catch{}
 try{await dbPut('sources:'+rec.key,[...doc.sourceHandles]);}catch{}
}
async function save(){
 if(!S.project||S.readOnly||!S.dirty)return;
 if(S.saving){await new Promise(r=>setTimeout(r,80));return save();}
 let version=S.editVersion,p=documentSnapshot();const key=DOC.key,doc=DOC,server=S.server,ctx=operationContext();
 S.saving=true;updateStatus();
 try{if(server){await serverMutation(ctx,async()=>{version=S.editVersion;p=serverSnapshot(doc);const ans=await apiPut('/api/project',p);acceptServerReceipt(doc,ans,true);if(DOC===doc){for(const m of S.project.materials){const v=doc.materialBases.get(m.id);if(v!==undefined)m.version=v;}}});}
  else{p.revision=(p.revision||0)+1;await dbPut('document:'+key,p);if(DOC===doc)S.project.revision=p.revision;}
  if(DOC===doc){if(version===S.editVersion)S.dirty=false;await rememberDocument();}
 }finally{S.saving=false;updateStatus();}
}
function normalize(p){const was=p?.schemaVersion||1;C.validatePresentation(p);
 for(const pg of p?.pages||[])if(pg.nodes?.some(n=>n.drawioText===true)&&!pg.layoutOptions?.drawioLayout)
  pg.layoutOptions={...pg.layoutOptions,autoSpace:false,drawioLayout:true};
 const out=legacyNormalize(p);out.schemaVersion=was;C.normalizeV6(out);
 const documentNumbering=Object.hasOwn(out,'nextBlockNumber');
 delete out.nextBlockNumber;
 for(const pg of out.pages){
  if(pg.layoutOptions?.drawioLayout)C.restoreDrawioJunctions?.(pg);
  for(const n of pg.nodes){
   if(n.table)C.validateTable(n.table);
   if(documentNumbering&&!Object.hasOwn(pg,'nextBlockNumber'))delete n.blockNumber;
  }
  C.ensureBlockNumbers(pg);
 }
 return reconcileCommentSources(out);
}
function collapsed(){if(!S.project)return new Set();const p=page();if(!S.collapsed[p.id])S.collapsed[p.id]=new Set(p.collapseMode==='groups'?p.groups.map(g=>g.id):p.nodes.filter(n=>n.collapsible).map(n=>n.id));return S.collapsed[p.id];}
async function activateDocument(project,{name='',handle=null,key=null,server=false,readOnly=false,direct=false,path='',nativePath='',nativeDigest='',importDigest='',fileDirty=false,editableHTML=false,browserURL='',openToken=null}={}){
 const token=openToken??++documentOpenVersion;if(token!==documentOpenVersion)return;let prepared=normalize(C.clone(project));stopMoveCommand();cancelCanvasGesture();stopPlacement();commitActiveEditors();if(S.dirty&&!S.readOnly)await save();if(token!==documentOpenVersion)return;
 if(!key&&!server&&!readOnly){
  const existing=await findRecentFile(nativePath||path,handle,importDigest);
  if(existing){
   key=existing.key;
   if(existing.fileDirty){
    const draft=await dbGet('document:'+key);
    if(draft&&(draft.id===prepared.id||importDigest&&existing.importDigest===importDigest)){prepared=normalize(C.clone(draft));fileDirty=true;nativeDigest=existing.nativeDigest||nativeDigest;}
   }
  }
  if(token!==documentOpenVersion)return;
 }
 const next={key:key||C.uid('doc'),name,handle,root:null,files:new Map(),sessionFiles:new Map(),urls:new Map(),sourceHandles:new Map(),direct,editableHTML,browserURL,exportedAt:0,nativePath,nativeDigest,importDigest,serverRevision:server?prepared.revision:undefined,materialBases:new Map(server?prepared.materials.map(m=>[m.id,m.baseVersion??m.version??1]):[])};
 if(key){next.handle=handle||await dbGet('handle:'+key)||null;next.root=await dbGet('root:'+key)||null;const rec=(await dbGet('recent-v3')||[]).find(r=>r.key===key);next.path=rec?.path||'';next.folderName=rec?.folderName||next.root?.name||'';next.nativePath=nativePath||rec?.nativePath||'';next.nativeDigest=nativeDigest||rec?.nativeDigest||'';next.exportedAt=rec?.exportedAt||0;next.importDigest=importDigest||rec?.importDigest||'';}
 if(path)next.path=path;
 if(next.nativePath)next.path=next.nativePath;if(direct&&location.protocol==='file:')next.path=decodeURIComponent(location.pathname).replace(/^\/([A-Za-z]:)/,'$1');
 const rows=Object.fromEntries(Object.entries(prepared.viewState?.collapsedRows||{}).map(([k,v])=>[k,new Set(v)]));let rowControls={};if(readOnly){const pref=await dbGet('reader-rows:'+prepared.id);if(pref){rowControls=pref.controls||{};for(const [k,v] of Object.entries(pref.collapsed||{}))rows[k]=new Set(v);}}
 if(!server)next.sourceHandles=new Map(await dbGet('sources:'+next.key)||[]);
 const assets=new Map(),discard=()=>{for(const u of assets.values())URL.revokeObjectURL(u);};
 try{await hydrateAssets(prepared,server,assets);if(token!==documentOpenVersion)return discard();stopMoveCommand();cancelCanvasGesture();stopSourceLeader();commitActiveEditors();while(S.dirty&&!S.readOnly){await save();if(token!==documentOpenVersion)return discard();}}catch(e){discard();throw e;}
 closeFilePopover();closeNodeStatus();stopPlacement();finishEdgeLabel(false);closeModal();clearTimeout(saveTimer);for(const u of DOC.urls.values())URL.revokeObjectURL(u);for(const u of liveAssets.values())URL.revokeObjectURL(u);DOC=next;liveAssets=assets;diagramClipboard=null;
 S.project=prepared;S.connectionBlockChoice='';S.connectionBlockTemplate=null;S.labelScope=null;S.inspectorTab='properties';S.server=server;S.readOnly=readOnly;S.locked=readOnly;S.home=false;S.view={x:60,y:60,z:1};S.pageIndex=Math.max(0,Math.min(prepared.pages.length-1,prepared.viewState?.page||0));
 S.history=[];S.redo=[];S.selected=new Set();S.selectedEdges=new Set();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();resetConnectionCommand();S.materialChecks=new Map();S.popover=null;S.guides=[];S.iconEdit=false;S.placement=null;S.addingBusPair=null;S.search='';S.folded=new Set();S.tableClassViews=new Map();S.collapsed=Object.fromEntries(Object.entries(prepared.viewState?.collapsed||{}).map(([k,v])=>[k,new Set(v)]));S.tool='select';S.quickCell=null;quickEdit=null;S.connectionCycle=null;if(S.propertyPainter)S.propertyPainter.source=null;
 S.collapsedRows=rows;S.rowControls=rowControls;S.compact=prepared.viewState?.compact!==false;S.dirty=false;S.fileDirty=!readOnly&&(fileDirty||!name||(project.schemaVersion||1)<3);renderShell();render();fit();if(!readOnly){S.dirty=true;await save();}return prepared;
}

async function home(){
 const openToken=++documentOpenVersion;stopMoveCommand();cancelCanvasGesture();stopSourceLeader();stopPlacement();commitActiveEditors();if(S.dirty&&!S.readOnly)await save();if(openToken!==documentOpenVersion)return;stopMoveCommand();cancelCanvasGesture();stopPlacement();clearTimeout(saveTimer);closeFilePopover();closeNodeStatus();finishEdgeLabel(false);closeModal();S.home=true;resetConnectionCommand();
 recentDocuments=await updateRecents(null,null,await recentHandleAliases());const legacy=await dbGet('project');
 if(openToken!==documentOpenVersion)return;
 $('#app').classList.remove('read-only','reader-layout');
 $('#app').innerHTML=`<header class="home-header"><div class="brand"><span class="logo">⌁</span><strong>Pipeline Studio <span class="version-tag">${RELEASE}</span></strong></div><div class="row"><button id="home-settings" type="button" class="ui-command" title="Настройки интерфейса" aria-label="Настройки интерфейса">${uiIcon('settings')}<span class="command-caption">Интерфейс</span></button>${desktopAvailable()?`<button id="home-office-settings" type="button" class="ui-command" title="Просмотр офисных файлов" aria-label="Просмотр офисных файлов">${uiIcon('preview')}<span class="command-caption">Офисные файлы</span></button>`:''}</div></header><main class="home-main"><section class="home-intro"><div class="caps">ВАШИ ПРОЦЕССЫ. ВАШИ ФАЙЛЫ.</div><h1>С чего начнём?</h1><p>Studio — отдельно. Документы и материалы — в ваших папках.<br>Откройте пайплайн для редактирования или создайте новый.</p><div class="home-actions"><button id="home-new" class="primary"><span>＋</span><strong>Новый документ</strong><small>Чистый холст</small></button><button id="home-open"><span>▱</span><strong>Открыть схему</strong><small>HTML, JSON или draw.io (.drawio, .xml)</small></button></div></section><section class="recent-section"><div class="row spread"><h2>Недавние документы</h2><small>${desktopAvailable()?'Черновики приложения':'Черновики этого браузера'} · не поиск по всему диску</small></div><div class="recent-list">${recentDocuments.map(r=>`<div class="recent-item"><span class="document-mark">▱</span><div class="recent-info"><strong>${esc(r.title)}</strong><small class="recent-path" title="${esc(r.path||r.name)}">${r.path&&r.path!==r.name?'Путь: '+esc(r.path):esc(r.name)+' · полный путь недоступен браузеру'}</small><small>${new Date(r.modified).toLocaleString('ru-RU')}</small></div><button data-recent="${esc(r.key)}">Открыть</button><button class="icon ghost" data-forget="${esc(r.key)}" title="Убрать из недавних, не удаляя файл">×</button></div>`).join('')||'<div class="recent-empty">Здесь появятся документы, которые вы откроете в Studio.<br>HTML-программа больше не содержит вашу рабочую схему.</div>'}</div>${legacy?'<button id="recover-legacy" style="margin-top:16px">Восстановить найденный черновик 0.2</button>':''}${S.serverAvailable?'<button id="home-server" style="margin:16px 0">Открыть серверный черновик</button>':''}</section><section class="home-notes"><div><strong>Редактирование</strong><p>Открыть документ → изменить → сохранить HTML. Автокопия в браузере не заменяет файл на диске.</p></div><div><strong>Просмотр</strong><p>Коллеги открывают HTML документа. Видео и PDF загружаются из папок по ссылкам, а не упаковываются в HTML.</p></div></section></main>`;
 $('#home-new').onclick=()=>inputDialog('Новый документ','Название','Новый процесс',caught(async title=>{const p={format:'pipeline-studio',schemaVersion:3,id:C.uid('project'),title,revision:0,materials:[],pages:[C.createPage('Основной процесс')],settings:{autoBus:true}};await activateDocument(p);S.fileDirty=true;updateStatus();}));
 $('#home-open').onclick=()=>openDocumentPicker().catch(e=>toast(e.message));
 $('#home-settings').onclick=interfaceSettings;
 if($('#home-office-settings'))$('#home-office-settings').onclick=caught(applicationSettings);
 $$('[data-recent]').forEach(b=>b.onclick=caught(()=>openRecentDocument(b.dataset.recent)));
 $$('[data-forget]').forEach(b=>b.onclick=caught(async()=>{await updateRecents(null,b.dataset.forget);return home();}));
 if($('#recover-legacy'))$('#recover-legacy').onclick=caught(()=>activateDocument(legacy,{name:'Восстановленный черновик 0.2'}));
 if($('#home-server'))$('#home-server').onclick=caught(openServerDocument);
 $('#app').ondragover=e=>e.preventDefault();$('#app').ondrop=e=>{if(!S.home)return;e.preventDefault();const f=e.dataTransfer.files[0];if(f)openDocumentFile(f).catch(err=>toast(err.message));};
}
const editableHTMLMarker='meta[name="pipeline-studio-mode"][content="editable"]';
function readDocumentText(text){
 const input=String(text).replace(/^\uFEFF/,'').trim();
 if(input.startsWith('{'))return {project:normalize(JSON.parse(input)),editableHTML:false};
 const doc=new DOMParser().parseFromString(input,'text/html'),node=doc.querySelector('script#pipeline-document[type="application/json"]');
 if(node)return {project:normalize(JSON.parse(node.textContent)),editableHTML:!!doc.head.querySelector(editableHTMLMarker)};
 // Read only the literal JSON value from legacy exports. No eval / script execution.
 for(const script of doc.querySelectorAll('script')){
  const match=script.textContent.match(/(?:^|;)\s*window\.SEED\s*=\s*/);if(!match)continue;
  const raw=script.textContent.slice(match.index+match[0].length);let inString=false,escape=false,depth=0,start=-1;
  for(let i=0;i<raw.length;i++){const ch=raw[i];if(inString){if(escape)escape=false;else if(ch==='\\')escape=true;else if(ch==='"')inString=false;continue;}
   if(ch==='"'){inString=true;continue;}if(ch==='{'){if(start<0)start=i;depth++;}else if(ch==='}'){depth--;if(depth===0&&start>=0)return {project:normalize(JSON.parse(raw.slice(start,i+1))),editableHTML:false};}
   if(start<0&&!/\s/.test(ch)&&ch!=='{')break;
  }
 }
 throw Error('Это не документ Pipeline Studio. Нужен HTML / JSON с данными схемы, а не сама программа Studio.');
}
function parseDocumentText(text){return readDocumentText(text).project;}
const drawioFile=name=>/\.(?:drawio|xml)$/i.test(name);
async function openDocumentText(text,options){
 if(!drawioFile(options.name)){
  const {project,editableHTML}=readDocumentText(text);
  return activateDocument(project,{...options,editableHTML});
 }
 if(options.openToken!==documentOpenVersion)return;
 const title=options.name.replace(/(?:\.drawio)?\.(?:drawio|xml)$/i,'')||'Схема draw.io';
 const project=await C.importDrawio(text,title);
 if(options.openToken!==documentOpenVersion)return;
 // The source identifies the pending import in Recents. A first save always chooses an HTML target.
 const path=options.nativePath||options.path||'',handle=options.handle||null;
 let digest=options.nativeDigest||'';
 if(!digest&&(path||handle)&&globalThis.crypto?.subtle){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 }
 if(options.openToken!==documentOpenVersion)return;
 const active=await activateDocument(project,{name:options.name,path,handle,importDigest:digest?'drawio-v2:'+digest:'',fileDirty:true,openToken:options.openToken});
 if(!active)return;
 if(active.id!==project.id){toast('Открыт черновик импортированной схемы');return active;}
 const reports=project.importReport,skipped=reports.reduce((n,r)=>n+r.unresolved_edges.length,0),simplified=reports.reduce((n,r)=>n+r.simplifications.length,0);
 toast('Импорт draw.io · Листов: '+reports.length+' · Блоков: '+reports.reduce((n,r)=>n+r.nodes,0)+' · Связей: '+reports.reduce((n,r)=>n+r.edges,0)+(simplified?' · Упрощено фигур: '+simplified:'')+(skipped?' · Пропущено связей: '+skipped:'')+'. Сохраните схему как HTML.',8000);
 return active;
}
async function openDocumentFile(file,handle=null,opts={}){
 const openToken=opts.openToken??++documentOpenVersion;
 if(file.size>(drawioFile(file.name)?20:40)*1024*1024)throw Error(drawioFile(file.name)?'Файл draw.io превышает 20 МБ':'Документ превышает 40 МБ');
 const text=await file.text();if(openToken!==documentOpenVersion)return;
 const active=await openDocumentText(text,{name:file.name,handle,path:file.path||file.webkitRelativePath||'',...opts,openToken});
 if(active&&!handle&&!drawioFile(file.name)&&openToken===documentOpenVersion)toast('Документ открыт. Команда «Подключить папку материалов» находится под шестерёнкой.',6500);
 return active;
}

async function openDocumentPicker(drawioOnly=false){
 const openToken=++documentOpenVersion;commitActiveEditors();if(S.dirty&&!S.readOnly)await save();
 if(nativeAvailable()){
  const info=await nativeCall('pick-document',drawioOnly?{format:'drawio'}:{});if(info.cancelled)return;
  let text;if(desktopAvailable())text=(await nativeCall('read-document',{nativePath:info.nativePath})).text;
  else{const response=await fetch('/native/content?path='+encodeURIComponent(info.nativePath)+'&token='+encodeURIComponent(window.STUDIO_NATIVE.token),{cache:'no-store'});if(!response.ok)throw Error('Документ недоступен');text=await response.text();}
  if(openToken===documentOpenVersion)return openDocumentText(text,{name:info.filename,nativePath:info.nativePath,nativeDigest:info.digest,openToken});return;
 }
 const drawioType={description:'Схемы draw.io',accept:{'application/xml':['.drawio','.xml']}};
 const types=drawioOnly?[drawioType]:[{description:'Документы Studio и draw.io',accept:{'text/html':['.html','.htm'],'application/json':['.json'],...drawioType.accept}}];
 if(window.showOpenFilePicker&&window.isSecureContext){try{const [h]=await showOpenFilePicker({types,multiple:false,startIn:DOC.handle||DOC.root||'documents'});return await openDocumentFile(await h.getFile(),h,{openToken});}catch(e){if(e.name==='AbortError')return;if(!['SecurityError','NotAllowedError'].includes(e.name))throw e;}}
 const fs=await pickFiles(drawioOnly?'.drawio,.xml':'.html,.htm,.json,.drawio,.xml',false);if(fs.length)return openDocumentFile(fs[0],null,{openToken});
}
async function openRecentFile(key){const h=await dbGet('handle:'+key);if(!h){toast('Браузер не сохранил доступ к исходному файлу. Выберите его снова.',6000);return openDocumentPicker();}try{if(await h.queryPermission({mode:'read'})!=='granted'&&await h.requestPermission({mode:'read'})!=='granted')return;return openDocumentFile(await h.getFile(),h,{key});}catch(e){if(e.name==='NotFoundError')throw Error('Файл перемещён. Откройте его из новой папки — браузерный черновик сохранён.');throw e;}}
async function selectFolder(){
 if(window.showDirectoryPicker&&window.isSecureContext){try{const h=await showDirectoryPicker({mode:'read',id:'pipeline-project',startIn:DOC.handle||DOC.root||'documents'});return {root:h,files:null,name:h.name};}catch(e){if(e.name==='AbortError')return null;if(!['SecurityError','NotAllowedError'].includes(e.name))throw e;}}
 return new Promise(resolve=>{const i=document.createElement('input');i.type='file';i.webkitdirectory=true;i.multiple=true;i.hidden=true;document.body.append(i);i.onchange=()=>{const fs=[...i.files],files=new Map();for(const f of fs){const parts=(f.webkitRelativePath||f.name).split('/');parts.shift();files.set(parts.join('/'),f);}const name=fs[0]?.webkitRelativePath.split('/')[0]||'Папка';i.remove();resolve({root:null,files,name});};i.oncancel=()=>{i.remove();resolve(null);};i.click();});
}
async function folderEntries(handle,prefix='',out=[]){for await(const [name,h] of handle.entries()){if(out.length>10000)throw Error('В папке больше 10 000 файлов. Выберите папку конкретного проекта.');const path=prefix+name;if(h.kind==='directory')await folderEntries(h,path+'/',out);else out.push({path,handle:h});}return out;}
async function bindFolder(){
 const ctx=operationContext(),doc=ctx.doc,native=desktopAvailable()&&doc.nativePath;
 const choice=native?await nativeCall('pick-folder',{documentPath:doc.nativePath}):await selectFolder();
 if(!choice||choice.cancelled||!contextCurrent(ctx))return false;
 if(!native){
  const parts=doc.handle&&choice.root?.resolve?await choice.root.resolve(doc.handle).catch(()=>null):null;
  if(!contextCurrent(ctx))return false;
  doc.root=choice.root;doc.files=choice.files||new Map();
  if(parts)doc.path=choice.name+'/'+parts.join('/');
  doc.sessionFiles.clear();
  for(const url of doc.urls.values())URL.revokeObjectURL(url);
  doc.urls.clear();
 }
 doc.folderName=choice.name;S.materialChecks.clear();
 await rememberDocument();if(!contextCurrent(ctx))return false;
 await primeImages();if(!contextCurrent(ctx))return false;
 render();toast('Папка подключена: '+choice.name+'. Файлы не копируются в HTML.',6500);
 return true;
}
function validRelative(s){if(typeof s!=='string')return false;const text=s.replace(/\\/g,'/');if(!text||/^\/|^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(text)||/[\x00-\x1f]/.test(text))return false;return !text.split('/').some(p=>p==='..'||/^%2e/i.test(p));}
function httpURL(s){try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}}
function materialPath(m,preview=false){return (preview?m.previewPath:m.path)||'';}
function assetURL(m,preview=false){
 if(!m)return '';const key=m.id+(preview?':preview':'');if(DOC.urls.has(key))return DOC.urls.get(key);
 const path=materialPath(m,preview);if(path&&portableRelative(path)){
  const f=DOC.sessionFiles.get(key)||DOC.files.get(path);if(f){const u=URL.createObjectURL(f);DOC.urls.set(key,u);return u;}
  const encoded=path.replace(/\\/g,'/').split('/').map(encodeURIComponent).join('/');
  if(S.project?.materialBaseURL&&httpURL(S.project.materialBaseURL))return new URL(encoded,S.project.materialBaseURL.replace(/\/?$/,'/')).href;
  // A preview may have no resolvable base (e.g. about:blank). Missing media
  // must never abort document startup; folder selection can resolve it later.
  if(DOC.direct||DOC.nativePath||DOC.browserURL){try{const base=DOC.nativePath?nativeFilePath(DOC.nativePath)?.url:DOC.browserURL||location.href,u=new URL(encoded,base);return ['http:','https:','file:'].includes(u.protocol)?u.href:'';}catch{}}
 }
 const nativePath=preview?m.previewNativePath:m.nativePath;if(location.protocol==='file:'&&nativePath&&!DOC.sessionFiles.has(key))return nativeFilePath(nativePath)?.url||'';
 if(preview&&m.previewURL)return httpURL(m.previewURL)||'';
 return legacyAssetURL(m,preview);
}
async function resolveMaterial(m,preview=false){
 if(!m)return '';const path=materialPath(m,preview),key=m.id+(preview?':preview':''),doc=DOC,project=S.project,server=S.server,root=doc.root,registered=project.materials.find(x=>x.id===m.id),handle=doc.sourceHandles?.get(key),session=doc.sessionFiles.get(key),files=doc.files;
 const signature=()=>JSON.stringify(preview?[m.previewPath,m.previewNativePath,m.previewURL,m.previewAsset]:[m.path,m.nativePath,m.url,m.asset]);const initial=signature();
 doc.sourceReads||=new Map();const token={};doc.sourceReads.set(key,token);
 const current=()=>{if(DOC!==doc||S.project!==project||S.server!==server||(registered&&project.materials.find(x=>x.id===m.id)!==registered)||signature()!==initial||doc.sourceHandles?.get(key)!==handle||doc.root!==root||doc.files!==files||doc.sessionFiles.get(key)!==session||doc.sourceReads.get(key)!==token)throw new DOMException('Источник или документ изменился','AbortError');};
 if(nativeAvailable()&&(path||(preview?m.previewNativePath:m.nativePath))){const url=await nativeSourceURL(m,preview);current();return url;}
 if(handle){const file=await handle.getFile();current();doc.sessionFiles.set(key,file);if(doc.urls.has(key))URL.revokeObjectURL(doc.urls.get(key));const u=URL.createObjectURL(file);doc.urls.set(key,u);return u;}
 if(session){if(!doc.urls.has(key))doc.urls.set(key,URL.createObjectURL(session));return doc.urls.get(key);}
 if(path&&root&&validRelative(path)){
  try{let permission=await root.queryPermission({mode:'read'});current();if(permission!=='granted'){permission=await root.requestPermission({mode:'read'});current();}if(permission!=='granted')throw Error('Доступ к папке не предоставлен');
   const parts=path.replace(/\\/g,'/').split('/').filter(p=>p&&p!=='.');let h=root;for(const part of parts.slice(0,-1)){h=await h.getDirectoryHandle(part);current();}const fh=await h.getFileHandle(parts.at(-1));current();const file=await fh.getFile();current();
   if(doc.urls.has(key))URL.revokeObjectURL(doc.urls.get(key));const u=URL.createObjectURL(file);doc.urls.set(key,u);return u;
  }catch(e){if(e.name==='NotFoundError')throw Error('Файл не найден: '+path+'. Исправьте путь в реестре или подключите правильную папку.');throw e;}
 }
 current();return assetURL(m,preview);
}
function nativeFilePath(value){
 if(typeof value!=='string')return null;
 const drive=/^[A-Za-z]:[\\/]/.test(value),unc=value.startsWith('\\\\')||value.startsWith('//');
 if(!drive&&!unc&&!value.startsWith('/'))return null;
 const windows=drive||unc,path=windows?value.replace(/\\/g,'/'):value;
 const encoded=path.split('/').map((part,index)=>drive&&index===0?part:encodeURIComponent(part)).join('/');
 return {windows,url:(drive?'file:///':unc?'file:':'file://')+encoded};
}
function relativeMaterialPath(nativePath,documentPath){
 const source=nativeFilePath(nativePath),target=nativeFilePath(documentPath);
 if(!source||!target||source.windows!==target.windows)return '';
 const a=new URL(source.url),b=new URL(target.url),parts=u=>u.pathname.split('/').filter(Boolean).map(decodeURIComponent),from=parts(b).slice(0,-1),to=parts(a);
 const normalize=part=>source.windows?part?.toLowerCase():part;
 if(source.windows&&(a.host!==b.host||normalize(from[0])!==normalize(to[0])))return '';
 let common=0;
 while(common<from.length&&common<to.length&&normalize(from[common])===normalize(to[common]))common++;
 const relative=to.slice(common);
 if(!source.windows&&relative.some(part=>part.includes('\\')))return '';
 return [...from.slice(common).map(()=> '..'),...relative].join('/');
}
function portableRelative(path){return typeof path==='string'&&validRelative(path.replace(/^(?:\.\.[\\/])+/,'./'));}
const materialFileFields=[['path','nativePath'],['previewPath','previewNativePath']];
function materialAbsolutePath(relative,documentPath){
 const base=nativeFilePath(documentPath);
 if(!portableRelative(relative)||!base)return '';
 try{
  const encoded=relative.replace(/\\/g,'/').split('/').map(encodeURIComponent).join('/');
  const u=new URL(encoded,base.url),pathname=decodeURIComponent(u.pathname);
  if(!base.windows)return pathname;
  return (u.host?'//'+u.host+pathname:pathname.replace(/^\/([A-Za-z]:)/,'$1')).replaceAll('/','\\');
 }catch{return '';}
}
function rebaseMaterialPaths(project,documentPath,sourceDocumentPath='',resolved=new Map()){
 if(!documentPath)return;
 for(const m of project.materials)for(const [key,native] of materialFileFields){
  const physical=resolved.get(m.id+':'+native)||materialAbsolutePath(m[key],sourceDocumentPath)||m[native];if(!physical)continue;
  if(native==='nativePath'&&m[native]!==physical)delete m.nativeOpenURL;m[native]=physical;
  const relative=relativeMaterialPath(physical,documentPath);if(relative)m[key]=relative;else delete m[key];
 }
}
async function resolveMaterialSources(project,sourceDocumentPath){
 const resolved=new Map();if(!nativeAvailable())return resolved;
 for(const m of project.materials)for(const [key,native] of materialFileFields)if(m[native]||sourceDocumentPath&&portableRelative(m[key]))try{
  const info=await nativeCall('stat',{nativePath:m[native]||'',path:m[key]||'',documentPath:sourceDocumentPath});if(info.state==='ok'&&info.nativePath)resolved.set(m.id+':'+native,info.nativePath);
 }catch{}
 return resolved;
}
function applySavedMaterialPaths(project,before,saved,target,sourceDocumentPath){
 const originals=new Map(before.materials.map(m=>[m.id,m])),prepared=new Map(saved.materials.map(m=>[m.id,m])),resolved=new Map(),links=new Map();
 for(const m of project.materials){const old=originals.get(m.id),next=prepared.get(m.id);if(!old||!next)continue;
  for(const [key,native] of materialFileFields)if(m[key]===old[key]&&m[native]===old[native]&&next[native]){resolved.set(m.id+':'+native,next[native]);if(native==='nativePath')links.set(m.id,next.nativeOpenURL);}
 }
 rebaseMaterialPaths(project,target,sourceDocumentPath,resolved);
 for(const m of project.materials)if(links.has(m.id)){if(links.get(m.id))m.nativeOpenURL=links.get(m.id);else delete m.nativeOpenURL;}
}
async function primeImages(){for(const m of S.project.materials.filter(m=>m.kind==='image'))try{await resolveMaterial(m);}catch{}}
function inferKind(file){const ext=(file.name||'').split('.').at(-1).toLowerCase();return file.type?.startsWith('video/')||['mp4','webm','ogv','mov','mkv'].includes(ext)?'video':file.type?.startsWith('audio/')||['mp3','wav','ogg'].includes(ext)?'audio':file.type?.startsWith('image/')||['png','jpg','jpeg','webp','gif','svg','ico'].includes(ext)?'image':ext==='pdf'?'pdf':'document';}
function materialFilePath(file,explicitPath=null){
 let path=explicitPath||(file.webkitRelativePath||'').split('/').slice(1).join('/');
 if(!path){const matches=[...DOC.files].filter(([,f])=>f.name===file.name&&f.size===file.size&&f.lastModified===file.lastModified);if(matches.length===1)path=matches[0][0];}
 return path||file.name;
}
async function uploadFile(file,replaceId,explicitPath=null,options={}){
 if(S.readOnly)throw Error('Документ открыт для просмотра');
 if(S.server)return legacyUploadFile(file,replaceId,options);
 const path=materialFilePath(file,explicitPath);if(!validRelative(path))throw Error('Некорректный путь к файлу');
 const prev=replaceId?mat(replaceId):null,m={id:replaceId||C.uid('material'),title:options.title||prev?.title||file.name,kind:inferKind(file),path,filename:file.name,mime:file.type||'application/octet-stream',size:file.size,version:(prev?.version||0)+1,status:'Внешний файл'};
 checkpoint();const idx=S.project.materials.findIndex(x=>x.id===m.id);if(idx>=0)S.project.materials[idx]=m;else S.project.materials.push(m);
 if(options.attachNodeId){const n=page().nodes.find(n=>n.id===options.attachNodeId);if(n)n.materials=[...new Set([...n.materials,m.id])];}
 DOC.sourceHandles?.delete(m.id);if(options.handle)DOC.sourceHandles?.set(m.id,options.handle);S.materialChecks.delete(m.id);DOC.sessionFiles.set(m.id,file);DOC.sessionFiles.delete(m.id+':preview');for(const key of [m.id,m.id+':preview']){if(DOC.urls.has(key))URL.revokeObjectURL(DOC.urls.get(key));DOC.urls.delete(key);}DOC.urls.set(m.id,URL.createObjectURL(file));changed();renderTop();renderInspector();
 toast('Источник добавлен: '+path,4500);return m;
}
async function sourceText(name,element){const node=document.getElementById(element);if(node)return node.textContent;const response=await fetch('/'+name);if(!response.ok)throw Error('Не удалось прочитать код '+name);return response.text();}
async function portableProject(embed=false,snapshot=null,documentPath=DOC.nativePath||'',sourceDocumentPath=DOC.nativePath||''){
 if(!snapshot){commitActiveEditors();snapshot=documentSnapshot();}const p=C.clone(snapshot);delete p.portableAssets;
 const resolved=await resolveMaterialSources(p,sourceDocumentPath);rebaseMaterialPaths(p,documentPath,sourceDocumentPath,resolved);
 if(nativeAvailable())for(const m of p.materials)if(m.nativePath){delete m.nativeOpenURL;try{const info=await nativeCall('link',{nativePath:m.nativePath});m.nativeOpenURL=info.openURL||(info.openKey?location.origin+'/open-original?path='+encodeURIComponent(info.nativePath)+'&key='+encodeURIComponent(info.openKey):'');}catch{}}
 if(!embed){const embedded=p.materials.filter(m=>m.asset&&!m.path||m.previewAsset&&!m.previewPath&&!m.previewURL);if(embedded.length)throw Error('Есть '+embedded.length+' файлов в старом встроенном хранилище. Сначала «Вынести встроенные файлы в папку» или выберите резервный JSON с вложениями.');for(const m of p.materials){if(m.path)delete m.asset;if(m.previewPath||m.previewURL)delete m.previewAsset;}return p;}
 // Legacy backup is explicitly opt-in and has a memory guard, not an HTML format limit.
 const bytes=p.materials.filter(m=>m.asset&&!m.path).reduce((s,m)=>s+(m.size||0),0);if(bytes>150*1024*1024)throw Error('Резервный JSON с вложениями требует слишком много памяти. Вынесите файлы в папку; HTML со ссылками этого ограничения не имеет.');
 p.portableAssets={};for(const m of p.materials)for(const key of ['asset','previewAsset']){const id=m[key];if(!id||p.portableAssets[id])continue;let blob;if(S.server){const r=await fetch(legacyAssetURL(m,key==='previewAsset'));if(!r.ok)throw Error('Недоступен '+m.title);blob=await r.blob();}else blob=await dbGet('asset:'+id);if(!blob)throw Error('Отсутствует вложение: '+m.title);p.portableAssets[id]=await dataURL(blob);}
 return p;
}
async function buildDocumentHTML(project,{editableHTML=false}={}){
 const [css,core,app]=await Promise.all([sourceText('style.css','style-source'),sourceText('core.js','core-source'),sourceText('app.js','app-source')]);const end='</scr'+'ipt>';
 const marker=editableHTML?'<meta name="pipeline-studio-mode" content="editable">':'';
 const text='<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+marker+'<title>'+esc(project.title)+' — Pipeline</title><style id="style-source">'+css+'</style></head><body><div id="app"></div><div id="modal-root"></div><div id="toast" role="status"></div><script id="pipeline-document" type="application/json">'+safeJSON(project)+end+'<script>window.STUDIO_DOCUMENT=true;window.PORTABLE_READONLY='+String(!editableHTML)+';window.EMOJI='+safeJSON(EMOJI)+';'+end+'<script id="core-source">'+core.replace(/<\/script/gi,'<\\/script')+end+'<script id="app-source">'+app.replace(/<\/script/gi,'<\\/script')+end+'</body></html>';
 if(new Blob([text]).size>40*1024*1024)throw Error('Документ превышает 40 МБ');return text;
}
function saveDocument(asNew=false,options={}){
 if(S.readOnly)return;
 commitActiveEditors();
 const doc=DOC,run=()=>DOC===doc&&!S.home?writeDocument(asNew,options):undefined;
 const job=(doc.saveQueue||Promise.resolve()).then(run,run);doc.saveQueue=job.catch(()=>{});return job;
}
async function writeDocument(asNew=false,{editableHTML=!!DOC.editableHTML}={}){
 if(!S.project)return;
 const doc=DOC,key=DOC.key,converting=editableHTML&&!DOC.editableHTML;
 const current=()=>DOC===doc&&DOC.key===key&&!S.home;
 let handle=asNew||!DOC.handle?.name?.toLowerCase().endsWith('.html')?null:DOC.handle;
 const suffix=converting?' — редактируемый.html':'.html',title=prettyName(S.project.title),encoder=new TextEncoder();
 const {read}=encoder.encodeInto(title,new Uint8Array(250-encoder.encode(suffix).length));
 const name=title.slice(0,read)+suffix;
 if(nativeAvailable()){
  let target=DOC.nativePath&&/\.html?$/i.test(DOC.nativePath)&&!asNew?{nativePath:DOC.nativePath,digest:DOC.nativeDigest}:await nativeCall('pick-save',{name,documentPath:DOC.nativePath||''});if(target.cancelled)return;
  if(!current())return;const version=S.editVersion,snapshot=documentSnapshot(),sourceDocumentPath=DOC.nativePath||'',project=await portableProject(false,snapshot,target.nativePath,sourceDocumentPath),text=await buildDocumentHTML(project,{editableHTML}),saved=await nativeCall('save',{nativePath:target.nativePath,digest:target.digest,text});if(!current())return;
  if(!S.server&&sourceDocumentPath&&recentFilePath(saved.nativePath)!==recentFilePath(sourceDocumentPath))DOC.key=C.uid('doc');
  applySavedMaterialPaths(S.project,snapshot,project,saved.nativePath,sourceDocumentPath);for(const history of [...S.history,...S.redo])applySavedMaterialPaths(history,snapshot,project,saved.nativePath,sourceDocumentPath);DOC.nativePath=saved.nativePath;DOC.nativeDigest=saved.digest;DOC.name=saved.filename;DOC.path=saved.nativePath;DOC.handle=null;DOC.editableHTML=editableHTML;S.dirty=true;S.fileDirty=S.editVersion!==version;DOC.exportedAt=Date.now();await save();if(DOC!==doc)return;await rememberDocument();updateStatus();toast(S.fileDirty?'HTML записан. Более поздние правки ещё не сохранены в файл.':editableHTML?'Редактируемый HTML записан.':'HTML записан. Источники остались на своих местах.');return;
 }
 // Pick first, before asynchronous packaging can consume transient user activation.
 const suggestedName=!asNew&&/\.html?$/i.test(DOC.name||'')?DOC.name:name;
 if(!handle&&window.showSaveFilePicker&&window.isSecureContext){try{handle=await showSaveFilePicker({suggestedName,startIn:DOC.handle||DOC.root||'documents',types:[{description:'Документ Pipeline',accept:{'text/html':['.html']}}]});}catch(e){if(e.name==='AbortError')return;if(!['SecurityError','NotAllowedError'].includes(e.name))throw e;}}
 if(!current())return;
 if(handle&&await handle.queryPermission({mode:'readwrite'})!=='granted'&&await handle.requestPermission({mode:'readwrite'})!=='granted'){
  if(!editableHTML)throw Error('Сохранение не разрешено. Используйте «Скачать HTML».');
  handle=null;
 }
 if(!current())return;
 const version=S.editVersion,p=await portableProject(false),text=await buildDocumentHTML(p,{editableHTML}),blob=new Blob([text],{type:'text/html;charset=utf-8'});
 if(!current())return;
 if(handle){const writer=await handle.createWritable();try{await writer.write(blob);await writer.close();}catch(e){try{await writer.abort();}catch{}throw e;}if(!current())return;
  if(!S.server&&DOC.handle&&DOC.handle!==handle){
   let same=false;try{same=await handle.isSameEntry(DOC.handle);}catch{}
   if(DOC!==doc||DOC.key!==key)return;
   if(!same){DOC.key=C.uid('doc');S.dirty=true;}
  }
  DOC.handle=handle;DOC.name=handle.name;DOC.editableHTML=editableHTML;
 }else if(editableHTML){
  download(blob,suggestedName);
  toast('Редактируемый HTML скачан отдельным файлом.',6500);
  return;
 }else{throw Error('Для записи текущего файла откройте документ через окно выбора файла в Chrome или Edge. Отдельную копию можно создать через меню «Документ» → «Скачать HTML».');}
 if(handle&&DOC.root){try{const rel=await DOC.root.resolve(handle);if(DOC!==doc)return;if(rel)DOC.path=DOC.folderName+'/'+rel.join('/');else if(asNew)DOC.path='';if(!rel&&asNew){DOC.root=null;DOC.folderName='';}}catch{if(DOC!==doc)return;if(asNew)DOC.path='';}}else if(asNew)DOC.path='';DOC.exportedAt=Date.now();S.fileDirty=S.editVersion!==version;await save();if(DOC!==doc)return;await rememberDocument();updateStatus();toast(S.fileDirty?'HTML записан. Более поздние правки ещё не сохранены в файл.':editableHTML?'Редактируемый HTML записан.':'HTML документа записан. Материалы остаются отдельными файлами.',6500);
}
async function exportHTML(){closeModal();const p=await portableProject(false);const text=await buildDocumentHTML(p);download(new Blob([text],{type:'text/html;charset=utf-8'}),prettyName(p.title)+'.html');toast('HTML документа создан. Внешние материалы в него не встроены.');}
async function exportJSON(embed=false){const p=await portableProject(embed);download(new Blob([JSON.stringify(p,null,2)],{type:'application/json'}),prettyName(p.title)+(embed?'-backup':'')+'.json');toast(embed?'JSON-резервная копия подготовлена':'Данные документа сохранены отдельно');}
async function externalizeAssets(){
 if(!window.showDirectoryPicker||!window.isSecureContext)throw Error('Для записи папки нужен браузер с File System Access. Иначе перепривяжите материалы к существующим файлам вручную.');
 const root=await showDirectoryPicker({id:'pipeline-project',mode:'readwrite',startIn:DOC.handle||DOC.root||'documents'}),dir=await root.getDirectoryHandle('materials',{create:true}),changes=[];
 for(const m of S.project.materials)for(const key of ['asset','previewAsset']){const aid=m[key];if(!aid||m[key==='asset'?'path':'previewPath'])continue;
  let blob;if(S.server){const r=await fetch(legacyAssetURL(m,key==='previewAsset'));if(!r.ok)throw Error('Не найдено вложение '+m.title);blob=await r.blob();}else blob=await dbGet('asset:'+aid);if(!blob)throw Error('Не найдено вложение '+m.title);
  const name=prettyName(C.uid('file')+'-'+(key==='asset'?m.filename||'file':'preview.pdf'));const h=await dir.getFileHandle(name,{create:true}),w=await h.createWritable();await w.write(blob);await w.close();changes.push({m,key,path:'materials/'+name});
 }
 change(()=>{for(const {m,key,path} of changes)m[key==='asset'?'path':'previewPath']=path;});DOC.root=root;DOC.folderName=root.name;await rememberDocument();toast('Файлы вынесены в materials/. Теперь сохраните HTML в выбранную папку.');
}
function v3RenderShell(){
 $('#app').innerHTML=`<header class="topbar"><button class="brand brand-home" data-action="home" title="Документы Studio"><span class="logo">⌁</span><span><strong>Pipeline Studio <span class="version-tag">0.3</span></strong><small>ДОКУМЕНТЫ И ПРОЦЕССЫ</small></span></button><div class="project-head"><strong id="project-title"></strong><div id="save-status" class="save-status"></div></div><div class="spacer"></div><div id="top-actions" class="row"></div></header><main class="workspace"><aside class="leftbar" id="left"></aside><section class="center"><div id="subbar" class="subbar"></div><div class="canvas-wrap"><div id="stage"><div id="world"><div id="frames"></div><svg id="edges"></svg><svg id="ink"></svg><div id="nodes"></div></div></div><div id="tools" class="toolrail"></div><div class="canvas-hint">Порты: два щелчка · Shift + перемещение: орто · Ctrl+Z: отмена</div><div class="zoom-tools">${button('zoom-out','Уменьшить','−')}<span class="zoom-label" id="zoom-label"></span>${button('zoom-in','Увеличить','+')}${button('fit','Вписать видимую схему','⛶')}</div><div id="connect-status" class="connect-status" hidden></div></div></section><aside id="inspector" class="rightbar"></aside></main>`;
 const app=$('#app');app.removeEventListener('click',onAppClick);app.addEventListener('click',onAppClick);app.removeEventListener('change',onChange);app.addEventListener('change',onChange);
 app.ondragover=null;app.ondrop=null;
 $('#stage').addEventListener('pointerdown',onPointerDown);$('#stage').addEventListener('wheel',onWheel,{passive:false});$('#stage').addEventListener('dblclick',onDoubleClick);$('#stage').addEventListener('contextmenu',contextMenu);$('#stage').addEventListener('dragover',e=>e.preventDefault());$('#stage').addEventListener('drop',onDrop);
 if(!S.eventsBound){S.eventsBound=true;document.addEventListener('keydown',onKey);document.addEventListener('keyup',e=>{if(e.code==='Space')S.space=false;});
  $('#modal-root').addEventListener('click',e=>{const x=e.target.closest('[data-open-material]');if(x)openMaterial(x.dataset.openMaterial).catch(err=>toast(err.message));});
  window.addEventListener('resize',()=>{if(!S.home&&$('#stage')){renderScene();}});window.addEventListener('beforeunload',e=>{if(!S.home&&!S.readOnly&&(S.dirty||S.fileDirty)){e.preventDefault();e.returnValue='';}});
 }
}
function render(){if(S.home||!S.project||!$('#stage'))return;legacyRender();applyPanelState();}
function applyPanelState(){const w=$('.workspace');if(!w)return;w.classList.toggle('hide-left',S.leftHidden);w.classList.toggle('hide-right',S.rightHidden);}
function v3RenderTop(){
 $('#top-actions').innerHTML=(S.locked?'<span class="reader-label">Просмотр документа</span>':button('preview',S.readOnly?'Вернуться в редактор':'Предпросмотр',S.readOnly?'В редактор':'Просмотр'))+button('registry','Открыть реестр материалов','Материалы <span class="badge">'+S.project.materials.length+'</span>')+button('bind-folder','Указать корневую папку документа и материалов','Папка')+(S.readOnly?'':button('save-document','Сохранить HTML документа (Ctrl+S)','Сохранить HTML','primary'))+button('menu','Документ: открыть, сохранить и выдать','···','icon');
}
function v3RenderSubbar(){const p=page();$('#subbar').innerHTML=`${button('toggle-left',S.leftHidden?'Показать навигацию':'Скрыть навигацию',S.leftHidden?'▸ Навигация':'◂','panel-switch')}<span class="page-caption">${esc(p.title)}</span><small class="page-count">${p.nodes.length} блоков · ${p.edges.length} связей</small><div class="spacer"></div><label class="row compact-label"><input id="compact" type="checkbox" ${S.compact?'checked':''}> Уплотнять</label>${button('expand-all','Раскрыть цепочки всех блоков','Раскрыть')}${button('collapse-all','Свернуть цепочки блоков с включённой опцией','Свернуть')}${S.readOnly?'':button('align-menu','Выравнивание и распределение выделения','Выровнять')}${button('toggle-right',S.rightHidden?'Показать свойства':'Скрыть свойства',S.rightHidden?'Свойства ◂':'▸','panel-switch')}`;}
function v3RenderLeft(){
 const p=page(),q=S.search.toLowerCase(),hidden=S.display?.hidden||new Set();
 const matching=n=>(n.title+' '+(n.table?.cells.flat().filter(Boolean).map(c=>c.text).join(' ')||'')).toLowerCase().includes(q);
 const items=q?p.nodes.filter(matching):p.nodes.filter(n=>n.collapsible||!p.edges.some(e=>e.target===n.id&&e.arrow!==false));
 const nodeItem=n=>`<div class="flow-nav ${hidden.has(n.id)?'nav-hidden':''}">${n.collapsible?`<button class="icon ghost" data-collapse-node="${esc(n.id)}" title="${collapsed().has(n.id)?'Раскрыть':'Свернуть'} цепочку" aria-expanded="${!collapsed().has(n.id)}">${collapsed().has(n.id)?'⊞':'⊟'}</button>`:'<span class="nav-dot"></span>'}<button class="flow-nav-title" data-focus="${esc(n.id)}" title="${esc(n.title)}">${richText(n.title)}</button></div>`;
 $('#left').innerHTML=`<div class="caps row spread">Страницы ${S.readOnly?'':button('new-page','Добавить страницу','+','icon ghost')}</div><div class="pages">${S.project.pages.map((p,i)=>`<button class="page-item ${i===S.pageIndex?'active':''}" data-page="${i}">▱ &nbsp;${esc(p.title)}</button>`).join('')}</div><div class="divider"></div><div class="caps">Цепочки</div><input id="search" placeholder="Найти блок или текст…" value="${esc(S.search)}"><div class="nav-description">⊞ / ⊟ сворачивает следующие блоки по связям.<br>Опция включается в свойствах любого блока.</div><div id="outline">${items.map(nodeItem).join('')||'<small>Добавьте блок и включите «Сворачивать цепочку».</small>'}</div><details class="all-nodes"><summary>Все блоки (${p.nodes.length})</summary>${p.nodes.map(nodeItem).join('')}</details><div class="left-footer">${button('help','Как работать с документами и материалами','? Справка','ghost')}<p>${S.server?'Серверный черновик':'Черновик в этом браузере'}<br>${esc(DOC.name||'Файл ещё не сохранён')}</p></div>`;
 $('#search').oninput=e=>{S.search=e.target.value;const pos=e.target.selectionStart;renderLeft();$('#search').focus();$('#search').setSelectionRange(pos,pos);renderScene();};
}
function v3RenderTools(){legacyRenderTools();$$('button',$('#tools')).forEach(b=>b.setAttribute('aria-label',b.title||b.textContent));}
function v5TableHTML(n){const t=n.table;if(!t)return '';const met=C.tableMetrics(n),cols=t.cells[0].length,sum=t.widths.reduce((a,b)=>a+b,0);
 return `<table lang="ru" class="flow-table wrap-${t.wordWrap||'words'}"><colgroup>${t.widths.map(w=>`<col style="width:${w/sum*100}%">`).join('')}</colgroup><tbody>${t.cells.map((row,r)=>`<tr data-table-row="${r}" style="height:${met.heights[r]}px">${row.map((c,ci)=>!c?'':`<td rowspan="${c.rowspan||1}" colspan="${c.colspan||1}" style="padding:0;background:${esc(c.fill&&c.fill!=='transparent'?c.fill:n.fill||'#fff')};color:${esc(c.color||n.color||'#18283f')};border-color:${esc(c.stroke||'#cbd3e1')};font-size:${c.fontSize||n.fontSize||13}px;font-style:${c.italic?'italic':'normal'};text-decoration:${cellDecoration(c)};text-align:${esc(c.align||'left')};font-weight:${c.bold?'700':'400'}"><div class="cell-content" style="height:${Math.max(1,met.heights.slice(r,r+(c.rowspan||1)).reduce((a,b)=>a+b,0)-1)}px">${c.html?cleanHTML(c.html):richText(c.text)}${c.material?` <button class="cell-material" data-open-material="${esc(c.material)}" title="Открыть материал ячейки">↗</button>`:''}</div></td>`).join('')}</tr>`).join('')}</tbody></table>`;
}
function v4NodeHTML(n,print=false){
 const summary=n.type==='summary',badges=[...new Set(n.materials||[])].filter(id=>mat(id)),counts={};for(const id of badges){const k=mat(id).kind;counts[k]=(counts[k]||0)+1;}
 const body=summary?`<div class="node-label">${richText(n.title)}</div><div class="summary-sub">${n.count} блоков</div>`:n.type==='table'?`<div class="table-title">${label(n)}</div>${S.folded.has(n.id)?'<div class="summary-sub" style="padding:8px">Таблица свёрнута</div>':tableHTML(n)}`:n.type==='image'?`<img class="photo" alt="${esc(n.title)}" src="${esc(assetURL(mat(n.imageMaterial)))}">`:`<div class="node-label" style="text-align:${esc(n.align||'center')};font-weight:${n.bold?'700':'400'};font-style:${n.italic?'italic':'normal'};${n.underline?'text-decoration:underline;':''}${safe?`width:${safe.x*100}%;max-height:${safe.y*100}%;margin-top:${(safe.offset||0)*n.h*2}px`:''}">${label(n)}</div>`;
 const cps=print||S.readOnly||summary?[]:C.visiblePorts(n,page().edges);
 const handles=cps.map(p=>`<span role="button" tabindex="0" class="port ${p.rowId?'row-port':''} ${S.pendingPort?.node===n.id&&S.pendingPort.port===p.id?'pending':''}" data-port="${esc(p.id)}" data-owner="${esc(n.id)}" title="${esc(portDescription(n,p))}: щёлкните, затем щёлкните порт назначения" style="left:${p.x*n.w-(isDiamond?0:1)}px;top:${p.y*n.h-(isDiamond?0:1)}px">+</span>`).join('')+(!print&&!S.readOnly&&!summary&&!n.locked?`<span class="resize" data-resize="${esc(n.id)}" ${n.autoSize?'hidden':''}></span>`:'');
 const attached=(n.icons||[]).map((ic,i)=>`<img class="attached-icon ${S.iconEdit&&S.selected.has(n.id)?'icon-movable':''}" draggable="false" data-icon-index="${i}" data-icon-node="${esc(n.id)}" alt="Иконка" title="${S.iconEdit?'Перетащите иконку':'Выберите блок → Двигать иконки'}" src="${esc(ic.src||assetURL(mat(ic.material)))}" style="left:${ic.x??-18}px;top:${ic.y??-18}px;width:${ic.w||36}px;height:${ic.h||36}px">`).join('');
 const mh=!print&&badges.length?`<div class="material-badges">${Object.entries(counts).map(([k,c])=>`<button data-node-material="${esc(n.id)}" data-kind="${esc(k)}" title="${esc(typeName[k]||k)}">${sign(k)} ${c}</button>`).join('')}</div>`:'';
 const toggle=!print&&n.collapsible?`<button class="collapse-node ${collapsed().has(n.id)?'is-collapsed':''}" data-collapse-node="${esc(n.id)}" title="${collapsed().has(n.id)?'Раскрыть':'Свернуть'} цепочку${n.hiddenCount?' · скрыто '+n.hiddenCount+' блоков':''}${n.sharedVisibleCount?' · '+n.sharedVisibleCount+' общих блоков видны из другой ветки':''}" aria-expanded="${!collapsed().has(n.id)}">${uiIcon(collapsed().has(n.id)?'expand':'collapse')}${n.hiddenCount?`<span>${n.hiddenCount}</span>`:''}</button>`:'';
 return `<div class="node ${esc(n.type)} ${S.selected.has(n.id)&&!print?'selected':''} ${badges.length?'has-materials':''} ${n.locked?'position-locked':''}" data-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px;background:${esc(n.fill||'#fff')};border-color:${esc(n.stroke||'#9aa8bf')};font-size:${n.fontSize||13}px"><div class="node-body">${body}</div>${attached}${mh}${handles}${toggle}${n.locked&&!print?'<span class="node-lock" title="Положение зафиксировано">▣</span>':''}</div>`;
}
function portDescription(n,p){if(p.rowId){const r=n.table?.rowIds.indexOf(p.rowId);return `${portLabels[p.side]} · строка ${(r??0)+1}`;}return (portLabels[p.side]||p.side)+' · блок';}
function renderScene(){
 if(S.home||!S.project||!$('#nodes'))return;
 const pg=page(),moving=S.dragMovement;
 const blockPreview=moving?.page===pg&&moving.version===S.editVersion?moving.preview:null;
 const preview=activeMoveCommand()?.preview||blockPreview,shown=preview||pg,checked=preview?.movement;
 S.display=checked?.display&&checked.nodes===shown.nodes&&checked.edges===shown.edges&&checked.buses===shown.buses
  ?checked.display:C.display(shown,collapsed(),S.compact,S.folded,{collapsedRows:collapsedRows(),tableClassViews:S.tableClassViews,labelScope:currentLabelScope()?.id});
 setSceneMarkup($('#frames'),labelFrames(S.display));renderLabelScope();
 const existing=new Map([...$('#nodes').children].map(el=>[el.dataset.node,el]));
 if((blockPreview||S.dragMoving&&!moving)&&existing.size===S.display.nodes.length&&S.display.nodes.every(n=>existing.has(n.id))){
  for(const n of S.display.nodes){
   const el=existing.get(n.id),point=n.junction||n.importPoint;
   const next={left:(point?n.x+n.w/2:n.x)+'px',top:(point?n.y+n.h/2:n.y)+'px'};
   if(!point){next.width=n.w+'px';next.height=n.h+'px';}
   if(Object.entries(next).some(([key,value])=>el.style[key]!==value)){
    Object.assign(el.style,next);nodeMarkup.delete(el);
   }
  }
 }
 else{const container=$('#nodes'),keep=new Set();for(const n of S.display.nodes){const html=nodeHTML(n);let el=existing.get(n.id);if(!el||nodeMarkup.get(el)!==html){const template=document.createElement('template');template.innerHTML=html;const next=template.content.firstElementChild;nodeMarkup.set(next,html);if(el)el.replaceWith(next);else container.append(next);el=next;}keep.add(n.id);}for(const [id,el] of existing)if(!keep.has(id))el.remove();}renderEdges();renderInk();transform();updateConnectStatus();renderMoveCommand();highlightCommonPorts();renderGuides();}
function v4RenderEdges(){
 if(!S.display||!$('#edges'))return;const bundle=C.bundleRoutes(S.display);S.bundle=bundle;
 const defs='<defs><marker id="arrowhead" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto-start-reverse" markerUnits="strokeWidth"><path d="M0 0L8 4L0 8Z" fill="context-stroke"/></marker></defs>';
 const trunk=bundle.buses.map(b=>`<path class="edge bus-trunk ${S.selectedBus===b.id?'selected':''}" d="${b.lead.d}" ${b.arrow?'marker-end="url(#arrowhead)"':''} ${b.dashed?'stroke-dasharray="6 4"':''}/><path class="edge bus-trunk ${S.selectedBus===b.id?'selected':''}" d="${b.trunk.d}" ${b.dashed?'stroke-dasharray="6 4"':''}/><path class="edge-hit" data-bus="${esc(b.id)}" d="${b.lead.d} ${b.trunk.d}"/>${b.entries.map(x=>`<circle cx="${x.join.x}" cy="${x.join.y}" r="2.8" fill="#96a3ba" pointer-events="none"/>`).join('')}${S.selectedBus===b.id&&!S.readOnly?`<circle class="bus-handle" data-bus-handle="${esc(b.id)}" cx="${b.handle.x}" cy="${b.handle.y}" r="${6/S.view.z}"><title>Переместить гребёнку — пересечение общей линии</title></circle>`:''}`).join('');
 $('#edges').innerHTML=defs+trunk+S.display.edges.map(e=>{const p=bundle.routes.get(e.id);if(!p)return '';const picked=S.selectedEdge===e.id||S.selectedEdges.has(e.id)||e.bus&&S.selectedBus===e.bus;
  return `<path style="${e.stroke?'stroke:'+esc(e.stroke):''}" class="edge ${picked?'selected':''}" d="${p.d}" ${e.arrow&&!p.busIncoming?'marker-end="url(#arrowhead)"':''} ${e.dashed?'stroke-dasharray="6 4"':''}/><path class="edge-hit" data-edge="${esc(e.id)}" d="${p.d}"/><text class="edge-label" x="${p.x}" y="${p.y-7}" text-anchor="middle">${esc(e.label||'')}${e.count>1?' ×'+e.count:''}</text>${picked&&!S.readOnly&&!e.proxy&&!p.bus?(p.controls||[]).map((w,i)=>`<circle class="route-handle" data-route-edge="${esc(e.id)}" data-route-index="${i}" cx="${w.x}" cy="${w.y}" r="${6/Math.max(.3,S.view.z)}"/>`).join(''):''}`;
 }).join('');
 // Keep junction grips above branch hit paths at the shared intersection.
 for(const grip of $$('#edges .bus-handle'))$('#edges').appendChild(grip);
}
function focusNode(id){
 const n=page().nodes.find(n=>n.id===id);if(!n)return;
 if(C.hiddenComment(page(),n))return openCommentPreview({page:page(),node:n});
 for(const key of [...collapsedRows()]){const test=C.rowCollapseState(page(),new Set([key]),new Set());if(test.hidden.has(id))collapsedRows().delete(key);}for(const root of page().nodes.filter(x=>collapsed().has(x.id)))if((root.type==='label'?C.labelMemberIds(page(),root.id):root.collapsible?C.descendants(page(),root.id):new Set()).has(id))collapsed().delete(root.id);
 S.selected=new Set([id]);S.selectedEdges.clear();S.selectedEdge=S.selectedDrawing=S.selectedBus=null;render();const d=S.display.nodes.find(n=>n.id===id);if(d){const st=$('#stage').getBoundingClientRect(),z=Math.max(.12,Math.min(1.2,(st.width-140)/d.w,(st.height-100)/d.h));S.view={z,x:st.width/2-(d.x+d.w/2)*z,y:st.height/2-(d.y+d.h/2)*z};transform();}
}
function retainNodeInView(id,edit){
 const before=S.display?.nodes.find(n=>n.id===id);
 edit();
 const after=S.display?.nodes.find(n=>n.id===id);
 if(before&&after&&$('#stage')){
  S.view.x+=(before.x-after.x)*S.view.z;S.view.y+=(before.y-after.y)*S.view.z;transform();
 }
}
function setChainCollapsible(node,enabled){
 if(!node||node.editLocked||S.readOnly||!!node.collapsible===enabled)return;
 retainNodeInView(node.id,()=>change(()=>{
  node.collapsible=enabled;
  if(!enabled)collapsed().delete(node.id);
 }));
}
function toggleNode(id){
 const n=page().nodes.find(n=>n.id===id);if(!n?.collapsible)return;
 retainNodeInView(id,()=>{
  if(!S.readOnly)checkpoint();
  const group=C.coupledRoots(page(),id),opening=collapsed().has(id);
  for(const key of group)if(page().nodes.find(n=>n.id===key)?.collapsible){
   if(opening)collapsed().delete(key);else collapsed().add(key);
  }
  S.selectedEdge=S.selectedBus=null;S.selectedEdges.clear();render();
  if(!opening&&!S.display?.nodes.some(node=>group.has(node.id)&&node.hiddenCount))toast('В этой ветке нет блоков, которые можно скрыть отдельно');
  if(!S.readOnly)changed();
 });
}
function toggleGroup(id){const g=page().groups.find(x=>x.id===id);if(!g)return;const ns=page().nodes.filter(n=>g.members.includes(n.id)&&n.collapsible);for(const n of ns)toggleNode(n.id);}
function v3RenderInspector(){
 if(S.selectedBus){const b=page().buses.find(x=>x.id===S.selectedBus);if(b){const count=page().edges.filter(e=>e.bus===b.id).length;$('#inspector').innerHTML=`<div class="caps">Гребенчатая связь</div><h2>Общая линия</h2><p>${count} соединений · ${b.mode==='in'?'общий вход':'общий выход'}</p><p class="muted">Линия хранится один раз. При перемещении блоков её ответвления перестраиваются.</p>${S.readOnly?'':`<div class="stack">${field('Отступ от общего порта, px','bus-offset',b.offset||70,'number')}${button('dissolve-bus','Разделить на независимые связи','Разделить связи')}<small>Выберите общую линию на схеме и перетащите квадратный маркер.</small></div>`}`;return;}}
 if(S.selectedEdges.size>1){$('#inspector').innerHTML=`<div class="caps">Выбрано связей: ${S.selectedEdges.size}</div><h2>Объединить линии</h2><div class="stack">${button('combine-out','Общий выход → несколько входов','Гребёнка: общий выход','primary')}${button('combine-in','Несколько выходов → общий вход','Гребёнка: общий вход')}<small>У объединяемых связей должен быть один общий порт. Shift + щелчок добавляет связь к выделению.</small></div>`;return;}
 legacyRenderInspector();const n=selected();if(!n&&!S.selectedEdge&&!S.selectedDrawing){const tip=$('.rightbar>.tip:last-child');if(tip)tip.innerHTML='Документ и его материалы — отдельно. Сохраняйте HTML документа, а видео и PDF держите в папках. Кнопка «Папка» даёт браузеру доступ к материалам.';const imp=$('#inspector [data-action=import]');if(imp)imp.textContent='Открыть документ HTML / JSON';}
 if(S.selectedEdge){const e=page().edges.find(x=>x.id===S.selectedEdge);if(e){for(const [which,nid] of [['source',e.source],['target',e.target]]){const node=page().nodes.find(n=>n.id===nid),sel=$('#edge-'+which+'-port');if(sel&&node.table)for(const o of sel.options){const p=C.port(node,o.value);if(p.rowId){const r=node.table.rowIds.indexOf(p.rowId);o.textContent=(portLabels[p.side]||p.side)+' · строка '+(r+1)+' · '+(node.table.cells[r]?.filter(Boolean).map(c=>c.text).join(' · ')||'').slice(0,50);}}}}if(e&&!S.readOnly)$('#inspector').insertAdjacentHTML('beforeend',`<div class="divider"></div><h3>Общая линия</h3><div class="stack">${button('combine-out','Объединить все связи с этим выходом','Гребёнка по выходу')}${button('combine-in','Объединить все связи с этим входом','Гребёнка по входу')}${e.bus?button('select-bus','Настроить общую линию','Настроить гребёнку'):''}<label class="row"><input type="checkbox" id="edge-flow" ${e.flow!==false?'checked':''}> Учитывать в цепочке</label></div>`);return;}
 if(!n||S.readOnly||S.selected.size>1){if(S.selected.size>1&&!S.readOnly)$('#inspector').insertAdjacentHTML('beforeend','<div class="row">'+button('lock','Зафиксировать выбранные блоки','Зафиксировать')+button('unlock','Снять фиксацию','Разблокировать')+'</div>');return;}
 const panel=document.createElement('div');panel.className='node-behavior';panel.innerHTML=`<h3>Поведение блока</h3><label class="check-row"><input id="node-collapsible" type="checkbox" ${n.collapsible?'checked':''}> Сворачивать цепочку после блока</label>${n.collapsible?`<div class="row">${button('toggle-node','Сворачивание по связям',collapsed().has(n.id)?'⊞ Раскрыть':'⊟ Свернуть')}<small>${C.descendants(page(),n.id).size} следующих блоков</small></div>`:''}<label class="check-row"><input id="node-collapse-boundary" type="checkbox" ${n.collapseBoundary?'checked':''}> Граница: не скрывать с предыдущей цепочкой</label><label class="check-row"><input id="node-locked" type="checkbox" ${n.locked?'checked':''}> Зафиксировать положение и размер</label><small>Принадлежность цепочке определяется связями, а не рамкой подпроцесса. Общий этап остаётся видимым из открытой ветки.</small>`;
 $('#inspector').insertBefore(panel,$('#inspector').children[1]||null);
 if(n.icons?.length)$('#inspector').insertAdjacentHTML('beforeend',`<div class="divider"></div><h3>Иконки внутри блока</h3>${button('move-icons','Включить перемещение иконок мышью',S.iconEdit?'Завершить перемещение':'Двигать иконки',S.iconEdit?'active':'')}<label class="field">Выбранная иконка<select id="icon-select">${n.icons.map((x,i)=>`<option value="${i}" ${S.selectedIcon===i?'selected':''}>Иконка ${i+1}</option>`).join('')}</select></label><small>После включения перетащите саму иконку. Текстовый блок останется на месте.</small>`);
 const cfg=n.portConfig||(n.table?{body:['left'],rows:['right']}:{body:['left','right','top','bottom']});
 $('#inspector').insertAdjacentHTML('beforeend',`<details class="port-settings"><summary>Порты подключения</summary><h3>Порты блока${n.table?' / заголовка таблицы':''}</h3><div class="grid2">${['left','right','top','bottom'].map(side=>`<label class="check-row"><input id="port-body-${side}" type="checkbox" ${(cfg.body||[]).includes(side)?'checked':''}>${portLabels[side]}</label>`).join('')}</div>${n.table?`<h3>Порты строк</h3><div class="grid2">${['left','right'].map(side=>`<label class="check-row"><input id="port-rows-${side}" type="checkbox" ${(cfg.rows||[]).includes(side)?'checked':''}>${portLabels[side]}</label>`).join('')}</div><small>Слева можно оставить только порт таблицы, справа — порты строк. Уже созданные связи не удаляются при скрытии порта.</small>`:''}</details>`);
 if(n.locked||n.autoSize&&!n.table)for(const id of ['node-width','node-height'])if($('#'+id))$('#'+id).disabled=true;
 const grp=$('#node-group');if(grp){grp.parentElement.insertAdjacentHTML('beforeend','<small>Необязательная организационная метка; на сворачивание цепочки не влияет.</small>');}
 if(n.icons?.length){const ic=n.icons[Math.min(S.selectedIcon,n.icons.length-1)];$('#icon-x').value=ic.x??-18;$('#icon-y').value=ic.y??-18;$('#icon-size').value=ic.w||36;}
}
function checkpoint(){if(S.readOnly)return;S.history.push(historySnapshot());if(S.history.length>80)S.history.shift();S.redo=[];}
function restoreHistory(p){
 const rev=S.project.revision,selection=[...S.selected],edge=S.selectedEdge,bus=S.selectedBus,iconEdit=S.iconEdit;
 S.project=p;S.project.revision=rev;if(S.server)applyServerBases(DOC,S.project);S.pageIndex=Math.max(0,Math.min(p.pages.length-1,p.viewState?.page??0));S.compact=p.viewState?.compact??S.compact;const sources=sourceHistory.get(p);if(sources?.doc===DOC){DOC.sessionFiles=new Map(sources.files);DOC.sourceHandles=new Map(sources.handles);}for(const u of DOC.urls.values())URL.revokeObjectURL(u);DOC.urls.clear();S.collapsedRows=Object.fromEntries(Object.entries(p.viewState?.collapsedRows||{}).map(([k,v])=>[k,new Set(v)]));
 if(p.viewState?.collapsed)S.collapsed=Object.fromEntries(Object.entries(p.viewState.collapsed).map(([k,v])=>[k,new Set(v)]));
 S.selected=new Set(selection.filter(id=>page().nodes.some(n=>n.id===id)));
 S.selectedEdges=new Set([...S.selectedEdges].filter(id=>page().edges.some(e=>e.id===id)));
 S.selectedEdge=page().edges.some(e=>e.id===edge)?edge:null;S.selectedBus=page().buses?.some(b=>b.id===bus)?bus:null;S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();
 const host=selected();S.iconEdit=!!(iconEdit&&host?.icons?.length);S.selectedIcon=host?.icons?.length?Math.min(S.selectedIcon,host.icons.length-1):0;
 resetConnectionCommand();changed();render();
}
async function undo(){if(S.readOnly)return;cancelCanvasGesture();if(!S.history.length)return;S.redo.push(historySnapshot());restoreHistory(S.history.pop());}
async function redo(){if(S.readOnly)return;cancelCanvasGesture();if(!S.redo.length)return;S.history.push(historySnapshot());restoreHistory(S.redo.pop());}
function makeNode(type,x,y){const n=legacyMakeNode(type,x,y);n.collapsible=false;n.locked=false;n.relativeLock=true;if(type==='label')Object.assign(n,{title:'Кулиса',w:210,h:58,labelMode:'sign',labelMembers:[],bold:true,align:'left',relativeLock:false,fill:'#eaf0fc',stroke:'#9baed0'});if(n.table){C.initTable(n);n.h=C.tableMetrics(n).total;}return n;}
function v4AddNode(type,point=nodeCenter()){change(()=>{S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);S.compact=false;const n=makeNode(type,point.x,point.y);page().nodes.push(n);S.selected=new Set([n.id]);S.selectedEdge=S.selectedBus=null;S.selectedEdges.clear();S.tool='select';});}
async function onAppClick(e){
 if(S.home)return;
 if(e.target.closest('#label-scope-exit'))return closeLabelScope();
 const readiness=e.target.closest('[data-readiness-edit],[data-readiness-jump]');
 if(readiness&&featureEnabled('development')){
  const target=readinessTarget(readiness);if(!target)return;
  if(readiness.hasAttribute('data-readiness-edit'))return editDevelopmentTask(target.pg,target.node);
  return jumpToNode({pageId:target.pg.id,nodeId:target.node.id});
 }
 const labelCmd=e.target.closest('[data-label-command]');if(labelCmd)return handleLabelCommand(labelCmd);
 const rowToggle=e.target.closest('[data-collapse-row]');
 if(rowToggle)return toggleRow(rowToggle.dataset.rowNode,rowToggle.dataset.collapseRow);
 const sheetLink=e.target.closest('[data-node-sheet]');
 if(sheetLink){openSheet(sheetLink.dataset.nodeSheet);return;}
 const pageChoice=e.target.closest('[data-footer-page]');
 if(pageChoice){const index=+pageChoice.dataset.footerPage;if(index!==S.pageIndex){switchPage(index);render();fit();}return;}
 const inspectorTab=e.target.closest('[data-inspector-tab]');
 if(inspectorTab){S.inspectorTab=inspectorTab.dataset.inspectorTab;renderInspector();inspectorTab.focus();return;}
 const classToggle=e.target.closest('[data-table-class-toggle]');
 if(classToggle)return toggleTableClassRows(classToggle);
 const picker=e.target.closest('[data-table-class-picker]');
 if(picker)return openTableClassPicker(picker);
 if(e.target.closest('[data-table-class-controls]'))return;

 const sourceLeader=e.target.closest('[data-source-leader-edit]');
 if(sourceLeader){const node=sourceBadgeNode(sourceLeader.dataset.sourceLeaderEdit);if(node)beginSourceLeader(node);return;}
 const showSource=e.target.closest('[data-source-show]');if(showSource)return restoreSourceBadge(showSource.dataset.sourceShow);
 const reset=e.target.closest('[data-source-reset]');
 if(reset){const node=sourceBadgeNode(reset.dataset.sourceReset);if(node)change(()=>delete node.materialBadgePosition);return;}
 const badge=e.target.closest('.material-badges[data-source-owner]');
 if(badge&&!e.target.closest('[data-material-action]')){badge.focus({preventScroll:true});return;}
 if(e.target.closest('[data-node-status],#node-status-popover'))return;
 if(e.target.closest('[data-material-action]'))return;
 try{const toggle=e.target.closest('[data-collapse-node]');if(toggle){e.stopPropagation();return toggleNode(toggle.dataset.collapseNode);}
  if(e.target.closest('[data-port],[data-icon-index],[data-bus-handle]'))return;
  return await legacyOnAppClick(e);
 }catch(err){toast(err.message,8500);}
}
async function v3Action(a){
 if(a==='close-project')return closeProject();if(a==='home')return home();if(a==='import-drawio')return openDocumentPicker(true);if(a==='open-document'||a==='import')return openDocumentPicker();if(a==='bind-folder')return bindFolder();
 if(a==='toggle-left'||a==='toggle-right'){S[a==='toggle-left'?'leftHidden':'rightHidden']=!S[a==='toggle-left'?'leftHidden':'rightHidden'];applyPanelState();renderSubbar();return;}
 if(a==='save-document'||a==='save')return saveDocument();
 if(a==='save-as')return saveDocument(true);
 if(a==='save-editable-html'||a==='portable-edit')return saveDocument(true,{editableHTML:true});
 if(a==='download-html'||a==='portable-view')return exportHTML();
 if(a==='export-json')return exportJSON(false);if(a==='backup-json')return exportJSON(true);if(a==='externalize')return externalizeAssets();
 if(a==='menu')return projectMenu();if(a==='help')return help();if(a==='publish'&&!S.server)return exportHTML();
 if(a==='expand-all'||a==='collapse-all'){
  if(page().collapseMode==='groups'){if(a==='expand-all')collapsed().clear();else page().groups.forEach(g=>collapsed().add(g.id));}
  else for(const n of page().nodes)if(n.collapsible){if(a==='expand-all')collapsed().delete(n.id);else collapsed().add(n.id);}
  render();fit();if(!S.readOnly)changed();return;
 }
 if(a==='toggle-node'&&selected())return toggleNode(selected().id);
 if(a==='align-menu'){modal('Выровнять выделение',`<p class="muted">Выделите два или несколько блоков через Shift. Зафиксированные блоки не перемещаются.</p>${arrangeButtons()}`,'',true);$$('[data-action]',$('.modal')).forEach(b=>b.onclick=caught(async()=>{closeModal();await action(b.dataset.action);}));return;}
 if(S.readOnly&&['lock','unlock','move-icons','combine-out','combine-in','dissolve-bus'].includes(a))return;
 if(a==='lock'||a==='unlock'){change(()=>{for(const n of page().nodes)if(S.selected.has(n.id))n.locked=a==='lock';});return;}
 if(a==='move-icons'){S.iconEdit=!S.iconEdit;render();return;}
 if(a==='remove-icon'&&selected()){const n=selected();change(()=>n.icons.splice(Math.min(S.selectedIcon,n.icons.length-1),1));return;}
 if(a==='combine-out'||a==='combine-in')return combineSelected(a==='combine-in'?'in':'out');
 if(a==='select-bus'){S.selectedBus=page().edges.find(e=>e.id===S.selectedEdge)?.bus||null;S.selectedEdge=null;renderEdges();renderInspector();highlightCommonPorts();return;}
 if(a==='dissolve-bus'){const id=S.selectedBus;change(()=>{page().edges.forEach(e=>{if(e.bus===id)delete e.bus;});page().buses=page().buses.filter(b=>b.id!==id);S.selectedBus=null;});return;}
 if(a==='delete'&&S.selectedEdges.size>1){const ids=new Set(S.selectedEdges);change(()=>{page().edges=page().edges.filter(e=>!ids.has(e.id));S.selectedEdges.clear();S.selectedEdge=null;});return;}
 if(a==='delete'&&S.selected.size){const unlocked=[...S.selected].filter(id=>!page().nodes.find(n=>n.id===id)?.locked);if(!unlocked.length)return toast('Сначала снимите фиксацию блока.');S.selected=new Set(unlocked);}
 if(a==='group'){if(!S.selected.size)return;const ids=[...S.selected];inputDialog('Организационный подпроцесс','Название','Подпроцесс',title=>change(()=>{const id=C.uid('group');page().groups.forEach(g=>g.members=g.members.filter(x=>!ids.includes(x)));page().groups.push({id,title,members:ids,color:'#7376e6',parentId:null});page().nodes.forEach(n=>{if(ids.includes(n.id))n.group=id;});}));return;}
 return legacyAction(a);
}
function v3OnChange(e){
 const id=e.target.id,n=selected(),v=e.target.value;if(id==='compact'){S.compact=e.target.checked;render();fit();if(!S.readOnly)changed();return;}if(S.readOnly)return;
 if(n&&id==='node-collapsible')return setChainCollapsible(n,e.target.checked);
 if(n&&['node-collapse-boundary','node-locked'].includes(id)){change(()=>{n[id==='node-collapse-boundary'?'collapseBoundary':'locked']=e.target.checked;});return;}
 if(n&&id.startsWith('port-')){const [,kind,side]=id.split('-'),checked=e.target.checked;change(()=>{n.portConfig=n.portConfig||{body:['left','right','top','bottom'],rows:[]};const list=new Set(n.portConfig[kind]||[]);if(checked)list.add(side);else list.delete(side);n.portConfig[kind]=[...list];});return;}
 if(id==='bus-offset'&&S.selectedBus){const b=page().buses.find(x=>x.id===S.selectedBus);if(b)change(()=>b.offset=Math.max(24,Math.min(10000,Number(v)||70)));return;}
 if(id==='edge-flow'&&S.selectedEdge){const edge=page().edges.find(x=>x.id===S.selectedEdge);if(edge)change(()=>edge.flow=e.target.checked);return;}
 if(id==='icon-select'){S.selectedIcon=Number(v)||0;renderInspector();return;}
 if(n?.icons?.length&&['icon-x','icon-y','icon-size','icon-width','icon-height'].includes(id)){if(n.locked)return toast('Сначала снимите фиксацию блока');const ic=n.icons[Math.min(S.selectedIcon,n.icons.length-1)];change(()=>{if(id==='icon-x')ic.x=Number(v)||0;if(id==='icon-y')ic.y=Number(v)||0;if(id==='icon-size')ic.w=ic.h=Math.max(8,Math.min(600,Number(v)||36));});return;}
 if(n?.locked&&['node-width','node-height'].includes(id))return;
 if(n?.table&&id==='node-height'){const metric=C.tableMetrics(n),height=Math.max(74,Number(v)||metric.total),body=metric.heights.reduce((a,b)=>a+b,0);change(()=>{n.table.heights=metric.heights.map(h=>Math.max(24,h*Math.max(24,height-metric.header-(n.materials.length?30:2))/Math.max(1,body)));n.h=C.tableMetrics(n).total;});return;}
 if(n?.table&&id==='node-width'){const width=Math.max(80,Number(v)||n.w);change(()=>{const f=width/n.w;n.table.widths=n.table.widths.map(w=>Math.max(32,w*f));n.w=n.table.widths.reduce((a,b)=>a+b,0);n.h=C.tableMetrics(n).total;});return;}
 return legacyOnChange(e);
}
function v3UpdateConnectStatus(){const el=$('#connect-status');if(!el)return;el.hidden=!S.pendingPort;if(S.pendingPort){const n=page().nodes.find(n=>n.id===S.pendingPort.node);el.textContent='Выход: '+(n?.title||'')+' → щёлкните второй порт. Esc — отмена';}}
function v3ChoosePort(node,port){
 if(!S.pendingPort){S.pendingPort={node,port};renderScene();return;}
 const first=S.pendingPort;if(first.node===node&&first.port===port){S.pendingPort=null;renderScene();return;}
 S.pendingPort=null;connectPorts(first.node,first.port,node,port);
}
function samePort(n,a,b){const p=C.port(n,a),q=C.port(n,b);return p.side===q.side&&Math.abs(p.x-q.x)+Math.abs(p.y-q.y)<.01;}
function makeConnection(source,sourcePort,target,targetPort){
 const pg=page(),node=pg.nodes.find(n=>n.id===source),recipient=pg.nodes.find(n=>n.id===target);
 for(const end of [node,recipient])if(end?.importPoint){end.junction=true;delete end.importPoint;}
 const edge={id:C.uid('edge'),source,sourcePort,target,targetPort,arrow:!recipient?.junction,dashed:false,label:''};
 const annotation=recipient?.type==='comment'||recipient?.type==='note'&&!recipient.flowNode;
 if(node?.type==='decision'&&!annotation){
  const used=new Set(pg.edges.filter(e=>e.source===source&&!C.edgeRelationship(pg,e)?.annotation).map(C.decisionResult)),result=['yes','no'].find(value=>!used.has(value));
  if(result)edge.label=C.decisionLabels[result];
 }
 return edge;
}
function connectPorts(source,sourcePort,target,targetPort){
 if(!validConnectionPorts(source,sourcePort,target,targetPort))return;
 const a=page().nodes.find(n=>n.id===source),b=page().nodes.find(n=>n.id===target);
 sourcePort=junctionOutputPort(S.display?.nodes.find(n=>n.id===source)||a,sourcePort,S.display?.nodes.find(n=>n.id===target)||b,targetPort);
 if(page().edges.some(e=>e.source===source&&e.target===target&&(a.junction||a.importPoint||e.sourcePort===sourcePort)&&(b.junction||b.importPoint||e.targetPort===targetPort))){toast('Эти порты уже соединены');renderScene();return;}
 change(()=>{const e=makeConnection(source,sourcePort,target,targetPort);page().edges.push(e);
  S.selectedEdge=e.id;S.selectedEdges=new Set([e.id]);S.selectedBus=null;S.selected.clear();
 });toast('Порты соединены. Блок входит в цепочку по этой связи.');
}
function v4CombineSelected(mode){
 const key=mode==='in'?'target':'source',pk=mode==='in'?'targetPort':'sourcePort';let ids=[...S.selectedEdges];
 if(ids.length<2){const e=page().edges.find(e=>e.id===S.selectedEdge);if(!e)return toast('Выберите связь или несколько связей через Shift');const hub=page().nodes.find(n=>n.id===e[key]);ids=page().edges.filter(x=>x[key]===e[key]&&samePort(hub,x[pk],e[pk])).map(x=>x.id);}
 const p=C.combineEdges(page(),ids,mode);change(()=>{S.project.pages[S.pageIndex]=p;S.selectedBus=p.edges.find(e=>ids.includes(e.id)).bus;S.selectedEdge=null;S.selectedEdges.clear();});
}
function v4OnPointerDown(e){
 if(S.home)return;closePopover();S.justDragged=false;const target=e.target,wp=worldPoint(e);
 if(target.closest('button,a,[data-open-material],[data-node-material],.material-badges,.collapse-node'))return;
 if(e.button===1||S.space||S.tool==='pan')return legacyOnPointerDown(e);if(e.button!==0)return;
 const busHandle=target.closest('[data-bus-handle]');
 if(busHandle&&!S.readOnly){
  const bus=page().buses.find(b=>b.id===busHandle.dataset.busHandle);
  if(bus)dragBusHandle(e,bus,wp);
  return;
 }
 const icon=target.closest('[data-icon-index]');if(icon&&S.iconEdit&&!S.readOnly){const n=page().nodes.find(n=>n.id===icon.dataset.iconNode);if(n.locked)return;S.selectedIcon=Number(icon.dataset.iconIndex);const ic=n.icons[S.selectedIcon],origin={x:ic.x??-18,y:ic.y??-18};let moved=false;e.preventDefault();startDrag(e,ev=>{const p=worldPoint(ev);if(!moved){checkpoint();moved=true;}let dx=p.x-wp.x,dy=p.y-wp.y;if(ev.shiftKey){if(Math.abs(dx)>=Math.abs(dy))dy=0;else dx=0;}ic.x=origin.x+dx;ic.y=origin.y+dy;icon.style.left=ic.x+'px';icon.style.top=ic.y+'px';},()=>{if(moved){changed();render();}});return;}
 const port=target.closest('[data-port]');if(port&&!S.readOnly){startPortConnection(e,port);return;}
 if(target.closest('[data-route-index]')||!['select','pan'].includes(S.tool))return legacyOnPointerDown(e);
 const bus=target.closest('[data-bus]');if(bus){
  const id=bus.dataset.bus,members=page().edges.filter(e=>e.bus===id).map(e=>e.id);
  if(e.shiftKey||e.ctrlKey||e.metaKey){addSelectedBusEdges();const all=members.every(id=>S.selectedEdges.has(id));for(const id of members)if(all)S.selectedEdges.delete(id);else S.selectedEdges.add(id);S.selectedBus=null;}
  else{S.selectedBus=id;S.selectedEdges.clear();}
  S.selected.clear();S.selectedEdge=S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();renderEdges();renderInspector();highlightCommonPorts();return;
 }

 const edge=target.closest('[data-edge]');if(edge){const id=edge.dataset.edge;if(e.shiftKey||e.ctrlKey||e.metaKey){addSelectedBusEdges();if(S.selectedEdges.has(id))S.selectedEdges.delete(id);else{if(S.selectedEdge)S.selectedEdges.add(S.selectedEdge);S.selectedEdges.add(id);}}else S.selectedEdges=new Set([id]);S.selectedEdge=S.selectedEdges.size===1?[...S.selectedEdges][0]:null;S.selectedSegment=null;S.selectedBus=S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();S.selected.clear();renderEdges();renderInspector();highlightCommonPorts();return;}
 const resize=target.closest('[data-resize]');if(resize&&!S.readOnly){const n=page().nodes.find(n=>n.id===resize.dataset.resize);if(n.locked)return;const w=n.w,h=n.h,t=n.table?C.clone(n.table):null;let moved=false;startDrag(e,ev=>{if(!moved){checkpoint();moved=true;}const p=worldPoint(ev);n.w=Math.max(60,w+p.x-wp.x);n.h=Math.max(30,h+p.y-wp.y);if(t){n.table.widths=t.widths.map(v=>Math.max(32,v*n.w/w));n.w=n.table.widths.reduce((a,b)=>a+b,0);const heights=C.tableMetrics({...n,w,table:t}).heights;n.table.heights=heights.map(v=>Math.max(24,v*n.h/h));n.h=C.tableMetrics(n).total;}renderScene();},()=>{if(moved){changed();render();}});return;}
 const nd=target.closest('[data-node]');if(nd){
  const id=nd.dataset.node,n=page().nodes.find(n=>n.id===id);if(!n)return;
  const was=S.selected.has(id);if(e.shiftKey){S.selected.add(id);}else if(!was)S.selected=new Set([id]);S.selectedEdge=S.selectedDrawing=S.selectedBus=null;S.selectedEdges.clear();$$('.node').forEach(el=>el.classList.toggle('selected',S.selected.has(el.dataset.node)));renderInspector();
  if(S.readOnly||n.locked){if(n.locked&&!S.readOnly)toast('Положение блока зафиксировано');return;}
  e.preventDefault();let moved=false,before,viewBefore,ids,axis=null;const selection=new Set(S.selected);
  startDrag(e,ev=>{const pt=worldPoint(ev);let dx=pt.x-wp.x,dy=pt.y-wp.y;
   if(!moved&&Math.hypot(dx,dy)*S.view.z<4)return;
   if(!moved){checkpoint();moved=true;viewBefore=structuredClone(S.display.nodes);const hidden=S.display.hiddenOwner||new Map();S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);S.compact=false;
    ids=C.movementSet(page(),selection,{descendants:S.editModes.moveChain,shared:S.editModes.shared,hiddenOwner:hidden});S.dragMoving=ids;S.dragOrigin=viewBefore;
    before=new Map(page().nodes.filter(n=>ids.has(n.id)).map(n=>[n.id,{x:n.x+(n.offsetX||0),y:n.y+(n.offsetY||0),ax:n.anchorX||0,ay:n.anchorY||0}]));
   }
   if(ev.shiftKey||S.editModes.ortho){axis=axis||(Math.abs(dx)>=Math.abs(dy)?'x':'y');if(axis==='x')dy=0;else dx=0;}else axis=null;
   const snap=C.snapMove(viewBefore,ids,id,dx,dy,S.view.z,ev.altKey?{}:S.editModes,axis);dx=snap.dx;dy=snap.dy;S.guides=snap.guides;
   for(const [nid,o] of before){const x=page().nodes.find(n=>n.id===nid);if(x.anchorId){if(!ids.has(x.anchorId)){x.anchorX=o.ax+dx;x.anchorY=o.ay+dy;}}else{x.x=o.x+dx;x.y=o.y+dy;x.offsetX=x.offsetY=0;}}
   for(const dn of S.display.nodes){const orig=viewBefore.find(x=>x.id===dn.id);const x=page().nodes.find(x=>x.id===dn.id);if(ids.has(dn.id)||x?.anchorId&&ids.has(x.anchorId)){dn.x=orig.x+dx;dn.y=orig.y+dy;const el=$(`[data-node="${CSS.escape(dn.id)}"]`);if(el){el.style.left=dn.x+'px';el.style.top=dn.y+'px';}}}
   renderEdges();renderInk();renderGuides();highlightMoving();
  },()=>{S.guides=[];S.dragMoving=null;S.dragOrigin=null;if(moved){changed();render();}else if(e.shiftKey&&was){S.selected.delete(id);render();}});return;
 }
 S.selectedEdges.clear();S.selectedBus=null;return legacyOnPointerDown(e);
}
function v4OnDoubleClick(e){if(e.target.closest('[data-port],[data-icon-index],button,[data-open-material],.material-badges'))return;const bus=e.target.closest('[data-bus]');if(bus)return;return legacyOnDoubleClick(e);}
function v3OnKey(e){
 const mod=e.ctrlKey||e.metaKey,key=e.code||'',editing=e.target.closest?.('input,textarea,select,[contenteditable=true]');
 if(S.home){if(mod&&key==='KeyO'){e.preventDefault();openDocumentPicker().catch(err=>toast(err.message));}return;}
 const isZ=key==='KeyZ'||e.key.toLowerCase()==='z',isY=key==='KeyY'||e.key.toLowerCase()==='y';
 if(currentModal?.kind==='table'&&mod&&(isZ||isY)){e.preventDefault();e.stopPropagation();(isY||e.shiftKey?currentModal.redo:currentModal.undo)?.();return;}
 if(e.key==='Escape'){if(currentModal){dismissModal();return;}S.pendingPort=null;S.iconEdit=false;S.selectedBus=null;S.selectedEdges.clear();S.tool='select';S.selected.clear();S.selectedEdge=null;render();return;}
 if(mod&&key==='KeyS'){e.preventDefault();if(currentModal){toast('Сначала примените или отмените изменения в открытом окне.');return;}if(editing)editing.dispatchEvent(new Event('change',{bubbles:true}));saveDocument(e.shiftKey).catch(err=>toast(err.message,9000));return;}
 if(currentModal||editing)return;
 if(e.target?.matches?.('[data-port]')&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choosePort(e.target.dataset.owner,e.target.dataset.port);return;}
 if(e.code==='Space'){e.preventDefault();S.space=true;return;}
 if(mod&&key==='KeyS'){e.preventDefault();saveDocument(e.shiftKey).catch(err=>toast(err.message,9000));return;}
 if(mod&&key==='KeyO'){e.preventDefault();openDocumentPicker().catch(err=>toast(err.message));return;}
 if(S.readOnly)return;
 if(mod&&(isZ||isY)){e.preventDefault();isY||e.shiftKey?redo():undo();return;}
 if(mod&&key==='KeyD'){e.preventDefault();action('duplicate');return;}
 if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)&&S.selected.size){e.preventDefault();nudge(e.key,e.shiftKey?10:1);return;}
 if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();action('delete');return;}
 const tools={KeyV:'select',KeyH:'pan',KeyB:'block',KeyT:'text',KeyP:'pen'};if(!mod&&tools[key])setTool(tools[key]);
}
function v4Nudge(key,step){
 if(S.readOnly||!S.selected.size)return;
 const ids=C.movementSet(page(),S.selected,{descendants:S.editModes.moveChain,shared:S.editModes.shared,hiddenOwner:S.display?.hiddenOwner});
 if(!ids.size)return toast('Положение выделенных блоков зафиксировано');
 const dx=key==='ArrowLeft'?-step:key==='ArrowRight'?step:0,dy=key==='ArrowUp'?-step:key==='ArrowDown'?step:0;
 change(()=>{S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);S.compact=false;
  for(const n of page().nodes)if(ids.has(n.id)){if(n.anchorId){if(!ids.has(n.anchorId)){n.anchorX=(n.anchorX||0)+dx;n.anchorY=(n.anchorY||0)+dy;}}else{n.x+=dx;n.y+=dy;}}
 });
}
let canvasMenu;
function closeCanvasMenu(restoreFocus=false){
 if(!canvasMenu)return false;
 const {el,outside,restore,onClose}=canvasMenu;canvasMenu=null;
 document.removeEventListener('pointerdown',outside,true);el.remove();
 onClose?.();
 if(restoreFocus)restore?.();
 return true;
}
function openCanvasMenu(id,html,x,y,restore){
 closeCanvasMenu();
 const el=document.createElement('div');el.id=id;el.className='canvas-context';el.innerHTML=html;document.body.append(el);
 const position=()=>{const {width,height}=el.getBoundingClientRect(),scale=Number(getComputedStyle(el).zoom)||1;el.style.left=Math.max(8,Math.min(x,innerWidth-width-8))/scale+'px';el.style.top=Math.max(8,Math.min(y,innerHeight-height-8))/scale+'px';};
 position();
 const outside=event=>{if(!el.contains(event.target)&&!canvasMenu?.anchor?.contains(event.target)&&!event.target.closest('[data-table-class-picker]'))closeCanvasMenu();};
 canvasMenu={el,outside,restore};document.addEventListener('pointerdown',outside,true);
 return el;
}
const canvasCommandIcons={
 'table-edit':'table','edit-text':'text',attach:'addSource','enable-collapse':'collapse',lock:'lock',unlock:'lock',duplicate:'duplicate','align-menu':'magnet',delete:'trash',
 'table-export':'download','table-import':'folder','table-row-role':'rowBefore','table-row-class':'settings','table-col-class':'settings','table-rename':'rename',
 'bus-add-existing':'chain','dissolve-bus':'bus','combine-auto':'bus','connection-junction':'chain','route-add':'target','route-clear':'undo','context-block':'block','context-table':'table',fit:'fit',
 'edit-development-task':'checklist','context-label':'label','label-scope':'target','label-fold':'chevronDown','label-members':'group','assign-label':'label','label-reference':'chain','context-symbol':'symbol','node-symbol':'symbol','cell-symbol':'symbol','drawing-properties':'pen','drawing-template':'blockLibrary','reset-source-badge':'undo','show-source-badge':'visibility','bind-sheet':'pages','open-sheet':'external',
 'copy-selection':'copy','paste-selection':'paste','move-once':'pan','bind-comment':'chain','context-text':'text'
};
function contextCommand(label,icon,attributes){
 return `<button type="button" class="context-command" ${attributes}>${uiIcon(icon)}<span>${esc(label)}</span></button>`;
}
function setTableTitle(input){
 const node=page().nodes.find(n=>n.id===input.dataset.tableTitle);
 if(!node?.table||node.editLocked||S.readOnly||node.title===input.value)return;
 if(!input.dataset.titleChanged){checkpoint();input.dataset.titleChanged='true';}
 node.title=input.value;node.html='';
 for(const field of $$('[data-table-title]'))if(field!==input&&field.dataset.tableTitle===node.id)field.value=node.title;
 const title=$(`#nodes [data-node="${CSS.escape(node.id)}"] .table-title`);
 if(title&&!title.contains(input))title.innerHTML=label(node);
 const header=$('#inspector [data-table-heading]');if(header?.dataset.tableHeading===node.id)header.textContent=node.title;
 changed();
}
function beginTableTitle(title,node){
 if(!title||!node||S.readOnly||node.editLocked)return;
 const input=document.createElement('input');input.type='text';input.dataset.tableTitle=node.id;
 input.className='canvas-table-title-input';input.setAttribute('aria-label','Название таблицы');input.value=node.title;
 input.onkeydown=e=>{
  if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();input.blur();}
 };
 input.onblur=()=>{if(title.contains(input))title.innerHTML=label(node);};
 title.replaceChildren(input);input.focus();input.select();
}
function insertNodeSymbol(node,glyph,icon){
 if(!page().nodes.includes(node)||node.editLocked||S.readOnly)return;
 change(()=>{
  if(icon&&node.icons.includes(icon)){
   Object.assign(icon,{src:symbolArtwork(glyph),glyph});delete icon.material;
  }else if(node.type==='image'){
   node.symbolImage=glyph;delete node.imageMaterial;
  }else{
   node.title+=glyph;if(node.html)node.html+=richText(glyph);
  }
 });
}
function insertCanvasSymbol(point,glyph){
 const n=makeNode('image',point.x,point.y);n.symbolImage=glyph;n.title=glyph;n.w=n.h=72;n.fill=n.stroke='transparent';
 change(()=>{page().nodes.push(n);S.selected=new Set([n.id]);S.selectedEdges.clear();S.selectedDrawings.clear();S.selectedBuses.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.tool='select';});
}
function targetSheet(node){
 return node.processPage&&S.project.pages.find(pg=>pg.id===node.processPage&&pg.id!==page().id);
}
function openSheet(id){
 const index=S.project.pages.findIndex(pg=>pg.id===id);
 if(index<0||index===S.pageIndex)return;
 switchPage(index);render();fit();
}
let diagramClipboard;
function copiedElements(){return diagramClipboard?.document===DOC?diagramClipboard.fragment:null;}
function copyElements(selection=selectionV075()){
 const fragment=C.captureSelection(page(),selection.node,selection.drawing);
 const count=fragment.nodes.length+fragment.drawings.length;
 if(!count)return;
 diagramClipboard={document:DOC,fragment};
 toast(count===1?'Элемент скопирован':`Скопировано элементов: ${count}`);
}
function pasteElements(point){
 const fragment=copiedElements();if(S.readOnly||!fragment)return;
 const scope=currentLabelScope();
 if(scope?.editLocked)return toast('Кулиса защищена от правки');
 let dx=38,dy=38;
 if(point){dx=point.x-fragment.bounds.x;dy=point.y-fragment.bounds.y;}
 else if(fragment.sourcePage!==page().id){
  const stage=$('#stage').getBoundingClientRect();
  const center=worldPoint({clientX:stage.left+stage.width/2,clientY:stage.top+stage.height/2});
  dx=center.x-fragment.bounds.x-fragment.bounds.w/2;
  dy=center.y-fragment.bounds.y-fragment.bounds.h/2;
 }
 const result=C.insertSelection(page(),fragment,{dx,dy});
 change(()=>{
  if(scope){const label=result.page.nodes.find(n=>n.id===scope.id);label.labelMembers=[...(label.labelMembers||[]),...result.ids];}
  S.project.pages[S.pageIndex]=result.page;
  S.selected=new Set(result.ids);S.selectedDrawings=new Set(result.drawingIds);
  S.selectedDrawing=result.drawingIds.length===1&&!result.ids.length?result.drawingIds[0]:null;
  S.selectedEdges.clear();S.selectedBuses.clear();S.selectedEdge=S.selectedBus=S.selectedSegment=S.quickCell=null;
  S.selectionCategory='all';
 });
 toast(result.ids.length+result.drawingIds.length===1?'Элемент вставлен':'Элементы вставлены');
}
function diagramClipboardKey(e){
 if(!S.project||S.home||S.readOnly||currentModal||e.defaultPrevented||canvasMenu||e.altKey||e.shiftKey||!(e.ctrlKey||e.metaKey))return false;
 if(e.target.closest?.('input,textarea,select,[contenteditable=true]')||window.getSelection?.()?.toString())return false;
 const key=e.key.toLowerCase();
 if(key==='c'||e.code==='KeyC'){
  const selection=selectionV075();if(!selection.node.length&&!selection.drawing.length)return false;
  copyElements(selection);
 }else if((key==='v'||e.code==='KeyV')&&copiedElements())pasteElements();
 else return false;
 e.preventDefault();return true;
}
function bindNodeSheet(node){
 if(S.readOnly||node.editLocked)return;
 const source=page(),target=targetSheet(node),available=S.project.pages.filter(pg=>pg!==source);
 modal('Привязать блок к листу',`<div class="stack"><label class="field">Лист процесса<select id="connect-sheet">${available.map(pg=>`<option value="${esc(pg.id)}" ${pg===target?'selected':''}>${esc(pg.title)}</option>`).join('')}<option value="" ${available.length?'':'selected'}>Создать новый лист…</option></select></label><label class="field" id="new-sheet-field">Название нового листа<input id="new-sheet-name" value="${esc(node.title.split('\n')[0]||'Новый процесс')}"></label></div>`,
 `${target?'<button id="unlink-sheet">Снять привязку</button>':''}<span class="spacer"></span><button id="apply-sheet" class="primary">Привязать</button>`,true);
 const select=$('#connect-sheet'),name=$('#new-sheet-name'),apply=$('#apply-sheet');
 const update=()=>{$('#new-sheet-field').hidden=!!select.value;apply.disabled=!select.value&&!name.value.trim();};
 select.onchange=update;name.oninput=update;update();
 apply.onclick=()=>{
  if(page()!==source||S.readOnly||node.editLocked||!source.nodes.includes(node))return closeModal();
  const id=select.value,newPageTitle=name.value.trim();if(!id&&!newPageTitle)return;
  closeModal();change(()=>{
   const pg=id?S.project.pages.find(p=>p.id===id):C.createPage(newPageTitle);
   if(!pg||pg===source)return;
   if(!id)S.project.pages.push(pg);
   node.processPage=pg.id;
  });
 };
 if(target)$('#unlink-sheet').onclick=()=>{closeModal();if(source.nodes.includes(node)&&!node.editLocked&&!S.readOnly)change(()=>delete node.processPage);};
}
function contextMenu(e){
 if(moveCommand)cancelMoveCommand();
 const leader=e.target.closest('[data-source-leader-hit]');if(leader&&!currentModal)return sourceLeaderMenu(e,leader.dataset.sourceLeaderHit);
 const badge=e.target.closest('.material-badges[data-source-owner]');if(badge&&!currentModal)return sourceBadgeMenu(e,badge);
 const control=e.target.closest('#nodes [data-node-control]');if(control&&!currentModal)return nodeControlMenu(e,control);
 if(S.readOnly||currentModal)return;e.preventDefault();const nd=e.target.closest('[data-node]'),ed=e.target.closest('[data-edge],[data-segment-edge]'),bus=busAtTarget(e.target),drawing=e.target.closest('[data-drawing]');let choices,table,tableRow,tableCol,node,icon,cell;
 if(nd?.hasAttribute('data-junction')){
  const junction=page().nodes.find(n=>n.id===nd.dataset.node);
  if(!junction||junction.editLocked)return;
  const canRemove=C.junctionPassage(page(),junction.id);
  const menu=openCanvasMenu('canvas-context',contextCommand('Начать связь','chain','data-junction-start')+
   (junction.locked?'':contextCommand('Переместить','pan','data-junction-move'))+
   (canRemove?contextCommand('Убрать узел с линии','undo','data-junction-remove'):'')+
   contextCommand('Удалить узел и связи','trash','data-junction-delete'),e.clientX,e.clientY);
  $('[data-junction-start]',menu).onclick=()=>{closeCanvasMenu();resetConnectionCommand();choosePort(junction.id,'right');};
  const move=$('[data-junction-move]',menu);
  if(move)move.onclick=()=>{closeCanvasMenu();beginMoveCommand(junction,selectionV075().node.includes(junction.id)?selectionV075().node:[junction.id]);};
  if(canRemove)$('[data-junction-remove]',menu).onclick=()=>{closeCanvasMenu();removeJunctionFromLine(junction.id);};
  $('[data-junction-delete]',menu).onclick=()=>{closeCanvasMenu();S.selected=new Set([junction.id]);S.selectedEdges.clear();S.selectedBuses.clear();S.selectedDrawings.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;deleteSelectionV075();};
  return;
 }
 const split=ed&&junctionOnLine(e,ed);
 const selection=selectionV075();let copiedSelection;
 if(drawing){const stroke=page().drawings.find(s=>s.id===drawing.dataset.drawing);if(!stroke)return;copiedSelection=selection.drawing.includes(stroke.id)?selection:{node:[],drawing:[stroke.id]};selectDrawing(stroke);choices=[['drawing-properties','Свойства фигуры'],['copy-selection','Копировать'],...(isClosedDrawing(stroke)?[['drawing-template','Создать блок из фигуры…']]:[]),...(stroke.editLocked?[]:[['delete','Удалить фигуру']])];}
 else if(nd){const n=node=page().nodes.find(n=>n.id===nd.dataset.node);if(!n)return;copiedSelection=selection.node.includes(n.id)?selection:{node:[n.id],drawing:[]};if(!S.selected.has(n.id))S.selected=new Set([n.id]);S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.selectedEdges.clear();S.selectedBuses.clear();S.selectedDrawings.clear();renderInspector();choices=[[n.table?'table-edit':'edit-text',n.table?'Редактировать таблицу':'Редактировать текст'],['attach','Прикрепить материалы'],['enable-collapse',n.collapsible?'Отключить сворачивание цепочки':'Включить сворачивание цепочки'],[n.locked?'unlock':'lock',n.locked?'Снять фиксацию':'Зафиксировать положение'],['copy-selection',copiedSelection.node.length+copiedSelection.drawing.length>1?'Копировать выделение':'Копировать'],['duplicate','Дублировать'],['align-menu','Режимы привязки…'],['delete','Удалить']];
  const image=e.target.closest('[data-icon-index]');icon=image&&n.icons?.[+image.dataset.iconIndex];
  if(!n.table&&!n.editLocked)choices.splice(1,0,['node-symbol',n.type==='image'||icon?'Заменить символом…':'Вставить символ…']);
  if(!n.editLocked&&featureEnabled('development'))choices.splice(1,0,['edit-development-task',C.nodeTask(n)?'Задача разработки…':'Добавить задачу…']);
  if(!n.editLocked)choices.splice(1,0,['bind-sheet',targetSheet(n)?'Изменить привязку к листу…':'Привязать блок к листу…']);
  if(n.type==='comment'&&!n.editLocked)choices.splice(1,0,['bind-comment','Привязать комментарий к блоку…']);
   if(!n.editLocked&&n.materials?.some(findMaterial)){
   if(sourceBadgeMode(n)==='hidden'||S.visibility.sources===false)choices.splice(1,0,['show-source-badge','Показать плашку источников']);
   else if(C.materialBadgePosition(n))choices.splice(1,0,['reset-source-badge','Вернуть плашку источников']);
  }
  if(targetSheet(n))choices.unshift(['open-sheet','Перейти на лист']);
  if(!n.editLocked&&page().nodes.some(group=>group.type==='label'&&group!==n&&!group.editLocked))choices.splice(1,0,['assign-label','Добавить блоки в кулису…']);
  if(n.type==='label'){
   choices=choices.filter(([cmd])=>cmd!=='enable-collapse');
   if(n.labelMembers?.length)choices.unshift(['label-scope','Изолировать кулису'],['label-fold',collapsed().has(n.id)?'Развернуть кулису':'Свернуть кулису']);
   if(!n.editLocked)choices.splice(1,0,['label-members','Состав кулисы…'],['label-reference','Создать ссылку']);
  }
  if(n.table){table=n;tableRow=e.target.closest('tr[data-table-row]')?.dataset.tableRow;tableCol=e.target.closest('[data-table-cell]')?.dataset.tableCell.split(',')[1];
   const commands=[['table-export','Выгрузить данные…']];
   if(!n.editLocked){
    commands.unshift(['table-rename','Переименовать таблицу'],['table-import','Импорт или вставка данных…']);
    const td=e.target.closest('[data-table-cell]');
    if(td){const [r,c]=td.dataset.tableCell.split(',').map(Number);cell=n.table.cells[r]?.[c];if(cell)commands.unshift(['cell-symbol','Вставить символ…']);}
    if(tableRow!==undefined){
     const header=C.tableHeaderIds(n.table).has(n.table.rowIds[tableRow]);
     commands.unshift(['table-row-role',header?'Сделать строкой данных':'Сделать заголовком']);
     if(n.table.classAxis!=='col'&&!header)commands.unshift(['table-row-class','Назначить класс…']);
    }
    if(n.table.classAxis==='col'&&tableCol!==undefined&&!C.tableHeaderIds(n.table,'col').has(n.table.colIds[tableCol]))commands.unshift(['table-col-class','Назначить класс столбца…']);
   }
   choices.splice(1,0,...commands);
  }
  if(!n.locked&&!n.editLocked)choices.splice(1,0,['move-once','Переместить']);
 }
 else if(bus){selectComb(bus);choices=[['bus-add-existing','Добавить существующие связи'],['dissolve-bus','Разделить гребёнку, сохранив связи']];}
 else if(ed){S.selectedEdge=ed.dataset.edge||ed.dataset.segmentEdge;S.selected.clear();renderInspector();choices=[...(split?[['connection-junction','Поставить узел соединения']]:[]),['combine-auto','Объединить связи в гребёнку'],['route-add','Добавить точку маршрута'],['route-clear','Сбросить маршрут'],['delete','Удалить связь']];}
 else choices=[...(copiedElements()?[['paste-selection','Вставить здесь']]:[]),['context-block','Добавить блок здесь'],['context-text','Добавить текстовое поле здесь'],['context-table','Добавить таблицу здесь'],['context-label','Добавить кулису здесь'],['context-symbol','Вставить символ…'],['fit','Вписать схему']];
 const pt=worldPoint(e),position={x:e.clientX,y:e.clientY},menu=openCanvasMenu('canvas-context',choices.map(([id,t])=>contextCommand(t,canvasCommandIcons[id],`data-context="${id}"`)).join(''),position.x,position.y);
 $$('[data-context]',menu).forEach(b=>b.onclick=caught(async()=>{const cmd=b.dataset.context;closeCanvasMenu();
  if(cmd==='copy-selection')return copyElements(copiedSelection);
  if(cmd==='move-once')return beginMoveCommand(node,copiedSelection.node);
  if(cmd==='connection-junction'&&split)return insertConnectionJunction(split);
  if(cmd==='paste-selection')return pasteElements(pt);
  if(cmd==='table-row-class')return assignCanvasRowClass(table,+tableRow);
  if(cmd==='table-col-class')return assignCanvasRowClass(table,+tableCol,'col');
  if(cmd==='table-row-role'){
   const id=table.table.rowIds[tableRow],header=C.tableHeaderIds(table.table).has(id);
   return change(()=>C.setTableHeaders(table.table,[id],!header));
  }
  if(cmd==='table-import')return tableImportDialog(table);
  if(cmd==='table-export')return tableExportDialog(table);
  if(cmd==='table-rename')return beginTableTitle($('.table-title',nd),table);
  if(cmd==='context-symbol')return symbolPicker(position,g=>insertCanvasSymbol(pt,g));
  if(cmd==='node-symbol')return symbolPicker(position,g=>insertNodeSymbol(node,g,icon));
  if(cmd==='cell-symbol')return symbolPicker(position,g=>{if(page().nodes.includes(table)&&!table.editLocked)change(()=>{cell.text=(cell.text||'')+g;if(cell.html)cell.html+=richText(g);});});
  if(cmd==='drawing-properties')return setInspectorPanelVisible('properties',true);
  if(cmd==='drawing-template')return action(cmd);
  if(cmd==='reset-source-badge')return change(()=>delete node.materialBadgePosition);
  if(cmd.startsWith('label-'))return handleLabelCommand({dataset:{labelId:node.id,labelCommand:cmd.slice(6)}});
  if(cmd==='show-source-badge')return restoreSourceBadge(node.id);
  if(cmd==='assign-label')return assignToLabel(copiedSelection?.node||[node?.id]);
  if(cmd==='bind-sheet')return bindNodeSheet(node);
  if(cmd==='bind-comment')return commentBindingDialog(page(),node);
  if(cmd==='open-sheet')return openSheet(node.processPage);
  if(cmd.startsWith('context-'))addNode(cmd.slice(8),pt);else if(cmd==='enable-collapse')setChainCollapsible(node,!node.collapsible);else await action(cmd);}));
}
const registryInternalTypes={page:'Листы',node:'Блоки',cell:'Ячейки',comment:'Комментарии'};
const registryExternalTypes={pdf:'PDF',doc:'Текстовые документы',sheet:'Таблицы',slides:'Презентации',image:'Изображения',video:'Видео',audio:'Аудио',link:'Веб-ссылки',archive:'Архивы',file:'Прочие файлы'};
function resourceSection(m){
 return Object.hasOwn(registryInternalTypes,m.kind)||m.url?.startsWith('data:page/id,')?'internal':'external';
}
function resourceFormat(m){
 return m.kind==='node'&&m.commentSource?'comment':resourceSection(m)==='internal'?(Object.hasOwn(registryInternalTypes,m.kind)?m.kind:'page'):fileType(m);
}
function resourceAvailability(result){
 if(!result||['skipped','cancelled'].includes(result.state))return 'unchecked';
 if(result.state==='ok')return 'available';
 return ['missing','invalid','unreadable'].includes(result.state)?'unavailable':'uncertain';
}
function registryFilter(key,label,empty,choices,value){
 return `<label class="registry-filter"><span>${label}</span><select data-registry-filter="${key}"><option value="">${empty}</option>${Object.entries(choices).map(([id,name])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
}
function registry(attachNodeId=null,view={}){
 const inSection=id=>S.project.materials.filter(m=>resourceSection(m)===id);
 const section=view.section||(S.project.materials.length&&!inSection('external').length?'internal':'external');
 const lists={internal:{...view.lists?.internal},external:{...view.lists?.external}};
 const state={section,lists};let audit=null;
 modal(attachNodeId?'Прикрепить материал':'Материалы документа',`
  <div class="registry-tools">
   <div class="registry-command-row">
    <input id="registry-search" placeholder="Поиск по названию или расположению…" aria-label="Поиск источников">
    ${S.readOnly?'':`<button id="material-new-link" class="primary" title="Выбрать файл или добавить ссылку">${uiIcon('addSource')} Добавить источник</button>`}
    <button id="material-check"></button>
   </div>
   <div class="registry-filter-row">
    <div class="registry-sections" role="group" aria-label="Раздел материалов">
     <button type="button" data-registry-section="external">Внешние <small></small></button>
     <button type="button" data-registry-section="internal">Внутренние <small></small></button>
    </div>
    <div class="registry-filter-controls"><div id="registry-filters" role="group" aria-label="Фильтры материалов"></div><button type="button" id="registry-reset" hidden>Сбросить</button></div>
   </div>
   <div class="registry-status-row"><span id="registry-summary" role="status"></span><button id="registry-stop" hidden>Остановить проверку</button></div>
  </div>
  <div class="registry-scroll"><table class="registry">
   <colgroup><col style="width:43%"><col style="width:13%"><col style="width:7%"><col style="width:37%"></colgroup>
   <thead><tr><th>Источник / расположение</th><th>Тип</th><th>Привязки</th><th>Действия</th></tr></thead>
   <tbody id="registry-body"></tbody>
  </table></div>`);
 const dialog=$('.modal'),context=currentModal;
 const search=$('#registry-search'),scroller=$('.registry-scroll'),filters=$('#registry-filters'),reset=$('#registry-reset'),check=$('#material-check'),stop=$('#registry-stop');
 dialog.classList.add('registry-dialog');context.kind='registry';context.attachNodeId=attachNodeId;
 context.registryView=state;context.onDispose=()=>audit?.controller.abort();
 const active=()=>lists[state.section];
 const isInternal=()=>state.section==='internal';
 scroller.onscroll=()=>active().scroll=scroller.scrollTop;
 function controls(){
  const internal=isInternal(),current=active();
  search.value=current.query||'';
  filters.innerHTML=registryFilter('format',internal?'Тип цели':'Формат',internal?'Все цели':'Все форматы',internal?registryInternalTypes:registryExternalTypes,current.format)
   +(internal?registryFilter('pageId','Лист назначения','Все листы',Object.fromEntries(S.project.pages.map(p=>[p.id,p.title])),current.pageId):
    registryFilter('availability','Доступность','Любая',{available:'Доступны',unavailable:'Недоступны',uncertain:'Требуют проверки',unchecked:'Не проверены'},current.availability))
   +registryFilter('usage','Привязки','Любые',{used:'С привязками',unused:'Без привязок'},current.usage);
  check.innerHTML=uiIcon('check')+(internal?' Проверить цели':' Проверить доступность');
  check.title=internal?'Проверить, существуют ли цели ссылок':'Проверить наличие файлов и доступность адресов';
  for(const button of $$('[data-registry-section]',dialog)){
   const id=button.dataset.registrySection;
   button.setAttribute('aria-pressed',String(id===state.section));
   $('small',button).textContent=inSection(id).length;
  }
 }
 function row(m,location,uses,result,internal){
  const availability=resourceAvailability(result),bad=availability==='unavailable',uncertain=availability==='uncertain';
  const format=resourceFormat(m),comment=format==='comment';
  const type=internal?(typeName[format]||m.kind):(registryExternalTypes[format]||typeName[m.kind]||m.kind);
  const openLabel=comment?'Просмотреть комментарий':internal?'Перейти к цели':'Просмотреть источник';
  return `<tr data-registry-id="${esc(m.id)}" class="${bad?'source-missing':uncertain?'source-uncertain':''}">
   <td><strong class="registry-material-title">${fileIcon(m)} ${esc(m.title)}</strong><small class="material-path">${esc(location)}</small>
    ${result?`<span class="source-check-state state-${esc(result.state)}" title="${esc(result.detail)}">${uiIcon(result.state==='ok'?'check':bad?'close':'info')} ${esc(auditNames[result.state]||result.state)}</span><small class="source-check-detail">${esc(result.detail)}</small>`:''}</td>
   <td>${esc(type)}<small class="block-small">ред. ${m.version||1}</small></td>
   <td><button data-usage="${esc(m.id)}" title="Где используется источник">${uses}</button></td>
   <td><div class="row wrap registry-row-actions">
    <button data-mopen="${esc(m.id)}" title="${openLabel}" aria-label="${openLabel}">${uiIcon(internal&&!comment?'external':'preview')}</button>
    ${internal?'':`<button data-material-id="${esc(m.id)}" data-material-action="external" title="Открыть оригинал отдельно" aria-label="Открыть отдельно">${uiIcon('external')}</button>`}
    <button data-material-id="${esc(m.id)}" data-material-action="location" title="Местоположение источника" aria-label="Местоположение">${uiIcon('folder')}</button>
    ${S.readOnly?'':`${comment?'':`<button data-medit="${esc(m.id)}" title="Изменить источник">${uiIcon('edit')} Изменить</button>`}${internal?'':`<button data-mreplace="${esc(m.id)}" title="Выбрать новый файл или адрес, сохранив привязки">${uiIcon('replace')} Заменить</button>`}<button class="material-delete" data-mdelete="${esc(m.id)}" title="Удалить источник" aria-label="Удалить источник">${uiIcon('trash')}</button>`}
    ${attachNodeId?`<button class="primary" data-mattach="${esc(m.id)}">Прикрепить</button>`:''}
   </div></td>
  </tr>`;
 }
 function rows(){
  const list=inSection(state.section),current=active(),query=(current.query||'').trim().toLowerCase(),internal=isInternal(),shown=[];
  for(const m of list){
   if(current.format&&resourceFormat(m)!==current.format)continue;
   if(internal&&current.pageId&&(m.target?.pageId||m.url?.split(',')[1])!==current.pageId)continue;
   const result=S.materialChecks.get(m.id);
   if(!internal&&current.availability&&resourceAvailability(result)!==current.availability)continue;
   const location=locationText(m);
   if(query&&!(m.title+' '+location).toLowerCase().includes(query))continue;
   const uses=usage(m.id).length;
   if(current.usage&&(current.usage==='used')!==Boolean(uses))continue;
   shown.push(row(m,location,uses,result,internal));
  }
  $('#registry-body').innerHTML=shown.join('')||`<tr><td colspan="4" class="registry-empty">${list.length?'По заданным фильтрам ничего не найдено.':internal?'Внутренних ссылок пока нет.':'Внешних источников пока нет.'}</td></tr>`;
  reset.hidden=!(current.format||current.pageId||current.availability||current.usage||query);
  check.disabled=!!audit||!list.length;
  const progress=audit?` · Проверка ${audit.section==='internal'?'внутренних целей':'внешних источников'}${audit.total?` ${audit.done} из ${audit.total}`:''}…`:'';
  $('#registry-summary').textContent=`Показано ${shown.length} из ${list.length}`+progress;
  $$('[data-mopen]',dialog).forEach(b=>b.onclick=caught(()=>openMaterial(b.dataset.mopen)));
  $$('[data-medit]',dialog).forEach(b=>b.onclick=()=>editMaterial(b.dataset.medit,attachNodeId));
  $$('[data-mreplace]',dialog).forEach(b=>b.onclick=()=>editMaterial(b.dataset.mreplace,attachNodeId));
  $$('[data-usage]',dialog).forEach(b=>b.onclick=()=>{const back=registryReturn();showUsage(b.dataset.usage);if(currentModal)currentModal.onDismiss=()=>restoreRegistry(back);});
  $$('[data-mdelete]',dialog).forEach(b=>b.onclick=()=>{const back=registryReturn();requestMaterialRemoval(b.dataset.mdelete,attachNodeId,back);if(currentModal!==context&&currentModal)currentModal.onDismiss=()=>restoreRegistry(back);});
  $$('[data-mattach]',dialog).forEach(b=>b.onclick=()=>{const n=page().nodes.find(n=>n.id===attachNodeId);closeModal();change(()=>{if(n&&!n.materials.includes(b.dataset.mattach))n.materials.push(b.dataset.mattach);});});
 }
 function refresh(){controls();rows();scroller.scrollTop=active().scroll||0;}
 function applyFilter(key,value){active()[key]=value;active().scroll=0;rows();scroller.scrollTop=0;}
 search.oninput=()=>applyFilter('query',search.value);
 filters.onchange=e=>applyFilter(e.target.dataset.registryFilter,e.target.value);
 reset.onclick=()=>{lists[state.section]={};refresh();search.focus();};
 for(const button of $$('[data-registry-section]',dialog))button.onclick=()=>{
  if(state.section===button.dataset.registrySection)return;
  active().scroll=scroller.scrollTop;state.section=button.dataset.registrySection;refresh();
 };
 if($('#material-new-link'))$('#material-new-link').onclick=()=>editMaterial(null,attachNodeId);
 stop.onclick=()=>audit?.controller.abort();
 check.onclick=caught(async()=>{
  const materials=inSection(state.section);
  audit={section:state.section,controller:new AbortController(),done:0,total:0};
  stop.hidden=false;rows();
  try{
   if(audit.section==='external'&&DOC.root&&await DOC.root.queryPermission({mode:'read'})!=='granted')await DOC.root.requestPermission({mode:'read'});
   await checkAllMaterials({materials,signal:audit.controller.signal,onProgress:(result,done,total)=>{
    if(currentModal!==context){audit.controller.abort();return;}
    Object.assign(audit,{done,total});rows();
   }});
  }finally{audit=null;if(currentModal===context){stop.hidden=true;rows();}}
 });
 refresh();
}
function editMaterial(id,attachNodeId){
 if(S.readOnly)return;
 const parent=registryReturn();
 const returnToSection=section=>registry(attachNodeId,{...parent,section});
 if(id&&findMaterial(id)?.kind==='cell'){const m=findMaterial(id);inputDialog('Название ссылки на ячейку','Название',m.title,value=>{change(()=>{m.title=value;m.version=(m.version||1)+1;});registry(attachNodeId,parent||{});});currentModal.onDismiss=()=>restoreRegistry(parent);return;}
 const m=id?mat(id):{title:'',kind:'link'};if(!m)return;
 let source=['page','node'].includes(m.kind)?'internal':m.path||m.nativePath||m.asset?'local':m.url?'url':'local',pending=null;
 modal(id?'Изменить источник':'Новый источник',`<div class="stack material-editor"><div class="material-source-choice" role="group" aria-label="Как добавить источник"><button data-source-choice="local">${uiIcon('folder')}<span>Выбрать файл<small>Название, тип и путь — автоматически</small></span></button><button data-source-choice="url">${uiIcon('external')}<span>Добавить ссылку<small>Адрес и ваше название</small></span></button></div><div id="mat-file" class="stack"><div class="row wrap"><button id="mat-file-pick" class="primary">${uiIcon('folder')} Выбрать файл</button>${DOC.root||DOC.files.size?'<button id="mat-file-folder">Из подключённой папки</button>':''}<input id="mat-file-input" type="file" hidden></div><div id="mat-folder" hidden><input id="mat-folder-search" placeholder="Найти файл в папке…"><div id="mat-folder-list" class="folder-files"></div></div><div id="mat-file-info" class="material-file-info" hidden><div id="mat-file-name" class="material-file-name"></div><dl><dt>Тип</dt><dd id="mat-file-kind"></dd><dt>Путь</dt><dd id="mat-file-path"></dd></dl></div><small id="mat-file-help" class="muted">Сначала выберите файл. Его свойства заполнятся автоматически.</small></div><div id="mat-link" class="stack" hidden><div class="row material-link-choice" role="group" aria-label="Куда ведёт ссылка"><button data-link-choice="url">Внешний адрес</button><button data-link-choice="internal">Внутри документа</button></div><div id="mat-external">${field('Адрес ссылки','mat-url',m.url&&!m.url.startsWith('data:')?m.url:'','url')}</div><div id="mat-internal" hidden>${internalSelectorHTML('mat',m)}</div></div><div id="mat-title-wrap" hidden>${field('Название','mat-title',m.title&&!m.title.startsWith('data:')?m.title:'')}</div></div>`,`<button id="mat-save" class="primary">${id?'Сохранить':'Добавить источник'}</button>`,true);
 const dialog=$('.modal');dialog.classList.add('material-editor-dialog');bindInternalSelector('mat',m);currentModal.onDismiss=()=>restoreRegistry(parent);
 const current=()=>dialog.isConnected;
 const describeFile=(item)=>{const labels={doc:'Word',slides:'Презентация',sheet:'Excel',archive:'Архив',file:'Файл'};$('#mat-file-name').innerHTML=fileIcon(item)+`<strong>${esc(item.filename||sourceFileName(item))}</strong>`;$('#mat-file-kind').textContent=labels[fileType(item)]||typeName[item.kind]||'Файл';$('#mat-file-path').textContent=item.nativePath||item.path||'Файл в хранилище';};
 const show=()=>{
  const local=source==='local',ready=!!(pending||id&&(m.path||m.nativePath||m.asset));$('#mat-file').hidden=!local;$('#mat-link').hidden=local;$('#mat-internal').hidden=source!=='internal';$('#mat-external').hidden=source!=='url';$('#mat-title-wrap').hidden=local&&!ready;$('#mat-file-info').hidden=!ready;$('#mat-save').disabled=local&&!ready;
  $$('[data-source-choice]',dialog).forEach(b=>b.setAttribute('aria-pressed',String(local?b.dataset.sourceChoice==='local':b.dataset.sourceChoice==='url')));$$('[data-link-choice]',dialog).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.linkChoice===source)));
 };if(id&&(m.path||m.nativePath||m.asset))describeFile(m);
 const selectFile=(file,path=null,handle=null)=>{if(!current())return;pending={file,path:materialFilePath(file,path),handle};$('#mat-title').value=file.name;describeFile({filename:file.name,path:pending.path,kind:inferKind(file)});$('#mat-folder').hidden=true;$('#mat-file-help').textContent=S.server?'Файл будет загружен при добавлении источника.':path||DOC.files.has(pending.path)?'Путь сохранится автоматически. Файл остаётся в подключённой папке.':'Файл доступен сейчас. Для повторного открытия документа подключите папку с этим файлом.';show();};
 $$('[data-source-choice]',dialog).forEach(b=>b.onclick=()=>{source=b.dataset.sourceChoice;show();if(source==='url')$('#mat-url').focus();});$$('[data-link-choice]',dialog).forEach(b=>b.onclick=()=>{source=b.dataset.linkChoice;show();});
 $('#mat-file-input').onchange=e=>{const file=e.target.files[0];if(file)selectFile(file);};
 $('#mat-file-pick').onclick=caught(async()=>{
  if(nativeAvailable()){const info=await nativeCall('pick',{documentPath:DOC.nativePath||''});if(info.cancelled||!current())return;pending={native:info};$('#mat-title').value=info.filename;describeFile({...info,kind:inferMaterialKind(info.filename)});$('#mat-file-path').textContent=info.nativePath;$('#mat-file-help').textContent='Будет сохранён путь к оригиналу. Файл остаётся на своём месте.';show();return;}
  if(window.showOpenFilePicker&&window.isSecureContext){try{const [handle]=await showOpenFilePicker({multiple:false,startIn:DOC.root||DOC.handle||'documents'});const file=await handle.getFile(),parts=DOC.root?.resolve?await DOC.root.resolve(handle):null;selectFile(file,parts?.join('/'),handle);return;}catch(e){if(e.name==='AbortError')return;if(!['SecurityError','NotAllowedError'].includes(e.name))throw e;}}
  if(current())$('#mat-file-input').click();
 });
 if($('#mat-file-folder'))$('#mat-file-folder').onclick=caught(async()=>{
  if(DOC.root&&await DOC.root.queryPermission({mode:'read'})!=='granted'&&await DOC.root.requestPermission({mode:'read'})!=='granted')throw Error('Доступ к папке не предоставлен');
  const list=DOC.root?await folderEntries(DOC.root):[...DOC.files].map(([path,file])=>({path,file}));if(!current())return;
  const draw=(q='')=>{const filtered=list.map((item,index)=>({...item,index})).filter(item=>item.path.toLowerCase().includes(q.toLowerCase()));$('#mat-folder-list').innerHTML=filtered.slice(0,800).map(item=>`<button class="folder-file" data-mat-file="${item.index}">${fileIcon({path:item.path})}<span>${esc(item.path)}</span></button>`).join('')||'<p class="muted">Файлы не найдены.</p>';if(filtered.length>800)$('#mat-folder-list').insertAdjacentHTML('beforeend','<p class="muted">Показаны первые 800. Уточните поиск.</p>');$$('[data-mat-file]',dialog).forEach(b=>b.onclick=caught(async()=>{const item=list[Number(b.dataset.matFile)];selectFile(item.file||await item.handle.getFile(),item.path);}));};$('#mat-folder').hidden=false;$('#mat-folder-search').oninput=e=>draw(e.target.value);draw();$('#mat-folder-search').focus();
 });
 show();
 $('#mat-save').onclick=caught(async()=>{
  const title=$('#mat-title').value.trim();
  if(source==='local'&&pending){const save=$('#mat-save');save.disabled=true;try{
   if(pending.native){const info=pending.native,mid=id||C.uid('material'),item={id:mid,title:title||info.filename,kind:inferMaterialKind(info.filename),path:info.path,filename:info.filename,size:info.size,mime:info.mime,nativePath:info.nativePath,nativeOpenURL:info.openURL||location.origin+'/open-original?path='+encodeURIComponent(info.nativePath)+'&key='+encodeURIComponent(info.openKey),version:(m.version||0)+1};change(()=>{const index=S.project.materials.findIndex(m=>m.id===mid);if(index<0)S.project.materials.push(item);else S.project.materials[index]=item;if(attachNodeId){const node=page().nodes.find(n=>n.id===attachNodeId);if(node)node.materials=[...new Set([...node.materials,mid])];}});S.materialChecks.delete(mid);DOC.sessionFiles.delete(mid);DOC.sourceHandles?.delete(mid);for(const key of [mid,mid+':preview']){if(DOC.urls.has(key))URL.revokeObjectURL(DOC.urls.get(key));DOC.urls.delete(key);}}
   else await uploadFile(pending.file,id,pending.path,{title:title||pending.file.name,attachNodeId,handle:pending.handle});
  }catch(e){if(current())save.disabled=false;throw e;}if(current()){closeModal();returnToSection('external');renderScene();}return;}
  let data,preserve=false;
  if(source==='local'){if(!id||!(m.path||m.nativePath||m.asset))return;data={...m,title:title||sourceFileName(m)};preserve=true;}
  else if(source==='internal'){data=internalSelection('mat');if(title)data.title=title;}
  else{const url=httpURL($('#mat-url').value.trim());if(!url)return toast('Нужен HTTP / HTTPS-адрес');if(!title)return toast('Введите название');preserve=!!id&&url===httpURL(m.url);data=preserve?{...m,title}:{title,url,kind:inferMaterialKind(url)};}
  const mid=id||C.uid('m');closeModal();change(()=>{const target=id?m:{id:mid};S.materialChecks.delete(mid);if(!preserve){DOC.sourceHandles?.delete(mid);for(const key of ['path','url','target','asset','filename','mime','size','nativePath','nativeOpenURL','previewNativePath','previewAsset','previewPath','previewURL','previewMaterial','startAt','embed'])delete target[key];DOC.sessionFiles.delete(mid);DOC.sessionFiles.delete(mid+':preview');for(const key of [mid,mid+':preview']){if(DOC.urls.has(key))URL.revokeObjectURL(DOC.urls.get(key));DOC.urls.delete(key);}}Object.assign(target,data,{id:mid,version:(m.version||0)+1});if(!id)S.project.materials.push(target);if(attachNodeId){const n=page().nodes.find(n=>n.id===attachNodeId);if(n)n.materials=[...new Set([...n.materials,mid])];}});returnToSection(resourceSection(data));
 });
}

function v5ShowNodeMaterials(n,kind){
 const ms=[...new Set(n.materials||[])].map(mat).filter(m=>m&&(!kind||m.kind===kind));
 modal('Материалы — '+n.title,`<div class="stack material-list">${ms.map(m=>`<button data-view-material="${esc(m.id)}"><span class="material-type-icon">${sign(m.kind)}</span><span><strong>${esc(m.title)}</strong><small>${esc(typeName[m.kind]||m.kind)}${m.kind==='page'?' · откроется подтверждение перехода':''}</small></span><span class="spacer"></span><span>›</span></button>`).join('')||'<p>Материалов этого типа нет.</p>'}</div>`,'',true);
 $$('[data-view-material]').forEach(b=>b.onclick=caught(()=>openMaterial(b.dataset.viewMaterial)));
}
async function verifiedPDFPreview(source,current){
 const url=new URL(source,location.href);
 const invalid=()=>Error('Для встроенного предпросмотра нужен PDF-файл');
 if(url.protocol==='file:'){
  if(!/\.pdf$/i.test(decodeURIComponent(url.pathname)))throw invalid();
  return desktopAvailable()?nativeCall('verify-pdf',{url:url.href}):{url:url.href};
 }
 if(window.STUDIO_NATIVE&&url.origin===location.origin&&url.pathname==='/native/content'){
  url.searchParams.set('pdf','1');
  const check=await fetch(url,{headers:{Range:'bytes=0-0'},signal:AbortSignal.timeout(10000)});
  await check.body?.cancel();
  if(!check.ok||check.headers.get('Content-Type')!=='application/pdf')throw invalid();
  return {url:url.pathname+url.search};
 }
 if(!['blob:','http:','https:'].includes(url.protocol)&&!/^data:application\/pdf[;,]/i.test(url.href))throw invalid();
 const response=await fetch(url.href,{referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000)});
 if(!response.ok||!response.body)throw Error('Не удалось получить PDF для предпросмотра');
 const reader=response.body.getReader(),parts=[],headerLength=1024,maxBytes=128*1024*1024;
 let size=0,checked=false;
 try{
  while(current()){
   const {done,value}=await reader.read();
   if(!done){size+=value.byteLength;parts.push(value);}
   if(!checked&&(done||size>=headerLength)){
    const header=await new Blob(parts).slice(0,headerLength).text();
    if(!/^[ \t\r\n]*%PDF-[0-9]\.[0-9]/.test(header))throw invalid();
    if(url.protocol==='blob:'&&response.headers.get('Content-Type')==='application/pdf')return {url:url.href};
    checked=true;
   }
   if(size>maxBytes)throw Error('PDF превышает 128 МБ. Откройте оригинал отдельно.');
   if(done){
    const pdf=new Blob(parts,{type:'application/pdf'});
    const address=URL.createObjectURL(pdf);
    return {url:address,dispose:()=>URL.revokeObjectURL(address)};
   }
  }
 }finally{await reader.cancel().catch(()=>{});}
 return null;
}
async function v5OpenMaterial(id,sizeKey,parent,current){
 const m=mat(id);if(!m)return toast('Материал не найден');
 if(m.kind==='page'||m.url?.startsWith('data:page/id,')){
  const pid=(m.url||'').split(',')[1],index=S.project.pages.findIndex(p=>p.id===pid),same=index===S.pageIndex;
  modal('Переход на страницу',`<p class="material-long-title">${esc(m.title)}</p><div class="notice">Это внутренняя ссылка, а не файл. ${index<0?'Связанная страница отсутствует.':same?'Вы уже на этой странице. Камера не перемещалась.':'Страница: '+esc(S.project.pages[index].title)}</div>`,index>=0&&!same?'<button id="go-material-page" class="primary">Перейти на страницу</button>':'',true);
  if($('#go-material-page'))$('#go-material-page').onclick=()=>{closeModal();switchPage(index);S.selected.clear();render();fit();};return;
 }
 let url='',preview='',error='',previewError='';try{url=await resolveMaterial(m);}catch(e){if(e.name==='AbortError')return;error=e.message;}
 if(!current())return;
 try{if(m.previewMaterial)preview=await resolveMaterial(mat(m.previewMaterial));else if(m.previewPath||m.previewNativePath||m.previewURL||m.previewAsset)preview=await resolveMaterial(m,true);}catch(e){if(e.name==='AbortError')return;previewError=e.message;}
 if(!current())return;
 const info=`<p class="material-long-title">${fileIcon(m)} <strong>${esc(m.filename||m.title)}</strong></p><p class="material-path muted">${esc(locationText(m))} · ${esc(typeName[m.kind]||m.kind)}</p>`;
 let content=info,visual=false,pdfFrame,externalPreview='';
 if(!url&&!preview)content+=`<div class="notice warn">${esc(error||previewError||'Браузер ещё не имеет доступа к папке материалов. Укажите корневую папку, в которой лежит HTML документа.')}<div class="row wrap"><button id="viewer-bind-folder">Подключить папку</button>${S.readOnly?'':'<button id="viewer-edit-path">Исправить путь</button>'}</div></div>`;
 else if(url&&m.kind==='video'){
  visual=true;content=`<video controls preload="metadata" playsinline src="${esc(url)}"></video><p id="media-error" class="notice warn" hidden></p>`;
 }else if(url&&m.kind==='audio')content+=`<audio controls src="${esc(url)}"></audio>`;
 else if(url&&m.kind==='image'){
  visual=true;content=`<img class="viewer-img" alt="${esc(m.title)}" src="${esc(url)}">`;
 }else if(m.kind==='pdf'||preview){
  try{pdfFrame=await verifiedPDFPreview(preview||url,current);}
  catch(e){content+=`<div class="notice warn">${esc(e.message)}</div>`;externalPreview=preview!==url?httpURL(preview):'';}
  if(!current()){pdfFrame?.dispose?.();return;}
  if(pdfFrame){visual=true;content=`<iframe title="${esc(m.title)}" referrerpolicy="no-referrer" src="${esc(pdfFrame.url)}"></iframe>`;}
 }else if(m.kind==='link'&&m.embed){
  visual=true;content=`<iframe title="${esc(m.title)}" sandbox="allow-scripts allow-forms allow-popups" referrerpolicy="no-referrer" src="${esc(url)}"></iframe>`;
 }
 else if(m.kind==='document')content+='<div class="notice"><h3>Исходный документ</h3><p>Word и презентация остаются в своей папке. Для просмотра здесь укажите в реестре путь к PDF-превью. Без превью исходник можно открыть отдельно.</p></div>';
 else content+='<div class="notice">Внешняя ссылка. Откройте её отдельной кнопкой ниже. Камера схемы остаётся на месте.</div>';
 if(error&&preview)content+=`<div class="notice warn">Оригинал недоступен: ${esc(error)}. Показано PDF-превью.</div>`;if(previewError)content+=`<div class="notice warn">Превью недоступно: ${esc(previewError)}</div>`;
 const external=(url?`<a class="button-link" href="${esc(url)}" data-material-action="external" data-material-id="${esc(m.id)}">Открыть отдельно</a>`:'')+
  (externalPreview?`<a class="button-link" href="${esc(externalPreview)}" target="_blank" rel="noopener noreferrer">Открыть PDF отдельно</a>`:'');
 const back='<button type="button" id="back-registry">К материалам</button>';
 if(visual)materialPreviewDialog(m.title,content,back+external,sizeKey);
 else modal(m.title,content,external+'<span class="spacer"></span>'+back,false,sizeKey);
 const viewer=currentModal;
 viewer.onDispose=pdfFrame?.dispose;
 if(parent)viewer.onDismiss=()=>restoreRegistry(parent);
 $('#back-registry').onclick=()=>parent?dismissModal():registry();
 if($('#viewer-bind-folder'))$('#viewer-bind-folder').onclick=caught(async()=>{if(await bindFolder()&&currentModal===viewer)await openMaterial(id,parent);});
 if($('#viewer-edit-path'))$('#viewer-edit-path').onclick=()=>editMaterial(id);
 const video=$('video',$('.modal'));if(video){video.onloadedmetadata=()=>{if(m.startAt)video.currentTime=Math.min(m.startAt,Number.isFinite(video.duration)?Math.max(0,video.duration-.1):m.startAt);};video.onerror=()=>{const message=$('#media-error',video.parentElement);message.textContent='Не удалось воспроизвести видео. Проверьте доступ к файлу или откройте его отдельно.';message.hidden=false;};}
}
function bulkRelink(){
 modal('Перепривязка путей и адресов',`<div class="stack">${field('Старое начало пути / адреса','relink-old','')}${field('Новое начало пути / адреса','relink-new','')}<p class="muted">Меняются только исходные адреса материалов, не ID и не сами файлы. Поддерживаются относительные пути и HTTP / HTTPS.</p><button id="relink-preview">Показать изменения</button><div id="relink-preview-list"></div></div>`,`<button id="relink-apply" class="primary" disabled>Применить</button>`,true);
 let changes=[];const reset=()=>{changes=[];$('#relink-apply').disabled=true;$('#relink-preview-list').textContent='';};$('#relink-old').oninput=reset;$('#relink-new').oninput=reset;
 $('#relink-preview').onclick=()=>{const from=$('#relink-old').value.trim().replace(/\\/g,'/'),to=$('#relink-new').value.trim().replace(/\\/g,'/');if(!from||!to)return toast('Задайте оба начала адреса');
  changes=S.project.materials.filter(m=>m.kind!=='page'&&(m.path||m.url||'').startsWith(from)).map(m=>({id:m.id,title:m.title,before:m.path||m.url,after:to+(m.path||m.url).slice(from.length)}));
  if(changes.some(c=>!validRelative(c.after)&&!httpURL(c.after)))return toast('Получился некорректный путь или адрес');
  $('#relink-preview-list').innerHTML=`<strong>Материалов: ${changes.length}</strong>`+changes.map(c=>`<div class="relink-item"><b>${esc(c.title)}</b><del>${esc(c.before)}</del><span>${esc(c.after)}</span></div>`).join('');$('#relink-apply').disabled=!changes.length;
 };
 $('#relink-apply').onclick=()=>{change(()=>{for(const c of changes){const m=mat(c.id);delete m.path;delete m.url;if(httpURL(c.after))m.url=httpURL(c.after);else m.path=c.after;m.version=(m.version||1)+1;DOC.sessionFiles.delete(m.id);if(DOC.urls.has(m.id))URL.revokeObjectURL(DOC.urls.get(m.id));DOC.urls.delete(m.id);}});registry();toast('Перепривязано материалов: '+changes.length);};
}
function tableEditor(node){
 if(S.readOnly||node.editLocked)return;let t=C.clone(node.table),a={r:0,c:0},b={r:0,c:0},history=[],future=[],editingCell=null,inlineRange=null;
 const rememberRange=()=>{const sel=window.getSelection();if(!sel?.rangeCount)return;const r=sel.getRangeAt(0),host=r.commonAncestorContainer.nodeType===1?r.commonAncestorContainer:r.commonAncestorContainer.parentElement;if(host.closest?.('#table-grid [data-cell]'))inlineRange=r.cloneRange();};
 document.addEventListener('selectionchange',rememberRange);const observer=new MutationObserver(()=>{if(!$('#table-grid')){document.removeEventListener('selectionchange',rememberRange);observer.disconnect();}});observer.observe($('#modal-root'),{childList:true});
 const remember=()=>{history.push(C.clone(t));if(history.length>80)history.shift();future=[];};
 const footer='<span id="cell-selection-caption" class="muted"></span><span class="spacer"></span><button id="table-save" class="primary">Применить</button>';
 const formats=[['bold','Ж','Полужирный'],['italic','К','Курсив'],['underline','Ч','Подчёркнутый'],['strike','З','Зачёркнутый']];
 const cellCommands=[['merge-cells','merge','Объединить ячейки'],['split-cell','split','Разъединить ячейку'],['row-before','rowBefore','Строка выше'],['add-row','rowAfter','Строка ниже'],['remove-row','rowRemove','Удалить строку'],['col-before','colBefore','Столбец слева'],['add-col','colAfter','Столбец справа'],['remove-col','colRemove','Удалить столбец']];
 modal('Таблица — '+node.title,`<div class="table-ribbon" role="toolbar" aria-label="Редактирование таблицы">
 <div class="ribbon-group" role="group" aria-label="История"><button id="table-undo" class="ribbon-icon" title="Отменить · Ctrl+Z">${uiIcon('undo')}</button><button id="table-redo" class="ribbon-icon" title="Повторить · Ctrl+Y">${uiIcon('redo')}</button></div>
 <div class="ribbon-group table-text-group" role="group" aria-label="Оформление"><details class="ribbon-menu table-styles-menu"><summary>${uiIcon('painter')} Стили</summary><div class="ribbon-popup">${presetHTML(true)}</div></details>
 ${formats.map(([key,glyph,title])=>`<button type="button" id="cell-${key}" class="ribbon-icon text-format-${key}" data-cell-format="${key}" title="${title}" aria-label="${title}">${glyph}</button>`).join('')}
 <input id="cell-text-color" type="color" title="Цвет текста" aria-label="Цвет текста" class="cell-text-color"><input id="cell-color" type="color" title="Заливка ячеек" aria-label="Заливка ячеек"><input id="cell-font-size" type="number" min="9" max="96" title="Размер шрифта, px" aria-label="Размер шрифта, px">
 ${['left','center','right'].map((v,i)=>`<button class="ribbon-icon" data-cell-align="${v}" title="${['По левому краю','По центру','По правому краю'][i]}">${uiIcon('align'+v)}</button>`).join('')}</div>
 <div class="ribbon-group" role="group" aria-label="Вставка"><button id="cell-symbol" type="button">${uiIcon('symbol')} Вставить символ</button><button id="cell-links-toggle" title="Вставить ссылку в текст или прикрепить к ячейке">${uiIcon('chain')} Ссылка</button></div>
 <div class="ribbon-group" role="group" aria-label="Ячейки, строки и столбцы">${cellCommands.map(([id,icon,title])=>`<button id="${id}" class="ribbon-icon" title="${title}" aria-label="${title}">${uiIcon(icon)}</button>`).join('')}</div>
 <div class="ribbon-group" role="group" aria-label="Размеры"><label class="ribbon-dimension" title="Ширина столбца на схеме">${uiIcon('colWidth')}<input id="col-width" type="number" min="32" max="4000" aria-label="Ширина столбца, px"></label><label class="ribbon-dimension" title="Высота строки на схеме; 0 — по тексту">${uiIcon('rowHeight')}<input id="row-height" type="number" min="0" max="6000" aria-label="Высота строки, px"></label><button id="auto-row-height" class="ribbon-icon" title="Высота по тексту">${uiIcon('fit')}</button></div>
 <div class="ribbon-group" role="group" aria-label="Настройки таблицы"><details class="ribbon-menu" id="row-class-menu"><summary>${uiIcon('rowBefore')} Заголовки и классы</summary><div class="ribbon-popup"><label class="field">Роль выбранных строк<select id="editor-row-role"><option value="" disabled>Разные роли</option><option value="header">Заголовок</option><option value="data">Данные</option></select></label><label class="field">Группировать классы<select id="editor-class-axis"><option value="row">По строкам</option><option value="col">По столбцам</option></select></label><label class="field">Доступные классы<select id="editor-row-classes"></select></label><label class="field"><span id="editor-class-label"></span><input id="editor-row-class" maxlength="80" placeholder="Без класса"></label><button id="editor-class-apply">Назначить</button><button id="editor-class-clear">Снять класс</button></div></details>
 <details class="ribbon-menu" id="table-options-menu"><summary>${uiIcon('settings')} Таблица</summary><div class="ribbon-popup table-options">${behaviorOption('editor-auto-size','Авторазмер',t.autoSize,'Подбирать высоту строк по содержимому')}<label class="field">Перенос слов<select id="editor-word-wrap"><option value="words" ${t.wordWrap!=='hyphenate'?'selected':''}>Только целые слова</option><option value="hyphenate" ${t.wordWrap==='hyphenate'?'selected':''}>Русские переносы</option></select></label><button id="editor-row-collapse" type="button">${uiIcon('collapse')} Сворачивание продолжения строки</button><button id="cell-link-target" type="button">${uiIcon('target')} Создать ссылку на ячейку</button></div></details></div>
 </div>
 <div id="cell-link-editor" class="table-link-popover" hidden></div><div class="table-editor-wrap" id="table-grid"></div>`,footer,false,'table-editor');
 currentModal.kind='table';const dialog=$('.modal');dialog.classList.add('table-dialog');
 const header=$('.modal-head',dialog);
 $('h2',header).outerHTML=`<label class="table-name-field"><span>Таблица</span><input id="editor-table-name" type="text" aria-label="Название таблицы" value="${esc(node.title)}"></label>`;
 const titleInput=$('#editor-table-name'),ribbon=$('.table-ribbon',dialog);
 const oneLineWidth=$$('.ribbon-group',ribbon).reduce((sum,g)=>sum+g.getBoundingClientRect().width,0)+5*4+33;
 dialog.style.setProperty('--table-dialog-width',Math.ceil(Math.max(oneLineWidth,t.widths.reduce((sum,w)=>sum+w,0)+67))+'px');
 const fullscreen=document.createElement('button');fullscreen.id='table-fullscreen';fullscreen.className='icon ghost';fullscreen.title='На весь экран';fullscreen.setAttribute('aria-label','На весь экран');fullscreen.innerHTML=uiIcon('fullscreen');$('.modal-head [data-close]').before(fullscreen);
 const setFullscreen=enabled=>{dialog.closest('.modal-overlay').classList.toggle('table-fullscreen',enabled);fullscreen.innerHTML=uiIcon(enabled?'fullscreenExit':'fullscreen');fullscreen.title=enabled?'Вернуть размер окна':'На весь экран';fullscreen.setAttribute('aria-label',fullscreen.title);if(!enabled&&dialog.classList.contains('modal-floating')){const box=dialog.getBoundingClientRect();positionDialog(dialog,box.left,box.top);}sync();draw();};
 fullscreen.onclick=()=>setFullscreen(!dialog.closest('.modal-overlay').classList.contains('table-fullscreen'));
 currentModal.dismissTransientUI=()=>{if(!$('#cell-link-editor').hidden){$('#cell-link-editor').hidden=true;return true;}const menus=$$('.ribbon-menu[open]');if(menus.length){menus.forEach(m=>m.open=false);return true;}if(dialog.closest('.modal-overlay').classList.contains('table-fullscreen')){setFullscreen(false);return true;}return false;};
 for(const menu of $$('.ribbon-menu'))menu.addEventListener('toggle',()=>{
  if(!menu.open)return;
  for(const other of $$('.ribbon-menu'))if(other!==menu)other.open=false;
  $('#cell-link-editor').hidden=true;
  const popup=$('.ribbon-popup',menu);popup.style.translate='';
  const box=popup.getBoundingClientRect(),dx=Math.max(0,8-box.left)-Math.max(0,box.right-innerWidth+8);
  if(dx)popup.style.translate=dx+'px 0';
 });
 let linkMode=null,linkSource='registry';

 function clamp(){a.r=Math.max(0,Math.min(a.r,t.cells.length-1));a.c=Math.max(0,Math.min(a.c,t.cells[0].length-1));b.r=Math.max(0,Math.min(b.r,t.cells.length-1));b.c=Math.max(0,Math.min(b.c,t.cells[0].length-1));}
 function selectedTrackIds(axis){
  const q=C.normalizedRange(a,b);
  return axis==='col'?t.colIds.slice(q.c0,q.c1+1):t.rowIds.slice(q.r0,q.r1+1);
 }
 function classForTrack(axis,index){
  const {ids,classKey}=C.tableTracks(t,axis),classes=t[classKey]||{};
  return Object.hasOwn(classes,ids[index])?classes[ids[index]]:'';
 }
 function trackMarker(axis,index){
  const header=C.tableHeaderIds(t,axis).has(C.tableTracks(t,axis).ids[index]),name=classForTrack(axis,index);
  return header?'data-header-track title="Заголовок"':name?'data-classified title="'+esc(name)+'"':'';
 }
 function sync(){for(const el of $$('[data-cell]')){const [r,c]=el.dataset.cell.split(',').map(Number),cell=t.cells[r]?.[c];if(cell){cell.text=editorText(el);cell.html=cleanHTML(el.innerHTML);}}}
 function selection(){clamp();const q=C.normalizedRange(a,b);$$('[data-cell]').forEach(el=>{const [r,c]=el.dataset.cell.split(',').map(Number);el.parentElement.classList.toggle('cell-selected',r>=q.r0&&r<=q.r1&&c>=q.c0&&c<=q.c1);});$('#col-width').value=Math.round(t.widths[a.c]);$('#row-height').value=Math.round(t.heights[a.r]||0);$('#cell-selection-caption').textContent=`Строки ${q.r0+1}–${q.r1+1} · столбцы ${q.c0+1}–${q.c1+1}`;$('#table-undo').disabled=!history.length;$('#table-redo').disabled=!future.length;if($('#editor-auto-size'))$('#editor-auto-size').checked=!!t.autoSize;if($('#editor-word-wrap'))$('#editor-word-wrap').value=t.wordWrap||'words';const cell=t.cells[a.r]?.[a.c];for(const bt of $$('[data-editor-preset]'))bt.onclick=()=>operate(()=>{const theme=C.THEMES.find(t=>t.id===bt.dataset.editorPreset);mapSelection(c=>Object.assign(c,{fill:theme.fill,color:theme.color,stroke:theme.stroke}));});
 for(const bt of $$('[data-cell-align]')){const active=(cell?.align||'left')===bt.dataset.cellAlign;bt.classList.toggle('active',active);bt.setAttribute('aria-pressed',active);}
 for(const bt of $$('[data-cell-format]'))bt.setAttribute('aria-pressed',String(!!cell?.[bt.dataset.cellFormat]));
 $('#cell-font-size').value=cell?.fontSize||node.fontSize||13;
 $('#cell-color').value=/^#[0-9a-f]{6}$/i.test(cell?.fill||'')?cell.fill:'#ffffff';
 $('#cell-text-color').value=/^#[0-9a-f]{6}$/i.test(cell?.color||'')?cell.color:'#18283f';
 const rowFold=!!t.rowBehavior?.[t.rowIds[a.r]]?.collapsible;$('#editor-row-collapse').classList.toggle('active',rowFold);$('#editor-row-collapse').setAttribute('aria-pressed',String(rowFold));
 currentModal.pendingMaterials=t._pendingMaterials||[];
 const rowIds=selectedTrackIds('row'),headers=C.tableHeaderIds(t),headerCount=rowIds.filter(id=>headers.has(id)).length;
 $('#editor-row-role').value=headerCount===rowIds.length?'header':headerCount?'':'data';
 const axis=t.classAxis||'row',headings=C.tableHeaderIds(t,axis),ids=selectedTrackIds(axis).filter(id=>!headings.has(id));
 $('#editor-class-axis').value=axis;
 $('#editor-class-label').textContent=axis==='col'?'Класс выбранных столбцов':'Класс выбранных строк данных';
 for(const control of ['#editor-row-class','#editor-row-classes','#editor-class-apply','#editor-class-clear'])$(control).disabled=!ids.length;
 const classes=t[C.tableTracks(t,axis).classKey]||{};
 const selectedClasses=new Set(ids.map(id=>Object.hasOwn(classes,id)?classes[id]:''));
 const commonClass=selectedClasses.size===1?[...selectedClasses][0]:'';
 $('#editor-row-class').value=commonClass;
 $('#editor-row-class').placeholder=selectedClasses.size>1?'Разные классы':'Без класса';
 $('#editor-row-classes').innerHTML=tableClassOptions(t,axis);$('#editor-row-classes').value=commonClass;
 }
 function mapSelection(fn){const q=C.normalizedRange(a,b);for(let r=q.r0;r<=q.r1;r++)for(let c=q.c0;c<=q.c1;c++)if(t.cells[r]?.[c])fn(t.cells[r][c]);}
 function operate(fn){sync();const before=C.clone(t);remember();try{fn();C.validateTable(t);clamp();draw();}catch(e){t=before;history.pop();toast(e.message,6500);draw();}}
 function localUndo(){sync();editingCell=null;if(history.length){future.push(C.clone(t));t=history.pop();draw();}}
 function localRedo(){editingCell=null;if(future.length){history.push(C.clone(t));t=future.pop();draw();}}
 currentModal.undo=localUndo;currentModal.redo=localRedo;
 function draw(){
  clamp();const layout=editorLayout(),met=layout.met,sum=layout.sum,workingWidths=layout.widths;
  $('#table-grid').innerHTML=`<table lang="ru" class="table-editor wrap-${t.wordWrap||'words'}" style="width:${sum+40}px;min-width:0;font-size:${node.fontSize||13}px"><colgroup><col style="width:40px">${workingWidths.map(w=>`<col style="width:${w}px">`).join('')}</colgroup><thead><tr><th class="axis-corner"></th>${t.widths.map((w,c)=>`<th><button class="column-index" data-column-index="${c}" ${trackMarker('col',c)}>${c+1}<small>${Math.round(w)} px</small></button><span class="col-grip" data-col-grip="${c}" title="Изменить ширину столбца"></span></th>`).join('')}</tr></thead><tbody>${t.cells.map((row,r)=>`<tr data-editor-row="${r}" style="height:${met.heights[r]}px"><th class="row-header"><button class="row-index" data-row-index="${r}" ${trackMarker('row',r)}>${r+1}</button><span class="row-grip" data-row-grip="${r}" title="Изменить высоту строки"></span></th>${row.map((c,col)=>!c?'':`<td rowspan="${c.rowspan||1}" colspan="${c.colspan||1}" style="padding:0;background-color:${esc(c.fill&&c.fill!=='transparent'?c.fill:node.fill||'#fff')};color:${esc(c.color||node.color||'#18283f')};border-color:${esc(c.stroke||'#cbd3e1')};font-size:${c.fontSize||node.fontSize||13}px;font-style:${c.italic?'italic':'normal'};font-weight:${c.bold?'700':'400'};text-align:${esc(c.align||'left')}"><div contenteditable="true" role="textbox" spellcheck="false" data-cell="${r},${col}" style="height:${editorCellLayout(c,r,met.heights).text}px" class="editable-cell">${c.html?cleanHTML(c.html):esc(c.text)}</div>${editorLinksHTML(c,editorCellLayout(c,r,met.heights).links)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  sizeEditorSurface(met);selection();
  $$('[data-cell]').forEach(el=>{
   el.onpointerdown=e=>{const [r,c]=el.dataset.cell.split(',').map(Number);if(e.shiftKey){e.preventDefault();b={r,c};}else{a={r,c};b={r,c};}selection();};
   el.onfocus=()=>editingCell=null;
   el.onbeforeinput=()=>{if(editingCell!==el.dataset.cell){remember();editingCell=el.dataset.cell;}};
   el.oninput=()=>{const [r,c]=el.dataset.cell.split(',').map(Number);t.cells[r][c].text=editorText(el);t.cells[r][c].html=cleanHTML(el.innerHTML);$('#table-undo').disabled=!history.length;refreshMetrics();};
   el.onblur=()=>{sync();editingCell=null;};
   el.onpaste=e=>{const raw=e.clipboardData.getData('text/plain');if(!raw.includes('\t'))return;e.preventDefault();const [r0,c0]=el.dataset.cell.split(',').map(Number),values=raw.replace(/\r/g,'').replace(/\n$/,'').split('\n').map(l=>l.split('\t'));operate(()=>{
    while(t.cells.length<r0+values.length)t=C.tableAxis(t,'row',t.cells.length);
    while(t.cells[0].length<c0+Math.max(...values.map(r=>r.length)))t=C.tableAxis(t,'col',t.cells[0].length);
    values.forEach((row,r)=>row.forEach((text,c)=>{const cell=t.cells[r0+r][c0+c];if(!cell||(cell.rowspan||1)>1||(cell.colspan||1)>1)throw Error('Вставка пересекает объединение. Сначала разъедините ячейки.');cell.text=text;cell.html='';}));
   });};
  });
  $$('[data-column-index]').forEach(el=>el.onclick=e=>{const c=+el.dataset.columnIndex;a={r:0,c:e.shiftKey?a.c:c};b={r:t.cells.length-1,c};selection();});
  $$('[data-row-index]').forEach(el=>el.onclick=e=>{const r=+el.dataset.rowIndex;a={r:e.shiftKey?a.r:r,c:0};b={r,c:t.cells[0].length-1};selection();});
  $$('[data-col-grip]').forEach(el=>el.onpointerdown=e=>{e.preventDefault();sync();remember();const c=+el.dataset.colGrip,width=t.widths[c],x=e.clientX;startDrag(e,ev=>{t.widths[c]=Math.max(32,Math.min(4000,width+ev.clientX-x));draw();},()=>{selection();});});
  $$('[data-row-grip]').forEach(el=>el.onpointerdown=e=>{e.preventDefault();sync();remember();const r=+el.dataset.rowGrip,height=met.heights[r],y=e.clientY;startDrag(e,ev=>{t.autoSize=false;t.heights[r]=Math.max(24,Math.min(6000,height+ev.clientY-y));draw();},()=>{selection();});});
 }
 $('#cell-link-target').onclick=()=>{const target={pageId:page().id,nodeId:node.id,rowId:t.rowIds[a.r],colId:t.colIds[a.c]},title=node.title+' · '+(a.r+1)+':'+(a.c+1);operate(()=>{if(![...S.project.materials,...(t._pendingMaterials||[])].some(m=>m.kind==='cell'&&JSON.stringify(m.target)===JSON.stringify(target)))t._pendingMaterials=[...(t._pendingMaterials||[]),{id:C.uid('m'),title,kind:'cell',target,version:1}];});for(const menu of $$('.ribbon-menu'))menu.open=false;toast('Ссылка на ячейку появится в реестре после «Применить».');};
 $('#merge-cells').onclick=()=>operate(()=>t=C.mergeTable(t,a,b));$('#split-cell').onclick=()=>operate(()=>t=C.splitTable(t,a.r,a.c));
 $('#table-undo').onclick=localUndo;$('#table-redo').onclick=localRedo;
 $('#row-before').onclick=()=>operate(()=>{t=C.tableAxis(t,'row',a.r);a.r++;b.r++;});$('#add-row').onclick=()=>operate(()=>t=C.tableAxis(t,'row',b.r+1));
 $('#col-before').onclick=()=>operate(()=>{t=C.tableAxis(t,'col',a.c);a.c++;b.c++;});$('#add-col').onclick=()=>operate(()=>t=C.tableAxis(t,'col',b.c+1));
 $('#remove-row').onclick=()=>operate(()=>t=C.tableAxis(t,'row',a.r,true));$('#remove-col').onclick=()=>operate(()=>t=C.tableAxis(t,'col',a.c,true));
 $('#col-width').onchange=e=>{const v=Math.max(32,Math.min(4000,Number(e.target.value)||170));operate(()=>{const q=C.normalizedRange(a,b);for(let c=q.c0;c<=q.c1;c++)t.widths[c]=v;});};
 $('#row-height').onchange=e=>{const v=Math.max(0,Math.min(6000,Number(e.target.value)||0));operate(()=>{const q=C.normalizedRange(a,b);t.autoSize=false;for(let r=q.r0;r<=q.r1;r++)t.heights[r]=v?Math.max(24,v):0;});};
 $('#auto-row-height').onclick=()=>operate(()=>{const q=C.normalizedRange(a,b);for(let r=q.r0;r<=q.r1;r++)t.heights[r]=0;});
 function assignClass(name){
  const axis=t.classAxis||'row';
  operate(()=>C.setTableRowClass(t,selectedTrackIds(axis),name,axis));
  $('#row-class-menu').open=false;
 }
 $('#editor-row-role').onchange=e=>{const header=e.target.value==='header';operate(()=>C.setTableHeaders(t,selectedTrackIds('row'),header));};
 $('#editor-class-axis').onchange=e=>{const axis=e.target.value;operate(()=>{if(axis==='col')t.classAxis=axis;else delete t.classAxis;});};
 $('#editor-row-classes').onchange=e=>{if(e.target.value)$('#editor-row-class').value=e.target.value;};
 $('#table-grid').oncontextmenu=e=>{
  const cell=e.target.closest('tr[data-editor-row]');if(!cell)return;
  e.preventDefault();const r=+cell.dataset.editorRow,q=C.normalizedRange(a,b);
  if(r<q.r0||r>q.r1){a={r,c:0};b={r,c:t.widths.length-1};selection();}
  const ids=selectedTrackIds('row'),headers=C.tableHeaderIds(t),allHeaders=ids.every(id=>headers.has(id)),axis=t.classAxis||'row',axisHeaders=C.tableHeaderIds(t,axis);
  const target=e.target.closest('[data-cell]'),point={x:e.clientX,y:e.clientY},insert=target&&captureSymbolInsertion(target);
  const menu=openCanvasMenu('table-editor-context',contextCommand(allHeaders?'Сделать строками данных':'Сделать заголовком','rowBefore','id="editor-context-role"')+
   (selectedTrackIds(axis).some(id=>!axisHeaders.has(id))?contextCommand('Назначить класс…','settings','id="editor-context-class"'):'')+
   (insert?contextCommand('Вставить символ…','symbol','id="editor-context-symbol"'):''),point.x,point.y);
  $('#editor-context-role',menu).onclick=()=>{closeCanvasMenu();operate(()=>C.setTableHeaders(t,ids,!allHeaders));};
  const assign=$('#editor-context-class',menu);
  if(assign)assign.onclick=()=>{closeCanvasMenu();$('#row-class-menu').open=true;$('#editor-row-class').focus();};
  const symbol=$('#editor-context-symbol',menu);
  if(symbol)symbol.onclick=()=>symbolPicker(point,g=>{sync();remember();insert(g);},()=>target.focus());
 };
 $('#editor-class-apply').onclick=()=>{const name=$('#editor-row-class').value.trim();if(name)assignClass(name);else $('#editor-row-class').focus();};
 $('#editor-class-clear').onclick=()=>assignClass('');
 $('#editor-row-class').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();$('#editor-class-apply').click();}};
 for(const bt of $$('[data-cell-align]'))bt.onclick=()=>operate(()=>mapSelection(c=>c.align=bt.dataset.cellAlign));
 $('#editor-row-collapse').onclick=()=>operate(()=>{const q=C.normalizedRange(a,b),enabled=!t.rowBehavior?.[t.rowIds[a.r]]?.collapsible;for(let r=q.r0;r<=q.r1;r++)setTableRowCollapse(t,t.rowIds[r],enabled);});
 for(const [id,key] of [['cell-color','fill'],['cell-text-color','color'],['cell-font-size','fontSize']])$('#'+id).onchange=e=>{
  const value=key==='fontSize'?Math.min(96,Math.max(9,Number(e.target.value)||node.fontSize||13)):e.target.value;
  operate(()=>mapSelection(cell=>cell[key]=value));
 };
 for(const bt of $$('[data-cell-format]'))bt.onclick=()=>{
  const key=bt.dataset.cellFormat,value=!t.cells[a.r][a.c]?.[key];operate(()=>mapSelection(cell=>cell[key]=value));
 };
 $('#cell-symbol').onpointerdown=e=>{e.preventDefault();rememberRange();};
 $('#cell-symbol').onclick=e=>{
  const el=$(`[data-cell="${a.r},${a.c}"]`);if(!el)return;
  if(inlineRange&&el.contains(inlineRange.commonAncestorContainer)){const sel=getSelection();sel.removeAllRanges();sel.addRange(inlineRange);}
  const insert=captureSymbolInsertion(el);
  symbolPicker(e.currentTarget,g=>{sync();remember();insert(g);},()=>el.focus());
 };

 function editorCellLayout(cell,row,heights){
  const total=Math.max(1,heights.slice(row,row+(cell.rowspan||1)).reduce((a,b)=>a+b,0)-1);
  const links=legacyCellIds(cell).length?Math.min(34,total-1):0;
  return {text:total-links,links};
 }
 function editorLinksHTML(cell,height){const ids=legacyCellIds(cell);return ids.length?`<div class="editor-cell-materials" style="height:${height}px">${ids.map(id=>cellSourceChip(cell,id,(t._pendingMaterials||[]).find(m=>m.id===id)||findMaterial(id))).join('')}</div>`:'';}
 function sizeEditorSurface(met){const full=dialog.closest('.modal-overlay').classList.contains('table-fullscreen'),grid=$('#table-grid');grid.style.height=full||dialog.classList.contains('modal-user-sized')?'':Math.min(Math.max(92,met.heights.reduce((a,b)=>a+b,0)+34),innerHeight-205)+'px';}
 function editorLayout(){
  const {table,w}=tableGeometry(node,t);
  const met=C.tableMetrics({...node,w,table,materials:[]});
  return {widths:table.widths,sum:w,met};
 }
 function refreshMetrics(){const {met,widths,sum}=editorLayout();sizeEditorSurface(met);const table=$('#table-grid table');table.style.width=(sum+40)+'px';$$('#table-grid colgroup col').slice(1).forEach((col,i)=>col.style.width=widths[i]+'px');
  $$('#table-grid tbody>tr').forEach((el,r)=>el.style.height=met.heights[r]+'px');
  $$('[data-cell]').forEach(el=>{
   const [r,c]=el.dataset.cell.split(',').map(Number),cell=t.cells[r]?.[c];if(!cell)return;
   const layout=editorCellLayout(cell,r,met.heights);
   el.style.height=layout.text+'px';
   if(el.nextElementSibling)el.nextElementSibling.style.height=layout.links+'px';
  });
 }

 function renderCellLinks(){
  const panel=$('#cell-link-editor'),cell=t.cells[a.r]?.[a.c];if(!cell)return;
  const all=[...S.project.materials,...(t._pendingMaterials||[])],ids=legacyCellIds(cell),sourcesExpanded=panel.querySelector('.attached-sources')?.open;
  const existing=ids.length?`<details class="attached-sources" ${sourcesExpanded?'open':''}><summary>Источники ячейки · ${ids.length}</summary>${ids.map(id=>{const m=all.find(x=>x.id===id),op=cell.sourceOptions?.[id]||{};return `<div class="source-setting">${fileIcon(m)}<span title="${esc(m?.title||'')}">${esc(sourceFileName(m))}</span><button data-remove-cell-link="${esc(id)}" title="Убрать источник" class="ribbon-icon">×</button><select data-source-display="${esc(id)}" aria-label="Вид источника"><option value="icon" ${!op.display||op.display==='icon'?'selected':''}>Только значок</option><option value="auto" ${op.display==='auto'?'selected':''}>Название файла</option><option value="custom" ${op.display==='custom'?'selected':''}>Своё название</option></select>${op.display==='custom'?`<input data-source-label="${esc(id)}" value="${esc(op.label||'')}" placeholder="Название" aria-label="Своё название источника">`:''}</div>`;}).join('')}</details>`:'';
  panel.innerHTML=`<div class="link-popover-head"><strong>${linkMode?'Источник':'Добавить ссылку'}</strong><button type="button" id="cell-links-close" class="close-button" aria-label="Закрыть" title="Закрыть">${uiIcon('close')}</button></div>`+
   (linkMode?`<div class="link-mode-tabs"><button id="cell-link-inline" class="${linkMode==='inline'?'active':''}">В текст</button><button id="cell-link-attach" class="${linkMode==='attach'?'active':''}">К ячейке</button></div><div class="link-source-tabs"><button data-link-source="registry" class="${linkSource==='registry'?'active':''}">Из реестра</button><button data-link-source="address" class="${linkSource==='address'?'active':''}">По адресу</button><button data-link-source="internal" class="${linkSource==='internal'?'active':''}">Внутри схемы</button></div>${linkSource==='internal'?internalSelectorHTML('cell-link'):linkSource==='registry'?`<select id="cell-link-select" aria-label="Источник"><option value="">Выберите источник</option>${all.map(m=>`<option value="${esc(m.id)}">${esc(sourceFileName(m))}</option>`).join('')}</select>`:`<input id="cell-link-url" placeholder="https://… или materials/file.pdf" aria-label="Адрес источника"><input id="cell-link-name" placeholder="Название источника (необязательно)" aria-label="Название источника">`}${linkMode==='inline'?'<input id="cell-link-label" placeholder="Текст ссылки (по выделению или названию)" aria-label="Текст ссылки">':`<label class="field">Отображение<select id="cell-link-display"><option value="icon">Только значок</option><option value="auto">Название файла</option><option value="custom">Своё название</option></select></label><input id="cell-link-label" placeholder="Своё название" aria-label="Название прикрепления" hidden>`}<button id="cell-link-submit" class="primary">${linkMode==='inline'?'Вставить в текст':'Прикрепить к ячейке'}</button>`:
   `<button id="cell-link-inline" class="link-intent">${uiIcon('text')}<span>Вставить в текст<small>На месте курсора или выделения</small></span></button><button id="cell-link-attach" class="link-intent">${uiIcon('registry')}<span>Прикрепить к ячейке<small>Значок источника под текстом</small></span></button>`)+existing;
  const anchor=$('#cell-links-toggle').getBoundingClientRect();panel.style.left=Math.max(10,Math.min(innerWidth-350,anchor.left))+'px';const top=Math.min(anchor.bottom+6,innerHeight-240);panel.style.top=top+'px';panel.style.maxHeight=(innerHeight-top-12)+'px';
  $('#cell-links-close').onclick=()=>panel.hidden=true;
  $('#cell-link-inline').onclick=()=>{linkMode='inline';renderCellLinks()};$('#cell-link-attach').onclick=()=>{linkMode='attach';renderCellLinks()};
  for(const bt of $$('[data-link-source]',panel))bt.onclick=()=>{linkSource=bt.dataset.linkSource;renderCellLinks()};
  if($('#cell-link-display'))$('#cell-link-display').onchange=e=>$('#cell-link-label').hidden=e.target.value!=='custom';
  if(linkSource==='internal')bindInternalSelector('cell-link');const submit=$('#cell-link-submit');if(submit)submit.onclick=()=>{
   let material;if(linkSource==='registry'){material=all.find(m=>m.id===$('#cell-link-select').value);if(!material)return toast('Выберите источник');}
   else if(linkSource==='internal')material=internalSelection('cell-link');else{const address=$('#cell-link-url').value.trim();if(!httpURL(address)&&!validRelative(address))return toast('Укажите HTTP(S)-адрес или относительный путь к файлу');const title=$('#cell-link-name').value.trim()||sourceFileName({path:address});material={id:C.uid('m'),title,kind:inferMaterialKind(address),...(httpURL(address)?{url:httpURL(address)}:{path:address}),version:1};}
   const caption=$('#cell-link-label').value.trim(),display=$('#cell-link-display')?.value||'icon';
   sync();remember();if(!all.some(m=>m.id===material.id))t._pendingMaterials=[...(t._pendingMaterials||[]),material];
   if(linkMode==='inline')insertInlineData(material.id,caption||sourceFileName(material),!!caption);
   else mapSelection(c=>{c.materials=[...new Set([...(c.materials||[]),c.material,material.id].filter(Boolean))];delete c.material;c.sourceOptions={...c.sourceOptions,[material.id]:{display,label:caption}};});
   panel.hidden=true;draw();
  };
  for(const btn of $$('[data-remove-cell-link]',panel))btn.onclick=()=>{const id=btn.dataset.removeCellLink;operate(()=>mapSelection(c=>{c.materials=legacyCellIds(c).filter(x=>x!==id);delete c.material;if(c.sourceOptions)delete c.sourceOptions[id];}));renderCellLinks();};
  for(const control of $$('[data-source-display],[data-source-label]',panel))control.onchange=()=>{const id=control.dataset.sourceDisplay||control.dataset.sourceLabel;operate(()=>{cell.sourceOptions={...cell.sourceOptions,[id]:{...cell.sourceOptions?.[id],[control.dataset.sourceDisplay?'display':'label']:control.value}};});renderCellLinks();};
 }

 function insertInlineData(id,title,preferTitle=false){const cell=t.cells[a.r]?.[a.c];if(!cell)return;const el=$(`[data-cell="${a.r},${a.c}"]`);if(!el)return;const range=inlineRange&&el.contains(inlineRange.commonAncestorContainer)?inlineRange.cloneRange():document.createRange();if(!inlineRange||!el.contains(range.commonAncestorContainer)){range.selectNodeContents(el);range.collapse(false);}const selected=range.toString(),link=document.createElement('a');link.setAttribute('data-open-material',id);link.href='#material';link.className='inline-material';link.textContent=preferTitle?title:selected||title;range.deleteContents();range.insertNode(link);range.setStartAfter(link);range.collapse(true);inlineRange=range.cloneRange();cell.text=editorText(el);cell.html=cleanHTML(el.innerHTML);}
 function insertInline(id,title){sync();remember();insertInlineData(id,title);draw();}
 $('#editor-word-wrap').onchange=e=>{const value=e.target.value;operate(()=>t.wordWrap=value);};
 $('#editor-auto-size').onchange=e=>{const value=e.target.checked;operate(()=>C.setTableAutoSize({...node,w:t.widths.reduce((a,b)=>a+b,0),table:t},value));};
 $('#cell-links-toggle').onpointerdown=e=>{e.preventDefault();rememberRange();};$('#cell-links-toggle').onclick=()=>{for(const m of $$('.ribbon-menu'))m.open=false;const p=$('#cell-link-editor');p.hidden=!p.hidden;if(!p.hidden){linkMode=null;renderCellLinks();}};

 $('#table-save').onclick=()=>{sync();C.validateTable(t);const real=page().nodes.find(n=>n.id===node.id);if(!real)return toast('Блок отсутствует');
  let removed,deletedPorts;try{({ports:deletedPorts,removed}=C.preflightTableChange(page(),node.id,t));}catch(e){return toast(e.message,8500);}
  if(removed.length&&!window.confirm(`Удалённые строки имели ${removed.length} связей. Применить таблицу и удалить эти связи? Другие связи сохранятся.`))return;
  const newTitle=titleInput.value;
  closeModal();change(()=>{for(const m of t._pendingMaterials||[])if(!S.project.materials.some(x=>x.id===m.id))S.project.materials.push(m);delete t._pendingMaterials;if(newTitle!==real.title){real.title=newTitle;real.html='';}real.ports=real.ports.filter(p=>!deletedPorts.has(p.id));Object.assign(real,tableGeometry(real,t));C.initTable(real);const ids=new Set(removed.map(e=>e.id));page().edges=page().edges.filter(e=>!ids.has(e.id));});
 };draw();sync();
 const originalTable=JSON.stringify(t);
 guardDraftClose(dialog,()=>{sync();return titleInput.value!==node.title||JSON.stringify(t)!==originalTable;},()=>$('#table-save').click());
 const resizeEditor=new ResizeObserver(()=>{if(!$('#table-grid'))return;requestAnimationFrame(()=>{if($('#table-grid')){sync();refreshMetrics();}});});resizeEditor.observe(dialog);const oldDisconnect=observer.disconnect.bind(observer);observer.disconnect=()=>{resizeEditor.disconnect();oldDisconnect();};
}
function reviewProjectLinks(){
 const project=S.project,issues=[...C.navigationIssues(project),...project.pages.flatMap(pg=>
  C.openImportedConnections(pg).map(item=>({...item,pageId:pg.id,kind:'open-end'})))];
 const sheetNames=new Map(project.pages.map(pg=>[pg.id,pg.title]));
 const labels={sheet:'Переход ведёт на удалённый лист',source:'Привязка ведёт к удалённому источнику',target:'Внутренняя ссылка ведёт к удалённой цели','open-end':'Открытый конец импортированной связи'};
 const options=Object.entries(labels).map(([id,title])=>`<option value="${id}">${title}</option>`).join('');
 modal('Проверка схемы',`<div class="stack">
  ${issues.length?`<div class="project-review-filters">
   <label class="field">Проблема<select id="review-link-kind"><option value="">Все проблемы</option>${options}</select></label>
   <label class="field">Где искать<select id="review-link-page"><option value="">Везде в документе</option>${project.pages.map(pg=>`<option value="page:${esc(pg.id)}">${esc(pg.title)}</option>`).join('')}<option value="registry">Реестр материалов</option></select></label>
   <span id="review-link-count" role="status"></span>
  </div><div class="project-review-list" id="review-link-results"></div>`:
  '<p class="project-review-clean">'+uiIcon('check')+' Переходы, привязки и концы импортированных связей в порядке.</p>'}
 </div>`,issues.length?`<button type="button" id="review-links-export">${uiIcon('download')} Скачать отчёт JSON</button>`:'',true);
 if(!issues.length)return;
 const list=$('#review-link-results'),type=$('#review-link-kind'),sheet=$('#review-link-page');
 function rows(){
  const filtered=issues.map((issue,index)=>({issue,index})).filter(({issue})=>
   (!type.value||issue.kind===type.value)&&(!sheet.value||(issue.pageId?'page:'+issue.pageId:'registry')===sheet.value));
  $('#review-link-count').textContent=`Показано ${filtered.length} из ${issues.length}`;
  list.innerHTML=filtered.map(({issue,index})=>`<article class="project-review-item">
   <div><strong>${esc(issue.title)}</strong><small>${esc(sheetNames.get(issue.pageId)||'Реестр материалов')} · ${labels[issue.kind]}${issue.targetId?' · '+esc(issue.targetId):''}</small></div>
   <button type="button" data-review-link="${index}">${uiIcon('external')} ${issue.kind==='open-end'?'К концу':issue.nodeId?'К блоку':'В материалы'}</button>
  </article>`).join('')||'<p class="muted">По выбранным фильтрам проблем нет.</p>';
 }
 type.onchange=sheet.onchange=rows;
 list.onclick=e=>{
  const action=e.target.closest('[data-review-link]');
  if(!action||S.project!==project)return;
  const issue=issues[Number(action.dataset.reviewLink)];
  if(issue.nodeId)return jumpToNode({pageId:issue.pageId,nodeId:issue.nodeId});
  registry(null,{section:'internal',lists:{internal:{query:issue.title}}});
 };
 $('#review-links-export').onclick=()=>download(new Blob([JSON.stringify({title:project.title,issues},null,2)+'\n'],{type:'application/json'}),
  prettyName(project.title||'Проект')+' — проверка схемы.json');
 rows();
}
function projectMenu(){
 const groups=[['Проект',[['open-document','folder','Открыть документ','Выбрать схему Studio или draw.io'],['import-drawio','importDiagram','Импорт из draw.io','Открыть draw.io или XML как редактируемую схему'],['review-links','reviewDiagram','Проверка схемы','Найти оборванные переходы и привязки'],...(featureEnabled('development')?[['development-tasks','checklist','Задачи схемы','Проверить готовность и выгрузить задачи']]:[]),...(!S.readOnly?[['project-feature-settings','settings','Настройки проекта','Включить режим готовности']]:[]),['close-project','closeProject','Закрыть проект','Сохранить черновик и вернуться к недавним документам'],['interface-settings','settings','Интерфейс','Изменить масштаб панелей и окон'],...(desktopAvailable()?[['application-settings','preview','Просмотр офисных файлов','Выбрать приложение для оригиналов офисных файлов']]:[])]],['Сохранение',S.readOnly?[['download-html','download','Скачать HTML','Создать автономный просмотрщик схемы с внешними материалами'],['export-json','data','Данные JSON','Сохранить данные схемы без программы']]:[['save-document','save','Сохранить HTML','Обновить текущий HTML на диске · Ctrl+S'],['save-as','saveAs','Сохранить как…','Записать документ в новый HTML · Ctrl+Shift+S'],['save-editable-html','edit','Сохранить редактируемый HTML…','Записать копию, которую можно править прямо в браузере'],['download-html','download','Скачать HTML для просмотра','Скачать автономный просмотрщик схемы с внешними материалами'],['export-json','data','Данные JSON','Сохранить данные схемы без программы']]],['Материалы',[['bind-folder','folderAdd','Подключить папку материалов','Выбрать или сменить корневую папку материалов'],['registry','registry','Материалы','Открыть реестр файлов, адресов и внутренних ссылок'],...(S.readOnly?[]:[['externalize','extractFiles','Вынести вложения','Записать старые встроенные вложения в папку materials'],['backup-json','backup','Резервная копия','JSON с данными схемы и прежними встроенными вложениями']])]],...(!S.readOnly?[['Редактирование',[['rename-project','rename','Название проекта','Переименовать текущий документ'],['rename-page','pages','Название листа','Переименовать открытый лист схемы'],['layout','autoLayout','Автораскладка','Автоматически разместить блоки по связям'],['draw-settings','pen','Рисование','Настроить цвет, толщину и привязку рисунков'],['block-library','blockLibrary','Пользовательские блоки','Открыть библиотеку и конструктор блоков'],['groups','group','Подпроцессы','Организовать блоки в группы и метки']]]]:[]),['Вывод',[['print','pdf','PDF / печать','Распечатать схему или сохранить PDF средствами браузера']]]];
 modal('Документ',`<div class="document-menu">${groups.map(([title,items])=>`<section class="document-command-group"><h3>${title}</h3><div class="document-command-grid">${items.map(args=>menuCommand(...args)).join('')}</div></section>`).join('')}</div>`,'',true);$('.modal').classList.add('document-menu-dialog');$$('[data-action]',$('.modal')).forEach(b=>b.onclick=()=>{const cmd=b.dataset.action;if(!['save-document','save-as','externalize'].includes(cmd))closeModal();action(cmd).catch(err=>toast(err.message,8500));});
}

function help(){modal('Как работать в Studio '+RELEASE,`<div class="help-grid"><section><h3>Программа и документы</h3><p>Pipeline-Studio.html — пустая среда с домашним экраном. Откройте свой HTML / JSON, работайте и нажмите «Сохранить HTML». Обычный HTML открывается для просмотра. Через «Документ» → «Сохранить редактируемый HTML» можно создать копию со встроенным редактором. В браузере Ctrl+S записывает изменения в выбранный файл или скачивает копию, если браузер не даёт доступ на запись.</p><p>Недавние документы — браузерные черновики. Кнопка «Открыть» читает файл; если есть более свежий черновик, восстанавливает его. При отсутствии разрешения выберите файл снова. Автосохранение не переписывает HTML на диске.</p><h3>Материалы в папках</h3><p>Путь materials/video.mp4 отсчитывается от папки HTML документа. Выбирайте папку проекта, чтобы Studio получила доступ к файлам. Одноимённые файлы не переименовываются и не копируются автоматически. Видео не кодируется в HTML; лимита 150 МБ на внешние материалы нет.</p><p>PDF и видео отображает браузер. Word / презентации требуют отдельного PDF-превью для просмотра в окне. Публичные облачные конвертеры не используются.</p></section><section><h3>Цепочки</h3><p>В свойствах любого блока включите «Сворачивать цепочку». Кнопка ⊞ / ⊟ на нём скрывает следующие блоки по связям. Общий этап не скрывается, пока к нему есть путь от другой открытой ветки. Примечание по умолчанию считается сопроводительным элементом подключённого шага и не создаёт отдельный вход. При необходимости включите «Это самостоятельный шаг процесса». В свойствах связи можно отключить «Учитывать в цепочке».</p><p>«Граница» сохраняет блок видимым при сворачивании предшественника. Подпроцессы теперь служат необязательными метками, а не обязательными областями для сворачивания.</p><h3>Соединения и гребёнки</h3><p>Щёлкните плюс первого порта, затем плюс второго; протягивание тоже работает. Для таблицы включайте порты заголовка и строк независимо. Гребёнка объединяет выбранные через Shift связи, в том числе без общего порта; логические пары сохраняются. Общую линию можно двигать за маркер на пересечении. «Добавить ветвь» позволяет последовательно выбирать новые порты; Esc завершает добавление.</p></section><section><h3>Точная правка</h3><p>Shift + перетаскивание — строго по одной оси. Shift + щелчок — выделение нескольких объектов. Режимы привязки находятся внизу справа: края, центры, порты и сетка. Alt временно отключает привязки. Кнопка цепочки включает перенос потомков. Фиксация запрещает случайное перемещение / изменение размера блока; текст остаётся редактируемым.</p><p>Выберите блок и тяните саму картинку внутри него. «Редактировать картинки» показывает рамку изменения размера. Эмодзи остаются частью текста. Их размер и смещение можно задавать числами.</p><h3>Клавиши</h3><p>Ctrl+Z — отмена, Ctrl+Y / Ctrl+Shift+Z — повтор, в том числе с русской раскладкой. Ctrl+S — сохранить документ; Ctrl+Shift+S — сохранить как. Стрелки — 1 px, Shift + стрелки — 10 px. Esc — отменить соединение / закрыть окно.</p><p>Двойной щелчок по ячейке редактирует текст прямо на схеме; Ctrl+Enter применяет правку, Esc отменяет. У выбранной таблицы тяните границы строк и столбцов; кнопки над ней добавляют строку, столбец или открывают продвинутый редактор. В его заголовке есть кнопка полного экрана. В таблице задаются ширины столбцов и высоты строк. Значение высоты 0 подбирает её по содержимому. При ручной малой высоте текст может быть обрезан. Объединённая ячейка занимает сумму размеров её строк / столбцов.</p></section></div>`);}
async function openServerDocument({openToken=null}={}){const token=openToken??++documentOpenVersion;const session=await request('/api/session');if(token!==documentOpenVersion)return;S.role=session.role;if(!session.role)return login();return loadServer({openToken:token});}
async function loadServer({openToken=null}={}){
 const token=openToken??++documentOpenVersion;
 if(S.pub){const p=await request('/api/published/'+encodeURIComponent(S.pub));await activateDocument(p,{server:true,readOnly:true,name:'Опубликованная версия',direct:true,openToken:token});return;}
 if(S.role==='reader'){const list=await request('/api/publications');if(token!==documentOpenVersion)return;$('#app').innerHTML='<div class="login"><h1>Опубликованные процессы</h1>'+list.map(p=>`<a style="display:block;padding:14px" href="/?view=${encodeURIComponent(p.id)}">${esc(p.title)}</a>`).join('')+'</div>';return;}
 const p=await request('/api/project');await activateDocument(p,{name:'Серверный черновик',key:'server-draft',server:true,openToken:token});
}
async function openStandaloneDocument(data){
 const editableHTML=!!document.head.querySelector(editableHTMLMarker)&&!S.pub,url=new URL(location.href);
 url.hash='';
 const name=decodeURIComponent(url.pathname.split('/').at(-1))||'Схема.html';
 const options={name,readOnly:!editableHTML,direct:true,editableHTML};
 let project=JSON.parse(data.textContent);
 if(editableHTML){
  options.browserURL=url.href;
  if(globalThis.crypto?.subtle){
   // A changed file or a copy at a different location starts from its own snapshot.
   const bytes=new TextEncoder().encode(url.href+'\0'+data.textContent);
   const digest=await crypto.subtle.digest('SHA-256',bytes);
   options.key='editable-html:'+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
   const recent=(await dbGet('recent-v3')||[]).find(record=>record.key===options.key);
   if(recent?.fileDirty){
    const draft=await dbGet('document:'+options.key);
    if(draft?.id===project.id){project=draft;options.fileDirty=true;}
   }
  }
 }
 return activateDocument(project,options);
}
async function init(){
 try{try{setUIScale(localStorage.getItem('pipeline-studio:ui-scale'));}catch{}
  try{await idbOpen();}catch{S.volatile=true;}
  S.visibility={...S.visibility,...await dbGet('visibility-v074')};S.dialogSizes=await dbGet('dialog-sizes-v074')||{};S.editModes={...S.editModes,...await dbGet('editing-modes-v5')};S.chrome={...S.chrome,...await dbGet('canvas-chrome')};S.serverAvailable=!!window.STUDIO_SERVER;S.pub=S.serverAvailable?new URLSearchParams(location.search).get('view'):null;
  try{
   const savedToolrail=JSON.parse(localStorage.getItem(toolrailStorageKey));
   if(savedToolrail&&Object.hasOwn(toolrailPositions,savedToolrail.dock))S.chrome.toolrail=savedToolrail;
  }catch{}
  const data=$('script#pipeline-document[type="application/json"]');
  if(data){await openStandaloneDocument(data);return;}
  if(window.STUDIO_DOCUMENT&&window.SEED){await activateDocument(window.SEED,{readOnly:true,direct:true});return;}
  if(S.pub){S.server=true;const s=await request('/api/session');S.role=s.role;if(!s.role)return login();return loadServer();}
  await home();
 }catch(e){$('#app').innerHTML=`<div class="login"><h1>Не удалось открыть документ</h1><p>${esc(e.message)}</p><button id="boot-home">Вернуться в Studio</button></div>`;$('#boot-home').onclick=()=>home().catch(console.error);console.error(e);}
 finally{finishInitialization();}
}
/* Print and framing use the same shared-bus geometry as the interactive scene. */
function sceneBounds(p,d,includeSources=false){
 const rects=[...d.nodes],routes=C.bundleRoutes(d);for(const ep of [...routes.routes.values(),...routes.buses.flatMap(b=>[b.lead,b.trunk])])for(const pt of ep.points||[])rects.push({x:pt.x-4,y:pt.y-4,w:8,h:8});
 for(const n of d.nodes)for(const ic of n.icons||[])rects.push({x:n.x+(ic.x??0),y:n.y+(ic.y??0),w:ic.w||36,h:ic.h||36});
 if(includeSources&&S.visibility.sources!==false)for(const n of d.nodes){
  const position=sourceBadgePosition(n),height=position&&measureSources(n);
  if(height)rects.push({x:n.x+position.x,y:n.y+position.y,w:sourceBadgeWidth(n),h:height});
 }
 if(includeSources&&d===S.display)for(const control of $$('#nodes [data-custom-control]')){
  const box=control.getBoundingClientRect();
  if(box.width&&box.height)rects.push({...worldPoint({clientX:box.left,clientY:box.top}),w:box.width/S.view.z,h:box.height/S.view.z});
 }
 for(const stroke of p.drawings||[]){if(d.labelScope&&!stroke.anchor)continue;if(stroke.legacy&&(S.compact||(S.collapsed[p.id]?.size||0)>0))continue;const host=stroke.anchor?d.nodes.find(n=>n.id===stroke.anchor):null;if(stroke.anchor&&!host)continue;for(const pt of stroke.points||[])rects.push({x:pt.x+(host?.x||0)-4,y:pt.y+(host?.y||0)-4,w:8,h:8});}return C.bounds(rects);
}
function preparePrint(mode='visible'){
 if(mode==='detail'&&selected())return legacyPreparePrint(mode);
 $$('.print-area').forEach(el=>el.remove());const area=document.createElement('div');area.className='print-area';document.body.append(area);
 const pages=mode==='pages'?S.project.pages:[page()];pages.forEach((p,i)=>{
  const folds=S.collapsed[p.id]||new Set(p.nodes.filter(n=>n.collapsible).map(n=>n.id)),d=C.display(p,folds,S.compact,S.folded,{collapsedRows:collapsedRows(p),labelScope:mode==='visible'?currentLabelScope()?.id:undefined}),b=sceneBounds(p,d),w=1450,h=900,z=Math.min(w/(b.w+50),h/(b.h+50),1.4),bundle=C.bundleRoutes(d),marker='print-arrow-'+i;
  const captions=edgeLabelLayer(p,'print-edge-'+i);
  const draw=(ep,arrow=false,dashed=false,start=false,obj={})=>`<path d="${ep.d}" fill="none" stroke="${esc(obj.stroke||'#96a3ba')}" stroke-width="${obj.width||2}" ${dashed?'stroke-dasharray="6 4"':''} ${arrow?`marker-end="url(#${marker})"`:''} ${start?`marker-start="url(#${marker})"`:''}/>`;
  const svg=`<svg style="position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible"><defs><marker id="${marker}" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="context-stroke"/></marker></defs>${bundle.buses.map(bus=>{const obj=p.buses.find(b=>b.id===bus.id);return draw(bus.lead,bus.arrow,bus.dashed,bus.arrowStart,obj)+draw(bus.trunk,false,bus.dashed,false,obj)+(bus.segments||[]).map(s=>draw(s,s.arrow,bus.dashed,s.arrowStart,obj)).join('')}).join('')}${d.edges.map(e=>{const ep=bundle.routes.get(e.id);return ep?(ep.paint===false?'':draw(ep,e.arrow&&!ep.busIncoming,e.dashed,e.arrowStart&&!ep.busOutgoing,e))+captions.label(e,ep):'';}).join('')}<defs>${captions.definitions()}</defs></svg>`;
  const previous=S.display;S.display=d;const ink=`<svg style="position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible"><defs><marker id="print-ink-${i}" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z" fill="context-stroke"/></marker></defs>`+(p.drawings||[]).filter(st=>(!d.labelScope||st.anchor)&&(!st.legacy||(!S.compact&&folds.size===0))).map(st=>strokeHTML(st,true).replaceAll('url(#ink-arrow)',`url(#print-ink-${i})`)).join('')+'</svg>';S.display=previous;
  const section=document.createElement('section');section.className='print-sheet';section.innerHTML=`<h1>${esc(S.project.title)}</h1><h2>${esc(p.title)}</h2><div class="diagram-print" style="width:${w}px;height:${Math.min(h,(b.h+50)*z)}px"><div style="position:absolute;transform-origin:0 0;transform:scale(${z}) translate(${25-b.x}px,${25-b.y}px)">${labelFrames(d)}${svg}${d.nodes.map(n=>nodeHTML(n,true,p)).join('')}${ink}</div></div><div class="print-legend">Pipeline Studio ${RELEASE} · ${d.nodes.length} видимых блоков · Материалы остаются интерактивными в HTML</div>`;area.append(section);
 });return area;
}
async function folderMaterialPicker(attachNodeId=null,replaceId=null){
 if(S.readOnly)return;if(!DOC.root&&!DOC.files.size){await bindFolder();if(!DOC.root&&!DOC.files.size)return;}
 if(DOC.root&&await DOC.root.queryPermission({mode:'read'})!=='granted'&&await DOC.root.requestPermission({mode:'read'})!=='granted')throw Error('Доступ к папке не предоставлен');
 const list=DOC.root?await folderEntries(DOC.root):[...DOC.files].map(([path,file])=>({path,file}));const chosen=new Set();
 modal(replaceId?'Перепривязать к файлу в папке':'Добавить материалы из папки',`<div class="stack"><input id="folder-file-search" placeholder="Название файла или подпапки…"><small>Файлов: ${list.length}. Здесь выбирается точный путь от корневой папки документа. Файлы не копируются.</small><div id="folder-file-list" class="folder-files"></div></div>`,`<small id="folder-selection-count">Выбрано: 0</small><span class="spacer"></span><button id="folder-files-add" class="primary" disabled>${replaceId?'Перепривязать':'Добавить'}</button>`);
 function draw(q=''){const filtered=list.map((x,i)=>({...x,index:i})).filter(x=>x.path.toLowerCase().includes(q.toLowerCase()));$('#folder-file-list').innerHTML=filtered.slice(0,800).map(x=>`<label class="folder-file"><input type="${replaceId?'radio':'checkbox'}" name="folder-file" data-folder-file="${x.index}" ${chosen.has(x.index)?'checked':''}><span>${esc(x.path)}</span></label>`).join('')+(filtered.length>800?'<p class="muted">Показаны первые 800. Уточните поиск.</p>':'');$$('[data-folder-file]').forEach(input=>input.onchange=()=>{if(replaceId)chosen.clear();if(input.checked)chosen.add(+input.dataset.folderFile);else chosen.delete(+input.dataset.folderFile);$('#folder-selection-count').textContent='Выбрано: '+chosen.size;$('#folder-files-add').disabled=!chosen.size;});}
 $('#folder-file-search').oninput=e=>draw(e.target.value);$('#folder-files-add').onclick=caught(async()=>{const indices=[...chosen];if(!indices.length)return;const ids=[];for(const i of indices){const item=list[i],file=item.file||await item.handle.getFile(),existing=!replaceId&&S.project.materials.find(m=>m.path===item.path);ids.push(existing?existing.id:(await uploadFile(file,replaceId,item.path)).id);}if(attachNodeId)change(()=>{const n=page().nodes.find(n=>n.id===attachNodeId);if(n)n.materials=[...new Set([...n.materials,...ids])];});registry(attachNodeId);renderScene();});draw();
}
function arrangeButtons(){return `<div class="arrange-panel"><small>Выравнивание выделенных блоков</small><div class="grid2">${[['left','По левому краю','⇤'],['right','По правому краю','⇥'],['center','Центры по X','↔'],['middle','Центры по Y','↕'],['top','По верхнему краю','⤒'],['bottom','По нижнему краю','⤓']].map(([id,title,icon])=>button('arrange-'+id,title,icon+' '+title)).join('')}</div><small>Равные промежутки между блоками</small><div class="grid2">${button('arrange-horizontal','Равные горизонтальные промежутки','По горизонтали')}${button('arrange-vertical','Равные вертикальные промежутки','По вертикали')}</div><small>Уплотнённый вид фиксируется для ручного размещения. Заблокированные блоки не перемещаются.</small></div>`;}
function v4RouteInspector(edge){if(edge.bus)return '<div class="notice">Связь входит в гребёнку. Настройте общую линию ниже; для независимого маршрута сначала разделите гребёнку.</div>';return legacyRouteInspector(edge);}

/* V4 workspace — icon commands, live snapping, branch transfer, material audit. */
const UI_ICONS={
 home:'<path d="M3 11 12 3l9 8v10h-6v-7H9v7H3z"/>',
 save:'<path d="M5 3h12l4 4v14H3V3z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/>',
 folder:'<path d="M3 6V4h6l3 3h9v13H3z"/><path d="M3 10h18"/>',
 registry:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 12h8M8 17h5"/>',
 preview:'<path d="M12 3H4v18h9M12 3l5 5h-5V3Z"/><circle cx="15" cy="14" r="4"/><path d="m18 17 4 4"/>',
 edit:'<path d="m4 16-1 5 5-1L20 8l-4-4Z M14 6l4 4"/>',
 more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
 pages:'<rect x="7" y="3" width="14" height="15" rx="2"/><path d="M3 7v14h14"/>',
 search:'<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
 magnet:'<path d="M5 3v10a7 7 0 0 0 14 0V3h-5v10a2 2 0 0 1-4 0V3Z M5 7h5m4 0h5"/>',
 settings:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="currentColor"/><circle cx="16" cy="17" r="3" fill="currentColor"/>',
 gear:'<path d="M10 3h4l.5 2.4 1.6.9 2.3-.8 2 3.5-1.8 1.6v1.8l1.8 1.6-2 3.5-2.3-.8-1.6.9L14 20h-4l-.5-2.4-1.6-.9-2.3.8-2-3.5 1.8-1.6v-1.8L3.6 9l2-3.5 2.3.8 1.6-.9L10 3Z"/><circle cx="12" cy="11.5" r="3"/>',
 panels:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16m3-11h1m-1 4h1"/>',
 expand:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 12h10M12 7v10"/>',
 collapse:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 12h10"/>',
 chevronRight:'<path d="m9 5 7 7-7 7"/>',chevronLeft:'<path d="m15 5-7 7 7 7"/>',
 zoomIn:'<path d="M5 12h14M12 5v14"/>',zoomOut:'<path d="M5 12h14"/>',
 fit:'<path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/><rect x="7" y="7" width="10" height="10" rx="1"/>',
 chain:'<rect x="2" y="8" width="6" height="8" rx="1"/><rect x="16" y="8" width="6" height="8" rx="1"/><path d="M8 12h8m-4-3 3 3-3 3"/>',
 undo:'<path d="M4 10h11a6 6 0 0 1 0 12M4 10l5-5m-5 5 5 5"/>',redo:'<path d="M20 10H9a6 6 0 0 0 0 12m11-12-5-5m5 5-5 5"/>',
 select:'<path d="m5 3 15 9-8 1-3 8Z"/>',pan:'<path d="M12 2v20M2 12h20m-13-7 3-3 3 3m-6 14 3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>',
 block:'<rect x="3" y="6" width="18" height="12" rx="2"/>',decision:'<path d="m12 2 10 10-10 10L2 12Z"/>',text:'<path d="M4 4h16M12 4v17m-5 0h10"/>',
 table:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
 image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 18 6-6 4 4 4-7 4 6"/>',
 emoji:'<circle cx="12" cy="12" r="9"/><path d="M8 14s1 3 4 3 4-3 4-3M8 8v2m8-2v2"/>',pen:'<path d="m3 21 2-7L17 2l5 5L10 19Z M15 4l5 5M5 14l5 5"/>',
 line:'<path d="m4 20 16-16"/>',arrow:'<path d="m4 20 16-16M10 4h10v10"/>',rect:'<rect x="4" y="4" width="16" height="16" rx="1"/>',ellipse:'<ellipse cx="12" cy="12" rx="9" ry="8"/>',
 check:'<path d="m4 12 5 5L20 6"/>',close:'<path d="m6 6 12 12M6 18 18 6"/>',bus:'<path d="M3 12h7M10 3v18M10 3h11M10 12h11M10 21h11"/><circle cx="10" cy="12" r="2"/>',
};
function uiIcon(name){return `<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_ICONS[name]||UI_ICONS.settings}</svg>`;}
Object.assign(UI_ICONS,{
 reviewDiagram:'<rect x="3" y="4" width="7" height="6" rx="1"/><path d="M6 10v7h4m1-3 4 4 6-8"/>',
 saveAs:'<path d="M12 21H3V3h14l4 4v4M7 3v6h9V3m-3 15 6-6 3 3-6 6-4 1z"/>',
 folderAdd:'<path d="M3 19V5h6l3 3h8v4M3 19h8m6-6v8m-4-4h8"/>',
 extractFiles:'<path d="M13 5H4v15h13v-6m-7 0L21 3m-7 0h7v7"/>',
 backup:'<path d="M4 13a8 8 0 1 1 2 5M2 8l2 5 5-2m4-4v5l3 2"/>',
 autoLayout:'<rect x="3" y="9" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M9 12h3V6h3m-3 6v6h3"/>',
 paste:'<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1" fill="white"/><path d="M9 12h6m-6 4h6"/>',
 importDiagram:'<path d="M3 3h7v5H3zM14 15h7v6h-7zM6 8v9h5m-3-3 3 3-3 3"/>',
 viewRibbon:'<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 10v4m4-4v4m4-4 3 2-3 2"/>',
 symbol:'<path d="M3 16v3h7v-2.7a7 7 0 1 1 4 0V19h7v-3"/>',
 animation:'<path d="M2 12h4l3-7 4 14 3-7h6"/>',
 toolrail:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M6 8h.1M6 12h.1M6 16h.1"/>',
 toolrailGrip:'<path stroke-width="2.5" d="M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1"/>',
 dockLeft:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 4v16"/>',
 dockRight:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M16 4v16"/>',
 dockTop:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
 dockBottom:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15h18"/>',
 dockFloating:'<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5"/>',
 blockLibrary:'<path d="m3 7 3-3h9l3 3v9h-5m-10 0V7Zm9 7 3-3h6v9h-9z"/>'
});
function command(a,icon,title,text='',cls=''){return `<button type="button" data-action="${a}" class="ui-command ${cls}" title="${esc(title)}" aria-label="${esc(title)}">${uiIcon(icon)}${text?`<span class="command-caption">${text}</span>`:''}</button>`;}
const inspectorPanels={
 properties:{title:'Свойства',icon:'settings'},
 animation:{title:'Анимации',icon:'animation'},
 readiness:{title:'Готовность',icon:'checklist'}
};
function visibleInspectorPanels(){
 return Object.keys(inspectorPanels).filter(id=>inspectorPanelAvailable(id)&&S.chrome.inspectorPanels?.[id]!==false);
}
function inspectorPanelAvailable(id){
 if(id==='animation')return !S.readOnly;
 if(id==='readiness')return featureEnabled('development');
 return id==='properties';
}
Object.assign(S,{editModes:{edges:true,centers:true,ports:false,connections:true,grid:false,gridSize:20,ortho:false,moveChain:false,shared:false},chrome:{top:false,commands:false,view:false},popover:null,guides:[],addingBus:null,connectionMode:'edge',materialChecks:new Map()});
function readerLayout(){return S.readOnly&&DOC.direct;}
function renderShell(){
 $('#app').innerHTML=`<div id="topbar-host"><header class="topbar"><button type="button" class="brand brand-home" id="topbar-toggle"><span class="logo">${uiIcon('chain')}</span><span><strong>Pipeline Studio <span class="version-tag">${RELEASE}</span></strong></span></button><div class="project-head"><strong id="project-title"></strong><div class="project-meta"><button id="page-trigger" class="page-trigger" data-action="pages" title="Страницы документа"></button><span id="save-status" class="save-status"></span></div></div><div id="top-actions" class="row"></div></header></div>
 <main class="workspace"><section class="center"><div class="canvas-wrap"><div id="stage"><div id="world"><div id="frames"></div><svg id="edges"></svg><svg id="ink"></svg><div id="nodes"></div><svg id="guides"></svg><svg id="source-leaders"><rect class="source-outline-probe" aria-hidden="true"/><g></g></svg><svg id="connection-preview" aria-hidden="true"><path vector-effect="non-scaling-stroke"/><circle id="connection-junction-preview" hidden/></svg><div id="connection-ghost" aria-hidden="true" hidden></div></div></div>
 <div id="toolrail-area" class="toolrail-area"><div id="toolrail-panel" class="toolrail-panel">
  <div class="toolrail-controls">
   <button id="toolrail-grip" type="button" aria-label="Размещение ленты инструментов" aria-expanded="false" aria-controls="toolrail-placement-menu">${uiIcon('toolrailGrip')}</button>
   <button id="toolrail-close" type="button" class="close-button" title="Закрыть ленту инструментов" aria-label="Закрыть ленту инструментов">${uiIcon('close')}</button>
  </div>
  <div id="tools" class="toolrail" role="toolbar" aria-label="Инструменты схемы"></div>
 </div></div>
 <div id="label-scope" class="label-scope" hidden></div><div id="mode-popover" hidden></div>
 <div id="connection-controls" class="connection-notice" aria-label="Построение связи" hidden>
  <div class="connection-notice-head">${uiIcon('chain')}<span id="connect-status" role="status"></span>
   <button type="button" id="cancel-connection" title="Прервать построение" aria-label="Прервать построение">${uiIcon('close')}</button>
  </div>
  <div class="connection-notice-tools">
   <div role="group" aria-label="Режим построения связи">
    <button type="button" data-connection-mode="edge">Связь</button><button type="button" data-connection-mode="block">Связь с блоком</button>
   </div>
   <select id="connection-template" aria-label="Оформление нового блока" hidden></select>
  </div>
 </div>
 <div id="move-command" class="connection-notice" aria-label="Разовое перемещение" hidden>
  <div class="connection-notice-head">${uiIcon('pan')}<strong>Переместить</strong>
   <span id="move-command-hint">Перетащите блок или укажите место.</span>
   <button type="button" class="close-button" data-stop-move title="Закрыть команду перемещения" aria-label="Закрыть команду перемещения">${uiIcon('close')}</button>
  </div>
  <div class="connection-notice-tools"><div role="group" aria-label="Режим перемещения">
   ${Object.entries(moveScopes).map(([id,title])=>`<button type="button" data-move-scope="${id}" aria-pressed="false">${title}</button>`).join('')}
  </div></div>
 </div></div>
 <footer class="canvas-footer">
  <div id="connection-command" class="connection-command"><button type="button" class="canvas-panel-toggle" id="commands-toggle" aria-controls="connection-controls"><span class="command-tip-icon"></span><span class="command-tip-label">Подсказки</span></button></div>
  <nav class="canvas-pages" aria-label="Листы документа">${command('pages','pages','Открыть список листов','Листы')}<div id="canvas-page-tabs"></div></nav>
  <div class="canvas-view-controls"><div id="dock" class="zoom-tools" role="toolbar" aria-label="Вид и режимы редактирования"></div><button type="button" class="canvas-panel-toggle" id="view-toggle" aria-controls="dock">${uiIcon('viewRibbon')}</button></div>
 </footer></section><aside class="right-panel" id="right-panel"><header class="inspector-head"><span id="inspector-title"></span><div id="inspector-section-tools" hidden>
  <button type="button" id="inspector-fold" aria-controls="inspector"></button><button type="button" id="inspector-categories" aria-expanded="false" title="Категории свойств" aria-label="Категории свойств">${uiIcon('filter')}</button>
 </div><button type="button" id="inspector-close" class="close-button" data-action="close-inspector-pane">${uiIcon('close')}</button></header><div id="inspector" class="rightbar" role="tabpanel"></div><div id="inspector-tabs" role="tablist" aria-label="Правые панели" hidden>${Object.entries(inspectorPanels).map(([id,{title,icon}])=>`<button type="button" role="tab" id="inspector-tab-${id}" data-inspector-tab="${id}" aria-controls="inspector">${uiIcon(icon)} ${title}</button>`).join('')}</div></aside><div id="inspector-resize" role="separator" aria-controls="right-panel" aria-orientation="vertical" aria-label="Ширина правой панели" title="Потяните, чтобы изменить ширину панели" tabindex="0"></div><button type="button" id="inspector-toggle" data-action="toggle-right" class="inspector-toggle" aria-controls="right-panel"></button></main>`;
 const app=$('#app');app.classList.toggle('reader-layout',readerLayout());app.removeEventListener('click',onAppClick);app.addEventListener('click',onAppClick);app.removeEventListener('change',onChange);app.addEventListener('change',onChange);app.ondragover=null;app.ondrop=null;
 const stage=$('#stage');stage.addEventListener('pointerdown',onPointerDown);stage.addEventListener('wheel',onWheel,{passive:false});stage.addEventListener('dblclick',onDoubleClick);stage.addEventListener('contextmenu',contextMenu);stage.addEventListener('dragover',e=>e.preventDefault());stage.addEventListener('drop',onDrop);
 if(readerLayout()){stage.setAttribute('role','region');stage.setAttribute('aria-label','Схема. Перетаскивание перемещает холст, Shift с перетаскиванием выделяет прямоугольником');}
 stage.addEventListener('keydown',moveSourceBadgeWithKeyboard);
 stage.addEventListener('keydown',sourceLeaderKey);
 stage.addEventListener('focusin',()=>renderSourceLeaders());
 stage.addEventListener('focusout',()=>queueMicrotask(renderSourceLeaders));
 stage.addEventListener('pointermove',e=>{if(sourceLeaderPick)updateSourceLeaderPick(e);else if(S.pendingPort&&!S.portGesture)trackConnectionPointer(e);});
 stage.addEventListener('pointerleave',()=>{S.connectionPointer=null;renderConnectionPreview();});
 bindInspectorResize($('.workspace'));
 bindToolrail($('#toolrail-area'),$('.canvas-footer'));
 $('#inspector-fold').onclick=toggleInspectorSections;
 $('#inspector-categories').onclick=e=>openInspectorCategories(e.currentTarget);
 $('#connection-controls').addEventListener('click',e=>{
  const mode=e.target.closest('[data-connection-mode]');
  if(mode&&!mode.disabled){S.connectionMode=mode.dataset.connectionMode;updateConnectStatus();renderConnectionPreview();}
  if(e.target.closest('#cancel-connection'))cancelConnectionCommand();
 });
 $('#connection-template').onchange=e=>{S.connectionBlockChoice=e.target.value;renderConnectionPreview();};
 $('#move-command').onclick=e=>{
  if(e.target.closest('[data-stop-move]'))return cancelMoveCommand();
  const mode=e.target.closest('[data-move-scope]'),current=activeMoveCommand();
  if(mode&&current&&!current.stopDrag){
   current.scope=mode.dataset.moveScope;
   current.plan=C.dragPlan(page(),current.ids,collapsed(),{oneTimeScope:current.scope});
   renderMoveCommand();
  }
 };
 const chromeButtons={top:$('#topbar-toggle'),commands:$('#commands-toggle'),view:$('#view-toggle')},host=$('#topbar-host');
 const syncChrome=()=>{
  host.classList.toggle('topbar-autohide',S.chrome.top);
  chromeButtons.top.title=S.chrome.top?'Закрепить верхнюю панель':'Автоскрытие верхней панели';
  chromeButtons.top.setAttribute('aria-label',chromeButtons.top.title);
  chromeButtons.top.setAttribute('aria-pressed',String(!S.chrome.top));
  updateConnectStatus();
  const dock=$('#dock'),button=chromeButtons.view;dock.hidden=S.chrome.view;
  button.title=dock.hidden?'Показать панель вида':'Свернуть панель вида';
  button.setAttribute('aria-label',button.title);button.setAttribute('aria-expanded',String(!dock.hidden));
 };
 for(const [key,button] of Object.entries(chromeButtons))button.onclick=()=>{
  S.chrome[key]=!S.chrome[key];
  if(key==='top'&&S.chrome.top){host.classList.add('topbar-hide-now');button.blur();}
  if(key==='view'&&S.chrome.view)closePopover();
  syncChrome();dbPut('canvas-chrome',S.chrome).catch(()=>{});
 };
 for(const event of ['pointerenter','pointerleave'])host.addEventListener(event,()=>host.classList.remove('topbar-hide-now'));syncChrome();
 if(!S.eventsBound){S.eventsBound=true;document.addEventListener('keydown',onKey);document.addEventListener('keyup',e=>{if(e.code==='Space')S.space=false;});
  $('#modal-root').addEventListener('click',e=>{const x=e.target.closest('[data-open-material]');if(x)openMaterial(x.dataset.openMaterial).catch(err=>toast(err.message));});
  window.addEventListener('resize',()=>{if(!S.home&&$('#stage'))renderScene();});
  window.addEventListener('blur',()=>{S.space=false;cancelCanvasGesture();});
  window.addEventListener('beforeunload',e=>{if(!S.home&&!S.readOnly&&(S.dirty||S.fileDirty)){e.preventDefault();e.returnValue='';}});
  document.addEventListener('pointerdown',e=>{if(S.popover&&!e.target.closest('#mode-popover,[data-action="align-menu"],[data-action="layout-modes"],[data-action="visibility-menu"]'))closePopover();},true);
 }
}
function bindInspectorResize(workspace){
 const handle=$('#inspector-resize',workspace),panel=$('#right-panel',workspace);
 const width=()=>Math.round(panel.getBoundingClientRect().width);
 const preview=value=>workspace.style.setProperty('--inspector-width',Math.round(value)+'px');
 const restore=()=>{
  if(Number.isFinite(S.chrome.inspectorWidth))preview(S.chrome.inspectorWidth);
  else workspace.style.removeProperty('--inspector-width');
 };
 const persist=previous=>{
  const actual=width();
  if(!actual||actual===previous){restore();return;}
  S.chrome.inspectorWidth=actual;
  preview(actual);dbPut('canvas-chrome',S.chrome).catch(()=>{});
 };
 let drag=null;
 handle.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  e.preventDefault();handle.focus({preventScroll:true});handle.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,x:e.clientX,width:width()};
  workspace.classList.add('inspector-resizing');
 };
 handle.onpointermove=e=>{if(drag?.id===e.pointerId)preview(drag.width+drag.x-e.clientX);};
 const finish=e=>{
  if(drag?.id!==e.pointerId)return;
  const start=drag;drag=null;workspace.classList.remove('inspector-resizing');
  if(e.type==='pointerup'&&e.clientX!==start.x){
   preview(start.width+start.x-e.clientX);persist(start.width);
  }else restore();
 };
 handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=finish;
 handle.onkeydown=e=>{
  const delta={ArrowLeft:20,ArrowRight:-20}[e.key];if(!delta)return;
  e.preventDefault();e.stopPropagation();
  const old=width();preview(old+delta);persist(old);
 };
 handle.ondblclick=()=>{
  delete S.chrome.inspectorWidth;
  restore();dbPut('canvas-chrome',S.chrome).catch(()=>{});
 };
 restore();
 const observe=new ResizeObserver(()=>{
  if(!workspace.isConnected){observe.disconnect();return;}
  const actual=width();if(!actual)return;
  handle.setAttribute('aria-valuenow',String(Math.round(100*actual/workspace.clientWidth)));
  handle.setAttribute('aria-valuetext',`${actual} пикселей`);
  positionNodeStatus();
 });
 observe.observe(panel);
}
const toolrailPositions={
 left:['Слева','dockLeft'],right:['Справа','dockRight'],top:['Сверху','dockTop'],
 bottom:['Снизу','dockBottom'],floating:['Свободно','dockFloating']
};
const toolrailStorageKey='pipeline-studio:toolrail';
const toolrailFraction=value=>Number.isFinite(value)?Math.min(1,Math.max(0,value)):0;
function toolrailLayout(){
 const saved=S.chrome.toolrail||{};
 return {dock:Object.hasOwn(toolrailPositions,saved.dock)?saved.dock:'left',
  x:toolrailFraction(saved.x),y:toolrailFraction(saved.y),hidden:saved.hidden===true,fixed:saved.fixed===true};
}
function positionToolrail(panel,{dock,x,y}){
 const atX=dock==='left'?0:dock==='right'?1:x,atY=dock==='top'?0:dock==='bottom'?1:y;
 panel.dataset.dock=dock;
 panel.style.left=atX*100+'%';panel.style.top=atY*100+'%';
 panel.style.transform=`translate(${-atX*100}%,${-atY*100}%)`;
 $('#tools',panel).setAttribute('aria-orientation',['top','bottom'].includes(dock)?'horizontal':'vertical');
}
function applyToolrailLayout(){
 const panel=$('#toolrail-panel');if(!panel)return;
 const layout=toolrailLayout(),{hidden,fixed}=layout;
 panel.hidden=hidden;panel.toggleAttribute('data-fixed',fixed);
 positionToolrail(panel,layout);
 $('#toolrail-grip',panel).title=fixed?'Положение зафиксировано. Нажмите для настройки':'Перетащите ленту или нажмите, чтобы выбрать положение';
}
function setToolrailLayout(update){
 S.chrome.toolrail={...toolrailLayout(),...update};
 // Persist before the page can unload during an immediate reload.
 try{localStorage.setItem(toolrailStorageKey,JSON.stringify(S.chrome.toolrail));}catch{}
 applyToolrailLayout();dbPut('canvas-chrome',S.chrome).catch(()=>{});
}
function toolrailPlacementMenu(anchor){
 if(canvasMenu?.el.id==='toolrail-placement-menu')return closeCanvasMenu(true);
 const {dock,fixed}=toolrailLayout(),{left,bottom}=anchor.getBoundingClientRect();
 const buttons=Object.entries(toolrailPositions).map(([id,[label,icon]])=>
  contextCommand(label,icon,`data-toolrail-dock="${id}" aria-pressed="${id===dock}"`)).join('');
 const menu=openCanvasMenu('toolrail-placement-menu',buttons+
  `<label class="inspector-panel-option toolrail-pin"><input type="checkbox" data-toolrail-fixed ${fixed?'checked':''}><span>Зафиксировать положение</span></label>`,left,bottom+5,()=>anchor.focus());
 menu.setAttribute('role','group');menu.setAttribute('aria-label','Размещение ленты');
 canvasMenu.anchor=anchor;anchor.setAttribute('aria-expanded','true');
 canvasMenu.onClose=()=>anchor.setAttribute('aria-expanded','false');
 menu.onclick=e=>{
  const choice=e.target.closest('[data-toolrail-dock]')?.dataset.toolrailDock;
  if(!choice)return;
  const floating=choice==='floating';
  setToolrailLayout({dock:choice,x:floating ? .3 : 0,y:floating ? .2 : 0});
  closeCanvasMenu(true);
 };
 $('[data-toolrail-fixed]',menu).onchange=e=>setToolrailLayout({fixed:e.target.checked});
 $('[aria-pressed=true]',menu)?.focus({preventScroll:true});
}
function bindToolrail(area,footer){
 const panel=$('#toolrail-panel',area),grip=$('#toolrail-grip',panel),inspector=$('#right-panel');
 let drag=null,skipClick=false;
 const observer=new ResizeObserver(()=>{
  if(!area.isConnected){observer.disconnect();return;}
  const canvas=area.parentElement.getBoundingClientRect(),right=inspector.getBoundingClientRect();
  const overlap=right.width?Math.max(0,canvas.right-right.left):0;
  area.style.setProperty('--toolrail-inspector-overlap',Math.min(overlap,Math.max(0,canvas.width-112))+'px');
  area.style.setProperty('--toolrail-footer-height',footer.getBoundingClientRect().height+'px');
 });
 for(const element of [area.parentElement,inspector,footer])observer.observe(element);
 function measureGrip(){
  const rail=panel.getBoundingClientRect(),handle=grip.getBoundingClientRect();
  return {width:rail.width,height:rail.height,
   x:handle.left-rail.left+drag.grabX,y:handle.top-rail.top+drag.grabY};
 }
 function preview(e){
  if(!drag.moved){
   if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return;
   drag.moved=true;closeCanvasMenu();area.classList.add('is-dragging');
  }
  const bounds=area.getBoundingClientRect();
  const x=e.clientX-bounds.left,y=e.clientY-bounds.top;
  const distances={left:Math.abs(x),right:Math.abs(bounds.width-x),top:Math.abs(y),bottom:Math.abs(bounds.height-y)};
  const snapDistance=36,current=panel.dataset.dock;
  let dock=current,grab=measureGrip();
  // Keep the edge while the pointer follows the grip, even when the grip is far from that edge.
  const gripDistances={left:grab.x,right:grab.width-grab.x,top:grab.y,bottom:grab.height-grab.y};
  const releaseDistance=Math.max(snapDistance,gripDistances[current]||0)+14;
  if(current==='floating'||distances[current]>releaseDistance){
   const [side,distance]=Object.entries(distances).reduce((nearest,edge)=>edge[1]<nearest[1]?edge:nearest);
   dock=distance<=snapDistance?side:'floating';
  }
  if(dock!==current){panel.dataset.dock=dock;grab=measureGrip();}
  const width=bounds.width-grab.width,height=bounds.height-grab.height;
  const position={dock,x:width>0?toolrailFraction((x-grab.x)/width):0,y:height>0?toolrailFraction((y-grab.y)/height):0};
  positionToolrail(panel,position);
  area.dataset.snap=dock;
  return position;
 }
 grip.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  skipClick=false;
  if(toolrailLayout().fixed)return;
  const box=grip.getBoundingClientRect();
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,grabX:e.clientX-box.left,grabY:e.clientY-box.top,moved:false};
  grip.focus({preventScroll:true});grip.setPointerCapture(e.pointerId);
 };
 grip.onpointermove=e=>{if(drag?.id===e.pointerId)preview(e);};
 function finish(e){
  if(!drag||drag.id!==e.pointerId)return;
  const position=e.type==='pointerup'?preview(e):null;
  skipClick=drag.moved;drag=null;area.classList.remove('is-dragging');delete area.dataset.snap;
  if(position)setToolrailLayout(position);else applyToolrailLayout();
 }
 grip.onpointerup=grip.onpointercancel=grip.onlostpointercapture=finish;
 grip.onkeydown=e=>{
  if(e.key!=='Escape'||!drag)return;
  e.preventDefault();e.stopPropagation();
  const pointerId=drag.id;finish({type:'pointercancel',pointerId});
  if(grip.hasPointerCapture(pointerId))grip.releasePointerCapture(pointerId);
 };
 grip.onclick=e=>{
  if(skipClick&&e.detail>0){skipClick=false;return;}
  toolrailPlacementMenu(grip);
 };
 $('#toolrail-close',panel).onclick=()=>{
  closeCanvasMenu();setToolrailLayout({hidden:true});
  $('#top-actions [data-action=inspector-panels]')?.focus({preventScroll:true});
 };
 applyToolrailLayout();
}
function applyPanelState(){
 const workspace=$('.workspace');if(!workspace)return;
 const hasPanels=visibleInspectorPanels().length>0,hidden=S.rightHidden||!hasPanels;
 workspace.classList.toggle('hide-right',hidden);
 const button=$('#inspector-toggle');
 button.innerHTML=uiIcon(hasPanels?(hidden?'chevronLeft':'chevronRight'):'panels');
 button.title=hasPanels?(hidden?'Развернуть правые панели':'Свернуть правые панели'):'Выбрать правые панели';
 button.setAttribute('aria-label',button.title);
 button.setAttribute('aria-expanded',String(!hidden));
}
function setInspectorPanelVisible(id,visible){
 if(!inspectorPanelAvailable(id))return;
 S.chrome.inspectorPanels={...S.chrome.inspectorPanels,[id]:visible};
 if(visible){S.inspectorTab=id;S.rightHidden=false;}
 renderInspector();
 applyPanelState();
 dbPut('canvas-chrome',S.chrome).catch(()=>{});
}
function inspectorPanelsMenu(anchor){
 if(canvasMenu?.el.id==='inspector-panels-menu'){closeCanvasMenu(true);return;}
 const includeTools=anchor.dataset.action==='inspector-panels'&&!readerLayout();
 const toolsOption=includeTools?`<label class="inspector-panel-option toolrail-option"><input type="checkbox" data-show-toolrail ${toolrailLayout().hidden?'':'checked'}>${uiIcon('toolrail')}<span>Инструменты</span></label>`:'';
 const items=toolsOption+Object.entries(inspectorPanels).map(([id,{title,icon}])=>{
  const available=inspectorPanelAvailable(id);
  const hint=id==='readiness'&&!available?'<small>Включите в настройках проекта</small>':'';
  return `<label class="inspector-panel-option"><input type="checkbox" data-show-inspector-panel="${id}" ${available?'':'disabled'} ${available&&S.chrome.inspectorPanels?.[id]!==false?'checked':''}>${uiIcon(icon)}<span>${title}${hint}</span></label>`;
 }).join('');
 const {right,bottom}=anchor.getBoundingClientRect();
 const menu=openCanvasMenu('inspector-panels-menu',items,right-220,bottom+5,()=>anchor.focus());
 menu.setAttribute('role','group');
 menu.setAttribute('aria-label',includeTools?'Панели':'Правые панели');
 canvasMenu.anchor=anchor;
 if(anchor.dataset.action==='inspector-panels'){
  anchor.setAttribute('aria-expanded','true');
  canvasMenu.onClose=()=>anchor.setAttribute('aria-expanded','false');
 }
 menu.onchange=e=>{
  if(e.target.hasAttribute('data-show-toolrail'))setToolrailLayout({hidden:!e.target.checked});
  else setInspectorPanelVisible(e.target.dataset.showInspectorPanel,e.target.checked);
 };
 $('input:not(:disabled)',menu)?.focus({preventScroll:true});
}
function renderTop(){
 if(readerLayout()){$('#top-actions').replaceChildren();return;}
 $('#top-actions').innerHTML=(S.locked?'<span class="reader-label">Просмотр</span>':command('preview',S.readOnly?'edit':'preview',S.readOnly?'Вернуться в редактор':'Предпросмотр',S.readOnly?'Редактор':'Просмотр'))+command('registry','registry','Материалы документа',`Материалы <span class="counter">${S.project.materials.length}</span>`)+'<span class="command-separator"></span>'+(S.readOnly?'':command('save-document','save','Сохранить HTML документа · Ctrl+S','Сохранить','save-command'))+command('inspector-panels','panels','Панели','Панели')+command('menu','gear','Документ и настройки');
 $('[data-action=inspector-panels]').setAttribute('aria-expanded','false');
 const trigger=$('#page-trigger');
 trigger.innerHTML=uiIcon('pages')+`<span class="page-trigger-label">Лист</span><strong>${esc(page().title)}</strong><span class="page-fraction">${S.pageIndex+1}/${S.project.pages.length}</span>`+uiIcon('chevronDown');
 trigger.title='Выбрать лист · '+page().title;
}
function renderLeft(){/* Sidebar intentionally removed; pages/search open on demand. */}
function renderSubbar(){renderDock();renderSheetStrip();}
function renderSheetStrip(){
 const tabs=$('#canvas-page-tabs');if(!tabs)return;
 setSceneMarkup(tabs,S.project.pages.map((pg,i)=>`<button type="button" data-footer-page="${i}" title="${esc(pg.title)}" ${i===S.pageIndex?'aria-current="page"':''}>${esc(pg.title)}</button>`).join(''));
 const active=tabs.querySelector('[aria-current]');
 if(active){const a=active.getBoundingClientRect(),b=tabs.getBoundingClientRect();if(a.right>b.right)tabs.scrollLeft+=a.right-b.right;else if(a.left<b.left)tabs.scrollLeft-=b.left-a.left;}
}
function v074RenderTools(){v3RenderTools();$$('[data-tool]',$('#tools')).forEach(b=>{b.innerHTML=uiIcon(b.dataset.tool);});$$('[data-action]',$('#tools')).forEach(b=>{b.innerHTML=uiIcon(b.dataset.action==='draw-settings'?'settings':b.dataset.action);});}
function renderDock(){
 const d=$('#dock');if(!d)return;
 const reader=readerLayout();
 const readerCommands=reader?command('registry','registry','Материалы документа')+command('inspector-panels','panels','Правые панели'):'';
 const editCommands=S.readOnly?'':command('align-menu','magnet','Режимы привязки при перетаскивании','',S.popover==='snap'?'is-active':'')+
  command('toggle-chain-move','chain','Перемещать блок вместе с последующими','',S.editModes.moveChain?'is-active':'');
 d.innerHTML=readerCommands+command('search-dialog','search','Поиск по схеме · Ctrl+F')+'<span class="command-separator"></span>'+editCommands+
  command('visibility-menu','visibility','Видимость значков блоков','',S.popover==='visibility'?'is-active':'')+
  (reader?'':command('layout-modes','settings','Раздвижение и уплотнение цепочек','',S.popover==='layout'?'is-active':''))+
  command('expand-all','expand','Раскрыть все цепочки')+command('collapse-all','collapse','Свернуть все цепочки')+'<span class="command-separator"></span>'+
  command('zoom-out','zoomOut','Уменьшить')+`<span class="zoom-label" id="zoom-label">${Math.round(S.view.z*100)}%</span>`+
  command('zoom-in','zoomIn','Увеличить')+command('fit','fit','Вписать видимую схему');
 if(S.popover)renderPopover();
}
function closePopover(){finishPipelineGap();S.popover=null;const el=$('#mode-popover');if(el){el.hidden=true;el.innerHTML='';}$$('#dock .is-active').forEach(el=>{if(el.dataset.action!=='toggle-chain-move')el.classList.remove('is-active');});}
function openPopover(name){S.popover=S.popover===name?null:name;renderDock();if(!S.popover)closePopover();}
function renderPopover(){if(S.popover==='visibility')return visibilityPopover();const el=$('#mode-popover');if(!el)return;const snap=S.popover==='snap';el.hidden=false;el.className='mode-popover';const check=(id,title,checked,desc)=>`<label class="mode-option"><input type="checkbox" id="${id}" ${checked?'checked':''}><span><strong>${title}</strong>${desc?`<small>${desc}</small>`:''}</span></label>`;
 el.innerHTML=`<h3>${uiIcon(snap?'magnet':'settings')}${snap?'Привязки и перемещение':'Размещение цепочек'}</h3>`+(snap?check('mode-edges','К краям блоков',S.editModes.edges,'Направляющие при сближении границ')+check('mode-centers','К центрам блоков',S.editModes.centers,'Общая ось по горизонтали или вертикали')+check('mode-connections','Выпрямлять связанные линии',S.editModes.connections,'Привязка по подключённым портам важнее габаритов блока')+check('mode-ports','К уровням портов',S.editModes.ports,'Совмещать точки соединения')+check('mode-grid','К сетке',S.editModes.grid,'Шаг задаётся ниже')+`<label class="mode-grid-size">Шаг сетки, px <input type="number" id="mode-gridSize" min="2" max="500" value="${S.editModes.gridSize}"></label>`+check('mode-ortho','Постоянный орто-режим',S.editModes.ortho,'Или удерживайте Shift')+check('mode-moveChain','Переносить последующие блоки',S.editModes.moveChain,'Включая скрытые этапы; фиксация сохраняется')+check('mode-shared','Также переносить общие этапы',S.editModes.shared,'Выключено: этапы другой открытой ветки остаются')+`<small class="popover-note">Alt временно отключает привязки. Это режимы перетаскивания, не команды перестроения.</small>`:check('layout-space','Раздвигать цепочки',page().layoutOptions?.autoSpace!==false,'Раскрытая ветка освобождает место для своих блоков')+check('layout-compact','Убирать свободные промежутки',S.compact,'Координаты полного документа не перезаписываются')+`<p class="popover-note">Симметрия настраивается у гребёнки или условия. Для свободного размещения отключите раздвижение. Зафиксированные блоки не перемещаются автоматически.</p>`);
 if(!snap){el.querySelector('#layout-compact').closest('label').insertAdjacentHTML('afterend',pipelineGapControl());el.querySelector('#layout-pipeline-gap').oninput=e=>previewPipelineGap(e.target.value);}
}
let pipelineGapChange=null;
function pipelineGapControl(){const value=Math.max(24,Math.min(600,Number(page().layoutOptions?.pipelineGap)||64));return `<label class="pipeline-gap-control" for="layout-pipeline-gap"><span>Расстояние между пайплайнами <output id="pipeline-gap-value" for="layout-pipeline-gap">${value} px</output></span><input id="layout-pipeline-gap" type="range" min="24" max="600" step="4" value="${value}" ${S.compact?'':'disabled'}><small>Отступ между границами цепочек, включая таблицы и примечания.</small></label>`;}
function previewPipelineGap(value){if(!S.project||!S.compact)return;value=Math.max(24,Math.min(600,Math.round(Number(value)/4)*4||64));const pg=page(),current=Number(pg.layoutOptions?.pipelineGap)||64;if(value===current)return;
 if(!pipelineGapChange){if(!S.readOnly)checkpoint();pipelineGapChange={page:pg,readOnly:S.readOnly,raf:null};}pg.layoutOptions={...pg.layoutOptions,pipelineGap:value};const output=$('#pipeline-gap-value');if(output)output.textContent=value+' px';if(!pipelineGapChange.raf)pipelineGapChange.raf=requestAnimationFrame(()=>{if(!pipelineGapChange)return;pipelineGapChange.raf=null;renderScene();});
}
function finishPipelineGap(){if(!pipelineGapChange)return;const gesture=pipelineGapChange;pipelineGapChange=null;if(gesture.raf)cancelAnimationFrame(gesture.raf);if(S.project&&page()===gesture.page)renderScene();if(!gesture.readOnly)changed();}
function renderGuides(){const el=$('#guides');if(!el)return;const related=S.connectionGuideNode,ns=related?[...(S.display?.nodes||[]),related]:S.display?.nodes||[];el.innerHTML=[...(S.guides||[]),...(S.connectionGuides||[])].map(g=>{const a=ns.find(n=>n.id===g.from),b=ns.find(n=>n.id===g.to);if(!a||!b)return'';const pad=20/S.view.z;return g.axis==='x'?`<line class="snap-guide ${g.kind==='connection'?'connection-guide':''}" x1="${g.value}" x2="${g.value}" y1="${Math.min(a.y,b.y)-pad}" y2="${Math.max(a.y+a.h,b.y+b.h)+pad}"/>`:`<line class="snap-guide ${g.kind==='connection'?'connection-guide':''}" y1="${g.value}" y2="${g.value}" x1="${Math.min(a.x,b.x)-pad}" x2="${Math.max(a.x+a.w,b.x+b.w)+pad}"/>`;}).join('');}
function highlightMoving(){for(const el of $$('#nodes .node'))el.classList.toggle('chain-moving',S.dragMoving?.has(el.dataset.node)&&!S.selected.has(el.dataset.node));}
function v4HighlightCommonPorts(){
 $$('#nodes .port').forEach(el=>{el.classList.remove('common-port','branch-port');el.removeAttribute('data-port-role');});if(S.readOnly||!S.display)return;
 let candidates=[];const b=page().buses?.find(x=>x.id===(S.addingBus||S.selectedBus));if(b)candidates=[b];else if(S.selectedEdges.size)candidates=C.busCandidates(page(),[...S.selectedEdges]).filter(c=>c.count>=2);
 for(const c of candidates){const n=page().nodes.find(n=>n.id===c.hub);if(!n)continue;for(const el of $$('#nodes .port'))if(el.dataset.owner===c.hub&&C.samePort(n,el.dataset.port,c.port,c.mode==='in'?'left':'right')){el.classList.add('common-port');el.dataset.portRole='common';el.title=(c.mode==='in'?'Общий вход':'Общий выход')+' · '+n.title+' · '+portDescription(n,C.port(n,c.port));}}
 if(b)for(const e of page().edges.filter(e=>e.bus===b.id)){const nid=b.mode==='in'?e.source:e.target,pid=b.mode==='in'?e.sourcePort:e.targetPort,n=page().nodes.find(n=>n.id===nid);for(const el of $$('#nodes .port'))if(el.dataset.owner===nid&&C.samePort(n,el.dataset.port,pid,b.mode==='in'?'right':'left')){el.classList.add('branch-port');el.title=(b.mode==='in'?'Выход ветви':'Вход ветви')+' · '+n.title;}}
}
function busPanel(b){const n=page().nodes.find(n=>n.id===b.hub),edges=page().edges.filter(e=>e.bus===b.id),incoming=b.mode==='in';return `<div class="caps">Гребенчатая связь</div><h2 class="inspector-title">${uiIcon('bus')} Общая линия</h2><div class="common-point-info">${uiIcon(incoming?'collapse':'expand')}<span><small>${incoming?'Общий вход · несколько источников':'Общий выход · несколько назначений'}</small><strong>${esc(n?.title||'Блок не найден')}</strong><small>${esc(portDescription(n,C.port(n,b.port,incoming?'left':'right')))}</small></span></div><p class="muted">Общий порт подсвечен оранжевым. Круглый маркер находится на пересечении подводящей линии и гребёнки.</p><div class="stack">${S.readOnly?'':command('bus-add-branch','chain','Добавить ещё одно ответвление','Добавить ветвь','soft-command')+command('bus-add-existing','bus','Выбрать существующие связи с этим общим портом','Включить существующие')+field('Отступ общей линии, px','bus-offset',b.offset||70,'number')}<div class="branch-list">${edges.map(e=>{const nn=page().nodes.find(n=>n.id===(incoming?e.source:e.target));return `<div><span>${incoming?'→':'←'} ${esc(nn?.title||'')}</span>${S.readOnly?'':`<button class="ui-command" data-unbus="${esc(e.id)}" title="Убрать из гребёнки, сохранив связь">${uiIcon('close')}</button>`}</div>`;}).join('')}</div>${S.readOnly?'':button('dissolve-bus','Разделить на независимые связи','Разделить гребёнку','ghost full')}</div>`;}
function v4RenderInspector(){
 if(S.selectedBus){const b=page().buses?.find(x=>x.id===S.selectedBus);if(b){$('#inspector').innerHTML=busPanel(b);$$('[data-unbus]').forEach(bt=>bt.onclick=()=>change(()=>{const e=page().edges.find(e=>e.id===bt.dataset.unbus);delete e.bus;page().buses=page().buses.filter(b=>page().edges.filter(e=>e.bus===b.id).length>1);if(!page().buses.some(b=>b.id===S.selectedBus)){S.selectedBus=null;for(const x of page().edges)if(x.bus&&!page().buses.some(b=>b.id===x.bus))delete x.bus;}}));highlightCommonPorts();return;}}
 if(S.selectedEdges.size>1){const candidates=C.busCandidates(page(),[...S.selectedEdges]);$('#inspector').innerHTML=`<div class="caps">${S.selectedEdges.size} связи</div><h2 class="inspector-title">Общая точка</h2>${candidates.map(c=>`<div class="common-point-info"><span><small>${c.mode==='in'?'Общий вход':'Общий выход'}</small><strong>${esc(c.title)}</strong></span></div>${command('combine-'+c.mode,'bus','Объединить выбранные связи','Создать гребёнку','soft-command')}`).join('')||'<p class="notice">Выбранные связи не имеют общего порта. Выберите линии с одним источником или одним назначением.</p>'}<p class="muted">Shift + щелчок — добавить связь к выделению. Общий порт отмечен оранжевым.</p>`;highlightCommonPorts();return;}
 if(!S.selected.size&&!S.selectedEdge&&!S.selectedDrawing){$('#inspector').innerHTML=`<div class="empty-inspector"><div class="empty-icon">${uiIcon('select')}</div><h3>Выберите элемент</h3><p class="muted">Параметры блока, таблицы или связи появятся здесь.</p></div><div class="inspector-summary"><strong>${esc(page().title)}</strong><small>${S.display?.nodes.length||0} из ${page().nodes.length} блоков показано · ${page().edges.length} связей</small></div><div class="inspector-hints"><p>${uiIcon('magnet')} Привязки настраиваются внизу справа.</p><p>${uiIcon('chain')} Режим цепочки переносит последующие блоки.</p><p>${uiIcon('expand')} Кнопка на блоке сворачивает его продолжение.</p></div>${S.display?.layoutConflicts?.length?'<div class="notice warn">Есть пересекающиеся зафиксированные блоки. Снимите фиксацию для автоматического раздвижения.</div>':''}`;return;}
 v3RenderInspector();const n=selected();
 if(n?.type==='note'&&!S.readOnly)$('#inspector').insertAdjacentHTML('beforeend',`<div class="node-behavior"><label class="check-row"><input type="checkbox" id="node-flow-entry" ${n.flowNode?'checked':''}> Это самостоятельный шаг процесса</label><small>Выключено: примечание сворачивается вместе с подключённым шагом независимо от направления стрелки. Направление самой стрелки не изменяется.</small></div>`);
 if(S.selectedEdge&&!S.readOnly){const es=[S.selectedEdge];const candidates=C.busCandidates(page(),es);const container=$('#inspector');for(const mode of ['out','in']){const bt=container.querySelector(`[data-action="combine-${mode}"]`),c=candidates.find(c=>c.mode===mode);if(bt){bt.disabled=!c||c.count<2;bt.textContent=c?`${mode==='in'?'Общий вход':'Общий выход'}: ${c.title.slice(0,35)} (${c.count})`:'Нет общей точки';}}
 }
 highlightCommonPorts();
}
function arrangeButtons(){return `<div class="notice">Выравнивание действует при перемещении блоков.${command('align-menu','magnet','Настроить привязки','Режимы привязки')}</div>`;}
function renameSheet(id,back){
 const pg=S.project.pages.find(p=>p.id===id);if(!pg||S.readOnly)return;
 inputDialog('Переименовать лист','Название листа',pg.title,title=>{
  if(S.project.pages.includes(pg)&&title!==pg.title)change(()=>{pg.title=title;});
  back?.();
 });
 if(back)currentModal.onDismiss=back;
}
function pagesDialog(){
 modal('Листы документа',`<div class="stack pages-dialog">${S.project.pages.map((p,i)=>`<div class="page-choice-row"><button class="page-choice ${i===S.pageIndex?'is-current':''}" data-switch-page="${i}">${uiIcon('pages')}<span><strong>${esc(p.title)}</strong><small>${p.nodes.length} блоков · ${p.edges.length} связей</small></span>${i===S.pageIndex?uiIcon('check'):''}</button>${S.readOnly?'':`<button type="button" class="page-rename" data-rename-sheet="${esc(p.id)}" title="Переименовать лист" aria-label="Переименовать лист «${esc(p.title)}»">${uiIcon('pen')}</button>`}</div>`).join('')}</div>`,S.readOnly?'':`<button id="pages-add">${uiIcon('zoomIn')} Новый лист</button>`,true);
 const dialog=$('.modal');
 $$('[data-switch-page]',dialog).forEach(b=>b.onclick=()=>{closeModal();switchPage(Number(b.dataset.switchPage));render();fit();});
 $$('[data-rename-sheet]',dialog).forEach(b=>b.onclick=()=>renameSheet(b.dataset.renameSheet,pagesDialog));
 if($('#pages-add'))$('#pages-add').onclick=()=>{closeModal();v3Action('new-page');};
}

document.addEventListener('contextmenu',e=>{
 const tab=e.target.closest?.('[data-footer-page]');if(!tab||S.readOnly||currentModal)return;
 const pg=S.project.pages[Number(tab.dataset.footerPage)];if(!pg)return;
 e.preventDefault();
 const menu=openCanvasMenu('canvas-context',contextCommand('Переименовать лист…','pen','data-rename-footer'),e.clientX,e.clientY);
 $('[data-rename-footer]',menu).onclick=()=>{closeCanvasMenu();renameSheet(pg.id);};
});
function searchDialog(){
 modal('Найти в документе',`<input id="quick-search" placeholder="Блок, № блока или текст таблицы…" value="${esc(S.search)}"><div id="search-results" class="stack material-list" style="margin-top:14px"></div>`,'',true);
 const draw=q=>{
  const query=q.toLowerCase(),number=Number(/^№\s*([1-9]\d*)$/.exec(q.trim())?.[1]);
  const matches=n=>Number.isSafeInteger(number)?n.blockNumber===number:
   (n.title+' '+(n.table?.cells.flat().filter(Boolean).map(c=>c.text).join(' ')||'')).toLowerCase().includes(query);
  const all=S.project.pages.flatMap((p,i)=>p.nodes.filter(matches).map(n=>({p,i,n})));
  $('#search-results').innerHTML=all.slice(0,70).map(({p,i,n})=>`<button data-result-page="${i}" data-result-node="${esc(n.id)}"><span>${richText(n.title.slice(0,150))}<small>${n.blockNumber?`№${n.blockNumber} · `:''}${esc(p.title)}</small></span></button>`).join('')||'<p class="muted">Ничего не найдено.</p>';
  $$('[data-result-node]').forEach(b=>b.onclick=()=>{switchPage(Number(b.dataset.resultPage));S.search=q;closeModal();render();focusNode(b.dataset.resultNode);});
 };
 $('#quick-search').oninput=e=>draw(e.target.value);draw(S.search);$('#quick-search').focus();
}
async function v4Action(a){
 if(a==='align-menu'){openPopover('snap');return;}if(a==='layout-modes'){openPopover('layout');return;}
 if(a==='pages'){closePopover();return pagesDialog();}if(a==='search-dialog'){closePopover();return searchDialog();}
 if(a==='visibility-menu'){openPopover('visibility');return;}
 if(a==='inspector-panels')return inspectorPanelsMenu($('[data-action=inspector-panels]'));
 if(a==='close-inspector-pane'){
  setInspectorPanelVisible(S.inspectorTab,false);
  const next=$(`[data-inspector-tab="${S.inspectorTab}"]`)||$('[data-action=inspector-panels]');
  next.focus();return;
 }
 if(a==='toggle-right'){
  if(!visibleInspectorPanels().length)return inspectorPanelsMenu($('#inspector-toggle'));
  S.rightHidden=!S.rightHidden;applyPanelState();return;
 }
 if(a==='toggle-left')return;
 if(a==='toggle-chain-move'){S.editModes.moveChain=!S.editModes.moveChain;await dbPut('editing-modes-v5',S.editModes);renderDock();toast(S.editModes.moveChain?'Перенос цепочки включён: последующие блоки будут двигаться вместе с выбранным.':'Перенос только выбранных блоков.');return;}
 if(a==='expand-all'||a==='collapse-all'){closePopover();if(!S.readOnly)checkpoint();for(const n of page().nodes)if(n.collapsible){if(a==='expand-all')collapsed().delete(n.id);else collapsed().add(n.id);}for(const n of page().nodes)if(n.table)for(const row of n.table.rowIds)if(rowControlEnabled(n,row)){const key=C.rowKey(n.id,row);if(a==='expand-all')collapsedRows().delete(key);else collapsedRows().add(key);}S.selectedEdge=S.selectedBus=null;S.selectedEdges.clear();render();if(!S.readOnly)changed();else saveReaderRows().catch(()=>{});return;}
 if(a==='bus-add-branch'){if(S.readOnly)return;const b=page().buses.find(b=>b.id===S.selectedBus);if(!b)return;S.addingBus=b.id;S.pendingPort={node:b.hub,port:b.port};renderScene();return;}
 if(a==='bus-add-existing'){if(S.readOnly)return;return busExistingDialog();}
 if(a==='check-materials')return materialCheckDialog();
 if(a==='home'||a==='preview'||a==='menu')closePopover();
 return v3Action(a);
}
function v4OnChange(e){const id=e.target.id;
 if(id==='layout-pipeline-gap'){previewPipelineGap(e.target.value);finishPipelineGap();return;}
 if(id.startsWith('mode-')){const key=id.slice(5);if(Object.hasOwn(S.editModes,key)){S.editModes[key]=key==='gridSize'?Math.max(2,Math.min(500,Number(e.target.value)||20)):e.target.checked;dbPut('editing-modes-v5',S.editModes).catch(()=>{});renderDock();transform();}return;}
 if(id==='layout-space'||id==='layout-compact'){const apply=()=>{if(id==='layout-space'){page().layoutOptions={...page().layoutOptions,autoSpace:e.target.checked};}else S.compact=e.target.checked;};if(S.readOnly){apply();render();}else change(apply);return;}
 if(id==='node-flow-entry'&&selected()&&!S.readOnly){const n=selected();change(()=>n.flowNode=e.target.checked);return;}
 return v3OnChange(e);
}
function v4ChoosePort(node,port){
 if(!S.addingBus)return v3ChoosePort(node,port);
 const b=page().buses.find(x=>x.id===S.addingBus);if(!b||S.readOnly){S.addingBus=null;S.pendingPort=null;return;}
 if(node===b.hub){toast('Выберите порт другого блока; общий порт уже задан.');return;}
 const incoming=b.mode==='in',source=incoming?node:b.hub,target=incoming?b.hub:node,sourcePort=incoming?port:b.port,targetPort=incoming?b.port:port;
 const existing=page().edges.find(e=>e.source===source&&e.target===target&&C.samePort(page().nodes.find(n=>n.id===source),e.sourcePort,sourcePort)&&C.samePort(page().nodes.find(n=>n.id===target),e.targetPort,targetPort));
 change(()=>{if(existing)existing.bus=b.id;else page().edges.push({...makeConnection(source,sourcePort,target,targetPort),bus:b.id});S.selectedBus=b.id;S.selectedEdge=null;S.selectedEdges.clear();S.selected.clear();});
 S.pendingPort={node:b.hub,port:b.port};highlightCommonPorts();updateConnectStatus();toast('Ветвь добавлена. Выберите следующий порт или нажмите Esc.');
}
function v4UpdateConnectStatus(){const el=$('#connect-status');if(!el)return;el.hidden=!S.pendingPort;if(!S.pendingPort)return;const n=page().nodes.find(n=>n.id===S.pendingPort.node),b=page().buses?.find(b=>b.id===S.addingBus);el.textContent=b?(b.mode==='in'?'Общий вход: ':'Общий выход: ')+(n?.title||'')+' · выберите порт новой ветви. Можно добавить несколько. Esc — закончить.':'Начало связи: '+(n?.title||'')+' → выберите порт назначения. Esc — отмена.';}
function v4BusExistingDialog(){const b=page().buses.find(b=>b.id===S.selectedBus);if(!b)return;const incoming=b.mode==='in',key=incoming?'target':'source',pk=incoming?'targetPort':'sourcePort',hub=page().nodes.find(n=>n.id===b.hub);const list=page().edges.filter(e=>e.bus!==b.id&&e[key]===b.hub&&C.samePort(hub,e[pk],b.port,incoming?'left':'right'));
 modal('Добавить связи в гребёнку',`<p class="muted">${incoming?'Общий вход':'Общий выход'}: ${esc(hub.title)}. Направления связей сохраняются.</p><div class="stack">${list.map(e=>`<label class="check-row"><input type="checkbox" data-join-edge="${esc(e.id)}" checked><span>${esc(page().nodes.find(n=>n.id===(incoming?e.source:e.target))?.title||'')} ${e.bus?'· перенести из другой гребёнки':''}</span></label>`).join('')||'<p>Других связей с этим общим портом нет. Используйте «Добавить ветвь».</p>'}</div>`,`<button id="join-existing" class="primary" ${list.length?'':'disabled'}>Добавить выбранные</button>`,true);
 $('#join-existing').onclick=()=>{const ids=$$('[data-join-edge]:checked').map(x=>x.dataset.joinEdge);const p=C.joinBus(page(),b.id,ids);closeModal();change(()=>S.project.pages[S.pageIndex]=p);};}
function v4OnKey(e){if(e.key==='Escape'){S.addingBus=null;S.pendingPort=null;S.guides=[];if(S.popover){closePopover();return;}}if((e.ctrlKey||e.metaKey)&&e.code==='KeyF'&&!S.home&&!e.target.closest?.('input,textarea,[contenteditable=true]')&&!currentModal){e.preventDefault();return searchDialog();}return v3OnKey(e);}
/* Material audit deliberately bypasses preview/object-URL caches. An unknown network
 * result (CORS/auth/timeout) must never be labelled as a missing file. No proxy upload. */
async function checkHTTP(url,{timeout=7000,signal}={}){
 const u=httpURL(url);if(!u)return {state:'invalid',detail:'Некорректный HTTP(S)-адрес'};
 const ctrl=new AbortController(),abort=()=>ctrl.abort(),timer=setTimeout(()=>ctrl.abort(),timeout);signal?.addEventListener('abort',abort,{once:true});
 try{const r=await fetch(u,{method:'HEAD',mode:'cors',credentials:new URL(u).origin===location.origin?'same-origin':'omit',redirect:'manual',referrerPolicy:'no-referrer',cache:'no-store',signal:ctrl.signal});
  if(r.type==='opaque'||r.type==='opaqueredirect'||!r.status)return {state:'unknown',detail:'Скрытый ответ или перенаправление: браузер не раскрывает результат'};
  if(r.status===401||r.status===403)return {state:'denied',detail:'Сервер требует авторизацию / доступ: HTTP '+r.status};
  if(r.status===404||r.status===410)return {state:'missing',detail:'Сервер сообщил отсутствие: HTTP '+r.status};
  if(r.status>=300&&r.status<400)return {state:'unknown',detail:'Перенаправление HTTP '+r.status+' — проверьте конечный адрес'};
  if(r.status===405||r.status===501)return {state:'unknown',detail:'Сервер не поддерживает проверку HEAD'};
  if(r.ok)return {state:'ok',detail:'Ресурс доступен: HTTP '+r.status+' (содержимое не скачивалось)'};
  return {state:'unknown',detail:'Ответ сервера HTTP '+r.status};
 }catch(e){return {state:signal?.aborted?'cancelled':'unknown',detail:signal?.aborted?'Проверка остановлена':e.name==='AbortError'?'Истекло время ожидания':'Нельзя подтвердить из браузера: CORS, сеть или политика доступа'};}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
async function checkMaterial(m,preview=false,{network=true,signal}={}){
 const result={id:m.id,preview,title:m.title,source:!preview&&['page','node','cell'].includes(m.kind)?locationText(m):preview?(m.previewPath||m.previewNativePath||m.previewURL||m.previewAsset||m.previewMaterial||''):(m.path||m.url||m.asset||''),checkedAt:new Date().toISOString()};
 const finish=(state,detail)=>({...result,state,detail});if(signal?.aborted)return finish('cancelled','Проверка остановлена');
 if(!preview&&m.kind==='cell'){const hit=C.cellTarget(S.project,m.target);return finish(hit?'ok':'missing',hit?'Ячейка найдена в таблице':'Целевая ячейка удалена или отсутствует');}
 if(!preview&&(m.kind==='node'||m.kind==='page'||m.url?.startsWith('data:page/id,'))){const hit=C.internalTarget(S.project,m);return finish(hit?'ok':'missing',hit?'Цель найдена внутри документа':'Лист или блок удалён');}
 if(preview&&m.previewMaterial){const other=mat(m.previewMaterial);return finish(other?'unknown':'missing',other?'Превью ссылается на запись реестра: проверьте её результат отдельно':'Запись материала предпросмотра не найдена');}
 const path=materialPath(m,preview),key=m.id+(preview?':preview':'');
 if(nativeAvailable()&&(path||(preview?m.previewNativePath:m.nativePath))){try{const info=await nativeCall('stat',nativeSource(m,preview));return {...result,source:info.nativePath,state:info.state,detail:info.detail};}catch(e){return finish('denied',e.message);}}
 if(DOC.sessionFiles.has(key)&&!DOC.sourceHandles?.has(key)){try{await DOC.sessionFiles.get(key).slice(0,1).arrayBuffer();return finish('session','Выбранный исходный файл читается');}catch{return finish('unreadable','Выбранный исходный файл больше не читается');}}
 const sourceHandle=DOC.sourceHandles?.get(key);if(sourceHandle){try{if(sourceHandle.queryPermission&&await sourceHandle.queryPermission({mode:'read'})!=='granted')return finish('denied','Нет доступа к исходному файлу');const file=await sourceHandle.getFile();return finish('ok','Исходный файл читается · '+file.size+' байт');}catch(e){return finish(e.name==='NotFoundError'?'missing':'unreadable','Исходный файл недоступен: он мог быть перемещён или удалён');}}
 if(path){if(!validRelative(path))return finish('invalid','Некорректный относительный путь');
  if(DOC.root){try{if(await DOC.root.queryPermission({mode:'read'})!=='granted')return finish('denied','Нет разрешения на чтение выбранной папки');const parts=path.replace(/\\/g,'/').split('/').filter(p=>p&&p!=='.');let dir=DOC.root;for(const part of parts.slice(0,-1))dir=await dir.getDirectoryHandle(part,{create:false});const handle=await dir.getFileHandle(parts.at(-1),{create:false});const file=await handle.getFile();return finish('ok','Файл найден в папке · '+file.size+' байт');}catch(e){return finish(e.name==='NotFoundError'?'missing':e.name==='NotAllowedError'?'denied':'unknown',e.name==='NotFoundError'?'По этому пути файла нет':e.name==='NotAllowedError'?'Нет доступа к папке или файлу':String(e.message||e));}}
  if(DOC.files.size){const file=DOC.files.get(path);if(!file)return finish('missing','Нет в выбранном списке папки; для актуальной проверки выберите папку повторно');try{await file.slice(0,1).arrayBuffer();return finish('snapshot','Доступен в выбранном снимке папки; положение на диске проверяется повторным выбором папки');}catch{return finish('unknown','Выбранный файл уже не читается; подключите папку заново');}}
  if(S.project.materialBaseURL&&network)return {...result,...await checkHTTP(new URL(path.split('/').map(encodeURIComponent).join('/'),S.project.materialBaseURL.replace(/\/?$/,'/')).href,{signal})};
  if(DOC.sessionFiles.has(key)){try{await DOC.sessionFiles.get(key).slice(0,1).arrayBuffer();return finish('session','Файл выбран в браузере. Расположение на диске скрыто; для проверки пути подключите папку или откройте Pipeline Studio.exe.');}catch{return finish('unreadable','Выбранный исходный файл больше не читается. Замените источник.');}}
  return finish('folder','Подключите папку документа для проверки относительного пути');
 }
 const asset=preview?m.previewAsset:m.asset;if(asset){if(S.server)return {...result,...await checkHTTP(new URL(legacyAssetURL(m,preview),location.href).href,{signal})};const blob=await dbGet('asset:'+asset);return finish(blob?'ok':'missing',blob?'Встроенное вложение найдено в хранилище':'Встроенное вложение отсутствует');}
 const url=preview?m.previewURL:m.url;if(url){if(!network)return finish('skipped','Сетевые адреса не проверялись');return {...result,...await checkHTTP(url,{signal})};}
 return finish('missing','Для материала не задан файл или адрес');
}
async function checkAllMaterials({materials=S.project.materials,network=true,signal,onProgress=()=>{}}={}){
 const tasks=C.clone(materials).flatMap(m=>[{m,preview:false},...(m.previewPath||m.previewNativePath||m.previewURL||m.previewAsset||m.previewMaterial?[{m,preview:true}]:[])]);let cursor=0,done=0;const results=Array(tasks.length);const docKey=DOC.key;
 async function worker(){while(cursor<tasks.length&&!signal?.aborted){const i=cursor++,t=tasks[i];let row;try{row=await checkMaterial(t.m,t.preview,{network,signal});}catch(e){row={id:t.m.id,title:t.m.title,preview:t.preview,state:'unknown',detail:e.message,checkedAt:new Date().toISOString()};}results[i]=row;if(DOC.key===docKey)S.materialChecks.set(t.m.id+(t.preview?':preview':''),row);done++;onProgress(row,done,tasks.length);}}
 await Promise.all(Array.from({length:Math.min(4,tasks.length)},worker));return results.filter(Boolean);
}
const auditNames={ok:'Доступен',snapshot:'Расположение не подтверждено',session:'Расположение не подтверждено',missing:'Не найден',unreadable:'Файл недоступен',denied:'Нет доступа',unknown:'Не подтверждено',folder:'Нужна папка',skipped:'Не проверялся',cancelled:'Остановлено',invalid:'Ошибка пути'};
function materialCheckDialog(){return registry();}
function legacyMaterialCheckDialog(){
 modal('Проверка материалов',`<p class="muted">Проверяется наличие файлов по записанным путям, а не старые открытые копии. Содержимое документов и видео не загружается целиком.</p><div class="audit-controls"><label class="check-row"><input id="audit-network" type="checkbox" checked> Проверять HTTP(S)-адреса запросом HEAD</label><button id="audit-run" class="primary">${uiIcon('check')} Проверить</button><button id="audit-stop" hidden>Остановить</button></div><p id="audit-progress" role="status" class="muted">Папка: ${esc(DOC.folderName||DOC.root?.name||'не выбрана')}. Результаты относятся к моменту проверки.</p><div class="audit-results" id="audit-results"></div><p class="popover-note">Запрет CORS, перенаправление или тайм-аут — это «Не подтверждено», а не «Не найден». При выборе папки без файлового API доступен только снимок списка файлов.</p>`,`<button id="audit-export" disabled>${uiIcon('save')} Сохранить отчёт JSON</button>`);
 let ctrl=null,rows=[];const draw=()=>{$('#audit-results').innerHTML=rows.map((r,i)=>`<div class="audit-row"><span class="audit-state state-${esc(r.state)}">${esc(auditNames[r.state]||r.state)}</span><div><strong>${esc(r.title)}${r.preview?' · PDF-превью':''}</strong><code>${esc(r.source||'')}</code><small>${esc(r.detail)}</small></div>${!S.readOnly?`<button class="ui-command" data-audit-edit="${i}" title="Изменить путь">${uiIcon('edit')}</button>`:''}</div>`).join('');$$('[data-audit-edit]').forEach(bt=>bt.onclick=()=>{ctrl?.abort();editMaterial(rows[Number(bt.dataset.auditEdit)].id);});};
 $('#audit-run').onclick=async()=>{
  const network=$('#audit-network').checked;ctrl=new AbortController();rows=[];$('#audit-run').disabled=true;$('#audit-export').disabled=true;$('#audit-stop').hidden=false;$('#audit-network').disabled=true;
  // Ask once under explicit user action. Checks themselves never request permission repeatedly.
  if(DOC.root)try{if(await DOC.root.queryPermission({mode:'read'})!=='granted')await DOC.root.requestPermission({mode:'read'});}catch{}
  const modalAtStart=currentModal;
  const complete=await checkAllMaterials({network,signal:ctrl.signal,onProgress:(row,done,total)=>{if(currentModal!==modalAtStart){ctrl.abort();return;}rows.push(row);draw();$('#audit-progress').textContent=`Проверено ${done} из ${total}`;}});
  if(currentModal!==modalAtStart)return;rows=complete;draw();const bad=rows.filter(r=>r.state==='missing'||r.state==='invalid').length,ok=rows.filter(r=>r.state==='ok').length;$('#audit-progress').textContent=`${ctrl.signal.aborted?'Остановлено. ':''}Проверено: ${rows.length}. Подтверждено: ${ok}. Не найдено / неверный путь: ${bad}. Остальные результаты требуют внимания.`;$('#audit-run').disabled=false;$('#audit-export').disabled=!rows.length;$('#audit-network').disabled=false;$('#audit-stop').hidden=true;
 };$('#audit-stop').onclick=()=>ctrl?.abort();$('#audit-export').onclick=()=>download(new Blob([JSON.stringify({document:S.project.title,checkedAt:new Date().toISOString(),results:rows},null,2)],{type:'application/json'}),'materials-check.json');
}

/* V5: all bus creation routes edit the same entity; selection is never a graph mutation. */
Object.assign(UI_ICONS,{lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',wire:'<path d="M2 17h4a4 4 0 0 0 4-4V9a4 4 0 0 1 4-4h8"/>',trash:'<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',duplicate:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5V3H3v13h2m6-2h7m-3.5-3.5v7"/>',chevronDown:'<path d="m6 9 6 6 6-6"/>'});
Object.assign(S,{inspectorSections:{},placement:null,addingBusPair:null});
const typeLabels={label:'Кулиса',comment:'Комментарий',block:'Этап',decision:'Условие',note:'Примечание',text:'Текстовое поле',table:'Таблица',image:'Изображение',ellipse:'Событие'};
function iconSource(ic){return ic.src||assetURL(mat(ic.material))||'';}
const blockFunctions={block:'Обычный блок',text:'Текстовое поле',label:'Кулиса',decision:'Условие',comment:'Комментарий',note:'Примечание (старый тип)'};
const blockShapes={auto:'По типу блока',rectangle:'Прямоугольник',rounded:'Скруглённый',circle:'Круг',oval:'Овал',diamond:'Ромб',trapezoid:'Трапеция',triangle:'Треугольник',hexagon:'Шестиугольник',parallelogram:'Параллелограмм'};
const blockVisual = n => C.customBlockData(n)?'custom':C.nodeOutline(n)?n.shape:'auto';
const blockShapeCaption=n=>n.type==='text'&&blockVisual(n)==='auto'?'Без контура':C.customBlockData(n)?.definition.name||blockShapes[blockVisual(n)];
const savedBlocks=()=>S.project?.settings?.blockLibrary||[];
function blockOutline(shape,fill,stroke){
 const outline=Array.isArray(shape)?shape:Object.hasOwn(C.nodeOutlines,shape)?C.nodeOutlines[shape]:null;
 if(!outline)return '';
 const circle=outline==='circle';
 const form=Array.isArray(outline)?`<polygon points="${outline.map(([x,y])=>`${x*100},${y*100}`).join(' ')}"/>`:outline==='rounded'?'<rect width="100" height="100" rx="9"/>':'<ellipse cx="50" cy="50" rx="50" ry="50"/>';
 return `<svg class="block-outline" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="${circle?'xMidYMid meet':'none'}" fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="1.3">${form}</svg>`;
}
function blockThumbnail(def){
 const {width,height}=def.size,{fill,stroke}={...C.defaultBlockStyle,...def.style};
 return `<div class="block-thumbnail" aria-hidden="true"><div style="width:${Math.min(152,58*width/height)}px;height:${Math.min(58,152*height/width)}px">${blockOutline(def.outline,fill,stroke)}</div></div>`;
}
function makeCustomBlock(def){
 const n=makeNode(def.type,0,0);
 Object.assign(n,C.defaultBlockStyle,def.style,{title:def.text||'',w:def.size.width,h:def.size.height,customBlock:C.clone(def)});
 return n;
}
function placeCustomBlock(def){
 if(S.readOnly)return;
 cancelConnectionCommand();
 closeModal();
 startPlacement(makeCustomBlock(def));
}
function downloadBlockDefinition(def){
 download(new Blob([JSON.stringify(def,null,2)+'\n'],{type:'application/json'}),def.id+'.pipeline-block.json');
}
function blockLibrary(view={}){
 if(S.readOnly||!S.project)return;
 finishQuickEdit();
 const state={section:view.section||(savedBlocks().length?'library':'examples'),query:view.query||''};
 const back=()=>blockLibrary(state);
 modal('Пользовательские блоки',`<div class="block-library">
  <div class="block-library-tools">
   <div class="block-library-tabs" role="group" aria-label="Раздел библиотеки">
    <button type="button" data-block-catalog="library">Мои блоки <small id="block-library-count"></small></button>
    <button type="button" data-block-catalog="examples">Примеры</button>
   </div>
   <div class="block-library-actions">
    <button type="button" id="block-library-import">${uiIcon('download')} Импорт JSON</button>
    <button type="button" id="block-library-new" class="primary">${uiIcon('zoomIn')} Новый блок</button>
   </div>
  </div>
  <input id="block-library-search" aria-label="Поиск по библиотеке" placeholder="Поиск по названию или ID" value="${esc(state.query)}">
  <div class="block-library-grid" id="block-library-grid"></div>
 </div>`);
 const dialog=$('.modal'),grid=$('#block-library-grid'),search=$('#block-library-search');
 dialog.classList.add('block-library-dialog');
 const exampleMode=()=>state.section==='examples';
 const source=()=>exampleMode()?C.blockExamples:savedBlocks();
 const edit=(def,extra={})=>blockDesigner(def,{view:state,...extra});
 const renderCards=()=>{
  const query=state.query.trim().toLowerCase();
  const matches=source().filter(def=>(def.name+' '+def.id).toLowerCase().includes(query));
  $('#block-library-count').textContent=savedBlocks().length;
  for(const tab of $$('[data-block-catalog]',dialog))tab.setAttribute('aria-pressed',String(tab.dataset.blockCatalog===state.section));
  grid.innerHTML=matches.map(def=>`<article class="block-library-card" data-block-card="${esc(def.id)}">
   ${blockThumbnail(def)}
   <div class="block-card-title"><strong title="${esc(def.name)}">${esc(def.name)}</strong><small>${C.blockFunctions[def.type||'block']} · ${def.size.width} × ${def.size.height}</small></div>
   <div class="block-card-actions">
    <button type="button" data-block-command="place">${uiIcon('zoomIn')} Вставить</button>
    <button type="button" data-block-command="edit" title="${exampleMode()?'Создать на основе примера':'Изменить определение'}" aria-label="${exampleMode()?'Создать на основе примера':'Изменить определение'}">${uiIcon('edit')}</button>
    <button type="button" data-block-command="download" title="Скачать JSON" aria-label="Скачать JSON">${uiIcon('download')}</button>
    ${exampleMode()?'':`<button type="button" data-block-command="remove" title="Убрать из библиотеки" aria-label="Убрать из библиотеки">${uiIcon('trash')}</button>`}
   </div>
  </article>`).join('')||`<p class="block-library-empty">${query?'Блоки не найдены.':'Здесь появятся сохранённые блоки.'}</p>`;
 };
 for(const tab of $$('[data-block-catalog]',dialog))tab.onclick=()=>{state.section=tab.dataset.blockCatalog;renderCards();};
 search.oninput=()=>{state.query=search.value;renderCards();};
 $('#block-library-new').onclick=()=>edit();
 $('#block-library-import').onclick=caught(async()=>{
  const [file]=await pickFiles('.json,application/json',false);
  if(!file||!dialog.isConnected)return;
  if(file.size>65536)return toast('Файл описания блока должен быть меньше 64 КБ');
  const json=await file.text();
  if(dialog.isConnected)edit(undefined,{json});
 });
 grid.onclick=e=>{
  const action=e.target.closest('[data-block-command]'),card=action?.closest('[data-block-card]');
  const def=source().find(item=>item.id===card?.dataset.blockCard);
  if(!def)return;
  if(action.dataset.blockCommand==='place')return placeCustomBlock(def);
  if(action.dataset.blockCommand==='download')return downloadBlockDefinition(C.validateBlockDefinition(def).definition);
  if(action.dataset.blockCommand==='edit'){
   if(exampleMode()){
    const id=savedBlocks().some(item=>item.id===def.id)?C.uid('block'):def.id;
    return edit({...def,id});
   }
   return edit(def,{originalId:def.id});
  }
  if(action.dataset.blockCommand==='remove'){
   confirmDialog('Убрать блок из библиотеки?',`«${def.name}» исчезнет из списка. Размещённые блоки сохранят свой контур.`,()=>{
    change(()=>S.project.settings.blockLibrary=savedBlocks().filter(item=>item.id!==def.id));
    back();
   });
   currentModal.onDismiss=back;
  }
 };
 renderCards();
}
function defaultBlockDefinition(){
 return {format:C.blockFormat,version:C.blockVersion,id:C.uid('block'),name:'Мой блок',type:'block',size:{width:220,height:100},
  outline:[[.12,0],[.88,0],[1,.5],[.88,1],[.12,1],[0,.5]],style:{fill:'#eef1ff',stroke:'#6979b4',color:'#263859'}};
}
function drawingBlockDefinition(drawing){
 const def=defaultBlockDefinition(),{w,h}=drawingBounds(drawing.points);
 const scale=Math.min(1,1200/Math.max(1,w),800/Math.max(1,h));
 def.name=drawing.type==='ellipse'?'Эллипс':'Прямоугольник';
 def.size={width:Math.max(40,Math.round(w*scale)),height:Math.max(28,Math.round(h*scale))};
 def.style.fill='transparent';
 if(/^#[a-f0-9]{6}$/i.test(drawing.color||''))def.style.stroke=drawing.color;
 def.outline=drawing.type==='ellipse'?Array.from({length:32},(_,i)=>{
  const angle=i*Math.PI/16;
  return [Math.cos(angle),Math.sin(angle)].map(value=>Math.round((.5+.5*value)*1e6)/1e6);
 }):C.clone(C.nodeOutlines.rectangle);
 return def;
}
function blockDesigner(def,{view,originalId,json}={}){
 const ctx=operationContext();
 let draft=C.clone(def||defaultBlockDefinition()),mode=json===undefined?'design':'json',selectedVertex=0,drag=null;
 const serialize=()=>JSON.stringify(draft,null,2);
 modal(originalId?'Изменить пользовательский блок':'Конструктор блока',`<div class="block-designer">
  <div class="block-designer-tabs" role="group" aria-label="Режим конструктора">
   <button type="button" data-block-mode="design">${uiIcon('pen')} Контур</button>
   <button type="button" data-block-mode="json">${uiIcon('data')} JSON</button>
  </div>
  <div id="block-design" class="block-design-grid">
   <div class="block-design-preview">
    <div class="outline-surface">
     <div id="block-outline-box"><svg id="block-outline-editor" viewBox="-4 -4 108 108" preserveAspectRatio="none" tabindex="0" role="group" aria-label="Редактор вершин контура"></svg><div id="block-outline-text" aria-hidden="true"></div></div>
    </div>
    <div class="outline-controls">
     <label>Вершина <select id="block-vertex"></select></label>
     <button type="button" id="block-vertex-add">${uiIcon('zoomIn')} Добавить вершину</button>
     <button type="button" id="block-vertex-remove" title="Удалить выбранную вершину" aria-label="Удалить выбранную вершину">${uiIcon('trash')}</button>
    </div>
    <small class="outline-help">Тяните точки мышью или двигайте стрелками с клавиатуры.</small>
   </div>
   <div class="block-definition-fields stack">
    <label class="field">Название<input id="block-def-name" maxlength="80"></label>
    <label class="field">ID<input id="block-def-id" maxlength="64" spellcheck="false"></label>
    <label class="field">Функциональный тип<select id="block-def-type">${Object.entries(C.blockFunctions).map(([id,title])=>`<option value="${id}">${title}</option>`).join('')}</select></label>
    <div class="grid2"><label class="field">Ширина<input id="block-def-width" type="number" min="40" max="1200"></label><label class="field">Высота<input id="block-def-height" type="number" min="28" max="800"></label></div>
    <label class="field">Текст при вставке<textarea id="block-def-text" rows="2" maxlength="3000"></textarea></label>
    <div class="block-designer-colors">${[['fill','Заливка'],['stroke','Обводка'],['color','Текст']].map(([key,title])=>`<label class="field">${title}<input type="color" data-block-style="${key}"></label>`).join('')}</div>
    <details class="block-designer-ports">
     <summary>Область текста, %</summary>
     <label class="check-row"><input type="checkbox" id="block-area-auto"> Подобрать автоматически</label>
     <div class="grid2">${['X','Y','Ширина','Высота'].map((label,index)=>`<label class="field">${label}<input type="number" step="0.1" min="${index<2?0:4}" max="100" data-block-area="${index}"></label>`).join('')}</div>
    </details>
    <details class="block-designer-ports"><summary>Положение портов, %</summary><div class="grid2">${[['left','Слева'],['right','Справа'],['top','Сверху'],['bottom','Снизу']].map(([id,label])=>`<label class="field">${label}<input type="number" step="1" min="0" max="100" placeholder="Авто" data-block-port="${id}"></label>`).join('')}</div></details>
   </div>
  </div>
  <label class="field" id="block-json-panel" hidden>Описание блока<textarea id="block-def-json" rows="16" spellcheck="false" aria-label="Описание блока в JSON"></textarea></label>
  <p id="block-def-feedback" role="status" hidden></p>
 </div>`,`<button type="button" id="block-def-download">${uiIcon('download')} Скачать JSON</button><span class="spacer"></span><button type="button" id="block-def-place">Сохранить и вставить</button><button type="button" id="block-def-save" class="primary">Сохранить</button>`);
 const dialog=$('.modal'),svg=$('#block-outline-editor'),outlineBox=$('#block-outline-box'),textBox=$('#block-outline-text');
 const raw=$('#block-def-json'),feedback=$('#block-def-feedback'),vertex=$('#block-vertex'),add=$('#block-vertex-add'),remove=$('#block-vertex-remove');
 const save=$('#block-def-save'),place=$('#block-def-place'),exportButton=$('#block-def-download');
 const form=['name','id','type','width','height','text'].map(key=>[key,$('#block-def-'+key)]);
 const styleInputs=$$('[data-block-style]',dialog),portInputs=$$('[data-block-port]',dialog);
 const autoArea=$('#block-area-auto'),areaInputs=$$('[data-block-area]',dialog);
 const defaultStyle=C.defaultBlockStyle;
 dialog.classList.add('block-designer-dialog');
 const back=()=>{if(view)blockLibrary(view);};
 currentModal.onDismiss=back;
 raw.value=json??serialize();
 const initial=raw.value;let valid=null;
 const mountForm=()=>{
  for(const [key,input] of form)input.value=draft.size[key]??draft[key]??'';
  for(const input of styleInputs){
   const key=input.dataset.blockStyle,value=draft.style?.[key];
   input.value=value?.startsWith('#')?value:defaultStyle[key];
  }
  for(const input of portInputs){
   const value=draft.ports?.[input.dataset.blockPort];
   input.value=value===undefined?'':Math.round(value*10000)/100;
  }
 };
 const renderContour=data=>{
  const points=draft.outline,style={...defaultStyle,...draft.style};
  selectedVertex=Math.min(selectedVertex,points.length-1);
  const old=vertex.value;vertex.replaceChildren(...points.map(([x,y],index)=>new Option(`${index+1} · ${Math.round(x*100)}%, ${Math.round(y*100)}%`,index)));
  vertex.value=String(selectedVertex);if(old!==vertex.value&&document.activeElement===vertex)vertex.focus();
  outlineBox.style.setProperty('--outline-ratio',Math.max(.55,Math.min(4,(draft.size.width||220)/(draft.size.height||100))));
  svg.innerHTML=`<polygon points="${points.map(([x,y])=>`${x*100},${y*100}`).join(' ')}" fill="${esc(style.fill)}" stroke="${esc(style.stroke)}" stroke-width="2"/>
   ${data?C.ports({type:data.definition.type,customBlock:data.definition,w:data.definition.size.width,h:data.definition.size.height}).map(p=>`<circle class="outline-port" cx="${p.x*100}" cy="${p.y*100}" r="1.8"/>`).join(''):''}
   ${points.map(([x,y],index)=>`<circle data-block-vertex="${index}" cx="${x*100}" cy="${y*100}" r="3" class="${index===selectedVertex?'is-active':''}"><title>Вершина ${index+1}</title></circle>`).join('')}`;
  if(data){
   const [x,y,w,h]=data.textBox;
   textBox.style.cssText=`left:${(x*100+4)/1.08}%;top:${(y*100+4)/1.08}%;width:${w*100/1.08}%;height:${h*100/1.08}%;color:${style.color}`;
   textBox.textContent=draft.text||'Текст блока';
  }
  autoArea.checked=!draft.textArea;
  for(const [index,input] of areaInputs.entries()){
   input.disabled=autoArea.checked;
   if(document.activeElement!==input){
    const value=(draft.textArea||data?.textBox)?.[index];
    input.value=Number.isFinite(value)?Math.round(value*10000)/100:'';
   }
  }
  textBox.hidden=!data;
  add.disabled=points.length>=C.maxBlockVertices;remove.disabled=points.length<=3;
 };
 const validate=()=>{
  let data,error='';
  try{
   if(raw.value.length>65536)throw Error('Описание блока должно быть меньше 64 КБ');
   if(mode==='json'){
    let parsed;try{parsed=JSON.parse(raw.value);}catch(err){throw Error('Ошибка JSON. '+err.message);}
    data=C.validateBlockDefinition(parsed);draft=C.clone(data.definition);
   }else data=C.validateBlockDefinition(draft);
  }catch(err){error=err.message;}
  valid=data?.definition||null;
  if(valid&&savedBlocks().some(item=>item.id===valid.id&&item.id!==originalId))error='ID уже используется. Укажите другой ID для нового блока.';
  if(valid&&!originalId&&savedBlocks().length>=C.maxBlockLibrary)error='Библиотека заполнена. Освободите место для нового блока.';
  feedback.hidden=!error;feedback.textContent=error;
  save.disabled=place.disabled=!valid||!!error;exportButton.disabled=!valid;
  if(mode==='design')renderContour(data);
 };
 const sync=()=>{raw.value=serialize();validate();};
 const switchMode=next=>{
  if(next==='design'&&mode==='json'&&!valid){raw.focus();return;}
  if(next==='design')mountForm();
  mode=next;
  $('#block-design').hidden=mode!=='design';$('#block-json-panel').hidden=mode!=='json';
  for(const tab of $$('[data-block-mode]',dialog))tab.setAttribute('aria-pressed',String(tab.dataset.blockMode===mode));
  validate();
 };
 for(const tab of $$('[data-block-mode]',dialog))tab.onclick=()=>switchMode(tab.dataset.blockMode);
 for(const [key,input] of form)input.oninput=()=>{
  if(key==='width'||key==='height')draft.size[key]=input.valueAsNumber;
  else draft[key]=input.value;
  sync();
 };
 for(const input of styleInputs)input.oninput=()=>{draft.style||={};draft.style[input.dataset.blockStyle]=input.value;sync();};
 for(const input of portInputs)input.oninput=()=>{
  draft.ports||={};
  if(input.value==='')delete draft.ports[input.dataset.blockPort];else draft.ports[input.dataset.blockPort]=input.valueAsNumber/100;
  sync();
 };
 autoArea.onchange=()=>{
  if(autoArea.checked)delete draft.textArea;
  else draft.textArea=[...(valid?C.validateBlockDefinition(valid).textBox:[.25,.25,.5,.5])];
  sync();
 };
 for(const [index,input] of areaInputs.entries())input.oninput=()=>{
  draft.textArea[index]=input.valueAsNumber/100;
  sync();
 };
 vertex.onchange=()=>{selectedVertex=Number(vertex.value);validate();};
 add.onclick=()=>{
  const p=draft.outline[selectedVertex],q=draft.outline[(selectedVertex+1)%draft.outline.length];
  draft.outline.splice(++selectedVertex,0,p.map((value,i)=>(value+q[i])/2));sync();svg.focus();
 };
 const dropVertex=()=>{
  if(draft.outline.length<=3)return;
  draft.outline.splice(selectedVertex,1);sync();svg.focus();
 };
 remove.onclick=dropVertex;
 svg.onpointerdown=e=>{
  const vertex=e.target.closest('[data-block-vertex]');
  if(e.button!==0||drag||!vertex)return;
  e.preventDefault();selectedVertex=Number(vertex.dataset.blockVertex);svg.focus();
  drag=e.pointerId;svg.setPointerCapture(drag);validate();
 };
 svg.onpointermove=e=>{
  if(drag!==e.pointerId)return;
  const r=svg.getBoundingClientRect(),steps=e.shiftKey?1000:100;
  const position=(p,start,length)=>Math.round(Math.max(0,Math.min(1,1.08*(p-start)/length-.04))*steps)/steps;
  draft.outline[selectedVertex]=[position(e.clientX,r.left,r.width),position(e.clientY,r.top,r.height)];sync();
 };
 svg.onpointerup=svg.onpointercancel=svg.onlostpointercapture=e=>{if(drag===e.pointerId)drag=null;};
 svg.onkeydown=e=>{
  const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
  if(e.key==='Delete'){e.preventDefault();e.stopPropagation();dropVertex();return;}
  if(!delta)return;
  e.preventDefault();e.stopPropagation();
  draft.outline[selectedVertex]=draft.outline[selectedVertex].map((value,i)=>Math.max(0,Math.min(1,Math.round((value+delta[i]*(e.shiftKey?.05:.01))*1000)/1000)));sync();
 };
 raw.oninput=validate;
 const persist=(insert=false)=>{
  if(save.disabled||!valid||!contextCurrent(ctx)||S.readOnly)return;
  const result=C.clone(valid);
  change(()=>{
   S.project.settings||={};
   const next=[...savedBlocks()],index=next.findIndex(item=>item.id===originalId);
   if(index<0)next.push(result);else next[index]=result;
   S.project.settings.blockLibrary=next;
  });
  if(insert)placeCustomBlock(result);
  else{closeModal();blockLibrary({section:'library'});}
 };
 save.onclick=()=>persist();place.onclick=()=>persist(true);exportButton.onclick=()=>{if(valid)downloadBlockDefinition(valid);};
 guardDraftClose(dialog,()=>raw.value!==initial,()=>persist(),()=>{closeModal();back();});
 mountForm();switchMode(mode);
}
function blockTypeDialog(){
 const n=selected(),pageId=page().id;
 if(!n||n.editLocked||S.readOnly||!Object.hasOwn(blockFunctions,n.type)||n.table)return;
 const initial=blockVisual(n),current=C.customBlockData(n)?.definition;
 const definitions=new Map(savedBlocks().map(def=>['custom:'+def.id,def]));
 if(current)definitions.set('custom',current);
 const choice=(id,title,outline)=>`<label class="block-shape-option"><input type="radio" name="block-shape" value="${esc(id)}" ${initial===id?'checked':''}><span class="block-shape-card">${blockOutline(outline,'#eff2ff','#6272b5')}<span>${esc(title)}</span></span></label>`;
 modal('Тип и форма блока',`<div class="stack">
  <label class="field">Функциональный тип<select id="block-function">${Object.entries(blockFunctions).filter(([id])=>id!=='note'||n.type==='note').map(([id,title])=>`<option value="${id}" ${n.type===id?'selected':''}>${title}</option>`).join('')}</select></label>
  <fieldset class="block-shapes"><legend>Внешний вид</legend><div class="block-shape-grid">${Object.entries(blockShapes).map(([id,title])=>choice(id,title,id==='auto'?'rounded':id)).join('')}</div></fieldset>
  ${definitions.size?`<fieldset class="block-shapes" id="custom-shape-choices"><legend>Пользовательские контуры</legend><div class="block-shape-grid">${[...definitions].map(([id,def])=>choice(id,id==='custom'?def.name+' · текущий':def.name,def.outline)).join('')}</div></fieldset>`:''}
 </div>`,
 '<button id="block-type-apply" class="primary">Применить</button>',true,'block-type-editor');
 const typeInput=$('#block-function'),autoInput=$('input[name="block-shape"][value="auto"]'),autoCard=autoInput.nextElementSibling;
 const previewDefault=()=>{
  const text=typeInput.value==='text',shape=typeInput.value==='decision'?'diamond':'rounded';
  autoCard.firstElementChild.outerHTML=text?uiIcon('text'):blockOutline(shape,'#eff2ff','#6272b5');
  $('span',autoCard).textContent=text?'Без контура':blockShapes.auto;
  for(const input of $$('input[name="block-shape"]',$('.modal'))){
   if(input===autoInput)continue;
   input.disabled=text;
   input.closest('label').hidden=text;
  }
  if(text)autoInput.checked=true;
  const custom=$('#custom-shape-choices');
  if(custom){
   custom.disabled=custom.hidden=text||typeInput.value==='label';
   if(custom.hidden&&$('input:checked',custom))autoInput.checked=true;
  }
 };
 typeInput.onchange=previewDefault;previewDefault();
 $('#block-type-apply').onclick=()=>{
  const type=$('#block-function').value,shape=$('input[name="block-shape"]:checked',$('.modal')).value;
  const pg=page(),real=pg.id===pageId&&pg.nodes.find(item=>item.id===n.id);
  if(!real||real.editLocked||S.readOnly)return closeModal();
  if(type===real.type&&shape===blockVisual(real))return closeModal();
  const next=type===real.type?C.clone(pg):C.convertNode(pg,real.id,type);
  const updated=next.nodes.find(item=>item.id===real.id);
  delete updated.shape;delete updated.customBlock;
  if(definitions.has(shape))updated.customBlock=C.clone(definitions.get(shape));
  else if(shape!=='auto')updated.shape=shape;
  if(type==='label'&&type!==real.type)Object.assign(updated,{collapsible:false,autoSize:false,labelMode:'sign',labelMembers:[]});
  if(type!=='label'&&real.type==='label'){delete updated.labelMode;delete updated.labelMembers;delete updated.labelPolygon;}
  closeModal();
  change(()=>S.project.pages[S.pageIndex]=next);
 };
}
function blockShapeText(n){
 const custom=C.customBlockData(n);
 if(custom){
  const [left,top,x,y]=custom.textBox;
  return {x,y,offsetX:left+x/2-.5,offset:top+y/2-.5};
 }
 if(!C.nodeOutline(n))return null;
 const shape=n.shape;
 if(shape==='circle'){
  const side=Math.min(n.w,n.h);
  return {x:.68*side/n.w,y:.68*side/n.h};
 }
 if(shape==='triangle')return {x:.47,y:.24,offset:.21};
 if(shape==='diamond')return {x:.55,y:.42};
 if(shape==='oval')return {x:.69,y:.68};
 if(shape==='trapezoid'||shape==='parallelogram')return {x:.55,y:.85};
 if(shape==='hexagon')return {x:.64,y:.76};
 return null;
}
Object.assign(UI_ICONS,{checklist:'<path d="m3 6 2 2 4-4m-6 9 2 2 4-4m3-4h9m-9 7h9m-9 5h9"/>',label:'<path d="M3 4h18M4 4v15h5l-2-5c3-2 5-6 5-10 0 4 2 8 5 10l-2 5h5V4M4 14h3m10 0h3"/>'});
const labelModes={sign:'Вывеска',frame:'Подложка',hidden:'Невидимая группа'};
const workflowFeatures={development:'Режим готовности'};
function featureEnabled(id){return S.project?.settings?.features?.[id]===true;}
function projectFeatureSettings(){
 const project=S.project;
 modal('Настройки проекта',Object.entries(workflowFeatures).map(([id,title])=>
  `<label class="check-row project-feature"><input type="checkbox" data-project-feature="${id}" ${featureEnabled(id)?'checked':''}><span>${title}</span></label>`
 ).join(''),'<button id="apply-project-features" class="primary">Применить</button>',true);
 $('#apply-project-features').onclick=()=>{
  const features=Object.fromEntries($$('[data-project-feature]',$('.modal')).map(el=>[el.dataset.projectFeature,el.checked]));
  closeModal();if(S.project!==project||S.readOnly||Object.entries(features).every(([id,value])=>featureEnabled(id)===value))return;
  change(()=>{project.settings||={};project.settings.features={...project.settings.features,...features};});
 };
}
function labelButton(n,action,icon,title){
 return `<button type="button" class="label-command" ${nodeControlAttributes(n,'label-'+action)} data-label-command="${action}" data-label-id="${esc(n.id)}" aria-label="${esc(title)}" title="${nodeControlTitle(n,title)}">${uiIcon(icon)}</button>`;
}
function nodeResizeHandles(n,sides){
 return sides.map(dir=>`<span class="resize node-resize node-resize-${dir}" data-resize="${esc(n.id)}" data-resize-side="${dir}"></span>`).join('');
}
const nodeResizeSides=['nw','n','ne','e','se','s','sw','w'];
function blockNumberHTML(n,print){
 if(!S.visibility.blockNumbers||print||n._ghost||!n.blockNumber)return '';
 return `<span class="node-block-number" data-block-number="${n.blockNumber}">№${n.blockNumber}</span>`;
}
function labelNodeHTML(n,print,pg){
 const collapsed=!!n._labelCollapsed,hidden=n.labelMode==='hidden'&&!collapsed,frame=n.labelMode==='frame'&&!collapsed;
 const picked=!print&&S.selected.has(n.id),canEdit=!S.readOnly&&!n.editLocked&&!print&&!n._ghost;
 const group=n.labelMembers?.length>0&&!n._ghost,caption=esc(n.title||'Кулиса');
 const controls=group&&!print&&(!hidden||!S.readOnly)?`<span class="label-tools">${labelButton(n,'scope','target','Изолировать кулису')}${S.display?.labelScope===n.id?'':labelButton(n,'fold',collapsed?'chevronRight':'chevronDown',collapsed?'Развернуть кулису':'Свернуть кулису')}</span>`:'';
 const handles=canEdit&&!collapsed&&!n.locked?nodeResizeHandles(n,nodeResizeSides):'';
 const progress=group&&featureEnabled('development')&&C.labelReadiness(pg,n.id);
 const ready=progress?.total?`<small class="label-readiness" title="Готовые задачи в кулисе">${progress.done} / ${progress.total} готово</small>`:'';
 const body=hidden?(canEdit?`<span class="label-invisible-handle" title="${caption}" aria-label="${caption}">${uiIcon('label')}</span>`:''):`<div class="label-caption node-label" style="text-align:${esc(n.align||'left')};font-weight:${n.bold?'700':'400'};font-style:${n.italic?'italic':'normal'};text-decoration:${n.underline?'underline':'none'}">${label(n)||'Кулиса'}${collapsed?`<small>${n.hiddenCount}</small>`:''}${ready}</div>`;
 const border=borderVariables(n),ids=!print&&!hidden&&S.visibility.sources!==false&&sourceBadgeMode(n)!=='hidden'?(n.materials||[]).filter(findMaterial):[];
 return `<div class="node label-node ${border?'styled-border':''} ${frame?'label-framed':''} ${hidden?'label-invisible':''} ${collapsed?'label-folded':''} ${picked?'selected':''}" data-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px;font-size:${n.fontSize||14}px;color:${esc(n.color||'#24324a')};--label-stroke:${esc(n.stroke||'#9baed0')};${border}">${body}${hidden?'':blockNumberHTML(n,print)}${ids.length?sourceBadgeHTML(n,ids,sourceBadgePosition(n)):''}${controls}${handles}</div>`;
}
function labelFrames(display){
 return display.nodes.filter(n=>n.type==='label'&&n.labelMode==='frame'&&!n._labelCollapsed).map(n=>{
  const fill=esc(n.fill||'#eaf0fc'),stroke=esc(n.stroke||'#9baed0'),polygon=C.labelPolygon(n);
  const outline=polygon?`<svg class="block-outline" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="${polygon.map(p=>p.join(',')).join(' ')}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/></svg>`:blockVisual(n)==='auto'?`<svg class="block-outline" viewBox="0 0 ${n.w} ${n.h}" preserveAspectRatio="none"><rect width="${n.w}" height="${n.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/></svg>`:blockOutline(blockVisual(n),fill,stroke);
  return `<div data-label-frame="${esc(n.id)}" class="label-frame ${borderVariables(n)?'styled-border':''}" aria-hidden="true" style="${borderVariables(n)}left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">${outline}</div>`;
 }).join('');
}
function renderLabelFrameGeometry(node){
 const frame=$('[data-label-frame="'+CSS.escape(node.id)+'"]');if(!frame)return;
 Object.assign(frame.style,{left:node.x+'px',top:node.y+'px',width:node.w+'px',height:node.h+'px'});
}
function currentLabelScope(){
 const scope=S.labelScope;if(!scope||scope.project!==S.project?.id||scope.page!==page().id)return null;
 const node=page().nodes.find(n=>n.type==='label'&&n.id===scope.id);
 return node&&C.labelMemberIds(page(),node.id).size?node:null;
}
function renderLabelScope(){
 const host=$('#label-scope');if(!host)return;
 const node=currentLabelScope();host.hidden=!node;
 if(node)setSceneMarkup(host,`<button type="button" id="label-scope-exit">${uiIcon('chevronLeft')} ${S.labelScope?.back.scope?'Назад':'Вся схема'}</button><strong>${esc(node.title||'Кулиса')}</strong>`);
}
function openLabelScope(pg,node){
 if(!C.labelMemberIds(pg,node.id).size)return;
 if(currentLabelScope()?.id===node.id&&page()===pg)return;
 const back={index:S.pageIndex,view:{...S.view},scope:currentLabelScope()?S.labelScope:null};
 closeModal();closeFilePopover();switchPage(S.project.pages.indexOf(pg));
 S.labelScope={id:node.id,page:pg.id,project:S.project.id,back};render();fit();
}
function closeLabelScope(){
 const back=S.labelScope?.back;if(!back||!S.project.pages[back.index])return;
 switchPage(back.index);S.labelScope=back.scope;S.view=back.view;render();
}
function labelReference(pg,node){
 const target={pageId:pg.id,nodeId:node.id};
 return S.project.materials.find(m=>m.kind==='node'&&m.target?.pageId===target.pageId&&m.target?.nodeId===target.nodeId)||
  {id:C.uid('m'),kind:'node',title:node.title||'Кулиса',target,version:1};
}
function labelProperties(node){
 const disabled=node.editLocked?'disabled':'',group=node.labelMembers?.length||0;
 const readiness=C.labelReadiness(page(),node.id),progress=featureEnabled('development')&&readiness.total?`<p class="property-subtitle">Готово задач ${readiness.done} из ${readiness.total}</p>`:'';
 const action=(id,title,locked=false)=>`<button type="button" data-label-command="${id}" data-label-id="${esc(node.id)}" ${locked?disabled:''}>${esc(title)}</button>`;
 return section('label','Кулиса',`<label class="field">Режим<select id="label-mode" ${disabled}>${Object.entries(labelModes).map(([id,title])=>`<option value="${id}" ${(node.labelMode||'sign')===id?'selected':''}>${title}</option>`).join('')}</select></label>${progress}<div class="property-actions">${action('members',group?`Состав группы · ${group}`:'Добавить блоки в группу',true)}${node.labelMode==='frame'?action('polygon','Контур по точкам…',true):''}${group?action('scope','Изолировать кулису'):''}${action('reference','Создать ссылку',true)}</div>`,true,'label');
}
function assignToLabel(ids){
 const pg=page(),targets=new Set(ids);
 const containers=pg.nodes.filter(n=>n.type==='label'&&!n.editLocked&&!targets.has(n.id)&&
  !ids.some(id=>C.labelMemberIds(pg,id).has(n.id)));
 if(!containers.length)return toast('Нет доступных кулис на этом листе');
 modal('Добавить блоки в кулису',`<label class="field">Кулиса<select id="assign-label-target">${containers.map(n=>`<option value="${esc(n.id)}">${esc(n.title||'Кулиса')}</option>`).join('')}</select></label>`,
  '<button class="primary" id="assign-label-apply">Добавить</button>',true);
 $('#assign-label-apply').onclick=()=>{
  const selected=containers.find(n=>n.id===$('#assign-label-target').value);
  if(!selected||page()!==pg)return;
  closeModal();
  change(()=>{
   for(const n of pg.nodes)if(n!==selected&&n.type==='label'&&!n.editLocked)n.labelMembers=(n.labelMembers||[]).filter(id=>!targets.has(id));
   const protectedMembers=new Set(pg.nodes.filter(n=>n!==selected&&n.type==='label'&&n.editLocked).flatMap(n=>n.labelMembers||[]));
   selected.labelMembers=[...new Set([...(selected.labelMembers||[]),...ids.filter(id=>!protectedMembers.has(id))])];
  });
 };
}
function editLabelMembers(node){
 const pg=page(),selected=new Set(node.labelMembers||[]),otherOwners=new Set(pg.nodes.filter(n=>n.type==='label'&&n.id!==node.id).flatMap(n=>n.labelMembers||[]));
 const choices=pg.nodes.filter(n=>n.id!==node.id&&!otherOwners.has(n.id)&&(n.type!=='label'||!C.labelMemberIds(pg,n.id).has(node.id)));
 modal('Состав кулисы',`<div class="label-members-list">${choices.map(n=>`<label class="check-row"><input type="checkbox" data-label-member="${esc(n.id)}" ${selected.has(n.id)?'checked':''}><span>${esc(n.title||typeLabels[n.type]||'Блок')}</span></label>`).join('')||'<p>Добавьте на лист блоки, которые войдут в кулису.</p>'}</div>`,'<button id="label-members-save" class="primary">Применить</button>',true);
 $('#label-members-save').onclick=()=>{
  const members=$$('[data-label-member]:checked',$('.modal')).map(el=>el.dataset.labelMember);
  closeModal();if(page()!==pg||!pg.nodes.includes(node)||node.editLocked)return;
  change(()=>{node.labelMembers=members;if(!members.length)collapsed().delete(node.id);});
 };
}
function editLabelPolygon(node){
 const pg=page(),points=(C.labelPolygon(node)||[]).map(p=>[...p]);
 modal('Контур кулисы','<p>Щёлкайте в порядке обхода контура. Он замкнётся при применении.</p><svg id="label-polygon-preview" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Контур кулисы"></svg>',
  '<button id="label-polygon-undo">Удалить последнюю точку</button><button id="label-polygon-reset">Сбросить</button><button id="label-polygon-save" class="primary">Применить</button>',true);
 const preview=$('#label-polygon-preview'),save=$('#label-polygon-save'),undo=$('#label-polygon-undo');
 const update=()=>{
  preview.innerHTML=`<polygon points="${points.map(p=>p.join(',')).join(' ')}"/>${points.map(([x,y])=>`<circle cx="${x}" cy="${y}" r="1.55"/>`).join('')}`;
  save.disabled=points.length>0&&points.length<3;undo.disabled=!points.length;
 };
 preview.onclick=e=>{
  if(points.length>=32)return;
  const r=preview.getBoundingClientRect();
  const percent=(offset,size)=>Math.max(0,Math.min(100,Math.round(offset/size*1000)/10));
  points.push([percent(e.clientX-r.left,r.width),percent(e.clientY-r.top,r.height)]);update();
 };
 undo.onclick=()=>{points.pop();update();};$('#label-polygon-reset').onclick=()=>{points.length=0;update();};
 save.onclick=()=>{closeModal();if(page()!==pg||!pg.nodes.includes(node)||node.editLocked)return;change(()=>{if(points.length)node.labelPolygon=points;else delete node.labelPolygon;});};
 update();
}
function handleLabelCommand(button){
 const pg=page(),node=pg.nodes.find(n=>n.type==='label'&&n.id===button.dataset.labelId);if(!node)return;
 const action=button.dataset.labelCommand;
 if(action==='scope')return openLabelScope(pg,node);
 if(action==='fold'){
  if(!S.readOnly)checkpoint();
  if(collapsed().delete(node.id)===false)collapsed().add(node.id);
  render();if(!S.readOnly)changed();return;
 }
 if(S.readOnly||node.editLocked)return;
 if(action==='members')return editLabelMembers(node);
 if(action==='polygon')return editLabelPolygon(node);
 if(action==='reference'){
  const material=labelReference(pg,node);
  if(!S.project.materials.includes(material))change(()=>S.project.materials.push(material));
  toast('Ссылка на кулису доступна в материалах проекта');
 }
}
function taskStateOptions(state){
 return Object.entries(C.taskStates).map(([id,title])=>`<option value="${id}" ${state===id?'selected':''}>${title}</option>`).join('');
}
function taskChip(node,print){
 const task=C.nodeTask(node);if(!task||print||!featureEnabled('development'))return '';
 return `<span class="task-status-chip" ${nodeControlAttributes(node,'task')} data-state="${task.state}" title="${nodeControlTitle(node,task.title)}">${C.taskStates[task.state]}</span>`;
}
function editDevelopmentTask(pg,node,fromRegistry=false){
 if(S.readOnly||node.editLocked)return;
 const original=C.nodeTask(node),draft=original||{title:String(node.title||'').trim().replace(/\s+/g,' '),state:'planned',checklist:[]};
 modal('Задача разработки',`<div class="stack"><label class="field">Задача<input id="development-title" value="${esc(draft.title)}"></label><label class="field">Статус<select id="development-state">${taskStateOptions(draft.state)}</select></label><label class="field">Критерии приёмки<textarea id="development-criteria" rows="4" placeholder="По одному критерию на строку">${esc(draft.checklist.map(item=>item.text).join('\n'))}</textarea></label><div id="development-checklist" class="development-checklist"></div></div>`,
 `${original?'<button id="development-remove" class="danger">Удалить задачу</button>':''}<span class="spacer"></span><button id="development-apply" class="primary">Применить</button>`,true);
 if(fromRegistry)currentModal.onDismiss=developmentTasks;
 const title=$('#development-title'),state=$('#development-state'),criteria=$('#development-criteria'),checks=$('#development-checklist');
 const completed=new Set(draft.checklist.filter(item=>item.done).map(item=>item.text));
 const lines=()=>[...new Set(criteria.value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean))];
 const values=()=>({title:title.value.trim(),state:state.value,checklist:lines().map(text=>({text,done:completed.has(text)}))});
 const update=()=>{checks.innerHTML=lines().map((line,i)=>`<label class="check-row"><input type="checkbox" data-development-check="${i}" ${completed.has(line)?'checked':''}><span>${esc(line)}</span></label>`).join('');};
 criteria.oninput=update;checks.onchange=e=>{const line=lines()[+e.target.dataset.developmentCheck];if(line){if(e.target.checked)completed.add(line);else completed.delete(line);}};
 const before=JSON.stringify(values()),apply=()=>{
  const task=values();if(!task.title){title.focus();toast('Введите название задачи');return;}
  if(!S.project.pages.includes(pg)||!pg.nodes.includes(node)||node.editLocked)return closeModal();
  closeModal();change(()=>node.task=task);if(fromRegistry)developmentTasks();
 };
 $('#development-apply').onclick=apply;
 if(original)$('#development-remove').onclick=()=>{
  closeModal();if(S.project.pages.includes(pg)&&pg.nodes.includes(node)&&!node.editLocked)change(()=>delete node.task);
  if(fromRegistry)developmentTasks();
 };
 guardDraftClose($('.modal'),()=>JSON.stringify(values())!==before,apply);update();title.focus();
}
function developmentRecords(){
 return S.project.pages.flatMap(pg=>pg.nodes.flatMap(node=>{
  const task=C.nodeTask(node);return task?[{pg,node,task}]:[];
 }));
}
function readinessTarget(el){
 const pg=S.project.pages.find(item=>item.id===el.dataset.readinessPage);
 const node=pg?.nodes.find(item=>item.id===el.dataset.readinessNode);
 return node?{pg,node}:null;
}
function renderReadinessInspector(panel){
 const chosen=selected()||currentLabelScope();
 const members=chosen?.type==='label'?C.labelMemberIds(page(),chosen.id):new Set();
 if(chosen)members.add(chosen.id);
 const rows=developmentRecords().filter(({pg,node})=>!chosen||pg===page()&&members.has(node.id));
 const done=rows.filter(({task})=>task.state==='done').length;
 const total=rows.reduce((sum,{task})=>sum+task.checklist.length,0);
 const checked=rows.reduce((sum,{task})=>sum+task.checklist.filter(item=>item.done).length,0);
 const target=(pg,node)=>`data-readiness-page="${esc(pg.id)}" data-readiness-node="${esc(node.id)}"`;
 const edit=(pg,node,title)=>!S.readOnly&&!node.editLocked?`<button type="button" data-readiness-edit ${target(pg,node)}>${title}</button>`:'';
 panel.innerHTML=`<header class="readiness-header"><strong>${esc(chosen?.title||S.project.title)}</strong><span>Готово задач ${done} из ${rows.length}</span>${total?`<span>Выполнено критериев ${checked} из ${total}</span>`:''}</header><div class="readiness-actions"><button type="button" data-action="development-tasks">${uiIcon('checklist')} Задачи схемы</button>${chosen?edit(page(),chosen,C.nodeTask(chosen)?'Изменить задачу':'Добавить задачу'):''}</div>`+
  (rows.length?rows.map(({pg,node,task})=>{
   const attrs=target(pg,node),disabled=S.readOnly||node.editLocked?'disabled':'';
   return `<section class="readiness-task"><strong>${esc(task.title)}</strong>${!chosen?`<small>${esc(pg.title)}</small>`:''}<select aria-label="${esc('Статус: '+task.title)}" data-readiness-field="state" ${attrs} ${disabled}>${taskStateOptions(task.state)}</select>${task.checklist.map((item,i)=>`<label class="check-row"><input type="checkbox" data-readiness-field="criterion" data-readiness-index="${i}" ${attrs} ${item.done?'checked':''} ${disabled}><span>${esc(item.text)}</span></label>`).join('')}${node!==chosen?`<div class="readiness-actions"><button type="button" data-readiness-jump ${attrs}>На схему</button>${edit(pg,node,'Изменить')}</div>`:''}</section>`;
  }).join(''):'<p class="property-subtitle">Задач пока нет.</p>');
}
function developmentTasks(){
 modal('Задачи схемы',`<div class="task-registry-controls"><strong id="development-summary"></strong><label>Статус <select id="development-filter"><option value="">Все задачи</option>${taskStateOptions(null)}</select></label></div><div id="development-list" class="development-list"></div><p id="development-export-status" role="status" hidden></p>`,
 '<button id="development-csv">Выгрузить все в CSV</button><button id="development-json">Выгрузить все в JSON</button>');
 $('.modal').classList.add('development-dialog');
 const list=$('#development-list'),filter=$('#development-filter'),status=$('#development-export-status'),context=currentModal;
 let records;
 const refresh=()=>{
  records=developmentRecords();
  const done=records.filter(r=>r.task.state==='done').length;
  $('#development-summary').textContent=`Готово ${done} из ${records.length}`;
  list.innerHTML=records.map(({pg,node,task},i)=>{
   if(filter.value&&task.state!==filter.value)return '';
   const count=task.checklist.filter(item=>item.done).length;
   return `<article class="development-row"><div><strong>${esc(task.title)}</strong><small>${esc(pg.title)} · ${esc(String(node.title||'').replace(/\s+/g,' ')||typeLabels[node.type]||'Блок')}</small><small>${task.checklist.length?`Критерии ${count}/${task.checklist.length}`:''}</small></div><select aria-label="${esc('Статус: '+task.title)}" data-development-state="${i}" ${S.readOnly||node.editLocked?'disabled':''}>${taskStateOptions(task.state)}</select><div class="development-actions"><button data-development-jump="${i}">На схему</button>${S.readOnly||node.editLocked?'':`<button data-development-edit="${i}">Открыть</button>`}</div></article>`;
  }).join('')||(records.length?'<p>Задач с таким статусом пока нет.</p>':'<p>Выберите блок и добавьте задачу в разделе «Разработка».</p>');
  for(const id of ['development-csv','development-json'])$('#'+id).disabled=!records.length;
 };
 filter.onchange=refresh;
 list.onchange=e=>{
  const index=e.target.dataset.developmentState,row=records[+index];
  if(!row||S.readOnly||row.node.editLocked||!Object.hasOwn(C.taskStates,e.target.value))return;
  change(()=>{row.node.task={...row.task,state:e.target.value};});refresh();list.querySelector(`[data-development-state="${index}"]`)?.focus();
 };
 list.onclick=e=>{
  const jump=e.target.closest('[data-development-jump]'),edit=e.target.closest('[data-development-edit]'),entry=records[+(jump?.dataset.developmentJump??edit?.dataset.developmentEdit)];
  if(!entry)return;
  if(edit){closeModal();return editDevelopmentTask(entry.pg,entry.node,true);}
  jumpToNode({pageId:entry.pg.id,nodeId:entry.node.id});
 };
 const report=message=>{if(currentModal===context){status.hidden=false;status.textContent=message;}};
 const exportTasks=async format=>{
  const rows=developmentRecords().map(({pg,node,task})=>({id:C.rowKey(pg.id,node.id),pageId:pg.id,nodeId:node.id,page:pg.title,block:node.title,...task}));
  const file=prettyName(S.project.title)+' — задачи.'+format;
  const header=['ID','Лист','Блок','Задача','Статус','Критерии'];
  const matrix=rows.map(task=>[task.id,task.page,task.block,task.title,C.taskStates[task.state],task.checklist.map(item=>(item.done?'[x] ':'[ ] ')+item.text).join('\n')]);
  const text=format==='json'?JSON.stringify({format:'pipeline-studio-tasks',version:1,tasks:rows},null,2):'\uFEFF'+[header,...matrix].map(row=>row.map(value=>delimitedField(value,';')).join(';')).join('\r\n');
  try{
   if(desktopAvailable()){
    const result=await nativeCall('export-table',{format,name:file,text});
    report(result.cancelled?'Сохранение отменено':'Задачи сохранены · '+result.filename);
   }else{download(new Blob([text],{type:format==='json'?'application/json':'text/csv;charset=utf-8'}),file);report('Загрузка начата · '+file);}
  }catch(error){report('Не удалось выгрузить задачи. '+error.message);}
 };
 $('#development-csv').onclick=()=>exportTasks('csv');$('#development-json').onclick=()=>exportTasks('json');refresh();
}
const borderStyles={solid:'Сплошная',dashed:'Штриховая',dotted:'Точечная',none:'Без границы'};
function borderVariables(n){
 if(n.borderWidth===undefined&&n.borderStyle===undefined)return '';
 const style=n.borderStyle||'solid',width=n.borderWidth??1;
 const dash=style==='dotted'?`0 ${width*2.5}`:style==='dashed'?`${width*4} ${width*2}`:'none';
 return `--border-kind:${style};--border-width:${style==='none'?0:width}px;--border-dash:${dash};--border-cap:${style==='dotted'?'round':'butt'};--border-color:${esc(n.stroke||'#9aa8bf')};`;
}
function borderFields(n){
 return `<div class="grid2"><label class="field">Линия границы<select id="node-border-style">${Object.entries(borderStyles).map(([id,title])=>`<option value="${id}" ${(n.borderStyle||'solid')===id?'selected':''}>${title}</option>`).join('')}</select></label><label class="field">Толщина, px<input type="number" id="node-border-width" value="${n.borderWidth??1}" min="0.5" max="16" step="0.5"></label></div>`;
}
function blockTextFields(n){
 return (n.textFields||[]).map(field=>{
  const vertical={top:'flex-start',middle:'center',bottom:'flex-end'}[field.verticalAlign]||'center';
  return `<div class="block-extra-field" data-block-field="${esc(field.id)}" style="${fieldRectStyle(field.rect)};justify-content:${vertical};font-size:${field.fontSize||14}px;color:${esc(field.color||'#18283f')};text-align:${esc(field.align||'center')};font-weight:${field.bold?'700':'400'};font-style:${field.italic?'italic':'normal'};text-decoration:${field.underline?'underline':'none'}">${label(field)}</div>`;
 }).join('');
}
function nodeHTML(n,print=false,pg=page()){
 if(n.type==='label')return labelNodeHTML(n,print,pg);
 if(n.junction||n.importPoint){
  const pending=S.pendingPort?.node===n.id;
  const title=n.importPoint?'Открытый конец связи':'Узел соединения';
  const add=print||S.readOnly||n.editLocked?'':`<span class="port junction-port ${pending?'pending':'free'}" role="button" tabindex="0" aria-label="Провести связь от узла" title="Провести связь от узла" data-owner="${esc(n.id)}" data-port="right">+</span>`;
  const color=n.stroke&&n.stroke!=='transparent'?n.stroke:'#536783';
  return `<div class="node connection-junction ${n.importPoint?'import-open-end':''} ${!print&&S.selected.has(n.id)?'selected':''}" data-node="${esc(n.id)}" data-junction aria-label="${title}" title="${title}" style="left:${n.x+n.w/2}px;top:${n.y+n.h/2}px;--junction-color:${esc(color)}">${add}</div>`;
 }
 const badgeIds=S.visibility.sources===false||sourceBadgeMode(n)==='hidden'?[]:[...new Set(n.materials||[])].filter(id=>mat(id));
 const isTable=!!n.table,definition=C.customBlockData(n)?.definition,custom=blockVisual(n)!=='auto',isDiamond=!custom&&n.type==='decision',isComment=!custom&&n.type==='comment',picked=S.selected.has(n.id)&&!print;
 const border=borderVariables(n);
 const portInset=custom||isDiamond?0:border&&!isComment?(n.borderStyle==='none'?0:n.borderWidth??1):1;
 const safe=blockShapeText(n)||(isDiamond?{x:.55,y:.42}:null),vertical={top:'flex-start',middle:'center',bottom:'flex-end'}[n.verticalAlign]||'center';
 const sourcePosition=badgeIds.length&&sourceBadgePosition(n);
 const bodyStyle=badgeIds.length&&!sourcePosition&&sourceBadgeMode(n)==='full'&&!isTable&&!isDiamond?'padding-bottom:'+measureSources(n)+'px':'';
 const rect=n.textField,areaStyle=rect?fieldRectStyle(rect):safe?`width:${safe.x*100}%;height:${safe.y*100}%;left:${50+(safe.offsetX||0)*100}%;top:${50+(safe.offset||0)*100}%`:'';
 const symbolImage=n.type==='image'?symbolArtwork(n.symbolImage):null;
 const body=isTable?`<div class="table-title">${label(n)}</div>${S.folded.has(n.id)?'<div class="summary-sub" style="padding:8px">Таблица свёрнута</div>':tableClassControls(n)+tableHTML(n)}`:n.type==='image'?(symbolImage?`<img class="photo symbol-image" draggable="false" alt="${esc(n.symbolImage)}" src="${symbolImage}">`:`<img class="photo" draggable="false" alt="${esc(n.title)}" src="${esc(assetURL(mat(n.imageMaterial)))}">`):`<div data-block-field="main" class="node-text-area ${rect?'node-text-field':safe?'node-text-inset':''}" style="justify-content:${vertical};${areaStyle}"><div class="node-label" style="text-align:${esc(n.align||'center')};font-weight:${n.bold?'700':'400'};font-style:${n.italic?'italic':'normal'};${n.underline?'text-decoration:underline;':''}">${label(n)}</div></div>`;
 const handles=print||S.readOnly||n.editLocked||n._ghost?'':C.visiblePorts(n,page().edges).map(p=>`<span role="button" tabindex="0" class="port ${p.occupied?'occupied':'free'} ${p.rowId?'row-port':''} ${S.pendingPort?.node===n.id&&C.samePort(n,S.pendingPort.port,p.id)?'pending':''}" data-port="${esc(p.id)}" data-owner="${esc(n.id)}" aria-label="${esc(portDescription(n,p))}" title="${esc(portDescription(n,p))} · ${p.occupied?'занят':'свободен'}" style="left:${p.x*n.w-portInset}px;top:${p.y*n.h-portInset}px">+</span>`).join('')+(!n.locked&&(!n.autoSize||n.table)?n.table?`<span class="resize" data-resize="${esc(n.id)}"></span>`:nodeResizeHandles(n,nodeResizeSides):'');
 const attached=(S.visibility.icons||print?n.icons||[]:[]).map((ic,i)=>`<span class="icon-object ${picked&&!S.readOnly?'icon-editable':''} ${picked&&S.selectedIcon===i&&S.iconEdit?'icon-picked':''}" data-icon-index="${i}" data-icon-node="${esc(n.id)}" style="left:${ic.x??Math.max(0,n.w-(ic.w||36)-8)}px;top:${ic.y??Math.max(0,n.h-(ic.h||36)-8)}px;width:${ic.w||36}px;height:${ic.h||ic.w||36}px"><img draggable="false" class="attached-icon" src="${esc(iconSource(ic))}" alt="${esc(ic.glyph||ic.label||'Изображение')}" style="object-position:${['left','right'].includes(ic.imageAlign)?ic.imageAlign:'center'} ${['top','bottom'].includes(ic.imageVerticalAlign)?ic.imageVerticalAlign:'center'}" title="Перетащите иконку; размер — за нижний правый угол">${picked&&S.iconEdit&&!S.readOnly?'<span class="icon-size-grip" data-icon-resize="true"></span>':''}</span>`).join('');
 const badges=!print&&badgeIds.length?sourceBadgeHTML(n,badgeIds,sourcePosition):'';
 const toggle=!print&&!n._ghost&&n.collapsible?`<button type="button" class="collapse-node ${collapsed().has(n.id)?'is-collapsed':''}" ${nodeControlAttributes(n,'collapse')} data-collapse-node="${esc(n.id)}" title="${nodeControlTitle(n,collapsed().has(n.id)?'Раскрыть цепочку. Скрыто блоков: '+(n.hiddenCount||0):'Свернуть продолжение цепочки')}" aria-label="${collapsed().has(n.id)?'Раскрыть':'Свернуть'} продолжение: ${esc(n.title)}${n.hiddenCount?' · скрыто '+n.hiddenCount+' блоков':''}" aria-expanded="${!collapsed().has(n.id)}">${uiIcon(collapsed().has(n.id)?'chevronRight':'chevronDown')}${n.hiddenCount?`<span>${n.hiddenCount}</span>`:''}</button>`:'';
 const corner=Math.min(18,n.w/4,n.h/4),outline=custom?blockOutline(definition?.outline||n.shape,n.fill||'#fff',n.stroke||'#9aa8bf'):isDiamond?`<svg class="diamond-shape" viewBox="0 0 100 100" preserveAspectRatio="none"><polygon points="50,1 99,50 50,99 1,50" fill="${esc(n.fill||'#fff')}" stroke="${esc(n.stroke||'#9aa8bf')}" stroke-width="1.3" vector-effect="non-scaling-stroke"/></svg>`:isComment?`<svg class="comment-shape" viewBox="0 0 ${n.w} ${n.h}" preserveAspectRatio="none" aria-hidden="true"><path d="M1 1H${n.w-corner}L${n.w-1} ${corner}V${n.h-1}H1Z" fill="${esc(n.fill||'#fff')}" stroke="${esc(n.stroke||'#9aa8bf')}" stroke-width="1.3" vector-effect="non-scaling-stroke"/><path d="M${n.w-corner} 1V${corner}H${n.w-1}" fill="none" stroke="${esc(n.stroke||'#9aa8bf')}" stroke-width="1.3" vector-effect="non-scaling-stroke"/></svg>`:'';
 const animated=!print&&!n._ghost&&n.animation==='pulse'?'node-animated':'';
 const sheet=!print&&!n._ghost&&targetSheet(n),sheetLink=sheet?`<button type="button" class="node-sheet-link" ${nodeControlAttributes(n,'sheet')} data-node-sheet="${esc(sheet.id)}" aria-label="Перейти на лист ${esc(sheet.title)}" title="${nodeControlTitle(n,sheet.title)}">${uiIcon('pages')}</button>`:'';
 const h=n.h;return `<div class="node ${esc(n.type)} ${border?'styled-border':''} ${custom?'custom-block-shape':''} ${n.drawioText?'drawio-text':''} ${safe?'block-shape-with-inset':''} ${picked?'selected':''} ${badgeIds.length?'has-materials':''} ${sourcePosition?'has-floating-sources':''} ${['icons','compact'].includes(sourceBadgeMode(n))?'has-compact-sources':''} ${n.locked?'position-locked':''} ${n._ghost?'placement-node':''} ${n.anchorId?'anchored-image':''} ${animated}" data-node="${esc(n.id)}" style="${border}left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${h}px;background:${custom||isDiamond?'transparent':esc(n.fill||'#fff')};border-color:${custom||isDiamond?'transparent':esc(n.stroke||'#9aa8bf')};font-size:${n.fontSize||13}px;color:${esc(n.color||'#18283f')}">${print?'':quickTableTools(n)}${outline}<div class="node-body" style="${bodyStyle}">${body}</div>${blockTextFields(n)}${attached}${badges}${handles}${toggle}${sheetLink}${print?'':rowToggleMarkup(n)}${nodeStateIcons(n,print)}${taskChip(n,print)}${blockNumberHTML(n,print)}</div>`;
}
function segmentGrips(e,p){
 if(S.readOnly||e.proxy||p.bus||e.style==='straight')return '';
 const z=Math.max(.05,S.view.z);return C.routeSegments(p).map(seg=>{
  const selected=S.selectedSegment?.edge===e.id&&S.selectedSegment.index===seg.index,attrs=`data-segment-edge="${esc(e.id)}" data-segment-index="${seg.index}"`;
  return `<path class="segment-hit ${selected?'segment-picked':''}" ${attrs} d="M${seg.a.x},${seg.a.y} L${seg.b.x},${seg.b.y}" style="stroke-width:${selected?4/z:12/z}px"><title>${seg.terminal?'Конечный участок закреплён за портом':'Выбрать участок · Delete — удалить изгиб · тянуть — переместить'}</title></path>`+(!seg.terminal&&seg.length*z>16?`<rect class="segment-grip ${selected?'is-selected':''}" ${attrs} x="${(seg.a.x+seg.b.x)/2-4/z}" y="${(seg.a.y+seg.b.y)/2-4/z}" width="${8/z}" height="${8/z}" rx="${2/z}" style="cursor:${seg.vertical?'ew':'ns'}-resize"/>`:'');
 }).join('');
}
function v076RenderEdges(){
 if(!S.display||!$('#edges'))return;
 const preview=moveCommand?.preview||S.dragMovement?.preview,checked=preview?.movement;
 const bundle=checked?.display===S.display&&checked.edges===preview.edges&&checked.bundle
  ?checked.bundle:C.bundleRoutes(S.display);
 S.bundle=bundle;
 const defs='<defs><marker id="arrowhead" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto-start-reverse" markerUnits="strokeWidth"><path d="M0 0L8 4L0 8Z" fill="context-stroke"/></marker></defs>';
 const draw=(p,selected=false,arrow=false,dashed=false,style='orthogonal',arrowStart=false,id='',color='',width=2)=>`<path ${id?`data-edge="${esc(id)}"`:''} style="stroke-width:${width}px;${color?'stroke:'+esc(color):''}" class="edge ${selected?'selected':''} ${style==='wire'?'wire-edge':''}" d="${esc(p.d)}" ${arrow?'marker-end="url(#arrowhead)"':''} ${arrowStart?'marker-start="url(#arrowhead)"':''} ${dashed?'stroke-dasharray="6 4"':''}/>`;
 const animate=route=>route.d?`<path class="edge-animation" aria-hidden="true" d="${esc(route.d)}"/>`:'';
 const captions=edgeLabelLayer(page(),'canvas-edge');
 let paint='',hits='',grips='',labels='';
 for(const b of bundle.buses){const obj=page().buses.find(x=>x.id===b.id),pick=S.selectedBuses?.has(b.id)||S.selectedBus===b.id||S.display.edges.filter(e=>e.bus===b.id).every(e=>S.selectedEdges.has(e.id));
  paint+=draw(b.lead,pick,b.arrow,b.dashed,obj?.style,b.arrowStart,'',obj?.stroke,obj?.width||2)+draw(b.trunk,pick,false,b.dashed,obj?.style,false,'',obj?.stroke,obj?.width||2)+(b.segments||[]).map(p=>draw(p,pick,p.arrow,b.dashed,obj?.style,p.arrowStart,'',obj?.stroke,obj?.width||2)).join('');
  if(obj?.animation==='flow')paint+=[b.lead,b.trunk,...(b.segments||[])].map(animate).join('');
  paint+=b.entries.map(x=>`<circle cx="${x.join.x}" cy="${x.join.y}" r="2.5" fill="${pick?'#555ce9':'#96a3ba'}" pointer-events="none"/>`).join('');
  hits+=`<path class="edge-hit" data-bus="${esc(b.id)}" d="${esc(b.lead.d)} ${esc(b.trunk.d)}"/>`;
  if(pick&&!S.readOnly&&!obj?.editLocked)grips+=`<circle class="bus-handle" data-bus-handle="${esc(b.id)}" cx="${b.handle.x}" cy="${b.handle.y}" r="${6/S.view.z}"><title>Переместить общую линию</title></circle>`;
 }
 for(const e of S.display.edges){const p=bundle.routes.get(e.id);if(!p)continue;const picked=S.selectedEdge===e.id||S.selectedEdges.has(e.id),busPicked=e.bus&&(S.selectedBus===e.bus||S.selectedBuses?.has(e.bus));
  if(p.paint!==false)paint+=draw(p,picked||busPicked,e.arrow&&!p.busIncoming,e.dashed,e.style,e.arrowStart&&!p.busOutgoing,e.id,e.stroke,e.width||2);
  if(!e.proxy&&e.animation==='flow')paint+=animate(p);
  else if(picked)paint+=draw(p,true,false,e.dashed,e.style,false,'',e.stroke);
  hits+=`<path class="edge-hit" data-edge="${esc(e.id)}" style="stroke-width:${17/Math.max(.05,S.view.z)}px" d="${esc(p.hitD||p.d)}"/>`;
  labels+=captions.label(e,p);
  if(picked&&!S.readOnly&&!e.editLocked&&!e.proxy&&!p.bus){grips+=segmentGrips(e,p)+(p.controls||[]).map((w,i)=>`<circle class="route-handle" data-route-edge="${esc(e.id)}" data-route-index="${i}" cx="${w.x}" cy="${w.y}" r="${6/Math.max(.3,S.view.z)}"/>`).join('');}
 }
 setSceneMarkup($('#edges'),defs+paint+hits+labels+grips+(labels?'<defs>'+captions.definitions()+'</defs>':''));
}
function section(id,title,content,open=false,icon='settings'){
 const key=(selected()?.type||(S.selectedBus?'bus':'edge'))+':'+id,expanded=S.inspectorSections[key]??open;
 return `<details class="property-section" data-section="${esc(key)}" data-section-id="${id}" ${expanded?'open':''}><summary>${uiIcon(icon)}<span>${esc(title)}</span>${uiIcon('chevronDown')}</summary><div class="property-content">${content}</div></details>`;
}
function saveSectionState(el){
 if(el.dataset.openOnRender!==String(el.open)||Object.hasOwn(S.inspectorSections,el.dataset.section))S.inspectorSections[el.dataset.section]=el.open;
}
function watchSections(){
 for(const el of $$('[data-section]',$('#inspector'))){
  el.dataset.openOnRender??=String(el.open);
  el.ontoggle=()=>{if(el.isConnected){saveSectionState(el);updateInspectorSectionTools();}};
 }
}
function iconControls(n){const i=Math.max(0,Math.min(S.selectedIcon,(n.icons||[]).length-1)),ic=n.icons?.[i];
 return `<div class="icon-gallery">${(n.icons||[]).map((x,j)=>`<button data-pick-icon="${j}" class="${j===i?'active':''}" title="Картинка ${j+1}"><img src="${esc(iconSource(x))}" alt="Картинка ${j+1}" draggable="false"></button>`).join('')}</div><div class="property-actions">${command('icon-upload','image','Прикрепить картинку к блоку','Добавить картинку')}</div>${ic?`<div class="property-actions">${command('move-icons','pan','Перемещать и менять размер прикреплённой картинки',S.iconEdit?'Завершить':'Редактировать картинки',S.iconEdit?'active':'')}${command('remove-icon','trash','Удалить выбранную картинку','','danger')}</div><div class="grid2">${field('X','icon-x',Math.round(ic.x??0),'number')}${field('Y','icon-y',Math.round(ic.y??0),'number')}${field('Ширина','icon-width',ic.w||36,'number')}${field('Высота','icon-height',ic.h||ic.w||36,'number')}</div><small>Выберите блок и тяните саму картинку. Она перемещается относительно блока; текст и эмодзи не меняются.</small>`:'<small>Прикрепите картинку и перемещайте её внутри блока. Эмодзи добавляются в текст, в разделе «Содержимое».</small>'}`;
}
function v5MaterialControls(n){const ms=[...new Set(n.materials||[])].map(mat).filter(Boolean);return `${S.readOnly?'':command('attach','registry','Прикрепить материалы к блоку','Прикрепить','property-wide')}<div class="property-materials">${ms.map(m=>`<div class="property-material"><span class="material-symbol">${sign(m.kind)}</span><div><strong>${esc(m.title)}</strong><small>${esc(typeName[m.kind]||m.kind)}</small></div><button class="ui-command" data-open-material="${esc(m.id)}" title="Открыть">${uiIcon('preview')}</button>${S.readOnly?'':`<button class="ui-command" data-detach="${esc(m.id)}" title="Отвязать">${uiIcon('close')}</button>`}</div>`).join('')||'<small>Нет прикреплённых материалов</small>'}</div>`;}
function busPanelV5(b){const es=page().edges.filter(e=>e.bus===b.id),sources=new Set(es.map(e=>e.source)),targets=new Set(es.map(e=>e.target)),common=b.hub?page().nodes.find(n=>n.id===b.hub):null;
 const members=new Map(page().nodes.filter(n=>sources.has(n.id)||targets.has(n.id)).map(n=>[n.id,n]));
 const junctions=[...members.values()].filter(n=>n.junction).length;
 const title=id=>members.get(id)?.junction?'Узел соединения':members.get(id)?.title||id;
 return `<header class="property-header"><span class="property-emblem">${uiIcon('bus')}</span><div><small>ГРУППА СВЯЗЕЙ</small><strong>${esc(b.title||'Гребёнка')}</strong></div></header><div class="property-subtitle">Связей: ${es.length} · Узлов: ${junctions}</div>`+
 section('bus-members','Состав гребёнки',`<div class="notice compact-note">${common?`Общий ${b.mode==='in'?'вход':'выход'}: <b>${esc(title(common.id))}</b>`:'Общая линия для выбранных связей'}</div>${S.readOnly?'':`<div class="property-actions">${command('bus-add-branch','zoomIn','Добавить соединение к гребёнке','Добавить')}${command('bus-add-existing','chain','Включить уже созданные связи','Из существующих')}</div>`}<div class="branch-list">${es.map(e=>`<div><span title="${esc(title(e.source)+' → '+title(e.target))}">${esc(title(e.source))}<b> → </b>${esc(title(e.target))}</span>${S.readOnly?'':`<button class="ui-command" data-unbus="${esc(e.id)}" title="Оставить отдельной связью">${uiIcon('close')}</button>`}</div>`).join('')}</div>`,true,'chain')+
 (S.readOnly?'':section('bus-geometry','Вид и положение',`${b.mode==='free'?`<label class="field">Общая линия<select id="bus-orientation"><option value="vertical" ${b.orientation!=='horizontal'?'selected':''}>Вертикальная</option><option value="horizontal" ${b.orientation==='horizontal'?'selected':''}>Горизонтальная</option></select></label>${field('Координата общей линии','bus-axis',b.axis??Math.round(S.bundle?.buses.find(x=>x.id===b.id)?.axis||0),'number')}`:field('Отступ от общего порта','bus-offset',b.offset||70,'number')}<label class="field">Отображение<select id="bus-style"><option value="orthogonal">Ортогональное</option><option value="wire" ${b.style==='wire'?'selected':''}>Провод · плавные углы</option></select></label><small>Общую линию можно двигать за круглый маркер на холсте.</small>`,true,'wire')+section('bus-symmetry','Симметрия',behaviorOption('bus-auto-align','Симметричные связи',b.symmetry||b.autoAlign,'Подключённые порты центрируются относительно общей линии; плечи сверху и снизу равны.')+field('Минимальный промежуток, px','bus-align-gap',b.alignGap||64,'number')+'<small>Высота таблиц учитывается через их порты. Дочерние блоки следуют за своей ветвью; общие блоки сохраняют положение.</small>',true,'settings')+`<div class="property-footer">${command('dissolve-bus','close','Разделить гребёнку, сохранив связи','Разделить гребёнку')}</div>`);
}
function v074RenderInspector(){
 const panel=$('#inspector');if(!panel||!S.project)return;const scroll=panel.scrollTop;
 if(S.selectedBus){const b=page().buses.find(x=>x.id===S.selectedBus);if(b){panel.innerHTML=busPanelV5(b);for(const bt of $$('[data-unbus]',panel))bt.onclick=()=>change(()=>{delete page().edges.find(e=>e.id===bt.dataset.unbus).bus;C.cleanBuses(page());if(!page().buses.some(x=>x.id===S.selectedBus))S.selectedBus=null;});watchSections();highlightCommonPorts();return;}}
 if(S.selectedEdges.size>1&&S.readOnly){panel.innerHTML=`<header class="property-header"><strong>${S.selectedEdges.size} выбранных связей</strong></header>`;return;}if(S.selectedEdges.size>1){panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('bus')}</span><div><small>ВЫДЕЛЕНИЕ СВЯЗЕЙ</small><strong>${S.selectedEdges.size} соединений</strong></div></header><p class="property-subtitle">Объединение не меняет направления и логические пары.</p>${command('combine-auto','bus','Объединить выбранные связи','Создать гребёнку','property-wide soft-command')}<div class="notice compact-note">Один общий порт не обязателен. Выделяйте связи через Shift + щелчок.</div>`;highlightCommonPorts();return;}
 if(S.selectedEdge){const e=page().edges.find(x=>x.id===S.selectedEdge);if(e){const src=page().nodes.find(n=>n.id===e.source),dst=page().nodes.find(n=>n.id===e.target);if(S.readOnly){panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('arrow')}</span><div><small>СВЯЗЬ</small><strong>${esc(e.label||'Соединение блоков')}</strong></div></header><p class="property-subtitle">${esc(src.title)} → ${esc(dst.title)}</p><p class="property-subtitle">${e.arrowStart?'Стрелка в начале · ':''}${e.arrow?'Стрелка в конце':'Без стрелки в конце'}${e.dashed?' · Пунктир':''}</p>`;return;}
  const portSelect=(id,n,p,fallback)=>`<label class="field">${id==='source'?'Из блока':'В блок'}: ${esc(n.title.slice(0,55))}<select id="edge-${id}-port">${C.ports(n).map(x=>`<option value="${esc(x.id)}" ${x.id===p?'selected':''}>${esc(portDescription(n,x))}</option>`).join('')}</select></label>`;
  panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('arrow')}</span><div><small>СВЯЗЬ</small><strong>${esc(e.label||'Соединение блоков')}</strong></div></header>`+section('edge-label','Подпись',edgeLabelControls(e,src)+behaviorOption('edge-label-centered','По центру сегмента',e.labelCentered!==false,'Подпись располагается вдоль прямого участка связи')+labelSegmentControl(e),true,'text')+(S.readOnly?'':section('edge-view','Оформление',`<label class="field">Вид связи<select id="edge-style"><option value="orthogonal">Ортогональная</option><option value="wire" ${e.style==='wire'?'selected':''}>Провод · плавные углы</option><option value="straight" ${e.style==='straight'?'selected':''}>Прямая</option></select></label><div class="property-toggles"><label class="check-row"><input id="edge-arrow" type="checkbox" ${e.arrow?'checked':''}>В конце</label><label class="check-row"><input id="edge-arrow-start" type="checkbox" ${e.arrowStart?'checked':''}>В начале</label><label class="check-row"><input id="edge-dashed" type="checkbox" ${e.dashed?'checked':''}>Пунктир</label></div>${routeInspector(e)}${!e.bus?command('align-connection','magnet','Переместить конечный блок для прямой линии между подключёнными портами','Выровнять по портам','property-wide'):''}`,true,'wire')+section('edge-ports','Точки подключения',portSelect('source',src,e.sourcePort,'right')+portSelect('target',dst,e.targetPort,'left')+`<label class="check-row"><input id="edge-flow" type="checkbox" ${e.flow!==false?'checked':''}>Учитывать в цепочке</label>`,false,'chain')+section('edge-bus','Гребёнка',e.bus?command('select-bus','bus','Настроить общую линию','Открыть гребёнку','property-wide'):`${command('combine-auto','bus','Объединить выделенные связи','Объединить связи','property-wide')}<small>Выберите ещё одну линию через Shift. Общий порт не обязателен.</small>`,false,'bus')+`<div class="property-footer">${command('delete','trash','Удалить связь','Удалить','danger')}</div>`);watchSections();highlightCommonPorts();return;}}
 const n=selected();if(!n||S.selected.size>1||S.selectedDrawing){v4RenderInspector();return;}
 if(n.junction||n.importPoint){
  const edges=page().edges.filter(e=>e.source===n.id||e.target===n.id);
  panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('chain')}</span><strong>${n.importPoint?'Открытый конец связи':'Узел соединения'}</strong></header><p class="property-subtitle">Связей: ${edges.length}</p>${!S.readOnly&&!n.editLocked?command('delete','trash','Удалить точку и её связи','Удалить точку','property-wide danger'):''}`;
  return;
 }
 const editable=!S.readOnly,icons=(n.icons||[]).length;
 let content=`<header class="property-header"><span class="property-emblem">${uiIcon(n.type)}</span><div><small>${esc(typeLabels[n.type]||'Элемент').toUpperCase()}</small><strong ${n.table?`data-table-heading="${esc(n.id)}"`:""}>${esc(n.title.split('\n')[0].slice(0,65))}</strong></div>${editable?command('duplicate','duplicate','Дублировать блок'):''}</header>`;
 if(editable&&n.type==='decision')content+=decisionOutputsPanel(n);
 content+=section('text','Содержимое',editable?`${n.table?`<label class="field">Название таблицы<input id="node-title" data-table-title="${esc(n.id)}" value="${esc(n.title)}"></label>`:`<textarea id="node-title" data-block-title="${esc(n.id)}" rows="3" aria-label="Текст блока">${esc(n.title)}</textarea>`}<div class="property-actions">${command('edit-text','text','Редактор полей блока','Редактор')}${command('symbol-text','symbol','Вставить символ в текст','Символ')}</div>${n.table?command('table-edit','table','Размеры строк, ячейки и объединения','Редактировать таблицу','property-wide soft-command')+`<label class="check-row"><input type="checkbox" id="table-auto-size" ${n.table.autoSize?'checked':''}>Авторазмер по содержимому</label><small>Высота обновляется по тексту. Целые слова задают минимальную ширину столбца; для узких столбцов включите русские переносы.</small><label class="field">Перенос слов<select id="table-word-wrap"><option value="words" ${n.table.wordWrap!=='hyphenate'?'selected':''}>Только целые слова</option><option value="hyphenate" ${n.table.wordWrap==='hyphenate'?'selected':''}>Русские переносы с дефисом</option></select></label>`:''}`:`<p>${label(n)}</p>`,true,'text');
 if(editable){
  content+=section('appearance','Оформление',`${!n.table&&n.type!=='image'?`<label class="field">Форма<select id="node-type">${['block','decision','comment','note','text','ellipse'].map(t=>`<option value="${t}" ${n.type===t?'selected':''}>${typeLabels[t]}</option>`).join('')}</select></label>`:''}<div class="grid2">${field('Заливка','node-fill',n.fill==='transparent'?'#ffffff':n.fill||'#ffffff','color')}${field('Контур','node-stroke',n.stroke==='transparent'?'#ffffff':n.stroke||'#9aa8bf','color')}</div>${borderFields(n)}<div class="grid2">${field('Ширина','node-width',Math.round(S.display?.nodes.find(x=>x.id===n.id)?.w||n.w),'number')}${field('Высота','node-height',Math.round(S.display?.nodes.find(x=>x.id===n.id)?.h||n.h),'number')}</div><div class="grid2">${field('Шрифт','node-font',n.fontSize||13,'number')}<label class="field">Выравнивание<select id="node-align">${['left','center','right'].map((x,i)=>`<option value="${x}" ${(n.align||'center')===x?'selected':''}>${['Слева','По центру','Справа'][i]}</option>`).join('')}</select></label></div><div class="property-actions">${button('bold','Полужирный','<b>B</b>',n.bold?'active':'')}${button('italic','Курсив','<i>I</i>',n.italic?'active':'')}${command('auto-height','fit','Подобрать высоту','По тексту')}</div>`,false,'settings');
  content+=section('behavior','Поведение',`${!n.table&&n.type!=='image'?behaviorOption('node-auto-size','Авторазмер',n.autoSize,'Увеличивает ширину и высоту по тексту, сохраняя пропорции'):''}${behaviorOption('node-relative-lock','Относительное положение',n.relativeLock,'Перемещает все последующие блоки вместе с родителем')}${behaviorOption('node-collapsible','Сворачивать цепочку',n.collapsible,'Показывает на блоке кнопку, которая скрывает или раскрывает продолжение')}${behaviorOption('node-locked','Зафиксировать блок',n.locked,'Запрещает ручной перенос и растягивание; авторазмер продолжает работать')}${behaviorOption('node-collapse-boundary','Граница сворачивания',n.collapseBoundary,'Этот блок остаётся видимым при сворачивании предшествующей цепочки')}${n.type==='note'?behaviorOption('node-flow-entry','Самостоятельный шаг',n.flowNode,'Примечание становится отдельным шагом процесса'):''}`,true,'lock');
  const cfg=n.portConfig||(n.table?{body:['left'],rows:['right']}:{body:['left','right','top','bottom']});
  content+=section('ports','Порты',`<div class="port-legend"><span class="free-dot"></span>Свободен<span class="used-dot"></span>Подключён</div><div class="port-options">${['left','right','top','bottom'].map(side=>`<label class="check-row"><input id="port-body-${side}" type="checkbox" ${(cfg.body||[]).includes(side)?'checked':''}>${portLabels[side]}</label>`).join('')}</div>${n.table?`<label class="field">Порт корпуса<select id="table-body-position"><option value="center">По центру таблицы</option><option value="header" ${n.tableBodyPosition==='header'?'selected':''}>В заголовке</option></select></label><small class="port-caption">Выходы строк</small><div class="port-options">${['left','right'].map(side=>`<label class="check-row"><input id="port-rows-${side}" type="checkbox" ${(cfg.rows||[]).includes(side)?'checked':''}>${portLabels[side]}</label>`).join('')}</div>`:''}`,false,'chain');
  content+=section('icons','Иконки',iconControls(n),S.iconEdit||icons>0,'image');
 }
 if(n.table)content+=section('row-behavior','Продолжение строк',rowBehaviorPanel(n),true,'chain');content+=section('materials','Материалы',materialControls(n),!!n.materials?.length,'registry');
 if(editable&&n.type==='comment'){
  const host=C.commentHost(page(),n);
  content+=section('comment-binding','Привязка комментария',
   (host?`<p class="property-subtitle">${esc(host.title?.split('\n')[0]||typeLabels[host.type]||'Блок')}</p>`:'')+
   command('bind-comment','chain','Привязка комментария к блоку',host?'Настроить привязку…':'Привязать к блоку…','property-wide'),true,'comment');
 }
 if(editable){let extra=`<label class="field">Организационная группа<select id="node-group"><option value="">Без группы</option>${C.hierarchy(page()).flat.map(({group:g,path})=>`<option value="${esc(g.id)}" ${g.members.includes(n.id)?'selected':''}>${esc(path)}</option>`).join('')}</select></label>`;
  if(n.type==='image')extra+=`<label class="field">Привязать изображение<select id="image-anchor"><option value="">Свободное изображение</option>${page().nodes.filter(x=>x.id!==n.id&&!x.anchorId&&x.type!=='image').map(x=>`<option value="${esc(x.id)}" ${n.anchorId===x.id?'selected':''}>${esc(x.title.slice(0,50))}</option>`).join('')}</select></label>`;
  content+=section('advanced','Дополнительно',extra+`<small class="node-id">${esc(n.id)}</small>`,false,'settings')+`<footer class="property-footer">${command('delete','trash','Удалить блок','Удалить блок','danger')}</footer>`;
 }
 panel.innerHTML=content;watchSections();for(const b of $$('[data-pick-icon]',panel))b.onclick=()=>{S.selectedIcon=+b.dataset.pickIcon;S.iconEdit=true;renderInspector();renderScene();};
 if(n.locked||n.autoSize&&!n.table)for(const id of ['node-width','node-height'])if($('#'+id))$('#'+id).disabled=true;
 panel.scrollTop=scroll;highlightCommonPorts();
}
function highlightCommonPorts(){
 for(const el of $$('#nodes .port')){el.classList.remove('common-port','branch-port');el.removeAttribute('data-port-role');}
 if(S.readOnly||!S.display)return;const b=page().buses?.find(x=>x.id===(S.addingBus||S.selectedBus));
 if(!b)return v4HighlightCommonPorts();
 const es=page().edges.filter(e=>e.bus===b.id);
 for(const e of es)for(const [id,pid,role] of [[e.source,e.sourcePort,'source'],[e.target,e.targetPort,'target']]){const n=page().nodes.find(n=>n.id===id);for(const el of $$('#nodes .port'))if(el.dataset.owner===id&&C.samePort(n,el.dataset.port,pid,role==='source'?'right':'left')){const isCommon=b.hub===id&&C.samePort(n,b.port,pid);el.classList.add(isCommon?'common-port':'branch-port');el.dataset.portRole=isCommon?'common':role;el.title=(isCommon?'Общий порт':role==='source'?'Источник':'Приёмник')+' · '+n.title;}}
}
function combineSelected(mode='auto'){
 let ids=selectedConnectionIds();if(ids.length<2&&S.selectedEdge){const e=page().edges.find(e=>e.id===S.selectedEdge);const candidates=C.busCandidates(page(),[e.id]);const c=candidates.find(c=>c.mode===mode)||candidates.find(c=>c.count>1);
  if(c){const k=c.mode==='in'?'target':'source',pkey=k+'Port',n=page().nodes.find(n=>n.id===c.hub);ids=page().edges.filter(x=>x[k]===c.hub&&C.samePort(n,x[pkey],c.port,c.mode==='in'?'left':'right')).map(x=>x.id);}
 }
 if(ids.length<2)return toast('Выделите минимум две связи через Shift + щелчок. Общий порт не требуется.');
 const p=C.combineEdges(page(),ids,mode);change(()=>{S.project.pages[S.pageIndex]=p;S.selectedBus=p.edges.find(e=>ids.includes(e.id)).bus;S.selectedEdge=null;S.selectedEdges.clear();S.selected.clear();});
}
function busExistingDialog(){const b=page().buses.find(b=>b.id===S.selectedBus);if(!b)return;const list=page().edges.filter(e=>e.bus!==b.id),title=id=>page().nodes.find(n=>n.id===id)?.title||id;
 modal('Связи общей гребёнки',`<p class="muted">Выберите уже созданные соединения. Наличие общего порта необязательно; направления сохранятся.</p><div class="stack">${list.map(e=>`<label class="check-row"><input type="checkbox" data-join-edge="${esc(e.id)}"><span>${esc(title(e.source))} → ${esc(title(e.target))}${e.bus?' · другая гребёнка':''}</span></label>`).join('')||'<p>Других связей нет.</p>'}</div>`,`<button id="join-existing" class="primary" ${list.length?'':'disabled'}>Включить выбранные</button>`,true);
 $('#join-existing').onclick=()=>{const ids=$$('[data-join-edge]:checked').map(x=>x.dataset.joinEdge);if(!ids.length)return toast('Выберите связи');const p=C.joinBus(page(),b.id,ids);closeModal();change(()=>S.project.pages[S.pageIndex]=p);};
}
function validConnectionPorts(source,sourcePort,target,targetPort){
 const pg=page(),a=pg.nodes.find(n=>n.id===source),b=pg.nodes.find(n=>n.id===target);if(!a||!b||!C.ports(a).some(p=>p.id===sourcePort)||!C.ports(b).some(p=>p.id===targetPort)){S.pendingPort=null;toast('Порты должны принадлежать текущей странице');return false;}return true;
}
function choosePort(node,port){
 if(!page().nodes.some(n=>n.id===node&&C.ports(n).some(p=>p.id===port))){S.pendingPort=null;return;}
 if(S.pendingPort&&!validConnectionPorts(S.pendingPort.node,S.pendingPort.port,node,port))return;
 if(!S.addingBusPair)return v4ChoosePort(node,port);
 if(!S.pendingPort){S.pendingPort={node,port};renderScene();return;}
 const first=S.pendingPort;if(first.node===node&&C.samePort(page().nodes.find(n=>n.id===node),first.port,port)){S.pendingPort=null;renderScene();return;}
 const busId=S.addingBusPair;S.pendingPort=null;
 const existing=page().edges.find(e=>e.source===first.node&&e.target===node&&C.samePort(page().nodes.find(n=>n.id===node),e.targetPort,port,'left')&&C.samePort(page().nodes.find(n=>n.id===first.node),e.sourcePort,first.port));
 change(()=>{const e=existing||makeConnection(first.node,first.port,node,port);if(!existing)page().edges.push(e);S.project.pages[S.pageIndex]=C.joinBus(page(),busId,[e.id]);S.selectedBus=busId;S.selectedEdge=null;S.selectedEdges.clear();S.selected.clear();});
 toast('Соединение добавлено');
}
function resetConnectionCommand(){
 S.pendingPort=S.addingBus=S.addingBusPair=S.portGesture=S.connectionPointer=S.connectionGuideNode=null;S.connectionGuides=[];
}
function cancelConnectionCommand(){resetConnectionCommand();renderScene();}
function updateConnectStatus(){
 const bar=$('#connection-command'),status=$('#connect-status');
 if(!bar||!status)return;
 bar.hidden=S.readOnly;
 const bus=S.addingBus||S.addingBusPair,active=!!(S.pendingPort||S.portGesture||bus);
 const controls=$('#connection-controls'),toggle=$('#commands-toggle');
 controls.hidden=S.readOnly||!active||!!S.chrome.commands;
 toggle.title=S.chrome.commands?'Подсказки выключены · нажмите, чтобы включить':'Подсказки включены · нажмите, чтобы выключить';
 toggle.setAttribute('aria-label','Подсказки команд');
 const pressed=String(!S.chrome.commands);
 if(toggle.getAttribute('aria-pressed')!==pressed){
  toggle.setAttribute('aria-pressed',pressed);
  $('.command-tip-icon',toggle).innerHTML=uiIcon(S.chrome.commands?'promptOff':'prompt');
 }
 $('.connection-notice-tools',controls).hidden=!!bus;
 const picker=$('#connection-template');
 picker.hidden=!active||!!bus||S.connectionMode!=='block';
 if(!picker.hidden){
  const options=(label,key,items)=>items.length?`<optgroup label="${label}">${items.map(def=>`<option value="${key}:${esc(def.id)}">${esc(def.name)}</option>`).join('')}</optgroup>`:'';
  setSceneMarkup(picker,'<option value="">Обычный блок</option><option value="source-style">Стиль исходного блока</option>'+options('Мои блоки','saved',savedBlocks())+options('Примеры','example',C.blockExamples));
  if(picker.value!==S.connectionBlockChoice){
   picker.value=S.connectionBlockChoice;
   if(picker.selectedIndex<0)S.connectionBlockChoice=picker.value='';
  }
 }
 for(const button of $$('[data-connection-mode]',controls)){
  button.disabled=!!bus;
  button.setAttribute('aria-pressed',String(S.connectionMode===button.dataset.connectionMode));
 }
 let message='';
 if(bus)message=S.pendingPort?'Гребёнка · Выберите порт новой ветви.':'Гребёнка · Выберите порт источника.';
 else if(active){
  const node=page().nodes.find(n=>n.id===(S.pendingPort||S.portGesture).node),source=node?.title?.trim()||'Блок';
  message=source+' · '+(S.connectionMode==='block'?'Выберите порт, линию или место на холсте':'Выберите порт или линию назначения');
 }
 if(status.textContent!==message){status.textContent=message;status.title=message;}
}
function connectionHit(pointer){
 if(!pointer||!$('#stage'))return null;
 const hit=document.elementFromPoint(pointer.clientX,pointer.clientY);
 return hit?.closest('#stage')?hit:null;
}
function isConnectionSpace(hit){
 return hit&&!hit.closest('[data-node],[data-edge],[data-bus],[data-drawing],[data-port],button,a,input,select');
}
function junctionOnLine(pointer,hit){
 const element=hit?.closest('path[data-edge],[data-segment-edge]'),id=element?.dataset.edge||element?.dataset.segmentEdge;
 const edge=page().edges.find(item=>item.id===id),route=id&&S.bundle?.routes.get(id);
 if(!route||!C.canSplitConnection(page(),edge)||!S.display.edges.some(item=>item.id===id&&!item.proxy))return null;
 const tap=C.nearestRoutePoint(route.points,worldPoint(pointer)),margin=5/S.view.z;
 if(!tap||tap.distance>10/S.view.z||[route.points[0],route.points.at(-1)].some(p=>Math.hypot(p.x-tap.x,p.y-tap.y)<margin))return null;
 return {edge,tap,points:route.points};
}
function junctionOutputPort(source,port,target,targetPort){
 return source.junction||source.importPoint?C.junctionSide({x:source.x+source.w/2,y:source.y+source.h/2},C.endpoint(target,targetPort)):port;
}
function connectionJunction(source,sourcePort,pointer,hit){
 if(S.addingBus||S.addingBusPair)return null;
 const dot=hit?.closest('[data-junction]'),existing=dot&&S.display.nodes.find(n=>n.id===dot.dataset.node&&!n.editLocked);
 if(existing?.id===source.id)return null;
 const split=existing?null:junctionOnLine(pointer,hit);
 if(!existing&&!split)return null;
 const point=existing?{x:existing.x+existing.w/2,y:existing.y+existing.h/2}:split.tap;
 const port=C.junctionSide(point,C.endpoint(source,sourcePort));
 return {node:existing||C.junctionNode(point.x,point.y,'junction-preview'),port,point,split};
}
function removeJunctionFromLine(id){
 const result=C.removeJunctionFromLine(page(),id,S.bundle.routes);
 if(!result)return;
 change(()=>{
  S.project.pages[S.pageIndex]=result.page;
  S.selected.clear();S.selectedBuses.clear();S.selectedDrawings.clear();
  S.selectedEdge=result.edge.id;S.selectedEdges=new Set([result.edge.id]);S.selectedBus=S.selectedDrawing=S.selectedSegment=null;
 });
}
function insertConnectionJunction(split,pending=null,port=null){
 const pg=page(),node=C.junctionNode(split.tap.x,split.tap.y);
 node.stroke=split.edge.stroke;
 if(pending&&!pg.nodes.some(n=>n.id===pending.node&&!n.editLocked&&C.ports(n).some(p=>p.id===pending.port)))return;
 resetConnectionCommand();
 change(()=>{
  const parts=C.splitConnectionAt(pg,split.edge,split.points,split.tap,node);
  if(!parts)return;
  pg.nodes.push(node);
  if(pending){
   const source=S.display.nodes.find(n=>n.id===pending.node);
   const attached=parts.some(e=>{
    const r=C.edgeRelationship(pg,e);
    return r?.parent===source.id&&r.child===node.id&&C.samePort(source,e[e.source===source.id?'sourcePort':'targetPort'],pending.port);
   });
   if(!attached)pg.edges.push(makeConnection(pending.node,junctionOutputPort(source,pending.port,node,port),node.id,port));
  }
  S.selected=new Set([node.id]);S.selectedEdges.clear();S.selectedBuses.clear();S.selectedDrawings.clear();
  S.selectedEdge=S.selectedBus=S.selectedDrawing=S.selectedSegment=null;
 });
}
function finishConnectionJunction(pointer,hit){
 if(!S.pendingPort||S.readOnly)return false;
 const pending=S.pendingPort,source=S.display?.nodes.find(n=>n.id===pending.node);
 const destination=source&&connectionJunction(source,pending.port,pointer,hit);
 if(!destination)return false;
 if(destination.split)insertConnectionJunction(destination.split,pending,destination.port);
 else{
  resetConnectionCommand();
  connectPorts(pending.node,pending.port,destination.node.id,destination.port);
 }
 return true;
}
function connectionBlockTemplate(source){
 if(S.connectionBlockChoice==='source-style'){
  const node=C.applyProperties(makeNode('block',0,0),'node',C.propertySnapshot(source,'node'));
  if(!['table','image','summary','label'].includes(source.type)){
   const shape=source.shape||({decision:'diamond',ellipse:'oval',comment:'rounded'})[source.type];
   Object.assign(node,{w:source.w,h:source.h,shape});
   if(source.customBlock)node.customBlock=C.clone(source.customBlock);
  }
  return node;
 }
 const [library,id]=(S.connectionBlockChoice||'').split(':');
 const definition=(library==='example'?C.blockExamples:savedBlocks()).find(def=>def.id===id);
 if(!S.connectionBlockTemplate||S.connectionBlockTemplate.definition!==definition){
  S.connectionBlockTemplate={definition,node:definition?makeCustomBlock(definition):makeNode('block',0,0)};
 }
 return S.connectionBlockTemplate.node;
}
function connectionDestination(source,sourcePort,pointer,hit){
 const port=hit?.closest('[data-port]'),target=port&&S.display.nodes.find(n=>n.id===port.dataset.owner);
 if(target)return {node:target,port:port.dataset.port};
 const junction=connectionJunction(source,sourcePort,pointer,hit);
 if(junction)return junction;
 if(S.connectionMode!=='block'||S.addingBus||S.addingBusPair||!isConnectionSpace(hit))return null;
 const at=worldPoint(pointer),from=C.endpoint(source,sourcePort),template=connectionBlockTemplate(source);
 const node={...template,id:'connection-ghost',x:at.x-template.w/2,y:at.y-template.h/2};
 const dx=at.x-from.x,dy=at.y-from.y;
 const ortho=!pointer.altKey&&(S.editModes.ortho||pointer.shiftKey);
 const horizontal=ortho?['left','right'].includes(from.side):Math.abs(dx)>=Math.abs(dy);
 const side=horizontal?(dx>=0?'left':'right'):(dy>=0?'top':'bottom');
 if(ortho){
  const to=C.endpoint(node,side);
  if(horizontal)node.y+=from.y-to.y;else node.x+=from.x-to.x;
 }
 const edge={id:'placement-link',source:source.id,sourcePort,target:node.id,targetPort:side};
 const snap=C.snapConnectedMove([...S.display.nodes,node],[edge],[node.id],node.id,0,0,S.view.z,pointer.altKey?{}:S.editModes,ortho?(horizontal?'x':'y'):null);
 node.x+=snap.dx;node.y+=snap.dy;
 return {node,port:side,newBlock:true,guides:snap.guides,straight:snap.straightEdges.length>0};
}
function renderConnectionPreview(){
 const line=$('#connection-preview path'),marker=$('#connection-junction-preview'),ghost=$('#connection-ghost');
 if(!line||!ghost)return;
 const pointer=S.connectionPointer,hit=connectionHit(pointer),pending=S.pendingPort;
 const source=pending&&S.display?.nodes.find(n=>n.id===pending.node);
 ghost.hidden=true;marker?.setAttribute('hidden','');S.connectionGuides=[];S.connectionGuideNode=null;
 if(S.readOnly||currentModal||!source||!hit){line.removeAttribute('d');renderGuides();return;}
 const from=C.endpoint(source,pending.port),destination=connectionDestination(source,pending.port,pointer,hit);
 let d;
 if(destination){
  const {node,port,newBlock,straight,guides}=destination;
  if(destination.point&&marker){
   marker.setAttribute('cx',destination.point.x);marker.setAttribute('cy',destination.point.y);marker.setAttribute('r',4/Math.max(.05,S.view.z));marker.removeAttribute('hidden');
  }
  const edge={source:source.id,sourcePort:junctionOutputPort(source,pending.port,node,port),target:node.id,targetPort:port,style:straight?'straight':undefined};
  if(S.addingBus&&page().buses.find(b=>b.id===S.addingBus)?.mode==='in'){
   [edge.source,edge.target]=[edge.target,edge.source];
   [edge.sourcePort,edge.targetPort]=[edge.targetPort,edge.sourcePort];
  }
  d=C.edgePath(edge,new Map([[source.id,source],[node.id,node]]))?.d;
  if(newBlock){
   Object.assign(ghost.style,{left:node.x+'px',top:node.y+'px',width:node.w+'px',height:node.h+'px'});
   const visual=blockVisual(node),outline=C.customBlockData(node)?.definition.outline||(visual!=='auto'?visual:node.type==='decision'?'diamond':node.type==='ellipse'?'oval':null);
   ghost.classList.toggle('has-template',!!outline);
   ghost.style.setProperty('--ghost-fill',node.fill||'#eef0ff');
   setSceneMarkup(ghost,outline?blockOutline(outline,node.fill||'#eef0ff','#555ce9'):'');
   S.connectionGuides=guides;S.connectionGuideNode=node;
   ghost.hidden=false;
  }
 }else{
  const to=worldPoint(pointer);
  d=`M${from.x},${from.y} L${to.x},${to.y}`;
 }
 if(d)line.setAttribute('d',d);else line.removeAttribute('d');
 renderGuides();
}
function trackConnectionPointer(e){S.connectionPointer={clientX:e.clientX,clientY:e.clientY,altKey:e.altKey,shiftKey:e.shiftKey};renderConnectionPreview();}
function placeConnectedBlock(e){
 const pending=S.pendingPort,source=pending&&page().nodes.find(n=>n.id===pending.node),shown=source&&S.display.nodes.find(n=>n.id===source.id);
 if(!shown||source.editLocked||!C.ports(source).some(p=>p.id===pending.port))return;
 const destination=connectionDestination(shown,pending.port,e,connectionHit(e));
 if(!destination?.newBlock)return;
 const node={...C.clone(destination.node),id:C.uid('node')};
 resetConnectionCommand();
 change(()=>{
  page().nodes.push(node);
  const edge=makeConnection(source.id,junctionOutputPort(shown,pending.port,node,destination.port),node.id,destination.port);if(destination.straight)edge.style='straight';
  page().edges.push(edge);
  S.selected=new Set([node.id]);S.selectedEdges.clear();S.selectedDrawings.clear();S.selectedBuses.clear();
  S.selectedEdge=S.selectedBus=S.selectedDrawing=S.selectedSegment=null;
 });
}
function startPortConnection(e,port){
 e.preventDefault();
 const node=port.dataset.owner,portId=port.dataset.port,gesture={node};
 S.portGesture=gesture;updateConnectStatus();
 let moved=false;
 startDrag(e,ev=>{
  if(S.portGesture!==gesture)return;
  if(!moved){
   if(Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<=5)return;
   moved=true;
   if(!S.addingBus)S.pendingPort={node,port:portId};
   trackConnectionPointer(ev);renderScene();
  }else trackConnectionPointer(ev);
 },ev=>{
  if(S.portGesture!==gesture)return;
  S.portGesture=null;
  if(ev.type==='pointercancel')return cancelConnectionCommand();
  trackConnectionPointer(ev);
  if(!moved){choosePort(node,portId);return;}
  const hit=connectionHit(ev),next=hit?.closest('[data-port]');
  if(next)choosePort(next.dataset.owner,next.dataset.port);
 else if(!finishConnectionJunction(ev,hit)&&S.connectionMode==='block'&&isConnectionSpace(hit))placeConnectedBlock(ev);
  renderConnectionPreview();updateConnectStatus();
 });
}
function routeInspector(e){return e.bus?'<small>Магистраль перемещается за круглый маркер. Отдельную ветвь сначала выведите из гребёнки.</small>':`<small>Щёлкните участок линии, затем Delete — убрать изгиб. Квадратный маркер перемещает участок.</small><div class="property-actions">${command('route-clear','undo','Сбросить весь ручной маршрут','Автоматический маршрут')}</div>`;}
let pendingImageSelection=null;
function stopPlacement(){
 pendingImageSelection=null;
 if(S.placement?.url)URL.revokeObjectURL(S.placement.url);
 S.placement=null;$('#placement-preview')?.remove();if($('#stage'))$('#stage').style.cursor='default';
}
function showPlacement(e){if(!S.placement||!$('#world'))return;const p=worldPoint(e),n={...S.placement.node,x:p.x,y:p.y,_ghost:true};S.placement.point=p;let el=$('#placement-preview');if(!el){el=document.createElement('div');el.id='placement-preview';$('#world').append(el);}el.innerHTML=nodeHTML(n,false);if(S.placement.url){const img=el.querySelector('img.photo');if(img)img.src=S.placement.url;}}
function startPlacement(node,file=null){stopPlacement();S.tool=node.type;S.pendingPort=null;S.addingBus=S.addingBusPair=null;S.placement={node,file,url:file?URL.createObjectURL(file):null};renderTools();$('#stage').style.cursor='crosshair';$('#stage').onpointermove=showPlacement;$('#stage').onpointerleave=()=>{if($('#placement-preview'))$('#placement-preview').innerHTML='';};}
async function v074SetTool(t){
 if(S.readOnly&&!['select','pan'].includes(t))return;
 stopPlacement();if(['block','decision','text','table','note','label'].includes(t)){const n=makeNode(t,0,0);if(t==='decision'){n.w=160;n.h=110;}startPlacement(n);return;}
 if(t==='image'){
  const request=pendingImageSelection=operationContext();
  try{
   const [file]=await pickFiles('image/*',false);
   if(!file||pendingImageSelection!==request||!contextCurrent(request,true))return;
   const image=new Image(),url=URL.createObjectURL(file);
   image.src=url;
   try{await image.decode();}catch{}finally{URL.revokeObjectURL(url);}
   if(pendingImageSelection!==request||!contextCurrent(request,true))return;
   const n=makeNode('image',0,0);n.w=Math.min(250,image.naturalWidth||200);n.h=n.w*(image.naturalHeight||200)/(image.naturalWidth||200);
   startPlacement(n,file);
  }finally{if(pendingImageSelection===request)pendingImageSelection=null;}
  return;
 }
 if(t==='emoji'){emojiPicker(g=>{const n=makeNode('text',0,0);n.title=g;n.w=100;n.h=100;n.fontSize=54;startPlacement(n);});return;}
 return v4SetTool(t);
}
function addNode(type,point){if(!point)return setTool(type);if(S.readOnly)return;
 change(()=>{const n=makeNode(type,point.x,point.y);page().nodes.push(n);S.selected=new Set([n.id]);S.selectedEdge=S.selectedBus=null;S.selectedEdges.clear();S.tool='select';});
}
async function placePending(point){
 const place=S.placement;if(!place||S.readOnly)return;
 const ctx=operationContext(),target=page(),tool=S.tool;
 stopPlacement();
 const material=place.file?await uploadFile(place.file):null;
 if(!contextCurrent(ctx)||!S.project.pages.includes(target))return;
 const node={...place.node,id:C.uid('node'),x:point.x,y:point.y};
 if(material)Object.assign(node,{title:material.title,imageMaterial:material.id,fill:'transparent',stroke:'transparent'});
 change(()=>{
  target.nodes.push(node);
  if(page()!==target||S.tool!==tool||S.placement)return;
  S.selected=new Set([node.id]);S.selectedEdge=S.selectedBus=null;S.selectedEdges.clear();S.tool='select';
 });
}
async function insertImages(files,point){
 if(!point){if(files.length)startPlacement(makeNode('image',0,0),files[0]);return;}
 const ctx=operationContext(),target=page();
 for(const [index,file] of files.entries()){
  if(!contextCurrent(ctx)||!S.project.pages.includes(target))return;
  const material=await uploadFile(file);
  if(!contextCurrent(ctx)||!S.project.pages.includes(target))return;
  const node=makeNode('image',point.x+index*24,point.y+index*24);
  Object.assign(node,{title:material.title,imageMaterial:material.id,w:200,h:160,fill:'transparent',stroke:'transparent'});
  change(()=>{target.nodes.push(node);if(page()===target)S.selected=new Set([node.id]);});
 }
}
function movementMessage(plan){return 'В цепочке есть зафиксированный блок: '+plan.locked.map(id=>page().nodes.find(n=>n.id===id)?.title).join(', ')+'. Снимите фиксацию перед переносом цепочки.';}
function movementView(){return {folds:new Set(collapsed()),compact:S.compact,folded:new Set(S.folded),options:{collapsedRows:new Set(collapsedRows()),tableClassViews:S.tableClassViews,labelScope:currentLabelScope()?.id},strict:true};}
function applyMovedGeometry(page,preview){page.nodes=preview.nodes;page.edges=preview.edges;page.buses=preview.buses;}

const moveScopes={selection:'Только выделенное',neighbors:'С соседями',chain:'Вся цепочка'};
let moveCommand=null;
function activeMoveCommand(){
 if(moveCommand&&(!contextCurrent(moveCommand.ctx,true)||page()!==moveCommand.page||S.editVersion!==moveCommand.version))stopMoveCommand();
 return moveCommand;
}
function stopMoveCommand(){
 if(!moveCommand)return;
 moveCommand.stopDrag?.();moveCommand=null;S.guides=[];
}
function cancelMoveCommand(){stopMoveCommand();renderScene();}
function beginMoveCommand(node,ids){
 if(S.readOnly||!page().nodes.includes(node)||node.locked||node.editLocked)return;
 finishQuickEdit();stopSourceLeader();closeNodeStatus();stopMoveCommand();stopPlacement();resetConnectionCommand();
 sourceLeaderSelection=null;S.propertyPainter.source=null;S.iconEdit=false;S.quickCell=null;
 S.tool='select';S.selected=new Set(ids);S.selectedEdges.clear();S.selectedBuses.clear();S.selectedDrawings.clear();
 S.selectedEdge=S.selectedBus=S.selectedDrawing=S.selectedSegment=null;
 const scope='selection',plan=C.dragPlan(page(),ids,collapsed(),{oneTimeScope:scope});
 if(plan.locked.length){render();return toast(movementMessage(plan));}
 moveCommand={ctx:operationContext(),page:page(),version:S.editVersion,driver:node.id,ids:new Set(ids),scope,plan};
 render();$('[data-move-scope=selection]')?.focus({preventScroll:true});
}
function renderMoveCommand(){
 const notice=$('#move-command'),current=activeMoveCommand();if(!notice)return;
 notice.hidden=!current;
 $('#stage').classList.toggle('move-command-active',!!current);
 if(current)for(const button of $$('[data-move-scope]',notice))button.setAttribute('aria-pressed',String(button.dataset.moveScope===current.scope));
 for(const el of $$('#nodes > [data-node]'))
  el.classList.toggle('move-command-member',!!current?.plan.ids.has(el.dataset.node)&&!current.ids.has(el.dataset.node));
}
function dragMoveCommand(e,current){
 if(current.stopDrag)return;
 const target=e.target.closest('[data-node]'),moving=current.ids.has(target?.dataset.node);
 const driver=moving?target.dataset.node:current.driver;
 const visual=S.display.nodes,edges=S.display.edges,root=visual.find(node=>node.id===driver);
 if(!root)return cancelMoveCommand();
 e.preventDefault();
 const start=moving?worldPoint(e):{x:root.x+root.w/2,y:root.y+root.h/2};
 const base=current.page,ids=current.plan.ids,plan=C.prepareMove(base,ids,driver,S.display,movementView());
 let delta=null,axis=null;
 function preview(event){
  if(activeMoveCommand()!==current)return;
  const point=worldPoint(event);let dx=point.x-start.x,dy=point.y-start.y;
  if(moving&&!delta&&Math.hypot(dx,dy)*S.view.z<4)return;
  if(event.shiftKey||S.editModes.ortho){axis||=Math.abs(dx)>=Math.abs(dy)?'x':'y';if(axis==='x')dy=0;else dx=0;}else axis=null;
  const snap=C.snapConnectedMove(visual,edges,ids,driver,dx,dy,S.view.z,event.altKey?{}:S.editModes,axis);
  if(delta?.x===snap.dx&&delta.y===snap.dy)return;
  delta={x:snap.dx,y:snap.dy};S.guides=snap.guides;
  current.preview=C.moveNodes(base,ids,delta.x,delta.y,driver,plan);
  renderScene();
 }
 current.stopDrag=startDrag(e,preview,event=>{
  if(activeMoveCommand()!==current)return;
  current.stopDrag=null;suppressCanvasControlClick=e.pointerId;
  if(event.type==='pointercancel')return cancelMoveCommand();
  preview(event);
  if(!delta)return;
  commitMoveCommand(current,current.preview,delta);
 });
}
function commitMoveCommand(current,next,delta){
 const {page:base}=current,feedback=next.movement;
 stopMoveCommand();
 if((delta.x||delta.y)&&feedback.fraction>0)change(()=>applyMovedGeometry(base,next));
 else renderScene();
 if(feedback.limited)toast(feedback.reason);
}

function tableGeometry(node,table){
 const fitted=C.fitTableWords({...node,table,w:table.widths.reduce((sum,width)=>sum+width,0)});
 return {table:fitted.table,w:fitted.w,h:C.tableMetrics(fitted).total};
}
function scaleTableGeometry(node,shown,width,height){
 const table={...node.table},metric=C.tableMetrics(shown);
 if(width!==undefined){
  const tracks=shown.table.widths,base=shown.w;
  let ratio=Math.max(width/base,32/Math.min(...tracks));
  const fitted=tableGeometry(node,{...table,widths:tracks.map(value=>value*ratio)});
  ratio=Math.max(ratio,...fitted.table.widths.map((value,i)=>value/tracks[i]));
  table.widths=tracks.map(value=>value*ratio);
 }
 const visibleHeight=metric.heights.reduce((sum,value)=>sum+value,0);
 if(height!==undefined&&visibleHeight&&!shown.tableFolded){
  const fixed=metric.total-visibleHeight;
  const rows=C.tableMetrics({...shown,_tableClassView:null}).heights.map((value,i)=>metric.heights[i]||value);
  const ratio=Math.max((height-fixed)/visibleHeight,24/Math.min(...rows));
  table.autoSize=false;table.heights=rows.map(value=>value*ratio);
 }
 return tableGeometry(node,table);
}
function tableTrackGeometry(node,shown,axis,index,size){
 const table={...node.table,widths:[...shown.table.widths]};
 if(axis==='col')table.widths[index]=Math.max(32,size);
 else{
  table.autoSize=false;
  const visible=C.tableMetrics(shown).heights;
  table.heights=C.tableMetrics({...shown,_tableClassView:null}).heights.map((value,i)=>visible[i]||value);
  table.heights[index]=Math.max(24,size);
 }
 return tableGeometry(node,table);
}
function startTableResize(e,node,shown,dimensions){
 const origin=worldPoint(e),initial={...shown};let result;
 startDrag(e,event=>{
  const pt=worldPoint(event),dx=pt.x-origin.x,dy=pt.y-origin.y;
  if(!result&&Math.hypot(dx,dy)*S.view.z<3)return;
  result=dimensions(initial,dx,dy);
  let preview={...initial,...result,_fullTableWidth:result.w};
  if(initial._tableClassView?.axis==='col')preview=C.projectTableWidth(preview);
  preview.h=initial.tableFolded?initial.h:C.tableMetrics(preview).total;
  Object.assign(shown,preview);
  const el=$(`#nodes [data-node="${CSS.escape(node.id)}"]`);
  if(el)el.outerHTML=nodeHTML(shown);
  renderEdges();renderSourceLeaders();
 },event=>{
  if(!result)return;
  if(event.type==='pointercancel'||!page().nodes.includes(node))return renderScene();
  change(()=>Object.assign(node,result));
 });
}
function dragConnectionRoute(e,edge,routeAt,limitMessage){
 const initial=S.display,issues=new Set(C.geometryConflicts(initial,true)),ctx=operationContext(),version=S.editVersion;
 const current=()=>contextCurrent(ctx,true)&&S.editVersion===version&&page().edges.includes(edge);
 let route,limited=false;
 startDrag(e,event=>{
  if(!current())return;
  const candidate=routeAt(event,!!route);
  if(candidate===null){limited=true;return;}
  if(!candidate)return;
  limited=!C.routeEditAllowed(initial,edge.id,candidate,issues);
  if(limited)return;
  route=candidate;
  S.display={...initial,edges:initial.edges.map(shown=>shown.id===edge.id?candidate:shown)};
  renderEdges();
 },event=>{
  const commit=event.type==='pointerup'&&current();
  if(route){
   suppressCanvasControlClick=e.pointerId;
   if(commit)change(()=>copyRoute(edge,route));
   else if(!S.home)renderScene();
  }
  if(limited&&commit)toast(limitMessage);
 });
}
function dragBusHandle(e,bus,start){
 const initial=S.display,route=S.bundle.buses.find(b=>b.id===bus.id);
 if(!route||bus.editLocked)return;
 const free=route.mode==='free',field=free?'axis':'offset',axis=route.vertical?'x':'y';
 const origin=free?route.axis:Math.abs(route.axis-route.anchor[axis]);
 const direction=!free&&['left','top'].includes(route.anchor.side)?-1:1;
 const issues=free?new Set(C.busGeometryConflicts(initial,bus.id)):null,ctx=operationContext(),version=S.editVersion;
 const current=()=>contextCurrent(ctx,true)&&S.editVersion===version&&page().buses.includes(bus);
 let position,limited=false;
 e.preventDefault();
 startDrag(e,event=>{
  if(!current())return;
  const delta=worldPoint(event)[axis]-start[axis];
  if(position===undefined&&Math.abs(delta)*S.view.z<3)return;
  limited=free&&!C.busEditAllowed(initial,bus.id,origin+delta,issues);
  if(limited)return;
  position=free?origin+delta:Math.max(24,origin+direction*delta);
  S.display={...initial,buses:initial.buses.map(shown=>shown.id===bus.id?{...shown,[field]:position}:shown)};
  renderEdges();
 },event=>{
  const commit=event.type==='pointerup'&&current();
  if(position!==undefined){
   suppressCanvasControlClick=e.pointerId;
   if(commit&&position!==origin)change(()=>{bus[field]=position;});
   else if(!S.home)renderScene();
  }
  if(limited&&commit)toast('Общая линия остановлена у блока или другой связи.');
 });
}
function v074OnPointerDown(e,moveSelection=false){
 if(S.home)return;const target=e.target,wp=worldPoint(e);if(e.button===2)return;if(S.readOnly&&e.button===0&&!S.space&&target.closest('[data-edge]')){e.preventDefault();const id=target.closest('[data-edge]').dataset.edge;S.selected.clear();S.selectedBus=null;if(e.shiftKey){if(S.selectedEdges.has(id))S.selectedEdges.delete(id);else S.selectedEdges.add(id);}else S.selectedEdges=new Set([id]);S.selectedEdge=S.selectedEdges.size===1?[...S.selectedEdges][0]:null;renderEdges();renderInspector();return;}if(handleQuickPointer(e))return;
 if(S.placement&&e.button===0&&!S.space){e.preventDefault();placePending(wp).catch(err=>toast(err.message));return;}
 if(e.button===1||S.space||S.tool==='pan')return v4OnPointerDown(e);
 const grip=target.closest('[data-resize]');if(grip&&!S.readOnly&&e.button===0){
  const n=page().nodes.find(n=>n.id===grip.dataset.resize);if(!n||n.locked||n.editLocked||n.autoSize&&!n.table)return;
  e.preventDefault();const d=S.display.nodes.find(x=>x.id===n.id),el=grip.closest('[data-node]'),w=d.w,h=d.h,baseX=d.x,baseY=d.y;
  if(n.table)return startTableResize(e,n,d,(base,dx,dy)=>scaleTableGeometry(n,base,Math.abs(dx)>.01?w+dx:undefined,Math.abs(dy)>.01?h+dy:undefined));
  const ports=C.ports(d),portEls=$$('[data-port]',el),side=grip.dataset.resizeSide||'se',ctx=operationContext();
  let dimensions;
  startDrag(e,event=>{
   const pt=worldPoint(event),dx=pt.x-wp.x,dy=pt.y-wp.y;
   if(!contextCurrent(ctx,true)||!dimensions&&Math.hypot(dx,dy)*S.view.z<3)return;
   el.classList.add('resizing');
   const width=Math.max(60,w+(side.includes('w')?-dx:side.includes('e')?dx:0));
   const height=Math.max(30,h+(side.includes('n')?-dy:side.includes('s')?dy:0));
   const x=side.includes('w')?baseX+w-width:baseX,y=side.includes('n')?baseY+h-height:baseY;
   dimensions={x:n.x+x-baseX,y:n.y+y-baseY,w:width,h:height};
   Object.assign(d,{x,y,w:width,h:height});
   Object.assign(el.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
   nodeMarkup.delete(el);
   if(n.type==='label')renderLabelFrameGeometry(d);
   for(const p of C.nodeOutline(d)?C.ports(d):ports){
    const port=portEls.find(el=>el.dataset.port===p.id);if(port){port.style.left=p.x*width+'px';port.style.top=p.y*height+'px';}
   }
   renderEdges();renderSourceLeaders();
  },event=>{
   if(!dimensions||!contextCurrent(ctx,true))return;
   if(event.type==='pointercancel')return render();
   change(()=>Object.assign(n,dimensions));
  });return;
 }

 const segment=target.closest('[data-segment-edge]');if(segment&&!S.readOnly){
  e.preventDefault();
  const edge=page().edges.find(x=>x.id===segment.dataset.segmentEdge),visible=edge&&S.bundle.routes.get(edge.id);
  if(!visible||edge.editLocked)return;
  const i=+segment.dataset.segmentIndex,seg=C.routeSegments(visible)[i];
  if(!seg)return;
  const shown=S.display.edges.find(x=>x.id===edge.id),nodes=new Map(S.display.nodes.map(n=>[n.id,n]));
  S.selected.clear();S.selectedEdge=edge.id;S.selectedEdges=new Set([edge.id]);S.selectedBus=null;S.selectedSegment={edge:edge.id,index:i};
  renderEdges();renderInspector();
  if(seg.terminal)return;
  dragConnectionRoute(e,edge,(event,moving)=>{
   const point=worldPoint(event),delta=seg.vertical?point.x-wp.x:point.y-wp.y;
   if(!moving&&Math.abs(delta)*S.view.z<3)return;
   const candidate=C.moveVisibleSegment(shown,nodes,i,delta,visible);
   return candidate===shown?null:candidate;
  },'Участок остановлен: связь не должна проходить через блок или пересекать другую ветвь.');
  return;
 }
 if(!target.closest('[data-route-index]'))S.selectedSegment=null;
 const obj=target.closest('.icon-object');if(obj&&e.button===0&&!S.readOnly&&(S.selected.has(obj.dataset.iconNode)||S.iconEdit)){
  e.preventDefault();e.stopPropagation();
  const n=page().nodes.find(n=>n.id===obj.dataset.iconNode),icon=n?.icons[+obj.dataset.iconIndex];
  if(!icon||n.editLocked)return;
  S.selected=new Set([n.id]);S.selectedIcon=+obj.dataset.iconIndex;S.iconEdit=true;
  S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();S.selectedEdges.clear();
  const origin={x:icon.x??0,y:icon.y??0,w:icon.w||36,h:icon.h||icon.w||36},resize=!!target.closest('[data-icon-resize]');
  const ctx=operationContext(),version=S.editVersion,style=obj.getAttribute('style');
  let geometry;
  startDrag(e,event=>{
   if(!contextCurrent(ctx,true)||S.editVersion!==version)return;
   const point=worldPoint(event);let dx=point.x-wp.x,dy=point.y-wp.y;
   if(!geometry&&Math.hypot(dx,dy)*S.view.z<3)return;
   if(resize){
    const w=Math.max(8,origin.w+dx),h=event.shiftKey?w*origin.h/origin.w:Math.max(8,origin.h+dy);
    geometry={w,h};obj.style.width=w+'px';obj.style.height=h+'px';
   }else{
    if(event.shiftKey){if(Math.abs(dx)>=Math.abs(dy))dy=0;else dx=0;}
    const x=origin.x+dx,y=origin.y+dy;
    geometry={x,y};obj.style.left=x+'px';obj.style.top=y+'px';
   }
  },event=>{
   if(style===null)obj.removeAttribute('style');else obj.setAttribute('style',style);
   if(geometry&&event.type==='pointerup'&&contextCurrent(ctx,true)&&S.editVersion===version)change(()=>Object.assign(icon,geometry));
   else if(!S.home){renderInspector();renderScene();}
  });return;
 }
 if(target.closest('button,a,[data-port],[data-resize],[data-route-index],[data-bus-handle],.material-badges,[data-open-material],[data-node-material]')||S.tool!=='select'&&!moveSelection||e.button!==0)return v4OnPointerDown(e);
 const nd=target.closest('[data-node]');if(!nd)return v4OnPointerDown(e);
 closePopover();S.justDragged=false;const id=nd.dataset.node,n=page().nodes.find(n=>n.id===id);if(!n)return;const was=S.selected.has(id);S.iconEdit=false;
 if(e.shiftKey)S.selected.add(id);else if(!was)S.selected=new Set([id]);S.selectedEdges.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();
 for(const el of $$('#nodes .node'))el.classList.toggle('selected',S.selected.has(el.dataset.node));renderInspector();
 if(S.readOnly||n.locked||n.editLocked)return;const plan=C.dragPlan(page(),S.selected,collapsed(),{...S.editModes,collapsedRows:collapsedRows()});if(plan.locked.length){toast(movementMessage(plan));return;}
 e.preventDefault();startBlockDrag(e,wp,id,plan.ids,was);
}
function startBlockDrag(e,start,id,ids,wasSelected){
 const pg=page(),ctx=operationContext(),version=S.editVersion,display=S.display;
 const drag={page:pg,version,preview:null};
 const current=()=>contextCurrent(ctx,true)&&page()===pg&&S.editVersion===version;
 let prepared,axis=null,delta;
 startDrag(e,event=>{
  if(!current())return;
  const point=worldPoint(event);let dx=point.x-start.x,dy=point.y-start.y;
  if(!prepared&&Math.hypot(dx,dy)*S.view.z<4)return;
  if(!prepared){
   prepared=C.prepareMove(pg,ids,id,display,movementView());
   S.dragMoving=ids;S.dragMovement=drag;
  }
  if(event.shiftKey||S.editModes.ortho){axis||=Math.abs(dx)>=Math.abs(dy)?'x':'y';if(axis==='x')dy=0;else dx=0;}else axis=null;
  const snap=C.snapConnectedMove(display.nodes,display.edges,ids,id,dx,dy,S.view.z,event.altKey?{}:S.editModes,axis);
  delta=snap;S.guides=snap.guides;
  const next=C.moveNodes(pg,ids,snap.dx,snap.dy,id,prepared);
  if(snap.straightEdges?.length){
   const straight=new Set(snap.straightEdges);
   next.edges=next.edges.map(edge=>{
    if(straight.has(edge.id))copyRoute(edge,{});
    return edge;
   });
  }
  drag.preview=next;renderScene();highlightMoving();
 },event=>{
  S.guides=[];S.dragMoving=null;S.dragMovement=null;
  for(const el of $$('#nodes .chain-moving'))el.classList.remove('chain-moving');
  if(!current()||event.type!=='pointerup'){if(prepared&&!S.home)renderScene();return;}
  if(prepared){
   const {preview}=drag,feedback=preview.movement;
   suppressCanvasControlClick=e.pointerId;
   if((delta.dx||delta.dy)&&feedback.fraction>0)change(()=>applyMovedGeometry(pg,preview));
   else renderScene();
   if(feedback.limited)toast(feedback.reason);
  }else if(e.shiftKey&&wasSelected){S.selected.delete(id);renderScene();renderInspector();}
 });
}
function nudge(key,step){if(S.readOnly||!S.selected.size)return;const dx=key==='ArrowLeft'?-step:key==='ArrowRight'?step:0,dy=key==='ArrowUp'?-step:key==='ArrowDown'?step:0;
 const current=activeMoveCommand();
 if(current){
  if(current.stopDrag)return;
  const {page:base,driver,plan:{ids}}=current,prepared=C.prepareMove(base,ids,driver,S.display,movementView());
  return commitMoveCommand(current,C.moveNodes(base,ids,dx,dy,driver,prepared),{x:dx,y:dy});
 }
 const plan=C.dragPlan(page(),S.selected,collapsed(),{...S.editModes,collapsedRows:collapsedRows()});if(plan.locked.length)return toast(movementMessage(plan));
 const pg=page(),driver=[...S.selected].find(id=>plan.ids.has(id)),prepared=C.prepareMove(pg,plan.ids,driver,S.display,movementView());
 const preview=C.moveNodes(pg,plan.ids,dx,dy,driver,prepared);
 if(preview.movement.fraction>0)change(()=>applyMovedGeometry(pg,preview));
 if(preview.movement.limited)toast(preview.movement.reason);
}
function v074OnDoubleClick(e){const cell=e.target.closest('[data-table-cell]');if(cell&&!e.target.closest('button,a')){e.preventDefault();beginQuickEdit(cell,e);return;}const icon=e.target.closest('.icon-object');if(icon){S.selected=new Set([icon.dataset.iconNode]);S.selectedIcon=+icon.dataset.iconIndex;S.iconEdit=true;render();return;}
 const segment=e.target.closest('[data-segment-edge]');if(segment){if(!S.readOnly)deleteSegment(segment.dataset.segmentEdge,+segment.dataset.segmentIndex);return;}return v4OnDoubleClick(e);
}
function v074OnKey(e){
 if(quickEdit&&e.target.closest?.('.quick-editing')){if(e.key==='Escape'||(e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();finishQuickEdit(e.key!=='Escape');render();}return;}
 if(e.key==='Escape'&&currentModal?.kind==='table'&&currentModal.dismissTransientUI?.()){e.preventDefault();return;}
 if(!S.readOnly&&!currentModal&&!e.target.closest?.('input,textarea,select,[contenteditable=true]')&&S.selectedSegment&&S.selectedEdge===S.selectedSegment.edge&&['Delete','Backspace'].includes(e.key)){e.preventDefault();deleteSegment(S.selectedSegment.edge,S.selectedSegment.index);return;}
 if(e.key==='Escape'){stopPlacement();S.addingBusPair=null;S.selectedSegment=null;}

 if(S.iconEdit&&S.selected.size===1&&!e.target.closest?.('input,textarea,select,[contenteditable=true]')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)&&!S.readOnly){const ic=selected()?.icons?.[S.selectedIcon];if(ic){e.preventDefault();const d=e.shiftKey?10:1;change(()=>{ic.x=(ic.x||0)+(e.key==='ArrowLeft'?-d:e.key==='ArrowRight'?d:0);ic.y=(ic.y||0)+(e.key==='ArrowUp'?-d:e.key==='ArrowDown'?d:0);});return;}}
 return v4OnKey(e);
}
async function v074Action(a){if(quickEdit)finishQuickEdit();const n=selected();
 if(a==='align-connection')return alignConnection();
 if(a==='home'||a==='preview')stopPlacement();
 if(S.readOnly&&['combine-auto','move-icons','remove-icon','icon-emoji','icon-upload','bus-add-branch'].includes(a))return;
 if(a==='combine-auto'||a==='combine-out'||a==='combine-in')return combineSelected(a.slice(8));
 if(a==='move-icons'&&n){if(!n.icons?.length)return toast('Сначала прикрепите картинку к блоку');S.iconEdit=!S.iconEdit;S.selectedIcon=Math.max(0,Math.min(S.selectedIcon,n.icons.length-1));renderInspector();renderScene();return;}
 if(a==='remove-icon'&&n){change(()=>{n.icons.splice(Math.min(S.selectedIcon,n.icons.length-1),1);S.selectedIcon=0;});return;}
 if(a==='icon-emoji')return v4Action('emoji-text');
 if(a==='icon-upload'&&n){const fs=await pickFiles('image/*',false);if(!fs.length)return;const m=await uploadFile(fs[0]);change(()=>{n.icons.push({id:C.uid('icon'),material:m.id,x:Math.max(0,n.w-48),y:Math.max(0,n.h-48),w:40,h:40});S.selectedIcon=n.icons.length-1;S.iconEdit=true;});return;}
 if(a==='bus-add-branch'){const b=page().buses.find(x=>x.id===S.selectedBus);if(b?.mode==='free'){S.addingBusPair=b.id;S.addingBus=null;S.pendingPort=null;renderScene();return;}S.addingBusPair=null;}
 return v4Action(a);
}
function v074OnChange(e){const id=e.target.id,n=selected(),v=e.target.value;if(id.startsWith('visibility-')){S.visibility[id.slice(11)]=e.target.checked;dbPut('visibility-v074',S.visibility).catch(()=>{});renderScene();renderPopover();return;}if(e.target.matches('[data-row-behavior]')){setRowControl(e.target.dataset.rowNode,e.target.dataset.rowBehavior,e.target.checked);return;}if(S.readOnly&&!id.startsWith('layout-'))return;if(id==='edge-arrow-start'&&S.selectedEdge){const edge=page().edges.find(x=>x.id===S.selectedEdge);if(edge)change(()=>edge.arrowStart=e.target.checked);return;}
 if(!S.readOnly&&S.selectedEdge&&['edge-label-centered','edge-label-segment'].includes(id)){const edge=page().edges.find(x=>x.id===S.selectedEdge);if(edge)change(()=>{if(id==='edge-label-centered')edge.labelCentered=e.target.checked;else if(v==='auto')delete edge.labelSegment;else edge.labelSegment=+v;});return;}
 if(id==='layout-symmetry'||id==='layout-symmetry-gap'){
  const value=id==='layout-symmetry'?e.target.checked:Math.max(24,Math.min(600,Number(v)||64));
  const apply=()=>{if(id==='layout-symmetry'&&!value){S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);page().layoutOptions.autoSpace=false;S.compact=false;}if(id==='layout-symmetry'&&value)page().layoutOptions.autoSpace=true;page().layoutOptions={...page().layoutOptions,[id==='layout-symmetry'?'busSymmetry':'symmetryGap']:value};};
  if(S.readOnly){apply();render();}else change(apply);return;
 }
 if(!S.readOnly&&n&&['node-auto-size','node-relative-lock'].includes(id)){const checked=e.target.checked;change(()=>{if(id==='node-relative-lock'){S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);page().nodes.find(x=>x.id===n.id).relativeLock=checked;}else{const shown=S.display.nodes.find(x=>x.id===n.id);if(!checked&&shown){n.w=shown.w;n.h=shown.h;}if(checked){n.autoBaseW=n.w;n.autoBaseH=n.h;}n.autoSize=checked;}});return;}
 if(!S.readOnly&&['bus-auto-align','bus-align-gap'].includes(id)&&S.selectedBus){const b=page().buses.find(x=>x.id===S.selectedBus);if(b)change(()=>{if(id==='bus-auto-align'){if(!e.target.checked)S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);page().buses.find(x=>x.id===b.id).autoAlign=e.target.checked;}else b.alignGap=Math.max(16,Math.min(600,Number(v)||64));});return;}
 if(id==='table-word-wrap'&&n?.table&&!S.readOnly){change(()=>n.table.wordWrap=v==='hyphenate'?'hyphenate':'words');return;}
 if(id==='table-auto-size'&&n?.table&&!S.readOnly){const v=e.target.checked;change(()=>C.setTableAutoSize(n,v));return;}

 if(!S.readOnly){
  if(['edge-source-port','edge-target-port'].includes(id)&&S.selectedEdge){
   const edge=page().edges.find(x=>x.id===S.selectedEdge);if(!edge)return;
   const bus=page().buses?.find(b=>b.id===edge.bus),oldRoute=bus&&S.bundle?.buses.find(b=>b.id===bus.id);
   change(()=>{edge[id==='edge-source-port'?'sourcePort':'targetPort']=v;
    if(bus){const beforeMode=bus.mode;const pg=C.joinBus(page(),bus.id,[]);const updated=pg.buses.find(b=>b.id===bus.id);
     if(updated?.mode==='free'&&beforeMode!=='free'&&oldRoute){updated.orientation=oldRoute.vertical?'vertical':'horizontal';updated.axis=oldRoute.axis;}
     S.project.pages[S.pageIndex]=pg;}
   });return;
  }

  if(id==='node-type'&&n&&!n.table){change(()=>n.type=v);return;}
  if(id==='table-body-position'&&n?.table){change(()=>n.tableBodyPosition=v);return;}
  if(['bus-orientation','bus-axis','bus-style'].includes(id)&&S.selectedBus){const b=page().buses.find(b=>b.id===S.selectedBus);if(b)change(()=>{if(id==='bus-orientation'){b.orientation=v;delete b.axis;}if(id==='bus-axis')b.axis=Number(v)||0;if(id==='bus-style')b.style=v;});return;}
  if(id==='edge-style'&&S.selectedEdge){const e=page().edges.find(x=>x.id===S.selectedEdge);if(e)change(()=>e.style=v);return;}
  if(n?.icons?.length&&['icon-x','icon-y','icon-size','icon-width','icon-height'].includes(id)){const ic=n.icons[Math.min(S.selectedIcon,n.icons.length-1)];change(()=>{if(id==='icon-x')ic.x=Number(v)||0;else if(id==='icon-y')ic.y=Number(v)||0;else if(id==='icon-width')ic.w=Math.max(8,Math.min(2000,Number(v)||36));else if(id==='icon-height')ic.h=Math.max(8,Math.min(2000,Number(v)||36));else ic.w=ic.h=Math.max(8,Math.min(2000,Number(v)||36));});return;}
 }
 return v4OnChange(e);
}


/* 0.6 direct material chips. Preview opens the content itself, never an action chooser.
 * 'Location' is an in-app directory/path panel, not an OS Explorer integration.
 */
function findMaterial(id){return S.project?.materials?.find(m=>m.id===id)||null;}
function fileType(m){
 const path=(m?.filename||m?.path||m?.nativePath||m?.url||'').split(/[?#]/)[0],ext=path.split('.').pop().toLowerCase();
 if(m?.kind==='node')return 'node';if(m?.kind==='cell')return 'cell';if(m?.kind==='page')return 'page';
 if(['doc','docx','odt','rtf'].includes(ext))return 'doc';if(['ppt','pptx','odp'].includes(ext))return 'slides';if(['xls','xlsx','ods','csv'].includes(ext))return 'sheet';
 if(['zip','7z','rar','tar','gz'].includes(ext))return 'archive';if(ext==='pdf')return 'pdf';
 if(['mp4','webm','mov','m4v','ogg'].includes(ext))return 'video';if(['mp3','wav','flac','m4a'].includes(ext))return 'audio';if(['png','jpg','jpeg','svg','webp','gif','ico'].includes(ext))return 'image';
 return ({document:'doc',link:'link',video:'video',pdf:'pdf',audio:'audio',image:'image'})[m?.kind]||'file';
}
function inferMaterialKind(path){const t=fileType({path});if(t==='file'&&httpURL(path))return 'link';return {doc:'document',slides:'document',sheet:'document',archive:'document',file:'document'}[t]||t;}
const FILE_LABELS={pdf:'PDF',doc:'DOC',slides:'PPT',sheet:'XLS',video:'ВИДЕО',audio:'АУДИО',image:'IMG',archive:'ZIP',link:'WEB',cell:'ЯЧЕЙКА',page:'ЛИСТ',node:'БЛОК',file:'ФАЙЛ'};
function fileIcon(m){const t=fileType(m),mark=({pdf:'<path d="M7 15h10M7 18h7"/>',doc:'<path d="M7 13h10M7 16h10M7 19h7"/>',slides:'<path d="M7 13h10v6H7zM12 13v6"/>',sheet:'<path d="M7 12h10v8H7zM7 16h10M12 12v8"/>',video:'<path d="m9 12 7 4-7 4z"/>',audio:'<path d="M10 19v-6l6-1v6M7 19h3m3-1h3"/>',image:'<path d="m6 19 4-5 3 3 2-2 3 4"/><circle cx="9" cy="11" r="1"/>',archive:'<path d="M11 10h2m-2 3h2m-2 3h2m-2 3h2"/>',node:'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M9 12h6m-3-3v6"/>',cell:'<path d="M5 5h14v14H5zM5 10h14M10 5v14M5 14h14"/>',page:'<path d="M7 12h10M7 16h10"/>',link:'<path d="m9 15 6-6m-5 0H7a4 4 0 0 0 0 8h3m4-10h3a4 4 0 0 1 0 8h-3"/>'})[t]||'<path d="M7 14h10M7 18h6"/>';
 if(m?.kind==='node'&&m.commentSource)return `<span class="file-type-icon file-node" title="Комментарий">${uiIcon('comment')}</span>`;
 const paper=['cell','link','node'].includes(t)?'':'<path d="M5 2h9l5 5v15H5zM14 2v6h5"/>';
 return `<span class="file-type-icon file-${t}" title="${FILE_LABELS[t]}"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${paper}${mark}</svg></span>`;
}
function materialChip(id,compact=false,override=null){const m=override||findMaterial(id),title=m?.title||'Материал не найден',t=fileType(m);
 return `<span class="file-chip ${compact?'compact-chip':''} file-${t}" data-material-chip="${esc(id)}"><button class="file-chip-main" data-material-action="preview" data-material-id="${esc(id)}" title="Просмотреть: ${esc(title)}">${fileIcon(m)}<span class="file-chip-name">${esc(title)}</span></button><span class="file-chip-actions"><button data-material-action="external" data-material-id="${esc(id)}" title="${t==='cell'||t==='page'?'Перейти':'Открыть отдельно'}" aria-label="Открыть отдельно">${uiIcon('external')}</button><button data-material-action="location" data-material-id="${esc(id)}" title="Местоположение / адрес" aria-label="Местоположение">${uiIcon('folder')}</button></span></span>`;
}
function cellLinksMarkup(cell){const ids=legacyCellIds(cell);return ids.length?`<div class="cell-links">${ids.map(id=>cellSourceChip(cell,id)).join('')}</div>`:'';}
function cellContentMarkup(cell){return `<div class="cell-text">${cell.html?cleanHTML(cell.html):richText(cell.text)}</div>${cellLinksMarkup(cell)}`;}
function tableClassControls(n){
 const view=n._tableClassView;if(!view)return '';
 const label=view.collapsed?'Показать строки':'Свернуть до списка классов';
 const caption=view.selected.size===view.counts.size?'Все классы':view.selected.size===1?[...view.selected][0]||'Без класса':view.selected.size?'Выбрано '+view.selected.size+' из '+view.counts.size:'Выберите классы';
 return `<div class="table-class-controls" data-table-class-controls>
  <button type="button" class="table-class-picker" data-table-class-picker title="${esc(caption)}" aria-label="Классы параметров: ${esc(caption)}" aria-haspopup="dialog" aria-expanded="${canvasMenu?.nodeId===n.id}"><span>${esc(caption)}</span>${uiIcon('chevronDown')}</button>
  <button type="button" data-table-class-toggle title="${label}" aria-label="${label}" aria-expanded="${!view.collapsed}">${uiIcon(view.collapsed?'expand':'collapse')}</button>
 </div>`;
}
function tableClassOptions(table,axis='row'){
 const names=[...new Set(Object.values(table[C.tableTracks(table,axis).classKey]||{}))];
 return '<option value="">Выбрать существующий класс</option>'+names.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join('');
}
function assignCanvasRowClass(node,index,axis='row'){
 const {ids,classKey}=C.tableTracks(node.table,axis),id=ids[index],classes=node.table[classKey]||{},name=Object.hasOwn(classes,id)?classes[id]:'';
 if(!id||S.readOnly||node.editLocked||C.tableHeaderIds(node.table,axis).has(id))return;
 modal((axis==='col'?'Класс столбца ':'Класс строки ')+(index+1),`<div class="stack"><label class="field">Доступные классы<select id="choose-row-class">${tableClassOptions(node.table,axis)}</select></label><label class="field">Название класса<input id="row-class-name" value="${esc(name)}" maxlength="80"></label></div>`,
 '<button id="clear-row-class">Снять класс</button><span class="spacer"></span><button class="primary" id="save-row-class">Назначить</button>',true);
 const input=$('#row-class-name'),select=$('#choose-row-class');
 select.value=name;select.onchange=()=>{if(select.value)input.value=select.value;};input.focus();input.select();
 const save=value=>{
  if(!page().nodes.includes(node)||node.editLocked)return closeModal();
  closeModal();change(()=>C.setTableRowClass(node.table,[id],value,axis));
 };
 $('#save-row-class').onclick=()=>{if(input.value.trim())save(input.value);else input.focus();};
 $('#clear-row-class').onclick=()=>save('');
 input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('#save-row-class').click();}};
}
function parseTableData(text,firstRowHeader=false){
 const source=text.replace(/^\uFEFF/,'').replace(/[\r\n]+$/,'');
 if(!source.trim())throw Error('Добавьте данные для импорта.');
 if(source.length>4_000_000)throw Error('Объём данных превышает 4 МБ.');
 let rows,columns=[],axis='row';
 if(/^[\[{]/.test(source.trimStart())){
  const json=JSON.parse(source);
  if(json?.format==='pipeline-studio-table'&&Array.isArray(json.rows)){
   rows=json.rows.map(row=>{
    if(typeof row?.class!=='string'||!Array.isArray(row.cells))throw Error('Ожидаются строки с классом и значениями ячеек.');
    return {class:row.header===true?'':row.class,header:row.header===true,cells:row.cells.map(value=>String(value??''))};
   });
   if(Array.isArray(json.columns))columns=json.columns.map(col=>({class:typeof col?.class==='string'?col.class:'',header:col?.header===true}));
   if(json.classAxis==='col')axis='col';
  }else if(Array.isArray(json)&&json.every(Array.isArray))rows=classifyTableData(json.map(row=>row.map(value=>String(value??''))),firstRowHeader);
  else throw Error('Ожидается массив строк или JSON, выгруженный из Studio.');
 }else{
  const first=source.match(/^(?:"(?:[^"]|"")*"|[^"\r\n])*/)?.[0].replace(/"(?:[^"]|"")*"/g,'')||'';
  const delimiter=first.includes('\t')?'\t':first.includes(';')?';':',';
  const grid=[];let row=[],value='',quoted=false;
  const finishCell=()=>{row.push(value);value='';};
  const finishRow=()=>{finishCell();grid.push(row);row=[];};
  for(let i=0;i<source.length;i++){
   const ch=source[i];
   if(quoted){
    if(ch==='"'&&source[i+1]==='"'){value+='"';i++;}
    else if(ch==='"')quoted=false;
    else value+=ch;
   }else if(ch==='"'&&!value)quoted=true;
   else if(ch===delimiter)finishCell();
   else if(ch==='\r'||ch==='\n'){finishRow();if(ch==='\r'&&source[i+1]==='\n')i++;}
   else value+=ch;
  }
  if(quoted)throw Error('В таблице есть незакрытая кавычка.');
  finishRow();rows=classifyTableData(grid,firstRowHeader);
 }
 const cols=rows.reduce((max,row)=>Math.max(max,row.cells.length),0);
 if(!rows.length||!cols)throw Error('В файле нет строк с данными.');
 if(rows.length*cols>50_000)throw Error('В одном импорте помещается до 50 000 ячеек.');
 return {rows,cols,columns,axis};
}
function classifyTableData(grid,firstRowHeader){
 const header=grid[0]||[],index=header.findIndex(value=>/^(класс|class)$/iu.test(value.trim()));
 const cells=row=>row.filter((_,i)=>i!==index);
 if(index<0)return grid.map((row,i)=>({class:'',header:firstRowHeader&&i===0,cells:row}));
 const rows=grid.slice(1).map(row=>({class:row[index]||'',cells:cells(row)}));
 if(firstRowHeader||!cells(header).every((value,i)=>value==='Столбец '+(i+1)))rows.unshift({class:'',header:true,cells:cells(header)});
 return rows;
}
function appendTableData(node,data){
 const t=C.clone(node.table),cols=Math.max(t.widths.length,data.cols);
 const cells=values=>Array.from({length:cols},(_,i)=>({text:values[i]||'',rowspan:1,colspan:1}));
 while(t.widths.length<cols){t.widths.push(160);t.colIds.push(C.uid('col'));}
 for(const row of t.cells)while(row.length<cols)row.push({text:'',rowspan:1,colspan:1});
 if((t.cells.length+data.rows.length)*cols>50_000)throw Error('В итоговой таблице помещается до 50 000 ячеек.');
 const classes=new Map(Object.entries(t.rowClasses||{})),headers=[];
 const hadClasses=!!(t.rowClasses||t.colClasses);
 for(const row of data.rows){
  const id=C.uid('row'),name=row.class.trim().slice(0,80);
  t.rowIds.push(id);t.cells.push(cells(row.cells));t.heights.push(0);
  if(row.header)headers.push(id);else if(name)classes.set(id,name);
 }
 if(classes.size)t.rowClasses=Object.fromEntries(classes);
 if(headers.length)C.setTableHeaders(t,headers,true);
 data.columns.slice(0,cols).forEach((col,c)=>{
  const id=t.colIds[c];
  if(Object.hasOwn(t.colClasses||{},id))return;
  if(col.header)C.setTableHeaders(t,[id],true,'col');
  else if(col.class)C.setTableRowClass(t,[id],col.class,'col');
 });
 if(data.axis==='col'&&!hadClasses)t.classAxis='col';
 C.validateTable(t);
 change(()=>{
  node.table=t;C.initTable(node);Object.assign(node,tableGeometry(node,t));
  S.tableClassViews.delete(C.rowKey(page().id,node.id));
 });
}
function tableImportDialog(node){
 if(S.readOnly||node.editLocked)return;
 modal('Импорт данных в таблицу',`<div class="stack"><label class="field">Файл CSV, TSV или JSON<input type="file" id="table-import-file" accept=".csv,.tsv,.txt,.json"></label><label class="field">Или вставьте данные из буфера<textarea id="table-import-text" rows="7"></textarea></label><label class="table-import-header"><input type="checkbox" id="table-import-header"> Первая строка — заголовок</label><small>Колонка «Класс» назначает класс строке. Импорт добавляет строки в конец таблицы.</small><span id="table-import-error" role="status"></span></div>`, '<button id="table-import-apply" class="primary">Добавить строки</button>',true);
 const input=$('#table-import-file'),text=$('#table-import-text'),submit=$('#table-import-apply'),error=$('#table-import-error'),context=currentModal;
 let loading=false;
 input.onchange=async()=>{
  const file=input.files[0];if(!file)return;
  loading=true;submit.disabled=true;error.textContent='';
  try{
   if(file.size>4_000_000)throw Error('Объём данных превышает 4 МБ.');
   const value=await file.text();if(currentModal===context)text.value=value;
  }catch(err){if(currentModal===context)error.textContent=err.message;}
  finally{loading=false;submit.disabled=false;}
 };
 submit.onclick=()=>{
  if(loading||!page().nodes.includes(node)||node.editLocked)return;
  try{appendTableData(node,parseTableData(text.value,$('#table-import-header').checked));closeModal();}
  catch(err){error.textContent=err.message;}
 };
}
function delimitedField(value,delimiter){
 const str=String(value),safe=/^[\s]*[=+@-]/.test(str)&&!/^[-+]?[0-9]+(?:[.,][0-9]+)?$/.test(str)?"'"+str:str;
 return safe.includes(delimiter)||/["\r\n]/.test(safe)?'"'+safe.replaceAll('"','""')+'"':safe;
}
function tableExportDialog(node){
 modal('Выгрузить данные таблицы', '<div class="stack"><label class="field">Формат<select id="table-export-format"><option value="csv">CSV (через точку с запятой)</option><option value="tsv">TSV (через табуляцию)</option><option value="json">JSON</option></select></label><p id="table-export-status" class="table-export-status" role="status" hidden></p></div>', '<button id="table-export-copy">Скопировать TSV</button><span class="spacer"></span><button id="table-export-save" class="primary">'+(desktopAvailable()?'Сохранить…':'Скачать')+'</button>',true);
 const t=node.table,context=currentModal,save=$('#table-export-save'),copy=$('#table-export-copy'),formatSelect=$('#table-export-format'),status=$('#table-export-status');
 const headers={row:C.tableHeaderIds(t),col:C.tableHeaderIds(t,'col')};
 function record(axis,id){
  if(headers[axis].has(id))return {class:'',header:true};
  const classes=t[C.tableTracks(t,axis).classKey]||{};
  return {class:Object.hasOwn(classes,id)?classes[id]:''};
 }
 const rows=t.cells.map((row,i)=>({...record('row',t.rowIds[i]),cells:row.map(cell=>cell?.text||'')}));
 const columns=t.colIds.map(id=>record('col',id));
 const toText=format=>{
  if(format==='json')return JSON.stringify({format:'pipeline-studio-table',rows,...(t.colClasses||t.headerCols||t.classAxis?{columns,classAxis:t.classAxis||'row'}:{})},null,2);
  const delimiter=format==='tsv'?'\t':';';
  const headings=rows.filter(row=>row.header);
  const header=['Класс',...t.widths.map((_,i)=>headings.map(row=>row.cells[i]).filter(Boolean).join('\n')||'Столбец '+(i+1))];
  return [header,...rows.filter(row=>!row.header).map(row=>[row.class,...row.cells])].map(row=>row.map(value=>delimitedField(value,delimiter)).join(delimiter)).join('\r\n');
 };
 function report(message,state){
  if(currentModal!==context)return;
  status.hidden=false;status.textContent=message;status.dataset.state=state;
 }
 copy.onclick=async()=>{
  copy.disabled=true;
  try{await navigator.clipboard.writeText(toText('tsv'));report('Таблица скопирована в буфер обмена','ok');}
  catch(error){report('Не удалось скопировать таблицу. '+error.message,'error');}
  finally{copy.disabled=false;}
 };
 save.onclick=async()=>{
  const format=formatSelect.value,data=toText(format),text=format==='json'?data:'\uFEFF'+data,name=prettyName(node.title||'Таблица')+'.'+format;
  save.disabled=formatSelect.disabled=true;
  try{
   if(desktopAvailable()){
    report('Сохранение таблицы…','pending');
    const result=await nativeCall('export-table',{format,name,text});
    report(result.cancelled?'Сохранение отменено':'Таблица сохранена · '+result.filename,result.cancelled?'pending':'ok');
   }else{
    download(new Blob([text],{type:format==='json'?'application/json':'text/plain;charset=utf-8'}),name);
    report('Загрузка начата · '+name,'pending');
   }
  }catch(error){report('Не удалось сохранить таблицу. '+error.message,'error');}
  finally{save.disabled=formatSelect.disabled=false;}
 };
}
function setTableClassView(id,selected,collapsed){
 const current=S.display?.nodes.find(n=>n.id===id)?._tableClassView;
 if(!current)return;
 S.tableClassViews.set(C.rowKey(page().id,id),{axis:current.axis,selected:selected.size===current.counts.size?null:[...selected],collapsed});
 renderScene();
}
function toggleTableClassRows(control){
 const id=control.closest('[data-node]')?.dataset.node,view=S.display?.nodes.find(n=>n.id===id)?._tableClassView;
 if(!view)return;
 setTableClassView(id,view.selected,!view.collapsed);
 $(`#nodes [data-node="${CSS.escape(id)}"] [data-table-class-toggle]`)?.focus({preventScroll:true});
}
function openTableClassPicker(trigger){
 const id=trigger.closest('[data-node]').dataset.node,view=S.display.nodes.find(n=>n.id===id)?._tableClassView;
 if(!view)return;
 if(canvasMenu?.nodeId===id)return closeCanvasMenu(true);
 const names=[...view.counts.keys()],box=trigger.getBoundingClientRect();
 const menu=openCanvasMenu('table-class-list',`<label class="table-class-list-all"><input type="checkbox" data-show-all-classes>Все классы</label><div class="table-class-list-rows">${names.map((name,i)=>`<label><input type="checkbox" data-show-class="${i}"><span>${esc(name||'Без класса')}</span><small>${view.counts.get(name)}</small></label>`).join('')}</div>`,box.left,box.bottom+5);
 canvasMenu.nodeId=id;
 const picker=()=>$(`#nodes [data-node="${CSS.escape(id)}"] [data-table-class-picker]`);
 canvasMenu.onClose=()=>picker()?.setAttribute('aria-expanded','false');
 canvasMenu.restore=()=>picker()?.focus({preventScroll:true});
 // The picker remains mounted while filtered table rows are replaced.
 const update=()=>{
  const {selected}=S.display.nodes.find(n=>n.id===id)._tableClassView,all=$('[data-show-all-classes]',menu);
  all.checked=selected.size===names.length;all.indeterminate=selected.size>0&&!all.checked;
  for(const input of $$('[data-show-class]',menu))input.checked=selected.has(names[+input.dataset.showClass]);
  $(`#nodes [data-node="${CSS.escape(id)}"] [data-table-class-picker]`)?.setAttribute('aria-expanded','true');
 };
 menu.setAttribute('role','dialog');menu.setAttribute('aria-label','Выбор классов таблицы');
 menu.onchange=e=>{
  const input=e.target,selected=new Set(S.display.nodes.find(n=>n.id===id)._tableClassView.selected);
  if(input.hasAttribute('data-show-all-classes')){selected.clear();if(input.checked)for(const name of names)selected.add(name);}
  else{const name=names[+input.dataset.showClass];if(input.checked)selected.add(name);else selected.delete(name);}
  setTableClassView(id,selected,false);update();
 };
 update();$('[data-show-all-classes]',menu).focus({preventScroll:true});
}
function tableHTML(n){
 const t=n.table,view=n._tableClassView;if(!t||view?.collapsed)return '';
 const sections=C.tableRowSections(t,view),columnSections=C.tableColumnSections(t,view),columns=columnSections.flatMap(s=>s.rows);
 if(!columns.length)return '';
 const met=C.tableMetrics(n),sum=columns.reduce((total,c)=>total+t.widths[c],0),columnOrder=new Map(columns.map((c,i)=>[c,i]));
 const groups=sections=>new Map(sections.flatMap(section=>section.rows.map(i=>[i,section])));
 const rowGroups=groups(sections),colGroups=groups(columnSections),rows=new Map([...rowGroups.keys()].map(r=>[r,[]]));
 const rowHeaders=C.tableHeaderIds(t),colHeaders=C.tableHeaderIds(t,'col');
 function fragments(index,span,groupByIndex){
  const parts=new Map();
  for(let i=index;i<index+span;i++){
   const group=groupByIndex.get(i);if(!group)continue;
   if(!parts.has(group))parts.set(group,[]);
   parts.get(group).push(i);
  }
  return parts.values();
 }
 t.cells.forEach((row,r)=>row.forEach((c,col)=>{
  if(!c)return;
  const cols=[...fragments(col,c.colspan||1,colGroups)];
  for(const rr of fragments(r,c.rowspan||1,rowGroups))for(const cc of cols)rows.get(rr[0]).push({c,col,r,displayCol:cc[0],rowspan:rr.length,colspan:cc.length,height:rr.reduce((sum,i)=>sum+met.heights[i],0),heading:rowHeaders.has(t.rowIds[rr[0]])?'col':colHeaders.has(t.colIds[cc[0]])?'row':''});
 }));
 const cellHTML=({c,col,r,rowspan,colspan,height,heading})=>{
  const tag=heading?'th':'td';
  return `<${tag} ${heading?`scope="${heading}"`:''} data-table-cell="${r},${col}" data-row-id="${esc(t.rowIds?.[r]||'')}" data-col-id="${esc(t.colIds?.[col]||'')}" rowspan="${rowspan}" colspan="${colspan}" style="padding:0;background:${esc(c.fill&&c.fill!=='transparent'?c.fill:n.fill||'#fff')};color:${esc(c.color||n.color||'#18283f')};border-color:${esc(c.stroke||'#cbd3e1')};font-size:${c.fontSize||n.fontSize||13}px;font-style:${c.italic?'italic':'normal'};text-decoration:${cellDecoration(c)};text-align:${esc(c.align||'left')};font-weight:${c.bold?'700':'400'}"><div class="cell-content" style="height:${Math.max(1,height-1)}px">${wrappedCellMarkup(c,t.wordWrap||'words')}</div></${tag}>`;
 };
 const divider=(section,count,scope)=>`<th scope="${scope}" colspan="${count}" style="height:${met.groupHeader}px"><span>${esc(section.header?'':section.name||'Без класса')}</span></th>`;
 const columnLabels=view?.axis==='col'&&met.groupHeader?`<thead><tr class="table-class-divider">${columnSections.map(s=>divider(s,s.rows.length,'colgroup')).join('')}</tr></thead>`:'';
 return `<table lang="ru" class="flow-table wrap-${t.wordWrap||'words'}"><colgroup>${columns.map(c=>`<col style="width:${t.widths[c]/sum*100}%">`).join('')}</colgroup>${columnLabels}${sections.map(section=>`<tbody>${view?.axis==='row'&&met.groupHeader&&!section.header?`<tr class="table-class-divider">${divider(section,columns.length,'rowgroup')}</tr>`:''}${section.rows.map(r=>`<tr data-table-row="${r}" ${rowHeaders.has(t.rowIds[r])?'data-header-row':''} style="height:${met.heights[r]}px">${rows.get(r).sort((a,b)=>columnOrder.get(a.displayCol)-columnOrder.get(b.displayCol)).map(cellHTML).join('')}</tr>`).join('')}</tbody>`).join('')}</table>`;
}
let measureElement=null;const cellSizeCache=new Map();
function measureCell(n,cell,width){
 const ids=C.cellMaterialIds(cell),metas=ids.map(id=>{const m=findMaterial(id)||(n.table?._pendingMaterials||[]).find(m=>m.id===id);return [id,m?.title,fileType(m)];});
 const key=JSON.stringify([Math.round(width*100)/100,cell.fontSize||n.fontSize||13,!!cell.italic,cell.text,cell.html,!!cell.bold,cell.align,n.table?.wordWrap||'words',metas]);if(cellSizeCache.has(key))return cellSizeCache.get(key);
 if(!measureElement){measureElement=document.createElement('div');measureElement.className='cell-content cell-size-probe';measureElement.setAttribute('aria-hidden','true');document.body.append(measureElement);}
 measureElement.style.cssText=`position:fixed;left:-100000px;top:0;width:${Math.max(16,width)}px;height:auto!important;min-height:0;max-height:none;visibility:hidden;pointer-events:none;font:${n.fontSize||13}px/1.35 'Segoe UI',Arial,sans-serif;color:${esc(cell.color||n.color||'#18283f')};font-size:${cell.fontSize||n.fontSize||13}px;font-style:${cell.italic?'italic':'normal'};font-weight:${cell.bold?'700':'400'};padding:8px 9px;box-sizing:border-box;overflow-wrap:normal;word-break:normal;white-space:pre-wrap;hyphens:manual;contain:layout style`;
 measureElement.innerHTML=wrappedCellMarkup(cell,n.table?.wordWrap||'words');const h=measureElement.getBoundingClientRect().height;measureElement.replaceChildren();
 if(cellSizeCache.size>2400)cellSizeCache.clear();cellSizeCache.set(key,h);return h;
}
C.measureCell=measureCell;
function commentSourceTitle(node){
 return node.title?.split('\n').map(line=>line.trim()).find(Boolean)?.slice(0,100)||'Комментарий';
}
function reconcileCommentSources(project){
 const sources=new Map(project.materials.filter(m=>m.kind==='node'&&m.commentSource).map(m=>[m.id,m]));
 const active=new Map();
 for(const pg of project.pages)for(const node of pg.nodes){
  if(!node.commentHost&&!node.commentSourceId)continue;
  const host=C.commentHost(pg,node),m=sources.get(node.commentSourceId);
  if(!host)delete node.commentHost;
  if(host&&m?.target?.pageId===pg.id&&m.target.nodeId===node.id&&host.materials?.includes(m.id))active.set(m.id,host.id);
  else delete node.commentSourceId;
 }
 const missing=[];
 for(const m of sources.values()){
  const hit=C.internalTarget(project,m);
  if(!hit){missing.push(m.id);continue;}
  const owner=active.get(m.id);
  if(m.commentOwner&&m.commentOwner!==owner){
   const former=hit.page.nodes.find(n=>n.id===m.commentOwner);
   if(former)former.materials=(former.materials||[]).filter(id=>id!==m.id);
  }
  if(owner)m.commentOwner=owner;else delete m.commentOwner;
  if(hit.node.type==='comment'){
   const title=commentSourceTitle(hit.node);
   if(m.title!==title){m.title=title;m.version=(m.version||1)+1;}
  }else delete m.commentSource;
 }
 for(const id of missing)project=C.removeMaterial(project,id);
 return project;
}
function setCommentBinding(pg,node,host,hidden){
 const previous=C.commentHost(pg,node),id=node.commentSourceId;
 if(id&&previous&&(!hidden||previous!==host))previous.materials=(previous.materials||[]).filter(m=>m!==id);
 if(host)node.commentHost=host.id;else delete node.commentHost;
 delete node.commentSourceId;
 if(!hidden)return;
 let source=S.project.materials.find(m=>m.kind==='node'&&m.commentSource&&m.target?.pageId===pg.id&&m.target.nodeId===node.id);
 if(!source){
  source={id:C.uid('m'),kind:'node',title:commentSourceTitle(node),version:1,commentSource:true,target:{pageId:pg.id,nodeId:node.id}};
  S.project.materials.push(source);
 }
 host.materials=[...new Set([...(host.materials||[]),source.id])];
 node.commentSourceId=source.id;source.commentOwner=host.id;
}
function commentBindingDialog(pg,node){
 if(S.readOnly||node?.type!=='comment'||node.editLocked)return;
 const owner=C.commentHost(pg,node),candidates=pg.nodes.filter(C.acceptsComment);
 const linked=new Set(pg.edges.filter(e=>e.source===node.id||e.target===node.id).map(e=>e.source===node.id?e.target:e.source));
 const initial=owner||candidates.find(n=>linked.has(n.id)&&!n.editLocked);
 const options=candidates.map(n=>`<option value="${esc(n.id)}" ${n===initial?'selected':''} ${n.editLocked&&n!==owner?'disabled':''}>${esc((n.blockNumber?'№'+n.blockNumber+' · ':'')+(n.title?.split('\n')[0]||typeLabels[n.type]||'Блок'))}</option>`).join('');
 modal('Комментарий к блоку',`<div class="stack"><label class="field">Блок на этом листе
  <select id="comment-host"><option value="">Выберите блок</option>${options}</select></label>
  <label class="check-row"><input id="comment-hide" type="checkbox" ${C.hiddenComment(pg,node)?'checked':''}> Скрыть со схемы и показывать в источниках блока</label></div>`,
 `${owner?'<button id="comment-unbind">Отвязать</button>':''}<span class="spacer"></span><button id="comment-bind" class="primary">Применить</button>`,true,'comment-binding');
 const target=$('#comment-host'),hide=$('#comment-hide'),apply=$('#comment-bind');
 const sync=()=>{apply.disabled=!target.value;hide.disabled=!target.value;};
 target.onchange=sync;sync();
 const commit=(host,hidden)=>{
  if(S.readOnly||page()!==pg||!pg.nodes.includes(node)||node.editLocked||hidden&&(!host||host.editLocked&&host!==owner))return;
  if(host===owner&&hidden===C.hiddenComment(pg,node))return closeModal();
  closeModal();
  change(()=>{
   setCommentBinding(pg,node,host,hidden);
   if(hidden){S.selected=new Set([host.id]);S.selectedEdges.clear();S.selectedBuses.clear();S.selectedDrawings.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;}
  });
 };
 apply.onclick=()=>commit(candidates.find(n=>n.id===target.value),hide.checked);
 if(owner)$('#comment-unbind').onclick=()=>commit(null,false);
}
function openCommentPreview(hit,parent=registryReturn(),sizeKey=null){
 const {page:pg,node}=hit,hidden=C.hiddenComment(pg,node);
 const editable=!S.readOnly&&!node.editLocked;
 const sources=(node.materials||[]).filter(id=>id!==node.commentSourceId&&findMaterial(id));
 const text=`<article class="comment-preview-text">${label(node)||'Комментарий без текста'}</article>`;
 modal('Комментарий',text+(sources.length?`<div class="sources-list">${sources.map(id=>materialChip(id)).join('')}</div>`:''),
  (editable?'<button id="comment-edit-text">Редактировать текст</button>':'')+(!hidden||editable?'<button id="comment-show-on-canvas">Показать на схеме</button>':''),
  true,sizeKey||JSON.stringify(['comment-preview',S.project.id,pg.id,node.id]));
 currentModal.onDismiss=()=>restoreRegistry(parent);
 const show=$('#comment-show-on-canvas'),edit=$('#comment-edit-text');
 if(show)show.onclick=()=>{
  if(!S.project.pages.includes(pg)||!pg.nodes.includes(node)||hidden&&(S.readOnly||node.editLocked))return;
  closeModal();
  if(page()!==pg)switchPage(S.project.pages.indexOf(pg));
  if(hidden)change(()=>setCommentBinding(pg,node,C.commentHost(pg,node),false));
  focusNode(node.id);
 };
 if(edit)edit.onclick=()=>{
  if(S.readOnly||node.editLocked||!S.project.pages.includes(pg)||!pg.nodes.includes(node))return;
  closeModal();
  if(page()!==pg){switchPage(S.project.pages.indexOf(pg));render();fit();}
  editText(node);
 };
}
function materialControls(n){
 const ids=[...new Set(n.materials||[])];
 const badgeSettings=ids.some(findMaterial)?`<div class="property-actions">
  <button type="button" data-node-material="${esc(n.id)}">${uiIcon('registry')} Источники блока</button>
  ${S.readOnly||n.editLocked?'':`<label class="field">Плашка на схеме<select data-source-mode="${esc(n.id)}">${Object.entries(sourceBadgeModes).map(([id,title])=>`<option value="${id}" ${id===sourceBadgeMode(n)?'selected':''}>${title}</option>`).join('')}</select></label>
  ${!S.readOnly&&!n.editLocked&&sourceBadgeMode(n)!=='hidden'&&S.visibility.sources!==false?`<button type="button" data-source-leader-edit="${esc(n.id)}">${uiIcon('chain')} ${C.materialBadgeAnchor(n)?'Перенести точку выноски':'Соединить с блоком'}</button>`:''}
  ${sourceBadgeMode(n)==='hidden'||S.visibility.sources===false?`<button type="button" data-source-show="${esc(n.id)}">${uiIcon('visibility')} Показать плашку</button>`:C.materialBadgePosition(n)?`<button type="button" data-source-reset="${esc(n.id)}">${uiIcon('undo')} Вернуть плашку на место</button>`:''}`}
 </div>`:'';
 return `${badgeSettings}${S.readOnly?'':command('attach','registry','Прикрепить материалы к блоку','Прикрепить','property-wide')}<div class="property-materials">${ids.map(id=>`<div class="property-file-row">${materialChip(id)}${S.readOnly?'':`<button class="ui-command" data-detach="${esc(id)}" title="Отвязать от блока">${uiIcon('close')}</button>`}</div>`).join('')||'<small>Нет прикреплённых материалов</small>'}</div>`;}
function showNodeMaterials(n,kind){const ms=[...new Set(n.materials||[])].map(findMaterial).filter(m=>m&&(!kind||m.kind===kind));modal('Источники блока',`<p class="sources-context">${richText(n.title)}</p><div class="sources-list">${ms.map(m=>materialChip(m.id)).join('')||'<p class="muted">Источников пока нет.</p>'}</div>`,S.readOnly?'':`<button id="sources-edit">${uiIcon('registry')} Открыть материалы</button>`,true,'sources');const dialog=$('.modal');dialog.classList.add('sources-dialog');if($('#sources-edit'))$('#sources-edit').onclick=()=>registry(n.id);}

function jumpToCell(target){const hit=C.cellTarget(S.project,target);if(!hit)return toast('Ячейка удалена или отсутствует в этом документе');
 closeModal();switchPage(S.project.pages.indexOf(hit.page));S.folded.delete(hit.node.id);S.tableClassViews.delete(C.rowKey(hit.page.id,hit.node.id));focusNode(hit.node.id);
 const el=$(`#nodes [data-node="${CSS.escape(hit.node.id)}"] [data-table-cell="${hit.row},${hit.col}"]`);if(el){
  const rect=el.getBoundingClientRect(),stage=$('#stage').getBoundingClientRect(),v=S.view;
  const x=(rect.left-stage.left-v.x)/v.z,y=(rect.top-stage.top-v.y)/v.z,w=rect.width/v.z,h=rect.height/v.z;
  const z=Math.max(.12,Math.min(1.2,(stage.width-100)/w,(stage.height-100)/h));
  S.view={z,x:stage.width/2-(x+w/2)*z,y:stage.height/2-(y+h/2)*z};transform();
  el.classList.add('cell-target-flash');setTimeout(()=>el.classList.remove('cell-target-flash'),4000);
 }return hit;
}
async function refreshMaterialRegistry(){
 if(!S.server)return;const ctx=operationContext();if(!S.readOnly)await save();if(!contextCurrent(ctx)||S.dirty)return;const version=S.editVersion,materials=S.pub?(await request('/api/published/'+encodeURIComponent(S.pub))).materials:await request('/api/materials');if(contextCurrent(ctx)&&version===S.editVersion&&!S.dirty){C.validatePresentation({materials});S.project.materials=materials;}
}
function canPreviewOffice(m){
 return desktopAvailable()&&m.kind==='document'&&!m.url&&(m.path||m.nativePath)&&
  [m.filename,m.path,m.nativePath].some(filename=>typeof filename==='string'&&['doc','sheet','slides'].includes(fileType({filename})));
}
async function openOfficePreview(m,ctx,sizeKey,parent){
 const source=nativeSource(m),stamp=JSON.stringify(source);
 const dialog=materialPreviewDialog(m.title||m.filename,'<div id="office-preview-content"></div>',
  `${parent?'<button type="button" id="office-preview-back">К материалам</button>':''}<button type="button" id="office-preview-retry" hidden>Повторить</button><button type="button" class="primary" data-material-action="external" data-material-id="${esc(m.id)}">${uiIcon('external')} Открыть оригинал</button>`,sizeKey);
 dialog.classList.add('office-preview-dialog');
 const viewer=currentModal,content=$('#office-preview-content'),retry=$('#office-preview-retry');
 viewer.onDismiss=()=>restoreRegistry(parent);
 if(parent)$('#office-preview-back').onclick=dismissModal;
 const current=()=>currentModal===viewer&&contextCurrent(ctx,true)&&findMaterial(m.id)===m&&JSON.stringify(nativeSource(m))===stamp;
 const load=async()=>{
  if(!current())return;
  retry.hidden=true;
  const status=document.createElement('p');status.id='office-preview-status';status.setAttribute('role','status');status.textContent='Готовим предпросмотр…';
  content.replaceChildren(status);
  try{
   const result=await nativeCall('preview-office',source);
   if(!current())return;
   if(result.error)throw Error(result.error);
   const url=new URL(result.fileURL);
   if(url.protocol!=='file:')throw Error('Не удалось открыть PDF для предпросмотра');
   const frame=document.createElement('iframe');frame.title='Предпросмотр '+(m.title||m.filename);frame.src=url.href;
   content.replaceChildren(frame);
  }catch(error){
   if(!current())return;
   status.className='notice warn';status.textContent=error.message;
   retry.hidden=false;
  }
 };
 retry.onclick=load;
 await load();
}
let materialOpenVersion=0;
async function openMaterial(id,parent=registryReturn()){
 const ctx=operationContext(),origin=currentModal,request=++materialOpenVersion;
 const current=()=>request===materialOpenVersion&&currentModal===origin&&contextCurrent(ctx,true);
 await refreshMaterialRegistry();if(!current())return;
 const m=findMaterial(id);if(!m)return toast('Материал не найден');
 const sizeKey=JSON.stringify(['material-preview',S.project.id,id]);
 if(m.kind==='node'){
  const hit=C.internalTarget(S.project,m);
  if(hit&&(m.commentSource||C.hiddenComment(hit.page,hit.node)))return openCommentPreview(hit,parent,sizeKey);
  return jumpToNode(m.target);
 }
 if(m.kind==='cell')return jumpToCell(m.target);
 if(m.kind==='page'||m.url?.startsWith('data:page/id,')){const pid=m.target?.pageId||m.url?.split(',')[1],index=S.project.pages.findIndex(p=>p.id===pid);if(index<0)return toast('Связанная страница отсутствует');closeModal();closeFilePopover();switchPage(index);S.selected.clear();S.selectedEdges.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();render();fit();return;}
 if(m.kind==='document'&&!m.previewPath&&!m.previewNativePath&&!m.previewURL&&!m.previewMaterial&&!m.previewAsset){
  return canPreviewOffice(m)?openOfficePreview(m,ctx,sizeKey,parent):materialExternal(id);
 }
 if(m.kind==='link'&&!m.embed)return materialExternal(id);
 return v5OpenMaterial(id,sizeKey,parent,current);
}
function locationText(m){if(m.kind==='page'||m.kind==='node'){const hit=C.internalTarget(S.project,m);return hit?hit.page.title+(hit.node?' / '+hit.node.title:' / весь лист'):'Цель внутренней ссылки удалена';}if(m.kind==='cell'){const hit=C.cellTarget(S.project,m.target);return hit?`${hit.page.title} / ${hit.node.title} / ячейка ${hit.row+1}:${hit.col+1}`:'Целевая ячейка не найдена';}return m.nativePath||m.path||m.url||m.filename||'Внутреннее хранилище';}
function explorerLaunchURL(m){try{const u=new URL(m.nativeOpenURL||'');if(u.protocol!=='pipelinestudio:'||u.hostname!=='open'||!u.searchParams.get('path')||!u.searchParams.get('key'))return '';u.searchParams.set('action','folder');return u.href;}catch{return '';}}
function closeFilePopover(){document.getElementById('file-location-popover')?.remove();}
async function materialLocation(id,anchor){await refreshMaterialRegistry();const m=currentModal?.pendingMaterials?.find(m=>m.id===id)||findMaterial(id);if(!m)return;closeFilePopover();const el=document.createElement('div');el.id='file-location-popover';el.className='file-location-popover';
 const path=locationText(m),native=nativeAvailable()&&(m.nativePath||m.path),launch=explorerLaunchURL(m),explorer=!!(native||launch),relative=m.path&&validRelative(m.path),parent=relative?m.path.split('/').slice(0,-1).join('/'):null;
 const platform=window.STUDIO_DESKTOP?.platform;
 const showLocation=platform==='linux'||(!platform&&nativeFilePath(m.nativePath)?.windows===false)?'Показать в папке':'Показать в Проводнике';
 el.innerHTML=`<div class="row spread"><strong>${fileIcon(m)} ${['page','node','cell'].includes(m.kind)?'Внутренняя ссылка':'Местоположение'}</strong><button type="button" class="close-button" data-location-close aria-label="Закрыть" title="Закрыть">${uiIcon('close')}</button></div><code>${esc(path)}</code><div class="row wrap"><button data-location-copy>${uiIcon('copy')} Копировать адрес</button><button data-location-open>${uiIcon('external')} Открыть</button>${explorer?`<button data-location-native>${showLocation}</button>`:relative?'<button data-location-list>Файлы этой папки</button>':''}</div><div class="location-files"></div><small>${explorer?'Показан путь к оригиналу. Файл остаётся на своём месте.':relative?'Показан известный относительный путь. Полный путь доступен в приложении Pipeline Studio.':['page','node','cell'].includes(m.kind)?'Переход внутри этого документа. Файлы и сайты не открываются.':'Адрес материала; его можно скопировать или открыть.'}</small>`;
 document.body.append(el);const b=anchor?.getBoundingClientRect(),w=Math.min(410,innerWidth-24);el.style.width=w+'px';el.style.left=Math.max(12,Math.min(innerWidth-w-12,(b?.left||innerWidth-w-24)))+'px';el.style.top=Math.max(12,Math.min(innerHeight-280,(b?.bottom||150)+8))+'px';
 $('[data-location-close]',el).onclick=closeFilePopover;if($('[data-location-native]',el))$('[data-location-native]',el).onclick=caught(()=>native?nativeCall('folder',nativeSource(m)):window.open(launch,'_blank','noopener'));
 $('[data-location-open]',el).onclick=()=>materialExternal(id).catch(e=>toast(e.message));
 $('[data-location-copy]',el).onclick=async()=>{try{await navigator.clipboard.writeText(path);toast('Адрес скопирован');}catch{const ta=document.createElement('textarea');ta.value=path;el.append(ta);ta.select();toast('Браузер не дал доступ к буферу. Адрес выделен — нажмите Ctrl+C.');}};
 const list=$('[data-location-list]',el);if(list)list.onclick=async()=>{const area=$('.location-files',el);area.textContent='Чтение папки…';try{let items=[];
  if(DOC.root){let h=DOC.root;for(const part of parent.split('/').filter(Boolean))h=await h.getDirectoryHandle(part);for await(const [name,entry] of h.entries()){items.push({name,kind:entry.kind});if(items.length>=200)break;}}
  else if(DOC.files?.size){const seen=new Set();for(const p of DOC.files.keys()){if(parent&&!p.startsWith(parent+'/'))continue;const tail=parent?p.slice(parent.length+1):p,name=tail.split('/')[0];if(!seen.has(name)){seen.add(name);items.push({name,kind:tail.includes('/')?'directory':'file'});}if(items.length>=200)break;}}
  else throw Error('В меню с шестерёнкой выберите «Подключить папку материалов».');
  area.innerHTML=`<div class="location-caption">${esc(parent||'Корень проекта')}</div>`+items.map(x=>`<div class="location-entry ${m.path.endsWith('/'+x.name)||m.path===x.name?'current-file':''}">${x.kind==='directory'?uiIcon('folder'):fileIcon({path:x.name})}<span>${esc(x.name)}</span></div>`).join('');
 }catch(e){area.textContent=e.message;}};
}
async function materialExternal(id){
 const m=currentModal?.pendingMaterials?.find(m=>m.id===id)||findMaterial(id);if(!m)return;
 if(['cell','page','node'].includes(m.kind)){if(currentModal?.kind==='table')return toast('Примените изменения таблицы перед переходом к внутренней цели.');return openMaterial(id);}
 if(desktopAvailable()&&m.url){const url=httpURL(m.url);if(!url)return toast('Недопустимый адрес');await nativeCall('open-url',{url});return;}
 if(!m.url&&nativeAvailable()&&(m.nativePath||m.path)){try{await nativeCall('open',nativeSource(m));}catch(e){toast(e.message,8000);}return;}
 if(m.kind==='document'&&!m.url){
  if(m.nativeOpenURL?.startsWith('pipelinestudio://open?')){const u=new URL(m.nativeOpenURL);if(u.hostname==='open'&&u.searchParams.has('path')&&u.searchParams.has('key')){window.open(u.href,'_blank','noopener');return;}}
  const launch=httpURL(m.nativeOpenURL||'');if(launch){const u=new URL(launch);if(u.hostname==='127.0.0.1'&&u.pathname==='/open-original'){window.open(u.href,'_blank','noopener');return;}}
  return originalFileHelp(m);
 }
 const win=window.open('about:blank','_blank');if(win)win.opener=null;
 try{const url=await resolveMaterial(m);if(!url)throw Error('Подключите папку с исходным файлом');const resolved=new URL(url,location.href);if(!['http:','https:','blob:','file:'].includes(resolved.protocol))throw Error('Недопустимый адрес файла');if(win)win.location.href=resolved.href;else toast('Разрешите открытие новой вкладки для Studio.');}catch(e){win?.close();toast(e.message,8000);}
}
document.addEventListener('click',e=>{const a=e.target.closest?.('[data-material-action]');if(!a)return;e.preventDefault();e.stopPropagation();const id=a.dataset.materialId,job=a.dataset.materialAction;Promise.resolve(job==='preview'?openMaterial(id):job==='external'?materialExternal(id):materialLocation(id,a)).catch(e=>toast(e.message,8000));},true);
document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('#file-location-popover,[data-material-action="location"]'))closeFilePopover();},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeFilePopover();},true);
Object.assign(typeName,{cell:'Ячейка таблицы',comment:'Комментарий'});
Object.assign(UI_ICONS,{addSource:'<path d="M4 3h10l5 5v6M14 3v5h5M4 3v18h8M18 15v8M14 19h8"/>',replace:'<path d="M4 8h14l-4-4M20 16H6l4 4M18 8l2 2M6 16l-2-2"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 10v7M12 6v1"/>',external:'<path d="M14 3h7v7M10 14 21 3"/><path d="M10 3H3v18h18v-7"/>',copy:'<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>'});
// Registry file-type symbols and direct actions without another action-selection modal.
const renderRegistryTypes=()=>{for(const el of $$('.registry tbody tr')){const view=$('[data-view]',el)||$('[data-open-material]',el);if(!view)continue;const m=findMaterial(view.dataset.view||view.dataset.openMaterial);if(m){const td=el.querySelector('td');if(td&&!$('.file-type-icon',td))td.insertAdjacentHTML('afterbegin',fileIcon(m)+' ');}}};


/* 0.7 editor helpers */
function inlineIds(cell){return C.inlineMaterialIds(cell);}
function legacyCellIds(cell){const inline=new Set(inlineIds(cell));return C.cellMaterialIds(cell).filter(id=>!inline.has(id));}
const markupCache=new Map();
function wrappedCellMarkup(cell,mode){const key=JSON.stringify([cell,mode,C.cellMaterialIds(cell).map(id=>findMaterial(id))]);if(markupCache.has(key))return markupCache.get(key);
 let html=cellContentMarkup(cell);if(mode==='hyphenate'){const dom=new DOMParser().parseFromString(html,'text/html'),walker=dom.createTreeWalker(dom.body,NodeFilter.SHOW_TEXT);while(walker.nextNode()){const n=walker.currentNode;if(!n.parentElement.closest('.cell-links'))n.nodeValue=C.hyphenateRussian(n.nodeValue);}html=dom.body.innerHTML;}
 if(markupCache.size>4000)markupCache.clear();markupCache.set(key,html);return html;
}
function addSelectedBusEdges(){if(S.selectedEdge)S.selectedEdges.add(S.selectedEdge);if(S.selectedBus)for(const e of page().edges)if(e.bus===S.selectedBus)S.selectedEdges.add(e.id);}

function sourceBadgeMode(n){return n.materialBadgeMode||(n.materialBadgeCompact?'compact':'full');}
const sourceBadgeModes={full:'Названия и значки',icons:'Только значки',compact:'Один значок списка',hidden:'Скрыть плашку'};
function enableSourceVisibility(){
 if(S.visibility.sources===false){
  S.visibility.sources=true;dbPut('visibility-v074',S.visibility).catch(()=>{});
 }
}
function setSourceBadgeMode(id,mode){
 const n=sourceBadgeNode(id);if(!n||!Object.hasOwn(sourceBadgeModes,mode))return;
 const previous=sourceBadgeMode(n);
 if(mode!=='hidden')enableSourceVisibility();
 if(mode===previous){render();return;}
 change(()=>{
  if(mode==='hidden')n.materialBadgeLastMode=previous;
  delete n.materialBadgeCompact;n.materialBadgeMode=mode;
 });
}
function restoreSourceBadge(id){
 const n=sourceBadgeNode(id);if(!n||!n.materials?.some(findMaterial))return;
 enableSourceVisibility();
 change(()=>{
  if(sourceBadgeMode(n)==='hidden'){
   n.materialBadgeMode=['icons','compact'].includes(n.materialBadgeLastMode)?n.materialBadgeLastMode:'full';
   delete n.materialBadgeCompact;
  }
  delete n.materialBadgePosition;
 });
}
function sourceSummary(n,ids,mode=sourceBadgeMode(n)){
 const files=ids.map(id=>{
  const m=findMaterial(id),name=m.title||sourceFileName(m);
  return `<button type="button" class="source-count" data-material-action="preview" data-material-id="${esc(id)}" aria-label="Просмотреть: ${esc(name)}" title="${esc(name)}">${fileIcon(m)}${mode==='icons'?'':`<span>${esc(name)}</span>`}</button>`;
 });
 return `<div class="source-summary">${mode==='icons'?'':`<button type="button" class="source-caption" title="Двойной щелчок — источники блока. ПКМ — команды.">Источники</button>`}${files.join('')}</div>`;
}
function sourceBadgeWidth(n){
 const mode=sourceBadgeMode(n);
 if(mode==='compact')return 36;
 return C.materialBadgeSize(n)?.w??(mode==='icons'?Math.min(n.w,12+[...new Set(n.materials)].length*31):n.w-(n.table?0:12));
}
function sourceBadgePosition(n){
 const placed=C.materialBadgePosition(n),anchor=C.materialBadgeAnchor(n);
 if(placed||!anchor)return placed;
 const w=sourceBadgeWidth(n),h=measureSources(n),gap=28;
 if(Math.abs(anchor.x-.5)>=Math.abs(anchor.y-.5)){
  return {x:anchor.x>=.5?n.w+gap:-w-gap,y:n.h*anchor.y-h/2};
 }
 return {x:n.w*anchor.x-w/2,y:anchor.y>=.5?n.h+gap:-h-gap};
}
function sourceLeaderHost(id){return $(`#nodes [data-node="${CSS.escape(id)}"]`);}
function projectedSourcePoint(host,point){
 const box=host.getBoundingClientRect();
 const frame=host.classList.contains('label-framed')&&!host.classList.contains('label-folded')?
  $(`[data-label-frame="${CSS.escape(host.dataset.node)}"]`):null;
 let shape=frame?.querySelector('.block-outline>*')||host.querySelector(':scope > :is(.block-outline,.diamond-shape,.comment-shape)>*');
 let matrix=shape?.getScreenCTM();
 if(!matrix){
  shape=$('#source-leaders .source-outline-probe');if(!shape)return point;
  const radius=getComputedStyle(host).borderTopLeftRadius.split(' ');
  const actual=(value,size)=>value.endsWith('%')?size*parseFloat(value)/100:(parseFloat(value)||0)*S.view.z;
  shape.setAttribute('width',box.width);shape.setAttribute('height',box.height);
  shape.setAttribute('rx',Math.min(box.width/2,actual(radius[0],box.width)));
  shape.setAttribute('ry',Math.min(box.height/2,actual(radius[1]||radius[0],box.height)));
  matrix={a:1,b:0,c:0,d:1,e:box.left,f:box.top};
 }
 const width=shape.getTotalLength();
 if(!width)return point;
 const sample=at=>{
  const p=shape.getPointAtLength(at);
  const x=p.x*matrix.a+p.y*matrix.c+matrix.e,y=p.x*matrix.b+p.y*matrix.d+matrix.f;
  return {x,y,distance:(x-point.x)**2+(y-point.y)**2};
 };
 const step=width/64;let best=sample(0),at=0;
 for(let i=1;i<=64;i++){
  const candidate=sample(i*step);
  if(candidate.distance<best.distance){at=i*step;best=candidate;}
 }
 let lo=Math.max(0,at-step),hi=Math.min(width,at+step);
 for(let i=0;i<14;i++){
  const a=lo+(hi-lo)/3,b=hi-(hi-lo)/3;
  if(sample(a).distance<sample(b).distance)hi=b;else lo=a;
 }
 const precise=sample((lo+hi)/2);
 return precise.distance<best.distance?precise:best;
}
function sourceLeaderAnchor(host,point){
 const box=host.getBoundingClientRect(),at=projectedSourcePoint(host,point);
 const unit=(p,start,size)=>Math.max(0,Math.min(1,(p-start)/size));
 return {x:unit(at.x,box.left,box.width),y:unit(at.y,box.top,box.height)};
}
function sourceLeaderPoint(host,anchor){
 const box=host.getBoundingClientRect();
 return projectedSourcePoint(host,{x:box.left+anchor.x*box.width,y:box.top+anchor.y*box.height});
}
function closestBadgePoint(box,point){
 const x=Math.max(box.left,Math.min(box.right,point.x)),y=Math.max(box.top,Math.min(box.bottom,point.y));
 if(point.x!==x||point.y!==y)return {x,y};
 return [{x:box.left,y},{x:box.right,y},{x,y:box.top},{x,y:box.bottom}].sort(
  (a,b)=>Math.hypot(a.x-x,a.y-y)-Math.hypot(b.x-x,b.y-y))[0];
}
let sourceLeaderPick=null;
let sourceLeaderSelection=null;
function selectedSourceLeader(){
 const selected=sourceLeaderSelection;
 if(!selected||!contextCurrent(selected.ctx,true)||S.selected.size!==1||!S.selected.has(selected.id)||S.selectedEdge||S.selectedBus)return null;
 const node=page().nodes.find(n=>n.id===selected.id);
 return node&&C.materialBadgeAnchor(node)?node:null;
}
function selectSourceLeader(id){
 const node=page().nodes.find(n=>n.id===id);if(!node||!C.materialBadgeAnchor(node))return;
 finishQuickEdit();stopMoveCommand();closeNodeStatus();stopPlacement();resetConnectionCommand();
 S.tool='select';S.quickCell=null;S.selected=new Set([id]);S.selectedEdges.clear();S.selectedBuses.clear();S.selectedDrawings.clear();
 S.selectedEdge=S.selectedBus=S.selectedDrawing=S.selectedSegment=null;
 sourceLeaderSelection={id,ctx:operationContext()};
 setInspectorPanelVisible('properties',true);render();
}
function setSourceLeaderStyle(node,style){
 if(!node||node!==sourceBadgeNode(node.id)||!Object.hasOwn(C.sourceLeaderStyles,style))return;
 if((node.materialBadgeLineStyle||'straight')===style)return;
 change(()=>{if(style==='straight')delete node.materialBadgeLineStyle;else node.materialBadgeLineStyle=style;});
}
function detachSourceLeader(node){
 if(node!==sourceBadgeNode(node.id))return;
 sourceLeaderSelection=null;
 change(()=>{delete node.materialBadgeAnchor;delete node.materialBadgeLineStyle;});
}
function renderSourceLeaderInspector(panel,node){
 const style=node.materialBadgeLineStyle||'straight';
 const content=!S.readOnly&&!node.editLocked?`<label class="field">Тип линии<select id="source-leader-style">${Object.entries(C.sourceLeaderStyles).map(([id,title])=>
  `<option value="${id}" ${style===id?'selected':''}>${title}</option>`).join('')}</select></label>`:`<p>${C.sourceLeaderStyles[style]}</p>`;
 panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('wire')}</span><div><small>ВЫНОСКА ИСТОЧНИКОВ</small><strong>${esc(node.title)}</strong></div></header>`+
  section('source-line','Линия источников',content,true,'wire');
}
function sourceLeaderMenu(e,id){
 e.preventDefault();selectSourceLeader(id);
 const node=selectedSourceLeader();
 if(!node||S.readOnly||node.editLocked)return;
 const icons={straight:'line',wire:'wire',orthogonal:'ortho'};
 const menu=openCanvasMenu('canvas-context',Object.entries(C.sourceLeaderStyles).map(([key,title])=>
  contextCommand(title,icons[key],`data-source-line-style="${key}" aria-pressed="${(node.materialBadgeLineStyle||'straight')===key}"`)).join(''),e.clientX,e.clientY);
 menu.onclick=event=>{
  const style=event.target.closest('[data-source-line-style]')?.dataset.sourceLineStyle;
  if(style){closeCanvasMenu();setSourceLeaderStyle(node,style);}
 };
}
function sourceLeaderPath(from,to,style){
 const start=`M${from.x},${from.y}`,end=`${to.x},${to.y}`;
 if(!style||style==='straight')return `${start} L${end}`;
 const horizontal=Math.abs(to.x-from.x)>=Math.abs(to.y-from.y);
 const mid=horizontal?(from.x+to.x)/2:(from.y+to.y)/2;
 const via=horizontal?`${mid},${from.y} ${mid},${to.y}`:`${from.x},${mid} ${to.x},${mid}`;
 return style==='wire'?`${start} C${via} ${end}`:`${start} L${via} ${end}`;
}
function renderSourceLeaders(){
 const layer=$('#source-leaders > g');if(!layer)return;
 const view=S.view,z=view.z,stage=$('#stage'),box=stage.getBoundingClientRect(),focused=document.activeElement;
 if(sourceLeaderPick&&!contextCurrent(sourceLeaderPick.ctx,true))sourceLeaderPick=null;
 stage.classList.toggle('source-leader-picking',!!sourceLeaderPick);
 const nodes=new Map((S.display?.nodes||[]).filter(n=>C.materialBadgeAnchor(n)||sourceLeaderPick?.node.id===n.id).map(n=>[n.id,n]));
 if(!nodes.size){setSceneMarkup(layer,'');return;}
 const selected=selectedSourceLeader()?.id;
 const svg=$$('.material-badges[data-source-owner]',$('#nodes')).map(badge=>{
  const id=badge.dataset.sourceOwner,node=nodes.get(id);if(!node)return '';
  const pick=sourceLeaderPick?.node.id===id?sourceLeaderPick:null,anchor=pick?.anchor||C.materialBadgeAnchor(node);
  const host=badge.closest('[data-node]');if(!anchor||!host)return '';
  const from=sourceLeaderPoint(host,anchor),to=closestBadgePoint(badge.getBoundingClientRect(),from);
  const x=a=>(a-box.left-view.x)/z,y=a=>(a-box.top-view.y)/z;
  const grip=!S.readOnly&&!node.editLocked&&(pick||badge.contains(focused)||focused?.dataset?.sourceAnchor===id);
  const marked=grip&&!pick?`data-source-anchor="${esc(id)}" tabindex="0" role="button" aria-label="Переместить точку крепления источников"`:'';
  const d=sourceLeaderPath({x:x(from.x),y:y(from.y)},{x:x(to.x),y:y(to.y)},node.materialBadgeLineStyle);
  return `<g class="source-leader ${pick?'is-picking':''} ${id===selected?'is-selected':''}" data-source-leader="${esc(id)}">
   <path class="source-leader-line" d="${d}"/>${pick?'':`<path class="source-leader-hit" d="${d}" data-source-leader-hit="${esc(id)}" tabindex="0" role="button" aria-label="Выбрать линию источников"/>`}
   <circle cx="${x(from.x)}" cy="${y(from.y)}" r="${(grip?6:2.4)/z}" ${marked}>${marked?'<title>Перетащите точку по контуру</title>':''}</circle></g>`;
 }).join('');
 const keep=focused?.dataset?.sourceAnchor;
 setSceneMarkup(layer,svg);
 if(keep&&!focused.isConnected)$('[data-source-anchor="'+CSS.escape(keep)+'"]',layer)?.focus({preventScroll:true});
}
function stopSourceLeader(){
 if(!sourceLeaderPick)return;
 sourceLeaderPick=null;renderSourceLeaders();
}
function beginSourceLeader(node){
 if(!sourceBadgeNode(node.id))return;
 cancelConnectionCommand();
 const host=sourceLeaderHost(node.id),badge=host?.querySelector('.material-badges');if(!badge)return;
 const box=badge.getBoundingClientRect();
 sourceLeaderPick={node,ctx:operationContext(),anchor:C.materialBadgeAnchor(node)||sourceLeaderAnchor(host,{x:box.right,y:(box.top+box.bottom)/2})};
 renderSourceLeaders();
 toast('Укажите точку на контуре блока');
}
function updateSourceLeaderPick(e){
 const pick=sourceLeaderPick;if(!pick||!contextCurrent(pick.ctx,true))return;
 const host=sourceLeaderHost(pick.node.id);if(!host)return stopSourceLeader();
 pick.anchor=sourceLeaderAnchor(host,{x:e.clientX,y:e.clientY});
 renderSourceLeaders();
}
function finishSourceLeaderPick(){
 const pick=sourceLeaderPick;if(!pick)return;
 sourceLeaderPick=null;
 if(contextCurrent(pick.ctx,true)&&sourceBadgeNode(pick.node.id)===pick.node)change(()=>{pick.node.materialBadgeAnchor=pick.anchor;});
 else renderSourceLeaders();
}
function dragSourceLeader(e,grip){
 const node=sourceBadgeNode(grip.dataset.sourceAnchor);if(!node||e.button!==0)return;
 e.preventDefault();
 const anchor=C.materialBadgeAnchor(node),pick={node,ctx:operationContext(),anchor,drag:true};
 sourceLeaderPick=pick;renderSourceLeaders();
 startDrag(e,event=>{if(sourceLeaderPick===pick)updateSourceLeaderPick(event);},event=>{
  if(sourceLeaderPick!==pick)return;
  if(event.type==='pointercancel'||pick.anchor===anchor)return stopSourceLeader();
  finishSourceLeaderPick();
  sourceLeaderHost(node.id)?.querySelector('.material-badges')?.focus({preventScroll:true});
 });
}
function sourceLeaderKey(e){
 if(e.target.dataset?.sourceLeaderHit&&(e.key==='Enter'||e.key===' ')){
  e.preventDefault();e.stopPropagation();selectSourceLeader(e.target.dataset.sourceLeaderHit);return;
 }
 const id=e.target.dataset?.sourceAnchor,node=id&&sourceBadgeNode(id);if(!node)return;
 if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();beginSourceLeader(node);return;}
 const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!direction)return;
 const host=sourceLeaderHost(id),point=sourceLeaderPoint(host,C.materialBadgeAnchor(node)),step=e.shiftKey?16:6;
 e.preventDefault();e.stopPropagation();
 change(()=>{node.materialBadgeAnchor=sourceLeaderAnchor(host,{x:point.x+direction[0]*step,y:point.y+direction[1]*step});});
 sourceLeaderHost(id)?.querySelector('.material-badges')?.focus({preventScroll:true});
 $('[data-source-anchor="'+CSS.escape(id)+'"]')?.focus({preventScroll:true});
}
function sourceBadgeHTML(n,ids,position){
 const mode=sourceBadgeMode(n),compact=mode==='compact',size=C.materialBadgeSize(n);
 const style=`width:${sourceBadgeWidth(n)}px;height:${measureSources(n)}px;`+(position?`--source-x:${position.x}px;--source-y:${position.y}px;`:'');
 const summary=compact?`<button type="button" class="source-summary source-summary-icon" title="Источники (${ids.length})" aria-label="Источники блока (${ids.length})">${uiIcon('registry')}</button>`:sourceSummary(n,ids);
 const handle=!compact&&!S.readOnly&&!n.editLocked?['n','e','s','w','ne','se','sw','nw'].map(side=>
  `<span class="source-badge-resize" data-source-resize="${side}" aria-hidden="true"></span>`).join(''):'';
 return `<div class="material-badges ${n.table?'table-material-footer':''} ${position?'is-floating':''} ${compact?'is-compact':''} ${size&&!compact?'is-sized':''} ${mode==='icons'?'is-icons':''}" tabindex="0" role="group" aria-label="Источники блока" data-source-owner="${esc(n.id)}" style="${style}">${summary}${handle}</div>`;
}
function sourceBadgeMenu(e,badge){
 const node=page().nodes.find(n=>n.id===badge.dataset.sourceOwner);if(!node)return;
 e.preventDefault();badge.focus({preventScroll:true});
 const commands=[['list','registry','Источники блока']];
 if(!S.readOnly&&!node.editLocked){
  commands.push(['attach','addSource','Прикрепить материалы']);
  if(C.materialBadgeAnchor(node))commands.push(['leader','chain','Перенести точку выноски…'],['line-style','wire','Тип линии…'],['detach-leader','close','Убрать выноску']);
  else commands.push(['leader','chain','Соединить с блоком…']);
  for(const [mode,icon] of [['full','expand'],['icons','image'],['compact','collapse'],['hidden','visibility']])
   if(mode!==sourceBadgeMode(node))commands.push([mode,icon,sourceBadgeModes[mode]]);
  if(C.materialBadgePosition(node))commands.push(['reset','undo','Вернуть плашку на место']);
  if(C.materialBadgeSize(node))commands.push(['reset-size','resizeWindow','Сбросить размер']);
 }
 const menu=openCanvasMenu('canvas-context',commands.map(([id,icon,label])=>contextCommand(label,icon,`data-badge-command="${id}"`)).join(''),e.clientX,e.clientY,()=>badge.focus());
 menu.onclick=event=>{
  const cmd=event.target.closest('[data-badge-command]')?.dataset.badgeCommand;if(!cmd)return;
  closeCanvasMenu();
  if(cmd==='list')showNodeMaterials(node);
  else if(cmd==='attach')registry(node.id);
  else if(cmd==='leader')beginSourceLeader(node);
  else if(cmd==='line-style')selectSourceLeader(node.id);
  else if(cmd==='detach-leader')detachSourceLeader(node);
  else if(cmd==='reset')change(()=>delete node.materialBadgePosition);
  else if(cmd==='reset-size')change(()=>delete node.materialBadgeSize);
  else setSourceBadgeMode(node.id,cmd);
 };
}
function resizeSourceBadge(e,badge,side){
 const n=sourceBadgeNode(badge.dataset.sourceOwner);
 if(!n||e.button!==0||cancelSourceBadgeDrag)return;
 e.preventDefault();badge.focus({preventScroll:true});
 const start=worldPoint(e),w=badge.offsetWidth,h=badge.offsetHeight,ctx=operationContext();
 const origin={x:badge.offsetLeft,y:badge.offsetTop},left=side.includes('w'),top=side.includes('n');
 const width=left||side.includes('e'),height=top||side.includes('s');
 const style=badge.getAttribute('style'),wasSized=badge.classList.contains('is-sized'),wasFloating=badge.classList.contains('is-floating');
 let size,position;
 const stop=startDrag(e,event=>{
  if(!contextCurrent(ctx,true))return;
  const pt=worldPoint(event),dx=pt.x-start.x,dy=pt.y-start.y;
  if(!size&&Math.hypot(dx,dy)*S.view.z<3)return;
  size={w:width?Math.round(Math.max(52,Math.min(1600,w+(left?-dx:dx)))):w,
        h:height?Math.round(Math.max(28,Math.min(800,h+(top?-dy:dy)))):h};
  position=offsetSourceBadge(origin,left?w-size.w:0,top?h-size.h:0);
  badge.classList.add('is-sized','is-floating');
  badge.style.width=size.w+'px';badge.style.height=size.h+'px';
  badge.style.setProperty('--source-x',position.x+'px');badge.style.setProperty('--source-y',position.y+'px');
  renderSourceLeaders();
 },event=>finish(event.type==='pointerup'));
 function finish(commit){
  stop();cancelSourceBadgeDrag=null;
  if(!size)return;
  suppressCanvasControlClick=e.pointerId;
  badge.setAttribute('style',style);
  badge.classList.toggle('is-sized',wasSized);badge.classList.toggle('is-floating',wasFloating);
  if(commit&&contextCurrent(ctx,true)&&sourceBadgeNode(n.id)===n&&(size.w!==w||size.h!==h)){
   change(()=>{n.materialBadgeSize=size;n.materialBadgePosition=position;});
  }else renderSourceLeaders();
 }
 cancelSourceBadgeDrag=()=>finish(false);
}
function sourceBadgeNode(id){
 return !S.readOnly&&page().nodes.find(n=>n.id===id&&!n.editLocked);
}
function offsetSourceBadge(start,dx,dy){
 const limit=C.materialBadgeOffsetLimit;
 const clamp=value=>Math.max(-limit,Math.min(limit,Math.round(value*10)/10));
 return {x:clamp(start.x+dx),y:clamp(start.y+dy)};
}
let cancelSourceBadgeDrag=null;
let cancelNodeControlDrag=null;
let suppressCanvasControlClick=null;
document.addEventListener('pointerdown',()=>{suppressCanvasControlClick=null;},true);
document.addEventListener('click',e=>{
 if(suppressCanvasControlClick!==null&&e.detail&&(!e.pointerId||e.pointerId===suppressCanvasControlClick)){
  e.preventDefault();e.stopImmediatePropagation();suppressCanvasControlClick=null;
 }
},true);
function startSourceBadgeDrag(e,badge){
 const node=sourceBadgeNode(badge.dataset.sourceOwner);
 const grip=e.target.closest('button')||badge;
 if(!node||e.button!==0||cancelSourceBadgeDrag||S.space)return;
 e.preventDefault();
 badge.focus({preventScroll:true});
 const anchor=sourceBadgePosition(node)||{x:badge.offsetLeft,y:badge.offsetTop};
 const ctx=operationContext(),start=worldPoint(e),style=badge.getAttribute('style'),wasFloating=badge.classList.contains('is-floating');
 const controller=new AbortController(),options={signal:controller.signal},id=e.pointerId;
 let position=null;
 const finish=commit=>{
  controller.abort();
  cancelSourceBadgeDrag=null;
  if(position)suppressCanvasControlClick=id;
  if(grip.hasPointerCapture(id))grip.releasePointerCapture(id);
  badge.setAttribute('style',style);
  badge.classList.remove('source-badge-moving');
  badge.classList.toggle('is-floating',wasFloating);
  if(commit&&position&&(position.x!==anchor.x||position.y!==anchor.y)&&contextCurrent(ctx,true)&&sourceBadgeNode(badge.dataset.sourceOwner)===node){
   change(()=>{node.materialBadgePosition=position;});
  }else renderSourceLeaders();
 };
 cancelSourceBadgeDrag=()=>finish(false);
 grip.setPointerCapture(id);
 grip.addEventListener('pointermove',ev=>{
  if(ev.pointerId!==id||!contextCurrent(ctx,true))return;
  if(!position&&Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<4)return;
  const point=worldPoint(ev);
  position=offsetSourceBadge(anchor,point.x-start.x,point.y-start.y);
  badge.classList.add('is-floating','source-badge-moving');
  badge.style.setProperty('--source-x',position.x+'px');
  badge.style.setProperty('--source-y',position.y+'px');
  renderSourceLeaders();
 },options);
 for(const name of ['pointerup','pointercancel','lostpointercapture']){
  grip.addEventListener(name,ev=>{if(ev.pointerId===id)finish(ev.type==='pointerup');},options);
 }
}
function moveSourceBadgeWithKeyboard(e){
 const grip=e.target.closest('.material-badges[data-source-owner]');
 if(!grip||e.ctrlKey||e.metaKey||e.altKey||cancelSourceBadgeDrag)return;
 const node=sourceBadgeNode(grip.dataset.sourceOwner),direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
 if(!node||(!direction&&e.key!=='Home'))return;
 e.preventDefault();e.stopPropagation();
 if(e.key==='Home'){
  if(!C.materialBadgePosition(node))return;
  change(()=>delete node.materialBadgePosition);
 }else{
  const badge=grip.closest('.material-badges'),start=sourceBadgePosition(node)||{x:badge.offsetLeft,y:badge.offsetTop},step=e.shiftKey?20:5;
  const position=offsetSourceBadge(start,direction[0]*step,direction[1]*step);
  if(position.x===start.x&&position.y===start.y)return;
  change(()=>{node.materialBadgePosition=position;});
 }
 $(`#nodes .material-badges[data-source-owner="${CSS.escape(node.id)}"]`)?.focus({preventScroll:true});
}
const defaultNodeControl={x:0,y:0,scale:100};
function nodeControlValue(node,kind,row){
 const stored=kind==='row'?node.table?.rowBehavior?.[row]?.control:node.nodeControls?.[kind];
 return C.validNodeControl(stored)?stored:defaultNodeControl;
}
function nodeControlAttributes(node,kind,row,style=''){
 const {x,y,scale}=nodeControlValue(node,kind,row);
 const moveStyle=x||y?`--node-control-x:${x}px;--node-control-y:${y}px;`:'';
 const scaleStyle=scale===100?'':`--node-control-factor:${scale/100};`;
 const inline=style+moveStyle+scaleStyle;
 return `data-node-control="${kind}"${!S.readOnly&&!node.editLocked?' data-editable-control':''}${moveStyle||scaleStyle?' data-custom-control':''}${inline?` style="${inline}"`:''}`;
}
function nodeControlTitle(node,title){
 return esc(title+(!S.readOnly&&!node.editLocked?' · Потяните для переноса · ПКМ — размер и сброс':''));
}
function editableNodeControl(el){
 if(S.home||S.readOnly)return null;
 const node=page().nodes.find(n=>n.id===el.closest('[data-node]')?.dataset.node);
 const kind=el.dataset.nodeControl,row=el.dataset.collapseRow;
 if(!node||node.editLocked||kind==='row'&&!node.table?.rowIds.includes(row))return null;
 return {node,kind,row};
}
function setNodeControl({node,kind,row},value){
 const reset=value.x===0&&value.y===0&&value.scale===100;
 if(kind==='row'){
  const behavior=node.table.rowBehavior?.[row];
  if(!reset){
   node.table.rowBehavior||={};
   node.table.rowBehavior[row]={...behavior,control:value};
  }else if(behavior){
   delete behavior.control;
   if(!behavior.collapsible)delete node.table.rowBehavior[row];
  }
 }else if(!reset){
  node.nodeControls||={};
  node.nodeControls[kind]=value;
 }else if(node.nodeControls){
  delete node.nodeControls[kind];
  if(!Object.keys(node.nodeControls).length)delete node.nodeControls;
 }
}
function nodeControlMenu(e,control){
 const target=editableNodeControl(control);if(!target)return;
 e.preventDefault();
 const {node,kind,row}=target,ctx=operationContext(),initial=nodeControlValue(node,kind,row),[min,max]=C.nodeControlScaleRange;
 const selector=`#nodes [data-node="${CSS.escape(node.id)}"] [data-node-control="${kind}"]`+
  (row?`[data-collapse-row="${CSS.escape(row)}"]`:'');
 const restore=()=>$(selector)?.focus({preventScroll:true});
 const box=control.getBoundingClientRect();
 const menu=openCanvasMenu('node-control-menu',`<label class="node-control-size"><span>Размер значка <output>${initial.scale}%</output></span>
  <input type="range" min="${min}" max="${max}" step="5" value="${initial.scale}" aria-label="Размер значка"></label>
  ${contextCommand('Вернуть положение и размер','undo','data-node-control-reset')}`,e.clientX||box.left,e.clientY||box.bottom,restore);
 const slider=$('input',menu),output=$('output',menu),reset=$('[data-node-control-reset]',menu);
 reset.disabled=initial===defaultNodeControl;
 canvasMenu.anchor=control;
 function preview(){
  const el=$(selector);
  if(el)el.style.setProperty('--node-control-factor',Number(slider.value)/100);
  output.value=slider.value+'%';
 }
 function canEdit(){const el=$(selector);return contextCurrent(ctx,true)&&el&&editableNodeControl(el)?.node===node;}
 slider.oninput=preview;
 slider.onchange=()=>{
  if(!canEdit())return closeCanvasMenu();
  const current=nodeControlValue(node,kind,row),scale=Number(slider.value);
  if(scale!==current.scale)change(()=>setNodeControl(target,{...current,scale}));
  if(canvasMenu?.el===menu)canvasMenu.anchor=$(selector);
  reset.disabled=nodeControlValue(node,kind,row)===defaultNodeControl;
 };
 canvasMenu.onClose=()=>{
  if(!canEdit())return;
  $(selector).style.setProperty('--node-control-factor',nodeControlValue(node,kind,row).scale/100);
 };
 reset.onclick=()=>{
  if(!canEdit())return closeCanvasMenu();
  closeCanvasMenu();change(()=>setNodeControl(target,defaultNodeControl));restore();
 };
 slider.focus({preventScroll:true});
}
function dragNodeControl(e,control){
 const target=editableNodeControl(control);
 if(!target||cancelNodeControlDrag)return;
 const {node,kind,row}=target,ctx=operationContext(),start=worldPoint(e),value=nodeControlValue(node,kind,row),id=e.pointerId;
 const controller=new AbortController(),options={signal:controller.signal};
 const style=control.getAttribute('style');
 let position;
 const clamp=value=>Math.max(-C.nodeControlOffsetLimit,Math.min(C.nodeControlOffsetLimit,Math.round(value)));
 const finish=commit=>{
  controller.abort();cancelNodeControlDrag=null;
  if(position)suppressCanvasControlClick=id;
  if(control.hasPointerCapture(id))control.releasePointerCapture(id);
  if(style===null)control.removeAttribute('style');else control.setAttribute('style',style);
  control.classList.remove('node-control-moving');
  if(commit&&position&&(position.x!==value.x||position.y!==value.y)&&contextCurrent(ctx,true)&&editableNodeControl(control)?.node===node){
   change(()=>setNodeControl(target,position));
  }else if(position)positionNodeStatus();
 };
 cancelNodeControlDrag=()=>finish(false);
 control.setPointerCapture(id);
 control.addEventListener('pointermove',ev=>{
  if(ev.pointerId!==id||!contextCurrent(ctx,true)||!position&&Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<4)return;
  const point=worldPoint(ev);
  position={x:clamp(value.x+point.x-start.x),y:clamp(value.y+point.y-start.y),scale:value.scale};
  control.classList.add('node-control-moving');
  control.style.setProperty('--node-control-x',position.x+'px');
  control.style.setProperty('--node-control-y',position.y+'px');
  positionNodeStatus();
 },options);
 for(const name of ['pointerup','pointercancel','lostpointercapture']){
  control.addEventListener(name,ev=>{if(ev.pointerId===id)finish(ev.type==='pointerup');},options);
 }
}
function deleteSegment(id,index){const edge=page().edges.find(e=>e.id===id),shown=S.display.edges.find(e=>e.id===id);if(!edge||!shown||S.readOnly)return;try{const out=C.removeVisibleSegment(shown,new Map(S.display.nodes.map(n=>[n.id,n])),index,S.bundle.routes.get(id));if(!C.routeEditAllowed(S.display,id,out))throw Error('Удаление изгиба создаёт пересечение. Прежний маршрут сохранён.');S.selectedSegment=null;change(()=>copyRoute(edge,out));}catch(e){toast(e.message);}}
function segmentDeleteControls(e){const shown=S.display?.edges.find(x=>x.id===e.id),route=shown&&C.edgePath(shown,new Map(S.display.nodes.map(n=>[n.id,n])));return route?`<div class="segment-delete-list">${route.points.slice(1,-2).map((_,i)=>`<button data-delete-segment="${i+1}" data-delete-edge="${esc(e.id)}" title="Удалить сегмент ${i+1}">${uiIcon('trash')} Сегмент ${i+1}</button>`).join('')}</div>`:'';}
let nodeProbe,sourceProbe,minWidthProbe;const nodeSizeCache=new Map(),sourceSizeCache=new Map(),wordWidthCache=new Map();
function rememberSize(cache,key,value){if(cache.size>4000)cache.clear();cache.set(key,value);return value;}
function measureNode(n){
 const key=JSON.stringify([n.title,n.html,n.fontSize,n.bold,n.italic,n.type,n.shape,C.customBlockData(n)?.textBox,n.autoBaseW||n.w,n.autoBaseH||n.h,n.materials?.map(findMaterial)]);if(nodeSizeCache.has(key))return nodeSizeCache.get(key);
 if(!nodeProbe){nodeProbe=document.createElement('div');nodeProbe.className='node-size-probe';nodeProbe.setAttribute('aria-hidden','true');document.body.append(nodeProbe);}
 const font=n.fontSize||13,bw=n.autoBaseW||n.w,bh=n.autoBaseH||n.h||80,shape=blockShapeText({...n,w:bw,h:bh})||(!C.nodeOutline(n)&&n.type==='decision'?{x:.55,y:.42,pad:12}:null);
 nodeProbe.style.cssText=`position:fixed;left:-100000px;top:0;visibility:hidden;width:max-content;max-width:none;font:${font}px/1.32 'Segoe UI',Arial,sans-serif;font-weight:${n.bold?'700':'400'};font-style:${n.italic?'italic':'normal'};white-space:pre-wrap;overflow-wrap:normal;`;
 nodeProbe.innerHTML=label(n);let w,h;
 if(shape){
  const fits=scale=>{nodeProbe.style.width=Math.max(20,bw*scale*shape.x)+'px';nodeProbe.style.overflowWrap='anywhere';return nodeProbe.getBoundingClientRect().height+(shape.pad||8)<=bh*scale*shape.y;};
  let low=1,high=1;while(!fits(high)&&high<64)high*=1.5;
  if(high>1)for(let i=0;i<10;i++){const mid=(low+high)/2;if(fits(mid))high=mid;else low=mid;}
  w=bw*high;h=bh*high;
 }else{const fits=scale=>{nodeProbe.style.width=Math.max(20,bw*scale-28)+'px';nodeProbe.style.overflowWrap='normal';const footer=n.materials?.length?measureSources({...n,w:bw*scale}):0;return nodeProbe.scrollWidth<=nodeProbe.clientWidth+1&&nodeProbe.getBoundingClientRect().height+28+footer<=bh*scale;};let low=1,high=1;while(!fits(high)&&high<64)high*=1.35;if(high>1)for(let i=0;i<12;i++){const mid=(low+high)/2;if(fits(mid))high=mid;else low=mid;}w=bw*high;h=bh*high;}
 return rememberSize(nodeSizeCache,key,{w,h});
}
function measureSources(n){const ids=[...new Set(n.materials||[])].filter(findMaterial),mode=sourceBadgeMode(n);if(!ids.length||mode==='hidden')return 0;if(mode==='compact')return 34;const size=C.materialBadgeSize(n);if(size)return size.h;const key=JSON.stringify([sourceBadgeWidth(n),mode,ids.map(id=>[id,fileType(findMaterial(id)),findMaterial(id).title])]);if(sourceSizeCache.has(key))return sourceSizeCache.get(key);
 if(!sourceProbe){sourceProbe=document.createElement('div');sourceProbe.setAttribute('aria-hidden','true');document.body.append(sourceProbe);}sourceProbe.style.cssText=`position:fixed;left:-100000px;top:0;visibility:hidden;width:${Math.max(30,sourceBadgeWidth(n)-4)}px;font:11px/1.3 'Segoe UI',Arial,sans-serif`;sourceProbe.innerHTML=sourceSummary(n,ids);return rememberSize(sourceSizeCache,key,Math.max(40,Math.ceil(sourceProbe.getBoundingClientRect().height)+12));
}
function fitTableWords(n){
 if(!n.table||n.table.wordWrap==='hyphenate')return n;
 const widths=[...n.table.widths],sum=widths.reduce((a,b)=>a+b,0),scale=(n.w||sum)/sum;for(let i=0;i<widths.length;i++)widths[i]*=scale;
 for(const row of n.table.cells)row.forEach((cell,col)=>{if(!cell)return;const key=JSON.stringify([cell.text,cell.html,cell.bold,cell.italic,cell.fontSize||n.fontSize]);let min=wordWidthCache.get(key);
  if(min===undefined){if(!minWidthProbe){minWidthProbe=document.createElement('div');minWidthProbe.setAttribute('aria-hidden','true');document.body.append(minWidthProbe);}minWidthProbe.style.cssText=`position:fixed;left:-100000px;top:0;visibility:hidden;width:min-content;max-width:none;font:${n.fontSize||13}px/1.35 'Segoe UI',Arial,sans-serif;color:${esc(cell.color||n.color||'#18283f')};font-size:${cell.fontSize||n.fontSize||13}px;font-style:${cell.italic?'italic':'normal'};font-weight:${cell.bold?'700':'400'};white-space:pre-wrap;overflow-wrap:normal;word-break:normal;hyphens:none;`;minWidthProbe.innerHTML=cell.html?cleanHTML(cell.html):richText(cell.text);min=Math.ceil(minWidthProbe.getBoundingClientRect().width)+24;rememberSize(wordWidthCache,key,min);}
  const span=cell.colspan||1,have=widths.slice(col,col+span).reduce((a,b)=>a+b,0);if(min>have)for(let i=col;i<col+span;i++)widths[i]+=(min-have)/span;
 });return {...n,w:widths.reduce((a,b)=>a+b,0),table:{...n.table,widths}};
}
C.fitTableWords=fitTableWords;

C.measureSources=measureSources;
C.measureNode=measureNode;
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-delete-segment]');if(b){e.preventDefault();deleteSegment(b.dataset.deleteEdge,+b.dataset.deleteSegment);}const link=e.target.closest?.('a[data-open-material]');if(link){e.preventDefault();if(link.closest('[contenteditable]'))e.stopImmediatePropagation();}},true);
document.addEventListener('contextmenu',e=>{if(e.target.closest?.('#app,#modal-root'))e.preventDefault();},true);


Object.assign(UI_ICONS,{promptOff:'<path d="M18 5h1a2 2 0 0 1 2 2v10M7 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h13M3 3l18 18M7 9l2 2m4 4h3"/>',fullscreen:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',fullscreenExit:'<path d="M3 8h5V3m8 0v5h5M8 21v-5H3m13 5v-5h5"/>'});
function behaviorOption(id,title,checked,help){return `<label class="behavior-option" title="${esc(help)}"><span>${esc(title)}<span class="behavior-help" aria-hidden="true">ⓘ</span></span><input id="${id}" type="checkbox" role="switch" ${checked?'checked':''} aria-label="${esc(title)}" aria-description="${esc(help)}"></label>`;}
const edgeEmojis=Object.freeze({check:{glyph:'✅',title:'Зелёная галочка'},cross:{glyph:'❌',title:'Красный крестик'}});
function decisionResultOptions(edge){
 const inferred=C.decisionResult({...edge,decisionResult:undefined}),label=C.decisionLabels[inferred];
 const options=[['',label?'По подписи · '+label:'По подписи'],['yes','Да'],['no','Нет'],['custom','Своя подпись']];
 return options.map(([key,title])=>`<option value="${key}" ${(edge.decisionResult||'')===key?'selected':''}>${title}</option>`).join('');
}
function edgeLabelControls(edge,source){
 const fromDecision=source.type==='decision',choices=fromDecision?[['','Как у условия']]:[];
 choices.push(['text','Текст'],...Object.entries(edgeEmojis).map(([key,{glyph,title}])=>[key,glyph+' '+title]));
 const display=edge.labelDisplay||(fromDecision?'':'text');
 return `<label class="field">Вид подписи<select id="edge-label-display">${choices.map(([key,title])=>`<option value="${key}" ${key===display?'selected':''}>${title}</option>`).join('')}</select></label>`
  +(fromDecision?`<label class="field">Результат условия<select id="edge-decision-result">${decisionResultOptions(edge)}</select></label>`:'')
  +field('Текст на линии','edge-label',C.edgeCaption(edge,source).text);
}
function decisionOutputsPanel(node){
 const pg=page(),targets=new Map(pg.nodes.map(n=>[n.id,n]));
 const style=`<label class="field">Вид подписи<select id="decision-label-style" ${node.editLocked?'disabled':''}><option value="text">Да / Нет</option><option value="emoji" ${node.decisionLabelStyle==='emoji'?'selected':''}>✅ / ❌</option></select></label>`;
 const outputs=pg.edges.filter(edge=>edge.source===node.id).map(edge=>{
  const target=targets.get(edge.target);
  const name=target?.title?.trim()||typeLabels[target?.type]||'Блок';
  const locked=node.editLocked||edge.editLocked||pg.buses.some(b=>b.id===edge.bus&&b.editLocked);
  return `<label class="field decision-output"><span title="${esc(name)}">${esc(name)}</span><select data-decision-output="${esc(edge.id)}" aria-label="Результат для «${esc(name)}»" ${locked?'disabled':''}>${decisionResultOptions(edge)}</select></label>`;
 }).join('');
 return section('decision-outputs','Подписи выходов',style+outputs,true,'arrow');
}
function applyDecisionResult(edge,value){
 if(value==='')delete edge.decisionResult;
 else if(['yes','no','custom'].includes(value))edge.decisionResult=value;
}
function edgeLabelLayer(pg,prefix){
 const nodes=new Map(pg.nodes.map(n=>[n.id,n])),edges=new Map(pg.edges.map(e=>[e.id,e])),symbols=new Set();
 return {
  label(edge,route){return edgeLabelHTML(edge,route,nodes.get(edges.get(edge.id)?.source||edge.source),prefix,symbols);},
  definitions(){return [...symbols].map(key=>`<symbol id="${prefix}-label-${key}" viewBox="0 0 16 16"><image width="16" height="16" href="${esc(EMOJI[edgeEmojis[key].glyph])}"/></symbol>`).join('');}
 };
}
function edgeLabelHTML(edge,route,source,prefix='canvas-edge',symbols){
 const {text,emoji}=C.edgeCaption(edge,source),p=C.labelPlacement(edge,route);
 const count=edge.count>1?' ×'+edge.count:'',attrs=`data-edge="${esc(edge.id)}"`;
 const style=`style="${edge.fontSize?`font-size:${edge.fontSize}px;`:''}${edge.labelColor?`fill:${esc(edge.labelColor)};`:''}" ${edge.fontSize?`font-size="${edge.fontSize}"`:''} ${edge.labelColor?`fill="${esc(edge.labelColor)}"`:''}`;
 if(emoji){
  symbols?.add(emoji);
  const size=edge.fontSize||16,x=p.x-(p.angle?size/2:0),y=p.y-(p.angle?0:size/2);
  const {glyph,title}=edgeEmojis[emoji],name=text?text+' · '+title:title;
  const icon=EMOJI[glyph]?`<use href="#${prefix}-label-${emoji}" x="${-size/2}" y="${-size/2}" width="${size}" height="${size}"/>`:`<text text-anchor="middle" dominant-baseline="central">${glyph}</text>`;
  return `<g class="edge-label" ${attrs} data-edge-emoji="${emoji}" role="img" aria-label="${esc(name)}" transform="translate(${esc(x)} ${esc(y)})"><title>${esc(name)}</title>${icon}${count?`<text ${style} x="${size/2+3}" dominant-baseline="central">${count}</text>`:''}</g>`;
 }
 return `<text class="edge-label" ${attrs} ${style} x="${esc(p.x)}" y="${esc(p.y)}" text-anchor="middle" ${p.angle?`transform="rotate(${p.angle} ${esc(p.x)} ${esc(p.y)})"`:''}>${esc(text)}${count}</text>`;
}
function labelSegmentControl(e){const route=S.bundle?.routes.get(e.id);return route?`<label class="field label-segment-field">Участок<select id="edge-label-segment" ${e.labelCentered===false?'disabled':''}><option value="auto">Автоматически</option>${C.routeSegments(route).map(s=>`<option value="${s.index}" ${e.labelSegment===s.index?'selected':''}>${s.index+1} · ${s.vertical?'вертикальный':'горизонтальный'}</option>`).join('')}</select></label>`:'';}
function copyRoute(to,from){for(const key of ['manualRoute','manualRouteMode','waypoints'])if(from[key]!==undefined)to[key]=C.clone(from[key]);else delete to[key];}
function alignConnection(){
 if(S.readOnly||!S.selectedEdge)return;const edge=page().edges.find(e=>e.id===S.selectedEdge),ns=new Map(S.display.nodes.map(n=>[n.id,n]));if(!edge||edge.bus)return;
 const a=C.endpoint(ns.get(edge.source),edge.sourcePort,'right'),b=C.endpoint(ns.get(edge.target),edge.targetPort,'left'),axis=C.connectionAxis(a,b);if(!axis)return toast('Для прямой связи выберите встречные порты: слева/справа или сверху/снизу.');
 const plan=C.dragPlan(page(),new Set([edge.target]),collapsed(),{...S.editModes,collapsedRows:collapsedRows()});if(plan.locked.length)return toast(movementMessage(plan));if(plan.ids.has(edge.source))return toast('Снимите относительное закрепление у конечного блока: цепочка возвращается к источнику.');
 change(()=>{S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);const base=C.clone(page());page().layoutOptions={...page().layoutOptions,busSymmetry:false,autoSpace:false};S.compact=false;applyMovement(page(),base,plan.ids,axis==='x'?a.x-b.x:0,axis==='y'?a.y-b.y:0);copyRoute(page().edges.find(e=>e.id===edge.id),{});});
}
function sourceFileName(m){if(['page','node'].includes(m?.kind)){const hit=C.internalTarget(S.project,m);if(!m.title||m.title.startsWith('data:'))return hit?.node?.title||hit?.page.title||'Внутренняя ссылка';}if(m?.filename)return m.filename;const address=m?.path||m?.url||'';if(address&&!address.startsWith('data:'))try{const tail=address.split(/[?#]/)[0].split(/[\\/]/).filter(Boolean).at(-1);if(tail&&(/\.[a-z0-9]{2,6}$/i.test(tail)||m?.path))return decodeURIComponent(tail);}catch{}return m?.title||'Источник';}
function cellSourceChip(cell,id,override=null){const m=override||findMaterial(id),option=cell.sourceOptions?.[id]||{},title=option.display==='custom'?option.label||sourceFileName(m):sourceFileName(m),named=option.display==='auto'||option.display==='custom';return `<span class="cell-source" data-cell-source="${esc(id)}" title="${esc(title)}">${fileIcon(m)}${named?`<span class="cell-source-name">${esc(title)}</span>`:''}<button class="cell-source-location" data-material-action="location" data-material-id="${esc(id)}" title="Открыть источник" aria-label="Открыть источник">${uiIcon('external')}</button></span>`;}


/* Quick table editing stays on the canvas; the dialog handles advanced changes. */
let quickEdit=null;
function quickTableTools(n){
 if(S.readOnly||n.editLocked||!n.table||S.folded.has(n.id))return '';
 const met=C.tableMetrics(n),cols=n._tableClassView?.cols||[...n.table.widths.keys()],sum=cols.reduce((s,c)=>s+n.table.widths[c],0),grips=[];let x=0;
 if(!n.locked&&!n._tableClassView?.collapsed){for(const i of cols){x+=n.table.widths[i]/sum*n.w;grips.push(`<span class="quick-col-grip" data-quick-col="${i}" data-quick-node="${esc(n.id)}" style="left:${x-3}px;top:${met.header}px;height:${met.dataBottom-met.header}px" title="Ширина столбца ${i+1}"></span>`);}met.heights.forEach((h,i)=>{if(!h)return;const y=met.centers[i]-1.5+h/2;grips.push(`<span class="quick-row-grip" data-quick-row="${i}" data-quick-node="${esc(n.id)}" style="top:${y-3}px" title="Высота строки ${i+1}"></span>`);});}
 return `<div class="quick-table-tools" data-quick-node="${esc(n.id)}"><button data-quick-action="row" title="Добавить строку ниже выбранной">＋ Строка</button><button data-quick-action="col" title="Добавить столбец справа">＋ Столбец</button><button data-quick-action="advanced" title="Продвинутый редактор">${uiIcon('table')} Редактор</button></div>`+grips.join('');
}
function finishQuickEdit(save=true){
 const edit=quickEdit;if(!edit)return;quickEdit=null;edit.el.removeAttribute('contenteditable');edit.el.classList.remove('quick-editing');
 if(!save){edit.el.innerHTML=edit.html;return;}
 const text=edit.el.innerText.replace(/\u00ad/g,''),html=cleanHTML(edit.el.innerHTML);if(html===edit.html&&text===edit.text)return;
 const n=page().nodes.find(n=>n.id===edit.node),cell=n?.table?.cells[edit.r]?.[edit.c];if(cell)change(()=>{cell.text=text;cell.html=html;n.h=C.tableMetrics(n).total;});
}
function beginQuickEdit(td,event){
 if(S.readOnly||protectedTarget(td)?.editLocked)return;finishQuickEdit();const node=td.closest('[data-node]').dataset.node,[r,c]=td.dataset.tableCell.split(',').map(Number),el=td.querySelector('.cell-text');if(!el)return;
 S.quickCell={node,r,c};S.selected=new Set([node]);renderInspector();el.contentEditable='true';el.spellcheck=false;el.classList.add('quick-editing');quickEdit={node,r,c,el,html:el.innerHTML,text:el.innerText.replace(/\u00ad/g,'')};el.focus();
 if(event){const range=document.caretRangeFromPoint?.(event.clientX,event.clientY);if(range&&el.contains(range.commonAncestorContainer)){const sel=getSelection();sel.removeAllRanges();sel.addRange(range);}}
 el.onblur=()=>{if(quickEdit?.el===el)finishQuickEdit()};
}
function handleQuickPointer(e){
 const button=e.target.closest('[data-quick-action]');if(button&&!S.readOnly){e.preventDefault();e.stopPropagation();const id=button.closest('[data-quick-node]').dataset.quickNode,job=button.dataset.quickAction;finishQuickEdit();const n=page().nodes.find(n=>n.id===id);if(!n||n.editLocked)return true;
  if(job==='advanced'){tableEditor(n);return true;}const sel=S.quickCell?.node===id?S.quickCell:{r:n.table.cells.length-1,c:n.table.widths.length-1};change(()=>{n.table=C.tableAxis(n.table,job==='row'?'row':'col',(job==='row'?sel.r:sel.c)+1);C.initTable(n);n.w=n.table.widths.reduce((a,b)=>a+b,0);n.h=C.tableMetrics(n).total;});return true;
 }
 const grip=e.target.closest('[data-quick-col],[data-quick-row]');if(grip&&!S.readOnly){e.preventDefault();e.stopPropagation();finishQuickEdit();const id=grip.dataset.quickNode,n=page().nodes.find(n=>n.id===id);if(!n||n.locked||n.editLocked)return true;
  const shown=S.display.nodes.find(n=>n.id===id),axis=grip.hasAttribute('data-quick-col')?'col':'row',index=+(axis==='col'?grip.dataset.quickCol:grip.dataset.quickRow);
  const size=axis==='col'?shown.table.widths[index]:C.tableMetrics(shown).heights[index];
  startTableResize(e,n,shown,(base,dx,dy)=>tableTrackGeometry(n,base,axis,index,size+(axis==='col'?dx:dy)));return true;
 }
 if(e.target.closest('.quick-editing')){e.stopPropagation();return true;}
 const td=e.target.closest('[data-table-cell]');if(td){const [r,c]=td.dataset.tableCell.split(',').map(Number);S.quickCell={node:td.closest('[data-node]').dataset.node,r,c};}
 return false;
}

/* 0.7.3: row continuations, internal navigation and readable recent files. */
Object.assign(UI_ICONS,{
 relative:'<rect x="2" y="3" width="7" height="7" rx="1.5"/><rect x="15" y="14" width="7" height="7" rx="1.5"/><path d="M9 6h9v8m-3-3 3 3 3-3"/>',
 alignleft:'<path d="M4 5h16M4 10h10M4 15h16M4 20h10"/>',aligncenter:'<path d="M4 5h16M7 10h10M4 15h16M7 20h10"/>',alignright:'<path d="M4 5h16M10 10h10M4 15h16M10 20h10"/>',
 merge:'<rect x="3" y="5" width="18" height="14"/><path d="M3 12h6m-3-3 3 3-3 3m15-3h-6m3-3-3 3 3 3"/>',split:'<rect x="3" y="5" width="18" height="14"/><path d="M12 5v14M9 12H5m2-2-2 2 2 2m8-2h4m-2-2 2 2-2 2"/>',
 rowBefore:'<path d="M3 13h18v8H3zM8 5h8m-4-4v8"/>',rowAfter:'<path d="M3 3h18v8H3zM8 19h8m-4-4v8"/>',rowRemove:'<path d="M3 3h18v8H3zM8 19h8"/>',
 colBefore:'<path d="M13 3h8v18h-8zM5 8v8m-4-4h8"/>',colAfter:'<path d="M3 3h8v18H3zM19 8v8m-4-4h8"/>',colRemove:'<path d="M3 3h8v18H3zM15 12h8"/>',
 colWidth:'<path d="M5 3v18m14-18v18M8 12h8m-5-3-3 3 3 3m2-6 3 3-3 3"/>',rowHeight:'<path d="M3 5h18M3 19h18M12 8v8m-3-5 3-3 3 3m-6 2 3 3 3-3"/>',target:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 12h8m-4-4v8"/>'
});
function collapsedRows(pg=page()){S.collapsedRows||={};const rows=S.collapsedRows[pg.id]||(S.collapsedRows[pg.id]=new Set()),valid=new Set(pg.nodes.flatMap(n=>n.table?n.table.rowIds.filter(id=>rowControlEnabled(n,id)).map(id=>C.rowKey(n.id,id)):[]));for(const key of rows)if(!valid.has(key))rows.delete(key);return rows;}
function rowControlEnabled(n,row){return S.rowControls?.[C.rowKey(n.id,row)]??!!n.table.rowBehavior?.[row]?.collapsible;}
function saveReaderRows(){return dbPut('reader-rows:'+S.project.id,{controls:S.rowControls||{},collapsed:Object.fromEntries(Object.entries(S.collapsedRows||{}).map(([k,v])=>[k,[...v]]))});}
function setTableRowCollapse(table,row,enabled){
 const current=table.rowBehavior?.[row];
 table.rowBehavior||={};
 if(enabled||current?.control)table.rowBehavior[row]={...current,collapsible:enabled};
 else delete table.rowBehavior[row];
}
function setRowControl(id,row,enabled){const n=page().nodes.find(n=>n.id===id);if(!n?.table?.rowIds.includes(row))return;const key=C.rowKey(id,row);if(S.readOnly){S.rowControls={...S.rowControls,[key]:enabled};if(!enabled)collapsedRows().delete(key);render();saveReaderRows().catch(()=>{});}else change(()=>{delete S.rowControls[key];setTableRowCollapse(n.table,row,enabled);if(!enabled)collapsedRows().delete(key);});}
function toggleRow(id,row){const n=page().nodes.find(n=>n.id===id);if(!n||!rowControlEnabled(n,row))return;const key=C.rowKey(id,row);if(!S.readOnly)checkpoint();if(collapsedRows().has(key))collapsedRows().delete(key);else collapsedRows().add(key);render();if(S.readOnly)saveReaderRows().catch(()=>{});else changed();}
function rowBehaviorPanel(n){return `<p class="property-subtitle">${S.readOnly?'Настройки кнопок только для вашего просмотра.':'Включите кнопку у строки, чтобы скрывать её продолжение по связям.'}</p>`+n.table.rowIds.map((id,i)=>{const text=n.table.cells[i]?.filter(Boolean).map(c=>c.text).find(Boolean)||'Строка '+(i+1);return `<label class="behavior-option row-behavior-option"><span title="${esc(text)}">${i+1}. ${esc(text.slice(0,65))}</span><input type="checkbox" role="switch" data-row-node="${esc(n.id)}" data-row-behavior="${esc(id)}" aria-label="Сворачивание строки ${i+1}" ${rowControlEnabled(n,id)?'checked':''}></label>`;}).join('');}
function rowToggleMarkup(n){if(!n.table||S.folded.has(n.id)||!n.table.rowIds.some(row=>rowControlEnabled(n,row)))return '';const met=C.tableMetrics(n),rows=collapsedRows(),state=rows.size?(S.display?.rowCollapseState||C.rowCollapseState(page(),rows,collapsed())):{counts:new Map()};return n.table.rowIds.map((row,i)=>{if(!met.heights[i]||!rowControlEnabled(n,row))return '';const key=C.rowKey(n.id,row),folded=rows.has(key);return `<button type="button" class="collapse-row ${folded?'is-collapsed':''}" ${nodeControlAttributes(n,'row',row,`top:${met.centers[i]}px;`)} data-row-node="${esc(n.id)}" data-collapse-row="${esc(row)}" title="${nodeControlTitle(n,(folded?'Раскрыть':'Свернуть')+' продолжение строки '+(i+1))}" aria-expanded="${!folded}">${uiIcon(folded?'expand':'collapse')}${folded&&state.counts.get(key)?`<small>${state.counts.get(key)}</small>`:''}</button>`;}).join('');}
function internalSelectorHTML(prefix,m={}){const pid=m.target?.pageId||m.url?.split(',')[1]||page().id;return `<label class="field">Лист<select id="${prefix}-page">${S.project.pages.map(p=>`<option value="${esc(p.id)}" ${pid===p.id?'selected':''}>${esc(p.title)}</option>`).join('')}</select></label><label class="field">Цель<select id="${prefix}-node" aria-label="Цель внутренней ссылки"></select></label>`;}
function bindInternalSelector(prefix,m={}){const update=()=>{const pg=S.project.pages.find(p=>p.id===$('#'+prefix+'-page').value);$('#'+prefix+'-node').innerHTML='<option value="">Весь лист</option>'+pg.nodes.map(n=>`<option value="${esc(n.id)}" ${m.target?.nodeId===n.id?'selected':''}>${esc(n.title||typeLabels[n.type])}</option>`).join('');};$('#'+prefix+'-page').onchange=update;update();}
function internalSelection(prefix){const pageId=$('#'+prefix+'-page').value,nodeId=$('#'+prefix+'-node').value,pg=S.project.pages.find(p=>p.id===pageId),n=pg.nodes.find(n=>n.id===nodeId);return {id:C.uid('m'),kind:n?'node':'page',target:{pageId,...(n?{nodeId:n.id}:{})},title:n?.title||pg.title,...(!n?{url:'data:page/id,'+pageId}:{}),version:1};}
function jumpToNode(target){const hit=C.internalTarget(S.project,{kind:'node',target});if(!hit)return toast('Блок внутренней ссылки удалён или отсутствует');if(hit.node.type==='label'&&C.labelMemberIds(hit.page,hit.node.id).size)return openLabelScope(hit.page,hit.node);closeModal();closeFilePopover();switchPage(S.project.pages.indexOf(hit.page));focusNode(hit.node.id);const el=$(`#nodes [data-node="${CSS.escape(hit.node.id)}"]`);el?.classList.add('internal-target-flash');setTimeout(()=>el?.classList.remove('internal-target-flash'),3000);return hit;}
async function openRecentDocument(key){
 const openToken=++documentOpenVersion,record=recentDocuments.find(r=>r.key===key);
 if(record?.server)return openServerDocument({openToken});
 const draft=await dbGet('document:'+key),handle=await dbGet('handle:'+key);
 const options={name:record?.name||'',key,editableHTML:!!record?.editableHTML,browserURL:record?.browserURL||'',openToken};
 if(draft&&(record?.fileDirty||!handle))return activateDocument(draft,{...options,fileDirty:!!record?.fileDirty});
 if(handle){
  try{
   if(await handle.queryPermission({mode:'read'})!=='granted'&&await handle.requestPermission({mode:'read'})!=='granted')return;
   return await openDocumentFile(await handle.getFile(),handle,{key,openToken});
  }catch(error){
   if(!draft)throw error;
   toast('Исходный файл недоступен. Открыта последняя сохранённая копия.');
  }
 }
 if(draft)return activateDocument(draft,{...options,fileDirty:true});
 return openDocumentPicker();
}

/* 0.7.4: state marks, source removal and compact document commands. */
Object.assign(UI_ICONS,{pdf:'<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',group:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M10 6h7v8M6 10v7h8"/>',visibility:'<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',home:'<path d="m3 10 9-7 9 7v11H3zM9 21v-8h6v8"/>',closeProject:'<path d="M10 4H4v16h6m4-12 4 4-4 4m-5-4h12"/>',resizeWindow:'<path d="m9 21 12-12m-6 12 6-6"/>',download:'<path d="M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4"/>',data:'<path d="m8 5-5 7 5 7m8-14 5 7-5 7m-5-15-2 16"/>',rename:'<path d="m16 3 5 5-12 12H4v-5zM13 6l5 5"/>'});
function nodeStateIcons(n,print=false){if(print||n._ghost||!S.visibility.status)return '';const marks=[],labels=[];if(n.editLocked&&S.visibility.protection){labels.push('Защита от правки');marks.push(`<span class="protection-badge" aria-hidden="true" title="Защита от ручной правки">${uiIcon('protection')}</span>`);}if(n.locked&&S.visibility.lock){labels.push('Фиксация координат');marks.push(`<span class="node-lock" aria-hidden="true" title="Фиксация координат">${uiIcon('lock')}</span>`);}if(n.relativeLock&&S.visibility.relative){labels.push('Перенос продолжения');marks.push(`<span class="relative-badge" aria-hidden="true" title="Последующие блоки перемещаются вместе с этим блоком">${uiIcon('relative')}</span>`);}return marks.length?`<button type="button" class="node-state-icons status-capsule" ${nodeControlAttributes(n,'status')} data-node-status="${esc(n.id)}" aria-controls="node-status-popover" aria-expanded="false" aria-label="Статусы: ${esc(n.title)} · ${labels.join(', ')}" title="${nodeControlTitle(n,labels.join(' · ')+'. Нажмите для подробностей')}">${marks.join('')}</button>`:'';}
function visibilityPopover(){const el=$('#mode-popover');el.hidden=false;el.className='mode-popover visibility-popover';el.innerHTML=`<h3>${uiIcon('visibility')}Видимость</h3>${`<label class="mode-option"><input id="visibility-status" type="checkbox" ${S.visibility.status?'checked':''}><span><strong>Значки состояния блока</strong><small>Показать или скрыть всю полоску значков</small></span></label><div class="visibility-details"><label class="mode-option"><input id="visibility-lock" type="checkbox" ${S.visibility.lock?'checked':''} ${!S.visibility.status?'disabled':''}><span>Фиксация блока</span></label><label class="mode-option"><input id="visibility-relative" type="checkbox" ${S.visibility.relative?'checked':''} ${!S.visibility.status?'disabled':''}><span>Относительное положение</span></label><label class="mode-option"><input id="visibility-protection" type="checkbox" ${S.visibility.protection?'checked':''} ${!S.visibility.status?'disabled':''}><span>Защита от правки</span></label></div>`}<label class="mode-option"><input id="visibility-sources" type="checkbox" ${S.visibility.sources!==false?'checked':''}><span>Плашки источников</span></label><label class="mode-option"><input id="visibility-blockNumbers" type="checkbox" ${S.visibility.blockNumbers?'checked':''}><span>Номера блоков</span></label><label class="mode-option"><input id="visibility-icons" type="checkbox" ${S.visibility.icons?'checked':''}><span><strong>Иконки внутри блоков</strong><small>Рисунки и значки, добавленные к блоку</small></span></label>`;}
async function closeProject(){
 const doc=DOC,version=documentOpenVersion;
 stopMoveCommand();cancelCanvasGesture();commitActiveEditors();
 if(S.dirty&&!S.readOnly)await save();
 if(S.readOnly)await saveReaderRows().catch(()=>{});
 if(DOC!==doc||version!==documentOpenVersion)return;
 closePopover();stopPlacement();resetConnectionCommand();
 S.selected.clear();S.selectedEdges.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.selectedDrawings?.clear();S.selectedBuses?.clear();
 await home();
 if(S.home&&DOC===doc)toast('Проект закрыт. Последняя правка сохранена в браузере; HTML обновляется командой «Сохранить».',6500);
}
function menuCommand(id,icon,title,description){return `<button class="document-command" data-action="${id}" title="${esc(description)}" aria-label="${esc(title)}"><span class="document-command-icon">${uiIcon(icon)}</span><span><strong>${esc(title)}</strong></span></button>`;}
function positionDialog(dialog,left,top){
 const margin=8;
 dialog.classList.add('modal-floating');
 const {width,height}=dialog.getBoundingClientRect(),scale=Number(getComputedStyle(dialog).zoom)||1;
 dialog.style.left=Math.max(margin,Math.min(innerWidth-width-margin,left))/scale+'px';
 dialog.style.top=Math.max(margin,Math.min(innerHeight-height-margin,top))/scale+'px';
}
function makeDialogResizable(dialog,key,previousKey){
 const header=$('.modal-head',dialog);
 const grip=document.createElement('button');
 grip.type='button';grip.className='dialog-size-grip';
 grip.setAttribute('aria-label','Изменить размер окна');grip.title='Потяните, чтобы изменить размер окна';
 grip.innerHTML=uiIcon('resizeWindow');dialog.append(grip);
 const canMove=()=>dialog.isConnected&&!dialog.closest('.table-fullscreen');
 const resize=(w,h)=>{
  dialog.classList.add('modal-user-sized');
  const scale=Number(getComputedStyle(dialog).zoom)||1;
  dialog.style.width=Math.max(Math.min(360,innerWidth-16),Math.min(innerWidth-16,w))/scale+'px';
  dialog.style.height=Math.max(Math.min(220,innerHeight-16),Math.min(innerHeight-16,h))/scale+'px';
 };
 const scope=key.startsWith('["material-preview",')?JSON.parse(key):null;
 const owner=scope&&findMaterial(scope[2]),viewer=owner&&S.readOnly;
 const preference='pipeline-studio:dialog-size:'+key+(viewer?':viewer':'');
 let saved=S.dialogSizes[preference]||S.dialogSizes[key]||S.dialogSizes[previousKey];
 try{saved=JSON.parse(localStorage.getItem(preference))||saved;}catch{}
 const fromFile=C.previewSize(owner);
 if(fromFile&&!viewer)saved=fromFile;
 if(viewer&&!saved)saved=fromFile;
 if(Number.isFinite(saved?.w)&&Number.isFinite(saved?.h))resize(saved.w,saved.h);
 const store=()=>{
  if(!key||!canMove())return;
  const {width:w,height:h}=dialog.getBoundingClientRect();
  const size={w,h};S.dialogSizes[preference]=size;
  if(owner&&!S.readOnly&&findMaterial(owner.id)===owner&&(owner.previewSize?.w!==w||owner.previewSize?.h!==h)){owner.previewSize=size;changed();}
  try{localStorage.setItem(preference,JSON.stringify(size));}
  catch{dbPut('dialog-sizes-v074',S.dialogSizes).catch(()=>{});}
 };
 const dragDialog=(handle,event,move,end)=>{
  const {pointerId,clientX,clientY}=event;
  const box=dialog.getBoundingClientRect(),listeners=new AbortController(),options={signal:listeners.signal};
  event.preventDefault();
  dialog.classList.add('modal-dragging');
  handle.setPointerCapture(pointerId);
  handle.addEventListener('pointermove',e=>{
   if(e.pointerId===pointerId&&canMove())move(box,e.clientX-clientX,e.clientY-clientY);
  },options);
  const finish=e=>{
   if(e.pointerId!==pointerId)return;
   listeners.abort();
   if(e.type==='pointerup'&&canMove()&&(e.clientX!==clientX||e.clientY!==clientY))move(box,e.clientX-clientX,e.clientY-clientY);
   dialog.classList.remove('modal-dragging');
   end?.();
  };
  for(const name of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(name,finish,options);
 };
 header.addEventListener('pointerdown',e=>{
  if(e.button!==0||!canMove()||e.target.closest('button,a,input,select,textarea'))return;
  dragDialog(header,e,(box,dx,dy)=>positionDialog(dialog,box.left+dx,box.top+dy));
 });
 grip.addEventListener('pointerdown',e=>{
  if(e.button!==0||!canMove())return;
  dragDialog(grip,e,(box,dx,dy)=>{
   resize(box.width+dx,box.height+dy);positionDialog(dialog,box.left,box.top);
  },store);
 });
 grip.addEventListener('keydown',e=>{
  const delta={ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,-20],ArrowDown:[0,20]}[e.key];
  if(!delta||!canMove())return;
  e.preventDefault();e.stopPropagation();
  const box=dialog.getBoundingClientRect();
  resize(box.width+delta[0],box.height+delta[1]);positionDialog(dialog,box.left,box.top);store();
 });
}
function requestMaterialRemoval(id,attachNodeId=null,view={}){if(S.readOnly)return;const m=findMaterial(id);if(!m)return;const image=S.project.pages.flatMap(p=>p.nodes).some(n=>n.imageMaterial===id||n.icons?.some(ic=>ic.material===id));if(image)return toast('Сначала замените или удалите изображение, использующее этот источник.');const uses=usage(id).length;confirmDialog('Удалить источник?',`«${m.title}»${uses?' используется в '+uses+' блоках. Привязки будут убраны, текст ссылок останется.':'.'} Файлы на диске сохраняются. Ctrl+Z отменяет удаление.`,()=>{change(()=>S.project=C.removeMaterial(S.project,id));for(const key of [id,id+':preview']){if(DOC.urls.has(key))URL.revokeObjectURL(DOC.urls.get(key));DOC.urls.delete(key);}S.materialChecks.delete(id);registry(attachNodeId,view);});$('#yes-confirm').textContent='Удалить';$('#yes-confirm').classList.add('danger');}


/* 0.7.5: relation roles, selection and drawing properties in the inspector. */
Object.assign(UI_ICONS,{comment:'<path d="M3 4h18v13H9l-6 4z"/><path d="M7 8h10M7 12h7"/>',marquee:'<path stroke-dasharray="3 3" d="M3 3h18v18H3z"/><path d="m9 8 2 9 2-4 4-2z"/>',protection:'<path d="m12 2 8 3v6c0 5-8 11-8 11S4 16 4 11V5zM8 11l3 3 5-6"/>'});
S.selectedDrawings=new Set();S.selectedBuses=new Set();S.selectionCategory='all';
const drawingTools=new Set(['pen','line','arrow','rect','ellipse']);
function selectionV075(){const p=page();return {node:[...S.selected].filter(id=>p.nodes.some(x=>x.id===id)),edge:[...new Set([...S.selectedEdges,...(S.selectedEdge?[S.selectedEdge]:[])])].filter(id=>p.edges.some(x=>x.id===id)),bus:[...new Set([...(S.selectedBuses||[]),...(S.selectedBus?[S.selectedBus]:[])])].filter(id=>p.buses.some(x=>x.id===id)),drawing:[...new Set([...S.selectedDrawings,...(S.selectedDrawing?[S.selectedDrawing]:[])])].filter(id=>p.drawings.some(x=>x.id===id))};}
function selectedObject(){return S.selectedBus?page().buses.find(x=>x.id===S.selectedBus):S.selectedEdge?page().edges.find(x=>x.id===S.selectedEdge):S.selectedDrawing?page().drawings.find(x=>x.id===S.selectedDrawing):selected();}
function protectedTarget(target){const n=target.closest('[data-node]'),ed=target.closest('[data-edge],[data-segment-edge],[data-route-edge]'),bs=target.closest('[data-bus],[data-bus-handle]'),ink=target.closest('[data-drawing]');return n?page().nodes.find(x=>x.id===n.dataset.node):ed?page().edges.find(x=>x.id===(ed.dataset.edge||ed.dataset.segmentEdge||ed.dataset.routeEdge)):bs?page().buses.find(x=>x.id===(bs.dataset.bus||bs.dataset.busHandle)):ink?page().drawings.find(x=>x.id===ink.dataset.drawing):null;}
function bulkInspector(sel){const panel=$('#inspector'),p=page(),types=[...new Set(sel.node.map(id=>p.nodes.find(n=>n.id===id).type))],cats=[...types,...['edge','bus','drawing'].filter(k=>sel[k].length)];if(S.selectionCategory!=='all'&&!cats.includes(S.selectionCategory))S.selectionCategory='all';const cat=S.selectionCategory,all=cat==='all',node=all||types.includes(cat),edge=all||cat==='edge',draw=all||cat==='drawing';const input=(title,key,type='checkbox',options=null)=>`<label class="field bulk-field">${title}${options?`<select data-bulk-key="${key}" aria-label="${title}"><option value="">Не менять</option>${options.map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select>`:type==='checkbox'?`<select data-bulk-key="${key}" aria-label="${title}"><option value="">Не менять</option><option value="true">Включить</option><option value="false">Выключить</option></select>`:`<input data-bulk-key="${key}" type="${type}" aria-label="${title}" ${type==='color'?'value="#96a3ba"':''}>`}</label>`;
 panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('marquee')}</span><div><small>МНОЖЕСТВЕННЫЙ ВЫБОР</small><strong>${Object.values(sel).reduce((a,b)=>a+b.length,0)} элементов</strong></div></header><p class="property-subtitle">${sel.node.length} блоков · ${sel.edge.length} связей · ${sel.drawing.length} рисунков</p><label class="field">Применить к<select id="selection-category"><option value="all">Всё выделение</option>${cats.map(k=>`<option value="${k}" ${cat===k?'selected':''}>${esc(typeLabels[k]||({edge:'Связи',bus:'Гребёнки',drawing:'Рисунки'})[k])}</option>`).join('')}</select></label>`+(S.readOnly?'<p class="property-subtitle">Режим просмотра</p>':section('bulk-common','Общие свойства',input('Защита от правки','editLocked')+input('Цвет контура','color','color'),true,'settings')+(node?section('bulk-nodes','Блоки',input('Заливка','fill','color')+input('Шрифт, px','fontSize','number')+input('Относительное положение','relativeLock')+input('Сворачивание','collapsible')+input('Фиксация положения','locked'),true,'block'):'')+(!all&&cat==='table'?section('bulk-tables','Таблицы',input('Авторазмер','tableAutoSize')+input('Перенос слов','tableWordWrap','text',[['words','Целые слова'],['hyphenate','Русские переносы']]),true,'table'):'')+(!all&&cat==='decision'?section('bulk-decisions','Условия',input('Симметрия выходов','branchSymmetry')+input('Интервал, px','branchGap','number')+input('Авторазмер','autoSize'),true,'decision'):'')+(!all&&cat==='bus'?section('bulk-buses','Гребёнки',input('Симметрия','symmetry')+input('Интервал, px','alignGap','number'),true,'bus'):'')+(edge?section('bulk-edges','Связи',input('Стрелка в начале','arrowStart')+input('Стрелка в конце','arrow')+input('Пунктир','dashed')+input('Родитель','parentRole','text',[['source','Источник'],['target','Приёмник'],['none','Без родства']]),true,'arrow'):'')+(draw?section('bulk-drawings','Рисунки',input('Толщина, px','width','number'),true,'pen'):'')+(sel.edge.length>1?command('combine-auto','bus','Объединить выбранные связи в гребёнку','Создать гребёнку','property-wide'):'')+command('delete','trash','Удалить выделенные элементы; защищённые сохраняются','Удалить выделение','property-wide danger'));watchSections();}
function drawingInspector(st=null){const panel=$('#inspector'),tool=st?.type||S.tool;panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon(tool)}</span><div><small>${st?'СВОЙСТВА РИСУНКА':'ИНСТРУМЕНТ РИСОВАНИЯ'}</small><strong>${esc(({pen:'Карандаш',line:'Линия',arrow:'Стрелка',rect:'Прямоугольник',ellipse:'Эллипс'})[tool]||tool)}</strong></div></header>`+(S.readOnly?'<p class="property-subtitle">Режим просмотра</p>':section('drawing-style','Оформление',`<div class="grid2">${field('Цвет',st?'stroke-color':'draw-color',st?.color||S.drawColor,'color')}${field('Толщина, px',st?'stroke-width':'draw-width',st?.width||S.drawWidth,'number')}</div>`+(st?`<p class="property-subtitle">${st.anchor?'Рисунок следует за блоком':'Свободный рисунок'}</p>`:behaviorOption('draw-anchor','Привязать к выбранному блоку',S.anchorDrawing,'Рисунок перемещается и сворачивается вместе с блоком')+`<p class="property-subtitle">${selected()?esc(selected().title.slice(0,70)):'Выберите блок перед включением привязки'}</p>`),true,'pen')+(st?section('protection','Защита',behaviorOption('element-protected','Защитить от правки',st.editLocked,'Запрещает случайное удаление и изменение свойств'),true,'protection')+command('delete','trash','Удалить рисунок','Удалить','property-wide danger'):''));watchSections();}
function v076RenderInspector(){const panel=$('#inspector');if(!panel||!S.project)return;const sel=selectionV075(),count=Object.values(sel).reduce((a,b)=>a+b.length,0);if(count>1){bulkInspector(sel);return;}if(S.selectedDrawing){drawingInspector(page().drawings.find(x=>x.id===S.selectedDrawing));}else if(drawingTools.has(S.tool)){drawingInspector();return;}else{v074RenderInspector();const n=selected(),edge=S.selectedEdge&&page().edges.find(x=>x.id===S.selectedEdge);if(!S.readOnly&&edge){$('#edge-flow')?.closest('label')?.remove();const src=page().nodes.find(n=>n.id===edge.source),dst=page().nodes.find(n=>n.id===edge.target),comment=src.type==='comment'||dst.type==='comment';panel.insertAdjacentHTML('beforeend',section('relationship','Родство блоков',comment?'<p class="property-subtitle">Комментарий всегда дочерний для подключённого блока. Направление стрелки на родство не влияет.</p>':`<label class="field">Родитель<select id="edge-parent-role"><option value="source" ${C.edgeRelationship(page(),edge)?.parent===edge.source?'selected':''}>Источник — ${esc(src.title.slice(0,50))}</option><option value="target" ${C.edgeRelationship(page(),edge)?.parent===edge.target?'selected':''}>Приёмник — ${esc(dst.title.slice(0,50))}</option><option value="none" ${!C.edgeRelationship(page(),edge)?'selected':''}>Без родства</option></select></label><p class="property-subtitle">Дочерний блок следует за родителем при переносе и сворачивании цепочки. Стрелки задаются отдельно.</p>`,true,'relative'));}if(n?.type==='decision'&&!S.readOnly)panel.insertAdjacentHTML('beforeend',section('branch-symmetry','Выходы условия',behaviorOption('node-branch-symmetry','Симметрия выходов',n.branchSymmetry,'Равные интервалы и общая линия подключённых портов')+field('Интервал, px','node-branch-gap',n.branchGap||64,'number'),true,'decision'));if(n?.type==='comment')panel.insertAdjacentHTML('beforeend','<p class="property-subtitle comment-help">Комментарий автоматически следует за блоком, с которым связан.</p>');if(!S.readOnly&&selectedObject())panel.insertAdjacentHTML('beforeend',section('protection','Защита',behaviorOption('element-protected','Защитить от правки',selectedObject().editLocked,'Запрещает ручной перенос, изменение текста, оформление и удаление. Снимите защиту здесь.'),true,'protection'));watchSections();}
 if(selectedObject()?.editLocked&&!S.readOnly)for(const el of $$('input,textarea,select,button',panel))if(el.id!=='element-protected'&&!el.matches('[data-open-material],[data-node-material],[data-material-action],[data-action="duplicate"]'))el.disabled=true;}
function v076RenderTools(){v074RenderTools();const rail=$('#tools');if(!rail)return;const add=(t,title,after)=>{const b=document.createElement('button');b.dataset.tool=t;b.title=title;b.setAttribute('aria-label',title);b.className=S.tool===t?'active':'';b.innerHTML=uiIcon(t);rail.querySelector(`[data-tool="${after}"]`)?.after(b);};add('marquee','Выделение рамкой (M) · слева направо — внутри, справа налево — пересечение','select');if(!S.readOnly)add('comment','Добавить комментарий','block');}
async function v076SetTool(t){if(t==='marquee'){stopPlacement();S.tool=t;S.pendingPort=null;renderTools();renderInspector();$('#stage').style.cursor='crosshair';return;}if(S.readOnly&&!['select','pan'].includes(t))return;if(t==='comment'){const n=makeNode('note',0,0);n.type='comment';n.title='Комментарий';n.fill='#fff9dd';n.relativeLock=true;startPlacement(n);renderInspector();return;}if(drawingTools.has(t)){S.selectedDrawing=null;S.selectedDrawings.clear();S.selectedEdges.clear();S.selectedEdge=S.selectedBus=null;}await v074SetTool(t);if(drawingTools.has(t)&&visibleInspectorPanels().includes('properties')){S.inspectorTab='properties';S.rightHidden=false;applyPanelState();renderInspector();}}
function v076OnChange(e){const el=e.target,id=el.id,obj=selectedObject();if(id==='selection-category'){S.selectionCategory=el.value;renderInspector();return;}if(S.readOnly&&!id.startsWith('visibility-')&&!id.startsWith('layout-')&&!el.matches('[data-row-behavior]'))return;if(el.dataset.bulkKey){if(el.value==='')return;const key=el.dataset.bulkKey;let value=['true','false'].includes(el.value)?el.value==='true':el.type==='number'?Number(el.value):el.value;if(el.type==='number'){if(!Number.isFinite(value)||value<1)return;value=Math.min(6000,value);}const sel=selectionV075();change(()=>S.project.pages[S.pageIndex]=C.bulkPatch(page(),sel,{[key]:value},S.selectionCategory));return;}if(id==='element-protected'&&obj){change(()=>obj.editLocked=el.checked);return;}if(obj?.editLocked&&!id.startsWith('visibility-')&&!id.startsWith('layout-'))return;if(['draw-color','draw-width','draw-anchor'].includes(id)){if(id==='draw-color')S.drawColor=el.value;else if(id==='draw-width')S.drawWidth=Math.max(1,Math.min(30,Number(el.value)||3));else S.anchorDrawing=el.checked;return;}if(id==='edge-parent-role'&&S.selectedEdge){change(()=>{obj.parentRole=el.value;obj.flow=el.value!=='none';});return;}if(['node-branch-symmetry','node-branch-gap'].includes(id)&&selected()){change(()=>{if(id==='node-branch-symmetry'){const nodeId=selected().id;if(!el.checked)S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);page().nodes.find(n=>n.id===nodeId).branchSymmetry=el.checked;}else selected().branchGap=Math.max(16,Math.min(600,Number(el.value)||64));});return;}if(id==='bus-auto-align'&&S.selectedBus){change(()=>{if(!el.checked)S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);const b=page().buses.find(x=>x.id===S.selectedBus);b.symmetry=b.autoAlign=el.checked;});return;}return v074OnChange(e);}
function busAtTarget(target){const direct=target.closest('[data-bus],[data-bus-handle]');const id=direct?.dataset.bus||direct?.dataset.busHandle||page().edges.find(e=>e.id===target.closest('[data-edge]')?.dataset.edge)?.bus;return page().buses.find(b=>b.id===id);}
function selectComb(bus,add=false){const before=selectionV075();if(!add){S.selected.clear();S.selectedEdges.clear();S.selectedDrawings.clear();S.selectedBuses.clear();}else{S.selectedBuses=new Set(before.bus);if(S.selectedEdge)S.selectedEdges.add(S.selectedEdge);if(S.selectedDrawing)S.selectedDrawings.add(S.selectedDrawing);}
 if(add&&S.selectedBuses.has(bus.id))S.selectedBuses.delete(bus.id);else S.selectedBuses.add(bus.id);for(const e of page().edges)if(e.bus===bus.id)S.selectedEdges.delete(e.id);S.selectedBus=S.selectedBuses.size===1?[...S.selectedBuses][0]:null;S.selectedEdge=S.selectedEdges.size===1?[...S.selectedEdges][0]:null;S.selectedDrawing=S.selectedDrawings.size===1?[...S.selectedDrawings][0]:null;S.selectedSegment=null;S.selectionCategory='all';renderScene();renderInspector();}
function selectConnection(edge,add=false){const before=selectionV075();if(!add){S.selected.clear();S.selectedEdges.clear();S.selectedDrawings.clear();S.selectedBuses.clear();}else{S.selectedBuses=new Set(before.bus);S.selectedEdges=new Set(before.edge);S.selectedDrawings=new Set(before.drawing);}if(add&&S.selectedEdges.has(edge.id))S.selectedEdges.delete(edge.id);else S.selectedEdges.add(edge.id);S.selectedBus=S.selectedBuses.size===1?[...S.selectedBuses][0]:null;S.selectedEdge=S.selectedEdges.size===1?[...S.selectedEdges][0]:null;S.selectedDrawing=S.selectedDrawings.size===1?[...S.selectedDrawings][0]:null;S.selectedSegment=null;renderScene();renderInspector();}
function v076OnPointerDown(e){if(S.home)return;if(e.button!==0||S.space||S.tool==='pan')return v074OnPointerDown(e);const bus=busAtTarget(e.target);if(bus&&S.tool==='select'&&!e.target.closest('[data-bus-handle]')){e.preventDefault();selectComb(bus,e.shiftKey||e.ctrlKey||e.metaKey);return;}const hit=e.target.closest('[data-edge]');if(hit&&S.tool==='select'){const edge=page().edges.find(x=>x.id===hit.dataset.edge);if(edge){e.preventDefault();selectConnection(edge,e.shiftKey||e.ctrlKey||e.metaKey);return;}}if(S.tool!=='marquee')S.selectedBuses.clear();const obj=protectedTarget(e.target);if(S.tool!=='marquee'&&obj?.editLocked&&!e.target.closest('button,a,[data-open-material]')){e.preventDefault();S.selected.clear();S.selectedEdges.clear();S.selectedDrawings.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;if(page().nodes.includes(obj))S.selected.add(obj.id);else if(page().edges.includes(obj))S.selectedEdges.add(S.selectedEdge=obj.id);else if(page().buses.includes(obj))S.selectedBus=obj.id;else S.selectedDrawings.add(S.selectedDrawing=obj.id);renderScene();renderInspector();return;}
 const node=e.target.closest('[data-node]');
 if(S.tool==='marquee'&&node&&S.selected.has(node.dataset.node)&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey)return v074OnPointerDown(e,true);
 const blank=!e.target.closest('[data-node],[data-edge],[data-bus],[data-drawing],button,a,[data-port]');
 if(S.tool==='marquee'||(blank&&S.tool==='select'&&e.shiftKey))return startSelectionBox(e,e.shiftKey||e.ctrlKey||e.metaKey);
 if(!drawingTools.has(S.tool)){S.selectedDrawings.clear();}return v074OnPointerDown(e);}
function startSelectionBox(e,add){
  e.preventDefault();closePopover();
  const start=worldPoint(e),before=add?selectionV075():null,box=document.createElement('div');
  box.className='selection-box';box.style.pointerEvents='none';$('#world').append(box);
  startDrag(e,event=>{
   const point=worldPoint(event);
   Object.assign(box.style,{left:Math.min(start.x,point.x)+'px',top:Math.min(start.y,point.y)+'px',width:Math.abs(point.x-start.x)+'px',height:Math.abs(point.y-start.y)+'px'});
   box.classList.toggle('intersecting',point.x<start.x);
  },event=>{
   box.remove();if(event.type!=='pointerup')return;
   const point=worldPoint(event),hit=C.rectangleHits(S.display,page(),{x:Math.min(start.x,point.x),y:Math.min(start.y,point.y),w:Math.abs(point.x-start.x),h:Math.abs(point.y-start.y)},point.x>=start.x);
   S.selected=new Set([...(add?before.node:[]),...hit.nodes]);S.selectedEdges=new Set([...(add?before.edge:[]),...hit.edges]);
   S.selectedDrawings=new Set([...(add?before.drawing:[]),...hit.drawings]);S.selectedBuses=new Set([...(add?before.bus:[]),...hit.buses]);
   S.selectedEdge=S.selectedEdges.size===1?[...S.selectedEdges][0]:null;S.selectedDrawing=S.selectedDrawings.size===1?[...S.selectedDrawings][0]:null;
   S.selectedBus=S.selectedBuses.size===1?[...S.selectedBuses][0]:null;S.selectionCategory='all';render();
  });
}
function v078OnDoubleClick(e){const bus=busAtTarget(e.target);if(bus){e.preventDefault();selectComb(bus);return;}if(protectedTarget(e.target)?.editLocked)return;return v074OnDoubleClick(e);}
function v076OnKey(e){if(!S.project||S.home)return v074OnKey(e);if(!currentModal&&!e.target.closest?.('input,textarea,select,[contenteditable=true]')){if((e.code==='KeyM'||e.key.toLowerCase()==='m')&&!e.ctrlKey&&!e.metaKey){e.preventDefault();setTool('marquee');return;}if(selectedObject()?.editLocked&&['Delete','Backspace','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){e.preventDefault();return;}if(['Delete','Backspace'].includes(e.key)&&!S.selectedSegment&&Object.values(selectionV075()).reduce((a,b)=>a+b.length,0)>1){e.preventDefault();action('delete');return;}}return v074OnKey(e);}
function deleteSelectionV075(){const sel=selectionV075();const result=C.deleteSelection(page(),sel);if(result===page())return toast('Выделение защищено от правки');change(()=>{S.project.pages[S.pageIndex]=result;S.selected.clear();S.selectedEdges.clear();S.selectedDrawings.clear();S.selectedBuses.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=null;});}
async function v076Action(a){if(a.startsWith('combine-')&&[...S.selectedEdges].some(id=>{const e=page().edges.find(e=>e.id===id);return e?.editLocked||page().buses.find(b=>b.id===e?.bus)?.editLocked}))return toast('Снимите защиту со связей перед объединением');if(a==='draw-settings'){closeModal();return setTool('pen');}if(a==='delete'&&!S.readOnly){if(S.selectedSegment){if(selectedObject()?.editLocked)return;return v074Action(a);}return deleteSelectionV075();}const edits=new Set(['bold','italic','auto-height','edit-text','table-edit','emoji-text','icon-upload','remove-icon','move-icons','attach','route-clear','route-add','align-connection','bus-add-branch','bus-add-existing','bus-uncombine','dissolve-bus','enable-collapse','lock','unlock','combine-auto','combine-out','combine-in','duplicate']);if(selectedObject()?.editLocked&&edits.has(a)&&a!=='duplicate')return toast('Элемент защищён от правки');return v074Action(a);}
function isClosedDrawing(s){return s.type==='rect'||s.type==='ellipse';}
function drawingBounds(points){
 const a=points[0],b=points.at(-1),x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
 return {x,y,w:Math.abs(b.x-a.x),h:Math.abs(b.y-a.y)};
}
function drawingCorners({x,y,w,h}){return [{x,y},{x:x+w,y:y+h}];}
function moveDrawingPoints(points,dx,dy){return points.map(p=>({x:p.x+dx,y:p.y+dy}));}
function selectDrawing(stroke,add=false){
 const chosen=selectionV075().drawing;
 if(add){
  S.selectedDrawings=new Set(chosen);
  if(S.selectedDrawings.has(stroke.id))S.selectedDrawings.delete(stroke.id);else S.selectedDrawings.add(stroke.id);
 }else{
  S.selected.clear();S.selectedEdges.clear();S.selectedBuses.clear();S.selectedEdge=S.selectedBus=S.selectedSegment=null;
  S.selectedDrawings=new Set(chosen.includes(stroke.id)?chosen:[stroke.id]);
 }
 S.selectedDrawing=S.selectedDrawings.size===1?[...S.selectedDrawings][0]:null;
 renderScene();renderInspector();
}
function startDrawingDrag(e,stroke,corner){
 if(S.readOnly||stroke.editLocked)return;
 const origin=worldPoint(e),items=corner?[stroke]:page().drawings.filter(s=>S.selectedDrawings.has(s.id)&&!s.editLocked);
 const original=new Map(items.map(s=>[s.id,s.points])),box=corner?drawingBounds(stroke.points):null;
 let preview;
 startDrag(e,ev=>{
  const p=worldPoint(ev),dx=p.x-origin.x,dy=p.y-origin.y;
  if(!preview&&Math.hypot(dx,dy)*S.view.z<3)return;
  preview=new Map();
  if(box){
   const left=corner.includes('w')?Math.min(box.x+dx,box.x+box.w-4):box.x;
   const top=corner.includes('n')?Math.min(box.y+dy,box.y+box.h-4):box.y;
   const right=corner.includes('e')?Math.max(box.x+4,box.x+box.w+dx):box.x+box.w;
   const bottom=corner.includes('s')?Math.max(box.y+4,box.y+box.h+dy):box.y+box.h;
   preview.set(stroke.id,[{x:left,y:top},{x:right,y:bottom}]);
  }else for(const [id,points] of original)preview.set(id,moveDrawingPoints(points,dx,dy));
  renderInk(preview);
 },ev=>{
  if(!preview)return;
  if(ev.type==='pointercancel')return renderInk();
  change(()=>{for(const s of items)if(!s.editLocked&&page().drawings.includes(s))s.points=preview.get(s.id);});
 });
}
function renderInk(overrides){
 v074RenderInk(overrides);const root=$('#ink');$('#drawing-handles',root)?.remove();
 for(const el of $$('[data-drawing]',root))el.classList.toggle('drawing-selected',S.selectedDrawings.has(el.dataset.drawing)||S.selectedDrawing===el.dataset.drawing);
 const stroke=page().drawings.find(s=>s.id===S.selectedDrawing);
 if(!stroke||!isClosedDrawing(stroke)||stroke.editLocked||S.readOnly||!$(`[data-drawing="${CSS.escape(stroke.id)}"]`,root))return;
 const host=stroke.anchor&&S.display.nodes.find(n=>n.id===stroke.anchor);
 if(stroke.anchor&&!host)return;
 const {x,y,w,h}=drawingBounds(overrides?.get(stroke.id)||stroke.points),left=x+(host?.x||0),top=y+(host?.y||0),size=9/S.view.z;
 const handles=[['nw',left,top],['ne',left+w,top],['sw',left,top+h],['se',left+w,top+h]];
 root.insertAdjacentHTML('beforeend',`<g id="drawing-handles">${handles.map(([side,a,b])=>`<rect class="drawing-handle" data-drawing-resize="${side}" data-drawing="${esc(stroke.id)}" x="${a-size/2}" y="${b-size/2}" width="${size}" height="${size}" style="cursor:${side}-resize"><title>Изменить размер фигуры</title></rect>`).join('')}</g>`);
}

/* 0.7.7: cell properties, themes, property painter and connection groups. */
Object.assign(UI_ICONS,{painter:'<path d="M4 3h12v7H4zM16 6h4v8h-9v7M4 5H2v3h2"/>',symmetry:'<path d="M12 2v20M8 5H3v5h5zM16 5h5v5h-5zM8 14H3v5h5zM16 14h5v5h-5z"/>'});
S.propertyPainter={mode:'style',locks:false,source:null};
function selectedConnectionIds(){const sel=selectionV075(),buses=new Set(sel.bus);return [...new Set([...sel.edge,...page().edges.filter(e=>buses.has(e.bus)).map(e=>e.id)])];}
function activeCell(){const q=S.quickCell,n=q&&page().nodes.find(n=>n.id===q.node);if(!q||!n?.table||!S.selected.has(n.id)||S.selected.size!==1||S.selectedEdge||S.selectedBus)return null;
 for(let r=0;r<=q.r;r++)for(let c=0;c<=q.c;c++){const cell=n.table.cells[r]?.[c];if(cell&&r+(cell.rowspan||1)>q.r&&c+(cell.colspan||1)>q.c)return {n,cell,r,c};}return null;}
function presetHTML(editor=false){return `<div class="style-presets" aria-label="Готовые стили">${C.THEMES.map(t=>`<button type="button" ${editor?'data-editor-preset':'data-style-preset'}="${t.id}" title="${t.title}" aria-label="Стиль ${t.title}" style="--preset-fill:${t.fill};--preset-stroke:${t.stroke};--preset-text:${t.color}"><span>Аа</span></button>`).join('')}</div>`;}
function v078RenderInspector(){
 const panel=$('#inspector');if(!panel||!S.project)return;
 if(S.tool==='painter'&&!S.readOnly){panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('painter')}</span><div><small>КОПИРОВАНИЕ СВОЙСТВ</small><strong>Взять и применить</strong></div></header><p class="property-subtitle">${S.propertyPainter.source?'Источник выбран. Нажмите на цель; можно применять многократно.':'Нажмите на ячейку, блок или связь, чтобы взять свойства.'}</p><label class="field">Что переносить<select id="painter-mode"><option value="fill" ${S.propertyPainter.mode==='fill'?'selected':''}>Только заливка</option><option value="style" ${S.propertyPainter.mode==='style'?'selected':''}>Оформление</option><option value="behavior" ${S.propertyPainter.mode==='behavior'?'selected':''}>Поведения</option></select></label>${S.propertyPainter.mode==='behavior'?behaviorOption('painter-locks','Включая фиксацию и защиту',S.propertyPainter.locks,'Переносить также ограничения ручного редактирования'):''}<div class="property-actions"><button data-painter-reset>Другой источник</button><button data-painter-exit>Завершить · Esc</button></div>`;return;}
 const q=activeCell();
 if(q&&!S.readOnly){const c=q.cell,shown=S.display?.nodes.find(n=>n.id===q.n.id)||q.n;panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('table')}</span><div><small>ЯЧЕЙКА ТАБЛИЦЫ</small><strong>Строка ${q.r+1} · столбец ${q.c+1}</strong></div></header><p class="property-subtitle">${esc(q.n.title)}</p><button data-cell-back class="property-wide">Свойства всей таблицы</button>${command('table-edit','table','Открыть расширенный редактор таблицы','Редактор таблицы','property-wide soft-command')}`+section('cell-size','Размеры ячейки',`<div class="grid2">${field('Ширина столбца, px','quick-table-column',Math.round(shown.table.widths[q.c]),'number')}${field('Высота строки, px','quick-table-row',Math.round(C.tableMetrics(shown).heights[q.r]||C.tableMetrics(q.n).heights[q.r]),'number')}</div>`,true,'table')+section('cell-style','Оформление ячейки',presetHTML()+`<div class="grid2">${field('Заливка','quick-cell-fill',c.fill&&c.fill!=='transparent'?c.fill:q.n.fill||'#ffffff','color')}${field('Текст','quick-cell-color',c.color||'#18283f','color')}${field('Контур','quick-cell-stroke',c.stroke||'#cbd3e1','color')}${field('Шрифт, px','quick-cell-fontSize',c.fontSize||q.n.fontSize||13,'number')}</div>`+behaviorOption('quick-cell-transparent','Использовать фон таблицы',!c.fill||c.fill==='transparent','Индивидуальная заливка заменяет общий фон')+behaviorOption('quick-cell-bold','Полужирный',c.bold,'Оформление выбранной ячейки')+behaviorOption('quick-cell-italic','Курсив',c.italic,'Оформление выбранной ячейки')+`<label class="field">Выравнивание<select id="quick-cell-align">${[['left','Слева'],['center','По центру'],['right','Справа']].map(([v,t])=>`<option value="${v}" ${(c.align||'left')===v?'selected':''}>${t}</option>`).join('')}</select></label><button data-cell-style-reset>Вернуть общий стиль</button>`,true,'painter');
  for(const el of $$('input,button,select',panel))el.disabled=!!q.n.editLocked||q.n.locked&&el.id.startsWith('quick-table-');for(const el of $$('[data-cell-back]',panel))el.disabled=false;return;
 }
 v076RenderInspector();
 if(S.readOnly)return;const ids=selectedConnectionIds(),sel=selectionV075(),obj=selectedObject();
 if(ids.length>=2){if(!panel.querySelector('[data-action="combine-auto"]'))panel.insertAdjacentHTML('beforeend',command('combine-auto','bus','Объединить выбранные связи и гребёнки','Объединить гребёнки и связи','property-wide'));
  const set=(page().symmetrySets||[]).find(s=>s.edges.length===ids.length&&ids.every(id=>s.edges.includes(id)));
  panel.insertAdjacentHTML('beforeend',section('selected-symmetry','Симметрия выбранных связей',`<p class="property-subtitle">${ids.length} связей. Для выравнивания нужен общий исходный блок.</p><label class="field">Ось<select id="selected-symmetry-axis"><option value="y" ${set?.axis!=='x'?'selected':''}>Сверху и снизу</option><option value="x" ${set?.axis==='x'?'selected':''}>Слева и справа</option></select></label>${field('Минимальный интервал, px','selected-symmetry-gap',set?.gap||64,'number')}${behaviorOption('selected-symmetry-persistent','Сохранять симметрию',set?set.enabled!==false:true,'Ветви отвечают на перемещение одной из них')}${command('selected-symmetry-align','symmetry','Выровнять выбранные ветви','Выровнять симметрично','property-wide')}`,true,'symmetry'));
 }
 if(obj&&!obj.editLocked&&Object.values(sel).reduce((a,b)=>a+b.length,0)===1&&['node','edge','bus'].some(k=>sel[k].length)){
  const appearance=panel.querySelector('[data-section$=":appearance"],[data-section$=":edge-view"],[data-section$=":bus-geometry"]')||panel.querySelector('.property-header');
  const styles=section('style-presets','Готовые стили',presetHTML()+(selected()?.table?'<small>Применить ко всей таблице. Для одной ячейки выберите её на холсте.</small>':'')+'<button data-style-reset>Базовое оформление</button>',true,'painter');
  appearance?.insertAdjacentHTML('afterend',styles);
 }
 if(S.connectionCycle?.ids.length>1)panel.insertAdjacentHTML('beforeend',`<button data-connection-next class="property-wide">Следующая совпавшая связь · ${S.connectionCycle.ids.length}</button>`);
 watchSections();
}
function groupToolRail(rail){
 const sections=[['Режимы',[]],['Создание',[]],['История',[]]];
 for(const button of $$('button',rail)){
  const category=['select','marquee','pan','painter'].includes(button.dataset.tool)?0:['undo','redo'].includes(button.dataset.action)?2:1;
  sections[category][1].push(button);
 }
 rail.replaceChildren(...sections.filter(([,buttons])=>buttons.length).map(([name,buttons])=>{
  const group=document.createElement('div'),label=document.createElement('span'),controls=document.createElement('div');
  group.className='toolrail-group';group.setAttribute('role','group');group.setAttribute('aria-label',name);
  label.className='toolrail-label';label.textContent=name;label.setAttribute('aria-hidden','true');
  controls.className='toolrail-buttons';controls.append(...buttons);group.append(label,controls);return group;
 }));
}
function renderTools(){
 const rail=$('#tools');if(!rail)return;
 const {scrollLeft,scrollTop}=rail;
 v076RenderTools();
 if(!S.readOnly){
  rail.querySelector('[data-tool=emoji]')?.remove();
  const add=(tool,title,after)=>{
   const button=document.createElement('button');button.type='button';button.dataset.tool=tool;
   button.title=title;button.setAttribute('aria-label',title);button.className=S.tool===tool?'active':'';
   button.innerHTML=uiIcon(tool);rail.querySelector(`[data-tool="${after}"]`)?.after(button);
  };
  add('label','Кулиса','text');add('painter','Копировать свойства','pan');
  const custom=!!S.placement?.node.customBlock;
  if(custom)rail.querySelector('[data-tool="'+S.tool+'"]')?.classList.remove('active');
  rail.querySelector('[data-tool=block]')?.insertAdjacentHTML('afterend',command('block-library','blockLibrary','Пользовательские блоки','',custom?'active':''));
 }
 groupToolRail(rail);rail.scrollTo(scrollLeft,scrollTop);
}
async function setTool(t){if(readerLayout())return;if(moveCommand)cancelMoveCommand();cancelCanvasGesture();sourceLeaderSelection=null;stopSourceLeader();if(S.pendingPort||S.portGesture||S.addingBusPair)cancelConnectionCommand();if(S.tool==='painter'&&t!=='painter'){S.propertyPainter.source=null;$$('.painter-source').forEach(el=>el.classList.remove('painter-source'));}
 if(t==='painter'){if(S.readOnly)return;finishQuickEdit();stopPlacement();S.tool=t;S.pendingPort=null;renderTools();renderInspector();$('#stage').style.cursor='copy';return;}return v076SetTool(t);}
function painterTarget(target){const td=target.closest('[data-table-cell]'),el=target.closest('[data-node]');
 if(td&&el){const n=page().nodes.find(n=>n.id===el.dataset.node),[r,c]=td.dataset.tableCell.split(',').map(Number);const cell=n.table.cells[r]?.[c];if(cell)return {obj:cell,kind:'cell',parent:n,el:td};}
 if(el)return {obj:page().nodes.find(n=>n.id===el.dataset.node),kind:'node',el};
 const bus=busAtTarget(target);if(bus)return {obj:bus,kind:'bus',el:target.closest('[data-bus],[data-edge]')};
 const edge=target.closest('[data-edge]');if(edge)return {obj:page().edges.find(e=>e.id===edge.dataset.edge),kind:'edge',el:edge};return null;
}
function paintTarget(target){try{const t=painterTarget(target);if(!t)return;const painter=S.propertyPainter;
 if(!painter.source){painter.source=C.propertySnapshot(t.obj,t.kind,painter.mode,painter.locks);t.el?.classList.add('painter-source');renderInspector();toast('Свойства взяты. Нажмите на цель; Esc — завершить.');return;}
 if(t.parent?.editLocked)throw Error('Таблица защищена от правки');const next=C.applyProperties(t.obj,t.kind,painter.source);change(()=>Object.assign(t.obj,next));toast('Свойства применены');}catch(err){toast(err.message);}}
function cycleConnection(point){const ids=[];for(const e of S.display.edges){const route=S.bundle.routes.get(e.id);if(!route)continue;const near=C.routeSegments(route).some(s=>{const a=s.a||route.points[s.index],b=s.b||route.points[s.index+1];if(!a||!b)return false;const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy)<9/S.view.z});if(near)ids.push(e.id);}
 if(!ids.length)return false;const old=S.connectionCycle,same=old&&Math.hypot(point.x-old.point.x,point.y-old.point.y)<12/S.view.z&&ids.join('|')===old.ids.join('|');S.connectionCycle={point,ids,index:same?(old.index+1)%ids.length:0};
 const edge=page().edges.find(e=>e.id===ids[S.connectionCycle.index]);selectConnection(edge);toast(`Связь ${S.connectionCycle.index+1} из ${ids.length} · Alt + щелчок переключает`);return true;
}
function v078OnPointerDown(e){if(e.target.closest('[data-node-status],#node-status-popover')){e.stopPropagation();return;}if(S.home)return v076OnPointerDown(e);if(S.tool==='painter'&&e.button===0&&!S.space){e.preventDefault();paintTarget(e.target);return;}
 if(e.altKey&&e.button===0&&e.target.closest('[data-edge],[data-bus],[data-segment-edge],[data-route-edge]')&&cycleConnection(worldPoint(e))){e.preventDefault();return;}
 const cell=e.target.closest('[data-table-cell]');if(!cell&&!e.target.closest('[data-quick-action],.quick-editing'))S.quickCell=null;return v076OnPointerDown(e);}
function v078OnChange(e){const el=e.target,id=el.id;if(id==='painter-mode'||id==='painter-locks'){if(S.readOnly)return;S.propertyPainter[id==='painter-mode'?'mode':'locks']=id==='painter-mode'?el.value:el.checked;S.propertyPainter.source=null;renderInspector();return;}
 const table=selected(),shown=table?.table&&S.display?.nodes.find(n=>n.id===table.id),q=activeCell();
 if(shown&&['node-width','node-height','quick-table-column','quick-table-row'].includes(id)){
  const value=Number(el.value);
  if(S.readOnly||table.locked||table.editLocked||!Number.isFinite(value)||value<=0){renderInspector();return;}
  const axis=id==='quick-table-column'?'col':'row';
  const geometry=id.startsWith('quick-table-')&&q?tableTrackGeometry(table,shown,axis,axis==='col'?q.c:q.r,Math.min(value,6000)):scaleTableGeometry(table,shown,id==='node-width'?Math.min(value,240000):undefined,id==='node-height'?Math.min(value,600000):undefined);
  return change(()=>Object.assign(table,geometry));
 }
 if(id.startsWith('quick-cell-')&&q&&!S.readOnly&&!q.n.editLocked){const key=id.slice(11);change(()=>{if(key==='transparent')q.cell.fill=el.checked?'transparent':'#ffffff';else q.cell[key]=el.type==='checkbox'?el.checked:el.type==='number'?Math.max(8,Math.min(72,Number(el.value)||13)):el.value;});return;}
 if(['selected-symmetry-gap','selected-symmetry-axis','selected-symmetry-persistent'].includes(id)&&!S.readOnly){const ids=selectedConnectionIds(),set=(page().symmetrySets||[]).find(s=>s.edges.length===ids.length&&ids.every(id=>s.edges.includes(id)));if(set)change(()=>{if(id==='selected-symmetry-persistent'){S.project.pages[S.pageIndex]=C.materializeLayout(page(),S.display);page().symmetrySets.find(s=>s.id===set.id).enabled=el.checked;}else if(id.endsWith('gap'))set.gap=Math.max(16,Math.min(600,Number(el.value)||64));else set.axis=el.value;});return;}
 if(id==='node-fill'&&selected()?.table&&!selected().editLocked&&!S.readOnly){const n=selected();change(()=>{n.fill=el.value;for(const row of n.table.cells)for(const c of row)if(c&&(!c.fill||['#fff','#ffffff'].includes(c.fill)))c.fill='transparent';});return;}
 return v076OnChange(e);
}
function v078OnKey(e){if(e.key==='Escape'&&nodeStatusState){e.preventDefault();closeNodeStatus(true);return;}if(e.key==='Escape'&&S.tool==='painter'){e.preventDefault();setTool('select');return;}return v076OnKey(e);}
async function v078Action(a){if(S.readOnly&&['selected-symmetry-align','combine-auto','combine-in','combine-out'].includes(a))return;
 if(a==='selected-symmetry-align'){try{const opts={persistent:$('#selected-symmetry-persistent')?.checked!==false,gap:Number($('#selected-symmetry-gap')?.value)||64,axis:$('#selected-symmetry-axis')?.value||'y'},result=C.setEdgeSymmetry(C.materializeLayout(page(),S.display),selectedConnectionIds(),opts);change(()=>S.project.pages[S.pageIndex]=result);}catch(err){toast(err.message);}return;}
 if(a.startsWith('combine-')&&selectedConnectionIds().some(id=>{const e=page().edges.find(e=>e.id===id);return e.editLocked||page().buses.find(b=>b.id===e.bus)?.editLocked}))return toast('Снимите защиту выбранных связей и гребёнок');return v076Action(a);
}
function v078ApplyTheme(id){const theme=C.THEMES.find(t=>t.id===id);if(!theme||S.readOnly)return;const q=activeCell(),obj=q?.cell||selectedObject();if(!obj||(q?.n||obj).editLocked)return;
 change(()=>{if(q)Object.assign(obj,{fill:theme.fill,stroke:theme.stroke,color:theme.color});else if(selected()){Object.assign(obj,{fill:theme.fill,stroke:theme.stroke,color:theme.color});if(obj.table)for(const row of obj.table.cells)for(const c of row)if(c){c.fill='transparent';c.color=theme.color;c.stroke=theme.stroke;}}else Object.assign(obj,{stroke:theme.stroke,labelColor:theme.color});});
}
document.addEventListener('click',e=>{const target=e.target.closest('[data-style-preset],[data-style-reset],[data-cell-back],[data-cell-style-reset],[data-painter-reset],[data-painter-exit],[data-connection-next]');if(!target)return;e.preventDefault();
 if(target.dataset.stylePreset)applyTheme(target.dataset.stylePreset);else if(target.hasAttribute('data-style-reset'))applyTheme('neutral');else if(target.hasAttribute('data-cell-back')){finishQuickEdit();S.quickCell=null;renderInspector();}
 else if(target.hasAttribute('data-cell-style-reset')){const q=activeCell();if(q&&!S.readOnly&&!q.n.editLocked)change(()=>{for(const k of ['fill','color','stroke','fontSize','bold','italic','align'])delete q.cell[k];});}
 else if(target.hasAttribute('data-painter-reset')){S.propertyPainter.source=null;$$('.painter-source').forEach(el=>el.classList.remove('painter-source'));renderInspector();}else if(target.hasAttribute('data-painter-exit'))setTool('select');else if(S.connectionCycle)cycleConnection(S.connectionCycle.point);
});
function showConnectionHover(target){const root=$('#edges');if(!root||!S.bundle||S.dragMoving)return;root.querySelector('#connection-hover')?.remove();$$('.connection-endpoint').forEach(n=>n.classList.remove('connection-endpoint'));
 const hit=target.closest?.('[data-edge],[data-bus]');if(!hit)return;const bus=busAtTarget(hit),edge=page().edges.find(e=>e.id===hit.dataset.edge),es=bus?page().edges.filter(e=>e.bus===bus.id):edge?[edge]:[];
 let paths=[];if(bus){const b=S.bundle.buses.find(b=>b.id===bus.id);if(b)paths=[b.lead,b.trunk,...(b.segments||[])];}else if(edge){const route=S.bundle.routes.get(edge.id);if(route)paths=[{d:route.hitD||route.d}];}
 const group=document.createElementNS('http://www.w3.org/2000/svg','g');group.id='connection-hover';group.setAttribute('pointer-events','none');group.innerHTML=paths.map(p=>`<path d="${p.d}" fill="none" stroke="#5964df" stroke-width="${3/S.view.z}" opacity=".8"/>`).join('');root.append(group);
 for(const id of new Set(es.flatMap(e=>[e.source,e.target])))$(`#nodes [data-node="${CSS.escape(id)}"]`)?.classList.add('connection-endpoint');
}
document.addEventListener('pointermove',e=>{if(e.target.closest?.('#stage')&&!S.home)showConnectionHover(e.target)});

/* Split status capsules: canvas controls stay legible without changing geometry. */
Object.assign(UI_ICONS,{chevronRight:'<path d="m9 6 6 6-6 6"/>'});
Object.assign(UI_ICONS,{
 filter:'<path d="M3 5h18l-7 8v5l-4 2v-7Z"/>',
 foldAll:'<path d="M5 4h14M5 20h14m-11-9 4-4 4 4m-8 2 4 4 4-4"/>',
 unfoldAll:'<path d="M5 4h14M5 20h14M8 9l4 4 4-4m-8 6 4-4 4 4"/>'
});
UI_ICONS.prompt='<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m7 9 3 3-3 3m6 0h4"/>';
let nodeStatusState=null;
const nodeStatusFields=[
 ['editLocked','protection','Защита от правки','Запрещает ручной перенос, изменение и удаление. Блок продолжает следовать за родителем.'],
 ['locked','lock','Фиксация координат','Удерживает блок на месте при перемещении родителя и автоматическом размещении.'],
 ['relativeLock','relative','Перенос продолжения','Соседние блоки перемещаются вместе с этим блоком. Дальше перенос зависит от настроек каждого соседа.']
];
const nodeControlMetrics=new WeakMap();
function updateNodeControls(){
 const world=$('#world'),stage=$('#stage');if(!world||!stage||!S.project)return;
 const updates=[];
 for(const el of $$('#nodes > [data-node]')){
  const status=el.querySelector('.node-state-icons'),fold=el.querySelector('.collapse-node'),sheet=el.querySelector('.node-sheet-link'),tools=el.querySelector('.quick-table-tools');
  const prior=nodeControlMetrics.get(el),width=el.style.width,coarse=matchMedia('(pointer:coarse)').matches;
  if(prior&&prior.width===width&&prior.status===status&&prior.fold===fold&&prior.sheet===sheet&&prior.tools===tools&&prior.coarse===coarse)continue;
  const dimensions=control=>{
   if(!control)return {w:0,h:0};
   const scale=Number.parseFloat(getComputedStyle(control).scale)||1;
   return {w:control.offsetWidth*scale,h:control.offsetHeight*scale};
  };
  const statusSize=dimensions(status),foldSize=dimensions(fold),sheetSize=dimensions(sheet);
  const sheetLift=10+(fold?foldSize.h+4:0),rightHeight=sheet?sheetLift+sheetSize.h:fold?10+foldSize.h:0;
  const tight=!!(status&&rightHeight&&el.offsetWidth<statusSize.w+Math.max(foldSize.w,sheetSize.w)+12),lift=tight?rightHeight+8:10;
  const headroom=Math.max(status?lift+statusSize.h:0,rightHeight);
  updates.push({el,tight,lift,sheet,sheetLift,tools,headroom});nodeControlMetrics.set(el,{width,status,fold,sheet,tools,coarse});
 }
 // Read the complete batch before writing styles; interleaving them forces a
 // synchronous browser layout for every node in a large diagram.
 for(const {el,tight,lift,sheet,sheetLift,tools,headroom} of updates){
  el.classList.toggle('status-controls-stacked',tight);
  el.style.setProperty('--node-status-lift',lift+'px');
  if(sheet)el.style.setProperty('--node-sheet-lift',sheetLift+'px');
  if(tools)el.style.setProperty('--node-tools-lift',(headroom+8)+'px');
 }
 positionNodeStatus();
}
function closeNodeStatus(restoreFocus=false){const id=nodeStatusState?.node;nodeStatusState=null;$('#node-status-popover')?.remove();for(const el of $$('.relative-chain-highlight'))el.classList.remove('relative-chain-highlight');for(const el of $$('[data-node-status]'))el.setAttribute('aria-expanded','false');if(restoreFocus&&id)$(`[data-node-status="${CSS.escape(id)}"]`)?.focus();}
function setRelativePosition(node,enabled){
 if(node.relativeLock===enabled)return;
 if(!enabled)keepShownNodePosition(node);
 node.relativeLock=enabled;
}
function keepShownNodePosition(node){
 const shown=S.display?.nodes.find(n=>n.id===node.id);
 if(shown&&!node.anchorId&&!node.locked){node.x=shown.x;node.y=shown.y;node.offsetX=node.offsetY=0;}
}
function relativeStatus(node){
 const pg=page(),byId=new Map(pg.nodes.map(n=>[n.id,n]));
 const tree=nodeStatusState.tree,graph=C.graph(pg);
 const branches=(tree?C.relativeChain(pg,node.id):[...(graph.adj.get(node.id)||[])].map(id=>({id,depth:0}))).filter(item=>byId.has(item.id)&&!byId.get(item.id).anchorId);
 const excluded=new Set(Array.isArray(node.relativeExcluded)?node.relativeExcluded:[]);
 const follows=node.relativeLock?C.relativeMovementGraph(pg,node.id):new Set();
 const rows=branches.map(item=>({...item,node:byId.get(item.id),active:follows.has(item.id)&&!byId.get(item.id)?.locked,excluded:excluded.has(item.id)}));
 const html=rows.length?`<div class="relative-branches"><strong>Перемещать по цепочке</strong><div class="relative-scope" role="group" aria-label="Глубина списка">${[['neighbors','Соседи'],['tree','Всё дерево']].map(([value,label])=>`<button type="button" data-relative-scope="${value}" aria-pressed="${tree===(value==='tree')}">${label}</button>`).join('')}</div>${rows.map(({node:next,id,depth,active,excluded})=>`<label class="relative-branch" style="--level:${Math.min(depth,6)}">${S.readOnly?(active?'✓':'○'):`<input type="checkbox" data-relative-branch="${esc(id)}" ${active?'checked':''} ${node.editLocked||!node.relativeLock||next.locked||!active&&!excluded?'disabled':''}>`}<span>${esc(next.title.trim()||typeLabels[next.type]||'Блок')}</span></label>`).join('')}</div>`:'';
 const active=new Set(rows.filter(row=>row.active).map(row=>row.id));
 for(const el of $$('#nodes > [data-node]'))el.classList.toggle('relative-chain-highlight',active.has(el.dataset.node));
 return html;
}
function openNodeStatus(id){
 if(nodeStatusState?.node===id){closeNodeStatus(true);return;}
 const n=page().nodes.find(n=>n.id===id);if(!n)return;
 closeNodeStatus();finishQuickEdit();S.quickCell=null;S.selected=new Set([id]);S.selectedEdges.clear();S.selectedBuses.clear();S.selectedDrawings.clear();S.selectedEdge=S.selectedBus=S.selectedDrawing=S.selectedSegment=null;
 nodeStatusState={node:id,project:S.project.id,page:page().id,tree:false};renderScene();renderInspector();positionNodeStatus();$('#node-status-popover input, #node-status-popover button')?.focus();
}
function positionNodeStatus(){
 if(!nodeStatusState)return;const state=nodeStatusState,stage=$('#stage'),n=S.project?.id===state.project&&page().id===state.page&&page().nodes.find(n=>n.id===state.node);
 const trigger=n&&$(`[data-node-status="${CSS.escape(n.id)}"]`),anchor=trigger||(n&&S.visibility.status&&$(`#nodes > [data-node="${CSS.escape(n.id)}"]`));
 if(!stage||!anchor||S.home){closeNodeStatus();return;}
 trigger?.setAttribute('aria-expanded','true');let panel=$('#node-status-popover');if(!panel){panel=document.createElement('section');panel.id='node-status-popover';panel.className='node-status-popover';panel.setAttribute('role','dialog');panel.setAttribute('aria-labelledby','node-status-heading');stage.append(panel);
  panel.onclick=e=>{
   e.stopPropagation();
   if(e.target.closest('[data-status-close]')){closeNodeStatus(true);return;}
   const scope=e.target.closest('[data-relative-scope]');
   if(scope){nodeStatusState.tree=scope.dataset.relativeScope==='tree';positionNodeStatus();$('[data-relative-scope][aria-pressed=true]',panel)?.focus();}
  };
  panel.onchange=e=>{const {nodeStatusKey:key,relativeBranch:branch}=e.target.dataset;e.stopPropagation();const current=page().nodes.find(q=>q.id===nodeStatusState?.node);
   if(S.readOnly||!current||current.editLocked&&key!=='editLocked')return;
   const checked=e.target.checked;
   if(branch){
    const excluded=new Set(Array.isArray(current.relativeExcluded)?current.relativeExcluded:[]);
    if(checked)excluded.delete(branch);else excluded.add(branch);
    change(()=>{keepShownNodePosition(current);if(excluded.size)current.relativeExcluded=[...excluded];else delete current.relativeExcluded;});
    $(`[data-relative-branch="${CSS.escape(branch)}"]`,panel)?.focus();return;
   }
   if(!nodeStatusFields.some(f=>f[0]===key))return;
   change(()=>{if(key==='relativeLock')setRelativePosition(current,checked);else current[key]=checked;});$(`#node-status-popover [data-node-status-key="${key}"]`)?.focus();
  };
 }
 const branches=relativeStatus(n);
 const stamp=JSON.stringify([n.id,n.title,S.readOnly,branches,...nodeStatusFields.map(f=>!!n[f[0]])]);if(panel.dataset.state!==stamp){panel.dataset.state=stamp;
  panel.innerHTML=`<header><div><small>${esc(typeLabels[n.type]||'Блок')}</small><strong id="node-status-heading" title="${esc(n.title)}">${esc(n.title||'Статусы блока')}</strong></div><button type="button" class="close-button" data-status-close aria-label="Закрыть статусы" title="Закрыть статусы">${uiIcon('close')}</button></header>`+nodeStatusFields.map(([key,icon,title,description])=>S.readOnly?`<div class="node-status-option">${uiIcon(icon)}<span><strong>${title} · ${n[key]?'включено':'выключено'}</strong><small>${description}</small></span></div>`:`<label class="node-status-option"><input type="checkbox" data-node-status-key="${key}" ${n[key]?'checked':''} ${n.editLocked&&key!=='editLocked'?'disabled':''}><span><strong>${title}</strong><small>${description}</small></span></label>`).join('')+branches;
 }
 const r=stage.getBoundingClientRect(),a=anchor.getBoundingClientRect();panel.style.width=Math.max(120,Math.min(292,r.width-24))+'px';panel.style.maxHeight=Math.max(100,r.height-24)+'px';
 const w=panel.offsetWidth,h=panel.offsetHeight,x=Math.max(12,Math.min(r.width-w-12,a.left-r.left));let y=(trigger?a.bottom:a.top)-r.top+8;if(y+h>r.height-12)y=a.top-r.top-h-8;
 panel.style.left=x+'px';panel.style.top=Math.max(12,Math.min(r.height-h-12,y))+'px';
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-node-status]');if(b){e.preventDefault();openNodeStatus(b.dataset.nodeStatus);}});
document.addEventListener('pointerdown',e=>{if(nodeStatusState&&!e.target.closest('#node-status-popover,[data-node-status]'))closeNodeStatus();},true);

/* Shared properties and explicit connection editing. */
let quickEdgeEdit=null,edgePress=null;
function selectionItems(){return Object.entries(selectionV075()).flatMap(([kind,ids])=>ids.map(id=>({kind,obj:page()[{node:'nodes',edge:'edges',bus:'buses',drawing:'drawings'}[kind]].find(o=>o.id===id)})));}
function symmetrySelectionHTML(ids){const set=(page().symmetrySets||[]).find(s=>s.edges.length===ids.length&&ids.every(id=>s.edges.includes(id)));return section('selected-symmetry','Симметрия ветвей',`<p class="property-subtitle">Выровнять сейчас — разовая команда. Сохранять симметрию — поддерживать расположение при движении.</p><label class="field">Ось<select id="selected-symmetry-axis"><option value="y" ${set?.axis!=='x'?'selected':''}>Сверху и снизу</option><option value="x" ${set?.axis==='x'?'selected':''}>Слева и справа</option></select></label>${field('Минимальный промежуток, px','selected-symmetry-gap',set?.gap||64,'number')}${behaviorOption('selected-symmetry-persistent','Сохранять симметрию',set?set.enabled!==false:true,'Настройка остаётся у выбранных связей')}${behaviorOption('selected-symmetry-crossings','Разрешить пересечение ветвей',set?.allowCrossings===true,'Выключено: учитываются границы всего продолжения каждой ветви')}${command('selected-symmetry-align','symmetry','Выровнять выбранные ветви','Выровнять сейчас','property-wide')}`,true,'symmetry');}
function bulkInspector079(){
 const panel=$('#inspector'),allItems=selectionItems(),cats=[...new Set(allItems.map(i=>i.kind==='node'?i.obj.type:i.kind))];if(allItems.some(i=>i.kind==='node')&&cats.length>1)cats.push('node');if(S.selectionCategory!=='all'&&!cats.includes(S.selectionCategory))S.selectionCategory='all';
 const items=S.selectionCategory==='all'?allItems:allItems.filter(i=>i.kind===S.selectionCategory||(i.kind==='node'?i.obj.type:i.kind)===S.selectionCategory),kinds=new Set(items.map(i=>i.kind)),types=new Set(items.map(i=>i.obj.type)),kind=kinds.size===1?[...kinds][0]:null,same=kind&&types.size<=1;
 const value=(o,key)=>key==='color'?(kind==='drawing'?o.color:o.stroke)||'#9aa8bf':key==='textColor'?o.color||'#18283f':key==='tableAutoSize'?!!o.table?.autoSize:key==='tableWordWrap'?o.table?.wordWrap||'words':o[key]??({fill:'#ffffff',fontSize:13,width:2,align:'center',style:'orthogonal',parentRole:'source',alignGap:64,branchGap:64,labelCentered:true,relativeLock:true,moveTogether:true}[key]??(['editLocked','locked','bold','italic','collapsible','collapseBoundary','autoSize','branchSymmetry','branchCrossings','dashed','arrowStart','symmetry','allowCrossings'].includes(key)?false:key==='arrow'?true:''));
 const input=(title,key,type='checkbox',opts=null)=>{const values=items.map(i=>value(i.obj,key)),mixed=values.some(v=>JSON.stringify(v)!==JSON.stringify(values[0])),v=values[0],options=opts||(type==='checkbox'?[['true','Включено'],['false','Выключено']]:null),disabled=key!=='editLocked'&&items.every(i=>i.obj.editLocked);
  const control=options?`<select data-bulk-key="${key}" aria-label="${title}" ${disabled?'disabled':''}><option value="">${mixed?'Разное':'Не менять'}</option>${options.map(([k,t])=>`<option value="${k}" ${!mixed&&String(v)===k?'selected':''}>${t}</option>`).join('')}</select>`:`<input data-bulk-key="${key}" aria-label="${title}" type="${type}" ${type==='number'&&C.presentationRanges[key]?`min="${C.presentationRanges[key][0]}" max="${C.presentationRanges[key][1]}"`:""} value="${esc(mixed?(type==='color'?'#9aa8bf':''):v)}" placeholder="${mixed?'Разное':''}" ${disabled?'disabled':''}>`;
  return `<label class="field bulk-field">${title}${mixed?'<small class="mixed-property">Разное</small>':''}${control}</label>`;};
 panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('marquee')}</span><div><small>МНОЖЕСТВЕННЫЙ ВЫБОР</small><strong>${allItems.length} элементов</strong></div></header><label class="field">Применить к<select id="selection-category"><option value="all" ${S.selectionCategory==='all'?'selected':''}>Всё выделение</option>${cats.map(c=>`<option value="${c}" ${S.selectionCategory===c?'selected':''}>${esc(typeLabels[c]||({node:'Все блоки',edge:'Связи',bus:'Гребёнки',drawing:'Рисунки'})[c])}</option>`).join('')}</select></label>`;
 if(S.readOnly){panel.insertAdjacentHTML('beforeend','<p>Режим просмотра</p>');return;}
 let content=section('bulk-common','Общие свойства',input('Защита от правки','editLocked')+input('Контур','color','color'),true,'protection');
 if(kind==='node'){
  content+=section('bulk-content','Содержание',input('Название / текст','title','text')+(same&&['block','decision','comment','note'].includes([...types][0])?input('Тип блока','type','text',[...([...types][0]==='note'?[['note','Примечание (старый тип)']]:[]),['block','Обычный блок'],['decision','Условие'],['comment','Комментарий']]):''),true,'text');
  content+=section('bulk-appearance','Оформление',presetHTML()+input('Заливка','fill','color')+input('Цвет текста','textColor','color')+input('Шрифт, px','fontSize','number')+input('Полужирный','bold')+input('Курсив','italic')+input('Выравнивание','align','text',[['left','Слева'],['center','По центру'],['right','Справа']])+(same&&!types.has('table')?input('Ширина','w','number')+input('Высота','h','number'):''),true,'painter');
  content+=section('bulk-behavior','Положение и поведение',input('Фиксация координат','locked')+input('Перенос продолжения','relativeLock')+input('Сворачивание цепочки','collapsible')+input('Граница сворачивания','collapseBoundary')+(same&&!types.has('table')?input('Авторазмер','autoSize'):''),true,'relative');
  if(same&&types.has('table'))content+=section('bulk-tables','Таблицы',input('Авторазмер таблицы','tableAutoSize')+input('Перенос слов','tableWordWrap','text',[['words','Целые слова'],['hyphenate','Русские переносы']])+input('Положение тела','tableBodyPosition','text',[['center','По центру таблицы'],['header','У заголовка']]),true,'table');
  if(same&&types.has('decision'))content+=section('bulk-decisions','Выходы условия',input('Симметрия выходов','branchSymmetry')+input('Интервал, px','branchGap','number')+input('Разрешить пересечение ветвей','branchCrossings'),true,'symmetry');
 }else if(kind==='edge'){
  content+=section('bulk-edges','Связи',presetHTML()+input('Подпись','label','text')+input('Вид линии','style','text',[['orthogonal','Ортогональная'],['wire','Провод'],['straight','Прямая']])+input('Толщина, px','width','number')+input('Цвет подписи','labelColor','color')+input('Шрифт, px','fontSize','number')+input('Стрелка в начале','arrowStart')+input('Стрелка в конце','arrow')+input('Пунктир','dashed')+input('По центру сегмента','labelCentered')+input('Родитель','parentRole','text',[['source','Источник'],['target','Приёмник'],['none','Без родства']]),true,'arrow');
  const ids=items.map(i=>i.obj.id);if(ids.length>=2)content+=symmetrySelectionHTML(ids)+command('combine-auto','bus','Объединить выбранные связи','Создать гребёнку','property-wide');
 }else if(kind==='bus')content+=section('bulk-buses','Гребёнки',presetHTML()+input('Название','title','text')+input('Вид линии','style','text',[['orthogonal','Ортогональная'],['wire','Провод']])+input('Толщина, px','width','number')+input('Пунктир','dashed')+input('Сохранять симметрию','symmetry')+input('Интервал, px','alignGap','number')+input('Разрешить пересечение ветвей','allowCrossings')+input('Переносить объединённые начала вместе','moveTogether'),true,'bus');
 else if(kind==='drawing')content+=section('bulk-drawings','Рисунки',input('Толщина, px','width','number'),true,'pen');
 if(kind==='bus')content+=command('combine-auto','bus','Объединить выбранные гребёнки','Объединить гребёнки','property-wide');
 if(!kind&&allItems.every(i=>['edge','bus'].includes(i.kind))&&selectedConnectionIds().length>=2)content+=command('combine-auto','bus','Объединить выбранные связи и гребёнки','Объединить гребёнки и связи','property-wide');
 content+=command('delete','trash','Удалить выделение; защищённые элементы сохраняются','Удалить выделение','property-wide danger');panel.insertAdjacentHTML('beforeend',content);watchSections();
}
function constraintProtected(kind,obj){return obj.editLocked||page().edges.some(e=>(kind==='bus'?e.bus===obj.id:kind==='condition'?e.source===obj.id:obj.edges.includes(e.id))&&(e.editLocked||page().buses.find(b=>b.id===e.bus)?.editLocked));}
function constraintHTML(edge){const configs=[];if(edge.bus){const b=page().buses.find(b=>b.id===edge.bus);if(b)configs.push({kind:'bus',obj:b,title:'Симметрия общей гребёнки'});}for(const set of page().symmetrySets||[])if(set.edges.includes(edge.id))configs.push({kind:'set',obj:set,title:'Симметрия '+set.edges.length+' связей'});const source=page().nodes.find(n=>n.id===edge.source);if(source?.type==='decision'&&source.branchSymmetry)configs.push({kind:'condition',obj:source,title:'Симметрия выходов условия'});
 return configs.length?section('connection-constraints','Привязки этой связи',configs.map(({kind,obj,title})=>{const enabled=kind==='bus'?obj.symmetry===undefined?obj.autoAlign:obj.symmetry:kind==='condition'?obj.branchSymmetry:obj.enabled!==false,protectedConfig=constraintProtected(kind,obj),axis=kind==='bus'?obj.symmetryAxis:kind==='condition'?obj.branchAxis:obj.axis,gap=kind==='bus'?obj.alignGap:kind==='condition'?obj.branchGap:obj.gap,cross=kind==='condition'?obj.branchCrossings:obj.allowCrossings,group=S.display.symmetryGroups?.find(g=>kind==='condition'?g.id==='condition:'+obj.id:g.id===obj.id||g.bus===obj.id),positions=group?.heads.map(id=>S.display.nodes.find(n=>n.id===id)).filter(Boolean).map(n=>n[group.axis]+n[group.axis==='x'?'w':'h']/2).sort((a,b)=>a-b),step=positions?.length>1?(positions.at(-1)-positions[0])/(positions.length-1):null;
  return `<div class="connection-constraint"><strong>${title}</strong><p>Ось: ${axis==='x'?'слева и справа':'сверху и снизу'} · минимум ${gap||64} px<br>Пересечения: ${cross?'разрешены':'запрещены'}${Number.isFinite(step)?'<br>Текущий шаг ветвей: '+Math.round(step)+' px':''}</p>${S.readOnly?`<p>Сохранение симметрии: ${enabled?'включено':'выключено'}</p>`:`<label class="check-row"><input type="checkbox" data-constraint-kind="${kind}" data-constraint-id="${esc(obj.id)}" ${enabled?'checked':''} ${protectedConfig?'disabled':''}>Сохранять симметрию</label>`}${kind==='bus'?`<button data-open-constraint-bus="${esc(obj.id)}">${S.readOnly?'Показать гребёнку':'Настроить гребёнку'}</button>`:kind==='condition'?`<button data-open-constraint-condition="${esc(obj.id)}">Настроить выходы условия</button>`:`<button data-open-constraint-set="${esc(obj.id)}">Выбрать и настроить все ${obj.edges.length} связи</button>`}${kind==='set'&&!S.readOnly?`<button data-remove-constraint="${esc(obj.id)}" ${protectedConfig?'disabled':''}>Убрать привязку</button>`:''}</div>`;}).join(''),true,'symmetry'):section('connection-constraints','Привязки этой связи','<p class="property-subtitle">У этой связи нет сохранённой привязки симметрии.</p>',true,'symmetry');
}
const inspectorGroups=[
 ['visual','Внешний вид','type appearance edge-view bus-geometry drawing-style cell-style bulk-appearance style-presets icons drawing-geometry cell-size'],
 ['content','Данные','text edge-label bulk-content materials label bulk-nodes bulk-tables bulk-drawings bus-members'],
 ['links','Связи и поведение','behavior comment-binding bulk-behavior decision-outputs branch-symmetry bulk-decisions row-behavior ports edge-ports edge-bus bulk-edges bulk-buses relationship bus-symmetry selected-symmetry connection-constraints source-line'],
 ['service','Служебное','bulk-common advanced element-identity protection']
];
const hiddenInspectorSections=new Set();
function inspectorDetails(){return $$('#inspector [data-section-id]');}
function updateInspectorSectionTools(){
 const tools=$('#inspector-section-tools');if(!tools)return;
 const details=S.inspectorTab==='properties'?inspectorDetails():[],visible=details.filter(el=>!el.hidden);
 tools.hidden=!details.length;
 const fold=$('#inspector-fold'),filter=$('#inspector-categories'),close=visible.some(el=>el.open);
 fold.disabled=!visible.length;
 fold.title=close?'Свернуть все категории':'Развернуть все категории';
 fold.setAttribute('aria-label',fold.title);
 const icon=close?'foldAll':'unfoldAll';
 if(fold.dataset.icon!==icon){fold.dataset.icon=icon;fold.innerHTML=uiIcon(icon);}
 filter.classList.toggle('is-filtered',details.some(el=>el.hidden));
}
function applyInspectorCategoryVisibility(){
 for(const el of inspectorDetails())el.hidden=hiddenInspectorSections.has(el.dataset.sectionId);
 for(const group of $$('#inspector .property-group'))group.hidden=!group.querySelector('.node-type-field,[data-section-id]:not([hidden])');
 updateInspectorSectionTools();
}
function toggleInspectorSections(){
 const visible=inspectorDetails().filter(el=>!el.hidden),open=!visible.some(el=>el.open);
 for(const el of visible){el.open=open;saveSectionState(el);}
 updateInspectorSectionTools();
}
function openInspectorCategories(anchor){
 if(canvasMenu?.anchor===anchor){closeCanvasMenu();return;}
 const box=anchor.getBoundingClientRect(),details=inspectorDetails();
 if(!details.length)return;
 // Render only the categories available for the current selection.
 const labels=details.map(el=>`<label class="inspector-category-option"><input type="checkbox" data-inspector-category="${el.dataset.sectionId}" ${el.hidden?'':'checked'}><span>${esc($('summary > span',el).textContent)}</span></label>`);
 const menu=openCanvasMenu('inspector-category-menu',`<div class="inspector-category-options">${labels.join('')}</div>`+
  contextCommand('Показать все','visibility','data-inspector-category-reset'),box.right-224,box.bottom+5,()=>anchor.focus());
 menu.setAttribute('aria-label','Видимость категорий свойств');
 anchor.setAttribute('aria-expanded','true');
 canvasMenu.anchor=anchor;
 canvasMenu.onClose=()=>anchor.setAttribute('aria-expanded','false');
 menu.onchange=e=>{
  const id=e.target.dataset.inspectorCategory;if(!id)return;
  if(e.target.checked)hiddenInspectorSections.delete(id);else hiddenInspectorSections.add(id);
  applyInspectorCategoryVisibility();
 };
 $('[data-inspector-category-reset]',menu).onclick=()=>{
  hiddenInspectorSections.clear();
  for(const input of $$('input',menu))input.checked=true;
  applyInspectorCategoryVisibility();
 };
 $('input',menu)?.focus({preventScroll:true});
}
function arrangeInspectorCategories(panel){
 const type=$(':scope > .node-type-field',panel),details=new Map($$(':scope > [data-section-id]',panel).map(el=>[el.dataset.sectionId,el]));
 if(type)details.set('type',type);
 const remove=$(':scope > .property-footer,:scope > [data-action="delete"]',panel);
 for(const [id,title,keys] of inspectorGroups){
  const items=keys.split(' ').map(key=>{const el=details.get(key);details.delete(key);return el;}).filter(Boolean);
  if(id==='service'&&details.size)items.unshift(...details.values());
  if(!items.length)continue;
  const group=document.createElement('section'),heading=document.createElement('h3');
  group.className='property-group';group.dataset.propertyGroup=id;heading.textContent=title;
  group.append(heading,...items);panel.append(group);
 }
 if(remove)panel.append(remove);
 watchSections();applyInspectorCategoryVisibility();
}
function renderInspectorTabs(panel,sel,count){
 const tabs=$('#inspector-tabs');if(!tabs)return false;
 const visible=visibleInspectorPanels();
 if(!visible.includes(S.inspectorTab))S.inspectorTab=visible[0]||null;
 const active=S.inspectorTab,title=inspectorPanels[active]?.title||'',close=$('#inspector-close');
 tabs.hidden=!visible.length;
 for(const button of $$('[data-inspector-tab]',tabs)){
  const id=button.dataset.inspectorTab;
  button.hidden=!visible.includes(id);
  button.setAttribute('aria-selected',String(id===active));
 }
 $('#inspector-title').textContent=title;
 close.hidden=!active;
 close.title=`Закрыть панель «${title}»`;
 close.setAttribute('aria-label',close.title);
 if(!active){panel.replaceChildren();panel.removeAttribute('aria-labelledby');return true;}
 panel.setAttribute('aria-labelledby',`inspector-tab-${active}`);
 if(active==='readiness'){renderReadinessInspector(panel);return true;}
 if(active!=='animation')return false;
 const obj=selectedObject();
 if(S.tool==='painter'||count!==1||!obj||!(sel.node.length||sel.edge.length||sel.bus.length)){
  panel.innerHTML='<p class="tip">Выберите блок или связь, чтобы настроить анимацию.</p>';
  return true;
 }
 const effect=sel.node.length?'pulse':'flow',caption=sel.node.length?'Пульсация':'Движение по линии';
 const locked=obj.editLocked||sel.edge.length&&page().buses.some(b=>b.id===obj.bus&&b.editLocked);
 panel.innerHTML=`<header class="property-header"><span class="property-emblem">${uiIcon('animation')}</span><div><strong>${esc(obj.title||obj.label||(sel.bus.length?'Гребёнка':'Связь'))}</strong></div></header><label class="field">Эффект<select id="element-animation" ${locked?'disabled':''}><option value="">Без анимации</option><option value="${effect}" ${obj.animation===effect?'selected':''}>${caption}</option></select></label>`;
 return true;
}
function identityField(name,id,kind){
 return `<div class="element-identity"><span>${esc(name)}</span><div class="row"><code data-identity="${kind}">${esc(id)}</code><button type="button" class="ui-command" data-copy-identity title="Скопировать ${esc(name)}" aria-label="Скопировать ${esc(name)}">${uiIcon('copy')}</button></div></div>`;
}
function renderElementIdentity(panel,obj,node,cell){
 const header=$('.property-header',panel);if(!header||!obj)return;
 const links=new Map();
 if(node?.processPage){const id=node.processPage;links.set(id,{id,title:`целевого листа «${S.project.pages.find(p=>p.id===id)?.title||'Лист удалён'}»`});}
 const resources=cell?C.cellMaterialIds(cell.cell):[...(node?.materials||[]),...C.inlineMaterialIds(node)];
 for(const id of new Set(resources)){
  const m=findMaterial(id);if(!m||resourceSection(m)!=='internal')continue;
  const target=m.target,kind=resourceFormat(m);
  const targetId=kind==='cell'?[target?.nodeId,target?.rowId,target?.colId].filter(Boolean).join(' / '):target?.nodeId||target?.pageId||m.url?.split(',')[1];
  if(targetId)links.set(JSON.stringify([kind,target?.pageId,targetId]),{id:targetId,title:`цели ссылки «${locationText(m)}»`});
 }
 const identity=cell?[obj.id,node.table.rowIds[cell.r],node.table.colIds[cell.c]].join(' / '):obj.id;
 const number=node?.blockNumber?identityField('Номер блока',node.blockNumber,'number'):'';
 const content=number+identityField(cell?'ID ячейки':'ID элемента',identity,'element')+identityField(`ID листа «${page().title}»`,page().id,'sheet')+
  [...links.values()].map(({id,title})=>identityField(`ID ${title}`,id,'target')).join('');
 header.insertAdjacentHTML('afterend',section('element-identity','Идентификаторы',content,links.size>0,'chain'));
 for(const button of $$('[data-copy-identity]',panel))button.onclick=async()=>{
  const code=button.previousElementSibling;
  const label=code.dataset.identity==='number'?'Номер':'ID';
  try{await navigator.clipboard.writeText(code.textContent);toast(`${label} скопирован`);}
  catch{
   const range=document.createRange(),selection=window.getSelection();
   range.selectNodeContents(code);selection.removeAllRanges();selection.addRange(range);
   toast(`${label} выделен. Нажмите Ctrl+C.`);
  }
 };
}
function renderInspector(){
 if(!S.project)return;
 const panel=$('#inspector');if(!panel)return;
 if(canvasMenu?.el.id==='inspector-category-menu')closeCanvasMenu();
 for(const section of $$('[data-section][data-open-on-render]',panel))saveSectionState(section);
 const selection=selectionV075(),count=Object.values(selection).reduce((a,b)=>a+b.length,0);
 const scroll=panel.scrollTop;
 if(renderInspectorTabs(panel,selection,count)){updateInspectorSectionTools();return;}
 const source=selectedSourceLeader();
 if(source){renderSourceLeaderInspector(panel,source);arrangeInspectorCategories(panel);return;}
 if(count>1&&S.tool!=='painter'){bulkInspector079();arrangeInspectorCategories(panel);panel.scrollTop=scroll;return;}
 v078RenderInspector();
 if(!count&&readerLayout()){
  const hints=panel.querySelector('.inspector-hints');
  if(hints)hints.innerHTML=`<p>${uiIcon('pan')} Перетащите холст для перемещения.</p><p>${uiIcon('marquee')} Shift + перетаскивание выделяет рамкой.</p>`;
 }
 const n=selected(),b=S.selectedBus&&page().buses.find(b=>b.id===S.selectedBus),edge=S.selectedEdge&&page().edges.find(e=>e.id===S.selectedEdge);
 if(S.tool!=='painter')renderElementIdentity(panel,selectedObject(),n,activeCell());
 if(b){panel.querySelector('[data-section$=":selected-symmetry"]')?.remove();const content=panel.querySelector('[data-section$=":bus-symmetry"] .property-content');if(content&&!S.readOnly){content.insertAdjacentHTML('beforeend',behaviorOption('bus-crossings','Разрешить пересечение ветвей',b.allowCrossings===true,'Выключено: расстояние учитывает всё продолжение ветвей')+(b.mode==='free'?behaviorOption('bus-move-together','Переносить объединённые начала вместе',b.moveTogether!==false,'Любое начало переносит и сворачивает всю общую цепочку'):'')+`<label class="field">Ось симметрии<select id="bus-symmetry-axis"><option value="auto" ${!b.symmetryAxis?'selected':''}>По портам</option><option value="y" ${b.symmetryAxis==='y'?'selected':''}>Сверху и снизу</option><option value="x" ${b.symmetryAxis==='x'?'selected':''}>Слева и справа</option></select></label>${command('bus-symmetry-align','symmetry','Разово выровнять ветви общей гребёнки','Выровнять сейчас','property-wide')}<small>Симметрия принадлежит всей гребёнке. Команда выравнивания использует эту же настройку.</small>`);for(const el of content.querySelectorAll('input,select,button'))el.disabled=!!b.editLocked;}}
 if(edge){panel.insertAdjacentHTML('beforeend',constraintHTML(edge));panel.querySelector('[data-section$=":edge-view"] .property-content')?.insertAdjacentHTML('beforeend',`<p class="property-subtitle">Щелчок по линии выбирает связь целиком. Квадратный маркер выбирает участок; Delete убирает его изгиб. Двойной щелчок — подпись.</p>${S.selectedSegment?command('select-whole-connection','arrow','Вернуться к выбору всей связи','Выбрать всю связь','property-wide'):''}`);}
 if(!S.readOnly&&!activeCell()&&n&&!n.table&&Object.hasOwn(blockFunctions,n.type)){panel.querySelector('#node-type')?.closest('label')?.remove();panel.querySelector('.property-header')?.insertAdjacentHTML('afterend',`<div class="node-type-field"><button id="node-type" type="button" data-action="block-type" aria-label="Тип и форма блока" ${n.editLocked?'disabled':''}>${uiIcon('settings')}<span><strong>${blockFunctions[n.type]}</strong><small>${esc(blockShapeCaption(n))}</small></span></button></div>`);}
 if(!S.readOnly&&n?.type==='decision')panel.querySelector('[data-section$=":branch-symmetry"] .property-content')?.insertAdjacentHTML('beforeend',behaviorOption('node-branch-crossings','Разрешить пересечение ветвей',n.branchCrossings===true,'Выключено: учитываются границы продолжения каждой ветви'));
 if(n?.type==='label'&&!S.readOnly&&!activeCell())panel.insertAdjacentHTML('beforeend',labelProperties(n));
 const drawing=selection.drawing.length===1&&page().drawings.find(s=>s.id===selection.drawing[0]);
 if(drawing&&!S.readOnly&&isClosedDrawing(drawing)){
  const box=drawingBounds(drawing.points);
  panel.querySelector('[data-section$=":drawing-style"]')?.insertAdjacentHTML('afterend',section('drawing-geometry','Размер и положение',`<div class="grid2">${[['x','X'],['y','Y'],['w','Ширина'],['h','Высота']].map(([key,title])=>field(title,'drawing-'+key,Math.round(box[key]),'number')).join('')}</div>${command('drawing-template','blockLibrary','Создать блок из фигуры','Создать пользовательский блок','property-wide')}`,true,'rect'));
  if(drawing.editLocked)for(const input of $$('[id^="drawing-"]',panel))input.disabled=true;
 }
 arrangeInspectorCategories(panel);panel.scrollTop=scroll;
}
function applyTheme(id){const items=selectionItems(),theme=C.THEMES.find(t=>t.id===id);if(items.length<=1)return v078ApplyTheme(id);if(S.readOnly||!theme)return;if(S.selectionCategory==='all'&&new Set(items.map(i=>i.kind)).size>1)return;
 change(()=>{for(const {kind,obj} of items){if(obj.editLocked||S.selectionCategory!=='all'&&S.selectionCategory!==kind&&S.selectionCategory!==(kind==='node'?obj.type:kind))continue;if(kind==='node'){Object.assign(obj,{fill:theme.fill,stroke:theme.stroke,color:theme.color});for(const row of obj.table?.cells||[])for(const c of row)if(c)Object.assign(c,{fill:'transparent',stroke:theme.stroke,color:theme.color});}else if(['edge','bus'].includes(kind))Object.assign(obj,{stroke:theme.stroke,labelColor:theme.color});}});
}
function setBlockTitle(field){
 const node=page().nodes.find(n=>n.id===field.dataset.blockTitle),value=field.value;
 if(!node||node.editLocked||S.readOnly||node.title===value)return;
 const html=textWithLinks(value,textLinksAfterEdit(readTextLinks(node.title,node.html),node.title,value));
 change(()=>{node.title=value;node.html=html;});
}
document.addEventListener('focusout',e=>{if(e.target.matches?.('[data-block-title]'))setBlockTitle(e.target);});
function onChange(e){const el=e.target,id=el.id;
 if(id==='source-leader-style')return setSourceLeaderStyle(selectedSourceLeader(),el.value);
 if(el.matches?.('[data-block-title]'))return setBlockTitle(el);
 if(el.dataset?.sourceMode)return setSourceBadgeMode(el.dataset.sourceMode,el.value);
 if(id==='node-border-width'||id==='node-border-style'){
  const node=selected();if(!node||node.editLocked||S.readOnly)return;
  if(id==='node-border-style'&&Object.hasOwn(borderStyles,el.value))change(()=>node.borderStyle=el.value);
  if(id==='node-border-width'){
   if(!el.value||!el.validity.valid)return renderInspector();
   change(()=>node.borderWidth=Number(el.value));
  }
  return;
 }
 if(el.matches?.('[data-table-title]'))return;
 if(el.dataset?.readinessField){
  if(S.readOnly||!featureEnabled('development'))return;
  const target=readinessTarget(el),task=target&&C.nodeTask(target.node);
  if(!task||target.node.editLocked)return;
  const {readinessField:field,readinessIndex:index,readinessNode:nodeId,readinessPage:pageId}=el.dataset;
  if(field==='state'&&Object.hasOwn(C.taskStates,el.value))task.state=el.value;
  else if(field==='criterion'&&task.checklist[+index])task.checklist[+index].done=el.checked;
  else return;
  change(()=>target.node.task=task);
  const match=$$('[data-readiness-field]',$('#inspector')).find(next=>next.dataset.readinessField===field&&next.dataset.readinessIndex===index&&next.dataset.readinessNode===nodeId&&next.dataset.readinessPage===pageId);
  match?.focus({preventScroll:true});return;
 }
 if(id==='label-mode'){const n=selected();if(n?.type==='label'&&!n.editLocked&&!S.readOnly&&Object.hasOwn(labelModes,el.value))change(()=>{n.labelMode=el.value;});return;}const obj=selectedObject();if(S.selectedEdge&&id.startsWith('edge-')&&page().buses.find(b=>b.id===obj?.bus)?.editLocked){toast('Гребёнка защищена от правки');renderInspector();return;}if(S.readOnly&&!id.startsWith('visibility-')&&!id.startsWith('layout-')&&!el.matches('[data-row-behavior]'))return;
 if(el.dataset.bulkKey){if(el.tagName==='SELECT'&&el.value==='')return;let value=el.value;if(el.type==='number'){value=Number(value);if(!Number.isFinite(value))return;}else if(el.tagName==='SELECT'&&['true','false'].includes(value))value=value==='true';try{const next=C.bulkPatch(page(),selectionV075(),{[el.dataset.bulkKey]:value},S.selectionCategory);if(JSON.stringify(next)===JSON.stringify(page())){renderInspector();return;}change(()=>S.project.pages[S.pageIndex]=next);}catch(err){toast(err.message);renderInspector();}return;}
 if(el.dataset.constraintId){const kind=el.dataset.constraintKind,config=kind==='bus'?page().buses.find(b=>b.id===el.dataset.constraintId):kind==='condition'?page().nodes.find(n=>n.id===el.dataset.constraintId):page().symmetrySets.find(s=>s.id===el.dataset.constraintId);if(!config||constraintProtected(kind,config))return;if(!el.checked){change(()=>S.project.pages[S.pageIndex]=C.releaseSymmetry(page(),config.id,kind));return;}try{const next=C.updateSymmetry(page(),kind,config.id,kind==='bus'?{symmetry:true,autoAlign:true}:kind==='condition'?{branchSymmetry:true}:{enabled:true});change(()=>S.project.pages[S.pageIndex]=next);}catch(err){toast(err.message);renderInspector();}return;}
 if(obj?.editLocked&&!id.startsWith('visibility-')&&!id.startsWith('layout-')&&id!=='element-protected')return;
 if(['drawing-x','drawing-y','drawing-w','drawing-h'].includes(id)&&obj&&isClosedDrawing(obj)){
  const key=id.at(-1),value=Number(el.value);
  if(!Number.isFinite(value)||!el.value.trim())return renderInspector();
  const box=drawingBounds(obj.points);box[key]=key==='w'||key==='h'?Math.max(4,value):value;
  change(()=>obj.points=drawingCorners(box));return;
 }
 if(id==='element-animation'&&obj){
  if(S.selectedEdge&&page().buses.some(b=>b.id===obj.bus&&b.editLocked))return;
  const animation=selected()?'pulse':'flow';
  if(!el.value||el.value===animation)change(()=>{if(el.value)obj.animation=el.value;else delete obj.animation;});
  return;
 }
 if(id==='decision-label-style'&&selected()?.type==='decision'){
  const node=selected(),value=el.value;
  if(['text','emoji'].includes(value)&&value!==(node.decisionLabelStyle||'text'))change(()=>node.decisionLabelStyle=value);
  return;
 }
 if(el.dataset.decisionOutput||id==='edge-decision-result'){
  const edge=page().edges.find(e=>e.id===(el.dataset.decisionOutput||S.selectedEdge));
  if(edge&&!edge.editLocked&&!page().buses.some(b=>b.id===edge.bus&&b.editLocked))change(()=>applyDecisionResult(edge,el.value));
  return;
 }
 if(S.selectedEdge&&id==='edge-label-display'&&obj){
  if(['','text','check','cross'].includes(el.value))change(()=>{if(el.value)obj.labelDisplay=el.value;else delete obj.labelDisplay;});
  return;
 }
 if(S.selectedEdge&&id==='edge-label'&&obj){
  const source=page().nodes.find(n=>n.id===obj.source);
  if(el.value!==C.edgeCaption(obj,source).text)change(()=>setEdgeLabelText(obj,el.value));
  return;
 }
 if(id==='node-type'&&selected()&&['block','decision','comment','note'].includes(selected().type)){if(el.value===selected().type)return;change(()=>S.project.pages[S.pageIndex]=C.convertNode(page(),selected().id,el.value));return;}
 if(['bus-auto-align','bus-align-gap','bus-style','bus-crossings','bus-move-together','bus-symmetry-axis'].includes(id)&&S.selectedBus){
  const b=page().buses.find(b=>b.id===S.selectedBus);if(!b)return;if(id==='bus-auto-align'&&!el.checked){change(()=>S.project.pages[S.pageIndex]=C.releaseSymmetry(page(),b.id,'bus'));return;}
  if((id==='bus-auto-align'||b.symmetry===true||b.autoAlign&&b.symmetry===undefined)&&!['bus-style','bus-move-together'].includes(id)){
   const hub=page().nodes.find(n=>n.id===b.hub),automatic=hub?(['left','right'].includes(C.endpoint(hub,b.port,b.mode==='in'?'left':'right').side)?'y':'x'):(b.orientation==='horizontal'?'x':'y'),opts={persistent:true,gap:b.alignGap||64,axis:b.symmetryAxis||automatic,allowCrossings:b.allowCrossings===true};if(id==='bus-align-gap')opts.gap=Math.max(16,Number(el.value)||64);if(id==='bus-crossings')opts.allowCrossings=el.checked;if(id==='bus-symmetry-axis')opts.axis=el.value==='auto'?automatic:el.value;
   try{const next=C.updateSymmetry(page(),'bus',b.id,{symmetry:true,autoAlign:true,alignGap:opts.gap,symmetryAxis:opts.axis,allowCrossings:opts.allowCrossings});if(id==='bus-symmetry-axis'&&el.value==='auto')delete next.buses.find(n=>n.id===b.id).symmetryAxis;change(()=>S.project.pages[S.pageIndex]=next);}catch(err){toast(err.message);renderInspector();}return;
  }
  change(()=>{if(id==='bus-align-gap')b.alignGap=Math.max(16,Number(el.value)||64);else if(id==='bus-style')b.style=el.value;else if(id==='bus-crossings')b.allowCrossings=el.checked;else if(id==='bus-move-together')b.moveTogether=el.checked;else if(el.value==='auto')delete b.symmetryAxis;else b.symmetryAxis=el.value;});return;
 }
 if(['node-branch-symmetry','node-branch-gap','node-branch-crossings','node-relative-lock'].includes(id)&&selected()){
  const n=selected(),es=page().edges.filter(e=>e.source===n.id&&!e.bus&&!C.edgeRelationship(page(),e)?.annotation);if(id==='node-branch-symmetry'&&!el.checked){change(()=>S.project.pages[S.pageIndex]=C.releaseSymmetry(page(),n.id,'condition'));return;}
  if(id!=='node-relative-lock'&&es.length>1&&(n.branchSymmetry||id==='node-branch-symmetry')){
   const sides=es.map(e=>C.port(n,e.sourcePort).side),opts={persistent:true,gap:n.branchGap||64,axis:n.branchAxis||(sides.includes('left')&&sides.includes('right')?'x':'y'),allowCrossings:n.branchCrossings===true};if(id==='node-branch-gap')opts.gap=Math.max(16,Number(el.value)||64);if(id==='node-branch-crossings')opts.allowCrossings=el.checked;
   try{const next=C.updateSymmetry(page(),'condition',n.id,{branchSymmetry:true,branchGap:opts.gap,branchAxis:opts.axis,branchCrossings:opts.allowCrossings});change(()=>S.project.pages[S.pageIndex]=next);}catch(err){toast(err.message);renderInspector();}return;
  }
  change(()=>{if(id==='node-branch-symmetry')n.branchSymmetry=true;else if(id==='node-branch-gap')n.branchGap=Math.max(16,Number(el.value)||64);else if(id==='node-branch-crossings')n.branchCrossings=el.checked;else setRelativePosition(n,el.checked);});return;
 }
 if(id.startsWith('selected-symmetry-')){
  const ids=selectedConnectionIds(),set=(page().symmetrySets||[]).find(s=>s.edges.length===ids.length&&ids.every(id=>s.edges.includes(id)));if(!set)return;
  if(id.endsWith('persistent')&&!el.checked){change(()=>S.project.pages[S.pageIndex]=C.releaseSymmetry(page(),set.id));return;}
  if(set.enabled!==false||id.endsWith('persistent')){
   const opts={persistent:true,gap:set.gap||64,axis:set.axis||'y',allowCrossings:set.allowCrossings===true};if(id.endsWith('gap'))opts.gap=Math.max(16,Number(el.value)||64);if(id.endsWith('axis'))opts.axis=el.value;if(id.endsWith('crossings'))opts.allowCrossings=el.checked;
   try{const next=C.updateSymmetry(page(),'set',set.id,{enabled:true,gap:opts.gap,axis:opts.axis,allowCrossings:opts.allowCrossings});change(()=>S.project.pages[S.pageIndex]=next);}catch(err){toast(err.message);renderInspector();}return;
  }
  change(()=>{if(id.endsWith('crossings'))set.allowCrossings=el.checked;else if(id.endsWith('gap'))set.gap=Math.max(16,Number(el.value)||64);else if(id.endsWith('axis'))set.axis=el.value;});return;
 }
 return v078OnChange(e);
}
async function action(a){if(a==='project-feature-settings'&&!S.readOnly)return projectFeatureSettings();if(a==='development-tasks'&&featureEnabled('development'))return developmentTasks();if(a==='edit-development-task'&&featureEnabled('development')&&selected())return editDevelopmentTask(page(),selected());if(a==='symbol-text'){const node=selected(),anchor=$('[data-action="symbol-text"]');if(anchor&&node&&!S.readOnly&&!node.editLocked)symbolPicker(anchor,g=>insertNodeSymbol(node,g));return;}if(['selected-symmetry-align','bus-symmetry-align'].includes(a)){if(S.readOnly)return;const b=a==='bus-symmetry-align'&&page().buses.find(b=>b.id===S.selectedBus),ids=b?page().edges.filter(e=>e.bus===b.id).map(e=>e.id):selectedConnectionIds(),opts=b?{persistent:b.symmetry===true,gap:b.alignGap||64,axis:b.symmetryAxis||(b.orientation==='horizontal'?'x':'y'),allowCrossings:b.allowCrossings===true}:{persistent:$('#selected-symmetry-persistent')?.checked!==false,gap:Number($('#selected-symmetry-gap')?.value)||64,axis:$('#selected-symmetry-axis')?.value||'y',allowCrossings:$('#selected-symmetry-crossings')?.checked===true};try{const next=C.setEdgeSymmetry(page(),ids,opts);change(()=>S.project.pages[S.pageIndex]=next);}catch(err){toast(err.message);}return;}
 if(a==='preview')resetConnectionCommand();
 if(a==='application-settings')return applicationSettings();
 if(a==='interface-settings')return interfaceSettings();
 if(a==='block-type')return blockTypeDialog();
 if(a==='bind-comment')return commentBindingDialog(page(),selected());
 if(a==='block-library')return blockLibrary();
 if(a==='review-links')return reviewProjectLinks();
 if(a==='drawing-template'&&!S.readOnly){
  const drawing=page().drawings.find(item=>item.id===S.selectedDrawing);
  if(drawing&&isClosedDrawing(drawing))return blockDesigner(drawingBlockDefinition(drawing));
 }
 if(a==='select-whole-connection'&&S.selectedEdge){selectConnection(page().edges.find(e=>e.id===S.selectedEdge));return;}return v078Action(a);
}
function setEdgeLabelText(edge,value){edge.label=value;if(edge.decisionResult!=='custom')delete edge.decisionResult;}
function finishEdgeLabel(commit=true){
 const edit=quickEdgeEdit;quickEdgeEdit=null;if(!commit)edgePress=null;
 const input=$('#quick-edge-label');if(input){input.onblur=null;input.remove();}
 if(!edit||!commit||S.readOnly)return;
 const edge=page().edges.find(e=>e.id===edit.edge);
 if(!edge||edge.editLocked||page().buses.find(b=>b.id===edge.bus)?.editLocked)return;
 const textChanged=edit.value!==edit.originalText;
 if(!textChanged&&edge.labelSegment===edit.segment)return;
 change(()=>{if(textChanged)setEdgeLabelText(edge,edit.value);edge.labelSegment=edit.segment;edge.labelCentered=true;});
}
function beginEdgeLabel(id,event){if(S.readOnly)return;const edge=page().edges.find(e=>e.id===id);if(!edge||edge.editLocked||page().buses.find(b=>b.id===edge.bus)?.editLocked)return;finishEdgeLabel();finishQuickEdit();const route=S.bundle.routes.get(id),segments=C.routeSegments(route),point=worldPoint(event);if(!segments.length)return;
 const distance=s=>{const dx=s.b.x-s.a.x,dy=s.b.y-s.a.y,t=Math.max(0,Math.min(1,((point.x-s.a.x)*dx+(point.y-s.a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(point.x-s.a.x-dx*t,point.y-s.a.y-dy*t);},segment=[...segments].sort((a,b)=>distance(a)-distance(b))[0];const text=C.edgeCaption(edge,page().nodes.find(n=>n.id===edge.source)).text;quickEdgeEdit={edge:id,segment:segment.index,value:text,originalText:text};const stage=$('#stage'),r=stage.getBoundingClientRect(),input=document.createElement('input');input.id='quick-edge-label';input.type='text';input.value=text;input.setAttribute('aria-label','Подпись на связи');input.placeholder='Подпись · Enter';input.style.left=Math.max(8,Math.min(r.width-248,event.clientX-r.left-110))+'px';input.style.top=Math.max(8,Math.min(r.height-46,event.clientY-r.top-42))+'px';stage.append(input);input.oninput=()=>{if(quickEdgeEdit)quickEdgeEdit.value=input.value;};input.onpointerdown=e=>e.stopPropagation();input.onclick=e=>e.stopPropagation();input.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&(e.code==='KeyS'||e.key?.toLowerCase()==='s'))return;e.stopPropagation();if(e.key==='Enter'){e.preventDefault();finishEdgeLabel();}if(e.key==='Escape'){e.preventDefault();finishEdgeLabel(false);}};input.onblur=()=>finishEdgeLabel();input.focus();input.select();
}
function onDoubleClick(e){
 if(e.target.closest('[data-junction],[data-node-control],[data-source-leader-hit]'))return;
 const badge=e.target.closest('.material-badges[data-source-owner]');
 if(badge){
  if(!e.target.closest('[data-material-action]')){
   const node=page().nodes.find(n=>n.id===badge.dataset.sourceOwner);
   if(node)showNodeMaterials(node);
  }
  return;
 }
 const tag=e.target.closest('.label-node');if(tag&&S.tool==='select'&&!S.readOnly){const node=page().nodes.find(n=>n.id===tag.dataset.node);if(node&&!node.editLocked){e.preventDefault();editText(node);}return;}
 const title=e.target.closest('.table-title');
 if(title&&['select','marquee'].includes(S.tool)){e.preventDefault();beginTableTitle(title,page().nodes.find(n=>n.id===title.closest('[data-node]')?.dataset.node));return;}
 const hit=e.target.closest('[data-segment-edge],[data-edge]');if(hit&&S.tool==='select'){
  const bus=busAtTarget(hit);e.preventDefault();if(bus&&!hit.classList.contains('edge-label'))return selectComb(bus);
  const id=hit.dataset.segmentEdge||hit.dataset.edge;if(quickEdgeEdit?.edge!==id)beginEdgeLabel(id,e);return;
 }
 const drawing=e.target.closest('[data-drawing]');
 if(drawing){const stroke=page().drawings.find(s=>s.id===drawing.dataset.drawing);if(stroke){selectDrawing(stroke);return setInspectorPanelVisible('properties',true);}}
 return v078OnDoubleClick(e);
}
function readerCanvasGesture(e){
 if(!readerLayout()||S.space||e.button!==0||
  e.target.closest('button,a,input,select,textarea,[data-open-material],.material-badges,[data-table-class-controls]'))return false;
 if(e.shiftKey){startSelectionBox(e,e.ctrlKey||e.metaKey);return true;}
 e.preventDefault();closePopover();S.justDragged=false;
 const stage=$('#stage'),initial={...S.view},target=e.target,ctx=operationContext();
 let moved=false;
 startDrag(e,event=>{
  if(!contextCurrent(ctx,true))return;
  const dx=event.clientX-e.clientX,dy=event.clientY-e.clientY;
  if(!moved&&Math.hypot(dx,dy)<4)return;
  moved=true;stage.classList.add('reader-panning');
  S.view.x=initial.x+dx;S.view.y=initial.y+dy;transform({translationOnly:true});
 },event=>{
  stage.classList.remove('reader-panning');
  if(moved||event.type!=='pointerup'||!contextCurrent(ctx,true))return;
  const drawing=target.closest('[data-drawing]');
  if(drawing){const stroke=page().drawings.find(item=>item.id===drawing.dataset.drawing);if(stroke)return selectDrawing(stroke);}
  if(target.closest('[data-node],[data-edge],[data-bus]'))return v078OnPointerDown(e);
  S.selected.clear();S.selectedEdges.clear();S.selectedDrawings.clear();S.selectedBuses.clear();
  S.selectedEdge=S.selectedBus=S.selectedDrawing=null;S.selectionCategory='all';render();
 });
 return true;
}
function onPointerDown(e){
 if(readerCanvasGesture(e))return;
 const current=activeMoveCommand();
 if(current&&e.button===0&&!S.space)return dragMoveCommand(e,current);
 if(sourceLeaderPick&&!sourceLeaderPick.drag&&e.button===0&&!S.space&&contextCurrent(sourceLeaderPick.ctx,true)){
  e.preventDefault();updateSourceLeaderPick(e);finishSourceLeaderPick();return;
 }
 const sourceAnchor=e.target.closest('[data-source-anchor]');if(sourceAnchor&&!S.space)return dragSourceLeader(e,sourceAnchor);
 if(e.button===0&&!S.space&&S.tool!=='pan'){
  const line=e.target.closest('[data-source-leader-hit]');
  if(line&&S.tool==='select'&&!S.pendingPort){e.preventDefault();return selectSourceLeader(line.dataset.sourceLeaderHit);}
  if(sourceLeaderSelection){sourceLeaderSelection=null;renderSourceLeaders();renderInspector();}
 }
 const control=e.target.closest('[data-node-control]');
 if(control&&e.button===0&&!S.space&&S.tool!=='pan'){
  if(['select','marquee'].includes(S.tool)&&!S.pendingPort&&!S.placement)dragNodeControl(e,control);
  return;
 }
 const title=document.activeElement;if(title?.dataset?.blockTitle){const target=e.target.closest('[data-node]')?.dataset.node;setBlockTitle(title);if(!e.target.isConnected&&target){focusNode(target);return;}}
 const badge=e.target.closest('.material-badges[data-source-owner]');
 if(badge&&!S.space&&e.button!==1){
  const side=e.target.closest('[data-source-resize]')?.dataset.sourceResize;
  return side?resizeSourceBadge(e,badge,side):startSourceBadgeDrag(e,badge);
 }
 if(e.target.closest('#quick-edge-label,[data-table-title],[data-source-toggle],[data-table-class-controls],[data-node-sheet],[data-label-command],#label-scope'))return;if(quickEdgeEdit)finishEdgeLabel();
 const drawing=e.target.closest('[data-drawing]'),stroke=drawing&&page().drawings.find(s=>s.id===drawing.dataset.drawing);
 const add=e.shiftKey||e.ctrlKey||e.metaKey;
 if(stroke&&e.button===0&&!S.space&&(S.tool==='select'||S.tool==='marquee'&&!add&&selectionV075().drawing.includes(stroke.id))){
  e.preventDefault();finishQuickEdit();selectDrawing(stroke,add);
  if(!add)startDrawingDrag(e,stroke,drawing.dataset.drawingResize);
  return;
 }
 if(S.pendingPort&&!S.readOnly&&S.tool==='select'&&e.button===0&&!S.space&&finishConnectionJunction(e,e.target)){
  e.preventDefault();return;
 }
 if(S.pendingPort&&!S.readOnly&&S.tool==='select'&&e.button===0&&!S.space&&isConnectionSpace(e.target)){
  e.preventDefault();
  if(S.connectionMode==='block')placeConnectedBlock(e);
  return;
 }
 if(e.altKey)return v078OnPointerDown(e);
 if(S.tool==='select'&&e.button===0&&!S.space&&!e.target.closest('.edge-label')&&e.target.closest('[data-edge],[data-bus]')&&busAtTarget(e.target)){
  edgePress=null;return v078OnPointerDown(e);
 }
 const hit=e.target.closest('[data-segment-edge],[data-edge]'),grip=hit?.classList.contains('segment-grip');if(hit&&S.tool==='select'&&e.button===0&&!S.space&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey){const id=hit.dataset.segmentEdge||hit.dataset.edge,now=performance.now(),previous=edgePress;edgePress=grip?null:{id,time:now,x:e.clientX,y:e.clientY};if(previous?.id===id&&now-previous.time<400&&Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<6){edgePress=null;e.preventDefault();beginEdgeLabel(id,e);return;}if(!grip&&!hit.classList.contains('edge-label')&&S.selectedEdge===id&&!S.selectedSegment){e.preventDefault();return;}}else edgePress=null;
 const segment=e.target.closest('[data-segment-edge]');if(segment&&S.tool==='select'&&e.button===0&&!S.space){const edge=page().edges.find(q=>q.id===segment.dataset.segmentEdge);if(!edge)return;if(segment.classList.contains('segment-grip'))return v074OnPointerDown(e);e.preventDefault();selectConnection(edge,e.shiftKey||e.ctrlKey||e.metaKey);return;}
 const label=e.target.closest('.edge-label[data-edge]');
 if(label&&S.selectedEdge===label.dataset.edge&&!S.readOnly&&e.button===0&&!e.altKey&&!e.shiftKey){
  const edge=page().edges.find(q=>q.id===label.dataset.edge);
  if(edge&&!edge.editLocked&&!page().buses.find(b=>b.id===edge.bus)?.editLocked)return dragEdgeLabel(e,edge);
 }
 return v078OnPointerDown(e);
}
function dragEdgeLabel(e,edge){
 e.preventDefault();
 const start=worldPoint(e),initial=S.display,base={x:edge.labelOffsetX||0,y:edge.labelOffsetY||0},ctx=operationContext(),version=S.editVersion;
 const current=()=>contextCurrent(ctx,true)&&S.editVersion===version&&page().edges.includes(edge);
 let offsets;
 startDrag(e,event=>{
  if(!current())return;
  const point=worldPoint(event),dx=point.x-start.x,dy=point.y-start.y;
  if(!offsets&&Math.hypot(dx,dy)*S.view.z<3)return;
  offsets={labelOffsetX:base.x+dx,labelOffsetY:base.y+dy};
  S.display={...initial,edges:initial.edges.map(shown=>shown.id===edge.id?{...shown,...offsets}:shown)};
  renderEdges();
 },event=>{
  if(!offsets)return;
  suppressCanvasControlClick=e.pointerId;
  if(event.type==='pointerup'&&current())change(()=>Object.assign(edge,offsets));
  else if(!S.home)renderScene();
 });
}
function onKey(e){
 if(e.key==='Escape'&&moveCommand&&!currentModal){e.preventDefault();cancelMoveCommand();return;}
 if(e.key==='Escape'&&!currentModal&&cancelCanvasGesture()){e.preventDefault();return;}
 const source=selectedSourceLeader();
 if(source&&!currentModal&&!canvasMenu){
  if(e.key==='Escape'){e.preventDefault();sourceLeaderSelection=null;render();return;}
  if(!e.target.closest?.('input,select,textarea,[contenteditable=true]')){
   if(['Delete','Backspace'].includes(e.key)){e.preventDefault();detachSourceLeader(source);return;}
   if(e.key.startsWith('Arrow')){e.preventDefault();return;}
  }
 }
 if(e.key==='Escape'&&cancelNodeControlDrag){e.preventDefault();cancelNodeControlDrag();return;}
 if((e.key===' '||e.key==='Enter')&&e.target.closest?.('[data-node-control],#move-command button,#inspector-section-tools button'))return;
 if(e.key==='Escape'&&sourceLeaderPick){e.preventDefault();stopSourceLeader();return;}if(diagramClipboardKey(e))return;if(e.key==='Escape'&&cancelSourceBadgeDrag){e.preventDefault();cancelSourceBadgeDrag();return;}if(e.key==='Escape'&&$('#draft-resume')){e.preventDefault();$('#draft-resume').click();return;}if(e.key==='Escape'&&closeCanvasMenu(true)){e.preventDefault();return;}if(e.key==='Escape'&&!currentModal&&(S.pendingPort||S.portGesture||S.addingBusPair||S.addingBus)){e.preventDefault();cancelConnectionCommand();return;}if(e.key==='Escape'&&!currentModal&&!S.placement&&currentLabelScope()&&!quickEdgeEdit){e.preventDefault();closeLabelScope();return;}if((e.ctrlKey||e.metaKey)&&(e.code==='KeyS'||e.key?.toLowerCase()==='s')&&S.project&&!S.home){e.preventDefault();if(currentModal){toast('Сначала примените или отмените изменения в открытом окне.');return;}saveDocument(e.shiftKey).catch(err=>toast(err.message,9000));return;}if(e.key==='Escape'&&quickEdgeEdit){e.preventDefault();finishEdgeLabel(false);return;}return v078OnKey(e);
}
function renderEdges(){
 v076RenderEdges();updateNodeControls();
 const root=$('#edges');if(!root||!S.bundle)return;
 const edges=new Map(page().edges.map(edge=>[edge.id,edge]));
 for(const path of $$('.edge[data-edge]',root))path.style.strokeWidth=(edges.get(path.dataset.edge)?.width||2)+'px';
 for(const label of $$('.edge-label[data-edge]',root)){
  const edge=edges.get(label.dataset.edge);
  label.style.fill=edge?.labelColor||'';label.style.fontSize=edge?.fontSize?edge.fontSize+'px':'';
 }
 const pathLabel=readerLayout()?'Связь':'Связь целиком. Двойной щелчок — подпись';
 for(const hit of $$('.edge-hit',root)){
  const label=hit.dataset.edge?edges.get(hit.dataset.edge)?.bus?'Гребёнка. Alt + щелчок — выбрать отдельную связь':pathLabel:
   'Связь. Alt + щелчок — выбрать среди совпавших';
  hit.setAttribute('aria-label',label);
 }
 for(const hit of $$('.segment-hit',root))hit.setAttribute('aria-label',pathLabel);
 for(const grip of $$('.segment-grip',root)){
  grip.dataset.segmentGrip='true';grip.setAttribute('aria-label','Участок связи: переместить или удалить изгиб');
 }
}
document.addEventListener('click',e=>{const open=e.target.closest('[data-open-constraint-bus]'),setButton=e.target.closest('[data-open-constraint-set]'),conditionButton=e.target.closest('[data-open-constraint-condition]'),remove=e.target.closest('[data-remove-constraint]');if(open){const b=page().buses.find(b=>b.id===open.dataset.openConstraintBus);if(b)selectComb(b);}if(setButton){const set=page().symmetrySets.find(s=>s.id===setButton.dataset.openConstraintSet);if(set){S.selected.clear();S.selectedBuses.clear();S.selectedBus=S.selectedEdge=S.selectedSegment=null;S.selectedEdges=new Set(set.edges);render();}}if(conditionButton){S.selectedEdges.clear();S.selectedBuses.clear();S.selectedBus=S.selectedEdge=S.selectedSegment=null;S.selected=new Set([conditionButton.dataset.openConstraintCondition]);render();}if(remove&&!S.readOnly){const config=page().symmetrySets.find(s=>s.id===remove.dataset.removeConstraint);if(config&&!constraintProtected('set',config))change(()=>{const next=C.releaseSymmetry(page(),config.id);next.symmetrySets=next.symmetrySets.filter(s=>s.id!==config.id);S.project.pages[S.pageIndex]=next;});}});
document.addEventListener('selectstart',e=>{const el=e.target.nodeType===1?e.target:e.target.parentElement;if(!el?.closest('input,textarea,[contenteditable="true"]'))e.preventDefault();});
document.addEventListener('dragstart',e=>{if(e.target.closest?.('#app'))e.preventDefault();});
document.addEventListener('input',e=>{if(e.target.matches('[data-table-title]'))setTableTitle(e.target);});
document.addEventListener('focusout',e=>{if(e.target.matches('[data-table-title]'))delete e.target.dataset.titleChanged;});
document.addEventListener('contextmenu',e=>{
 const el=e.target.closest('#app input,#app textarea,#app [contenteditable=true],#modal-root input,#modal-root textarea,#modal-root [contenteditable=true]');
 if(!el||el.disabled||el.readOnly||el.closest('#table-grid'))return;
 const insert=captureSymbolInsertion(el);if(!insert)return;
 e.preventDefault();e.stopPropagation();
 const point={x:e.clientX,y:e.clientY},menu=openCanvasMenu('text-context',contextCommand('Вставить символ…','symbol','data-text-symbol'),point.x,point.y,()=>el.focus());
 $('button',menu).onclick=()=>symbolPicker(point,insert,()=>el.focus());
},true);

window.Studio={ready:editorReady,reserveDocumentOpen,openDocumentText,activeCell,applyTheme,selectedConnectionIds,selectionV075,deleteSelectionV075,selectFolder,onChange,nodeStateIcons,requestMaterialRemoval,projectMenu,closeProject,collapsedRows,toggleRow,setRowControl,jumpToNode,editMaterial,openRecentDocument,locationText,deleteSegment,measureNode,materialChip,fileIcon,fileType,materialLocation,materialExternal,jumpToCell,measureCell,setTool,renderInspector,renderEdges,uiIcon,pagesDialog,searchDialog,checkHTTP,checkMaterial,checkAllMaterials,materialCheckDialog,renderGuides,highlightCommonPorts,state:S,Core:C,init,home,render,fit,focusNode,action,save,saveDocument,makeNode,addNode,tableEditor,registry,preparePrint,exportHTML,exportJSON,portableProject,openMaterial,showNodeMaterials,change,uploadFile,assetURL,normalize,cleanHTML,groupsDialog,groupEditor,arrangeSelection,addRoutePoint,resetRoute,nudge,parseDocumentText,openDocumentFile,activateDocument,buildDocumentHTML,bindFolder,resolveMaterial,toggleNode,connectPorts,choosePort,undo,redo,combineSelected,tableHTML,sceneBounds,get document(){return DOC;}};
init();
