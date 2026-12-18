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

// One user-picked file per Studio profile. Only its data is used. Scripts and
// markup from disk never run in the settings window.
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
  const content=modal('Приёмка Pipeline Studio',`<div class="acceptance-bar">
   <button id="accept-pick">${uiIcon('folder')} Выбрать HTML…</button>
   <span id="accept-path">Один чек-лист для всех проектов</span>
   <button id="accept-save" hidden>Сохранить</button>
  </div><div id="accept-info" role="status">Укажите «Checklist.html». Studio запомнит файл на этом устройстве.</div>
  <iframe title="Чек-лист приёмки" id="accept-sheet" sandbox="allow-scripts allow-downloads" hidden></iframe>`);
  const win=content.parentElement,frame=$('#accept-sheet'),info=$('#accept-info'),pick=$('#accept-pick'),button=$('#accept-save');
  let file,version=0,saved=0,busy=false,timer,closing=false;
  const dirty=()=>saved!==version;
  const status=(msg,err=false)=>{info.textContent=msg;info.classList.toggle('is-error',err)};
  async function load(select){
   if(busy||dirty())return;
   busy=true;pick.disabled=true;
   try{
    const ref=select?await choose():await dbGet(key);
    if(!ref||!content.isConnected)return;
    const next=await connect(ref);
    if(!content.isConnected)return;
    file=next;
    $('#accept-path').textContent=$('#accept-path').title=file.name;
    pick.innerHTML=uiIcon('folder')+' Другой файл…';
    frame.hidden=button.hidden=false;
    frame.srcdoc=fill(STUDIO_ACCEPTANCE_HTML,file.tasks);
    status('Автосохранение в файл включено.');
    if(select)try{await dbPut(key,ref)}catch{status('Файл доступен до закрытия приложения.')}
   }catch(e){if(e.name!=='AbortError')status(e.message,true)}
   finally{busy=false;pick.disabled=false}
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
    status('Записано в файл · '+new Date().toLocaleTimeString('ru'));
   }catch(e){closing=false;status(e.message,true)}
   finally{
    busy=button.disabled=false;
    pick.disabled=dirty();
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
   version++;pick.disabled=true;status('Изменения ожидают записи…');
   clearTimeout(timer);timer=setTimeout(flush,350);
  }
  function leave(e){if(dirty()){e.preventDefault();e.returnValue=''}}
  window.addEventListener('message',message);
  window.addEventListener('beforeunload',leave);
  currentModal.onDispose=()=>{clearTimeout(timer);window.removeEventListener('message',message);window.removeEventListener('beforeunload',leave)};
  guardDraftClose(win,dirty,()=>{closing=true;flush()});
  button.onclick=flush;pick.onclick=()=>load(true);
  load(false);
 }
 return {dialog};
})();
