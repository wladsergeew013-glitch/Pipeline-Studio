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
async function writeAtomic(file,text){
 const temp=file+'.studio-'+crypto.randomBytes(5).toString('hex')+'.tmp';
 let written=false;
 try{
  await fsp.writeFile(temp,text,{encoding:'utf8',flag:'wx'});
  written=true;
  await fsp.rename(temp,file);
 }catch(error){
  if(written||error.code!=='EEXIST')await fsp.unlink(temp).catch(()=>{});
  throw error;
 }
}
class FileBridge {
 constructor({root,state,picker,opener}){this.root=canonical(root);this.state=state;this.picker=picker;this.opener=opener;this.grants=new Set();this.folders=new Set([this.root]);this.signingKey=crypto.randomBytes(32).toString('hex');this.saveQueue=Promise.resolve();if(fs.existsSync(state)){const saved=JSON.parse(fs.readFileSync(state,'utf8'));this.grants=new Set(saved.files||[]);for(const p of saved.folders||[])this.folders.add(p);if(saved.signingKey)this.signingKey=saved.signingKey;}}
 saveAccess(){fs.mkdirSync(path.dirname(this.state),{recursive:true});const temp=this.state+'.tmp';fs.writeFileSync(temp,JSON.stringify({files:[...this.grants],folders:[...this.folders],signingKey:this.signingKey}));fs.renameSync(temp,this.state);}
 remember(p,document=false){p=canonical(p);this.supported(p);this.grants.add(key(p));if(document)this.folders.add(canonical(path.dirname(p)));this.saveAccess();return p;}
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
  if(route==='stat')return this.metadata(p);
  if(route==='link')return {nativePath:p,openURL:this.openURL(p)};
  if(route==='read-document'){if(!/\.(html?|json|drawio|xml)$/i.test(p))throw Error('Нужен документ Studio или схема draw.io');const stat=await fsp.stat(p);if(stat.size>40*1024*1024)throw Error('Документ слишком большой');return {text:await fsp.readFile(p,'utf8')};}
  if(route==='open'||route==='folder'){const info=await this.metadata(p);if(info.state!=='ok')throw Error(info.detail);await this.opener(p,route==='folder');return {opened:true,nativePath:p};}
  if(route==='save'){const run=async()=>{if(!this.grants.has(key(p))||!/\.html?$/i.test(p))throw Error('Сначала выберите HTML для сохранения');if(typeof data.text==='string'&&Buffer.byteLength(data.text,'utf8')>40*1024*1024)throw Error('Документ превышает 40 МБ');if(typeof data.text!=='string'||!data.text.includes('id="pipeline-document"'))throw Error('Нужен HTML документа Studio');if(fs.existsSync(p)&&digest(await fsp.readFile(p))!==data.digest)throw Error('HTML изменён другим процессом. Используйте «Сохранить как».');await writeAtomic(p,data.text);return this.metadata(p,true);};const job=this.saveQueue.then(run,run);this.saveQueue=job.catch(()=>{});return job;}
  throw Error('Неизвестная команда');
 }
}
module.exports={FileBridge,EXTENSIONS,writeAtomic};
