'use strict';
const {app,BrowserWindow,ipcMain,dialog,shell,Menu}=require('electron'),path=require('node:path'),fs=require('node:fs'),{pathToFileURL,fileURLToPath}=require('node:url'),{FileBridge,EXTENSIONS,writeAtomic}=require('./file-bridge.cjs');
const {createEditorURLValidator,isEditorSender}=require('./editor-origin.cjs');
const {createOfficeViewer,findExecutable}=require('./office-viewer.cjs');
const {createOfficePreview}=require('./office-preview.cjs');
const platform = process.platform === 'win32' ? require('./platform/windows.cjs') : require('./platform/linux.cjs');
app.setName('Pipeline Studio');
const testProfile=process.argv.indexOf('--studio-test-profile');app.setPath('userData',testProfile>=0?path.resolve(process.argv[testProfile+1]):path.join(app.getPath('appData'),'Pipeline Studio'));
let win,bridge,ready=false,externalOpenVersion=0;const startupOpenVersion=++externalOpenVersion;const pendingArgs=[],ui=path.join(__dirname,'ui','Pipeline-Studio.html'),uiURL=pathToFileURL(ui).href,hidden=process.argv.includes('--studio-hidden');
const isEditorURL=createEditorURLValidator(ui);
const external=async raw=>{const u=new URL(raw);if(['http:','https:'].includes(u.protocol))return shell.openExternal(u.href);if(u.protocol==='pipelinestudio:')return bridge.openURI(u.href);throw Error('Недопустимый адрес');};
const handleArgs=async(args,version=++externalOpenVersion,workingDirectory)=>{
 const uri=args.find(arg=>arg.startsWith('pipelinestudio://'));
 if(uri){
  try{await bridge.openURI(uri)}catch(e){dialog.showErrorBox('Не удалось открыть оригинал',e.message)}
  return;
 }
 const doc=args.filter(arg=>!arg.startsWith('-')&&/\.(html?|json|drawio|xml)$/i.test(arg))
  .map(arg=>path.isAbsolute(arg)?arg:path.resolve(workingDirectory||process.cwd(),arg))
  .find(file=>{
   try{return fs.statSync(file).isFile();}catch{return false;}
  });
 if(doc&&win){
  if(version!==externalOpenVersion)return;
  const openToken=await win.webContents.executeJavaScript('Studio.ready.then(()=>Studio.reserveDocumentOpen())');
  if(version!==externalOpenVersion)return;
  const p=bridge.remember(doc,true),source=await bridge.command('read-document',{nativePath:p});
  if(version!==externalOpenVersion)return;
  await win.webContents.executeJavaScript('Studio.openDocumentText('+JSON.stringify(source.text)+','+JSON.stringify({name:source.filename,nativePath:p,nativeDigest:source.digest,fileStamp:{size:source.size,lastModified:source.lastModified},openToken})+')');
 }
 if(win&&!hidden){if(win.isMinimized())win.restore();win.show();win.focus();}
};
if(!app.requestSingleInstanceLock()){app.quit()}else{
 app.on('second-instance',(_,args,workingDirectory)=>{const version=++externalOpenVersion;if(ready)handleArgs(args,version,workingDirectory).catch(e=>dialog.showErrorBox('Не удалось открыть документ',e.message));else pendingArgs.push({args,version,workingDirectory});});
 app.whenReady().then(async()=>{
  platform.initialize?.(app);
  const executable=platform.executable,root=app.isPackaged?path.dirname(executable):path.resolve(__dirname,'..');
  const profile=app.getPath('userData');
  const officeViewer=createOfficeViewer({profile,candidates:platform.officePrograms,openDefault:async file=>{
   const error=await shell.openPath(file);
   if(error)throw Error(error);
  }});
  const bundledConverters=app.isPackaged?platform.bundledOfficeConverters(process.resourcesPath):[];
  const officePreview=createOfficePreview([...bundledConverters,...(platform.officeConverters||platform.officePrograms.libreoffice)],{bundled:bundledConverters});
  app.once('will-quit',()=>officePreview.close());
  bridge=new FileBridge({root,checklist:path.join(__dirname,'ui','Checklist.html'),state:path.join(profile,'file-access.json'),picker:async(route,data)=>{
   const directory=data.documentPath?path.dirname(data.documentPath):app.getPath('documents');
   if(route==='pick-folder'){
    const result=await dialog.showOpenDialog(win,{title:'Подключить папку материалов',defaultPath:directory,properties:['openDirectory']});
    return result.canceled?null:result.filePaths[0];
   }
   const studio={name:'Документы Pipeline Studio',extensions:['html','htm','json']};
   const drawio={name:'Схемы draw.io',extensions:['drawio','xml']};
   const filters=route==='pick'?[{name:'Материалы',extensions:[...EXTENSIONS].map(e=>e.slice(1))}]
    :route==='pick-save'?[{name:'Документ Pipeline Studio',extensions:['html','htm']}]
    :data.format==='checklist'?[{name:'Чек-лист приёмки',extensions:['html','htm']}]
    :data.format==='drawio'?[drawio,{name:'Все файлы',extensions:['*']}]
    :[{name:'Схемы Studio и draw.io',extensions:[...studio.extensions,...drawio.extensions]},studio,drawio,{name:'Все файлы',extensions:['*']}];
   if(route==='pick-save'){
    const name=data.name||'Новый процесс.html';
    const result=await dialog.showSaveDialog(win,{title:'Сохранить документ Pipeline Studio',defaultPath:data.documentPath?path.join(directory,name):name,filters});
    return result.canceled?null:result.filePath;
   }
   const result=await dialog.showOpenDialog(win,{title:data.format==='checklist'?'Подключить чек-лист приёмки':route==='pick-document'?'Открыть документ Pipeline Studio':'Выбрать оригинал',defaultPath:directory,properties:['openFile'],filters});
   return result.canceled?null:result.filePaths[0];
  },opener:async(file,folder)=>{
   if(folder){shell.showItemInFolder(file);return;}
   await officeViewer.open(file);
  }});
  if(app.isPackaged&&process.argv.some(a=>a.startsWith('pipelinestudio://'))){await handleArgs(process.argv);app.quit();return;}
  win=new BrowserWindow({titleBarStyle:'hidden',titleBarOverlay:{color:'#edf1fa',symbolColor:'#344865',height:32},width:1440,height:940,minWidth:900,minHeight:600,title:'Pipeline Studio',show:!hidden,backgroundColor:'#f7f8fc',icon:path.join(__dirname,platform.icon),webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,plugins:true}});
  Menu.setApplicationMenu(null);
  ipcMain.handle('studio:file',async(event,route,data)=>{
   if(!isEditorSender(event,win.webContents,isEditorURL))throw Error('Команда доступна только редактору Studio');
   if(route==='office-viewer-settings')return {...officeViewer.get(),previewBundled:Boolean(findExecutable(bundledConverters))};
   if(route==='set-office-viewer')return officeViewer.set(data?.id);
   if(route==='export-pdf'){
    const label=path.win32.basename(String(data?.name||'Схема')).replace(/[<>:"|?*\p{Cc}]/gu,'').slice(0,180);
    const result=await dialog.showSaveDialog(win,{title:'Сохранить схему в PDF',defaultPath:label+'.pdf',filters:[{name:'PDF',extensions:['pdf']}]});
    if(result.canceled||!result.filePath)return {cancelled:true};
    if(path.extname(result.filePath).toLowerCase()!=='.pdf')throw Error('Выберите файл PDF');
    const pdf=await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true});
    await writeAtomic(result.filePath,pdf);
    return {filename:path.basename(result.filePath)};
   }
   if(route==='export-table'){
    const {format,name,text}=data||{};
    if(!['csv','tsv','json'].includes(format)||typeof name!=='string'||typeof text!=='string')throw Error('Нужны данные таблицы и формат CSV, TSV или JSON');
    if(Buffer.byteLength(text,'utf8')>40*1024*1024)throw Error('Выгрузка превышает 40 МБ');
    const label=path.win32.basename(name).replace(/[<>:"|?*\p{Cc}]/gu,'').slice(0,200);
    const filename=label.toLowerCase().endsWith('.'+format)?label:(label||'Таблица')+'.'+format;
    const {canceled,filePath}=await dialog.showSaveDialog(win,{title:'Сохранить данные таблицы',defaultPath:filename,filters:[{name:format.toUpperCase(),extensions:[format]}]});
    if(canceled||!filePath)return {cancelled:true};
    if(path.extname(filePath).toLowerCase()!=='.'+format)throw Error('Имя файла должно заканчиваться на .'+format);
    await writeAtomic(filePath,text);
    return {filename:path.basename(filePath)};
   }
   if(route==='preview-office'){
    try{return await officePreview.open(bridge.resolve(data||{}));}
    catch(error){return {error:error.message};}
   }
   if(route==='open-url'){
    const u=new URL(data.url);
    if(!['http:','https:'].includes(u.protocol))throw Error('Нужен HTTP / HTTPS адрес');
    await shell.openExternal(u.href);
    return {opened:true};
   }
   if(['verify-pdf','read-pdf','read-office-pdf'].includes(route)){
    const file=route==='read-office-pdf'?fileURLToPath((await officePreview.open(bridge.resolve(data))).fileURL):
     bridge.resolve({nativePath:fileURLToPath(data.url)});
    if(path.extname(file).toLowerCase()!=='.pdf')throw Error('Для предпросмотра нужен PDF-файл');
    const handle=await fs.promises.open(file,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK);
    try{
     if(!(await handle.stat()).isFile())throw Error('Для предпросмотра нужен PDF-файл');
     // A positional check keeps the cursor at the PDF header for readFile().
     const bytes=Buffer.alloc(1024),{bytesRead}=await handle.read(bytes,0,bytes.length,0);
     if(!/^[ \t\r\n]*%PDF-[0-9]\.[0-9]/.test(bytes.toString('utf8',0,bytesRead).replace(/^\uFEFF/,'')))throw Error('Для предпросмотра нужен PDF-файл');
     if(route!=='verify-pdf'){
      if((await handle.stat()).size>64*1024*1024)throw Error('Для разметки нужен PDF до 64 МБ.');
      return new Uint8Array(await handle.readFile());
     }
     return {url:pathToFileURL(file).href};
    }finally{await handle.close();}
   }
   if(!['pick','pick-document','pick-folder','pick-save','stat','link','read-document','open','folder','save','file-revisions','save-checklist','default-checklist','save-default-checklist'].includes(route))throw Error('Неизвестная команда');
   return bridge.command(route,data);
  });
  win.webContents.on('will-navigate',(event,url)=>{if(!isEditorURL(url)){event.preventDefault();external(url).catch(e=>dialog.showErrorBox('Не удалось открыть источник',e.message));}});
  win.webContents.setWindowOpenHandler(({url})=>{if(url!=='about:blank')external(url).catch(e=>dialog.showErrorBox('Не удалось открыть источник',e.message));return {action:'deny'};});
  win.webContents.session.setPermissionRequestHandler((contents,permission,callback,details)=>callback(contents===win.webContents&&details.isMainFrame!==false&&(!details.requestingUrl||isEditorURL(details.requestingUrl))&&['clipboard-read','clipboard-sanitized-write'].includes(permission)));
  win.webContents.on('will-prevent-unload',event=>{const answer=dialog.showMessageBoxSync(win,{type:'question',title:'Есть несохранённые изменения',message:'Сохранить HTML перед закрытием?',buttons:['Сохранить и закрыть','Закрыть без сохранения','Отмена'],defaultId:0,cancelId:2});if(answer===1)event.preventDefault();else if(answer===0)win.webContents.executeJavaScript('Studio.saveDocument().then(()=>!Studio.state.fileDirty)').then(saved=>{if(saved)win.close()}).catch(e=>dialog.showErrorBox('Не удалось сохранить',e.message));});
  if(!process.argv.includes('--studio-no-register'))platform.registerProtocol?.(app,executable,__dirname);
  await win.loadURL(uiURL);ready=true;await handleArgs(process.argv,startupOpenVersion);for(const {args,version,workingDirectory} of pendingArgs)await handleArgs(args,version,workingDirectory);
  const reportIndex=process.argv.indexOf('--studio-smoke-report');if(reportIndex>=0){const report=path.resolve(process.argv[reportIndex+1]),data=await win.webContents.executeJavaScript('({uiVersion:document.querySelector(".version-tag")?.textContent,home:Studio.state.home,readOnly:Studio.state.readOnly,nativePath:Studio.document.nativePath,pages:Studio.state.project?.pages.map(p=>({id:p.id,nodes:p.nodes.map(n=>({id:n.id,x:n.x,y:n.y,w:n.w,h:n.h}))}))})');const probe=process.argv.indexOf('--studio-probe-original');if(probe>=0)data.probe=await bridge.command('link',{nativePath:process.argv[probe+1]});fs.writeFileSync(report,JSON.stringify({version:app.getVersion(),executable,uiURL,webPreferences:win.webContents.getLastWebPreferences(),...data},null,2),{flag:'wx'});}
 });
 app.on('window-all-closed',()=>app.quit());
}
