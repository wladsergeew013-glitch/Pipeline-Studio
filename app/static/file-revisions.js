/* Named snapshots travel alongside the HTML. The containing folder is always
   derived from the open document, never from a path in the revision itself. */
const FileRevisions=(()=>{
 const filenamePattern=/^(\d{13})-([0-9a-f]{12})-([0-9a-f]{24}) ([^<>:"/\\|?*\x00-\x1f]{1,60})\.json$/u;
 const limit=40*1024*1024;
 const digest=async text=>{
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
 };
 // A separate browser grant is needed for sibling files. A folder of source
 // documents may refer to a different directory and is never repurposed.
 async function connect(doc,id){
  const root=await showDirectoryPicker({id:'studio-revisions',mode:'readwrite',startIn:doc.handle||'documents'});
  const file=await root.getFileHandle(doc.name);
  if(doc.handle&&!await file.isSameEntry(doc.handle))throw Error('Выберите папку открытого файла.');
  const original=await file.getFile();
  if(original.size>limit||parseDocumentText(await original.text()).id!==id)throw Error('В этой папке другой проект.');
  doc.revisionFolder={root,name:doc.name,handle:doc.handle};
 }
 async function browserDir(doc,create){
  const grant=doc.revisionFolder;
  if(!grant||grant.name!==doc.name||grant.handle!==doc.handle)throw Error('Подключите папку файла.');
  try{
   const base=await grant.root.getDirectoryHandle('Ревизии',{create});
   return await base.getDirectoryHandle(doc.name,{create});
  }catch(e){if(!create&&e.name==='NotFoundError')return null;throw e;}
 }
 async function writeNew(dir,name,content){
  try{
   await dir.getFileHandle(name);
   throw Error('Такой файл уже существует. Выберите другое имя.');
  }catch(e){if(e.name!=='NotFoundError')throw e;}
  const handle=await dir.getFileHandle(name,{create:true});
  if((await handle.getFile()).size)throw Error('Файл уже существует.');
  const out=await handle.createWritable();
  try{await out.write(content);await out.close();}catch(e){await out.abort().catch(()=>{});throw e;}
 }
 async function access(doc,action,filename,text){
  if(nativeAvailable()&&doc.nativePath)return nativeCall('file-revisions',{action,nativePath:doc.nativePath,filename,text});
  const dir=await browserDir(doc,action==='add');
  if(action==='list'){
   const names=[];
   if(dir)for await(const key of dir.keys())names.push(key);
   return names;
  }
  if(!dir||!filenamePattern.test(filename))throw Error('Ревизия недоступна.');
  if(action==='add')return writeNew(dir,filename,text);
  const file=await (await dir.getFileHandle(filename)).getFile();
  if(file.size>limit)throw Error('Ревизия превышает 40 МБ.');
  return file.text();
 }
 async function record(ctx,label){
  const snapshot=documentSnapshot(),doc=ctx.doc;
  const p=await portableProject(false,snapshot,doc.nativePath,doc.nativePath);
  for(const m of p.materials){
   delete m.nativeOpenURL;
   for(const [relative,native] of materialFileFields)if(portableRelative(m[relative]))delete m[native];
  }
  const text=JSON.stringify(p);
  if(new Blob([text]).size>limit)throw Error('Ревизия превышает 40 МБ.');
  const id=(await digest(String(p.id))).slice(0,12),hash=(await digest(text)).slice(0,24);
  if(!contextCurrent(ctx)||S.readOnly)throw Error('Документ изменился. Откройте настройки заново.');
  const name=Date.now()+'-'+id+'-'+hash+' '+label+'.json';
  if(!filenamePattern.test(name))throw Error('Введите название до 60 символов без специальных знаков имени файла.');
  await access(doc,'add',name,text);
  return name;
 }
 async function read(ctx,entry){
  const text=await access(ctx.doc,'read',entry.name);
  if((await digest(text)).slice(0,24)!==entry.hash)throw Error('Файл ревизии повреждён или изменён.');
  const p=normalize(JSON.parse(text));
  if(p.id!==ctx.project.id)throw Error('Ревизия относится к другой схеме.');
  return p;
 }
 async function copy(ctx,entry,project){
  const doc=ctx.doc,p=C.clone(project);
  p.id=C.uid('project');p.revision=0;
  let name=prettyName(p.title+' — '+entry.title)+'.html';
  if(doc.nativePath&&nativeAvailable()){
   const target=await nativeCall('pick-save',{name,documentPath:doc.nativePath});
   if(target.cancelled||!contextCurrent(ctx))return;
   if(target.digest||recentFilePath(target.nativePath)===recentFilePath(doc.nativePath))throw Error('Укажите новое имя. Существующий файл останется без изменений.');
   p.title=target.filename.replace(/\.html?$/i,'');
   const rebased=await portableProject(false,p,target.nativePath,doc.nativePath);
   const html=await buildDocumentHTML(rebased,{editableHTML:true});
   if(!contextCurrent(ctx))return;
   await nativeCall('save',{nativePath:target.nativePath,digest:null,text:html});
   return target.nativePath;
  }
  const root=doc.revisionFolder.root;
  p.title=name.slice(0,-5);
  const content=await buildDocumentHTML(p,{editableHTML:true});
  if(!contextCurrent(ctx))return;
  await writeNew(root,name,content);
  return name;
 }
 function panel(){
  return `<nav class="project-switch" aria-label="Настройки проекта">
   <button id="options-tab" aria-pressed="true">Проект</button>
   <button id="revisions-tab" aria-pressed="false">Ревизии</button>
  </nav>
  <div class="file-revisions" hidden>
   <div class="revision-location"></div>
   <p class="revision-status" role="status"></p>
   <div class="revision-controls" hidden>
    <form class="revision-create">
     <input id="revision-name" aria-label="Название ревизии" maxlength="60" placeholder="Например, перед согласованием" required>
     <button class="primary" id="revision-add">Сохранить как ревизию</button>
    </form>
    <div class="revision-rows" aria-label="Сохранённые ревизии"></div>
    <section class="revision-details" hidden>
     <strong></strong><div class="revision-info"></div>
     <div class="revision-actions">
      <button id="revision-restore">${uiIcon('undo')} Вернуть в черновик</button>
      <button id="revision-copy">${uiIcon('saveAs')} Сохранить как отдельный проект…</button>
     </div>
    </section>
    <small>Перед возвратом Studio сохранит текущие правки в новой ревизии. Файл на диске изменится после Ctrl+S. Внешние материалы открываются по ссылкам, их содержимое хранится отдельно.</small>
   </div>
  </div>`;
 }
 function bind(open=false){
  const ctx=operationContext(),doc=ctx.doc,box=$('.file-revisions');
  const controls=$('.revision-controls',box),status=$('.revision-status',box),place=$('.revision-location',box);
  const options=$('.project-options'),general=$('#options-tab'),tab=$('#revisions-tab'),foot=$('.modal-foot',box.closest('.modal'));
  const rows=$('.revision-rows',box),details=$('.revision-details',box),input=$('#revision-name',box);
  const active=()=>box.isConnected&&contextCurrent(ctx)&&!S.readOnly;
  let loaded=false,selected=null;
  function show(message='',error=false){
   status.textContent=message;status.classList.toggle('is-error',error);
  }
  async function busy(fn){
   if(!active()||box.inert)return;
   box.inert=true;show();
   try{await fn();}catch(e){if(e.name!=='AbortError'&&active())show(e.message||String(e),true);}
   finally{box.inert=false;}
  }
  async function select(entry,button){
   selected=null;details.hidden=true;
   for(const row of rows.children)row.setAttribute('aria-pressed',String(row===button));
   const p=await read(ctx,entry);if(!active())return;
   selected={entry,project:p};
   $('strong',details).textContent=entry.title;
   $('.revision-info',details).textContent=`Листов · ${p.pages.length}    Блоков · ${p.pages.reduce((n,pg)=>n+pg.nodes.length,0)}    Материалов · ${p.materials.filter(m=>!['page','node','cell'].includes(m.kind)).length}`;
   details.hidden=false;
  }
  async function load(){
   const key=(await digest(String(ctx.project.id))).slice(0,12);
   const names=await access(doc,'list');
   if(!active())return;
   loaded=true;controls.hidden=false;rows.replaceChildren();details.hidden=true;selected=null;
   place.textContent='Ревизии / '+doc.name+' /';
   for(const name of names.sort().reverse()){
    const m=filenamePattern.exec(name);if(!m||m[2]!==key)continue;
    const entry={name,hash:m[3],title:m[4]};
    const row=document.createElement('button');
    row.className='revision-row';row.setAttribute('aria-pressed','false');
    row.innerHTML=`<span>${esc(entry.title)}</span><time>${new Date(+m[1]).toLocaleString('ru-RU')}</time>`;
    row.onclick=()=>busy(()=>select(entry,row));rows.append(row);
   }
   if(!rows.childElementCount)rows.textContent='Здесь появятся сохранённые ревизии.';
  }
  function switchTab(revisions){
   options.hidden=foot.hidden=revisions;box.hidden=!revisions;
   general.setAttribute('aria-pressed',String(!revisions));tab.setAttribute('aria-pressed',String(revisions));
   if(!revisions||loaded)return;
   if(S.server||doc.recovery||!doc.name||!(/\.html?$/i.test(doc.name))||!(doc.nativePath||doc.handle||doc.direct)){
    return show('Сначала сохраните проект в HTML и откройте этот файл в Studio.');
   }
   if(nativeAvailable()&&doc.nativePath||doc.revisionFolder?.name===doc.name&&doc.revisionFolder.handle===doc.handle){
    busy(load);return;
   }
   if(!window.showDirectoryPicker)return show('Для доступа к папке откройте HTML в настольной Studio или в браузере с поддержкой выбора папок.');
   place.innerHTML=`<button id="revision-folder">${uiIcon('folder')} Выбрать папку файла…</button> ${esc(doc.name)}`;
   $('#revision-folder',place).onclick=()=>busy(async()=>{await connect(doc,ctx.project.id);await load();});
  }
  tab.onclick=()=>switchTab(true);general.onclick=()=>switchTab(false);
  $('.revision-create',box).onsubmit=e=>{
   e.preventDefault();
   const label=input.value.trim();
   if(!label)return show('Введите название ревизии.',true);
   busy(async()=>{
    await record(ctx,label);
    input.value='';await load();
    show('Ревизия сохранена. Рабочий файл остался без изменений.');
   });
  };
  $('#revision-copy',box).onclick=()=>busy(async()=>{
   if(!selected)return;
   const path=await copy(ctx,selected.entry,selected.project);
   if(path&&active())show('Создан отдельный проект «'+path+'».');
  });
  $('#revision-restore',box).onclick=()=>busy(async()=>{
   if(!selected)return;
   const {entry,project}=selected,version=S.editVersion;
   await record(ctx,('Перед возвратом · '+entry.title).slice(0,60));
   if(!active()||S.editVersion!==version)return;
   closeModal();checkpoint();
   // Discard cached file handles from later edits. Undo retains them in its own snapshot.
   doc.sessionFiles.clear();doc.sourceHandles.clear();doc.sheetViews.clear();S.materialChecks.clear();
   S.labelScope=null;S.quickCell=null;S.collapsed={};
   restoreHistory(project);fit();await save();
   if(contextCurrent({...ctx,project}))toast('Открыта ревизия «'+entry.title+'». Ctrl+S запишет её в рабочий HTML.',6500);
  });
  if(open)switchTab(true);
 }
 return {panel,bind};
})();
