// A settings subdialog must preserve unsaved form fields and text selections.
function settingsChild(open,button=document.activeElement){
 const root=$('#modal-root'),parent=root.firstElementChild,state=currentModal,focus=lastFocus;
 if(!parent)return open();
 parent.remove();
 const restore=()=>{
  root.append(parent);currentModal=state;lastFocus=focus;
  button?.focus?.({preventScroll:true});
 };
 try{open()}catch(err){restore();throw err}
 const dispose=currentModal.onDispose;
 currentModal.onDispose=()=>{
  dispose?.();
  queueMicrotask(()=>{if(!currentModal&&!root.firstElementChild)restore()});
 };
}

// Reuse the trusted bundled UI for all sources. Never run scripts from disk.
const StudioAcceptance=(()=>{
 const key='studio:acceptance:file',limit=5*1024*1024;
 const marker=/<script type="application\/json" id="data">([\s\S]*?)<[/]script>/;
 const valid=(status,note)=>['done','todo','redo','partial'].includes(status)&&typeof note==='string';
 function read(text){
  const payload=text.match(marker);
  if(!payload||!text.includes('pipeline.acceptance.'))throw Error('Выберите HTML чек-листа приёмки Pipeline Studio.');
  let tasks;
  try{tasks=JSON.parse(payload[1])}catch{}
  if(!Array.isArray(tasks)||!tasks.length||tasks.length>2000||new Set(tasks.map(t=>t?.id)).size!==tasks.length||
   tasks.some(t=>!t||!/^Д?\d+$/.test(t.id)||typeof t.id!=='string'||typeof t.title!=='string'||typeof t.text!=='string'||!valid(t.status,t.note??'')))
   throw Error('Не удалось прочитать список проверок.');
  return tasks;
 }
 function fill(html,tasks){
  const data=JSON.stringify(tasks).replaceAll('<','\\u003c');
  return html.replace(marker,tag=>tag.slice(0,tag.indexOf('>')+1)+data+'<'+ '/script>');
 }
 async function fileText(handle){
  const file=await handle.getFile();
  if(file.size>limit)throw Error('Чек-лист превышает 5 МБ.');
  return file.text();
 }
 async function connect(ref){
  if(ref.nativePath){
   const file=await nativeCall('read-document',{nativePath:ref.nativePath});
   if(file.size>limit)throw Error('Чек-лист превышает 5 МБ.');
   let digest=file.digest;
   return {tasks:read(file.text),name:ref.nativePath,async save(values){
    const next=await nativeCall('save-checklist',{nativePath:ref.nativePath,digest,values});
    digest=next.digest;
   }};
  }
  const handle=ref.handle;
  if(handle.requestPermission&&await handle.requestPermission({mode:'readwrite'})!=='granted')throw Error('Нет доступа к файлу для записи.');
  let source=await fileText(handle);
  return {tasks:read(source),name:handle.name,async save(values,tasks){
   const next=fill(source,tasks);
   if(new Blob([next]).size>limit)throw Error('Чек-лист превышает 5 МБ.');
   const stream=await handle.createWritable();
   try{
    if(await fileText(handle)!==source)throw Error('Файл изменился. Скачайте копию со своими отметками и заново откройте чек-лист.');
    await stream.write(next);await stream.close();source=next;
   }catch(e){await stream.abort().catch(()=>{});throw e}
  }};
 }
 async function browserList(){
  const storage='studio:acceptance:marks';
  const tasks=read(STUDIO_ACCEPTANCE_HTML);
  const stored=await dbGet(storage);
  let revision=stored?.revision||0;
  const marks=new Map(stored?.marks);
  for(const t of tasks){
   const value=marks.get(t.id);
   if(value&&valid(value[0],value[1]))[t.status,t.note]=value;
  }
  return {tasks,name:'Общий чек-лист для всех проектов',browser:true,async save(values){
   if(!DB)throw Error('Хранилище недоступно. Скачайте копию с отметками.');
   tasks.forEach((t,i)=>marks.set(t.id,values[i]));
   await new Promise((resolve,reject)=>{
    const tx=DB.transaction('store','readwrite'),store=tx.objectStore('store');
    const req=store.get(storage);
    req.onsuccess=()=>{
     if((req.result?.revision||0)!==revision){
      reject(Error('Отметки изменены в другой вкладке. Скачайте копию и откройте чек-лист заново.'));
      tx.abort();return;
     }
     store.put({revision:revision+1,marks:[...marks]},storage);
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error||Error('Не удалось записать отметки.'));
   });
   revision++;
  }};
 }
 async function currentList(){
  if(!desktopAvailable())return browserList();
  const file=await nativeCall('default-checklist');
  return {tasks:file.tasks,name:file.nativePath,async save(values){
   const next=await nativeCall('save-default-checklist',{digest:file.digest,values});
   file.digest=next.digest;
  }};
 }
 async function choose(){
  if(desktopAvailable()){
   const info=await nativeCall('pick-document',{format:'checklist'});
   if(!info.cancelled)return {nativePath:info.nativePath};
  }else if(window.showOpenFilePicker){
   const [handle]=await showOpenFilePicker({types:[{description:'Чек-лист Studio',accept:{'text/html':['.html','.htm']}}]});
   return {handle};
  }else throw Error('Для записи в тот же файл используйте настольную Studio или браузер с доступом к файлам.');
 }
 function dialog(){
  const content=modal('Приёмка Pipeline Studio · '+RELEASE,`<div class="acceptance-bar">
   <span id="accept-path">Открываю чек-лист…</span>
   <span id="accept-info" role="status"></span>
   <button id="accept-default" hidden>К основному</button>
   <button id="accept-pick">${uiIcon('folder')} Другой файл…</button>
   <button id="accept-save" hidden>Сохранить</button>
  </div>
  <iframe title="Чек-лист приёмки" id="accept-sheet" sandbox="allow-scripts allow-downloads" hidden></iframe>`);
  const win=content.parentElement,frame=$('#accept-sheet'),info=$('#accept-info'),pick=$('#accept-pick'),button=$('#accept-save');
  const reset=$('#accept-default');
  pick.hidden=!desktopAvailable()&&!window.showOpenFilePicker;
  let file,version=0,saved=0,busy=false,timer,closing=false;
  const dirty=()=>saved!==version;
  const status=(msg,err=false)=>{info.textContent=msg;info.classList.toggle('is-error',err)};
  async function load(mode){
   if(busy||dirty())return;
   busy=pick.disabled=reset.disabled=true;
   let warning='';
   try{
    let ref,next;
    if(mode==='choose'){
     ref=await choose();
     if(!ref)return;
     next=await connect(ref);
    }else if(mode==='open'){
     try{
      ref=await dbGet(key);
      if(ref){
       if(ref.handle?.queryPermission&&await ref.handle.queryPermission({mode:'readwrite'})!=='granted')throw Error();
       next=await connect(ref);
      }
     }catch{warning='Прежний файл недоступен. Открыт основной чек-лист.'}
    }
    const custom=!!next;
    if(!next){
     try{next=await currentList()}
     catch(e){
      next=await browserList();
      warning='Основной файл недоступен. Открыта отдельная копия в профиле. '+e.message;
     }
    }
    if(!content.isConnected||dirty())return;
    file=next;
    $('#accept-path').textContent=$('#accept-path').title=file.name;
    reset.hidden=!custom;
    frame.hidden=button.hidden=false;
    frame.srcdoc=fill(STUDIO_ACCEPTANCE_HTML,file.tasks);
    if(file.browser&&!DB)warning='Доступно только скачивание копии.';
    status(warning||(file.browser?'Автосохранение в браузере':'Автосохранение в файл'),!!warning);
    if(mode!=='open')try{await dbPut(key,ref||null)}catch{status('Выбор действует до закрытия приложения.')}
   }catch(e){if(e.name!=='AbortError')status(e.message,true)}
   finally{
    busy=false;pick.disabled=reset.disabled=dirty();
    if(dirty())flush();
   }
  }
  async function flush(){
   clearTimeout(timer);
   if(busy||!dirty()||!file)return;
   busy=button.disabled=true;
   const pending=version;
   let success=false;
   try{
    status('Сохраняю…');
    await file.save(file.tasks.map(t=>[t.status,t.note||'']),file.tasks);
    saved=pending;success=true;
    status((file.browser?'Записано в браузере · ':'Записано в файл · ')+new Date().toLocaleTimeString('ru'));
   }catch(e){closing=false;status(e.message,true)}
   finally{
    busy=button.disabled=false;
    pick.disabled=reset.disabled=dirty();
    if(success&&dirty())flush();
    else if(success&&closing&&content.isConnected)closeModal();
   }
  }
  function message(e){
   if(!file||e.source!==frame.contentWindow||!content.isConnected)return;
   if(e.data?.kind==='checklist-close')return dismissModal();
   if(e.data?.kind==='checklist-save')return flush();
   if(e.data?.kind!=='checklist-edit')return;
   const v=e.data.values;
   if(!Array.isArray(v)||v.length!==file.tasks.length||!v.every(a=>Array.isArray(a)&&valid(a[0],a[1])))return;
   file.tasks.forEach((t,i)=>{[t.status,t.note]=v[i]});
   version++;pick.disabled=reset.disabled=true;status('Изменения ожидают записи…');
   clearTimeout(timer);timer=setTimeout(flush,350);
  }
  function leave(e){if(dirty()){e.preventDefault();e.returnValue=''}}
  window.addEventListener('message',message);
  window.addEventListener('beforeunload',leave);
  currentModal.onDispose=()=>{clearTimeout(timer);window.removeEventListener('message',message);window.removeEventListener('beforeunload',leave)};
  guardDraftClose(win,dirty,()=>{closing=true;flush()});
  button.onclick=flush;pick.onclick=()=>load('choose');reset.onclick=()=>load('default');
  load('open');
 }
 return {dialog};
})();
