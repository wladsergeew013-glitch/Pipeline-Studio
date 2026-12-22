'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto'),{FileBridge}=require('../desktop/file-bridge.cjs');
const B=path.resolve(__dirname,'..');fs.mkdirSync(path.join(B,'qa'),{recursive:true});
const base=fs.mkdtempSync(path.join(B,'qa/desktop-unit-')),root=path.join(base,'project'),outside=path.join(base,'outside');fs.mkdirSync(root);fs.mkdirSync(outside);
const checks=[],ok=(name,value)=>{assert(value,name);checks.push(name);console.log('PASS',name)},reject=async fn=>{try{await fn();return false}catch{return true}};
(async()=>{try{
 const original=path.join(root,'Оригинал.docx');fs.writeFileSync(original,'original bytes');let chosen=original;const opens=[],state=path.join(base,'private.json'),config={root,state,picker:async()=>chosen,opener:async(p,folder)=>opens.push({p,folder})},bridge=new FileBridge(config);
 const template=path.join(root,'..','bundled.html'),profileFile=path.join(base,'Checklist.html');
 const shell=fs.readFileSync(path.join(B,'app/static/acceptance.html'),'utf8');
 const task=id=>({id,title:'Проверка '+id,text:'Текст',status:'todo',note:''});
 const checklist=rows=>shell.replace('id="data">[]','id="data">'+JSON.stringify(rows));
 fs.writeFileSync(template,checklist([task('2'),task('1')]));
 const profileBridge=new FileBridge({...config,checklist:template});
 const initial=await profileBridge.command('default-checklist',{nativePath:original});
 assert.equal(initial.nativePath,fs.realpathSync(profileFile));
 ok('Automatic checklist grants no access to the profile',await reject(()=>profileBridge.command('read-document',{nativePath:profileFile})));
 const save={digest:initial.digest,values:[['partial','Заметка'],['done','']]};
 await profileBridge.command('save-default-checklist',save);
 fs.writeFileSync(template,checklist([task('1'),task('3'),{...task('2'),text:'Новый текст'}]));
 const updated=await profileBridge.command('default-checklist');
 assert.deepEqual(updated.tasks.map(t=>[t.id,t.status,t.note]),[['1','done',''],['3','todo',''],['2','partial','Заметка']]);
 ok('Checklist upgrade preserves marks by ID',updated.tasks[2].text==='Новый текст');
 fs.appendFileSync(profileFile,' ');
 ok('Default checklist detects outside changes',await reject(()=>profileBridge.command('save-default-checklist',{digest:updated.digest,values:updated.tasks.map(t=>[t.status,t.note])})));
 fs.writeFileSync(profileFile,'invalid');
 ok('An invalid checklist is never overwritten',await reject(()=>profileBridge.command('default-checklist'))&&fs.readFileSync(profileFile,'utf8')==='invalid');
 const meta=await bridge.command('pick',{});ok('Desktop picker preserves absolute Unicode path',meta.nativePath===original&&meta.filename==='Оригинал.docx');ok('Desktop selection does not copy file contents',fs.readdirSync(root).length===1&&fs.readFileSync(original,'utf8')==='original bytes');ok('Desktop metadata exposes actual file URL',meta.fileURL.startsWith('file:')&&!meta.fileURL.startsWith('http'));
 await bridge.command('open',{nativePath:original});ok('Desktop open passes exact original to Windows',opens.at(-1).p===original&&!opens.at(-1).folder);await bridge.command('folder',{nativePath:original});ok('Desktop Explorer selects exact original',opens.at(-1).folder&&opens.at(-1).p===original);
 const moved=path.join(root,'Moved.docx');fs.renameSync(original,moved);ok('Desktop availability detects movement after earlier access',(await bridge.command('stat',{nativePath:original})).state==='missing');ok('Desktop cannot open a missing original',await reject(()=>bridge.command('open',{nativePath:original})));fs.renameSync(moved,original);
 const external=path.join(outside,'Other.docx');fs.writeFileSync(external,'private');ok('Desktop rejects unselected outside files',await reject(()=>bridge.command('stat',{nativePath:external})));ok('Desktop rejects traversal',await reject(()=>bridge.command('stat',{path:'../outside/Other.docx'})));const exe=path.join(root,'unsafe.exe');fs.writeFileSync(exe,'not executable');ok('Desktop never opens executables as materials',await reject(()=>bridge.command('open',{nativePath:exe})));
 const junction=path.join(root,'junction');fs.symlinkSync(outside,junction,'junction');ok('Desktop rejects files reached through a junction outside root',await reject(()=>bridge.command('stat',{nativePath:path.join(junction,'Other.docx')})));
 chosen=external;const selected=await bridge.command('pick',{});ok('Explicit external selection grants only that file',(await bridge.command('stat',{nativePath:external})).state==='ok');const restored=new FileBridge(config);await restored.openURI(selected.openURL);ok('Desktop signed Office link survives restarting app',opens.at(-1).p===external);ok('Desktop signed link rejects path substitution',await reject(()=>restored.openURI(selected.openURL.replace(encodeURIComponent(external),encodeURIComponent(original)))));ok('Desktop signed link rejects forged key',await reject(()=>restored.openURI(selected.openURL.replace(/key=.*/, 'key=bad'))));
 if(process.platform==='linux'){
  const sibling=path.join(base,'Project');fs.mkdirSync(sibling);
  const file=path.join(sibling,'Other.docx');fs.writeFileSync(file,'private');
  ok('Linux directory access preserves case',await reject(()=>bridge.command('stat',{nativePath:file})));
  const alternate=path.join(outside,'other.docx');fs.writeFileSync(alternate,'another original');
  ok('Linux file grants preserve case',await reject(()=>bridge.command('stat',{nativePath:alternate})));
 }
 const folderURL=new URL(selected.openURL);folderURL.searchParams.set('action','folder');await restored.openURI(folderURL.href);ok('Saved HTML signed location link reveals the exact original in Explorer',opens.at(-1).folder&&opens.at(-1).p===external);folderURL.searchParams.set('action','delete');ok('Signed links reject unknown actions',await reject(()=>restored.openURI(folderURL.href)));
 chosen=null;ok('Cancelling desktop picker creates no source',(await bridge.command('pick',{})).cancelled===true);
 const doc=path.join(outside,'Author.html');fs.writeFileSync(doc,'<script id="pipeline-document">{}</script>');chosen=doc;const document=await bridge.command('pick-document',{});ok('Desktop import reads HTML as data without executing it',(await bridge.command('read-document',{nativePath:doc})).text.includes('<script'));chosen=external;const adjacent=await bridge.command('pick',{documentPath:doc});ok('Source beside authoring document gets exact relative path',adjacent.path==='Other.docx');
 const materials=path.join(outside,'materials');fs.mkdirSync(materials);const relocated=path.join(materials,'Other.docx');fs.writeFileSync(relocated,'recipient bytes');const movedSource=await bridge.command('stat',{nativePath:external,path:'materials/Other.docx',documentPath:doc});ok('Transferred document prefers its relative source over an existing author original',movedSource.nativePath===relocated);fs.unlinkSync(relocated);ok('Missing relative source falls back to the granted original',(await bridge.command('stat',{nativePath:external,path:'materials/Other.docx',documentPath:doc})).nativePath===external);
 const first='<script id="pipeline-document">{"title":"one"}</script>';const saved=await bridge.command('save',{nativePath:doc,digest:document.digest,text:first});ok('Desktop saves exact chosen HTML',fs.readFileSync(doc,'utf8')===first);fs.writeFileSync(doc,'external edit');ok('Desktop detects external write conflict',await reject(()=>bridge.command('save',{nativePath:doc,digest:saved.digest,text:first})));ok('Desktop conflict preserves external content',fs.readFileSync(doc,'utf8')==='external edit');
 const raceTarget=await bridge.command('stat',{nativePath:doc});
 const writeFile=fs.promises.writeFile;
 fs.promises.writeFile=async(file,...args)=>{
  const result=await writeFile(file,...args);
  if(path.basename(file).startsWith('.pipeline-studio-'))fs.writeFileSync(doc,'edited while Studio staged its save');
  return result;
 };
 try{
  ok('An external write during staging is detected before native replacement',
   await reject(()=>bridge.command('save',{...raceTarget,text:first}))&&fs.readFileSync(doc,'utf8')==='edited while Studio staged its save');
  ok('A rejected native save cleans up its temporary file',!fs.readdirSync(path.dirname(doc)).some(name=>name.startsWith('.pipeline-studio-')));
 }finally{fs.promises.writeFile=writeFile;}
 const longDoc=path.join(root,(process.platform==='win32'?'a'.repeat(243):'я'.repeat(122))+'.html');
 fs.writeFileSync(longDoc,first,{mode:0o600});chosen=longDoc;
 const longTarget=await bridge.command('pick-document',{});
 const update=first.replace('one','long');
 await bridge.command('save',{...longTarget,text:update});
 ok('Atomic save works for an existing filename close to the platform limit',fs.readFileSync(longDoc,'utf8')===update);
 if(process.platform!=='win32')ok('Atomic replacement preserves existing file permissions',(fs.statSync(longDoc).mode&0o777)===0o600);
 const corruptState=path.join(base,'incomplete-profile.json');
 fs.writeFileSync(corruptState,'{"files":');
 const recovered=new FileBridge({...config,state:corruptState});
 ok('A truncated access profile still allows the app to start without granting outside files',
  (await recovered.command('stat',{nativePath:longDoc})).state==='ok'&&await reject(()=>recovered.command('stat',{nativePath:external})));
 chosen=external;await recovered.command('pick',{});
 ok('Selecting an external file repairs the access profile for the next launch',
  (await new FileBridge({...config,state:corruptState}).command('stat',{nativePath:external})).state==='ok');
 const fresh=path.join(root,'New.html');chosen=fresh;const target=await bridge.command('pick-save',{});await bridge.command('save',{nativePath:fresh,digest:target.digest,text:first});ok('Desktop Save As creates only chosen HTML',fs.readFileSync(fresh,'utf8')===first);ok('Desktop refuses unselected save target',await reject(()=>bridge.command('save',{nativePath:path.join(root,'Wrong.html'),text:first})));
 const d=crypto.createHash('sha256').update(first).digest('hex'),requests=[bridge.command('save',{nativePath:fresh,digest:d,text:first.replace('one','two')}),bridge.command('save',{nativePath:fresh,digest:d,text:first.replace('one','three')})],results=await Promise.allSettled(requests);ok('Concurrent saves serialize and reject stale second digest',results[0].status==='fulfilled'&&results[1].status==='rejected');ok('Desktop refuses malformed command payload',await reject(()=>bridge.command('stat',[])));
 const identityDoc=path.join(root,'Process.html'),localBudget=path.join(root,'Budget.xlsx'),externalBudget=path.join(outside,'Budget.xlsx');fs.writeFileSync(identityDoc,'<script id="pipeline-document">{}</script>');fs.writeFileSync(localBudget,'local budget');fs.writeFileSync(externalBudget,'selected budget');chosen=identityDoc;await bridge.command('pick-document',{});chosen=externalBudget;const pickedBudget=await bridge.command('pick',{documentPath:identityDoc}),budgetData={...pickedBudget,documentPath:identityDoc};
 ok('External picker returns a true document-relative address rather than a basename',path.resolve(path.dirname(identityDoc),pickedBudget.path)===externalBudget&&pickedBudget.path!=='Budget.xlsx');
 await bridge.command('open',budgetData);ok('Opening a chosen external source cannot substitute a same-named neighbour',opens.at(-1).p===externalBudget);await bridge.command('folder',budgetData);ok('Source location uses the same selected external file',opens.at(-1).p===externalBudget&&opens.at(-1).folder);
 ok('Source inspection and signed link keep the same selected external identity',(await bridge.command('stat',budgetData)).nativePath===externalBudget&&new URL((await bridge.command('link',budgetData)).openURL).searchParams.get('path')===externalBudget);
 ok('A source without a document base has no fabricated portable basename',(await bridge.command('pick',{})).path==='');
 const limitFile=path.join(root,'Limit.html');chosen=limitFile;const limitTarget=await bridge.command('pick-save',{}),prefix='<script id="pipeline-document">',limit=40*1024*1024;
 const text=prefix+'я'.repeat(Math.floor((limit-Buffer.byteLength(prefix))/2))+(Buffer.byteLength(prefix)%2?'x':'');
 assert.equal(Buffer.byteLength(text),limit);
 const limitSaved=await bridge.command('save',{...limitTarget,text});ok('R11 a document at the UTF8 byte limit saves and can be reopened',(await bridge.command('read-document',limitSaved)).text===text);
 ok('R11 a document over the UTF8 limit is rejected before writing',await reject(()=>bridge.command('save',{...limitSaved,text:text+'я'})));
 ok('R11 an oversized save preserves the previous file',fs.statSync(limitFile).size===limit);
 const oversized=path.join(root,'Oversized.html');fs.writeFileSync(oversized,'x');fs.truncateSync(oversized,40*1024*1024+1);chosen=oversized;
 const originalRead=fs.promises.readFile;let oversizedReads=0;fs.promises.readFile=async(p,...args)=>{if(p===oversized)oversizedReads++;return originalRead(p,...args)};
 try{ok('Q01 oversized picker and read-document reject before reading bytes',await reject(()=>bridge.command('pick-document',{}))&&await reject(()=>bridge.command('read-document',{nativePath:oversized}))&&oversizedReads===0)}finally{fs.promises.readFile=originalRead}
 }finally{fs.writeFileSync(path.join(B,'qa/desktop-files.json'),JSON.stringify({checks},null,2));assert(path.resolve(base).startsWith(path.resolve(B,'qa')+path.sep+'desktop-unit-'));fs.rmSync(base,{recursive:true,force:true});}console.log('TOTAL',checks.length);
})().catch(e=>{console.error(e);process.exitCode=1});
