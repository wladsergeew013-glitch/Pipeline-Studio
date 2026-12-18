'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');

(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-source-merge-'));
 const browser=await playwright.chromium.launch(launchOptions);
 try{
  const p=await browser.newPage({viewport:{width:1360,height:840}}),errors=[];
  p.setDefaultTimeout(5000);p.on('pageerror',e=>errors.push(e.message));
  await p.goto(pathToFileURL(path.resolve('Pipeline-Studio.html')).href);
  await p.waitForSelector('#home-new');
  await p.evaluate(async()=>{
   const pages=['Первый','Второй'].map((title,i)=>{
    const pg=Studio.Core.createPage(title);
    pg.nodes.push({id:'step'+i,type:'block',title:'Пример',html:'<a data-open-material="old">Пример</a>',
     x:80,y:70,w:290,h:140,materials:i?['old']:['old','current']});
    return pg;
   });
   pages[1].nodes[0].phantomOf={pageId:pages[0].id,nodeId:'step0'};
   const materials=[
    {id:'old',kind:'document',title:'Старый бланк',path:'Архив/Бланк.docx'},
    {id:'current',kind:'document',title:'Бланк',path:'Шаблоны/Бланк.docx'},
    {id:'link',kind:'page',title:'На второй лист',target:{pageId:pages[1].id}}
   ];
   await Studio.activateDocument({id:'merge-doc',title:'Формы',schemaVersion:6,format:'pipeline-studio',
    pages,materials,viewState:{compact:false}},{name:'Формы.html'});
   Studio.document.sessionFiles.set('old',new File(['test'],'Бланк.docx'));
   Studio.registry();
  });
  const snapshot=()=>p.evaluate(()=>{const s=Studio.state;return {pages:s.project.pages,materials:s.project.materials,
   history:s.history.length,oldFile:Studio.document.sessionFiles.has('old')};});
  const before=await snapshot(),choose=async()=>{
   await p.click('[data-mreplace=old]');
   assert(await p.isVisible('#mat-file-pick'));
   await p.click('[data-replace-mode=existing]');
   assert.equal(await p.locator('[data-merge-target]').count(),1);
   assert(await p.isDisabled('#replace-merge'));
   await p.fill('#replace-search','Шаблоны');
   await p.check('[data-merge-target=current]');
   assert(await p.isEnabled('#replace-merge'));
  };
  await p.fill('#registry-search','Старый');await choose();
  await p.fill('#replace-search','нет такой записи');
  assert(await p.isDisabled('#replace-merge'));
  await p.keyboard.press('Escape');
  assert.equal(await p.inputValue('#registry-search'),'Старый');
  assert.deepEqual(await snapshot(),before);
  await p.setViewportSize({width:460,height:680});await choose();
  assert(await p.locator('.replacement-option').evaluate(el=>el.offsetHeight<145&&el.scrollWidth<=el.clientWidth+1));
  await p.click('#replace-merge');await p.waitForSelector('#registry-body');
  await p.keyboard.press('Escape');
  const after=await snapshot();
  assert.equal(after.history,before.history+1);assert(!after.oldFile);
  assert.deepEqual(after.materials.map(m=>m.id),['current','link']);
  assert.deepEqual(after.pages[1].nodes[0].phantomOf,before.pages[1].nodes[0].phantomOf);
  for(const pg of after.pages){
   assert.deepEqual(pg.nodes[0].materials,['current']);
   assert.match(pg.nodes[0].html,/data-open-material="current">Пример/);
  }
  await p.keyboard.press('Control+z');assert.deepEqual(await snapshot(),before);
  await p.evaluate(()=>Studio.redo());assert.deepEqual(await snapshot(),after);
  const html=await p.evaluate(async()=>Studio.buildDocumentHTML(await Studio.portableProject(),{editableHTML:true}));
  const file=path.join(dir,'Перенос.html');await fs.writeFile(file,html);
  await p.goto(pathToFileURL(file).href);await p.waitForSelector('#stage');await p.evaluate(()=>Studio.ready);
  const reopened=await snapshot();
  assert.deepEqual(reopened.materials.map(m=>m.id),['current','link']);
  for(const pg of reopened.pages)assert.deepEqual(pg.nodes[0].materials,['current']);
  assert.deepEqual(errors,[]);
  console.log('PASS cross-sheet source merge, filtering, cancel, linked blocks, session files, undo, redo and HTML reopen');
 }finally{await browser.close();await fs.rm(dir,{recursive:true,force:true});}
})().catch(err=>{console.error(err);process.exitCode=1;});
