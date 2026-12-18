/* ZIP export for the server editor, desktop editor and saved editable HTML.
   All file resolution happens in the caller, before the document copy is changed. */
const ProjectZip=(()=>{
 const utf8=new TextEncoder();
 const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;
  return n;
 });
 // Use the classic ZIP format with UTF-8 filenames. Keep media as Blobs, so
 // creating a ZIP does not require a second, contiguous copy of every file.
 const limit=0xffffffff;
 function checkSize(n){if(n>=limit)throw Error('Размер превышает возможности ZIP без ZIP64. Разделите проект на части меньше 4 ГБ.');}
 async function pack(files,root,progress){
  if(files.size>=65535)throw Error('Слишком много файлов для ZIP без ZIP64');
  const records=[],directory=[];
  let offset=0,dirSize=0,i=0;
  for(const [path,file] of files){
   progress(++i,files.size,path);
   const name=utf8.encode(root+'/'+path);
   if(name.length>65535)throw Error('Слишком длинное имя файла');
   checkSize(file.size);
   let crc=0xffffffff,sz=0;
   for await(const part of file.stream()){
    for(let k=0;k<part.length;k++)crc=crcTable[(crc^part[k])&255]^(crc>>>8);
    sz+=part.length;
   }
   if(sz!==file.size)throw Error('Изменился размер файла «'+path+'». Повторите экспорт.');
   let content=file,method=0;
   if(/\.(?:html?|js|json|txt|css|md|xml|svg)$/i.test(path)&&typeof CompressionStream!=='undefined'){
    let filter;
    try{filter=new CompressionStream('deflate-raw');}catch{}
    if(filter){
     const result=await new Response(file.stream().pipeThrough(filter)).blob();
     if(result.size<sz){content=result;method=8;}
    }
   }
   const date=new Date(file.lastModified||Date.now());
   const local=new DataView(new ArrayBuffer(30)),entry=new DataView(new ArrayBuffer(46));
   local.setUint32(0,0x04034b50,true);
   local.setUint16(4,20,true);
   local.setUint16(6,0x0800,true);
   local.setUint16(8,method,true);
   local.setUint16(10,(date.getHours()<<11)|(date.getMinutes()<<5)|(date.getSeconds()>>1),true);
   local.setUint16(12,(Math.max(0,Math.min(127,date.getFullYear()-1980))<<9)|((date.getMonth()+1)<<5)|date.getDate(),true);
   local.setUint32(14,~crc,true);
   local.setUint32(18,content.size,true);
   local.setUint32(22,sz,true);
   local.setUint16(26,name.length,true);
   entry.setUint32(0,0x02014b50,true);
   entry.setUint16(4,20,true);
   new Uint8Array(entry.buffer,6,26).set(new Uint8Array(local.buffer,4,26));
   entry.setUint32(42,offset,true);
   records.push(local,name,content);directory.push(entry,name);
   offset+=local.byteLength+name.length+content.size;
   dirSize+=entry.byteLength+name.length;
   checkSize(offset+dirSize+22);
  }
  const end=new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,i,true);end.setUint16(10,i,true);
  end.setUint32(12,dirSize,true);end.setUint32(16,offset,true);
  return new Blob([...records,...directory,end],{type:'application/zip'});
 }
 const basename=s=>String(s||'').split(/[\\/]/).at(-1);
 const reserved=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
 function filename(raw){
  let s=String(raw||'').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim().replace(/[. ]+$/,'');
  if(reserved.test(s)||/^%2e/i.test(s))s='_'+s;
  const suffix=s.match(/\.[a-z0-9]{1,12}$/i)?.[0]||'';
  if(utf8.encode(s).length>180){
   const {read}=utf8.encodeInto(s,new Uint8Array(166));
   s=s.slice(0,read).replace(/[. ]+$/,'')+suffix;
  }
  return s||'Проект';
 }
 const fold=s=>s.normalize('NFC').toLowerCase();
 function relative(raw){
  const parts=String(raw||'').replaceAll('\\','/').replace(/^(\.\/)+/,'').split('/');
  if(parts.some(p=>!p||p==='.'||p==='..'||filename(p)!==p))return '';
  return parts.join('/');
 }
 // Treat a file and directory with the same name as a conflict even on a
 // case-sensitive host. Unpacking must work on Windows too.
 function names(){
  const files=new Set(),dirs=new Set();
  return path=>{
   const parts=path.split('/'),last=parts.pop();
   let parent='';
   for(const dir of parts){
    const base=parent+dir;let next=base;
    for(let n=2;files.has(fold(next));n++)next=base+' ('+n+')';
    dirs.add(fold(next));parent=next+'/';
   }
   const ext=last.match(/\.[^.]+$/)?.[0]||'';
   let value=parent+last;
   for(let n=2;files.has(fold(value))||dirs.has(fold(value));n++){
    value=parent+last.slice(0,last.length-ext.length)+' ('+n+')'+ext;
   }
   files.add(fold(value));return value;
  };
 }
 function sources(p){
  const tasks=[];
  for(const m of p.materials){
   if(['page','node','cell','html'].includes(m.kind)||m.url?.startsWith('data:page/id,'))continue;
   for(const preview of [false,true]){
    const path=preview?m.previewPath:m.path,native=preview?m.previewNativePath:m.nativePath;
    const asset=preview?m.previewAsset:m.asset,url=preview?m.previewURL:m.url;
    if(!path&&!native&&!asset&&(preview||url||m.kind==='link'))continue;
    const name=basename(path||native||(!preview&&m.filename)||asset)||(preview?'Предпросмотр.pdf':'Файл');
    tasks.push({m,preview,path:relative(path),native,asset,name,key:m.id+(preview?':preview':'')});
   }
  }
  return tasks;
 }
 async function fromFolder(folder,path){
  if(!folder||!path)return null;
  if(folder.files?.has(path))return folder.files.get(path);
  if(!folder.root)return null;
  const parts=path.split('/'),file=parts.pop();
  let dir=folder.root;
  for(const part of parts)dir=await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(file)).getFile();
 }
 async function read(task,doc,folder){
  const {m,key,preview,path,asset,native}=task;
  if(nativeAvailable()&&(native||materialPath(m,preview))){
   try{
    const url=await nativeSourceURL(m,preview),res=await fetch(url,{cache:'no-store'});
    if(res.ok)return await res.blob();
   }catch{}
  }
  const handle=doc.sourceHandles?.get(key);
  if(handle){
   try{return await handle.getFile();}catch{}
  }
  if(doc.sessionFiles.has(key))return doc.sessionFiles.get(key);
  // No ambient file: access in browsers. Only use the selected root, the
  // document's granted handles, or explicitly selected replacement files.
  if(path){
   const local=await fromFolder(folder||doc,path).catch(()=>null);
   if(local)return local;
   if(folder){
    const previous=await fromFolder(doc,path).catch(()=>null);
    if(previous)return previous;
   }
  }
  if(asset){
   if(!S.server)return dbGet('asset:'+asset);
   const url=legacyAssetURL(m,preview);
   if(url.startsWith('/media/')){
    const res=await fetch(url,{cache:'no-store'});
    if(res.ok)return res.blob();
   }
  }
  return null;
 }
 async function collect(p,tasks,extras,progress){
  const files=new Map(),allocate=names();
  const base=filename(p.title),editor=allocate(base+'.html'),viewer=allocate(base+' — просмотр.html');
  const used=new Set([editor,viewer]),extraPaths=new Map(extras.map(item=>[item.path,item]));
  delete p.deletedMaterials;delete p.portableAssets;delete p.materialBaseURL;
  for(const task of tasks){
   const {m,preview,name,path,file}=task;
   const dest=allocate(path||((preview?'Предпросмотр/':'Материалы/')+filename(name)));
   files.set(dest,file);
   if(path)used.add(path);
   if(preview){m.previewPath=dest;delete m.previewURL;}
   else{m.path=dest;m.filename=basename(dest);m.size=file.size;delete m.url;}
  }
  for(const m of p.materials){
   for(const field of ['nativePath','previewNativePath','nativeOpenURL','asset','previewAsset','baseVersion'])delete m[field];
   if(m.kind==='html'&&m.htmlSource){
    const file=filename(basename(m.filename)||m.title||'Демо');
    const dest=allocate(/\.html?$/i.test(file)?file:file+'.html');
    // The standalone HTML may have been edited since it was embedded.
    // Keep that file as well as the embedded snapshot in the diagram.
    const original=extraPaths.get(dest);
    files.set(dest,original?(original.file||await original.handle.getFile()):new Blob([m.htmlSource],{type:'text/html'}));
    used.add(dest);
    m.filename=dest;
   }
  }
  for(const item of extras){
   if(used.has(item.path))continue;
   if(relative(item.path)!==item.path||allocate(item.path)!==item.path)
    throw Error('Конфликт имён при переносе «'+item.path+'». Переименуйте файл или отключите дополнительные файлы.');
   files.set(item.path,item.file||await item.handle.getFile());
  }
  progress(0,files.size+2,'Подготовка схемы');
  files.set(editor,new Blob([await buildDocumentHTML(p,{editableHTML:true})]));
  files.set(viewer,new Blob([await buildDocumentHTML(p)]));
  return files;
 }
 // A library contains copies only. Never resolve a destination against
 // a native path from a document, including a document opened from HTML.
 function folderChoice(material={}){
  const policy=material.library?.mode,custom=material.library?.folder;
  return `<div class="library-choice">
   <label>Папка в библиотеке<select data-library-mode>
    <option value="path">По исходному пути</option>
    <option value="sheet" ${policy==='sheet'?'selected':''}>По схеме</option>
    <option value="custom" ${policy==='custom'?'selected':''}>Своя папка</option>
   </select></label>
   <input data-library-folder aria-label="Подпапка библиотеки" placeholder="Инструкции/Регистрация" maxlength="160" value="${esc(typeof custom==='string'?custom:'')}" ${policy==='custom'?'':'hidden'}>
   <small class="muted" data-library-info></small>
  </div>`;
 }
 function folderInput(root,material,attachNodeId){
  const mode=$('[data-library-mode]',root),field=$('[data-library-folder]',root),info=$('[data-library-info]',root);
  const explain=()=>{
   field.hidden=mode.value!=='custom';
   info.textContent=mode.value==='sheet'?'Папка первого листа с привязкой. '+
    (material?.id?destination(material,{mode:'sheet'}):attachNodeId?page().title:'До привязки — «Без привязки».'):
    mode.value==='custom'?'Разделяйте названия папок косой чертой, например «Инструкции/Этап 1».':
    'Повторить подпапки проекта. Для файла без подпапки — «Документы».';
  };
  mode.onchange=explain;field.oninput=()=>field.setCustomValidity('');explain();
  return ()=>{
   const value={mode:mode.value};
   if(value.mode==='custom'){
    value.folder=relative(field.value.trim());
    if(!value.folder||value.folder.length>160){
     field.setCustomValidity('Введите относительную папку без .. и специальных символов. Например, Инструкции/Регистрация');
     field.reportValidity();return null;
    }
   }
   return value;
  };
 }
 function destination(m,policy=m.library,sheets=usage(m.id)){
  if(policy?.mode==='custom')return relative(policy.folder);
  if(policy?.mode==='sheet')return sheets.length?filename(sheets[0].page):'Без привязки';
  return relative(m.path).split('/').slice(0,-1).join('/')||(m.kind==='html'?'Демо':'Документы');
 }
 function libraryIndex(title,rows){
  const link=path=>esc(path.split('/').map(encodeURIComponent).join('/'));
  const groups=new Map();
  for(const item of rows){
   if(!groups.has(item.dir))groups.set(item.dir,[]);
   groups.get(item.dir).push(item);
  }
  const folders=[...groups.keys()].sort((a,b)=>a.localeCompare(b,'ru',{numeric:true}));
  const sections=folders.map((dir,i)=>`<section id="g${i}"><h2>${esc(dir.split('/').join(' › '))}</h2>${groups.get(dir).map(it=>`<article>
   <div><a href="${link(it.file)}">${esc(it.title)}</a><small>${esc(basename(it.file))}</small></div>
   <span>${esc(it.sheets.join(' · '))}</span>
   ${it.preview?`<a href="${link(it.preview)}" target="_blank" rel="noopener">Просмотр ↗</a>`:'<span></span>'}
  </article>`).join('')}</section>`).join('');
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Библиотека · ${esc(title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#183251;background:#f6f9fd;font:15px/1.5 system-ui,sans-serif}
main{max-width:1160px;margin:auto;padding:30px 4vw}header{color:#466589;font-weight:600}h1{font-size:clamp(23px,3vw,34px);line-height:1.2;margin:8px 0 20px}
a{color:#1751ac;text-decoration:none}a:hover{text-decoration:underline}input{width:100%;border:1px solid #becfe6;border-radius:10px;padding:12px 14px;font:inherit}
.layout{display:grid;grid-template-columns:24% 1fr;gap:26px;margin-top:24px}nav{align-self:start;display:grid;gap:5px}
nav a{padding:9px 10px;background:#e8f0fc;border-radius:7px;overflow-wrap:anywhere}
section{margin-bottom:20px;overflow:hidden;border:1px solid #dfe7f3;border-radius:10px;background:white}
h2{font-size:16px;background:#ebf2fc;padding:11px 15px;margin:0}article{display:grid;align-items:center;gap:16px;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr) auto;padding:13px 15px;border-top:1px solid #e6edf7}
[hidden]{display:none}article a{font-weight:600}small,article span{display:block;color:#546984;font-size:13px}h1,h2,article{overflow-wrap:anywhere}
@media(max-width:720px){.layout,article{grid-template-columns:1fr;gap:8px}article span:empty{display:none}nav{margin-bottom:12px}}
</style><main><header>Библиотека документов · ${rows.length}</header><h1>${esc(title)}</h1>
<input type="search" placeholder="Поиск по документам, папкам и листам" aria-label="Поиск">
<div class="layout"><nav>${folders.map((dir,i)=>`<a href="#g${i}">${esc(dir)} · ${groups.get(dir).length}</a>`).join('')}</nav><div>${sections}<p hidden>Документы не найдены</p></div></div></main>
<script>document.querySelector('input').oninput=e=>{
 const q=e.target.value.trim().toLowerCase();
 let n=0;
 document.querySelectorAll('section').forEach((section,i)=>{
  let found=0;
  const link=document.querySelectorAll('nav a')[i];
  for(const row of section.querySelectorAll('article')){
   row.hidden=!(link.textContent+' '+row.textContent).toLowerCase().includes(q);
   if(!row.hidden)found++;
  }
  section.hidden=link.hidden=!found;n+=found;
 });
 document.querySelector('p').hidden=!!n;
};<\/script></html>`;
 }
 function libraryFiles(title,items,tasks){
  const files=new Map(),allocate=names(),rows=[],index=allocate('index.html');
  for(const item of items){
   const {m,sheets,dir}=item,task=tasks.find(t=>!t.preview&&t.m.id===m.id);
   const name=filename(task?.name||basename(m.filename)||m.title);
   const file=allocate(dir+'/'+(task||/\.html?$/i.test(name)?name:name+'.html'));
   files.set(file,task?.file||new Blob([m.htmlSource],{type:'text/html'}));
   const pdf=tasks.find(t=>t.preview&&t.m.id===m.id);
   const preview=pdf?allocate('Предпросмотр/'+dir+'/'+filename(pdf.name)):'';
   if(pdf)files.set(preview,pdf.file);
   rows.push({dir:file.split('/').slice(0,-1).join('/'),file,preview,sheets,title:m.title||name});
  }
  files.set(index,new Blob([libraryIndex(title,rows)],{type:'text/html'}));
  return files;
 }
 async function writeFolder(parent,base,files,progress){
  for await(const name of parent.keys())if(fold(name)===fold(base))throw Error('«'+base+'» уже существует. Выберите другое имя.');
  const root=await parent.getDirectoryHandle(base,{create:true});
  let i=0;
  for(const [path,file] of files){
   progress(++i,files.size,path);
   const parts=path.split('/'),name=parts.pop();
   let dir=root;
   for(const part of parts)dir=await dir.getDirectoryHandle(part,{create:true});
   const handle=await dir.getFileHandle(name,{create:true});
   if((await handle.getFile()).size)throw Error('Файл «'+path+'» уже существует.');
   const out=await handle.createWritable();
   await file.stream().pipeTo(out);
  }
 }

 function open(library=false){
  if(S.readOnly||!S.project)return;
  commitActiveEditors();
  const ctx=operationContext(),snapshot=documentSnapshot(),jobs=sources(snapshot);
  const links=snapshot.materials.filter(m=>httpURL(m.url)||httpURL(m.previewURL)).length;
  const previews=jobs.filter(j=>j.preview).length;
  const back=registryReturn();
  const fileIds=new Set(jobs.filter(j=>!j.preview).map(j=>j.m.id));
  const items=library?snapshot.materials.filter(m=>fileIds.has(m.id)||m.kind==='html'&&m.htmlSource).map(m=>{
   const uses=usage(m.id);
   return {m,dir:destination(m,m.library,uses),sheets:[...new Set(uses.map(e=>e.page))]};
  }):[];
  const catalog=library?`<div class="library-summary">
   <strong>Документы и папки</strong><small>Копии и каталог index.html. Оригиналы и схема останутся на месте. Веб-ссылки и внутренние переходы пропускаются.</small>
   <div class="row wrap"><select id="lib-layout" aria-label="Распределение файлов">
    <option value="saved">Как при импорте</option><option value="sheet">По схеме</option><option value="path">По исходному пути</option></select>
    <input id="lib-search" type="search" placeholder="Поиск по документам и папкам"><span id="lib-count"></span></div>
   <div id="lib-items">${items.map(({m,dir,sheets})=>`<div class="library-item">
    <label><input type="checkbox" checked><span>${esc(m.title||m.filename)}<small>${esc(sheets.join(' · ')||'Без привязки')}</small></span></label>
    <input aria-label="Папка для ${esc(m.title||m.filename)}" data-lib-dir maxlength="160" value="${esc(dir)}" placeholder="Инструкции/Этап 1">
   </div>`).join('')||'Сначала добавьте в материалы хотя бы один файл.'}</div>
   <small>Папки можно изменить для этой сборки. Вложенность задайте через /.</small>
  </div>`:'';
  const direct=library&&window.isSecureContext&&typeof window.showDirectoryPicker==='function';
  const glossary=!library&&snapshot.glossary?.length?StudioTerms.used(snapshot):null;
  const body=modal(library?'Собрать библиотеку':'Экспорт проекта в ZIP',`
   <div class="zip-project">
    <label class="field">${library?'Название библиотеки':'Название архива и папки'}<input id="zip-name" value="${esc(filename(library?'Библиотека — '+snapshot.title:snapshot.title))}"></label>
    ${library?catalog:`
    <div><strong>Схема для редактирования и просмотра</strong>
    <p>Оригиналов в реестре — ${jobs.length-previews}. Предпросмотров — ${previews}. Локальные файлы будут доступны по относительным путям.</p>
    ${links?'<p>Веб-ссылки сохранятся адресами. Для них потребуется интернет.</p>':''}</div>`}
    ${glossary?`<label class="geometry-check"><input id="zip-used-terms" type="checkbox" checked> Только используемые термины и сокращения · ${glossary.length} из ${snapshot.glossary.length}</label>`:''}
    <div class="zip-folder"><div class="row wrap"><button id="zip-root">${uiIcon('folderAdd')} Выбрать папку проекта…</button><span id="zip-folder-name"></span></div>
    <p class="muted" id="zip-help">Если браузер не может прочитать файлы, выберите папку, где лежит схема. Файлы из других мест можно указать отдельно.</p>
    <label hidden id="zip-extras-label"><input type="checkbox" id="zip-extras"> Включить также остальные файлы выбранной папки и её подпапок</label></div>
    <div id="zip-status" role="status" aria-live="polite"></div>
    <div id="zip-missing"></div>
   </div>`, `${direct?'<button id="lib-write">Создать в папке…</button>':''}<button class="primary" id="zip-create">Скачать ZIP</button>`,!library);
  if(library){
   body.parentElement.classList.add('library-dialog');
   currentModal.onDismiss=()=>restoreRegistry(back);
  }
  const modalRef=currentModal,dialog=body.parentElement;
  const active=()=>currentModal===modalRef&&contextCurrent(ctx);
  const btn=$('#zip-create',dialog),root=$('#zip-root',dialog),extra=$('#zip-extras',body);
  const status=$('#zip-status',body),missing=$('#zip-missing',body),name=$('#zip-name',body);
  const rows=$$('.library-item',body);
  const selected=()=>items.flatMap((it,i)=>$('input[type=checkbox]',rows[i]).checked?[{...it,dir:relative($('[data-lib-dir]',rows[i]).value.trim()),row:rows[i]}]:[]);
  function refresh(){
   if(!library)return;
   const q=fold($('#lib-search',body).value.trim());
   for(const row of rows)row.hidden=!fold(row.textContent+' '+$('[data-lib-dir]',row).value).includes(q);
   const count=selected().length;
   $('#lib-count',body).textContent='Выбрано '+count+' из '+items.length;
   btn.disabled=!count;
   if(direct)$('#lib-write',dialog).disabled=!count;
  }
  if(library){
   $('#lib-layout',body).onchange=e=>{
    items.forEach((it,i)=>{
     const input=$('[data-lib-dir]',rows[i]);
     input.value=e.target.value==='saved'?it.dir:destination(it.m,{mode:e.target.value});
     input.setCustomValidity('');
    });
    refresh();
   };
   body.addEventListener('input',e=>{
    if(e.target.matches('[data-lib-dir]'))e.target.setCustomValidity('');
    if(!e.target.matches('[data-lib-dir],#lib-layout'))refresh();
   });
   refresh();
  }
  let folder=null,addons=[];
  const busy=value=>{
   for(const el of $$('button:not([data-close]),input,select',dialog))el.disabled=value;
  };
  const report=(msg,warn=false)=>{
   status.classList.toggle('warn',warn);status.textContent=msg;
  };
  root.onclick=async()=>{
   try{
    const choice=await selectFolder();
    if(!choice||!active())return;
    folder=choice;addons=[];extra.checked=false;
    if(!library&&name.value===filename(snapshot.title))name.value=filename(choice.name);
    $('#zip-folder-name',body).textContent=choice.name;
    $('#zip-extras-label',body).hidden=library;
    $('#zip-help',body).hidden=true;
    missing.replaceChildren();report('Выбрана папка для чтения оригиналов и предпросмотров.');
   }catch(e){if(active())report(e.message,true);}
  };
  extra.onchange=async()=>{
   addons=[];
   if(!extra.checked){report('Будут собраны только файлы из реестра и схема.');return;}
   busy(true);
   try{
    addons=folder.root?await folderEntries(folder.root):[...folder.files].map(([path,file])=>({path,file}));
    report('В папке файлов — '+addons.length+'. Проверьте, что в ней нет посторонних документов и старых архивов.');
   }catch(e){extra.checked=false;report(e.message,true);}
   finally{if(active())busy(false);}
  };
  function showMissing(failed){
   report('Недоступно файлов — '+failed.length+'. Выберите папку или укажите каждый файл. Сборка приостановлена.',true);
   for(const j of failed){
    const row=document.createElement('div'),label=document.createElement('span'),pick=document.createElement('button');
    label.textContent=(j.preview?'Предпросмотр · ':'')+(materialPath(j.m,j.preview)||j.native||j.name);
    pick.textContent='Указать файл…';
    pick.onclick=async()=>{
     const [file]=await pickFiles('',false);
     if(!file||!active())return;
     j.selected=file;label.textContent=file.name;pick.textContent='Изменить…';
    };
    row.append(label,pick);missing.append(row);
   }
  }
  btn.onclick=()=>create(false);
  if(direct)$('#lib-write',dialog).onclick=()=>create(true);
  async function create(toDisk){
   const included=selected(),ids=new Set(included.map(it=>it.m.id));
   for(const it of included){
    const input=$('[data-lib-dir]',it.row);
    if(!it.dir||it.dir.length>160){
     $('#lib-search',body).value='';refresh();
     input.setCustomValidity('Укажите допустимую папку без .. и специальных символов');input.reportValidity();return;
    }
   }
   const base=filename(name.value.trim().replace(/\.zip$/i,''));
   busy(true);missing.replaceChildren();
   try{
    const parent=toDisk?await showDirectoryPicker({id:'studio-library',mode:'readwrite'}):null;
    if(!active())return;
    const p=C.clone(snapshot),failed=[];
    if(glossary&&$('#zip-used-terms',body).checked){
     p.glossary=glossary;
     const ids=new Set(glossary.map(t=>t.id));
     for(const pg of p.pages)for(const n of pg.nodes)if(n.pdfTargets)n.pdfTargets=n.pdfTargets.filter(v=>!v.term||ids.has(v.term));
    }
    const tasks=sources(p).map((t,i)=>({...t,original:jobs[i]})).filter(t=>!library||ids.has(t.m.id));
    for(const [i,t] of tasks.entries()){
     if(!active())return;
     report('Проверка файлов · '+(i+1)+' из '+tasks.length);
     try{
      t.file=t.original.selected||await read(t,ctx.doc,folder);
      if(!t.file)throw Error();
      await t.file.slice(0,1).arrayBuffer();
     }catch{failed.push(t.original);}
    }
    if(!active())return;
    if(failed.length)return showMissing(failed);
    const progress=(i,total,path)=>{
     if(!active())throw new DOMException('Экспорт закрыт','AbortError');
     report(i?'Сборка · '+i+' из '+total+' · '+path:path);
    };
    const files=library?libraryFiles(snapshot.title,included,tasks):await collect(p,tasks,addons,progress);
    if(parent){
     await writeFolder(parent,base,files,progress);
     if(active()){closeModal();toast('Библиотека создана. Откройте '+base+'/index.html',6500);}
     return;
    }
    const result=await pack(files,base,progress);
    if(!active())return;
    download(result,base+'.zip');
    closeModal();toast(library?'Распакуйте библиотеку и откройте index.html.':'ZIP подготовлен. Распакуйте папку целиком и откройте HTML схемы.',6500);
   }catch(e){if(active()&&e.name!=='AbortError')report('Не удалось завершить сборку. '+e.message,true);}
   finally{if(active())busy(false);}
  };
 }
 return {open,folderChoice,folderInput};
})();
