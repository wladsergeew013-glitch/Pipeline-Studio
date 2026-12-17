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
 function open(){
  if(S.readOnly||!S.project)return;
  commitActiveEditors();
  const ctx=operationContext(),snapshot=documentSnapshot(),jobs=sources(snapshot);
  const links=snapshot.materials.filter(m=>httpURL(m.url)||httpURL(m.previewURL)).length;
  const previews=jobs.filter(j=>j.preview).length;
  const body=modal('Экспорт проекта в ZIP',`
   <div class="zip-project">
    <label class="field">Название архива и папки<input id="zip-name" value="${esc(filename(snapshot.title))}"></label>
    <div><strong>Схема для редактирования и просмотра</strong>
    <p>Оригиналов в реестре — ${jobs.length-previews}. Предпросмотров — ${previews}. Локальные файлы будут доступны по относительным путям.</p>
    ${links?'<p>Веб-ссылки сохранятся адресами. Для них потребуется интернет.</p>':''}</div>
    <div class="zip-folder"><div class="row wrap"><button id="zip-root">${uiIcon('folderAdd')} Выбрать папку проекта…</button><span id="zip-folder-name"></span></div>
    <p class="muted" id="zip-help">Если браузер не может прочитать файлы, выберите папку, где лежит схема. Файлы из других мест можно указать отдельно.</p>
    <label hidden id="zip-extras-label"><input type="checkbox" id="zip-extras"> Включить также остальные файлы выбранной папки и её подпапок</label></div>
    <div id="zip-status" role="status" aria-live="polite"></div>
    <div id="zip-missing"></div>
   </div>`, '<button class="primary" id="zip-create">Скачать ZIP</button>',true);
  const modalRef=currentModal,dialog=body.parentElement;
  const active=()=>currentModal===modalRef&&contextCurrent(ctx);
  const btn=$('#zip-create',dialog),root=$('#zip-root',dialog),extra=$('#zip-extras',body);
  const status=$('#zip-status',body),missing=$('#zip-missing',body),name=$('#zip-name',body);
  let folder=null,addons=[];
  const busy=value=>{
   for(const el of $$('button:not([data-close]),input',dialog))el.disabled=value;
  };
  const report=(msg,warn=false)=>{
   status.classList.toggle('warn',warn);status.textContent=msg;
  };
  root.onclick=async()=>{
   try{
    const choice=await selectFolder();
    if(!choice||!active())return;
    folder=choice;addons=[];extra.checked=false;
    if(name.value===filename(snapshot.title))name.value=filename(choice.name);
    $('#zip-folder-name',body).textContent=choice.name;
    $('#zip-extras-label',body).hidden=false;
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
   report('Недоступно файлов — '+failed.length+'. Выберите папку или укажите каждый файл. Архив пока не создан.',true);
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
  btn.onclick=async()=>{
   const base=filename(name.value.trim().replace(/\.zip$/i,''));
   busy(true);missing.replaceChildren();
   try{
    const p=C.clone(snapshot),tasks=sources(p),failed=[];
    for(const [i,t] of tasks.entries()){
     if(!active())return;
     report('Проверка файлов · '+(i+1)+' из '+tasks.length);
     try{
      t.file=jobs[i].selected||await read(t,ctx.doc,folder);
      if(!t.file)throw Error();
      await t.file.slice(0,1).arrayBuffer();
     }catch{failed.push(jobs[i]);}
    }
    if(!active())return;
    if(failed.length)return showMissing(failed);
    const progress=(i,total,path)=>{
     if(!active())throw new DOMException('Экспорт закрыт','AbortError');
     report(i?'Сборка · '+i+' из '+total+' · '+path:path);
    };
    const files=await collect(p,tasks,addons,progress);
    const result=await pack(files,base,progress);
    if(!active())return;
    download(result,base+'.zip');
    closeModal();toast('ZIP подготовлен. Распакуйте папку целиком и откройте HTML схемы.',6500);
   }catch(e){if(active())report('Не удалось собрать ZIP. '+e.message,true);}
   finally{if(active())busy(false);}
  };
 }
 return {open};
})();
