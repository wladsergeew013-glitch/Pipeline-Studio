'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url'),{launchTestDesktop}=require('./browser_runtime');
const B=path.resolve(__dirname,'..'),version=fs.readFileSync(path.join(B,'VERSION'),'utf8').trim(),checks=[],errors=[],check=(name,value)=>{assert(value,name);checks.push(name);console.log('PASS',name)};
const fixture=()=>({id:'native-review',format:'pipeline-studio',schemaVersion:6,title:'Native review',revision:0,materials:[],viewState:{compact:false},pages:[{id:'p',title:'Page',collapseMode:'nodes',nodes:['a','b','c'].map((id,i)=>({id,title:id,type:'block',x:i?400:100,y:i===2?300:100,w:120,h:60,relativeLock:true})),edges:[{id:'ab',source:'a',target:'b',sourcePort:'right',targetPort:'left',bus:'comb'},{id:'ac',source:'a',target:'c',sourcePort:'right',targetPort:'left',bus:'comb'}],buses:[{id:'comb',hub:'a',mode:'out',port:'right',symmetry:false}],groups:[],drawings:[],layoutOptions:{autoSpace:false,busSymmetry:false}}]});
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').match(/<script id="pipeline-document" type="application\/json">([\s\S]*?)<\/script>/)[1]);
function samplePDF(){
 const stream='0.1 0.3 0.7 rg 20 20 160 100 re f\n',objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 140] /Resources << >> /Contents 4 0 R >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream'];
 let text='%PDF-1.4\n';const offsets=[0];for(let i=0;i<objects.length;i++){offsets.push(text.length);text+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n'}
 const start=text.length;text+='xref\n0 5\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';return Buffer.from(text,'ascii');
}
(async()=>{
 fs.mkdirSync(path.join(B,'qa'),{recursive:true});
 const base=fs.mkdtempSync(path.join(B,'qa/review-desktop-')),companion=fs.mkdtempSync(path.join(B,'qa/review-sibling-'));
 const author=path.join(base,'author'),recipient=path.join(base,'recipient');fs.mkdirSync(path.join(author,'materials'),{recursive:true});fs.mkdirSync(path.join(author,'Reports'));fs.mkdirSync(path.join(recipient,'materials'),{recursive:true});
 const source=path.join(author,'materials/diagram.png'),target=path.join(author,'Process.html'),saveAs=path.join(author,'Reports/Process.html');fs.writeFileSync(source,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1sAAAAASUVORK5CYII=','base64'));
 const startup=path.join(base,'Стартовый документ.json');fs.writeFileSync(startup,JSON.stringify({...fixture(),title:'STARTUP DOCUMENT'}));
 const app=await launchTestDesktop(path.join(base,'profile'),{cwd:base,args:[path.basename(startup)]});
 try{
  const p=await app.firstWindow();p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000);
  // Electron can expose the first window before the editor script is loaded.
  await p.waitForFunction(()=>window.Studio?.state?.project?.title==='STARTUP DOCUMENT'&&!window.Studio.state.home);
  check('N13 packaged fresh startup opens its command-line document after editor initialization',await p.evaluate(()=>Studio.state.project.title==='STARTUP DOCUMENT'));await p.evaluate(()=>Studio.closeProject());
  await p.waitForSelector('#home-new');check('Packaged application and editor both report '+version,(await app.evaluate(({app})=>app.getVersion()))===version&&(await p.locator('.version-tag').innerText())===version);
  const recentKey=await p.locator('[data-recent]').getAttribute('data-recent');
  await p.evaluate(()=>new Promise((resolve,reject)=>{
   const open=indexedDB.open('pipeline-studio-v1');
   open.onsuccess=()=>{
    const db=open.result,tx=db.transaction('store','readwrite'),store=tx.objectStore('store'),read=store.get('recent-v3');
    read.onsuccess=()=>{const [r]=read.result;store.put([r,...[1,2,3,4].map(i=>({...r,key:'old-'+i,modified:r.modified-i}))],'recent-v3');};
    tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
   };open.onerror=()=>reject(open.error);
  }));
  await p.reload();await p.locator('#home-open').waitFor();
  check('Five legacy entries for the same file become one on startup',await p.locator('[data-recent]').count()===1&&await p.locator('[data-recent]').getAttribute('data-recent')===recentKey);
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},startup);
  for(let i=0;i<2;i++){
   await p.locator('#home-open').click();await p.waitForSelector('#stage');await p.evaluate(()=>Studio.closeProject());
  }
  check('Opening the file twice through the native picker updates the same card',await p.locator('[data-recent]').count()===1&&await p.locator('[data-recent]').getAttribute('data-recent')===recentKey);
  const writeVersion=title=>fs.writeFileSync(startup,JSON.stringify({...fixture(),title}));
  writeVersion('ON DISK 1');
  await p.locator('#recent-refresh').click();
  await p.locator('.recent-state[data-state=changed]').waitFor();
  const modified=new Date(Math.floor(fs.statSync(startup).mtimeMs));
  check('Recents show the filename and filesystem modification time',await p.locator('.recent-info strong').innerText()===path.basename(startup)&&await p.locator('.recent-info time').getAttribute('datetime')===modified.toISOString());
  await app.evaluate(({shell})=>{global.reviewReveal=shell.showItemInFolder;shell.showItemInFolder=file=>{global.reviewRevealed=file}});
  await p.locator('[data-reveal-recent]').click();
  check('The folder icon reveals the exact source path',await app.evaluate(({shell})=>{shell.showItemInFolder=global.reviewReveal;return global.reviewRevealed})===startup);
  writeVersion('ON DISK 2');
  await p.locator('[data-recent]').click();await p.waitForSelector('#stage');
  check('Opening reads the latest bytes even after the status check',await p.evaluate(()=>Studio.state.project.title==='ON DISK 2'&&!Studio.state.fileDirty));
  await p.evaluate(async()=>{Studio.change(()=>Studio.state.project.title='PENDING');await Studio.closeProject()});
  writeVersion('ON DISK 3');
  await p.locator('#home-open').click();await p.locator('[data-version=file]').waitFor();
  await p.mouse.click(5,100);
  check('Opening an externally edited original offers both versions and ignores backdrop clicks',await p.locator('[data-version=draft]').isVisible());
  await p.keyboard.press('Escape');await p.locator('.modal').waitFor({state:'hidden'});
  await p.locator('[data-recent-draft]').click();await p.waitForSelector('#stage');
  check('Choosing the pending draft leaves the original unchanged',await p.evaluate(()=>Studio.state.project.title==='PENDING'&&Studio.state.fileDirty)&&JSON.parse(fs.readFileSync(startup)).title==='ON DISK 3');
  await p.evaluate(()=>Studio.closeProject());await p.locator('[data-choice=file]').click();await p.waitForSelector('#stage');
  check('The explicit file action bypasses an older pending edit',await p.evaluate(()=>Studio.state.project.title==='ON DISK 3'&&!Studio.state.fileDirty));
  await p.evaluate(()=>Studio.closeProject());await p.reload();
  await p.locator('.recent-item:has([data-state=recovery]) [data-recent]').click();await p.waitForSelector('#stage');
  check('The separate draft survives restart and keeps its edits',await p.evaluate(()=>Studio.document.recovery&&Studio.state.project.title==='PENDING'&&Studio.state.fileDirty));
  await p.evaluate(()=>Studio.closeProject());
  fs.renameSync(startup,startup+'.away');
  await p.locator('#recent-refresh').click();
  await p.locator('[data-state=missing]').waitFor();
  check('Missing originals have an explicit cached copy action',await p.locator('[data-recent-draft]').innerText()==='Открыть копию');
  fs.renameSync(startup+'.away',startup);
  await p.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await p.locator('[data-state=ok]').waitFor();
  check('Restoring an original re-enables opening it on focus',await p.locator('[data-choice=file]').count()===1);
  await app.evaluate(({dialog},{source,target})=>{global.reviewPick=source;global.reviewTarget=target;dialog.showOpenDialog=async()=>({canceled:false,filePaths:[global.reviewPick]});dialog.showSaveDialog=async()=>({canceled:false,filePath:global.reviewTarget});},{source,target});
  await p.evaluate(async project=>{await Studio.activateDocument(project);const info=await STUDIO_DESKTOP.call('pick',{});Studio.change(()=>Studio.state.project.materials.push({...info,id:'nested',title:'Nested image',kind:'image',version:1}));await Studio.saveDocument()},fixture());
  check('First native save serializes a nested source from the selected HTML location',read(target).materials[0].path==='materials/diagram.png'&&await p.evaluate(()=>Studio.state.project.materials[0].path==='materials/diagram.png'&&!Studio.state.fileDirty));
  await app.evaluate((_,file)=>global.reviewTarget=file,saveAs);await p.evaluate(()=>Studio.saveDocument(true));
  check('Native Save As rebases the nested source in the file and active document',read(saveAs).materials[0].path==='../materials/diagram.png'&&await p.evaluate(()=>Studio.state.project.materials[0].path==='../materials/diagram.png'));
  await app.evaluate((_,file)=>{
   const fs=process.getBuiltinModule('fs'),path=process.getBuiltinModule('path'),directory=path.dirname(file);
   global.reviewWriteFile=fs.promises.writeFile;global.reviewPause=true;global.reviewWriting=false;
   fs.promises.writeFile=async function(target,...args){
    if(global.reviewPause&&path.dirname(String(target))===directory&&path.basename(String(target)).startsWith('.pipeline-studio-')){
     global.reviewWriting=true;await new Promise(resolve=>global.reviewRelease=resolve);
    }
    return global.reviewWriteFile.call(this,target,...args);
   };
  },saveAs);
  await p.evaluate(()=>{Studio.change(()=>Studio.state.project.title='Snapshot written to HTML');window.reviewSaving=Studio.saveDocument()});
  const deadline=Date.now()+15000;while(!await app.evaluate(()=>global.reviewWriting)){if(Date.now()>deadline)throw Error('Native write did not start');await new Promise(r=>setTimeout(r,25));}
  await p.evaluate(()=>Studio.change(()=>Studio.state.project.title='Edited during native write'));
  await app.evaluate(()=>{global.reviewPause=false;global.reviewRelease();process.getBuiltinModule('fs').promises.writeFile=global.reviewWriteFile});await p.evaluate(()=>window.reviewSaving);
  check('Actual asynchronous native write leaves later edits marked unsaved',read(saveAs).title==='Snapshot written to HTML'&&await p.evaluate(()=>Studio.state.project.title==='Edited during native write'&&Studio.state.fileDirty));
  await p.evaluate(()=>Studio.saveDocument());check('A second native save writes the later edit and clears the dirty state',read(saveAs).title==='Edited during native write'&&await p.evaluate(()=>!Studio.state.fileDirty));
  const moved=path.join(recipient,'Process.html'),movedSource=path.join(recipient,'materials/diagram.png');fs.copyFileSync(target,moved);fs.copyFileSync(source,movedSource);
  await p.evaluate(()=>Studio.closeProject());
  const paths=await p.locator('.recent-path').evaluateAll(els=>els.map(el=>el.title));
  check('Save As keeps the same-named original and its new copy in separate folders',paths.includes(target)&&paths.includes(saveAs));
  await app.evaluate((_,file)=>global.reviewPick=file,moved);await p.locator('#home-open').click();await p.waitForSelector('#stage');
  const resolved=await p.evaluate(()=>Studio.resolveMaterial(Studio.state.project.materials[0]));
  check('Packaged application resolves transferred HTML sources beside the recipient document',resolved===pathToFileURL(movedSource).href&&fs.existsSync(source));
  await p.evaluate(()=>Studio.saveDocument());const transferred=read(moved).materials[0];
  check('Saving transferred HTML keeps the recipient original and its signed link',transferred.path==='materials/diagram.png'&&transferred.nativePath===movedSource&&new URL(transferred.nativeOpenURL).searchParams.get('path')===movedSource&&await p.evaluate(()=>Studio.state.project.materials[0].path==='materials/diagram.png'));
  await p.evaluate(()=>Studio.closeProject());await p.locator('#home-open').click();await p.waitForSelector('#stage');
  check('Save, close and reopen keeps the transferred source identity',await p.evaluate(()=>Studio.resolveMaterial(Studio.state.project.materials[0]))===pathToFileURL(movedSource).href);
  const relativeDoc=path.join(recipient,'Relative.html'),reports=path.join(recipient,'Reports'),relativeSaved=path.join(reports,'Relative.html'),preview=path.join(recipient,'materials/preview.pdf');fs.mkdirSync(reports);fs.writeFileSync(preview,samplePDF());const relative=fixture();relative.materials=[{id:'relative',title:'Relative source',kind:'image',path:'materials/diagram.png',previewPath:'materials/preview.pdf'}];fs.writeFileSync(relativeDoc,'<script id="pipeline-document" type="application/json">'+JSON.stringify(relative)+'</script>');
  await p.evaluate(()=>Studio.closeProject());await app.evaluate((_,file)=>global.reviewPick=file,relativeDoc);await p.locator('#home-open').click();await p.waitForSelector('#stage');await app.evaluate((_,file)=>global.reviewTarget=file,relativeSaved);await p.evaluate(()=>Studio.change(()=>Studio.state.project.title='Edit before Save As'));await p.evaluate(()=>Studio.saveDocument(true));
  check('Relative-only original and PDF preview rebase together in native Save As',read(relativeSaved).materials[0].path==='../materials/diagram.png'&&read(relativeSaved).materials[0].previewPath==='../materials/preview.pdf'&&read(relativeSaved).materials[0].previewNativePath===preview);
  await p.evaluate(()=>Studio.undo());check('Native undo after Save As keeps source identity',await p.evaluate(()=>Studio.resolveMaterial(Studio.state.project.materials[0]))===pathToFileURL(movedSource).href);await p.evaluate(()=>Studio.redo());
  await p.evaluate(()=>Studio.closeProject());await app.evaluate((_,file)=>global.reviewPick=file,relativeSaved);await p.locator('#home-open').click();await p.waitForSelector('#stage');
  check('Reopening Save As still resolves the same relative original and preview',await p.evaluate(()=>Studio.resolveMaterial(Studio.state.project.materials[0]))===pathToFileURL(movedSource).href&&await p.evaluate(()=>Studio.resolveMaterial(Studio.state.project.materials[0],true))===pathToFileURL(preview).href);
  const externalDir=path.join(base,'External'),externalBudget=path.join(externalDir,'Budget.xlsx');fs.mkdirSync(externalDir);fs.writeFileSync(externalBudget,'chosen external budget');fs.writeFileSync(path.join(reports,'Budget.xlsx'),'different neighbour');
  await app.evaluate(({shell},file)=>{global.reviewPick=file;shell.openPath=async p=>{global.reviewOpenedBudget=p;return ''}},externalBudget);await p.evaluate(()=>Studio.registry('a'));await p.locator('#material-new-link').click();await p.locator('#mat-file-pick').click();await p.waitForFunction(()=>!document.querySelector('#mat-save').disabled);await p.locator('#mat-save').click();await p.waitForSelector('#registry-body');const budgetId=await p.evaluate(file=>Studio.state.project.materials.find(m=>m.nativePath===file).id,externalBudget);await p.locator('[data-material-action=external][data-material-id="'+budgetId+'"]').click();
  check('Actual source picker and open command retain the selected external Budget.xlsx',await app.evaluate(()=>global.reviewOpenedBudget)===externalBudget);await p.locator('.modal [data-close]').first().click();
  await p.evaluate(()=>{Studio.state.selected=new Set(['a','b','c']);Studio.render()});await p.keyboard.press('Control+d');
  check('Packaged Ctrl+D creates separate original and copied combs',await p.evaluate(()=>{const pg=Studio.state.project.pages[0];return pg.nodes.length===6&&pg.buses.length===2&&pg.edges.filter(e=>e.bus===pg.buses[0].id).length===2&&pg.edges.filter(e=>e.bus===pg.buses[1].id).length===2}));
  await p.evaluate(()=>Studio.undo());check('Packaged duplication remains a single undo operation',await p.evaluate(()=>Studio.state.project.pages[0].nodes.length===3&&Studio.state.project.pages[0].buses.length===1));
  const word=path.join(author,'preview-only.docx');fs.writeFileSync(word,'synthetic Word source');
  await p.evaluate(async({word,preview})=>{Studio.change(()=>Studio.state.project.materials.push({id:'native-preview-only',title:'Native Word preview',kind:'document',nativePath:word,previewNativePath:preview,version:1}));await Studio.openMaterial('native-preview-only')},{word,preview});
  check('R17 packaged Word viewer opens the real PDF when only previewNativePath is present',await p.locator('.modal iframe').getAttribute('src')===pathToFileURL(preview).href&&await p.evaluate(async()=>{const rows=await Studio.checkAllMaterials({network:false});return rows.filter(r=>r.id==='native-preview-only').length===2&&rows.filter(r=>r.id==='native-preview-only').every(r=>r.state==='ok')}));
  const payload=await p.evaluate(async url=>Array.from(await STUDIO_DESKTOP.call('read-pdf',{url})),pathToFileURL(preview).href);
  check('The PDF fragment picker receives the complete preview including the header',Buffer.from(payload).equals(fs.readFileSync(preview)));
  await p.locator('.modal [data-close]').first().click();
  await p.evaluate(async()=>{Studio.change(()=>Studio.state.project.materials.find(m=>m.id==='native-preview-only').nativePath+='-missing.docx');await Studio.openMaterial('native-preview-only')});
  check('N15 packaged viewer keeps a valid PDF preview when its original is missing',await p.locator('.modal iframe').getAttribute('src')===pathToFileURL(preview).href&&(await p.locator('.modal-content').innerText()).includes('Оригинал недоступен'));
  await p.locator('.modal [data-close]').first().click();
  const mislabeled=path.join(recipient,'materials/notes.pdf');fs.writeFileSync(mislabeled,'Ordinary text');
  await p.evaluate(async nativePath=>{
   Studio.change(()=>Studio.state.project.materials.push({id:'mislabeled-pdf',title:'Текстовый файл',kind:'pdf',nativePath,version:1}));
   await Studio.openMaterial('mislabeled-pdf');
  },mislabeled);
  check('Packaged PDF viewer rejects a file with a PDF extension and plain-text bytes',await p.locator('.modal iframe').count()===0&&/нужен PDF-файл/.test(await p.locator('.modal-content').innerText()));
  await p.locator('.modal [data-close]').first().click();
  const queuedA=path.join(author,'Reports/Queued.html'),queuedB=path.join(recipient,'Queued.html'),beforeSources=await p.evaluate(()=>Studio.state.project.materials.map(m=>[m.id,m.nativePath]));
  await app.evaluate(({dialog},targets)=>{global.reviewTargets=targets;dialog.showSaveDialog=async()=>({canceled:false,filePath:global.reviewTargets.shift()})},[queuedA,queuedB]);
  await p.evaluate(async()=>{await Promise.all([Studio.saveDocument(true),Studio.saveDocument(true)]);await Studio.saveDocument()});
  check('R03 packaged overlapping Save As operations retain the exact sources through a third save',[queuedA,queuedB].every(file=>read(file).materials.every(m=>m.nativePath===beforeSources.find(([id])=>id===m.id)[1]))&&await p.evaluate(file=>Studio.document.nativePath===file&&!Studio.state.fileDirty,queuedB));
  const slow=path.join(author,'Slow.json'),fast=path.join(recipient,'Fast.json');fs.writeFileSync(slow,JSON.stringify({...fixture(),title:'SLOW A'}));fs.writeFileSync(fast,JSON.stringify({...fixture(),title:'LATEST B'}));
  for(const uiWins of [false,true]){
   await app.evaluate(({app},{slow})=>{const fs=process.getBuiltinModule('fs');global.reviewOriginalStat=fs.promises.stat;global.reviewSlowStarted=false;global.reviewSlowDone=false;fs.promises.stat=async function(file,...args){if(String(file)===slow&&!global.reviewSlowDone){global.reviewSlowStarted=true;await new Promise(r=>global.reviewReleaseStat=r);global.reviewSlowDone=true}return global.reviewOriginalStat.call(this,file,...args)};app.emit('second-instance',{},[slow])},{slow});
   const deadline=Date.now()+15000;while(!await app.evaluate(()=>global.reviewSlowStarted)){if(Date.now()>deadline)throw Error('slow native open did not start');await new Promise(r=>setTimeout(r,25))}
   if(uiWins){await p.evaluate(()=>Studio.closeProject());await app.evaluate(({dialog},file)=>{global.reviewPick=file;dialog.showOpenDialog=async()=>({canceled:false,filePaths:[global.reviewPick]})},fast);await p.locator('#home-open').click()}
   else await app.evaluate(({app},file)=>app.emit('second-instance',{},[file]),fast);
   await p.waitForFunction(()=>Studio.state.project?.title==='LATEST B');await app.evaluate(()=>{global.reviewReleaseStat();process.getBuiltinModule('fs').promises.stat=global.reviewOriginalStat});await new Promise(r=>setTimeout(r,250));
   check('N13 packaged slow external open cannot replace '+(uiWins?'the newer UI picker':'the newer external request'),await p.evaluate(()=>Studio.state.project.title==='LATEST B'));
  }
  const keyboardTarget=path.join(recipient,'Keyboard.html');await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},keyboardTarget);
  await p.evaluate(()=>{Studio.change(()=>Studio.state.project.pages[0].edges[0].label='EXE OLD');Studio.state.selectedEdge='ab';Studio.state.selectedEdges=new Set(['ab']);Studio.render();Studio.fit()});await p.locator('.edge-label[data-edge="ab"]').dblclick();await p.locator('#quick-edge-label').fill('EXE QUICK SAVED');await p.locator('#quick-edge-label').press('Control+s');await p.waitForFunction(()=>!Studio.state.fileDirty);
  check('N12 packaged Ctrl+S from quick-label input writes the visible label to disk',read(keyboardTarget).pages[0].edges[0].label==='EXE QUICK SAVED');
  await p.evaluate(()=>{Studio.state.selectedEdge=null;Studio.state.selectedEdges.clear();Studio.state.selected=new Set(['a']);Studio.render()});await p.locator('#node-title').fill('EXE INSPECTOR SAVED');await p.locator('#node-title').press('Control+s');await p.waitForFunction(()=>!Studio.state.fileDirty);
  check('N05 packaged Ctrl+S without blur writes the inspector title to disk',read(keyboardTarget).pages[0].nodes[0].title==='EXE INSPECTOR SAVED');
  const projectRoot=path.join(companion,'Новый проект'),sheets=path.join(projectRoot,'Схемы'),resources=path.join(projectRoot,'Ресурсы');
  fs.mkdirSync(sheets,{recursive:true});fs.mkdirSync(resources);
  const companionDoc=path.join(sheets,'Процесс.html'),companionImage=path.join(resources,'Изображение.png');
  fs.copyFileSync(source,companionImage);
  const siblingProject={...fixture(),id:'sibling-source',materials:[{id:'sibling-image',title:'Изображение',kind:'image',path:'../Ресурсы/Изображение.png'}]};
  fs.writeFileSync(companionDoc,'<script id="pipeline-document" type="application/json">'+JSON.stringify(siblingProject)+'</script>');
  await app.evaluate(({dialog},{document,folder})=>{
   dialog.showOpenDialog=async(_,options)=>({canceled:false,filePaths:[options.properties.includes('openDirectory')?folder:document]});
  },{document:companionDoc,folder:projectRoot});
  await p.evaluate(()=>Studio.closeProject());await p.locator('#home-open').click();await p.waitForSelector('#stage');
  await p.evaluate(()=>Studio.registry());await p.locator('#registry-search').fill('Изображение');await p.locator('[data-mopen=sibling-image]').click();
  await p.locator('#viewer-bind-folder').click();
  await p.waitForFunction(()=>document.querySelector('.viewer-img')?.naturalWidth===1);
  check('Connecting the project folder opens a relative image in a sibling folder',await p.locator('.viewer-img').getAttribute('src')===pathToFileURL(companionImage).href);
  await p.locator('.modal [data-close]').click();
  check('Closing the retried preview returns to the filtered materials',await p.locator('#registry-search').inputValue()==='Изображение');
  await p.locator('.modal [data-close]').click();
  const editableCopy=path.join(path.dirname(companionDoc),'Редактируемая копия.html');
  await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},editableCopy);
  await p.locator('#top-actions [data-action=menu]').click();
  await p.locator('.document-command[data-action=save-editable-html]').click();
  await p.waitForFunction(file=>Studio.document.nativePath===file&&!Studio.state.fileDirty,editableCopy);
  const isEditable=file=>/<meta name="pipeline-studio-mode" content="editable">/.test(fs.readFileSync(file,'utf8').split('</head>',1)[0]);
  check('The native Save As command writes an editable HTML copy and keeps its relative source',
   isEditable(editableCopy)&&read(editableCopy).materials[0].path==='../Ресурсы/Изображение.png');
  await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},editableCopy);
  await p.evaluate(()=>Studio.closeProject());await p.locator('#home-open').click();await p.waitForSelector('#stage');
  await p.evaluate(()=>Studio.change(()=>{Studio.state.project.title='Edited after native reopen';}));
  await p.keyboard.press('Control+s');await p.waitForFunction(()=>!Studio.state.fileDirty);
  check('Native Ctrl+S preserves standalone editing after reopening from disk',
   isEditable(editableCopy)&&read(editableCopy).title==='Edited after native reopen');
  check('Packaged review scenarios produce no JavaScript errors',errors.length===0);
 }finally{
  await app.evaluate(()=>{if(global.reviewRelease)global.reviewRelease();if(global.reviewReleaseStat)global.reviewReleaseStat();if(global.reviewOriginalStat)process.getBuiltinModule('fs').promises.stat=global.reviewOriginalStat;if(global.reviewWriteFile)process.getBuiltinModule('fs').promises.writeFile=global.reviewWriteFile}).catch(()=>{});
  await app.close();fs.writeFileSync(path.join(B,'qa/browser-review-desktop.json'),JSON.stringify({checks,errors},null,2));
  for(const [folder,prefix] of [[base,'review-desktop-'],[companion,'review-sibling-']]){
   assert(folder.startsWith(path.join(B,'qa')+path.sep+prefix));fs.rmSync(folder,{recursive:true,force:true});
  }
 }
 console.log('TOTAL',checks.length);
})().catch(e=>{console.error(e);process.exitCode=1});
