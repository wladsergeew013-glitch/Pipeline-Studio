'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{spawnSync}=require('child_process'),{playwright:pw,launchOptions,launchTestDesktop,desktopScreenshot,desktopExecutable:exe,screenshotDir}=require('./browser_runtime');
const {fileURLToPath}=require('node:url');
const B=path.resolve(__dirname,'..');fs.mkdirSync(path.join(B,'qa'),{recursive:true});
const version=fs.readFileSync(path.join(B,'VERSION'),'utf8').trim();
const imageDir=screenshotDir('desktop'),base=fs.mkdtempSync(path.join(B,'qa/desktop-browser-')),profile=path.join(base,'profile'),source=path.join(base,'Author.html'),checks=[],errors=[],requests=[],check=(name,ok)=>{assert(ok,name);checks.push(name);console.log('PASS',name)};
const doc={format:'pipeline-studio',schemaVersion:6,id:'desktop-test',title:'Оригиналы',revision:0,materials:[],pages:[{id:'p',title:'Лист',nodes:[{id:'block',type:'block',title:'Источники',x:120,y:120,w:240,h:100,materials:[]}],edges:[],buses:[],groups:[],drawings:[]}]};fs.writeFileSync(source,'<script id="pipeline-document" type="application/json">'+JSON.stringify(doc)+'</script>');
const files=fs.readdirSync(path.join(B,'documents')).filter(n=>/^0[1-6] /.test(n)).sort().map(n=>{const p=path.join(base,n);fs.copyFileSync(path.join(B,'documents',n),p);return p});
const dispatchOriginal=(uri,env)=>{
 // Playwright launches its first Electron process without a sandbox on Linux test runners.
 const args=process.platform==='linux'?['--no-sandbox']:[];
 const result=spawnSync(exe,[...args,'--studio-hidden','--studio-no-register','--studio-test-profile',profile,uri],{env,timeout:30000,encoding:'utf8'});
 assert.equal(result.status,0,result.error?.message||result.stderr||result.signal);
};
(async()=>{const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;const app=await launchTestDesktop(profile);
let p;
try{
 p=await app.firstWindow();
 const publicShot=async(locator,target)=>{await p.evaluate(base=>{window.studioShotText=[];const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while(n=walker.nextNode())if(n.nodeValue.includes(base)){window.studioShotText.push([n,n.nodeValue]);n.nodeValue=n.nodeValue.replaceAll(base,'C:\\Pipeline Studio\\documents')}},base);try{await desktopScreenshot(app,locator,target)}finally{await p.evaluate(()=>{for(const [n,value] of window.studioShotText)n.nodeValue=value;delete window.studioShotText})}};let downloads=0;p.on('pageerror',e=>errors.push(e.message));p.on('download',()=>downloads++);p.on('request',r=>{if(r.url().startsWith('http://127.0.0.1'))requests.push(r.url())});
 fs.mkdirSync(imageDir,{recursive:true});await p.waitForSelector('#home-open');check('Actual packaged application starts the '+version+' editor',await p.locator('.version-tag').innerText()===version);check('Renderer has isolated native API without Node access',await p.evaluate(platform=>typeof STUDIO_DESKTOP.call==='function'&&STUDIO_DESKTOP.platform===platform&&typeof require==='undefined'&&typeof process==='undefined'&&!window.STUDIO_NATIVE,process.platform));
 await p.locator('#home-settings').click();
 const settings=p.getByRole('dialog',{name:'Настройки'});
 await settings.waitFor();
 check('The viewer settings use a single close control',await settings.locator('[data-close]').count()===1&&await settings.getByRole('button',{name:'Отмена',exact:true}).count()===0);
 await settings.locator('[data-close]').click();
 await app.evaluate(({dialog,shell},{source,files})=>{global.studioQA={queue:[source,...files],opened:[]};dialog.showOpenDialog=async(_win,options)=>{global.studioQA.filters=options.filters;const next=global.studioQA.queue.shift();return next?{canceled:false,filePaths:[next]}:{canceled:true,filePaths:[]}};shell.openPath=async p=>{global.studioQA.opened.push({p,folder:false});return ''};shell.showItemInFolder=p=>global.studioQA.opened.push({p,folder:true});},{source,files});
 await p.locator('#home-open').click();await p.waitForSelector('#stage');check('Desktop import records exact authoring HTML and keeps it editable',await p.evaluate(()=>!Studio.state.readOnly&&!!Studio.document.nativeDigest&&Studio.document.nativePath)===source);
 for(const nested of [false,true]){
  const item=nested?'#program-office':'.document-menu [data-action=application-settings]';
  await p.evaluate(()=>Studio.projectMenu());
  if(nested)await p.click('.document-menu [data-action=interface-settings]');
  for(const exit of ['close','escape','save']){
   await p.click(item);
   await p.waitForSelector('#office-viewer');
   if(exit==='escape')await p.keyboard.press('Escape');
   else await p.click(exit==='save'?'#office-viewer-save':'.modal [data-close]');
   await p.waitForSelector(item);
   check('Office preferences return to '+(nested?'program settings':'document menu')+' via '+exit,await p.locator(item).evaluate(el=>el===document.activeElement));
  }
  if(nested){await p.keyboard.press('Escape');await p.waitForSelector('.document-menu')}
  await p.keyboard.press('Escape');
 }
 check('Document picker separates Studio and draw.io formats',await app.evaluate(()=>{const formats=global.studioQA.filters.map(f=>f.extensions.join(','));
  return formats.includes('html,htm,json')&&formats.includes('drawio,xml')&&formats.includes('html,htm,json,drawio,xml');}));
 await p.evaluate(()=>Studio.action('menu'));
 await p.locator('[data-action=open-project-folder]').click();
 await p.waitForTimeout(100);
 check('Document menu reveals the exact document in its own folder',await app.evaluate((_,file)=>{
  const item=global.studioQA.opened.pop();return item?.folder&&item.p===file;
 },source));
 check('The window title identifies the editable file',/Pipeline Studio.*Author\.html/.test(await p.locator('#window-title').innerText()));
 if(['linux','win32'].includes(process.platform)){
  const dims=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getSize());
  await p.evaluate(()=>{const root=document.documentElement;root.style.setProperty('--ui-scale','1.2');root.setAttribute('data-scaled-ui','')});
  for(const width of [1440,900]){
   await app.evaluate(({BrowserWindow},w)=>BrowserWindow.getAllWindows()[0].setSize(w,820),width);
   await p.waitForFunction(()=>document.querySelector('.topbar').clientWidth>0);
   check('At 120% the title, commands and system controls fit the window at '+width,await p.evaluate(()=>{
    scrollTo(0,2000);
    const rect=sel=>document.querySelector(sel).getBoundingClientRect(),bar=document.querySelector('.topbar');
    return rect('#window-title').top===0&&rect('#window-title').bottom<=rect('.topbar').top&&
     rect('#top-commands').right<=rect('#top-actions').left&&rect('#top-actions').right<=innerWidth&&
     bar.scrollWidth<=bar.clientWidth&&!scrollY;
   }));
  }
  await p.evaluate(()=>{const root=document.documentElement;root.style.setProperty('--ui-scale','1');root.removeAttribute('data-scaled-ui')});
  await app.evaluate(({BrowserWindow},dims)=>BrowserWindow.getAllWindows()[0].setSize(...dims),dims);
 }

 await p.evaluate(()=>{
  const s=Studio.state;
  const n={id:'window-check',type:'table',title:'Полноэкранный режим',x:500,y:160,w:300,h:90,icons:[],materials:[],table:{widths:[150,150],cells:[[{text:'Первая'},{text:'Вторая'}]]}};
  Studio.Core.initTable(n);s.project.pages[0].nodes.push(n);s.selected=new Set([n.id]);Studio.render();Studio.action('table-edit');
 });
 await p.locator('#table-fullscreen').click();
 check('Fullscreen editing stays below native window controls',await p.evaluate(()=>{
  const top=document.querySelector('#window-title')?.getBoundingClientRect().bottom||0;
  const rect=document.querySelector('.table-dialog').getBoundingClientRect();
  return rect.top>=top&&rect.bottom<=innerHeight+1&&rect.height>innerHeight-65;
 }));
 await p.keyboard.press('Escape');await p.locator('.table-dialog [data-close]').click();
 await p.evaluate(()=>{const s=Studio.state;s.project.pages[0].nodes.pop();s.selected.clear();Studio.render();});
 const diagramPDF=path.join(base,'Selected.pdf');
 await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},diagramPDF);
 await p.evaluate(()=>{Studio.focusNode('block');Studio.action('print')});
 await p.locator('#paper-size').selectOption('A4');
 await p.locator('#print-selection').click();
 await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Selected.pdf'));
 const pdfBytes=fs.readFileSync(diagramPDF).toString('latin1');
 check('Desktop saves the selected block as one real PDF page',pdfBytes.startsWith('%PDF-')&&pdfBytes.match(/\/Type\s*\/Page\b/g)?.length===1);
 await p.evaluate(()=>Studio.registry('block'));const ids=[];for(const file of files){await p.locator('#material-new-link').click();await p.locator('#mat-file-pick').click();await p.waitForFunction(()=>!document.querySelector('#mat-save').disabled);assert.equal(await p.locator('#mat-file-path').innerText(),file);await p.locator('#mat-save').click();await p.waitForSelector('#registry-body');ids.push(await p.evaluate(name=>Studio.state.project.materials.find(m=>m.filename===name).id,path.basename(file)));}check('All six file types save real paths and app links automatically',await p.evaluate(()=>Studio.state.project.materials.length===6&&Studio.state.project.materials.every(m=>m.nativePath&&m.nativeOpenURL.startsWith('pipelinestudio://open?')&&!m.asset)));check('Desktop attaches originals without blob copies',await p.evaluate(()=>Studio.document.urls.size===0&&Studio.document.sessionFiles.size===0));
 await p.locator('#material-check').click();await p.waitForFunction(()=>!document.querySelector('#material-check').disabled);check('Desktop verifies availability inline without any host',await p.locator('.state-ok').count()===6&&requests.length===0);
 check('The portable application includes a LibreOffice converter',await p.evaluate(async()=>(await STUDIO_DESKTOP.call('office-viewer-settings')).previewBundled));
 const office=ids.slice(1,4),previewURLs=[];let wordPreviewSize;
 const format=p.locator('[data-registry-filter=format]'),search=p.locator('#registry-search');
 for(const [index,id] of office.entries()){
  const original=files[index+1],before=fs.readFileSync(original);
  if(index===0){await format.selectOption('doc');await search.fill('Word');}
  await p.locator('[data-mopen="'+id+'"]').click();
  const viewer=p.locator('.office-preview-dialog');await viewer.waitFor();
  await viewer.locator('iframe').waitFor({timeout:95000});
  const url=await viewer.locator('iframe').getAttribute('src');previewURLs.push(url);
  check('Bundled LibreOffice generates a real PDF for '+path.extname(original),fs.readFileSync(fileURLToPath(url)).subarray(0,5).toString()==='%PDF-'&&fs.readFileSync(original).equals(before));
  if(index===0){
   await viewer.frameLocator('iframe').locator('article canvas').first().waitFor();
   const percent=viewer.locator('#pdf-view-zoom');
   await percent.fill('161');await percent.press('Enter');
   const initial=await viewer.boundingBox(),grip=await viewer.locator('.dialog-size-grip').boundingBox();
   check('Word preview fills the window and gives the page all space below the header',await viewer.evaluate(dialog=>{
    const frame=dialog.querySelector('iframe').getBoundingClientRect(),box=dialog.getBoundingClientRect();
    const header=dialog.querySelector('.modal-head').getBoundingClientRect();
    const close=dialog.querySelector('[data-close]').getBoundingClientRect();
    const top=document.querySelector('#window-title')?.getBoundingClientRect().bottom||0;
    return box.width>=innerWidth-18&&box.height>=innerHeight-top-18&&frame.width>=box.width-2&&
     header.top>=top&&close.top>=top&&box.bottom<=innerHeight&&
     Math.abs(frame.top-header.bottom)<=1&&Math.abs(frame.bottom-box.bottom)<=1&&close.width===24&&close.height===24;
   }));
   await p.evaluate(()=>setUIScale(120));
   check('At 120% all preview buttons clear the system title bar',await viewer.evaluate(dialog=>{
    const top=document.querySelector('#window-title')?.getBoundingClientRect().bottom||0;
    return [...dialog.querySelectorAll('.modal-head :is(button,a)')].filter(el=>el.offsetWidth).every(el=>{
     const r=el.getBoundingClientRect();return r.top>=top&&r.right<=innerWidth;
    });
   }));
   await p.evaluate(()=>setUIScale(100));
   const x=grip.x+grip.width/2,y=grip.y+grip.height/2;
   await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-100,y-70,{steps:6});await p.mouse.up();
   await p.waitForFunction(()=>!document.querySelector('.office-preview-dialog.modal-dragging'));
   const resized=await viewer.boundingBox();
   await p.locator('.modal-overlay').click({position:{x:4,y:4}});
   const frame=viewer.locator('iframe'),frameBox=await frame.boundingBox(),afterClick=await viewer.boundingBox();
   check('Word preview stays open and fits its smaller window after resize and an outside click',
    Math.abs(resized.width-initial.width+100)<=2&&Math.abs(resized.height-initial.height+70)<=2&&afterClick.width===resized.width&&
    Math.abs(frameBox.width-resized.width)<=2&&Math.abs(frameBox.y+frameBox.height-resized.y-resized.height)<=2&&await frame.getAttribute('src')===url);
   const nextGrip=await viewer.locator('.dialog-size-grip').boundingBox();
   await p.mouse.move(nextGrip.x+8,nextGrip.y+8);await p.mouse.down();
   await p.mouse.move(nextGrip.x+8-(resized.width-500),nextGrip.y+8,{steps:6});await p.mouse.up();
   await p.waitForFunction(()=>!document.querySelector('.office-preview-dialog.modal-dragging'));
   check('Narrow previews keep the file actions before Close and wrap PDF navigation below',await viewer.evaluate(dialog=>{
    const actions=dialog.querySelector('.preview-actions').getBoundingClientRect();
    const close=dialog.querySelector('[data-close]').getBoundingClientRect();
    const box=dialog.getBoundingClientRect();
    const navigation=dialog.querySelector('.pdf-navigation').getBoundingClientRect();
    return box.width<=502&&navigation.top>=close.bottom&&actions.left>=box.left&&actions.right<=close.left&&
      navigation.left>=box.left&&navigation.right<=box.right;
   }));
   wordPreviewSize=await viewer.boundingBox();
  }else{
   const box=await viewer.boundingBox();
   check('The '+path.extname(original)+' source opens with its own preview size',box.width>wordPreviewSize.width);
  }
  await viewer.getByRole('button',{name:'Открыть оригинал'}).click();await p.locator('#office-preview-back').click();
  if(index===0){
   check('Returning from a preview restores the selected resource filters and search',await format.inputValue()==='doc'&&await search.inputValue()==='Word');
   await p.locator('#registry-reset').click();
  }
 }
 const opened=await app.evaluate(()=>global.studioQA.opened);
 check('Office previews retain the command that opens each exact original',opened.length===3&&opened.every((e,i)=>e.p===files[i+1])&&downloads===0);
 const file=files[1],id=office[0];
 const openWord=async()=>{await p.locator('[data-mopen="'+id+'"]').click();const frame=p.locator('.office-preview-dialog iframe');await frame.waitFor({timeout:95000});return frame.getAttribute('src')};
 check('An unchanged Office file reuses its PDF preview',await openWord()===previewURLs[0]);
 await p.frameLocator('.office-preview-dialog iframe').locator('article canvas').first().waitFor();
 check('The generated Word preview also remembers its own zoom',await p.inputValue('#pdf-view-zoom')==='161%');
 const reopened=await p.locator('.office-preview-dialog').boundingBox();
 check('The Word source also restores its window after viewing other Office files',reopened.width===wordPreviewSize.width&&reopened.height===wordPreviewSize.height);
 await p.keyboard.press('Escape');
 const info=fs.statSync(file);fs.utimesSync(file,info.atime,new Date(info.mtimeMs+10000));
 check('An updated Office file regenerates its preview',await openWord()!==previewURLs[0]);
 await p.keyboard.press('Escape');
 await p.locator('#registry-body [data-material-action=location][data-material-id="'+ids[1]+'"]').click();await p.locator('[data-location-native]').click();check('Desktop Explorer action uses the original location',(await app.evaluate(()=>global.studioQA.opened)).some(e=>e.folder&&e.p===files[1]));await p.locator('[data-location-close]').click();
 await p.locator('[data-mopen="'+ids[0]+'"]').click();check('Desktop PDF preview directly references original file',await p.locator('.modal iframe').getAttribute('src').then(s=>s.startsWith('file:')));await p.waitForTimeout(400);await desktopScreenshot(app,p.locator('body'),path.join(B,'qa/desktop-pdf.png'));await p.locator('[data-close]').click();
 await p.locator('[data-mopen="'+ids[4]+'"]').click();await p.locator('video').evaluate(v=>{v.muted=true;return v.play()});await p.waitForFunction(()=>document.querySelector('video').currentTime>0);check('Desktop video decodes and plays directly from original',await p.locator('video').evaluate(v=>v.videoWidth===640&&!v.error&&v.src.startsWith('file:')));await p.locator('[data-close]').click();
 await p.locator('[data-mopen="'+ids[5]+'"]').click();await p.waitForFunction(()=>document.querySelector('.viewer-img')?.naturalWidth===1280);check('Desktop image loads directly at original dimensions',await p.locator('.viewer-img').getAttribute('src').then(s=>s.startsWith('file:')));await p.locator('[data-close]').click();
 const moved=path.join(base,'Moved.png');fs.renameSync(files[5],moved);await p.locator('#material-check').click();await p.waitForFunction(()=>!document.querySelector('#material-check').disabled);check('Desktop detects moved original after viewing it',await p.locator('[data-registry-id="'+ids[5]+'"].source-missing').count()===1);await app.evaluate((_,moved)=>global.studioQA.queue.push(moved),moved);await p.locator('[data-mreplace="'+ids[5]+'"]').click();await p.locator('#mat-file-pick').click();await p.waitForFunction(()=>document.querySelector('#mat-file-path').textContent.endsWith('Moved.png'));await p.locator('#mat-save').click();check('Desktop replacement preserves ID and attachments',await p.evaluate(id=>Studio.state.project.pages[0].nodes[0].materials.includes(id)&&Studio.state.project.materials.find(m=>m.id===id).nativePath.endsWith('Moved.png'),ids[5]));
 await p.locator('#registry-search').fill('Word');await p.locator('[data-medit]').click();await p.keyboard.press('Escape');check('Desktop source editor returns to filtered materials',await p.locator('#registry-search').inputValue()==='Word');await p.locator('#registry-search').fill('');await p.locator('.modal-overlay').click({position:{x:4,y:4}});check('Desktop materials remain open after outside click',await p.locator('#registry-body').isVisible());await publicShot(p.locator('.modal'),path.join(imageDir,'materials.png'));await p.locator('[data-close]').click();
 await p.locator('#nodes .material-badges[data-source-owner=block]').focus();await p.keyboard.press('Shift+ArrowDown');
 await p.keyboard.press('Control+s');await p.waitForFunction(()=>!Studio.state.fileDirty);const html=fs.readFileSync(source,'utf8'),saved=JSON.parse(html.match(/<script id="pipeline-document" type="application\/json">(.*?)<\/script>/s)[1]);check('Desktop saves real HTML with full paths and signed app links',saved.materials.every(m=>m.nativePath&&m.nativeOpenURL.startsWith('pipelinestudio://'))&&!html.includes('window.STUDIO_NATIVE='));
 check('Desktop saves the moved source badge in the authoring HTML',!!saved.pages[0].nodes[0].materialBadgePosition&&await p.locator('#nodes [data-node=block] .material-badges.is-floating').isVisible());
 const before=(await app.evaluate(()=>global.studioQA.opened)).length,uri=saved.materials.find(m=>m.id===ids[1]).nativeOpenURL;dispatchOriginal(uri,env);await p.waitForTimeout(150);check('A second launch opens signed original in the running app',(await app.evaluate(()=>global.studioQA.opened)).length===before+1);
 const viewer=await pw.chromium.launch(launchOptions),htmlPage=await viewer.newPage();htmlPage.on('pageerror',e=>errors.push(e.message));try{await htmlPage.goto(require('url').pathToFileURL(source).href);await htmlPage.waitForSelector('#stage');await htmlPage.evaluate(()=>{window.studioFolderLaunch='';window.open=url=>{window.studioFolderLaunch=url;return null};Studio.registry()});await htmlPage.locator('[data-material-action=location][data-material-id="'+ids[5]+'"]').click();check('Saved HTML offers the same Explorer command without a folder picker',await htmlPage.locator('[data-location-native]').innerText()===(process.platform==='linux'?'Показать в папке':'Показать в Проводнике')&&await htmlPage.locator('[data-location-list]').count()===0);await htmlPage.locator('[data-location-native]').click();const launch=await htmlPage.evaluate(()=>window.studioFolderLaunch);assert.equal(new URL(launch).searchParams.get('action'),'folder');dispatchOriginal(launch,env);await p.waitForTimeout(150);check('Saved HTML Explorer link dispatches the exact original to the desktop',await app.evaluate((_,moved)=>global.studioQA.opened.some(e=>e.folder&&e.p===moved),moved));}finally{await viewer.close()}
 await app.evaluate(({shell})=>{global.studioQA.urls=[];shell.openExternal=async u=>global.studioQA.urls.push(u)});await p.evaluate(()=>{Studio.change(()=>Studio.state.project.materials.push({id:'website',kind:'link',title:'Внешний сайт',url:'https://example.invalid/studio-test'}));Studio.registry()});await p.locator('[data-mopen="website"]').click();check('Desktop website links open in the system browser',await app.evaluate(()=>global.studioQA.urls.includes('https://example.invalid/studio-test')));await p.locator('[data-close]').click();
 const copy=path.join(base,'Saved As.html');await app.evaluate(({dialog},copy)=>{dialog.showSaveDialog=async(_,options)=>{global.studioQA.saveOptions=options;return {canceled:false,filePath:copy}}},copy);await p.evaluate(()=>Studio.saveDocument(true));check('Desktop Save As defaults to the current authoring folder',path.dirname((await app.evaluate(()=>global.studioQA.saveOptions)).defaultPath)===base);check('Desktop Save As creates chosen HTML and preserves previous file',fs.existsSync(copy)&&fs.readFileSync(source,'utf8')===html&&await p.evaluate(()=>Studio.document.nativePath)===copy);
 await p.evaluate(()=>{Studio.change(()=>{const pg=Studio.state.project.pages[0];pg.nodes.push({id:'export-test',type:'table',title:'Выгрузка',x:420,y:120,w:200,h:110,materials:[],ports:[],table:{widths:[200],heights:[44,51],rowIds:['head','data'],colIds:['c'],headerRows:['head'],rowClasses:{data:'Класс A'},cells:[[{text:'Название'}],[{text:'Данные'}]]}});});});
 await p.locator('#nodes [data-node=export-test] .table-title').click({button:'right'});await p.locator('#canvas-context [data-category=table]').click();await p.locator('[data-context=table-export]').click();
 const exportStatus=p.locator('#table-export-status'),exportSave=p.locator('#table-export-save'),tableFile=path.join(base,'Выгрузка.csv');
 await app.evaluate(({dialog})=>{dialog.showSaveDialog=async()=>({canceled:true})});
 await exportSave.click();await exportStatus.getByText('Сохранение отменено').waitFor();
 check('Cancelling native table export creates no file and reports cancellation',!fs.existsSync(tableFile));
 await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},tableFile);
 await exportSave.click();await exportStatus.getByText('Таблица сохранена · Выгрузка.csv').waitFor();
 check('Native table export reports the saved filename after writing data and headers',fs.readFileSync(tableFile,'utf8')==='\uFEFFКласс;Название\r\nКласс A;Данные');
 await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath})},path.join(base,'missing','Выгрузка.csv'));
 await exportSave.click();await exportStatus.getByText('Не удалось сохранить таблицу',{exact:false}).waitFor();
 check('Native table export shows a distinct status on write failure',await exportStatus.getAttribute('data-state')==='error');
 await p.keyboard.press('Escape');
 check('Desktop operates without HTTP requests and emits no JS errors',requests.length===0&&errors.length===0);await publicShot(p.locator('body'),path.join(imageDir,'editor.png'));
}catch(e){
 if(p&&!p.isClosed())await desktopScreenshot(app,p.locator('body'),path.join(B,'qa/desktop-failure.png')).catch(()=>{});
 throw e;
}finally{
 await app.close();
 fs.writeFileSync(path.join(B,'qa/browser-desktop.json'),JSON.stringify({checks,errors,requests,fixture:base,executable:exe},null,2));
}
console.log('TOTAL',checks.length);
})().catch(e=>{console.error(e);process.exitCode=1});
