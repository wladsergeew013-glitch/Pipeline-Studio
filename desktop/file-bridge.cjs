'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto'),{pathToFileURL}=require('node:url');
const EXTENSIONS=new Set('.pdf .doc .docx .odt .rtf .ppt .pptx .odp .xls .xlsx .ods .csv .txt .png .jpg .jpeg .gif .webp .ico .svg .mp4 .webm .mov .mkv .mp3 .wav .ogg .html .htm .json .drawio .xml .zip'.split(' '));
const MIME={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',ico:'image/x-icon',svg:'image/svg+xml',webm:'video/webm',mp4:'video/mp4',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',html:'text/html',htm:'text/html',json:'application/json',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation'};
const windows=process.platform==='win32';
const canonical=p=>{p=path.resolve(p);try{return fs.realpathSync(p)}catch{return p}},key=p=>{const resolved=canonical(p);return windows?resolved.toLowerCase():resolved;},inside=(p,folder)=>{const rel=path.relative(key(folder),key(p));return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)},digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function portablePath(from,to){
 const relative=path.relative(from,to);
 if(path.isAbsolute(relative)||(!windows&&relative.includes('\\')))return '';
 return relative.split(path.sep).join('/');
}
const checklistLimit=5*1024*1024;
const checklistData=/<script type="application\/json" id="data">([\s\S]*?)<[/]script>/;
function checklistTasks(source){
 const match=checklistData.exec(source);
 if(!match||!source.includes('pipeline.acceptance.')||source.includes('id="pipeline-document"'))throw Error('Нужен HTML чек-листа Studio.');
 const tasks=JSON.parse(match[1]);
 if(!Array.isArray(tasks)||!tasks.length||tasks.length>2000||new Set(tasks.map(t=>t?.id)).size!==tasks.length||
  tasks.some(t=>typeof t?.id!=='string'||!/^Д?\d+$/.test(t.id)||typeof t.title!=='string'||typeof t.text!=='string'||
   !['done','todo','partial','redo'].includes(t.status)||typeof (t.note??'')!=='string'))throw Error('Некорректный список проверок.');
 return tasks;
}
// The profile file is private. Resolve a preconfigured link before atomic
// writes, without granting the renderer document access to the profile.
async function profileChecklist(profile,template,save){
 const target=path.join(profile,'Checklist.html');
 const bundled=await fsp.readFile(template,'utf8');
 if(!save){
  try{await fsp.writeFile(target,bundled,{flag:'wx',mode:0o600})}
  catch(error){if(error.code!=='EEXIST')throw error}
 }
 const file=await fsp.realpath(target);
 if(!/\.html?$/i.test(file))throw Error('Нужен HTML чек-листа Studio.');
 return accessChecklist(file,save,bundled);
}
async function accessChecklist(file,save,bundled){
 const current=async()=>{
  const stat=await fsp.stat(file);
  if(!stat.isFile()||stat.size>checklistLimit)throw Error('Чек-лист недоступен или превышает 5 МБ.');
  const bytes=await fsp.readFile(file);
  if(save&&digest(bytes)!==save.digest)throw Error('Файл изменился. Скачайте копию со своими отметками и заново откройте чек-лист.');
  return bytes;
 };
 const bytes=await current(),source=bytes.toString('utf8');
 let tasks=checklistTasks(source);
 if(bundled){
  // Match by stable ID across releases, keeping older checks and notes.
  const saved=new Map(tasks.map(t=>[t.id,t]));
  tasks=checklistTasks(bundled).map(t=>{
   const old=saved.get(t.id);saved.delete(t.id);
   return old?{...t,status:old.status,note:old.note||''}:t;
  });
  tasks.push(...saved.values());
 }
 if(!save)return {tasks,digest:digest(bytes),nativePath:file};
 const {values}=save;
 if(!Array.isArray(values)||tasks.length!==values.length)throw Error('Изменился состав проверок.');
 tasks.forEach((t,i)=>{
  const v=values[i];
  if(!Array.isArray(v)||!['done','todo','partial','redo'].includes(v[0])||typeof v[1]!=='string'||typeof t?.title!=='string')throw Error('Некорректная отметка.');
  [t.status,t.note]=v;
 });
 const data=JSON.stringify(tasks).replaceAll('<','\\u003c');
 const next=(bundled||source).replace(checklistData,(tag,old)=>tag.replace(old,()=>data));
 if(Buffer.byteLength(next)>checklistLimit)throw Error('Чек-лист превышает 5 МБ.');
 await writeAtomic(file,next,current);
 return {digest:digest(Buffer.from(next))};
}
async function writeAtomic(file,text,beforeReplace){
 const temp=path.join(path.dirname(file),'.pipeline-studio-'+crypto.randomUUID()+'.tmp');
 const previous=windows?null:await fsp.stat(file).catch(error=>{
  if(error.code==='ENOENT')return null;
  throw error;
 });
 const mode=previous?(previous.mode&0o777):undefined;
 let written=false;
 try{
  await fsp.writeFile(temp,text,{encoding:'utf8',flag:'wx',mode});
  written=true;
  if(previous)await fsp.chmod(temp,mode);
  if(beforeReplace)await beforeReplace();
  await fsp.rename(temp,file);
 }catch(error){
  if(written||error.code!=='EEXIST')await fsp.unlink(temp).catch(()=>{});
  throw error;
 }
}
function readAccessState(file){
 try{return JSON.parse(fs.readFileSync(file,'utf8'));}
 catch(error){
  if(error.code==='ENOENT'||error instanceof SyntaxError)return null;
  throw error;
 }
}
const storedPaths=value=>Array.isArray(value)?value.filter(item=>typeof item==='string'&&path.isAbsolute(item)&&!item.includes('\0')):[];
// The renderer only selects a revision within the chosen document's folder.
const revisionFile=/^\d{13}-[a-f0-9]{12}-[a-f0-9]{24} [^<>:"/\\|?*\x00-\x1f]{1,60}\.json$/u;
async function fileRevisions(file,{action,filename,text}){
 const limit=40*1024*1024;
 if(!['list','add','read'].includes(action))throw Error('Неизвестная команда ревизий');
 if(action!=='list'&&(typeof filename!=='string'||!revisionFile.test(filename)))throw Error('Некорректное имя ревизии');
 if(!(await fsp.stat(file)).isFile())throw Error('Файл схемы недоступен');
 if(action==='add'){
  if(typeof text!=='string'||Buffer.byteLength(text)>limit||JSON.parse(text)?.format!=='pipeline-studio')throw Error('Нужны данные схемы до 40 МБ');
  if(digest(text).slice(0,24)!==filename.slice(27,51))throw Error('Ошибка проверки ревизии');
 }
 let dir=path.dirname(file);
 for(const part of ['Ревизии',path.basename(file)]){
  dir=path.join(dir,part);
  if(action==='add')await fsp.mkdir(dir).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const st=await fsp.lstat(dir).catch(e=>{if(e.code==='ENOENT'&&action==='list')return null;throw e;});
  if(!st)return [];
  if(!st.isDirectory()||st.isSymbolicLink()||!inside(dir,path.dirname(file)))throw Error('Недоступная папка ревизий');
 }
 if(action==='list')return (await fsp.readdir(dir,{withFileTypes:true})).filter(x=>x.isFile()&&revisionFile.test(x.name)).map(x=>x.name);
 const target=path.join(dir,filename);
 if(action==='read'){
  const st=await fsp.lstat(target);
  if(!st.isFile()||st.size>limit)throw Error('Ревизия недоступна или превышает 40 МБ');
  return fsp.readFile(target,'utf8');
 }
 // Exclusive creation protects existing versions, including simultaneous writes.
 const handle=await fsp.open(target,'wx',0o600);
 try{
  try{await handle.writeFile(text);await handle.sync();}finally{await handle.close();}
 }catch(err){await fsp.unlink(target).catch(()=>{});throw err;}
 return {filename};
}
class FileBridge {
 constructor({root,state,picker,opener,checklist}){
  this.checklist=checklist;
  this.root=canonical(root);this.state=state;this.picker=picker;this.opener=opener;
  const saved=readAccessState(state);
  this.grants=new Set(storedPaths(saved?.files));this.folders=new Set([this.root,...storedPaths(saved?.folders)]);
  const secret=saved?.signingKey;
  this.signingKey=typeof secret==='string'&&/^[a-f0-9]{64}$/i.test(secret)?secret:crypto.randomBytes(32).toString('hex');
  this.saveQueue=Promise.resolve();
 }
 saveAccess(){fs.mkdirSync(path.dirname(this.state),{recursive:true});const temp=this.state+'.tmp';fs.writeFileSync(temp,JSON.stringify({files:[...this.grants],folders:[...this.folders],signingKey:this.signingKey}));fs.renameSync(temp,this.state);}
 remember(p,document=false){
  p=canonical(p);this.supported(p);
  const id=key(p),folder=document&&canonical(path.dirname(p)),hadFile=this.grants.has(id),hadFolder=this.folders.has(folder);
  this.grants.add(id);if(folder)this.folders.add(folder);
  try{this.saveAccess();}catch(error){
   if(!hadFile)this.grants.delete(id);
   if(folder&&!hadFolder)this.folders.delete(folder);
   throw error;
  }
  return p;
 }
 supported(p){if(!EXTENSIONS.has(path.extname(p).toLowerCase()))throw Error('Этот тип файла не поддерживается');}
 permitted(p){return this.grants.has(key(p))||[...this.folders].some(folder=>inside(p,folder));}
 resolve(data){
  let p;
  const rel=typeof data.path==='string'?data.path.replaceAll('\\','/'):'';
  const parent=data.documentPath&&canonical(path.dirname(data.documentPath)),knownParent=parent&&[...this.folders].some(folder=>key(folder)===key(parent));
  const relativePath=rel&&!path.isAbsolute(rel)&&!path.win32.isAbsolute(rel)&&!rel.includes('\0');
  if(knownParent&&relativePath){
   const relative=canonical(path.resolve(parent,rel)),permitted=this.permitted(relative);
   if(permitted&&(fs.existsSync(relative)||!data.nativePath)){this.supported(relative);return relative;}
   if(!data.nativePath)throw Error('Подключите папку, в которой находится оригинал');
  }
  if(data.nativePath){if(!path.isAbsolute(data.nativePath))throw Error('Нужен полный путь к оригиналу');p=canonical(data.nativePath)}
  else{if(!relativePath||rel.split('/').includes('..'))throw Error('Некорректный относительный путь');p=canonical(path.join(this.root,rel));}
  if(!this.permitted(p))throw Error('Выберите оригинал кнопкой «Заменить», чтобы предоставить доступ');this.supported(p);return p;
 }
 signature(p){return crypto.createHmac('sha256',this.signingKey).update(key(p)).digest('hex');}
 openURL(p){return 'pipelinestudio://open?path='+encodeURIComponent(canonical(p))+'&key='+this.signature(p);}
 async metadata(p,document=false){p=canonical(p);const out={nativePath:p,filename:path.basename(p),path:inside(p,this.root)?portablePath(this.root,p):'',fileURL:pathToFileURL(p).href};try{const stat=await fsp.stat(p);if(!stat.isFile())return {...out,state:'missing',detail:'По этому пути нет файла'};if(document&&stat.size>40*1024*1024)throw Error('Документ превышает 40 МБ');const handle=await fsp.open(p,'r');try{await handle.read(Buffer.alloc(1),0,1,0)}finally{await handle.close()}Object.assign(out,{state:'ok',size:stat.size,lastModified:Math.floor(stat.mtimeMs),mime:MIME[path.extname(p).slice(1).toLowerCase()]||'application/octet-stream',detail:'Исходный файл найден на диске'});if(document)out.digest=digest(await fsp.readFile(p));}catch(e){if(e.code==='ENOENT')Object.assign(out,{state:'missing',detail:'Исходный файл перемещён или удалён'});else if(e.code==='EACCES'||e.code==='EPERM')Object.assign(out,{state:'denied',detail:'Нет доступа к исходному файлу'});else throw e;}return out;}
 async openURI(raw){const u=new URL(raw);if(u.protocol!=='pipelinestudio:'||u.hostname!=='open')throw Error('Некорректная ссылка Studio');const p=this.resolve({nativePath:u.searchParams.get('path')}),given=u.searchParams.get('key')||'',expected=this.signature(p);if(given.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(given),Buffer.from(expected)))throw Error('Ссылка не принадлежит этой Studio. Откройте HTML в приложении и замените источник.');const action=u.searchParams.get('action')||'open';if(!['open','folder'].includes(action))throw Error('Неизвестная команда ссылки Studio');return this.command(action,{nativePath:p});}
 async command(route,data={}){
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Некорректная команда');
  if(route==='default-checklist'||route==='save-default-checklist'){
   const run=()=>profileChecklist(path.dirname(this.state),this.checklist,route==='default-checklist'?null:data);
   const job=this.saveQueue.then(run,run);this.saveQueue=job.catch(()=>{});return job;
  }
  if(route==='pick-folder'){
   const chosen=await this.picker(route,data);if(!chosen)return {cancelled:true};
   const folder=canonical(chosen);if(!fs.statSync(folder).isDirectory())throw Error('Выберите папку с материалами');
   if(!this.folders.has(folder)){
    this.folders.add(folder);
    try{this.saveAccess();}catch(error){this.folders.delete(folder);throw error;}
   }
   return {name:path.basename(folder)||folder};
  }
  if(['pick','pick-document','pick-save'].includes(route)){const chosen=await this.picker(route,data);if(!chosen)return {cancelled:true};if(route==='pick-save'&&!/\.html?$/i.test(chosen))throw Error('Сохраните документ как HTML');const p=this.remember(chosen,route!=='pick'),info=await this.metadata(p,route!=='pick');info.openURL=this.openURL(p);if(data.documentPath)info.path=portablePath(path.dirname(data.documentPath),p);return info;}
  const p=this.resolve(data);
  if(route==='stat')return this.metadata(p,data.document===true&&/\.(html?|json|drawio|xml)$/i.test(p));
  if(route==='link')return {nativePath:p,openURL:this.openURL(p)};
  if(route==='read-document'){
   if(!/\.(html?|json|drawio|xml)$/i.test(p))throw Error('Нужен документ Studio или схема draw.io');
   // Reject folders and special files before opening, then check the actual handle.
   if(!(await fsp.stat(p)).isFile())throw Error('По этому пути нет файла');
   const file=await fsp.open(p,'r');
   try{
    const stat=await file.stat();
    if(!stat.isFile()||stat.size>40*1024*1024)throw Error('Документ недоступен или превышает 40 МБ');
    const bytes=await file.readFile();
    return {text:bytes.toString('utf8'),digest:digest(bytes),filename:path.basename(p),size:bytes.length,lastModified:Math.floor(stat.mtimeMs)};
   }finally{await file.close();}
  }
  if(route==='open'||route==='folder'){const info=await this.metadata(p);if(info.state!=='ok')throw Error(info.detail);await this.opener(p,route==='folder');return {opened:true,nativePath:p};}
  if(route==='file-revisions'){
   if(!this.grants.has(key(p))||!/\.html?$/i.test(p))throw Error('Сначала откройте HTML проекта');
   return fileRevisions(p,data);
  }
  if(route==='save-checklist'){
   if(!this.grants.has(key(p))||!/\.html?$/i.test(p))throw Error('Сначала выберите HTML чек-листа.');
   const run=()=>accessChecklist(p,data);
   const job=this.saveQueue.then(run,run);this.saveQueue=job.catch(()=>{});return job;
  }
  if(route==='save'){
   const run=async()=>{
    if(!this.grants.has(key(p))||!/\.html?$/i.test(p))throw Error('Сначала выберите HTML для сохранения');
    if(typeof data.text==='string'&&Buffer.byteLength(data.text,'utf8')>40*1024*1024)throw Error('Документ превышает 40 МБ');
    if(typeof data.text!=='string'||!data.text.includes('id="pipeline-document"'))throw Error('Нужен HTML документа Studio');
    await writeAtomic(p,data.text,async()=>{
     const original=await fsp.readFile(p).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
     if(original?digest(original)!==data.digest:data.digest)throw Error('HTML изменён или удалён другим процессом. Используйте «Сохранить как».');
    });
    return this.metadata(p,true);
   };
   const job=this.saveQueue.then(run,run);this.saveQueue=job.catch(()=>{});return job;
  }
  throw Error('Неизвестная команда');
 }
}
module.exports={FileBridge,EXTENSIONS,writeAtomic};
