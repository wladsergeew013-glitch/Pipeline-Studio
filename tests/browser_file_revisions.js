'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {playwright,launchOptions,launchTestDesktop,desktopScreenshot}=require('./browser_runtime');
const desktop=process.argv.includes('--desktop');
const project={format:'pipeline-studio',schemaVersion:6,id:'revision-check',title:'Пример',revision:4,
 pages:[{id:'p',title:'Заявки',nodes:[{id:'a',title:'Исходный',type:'block',x:80,y:100,w:160,h:90,icons:[],materials:['one']}],edges:[],buses:[],groups:[],drawings:[]}],
 materials:[{id:'one',title:'Описание',kind:'document',path:'Рядом.txt',filename:'Рядом.txt'}]};
(async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'studio-revisions-')),dir=path.join(root,'Рабочие файлы');
 const real=desktop&&process.env.STUDIO_REVISION_FIXTURE;
 await fs.mkdir(dir);
 const file=path.join(dir,real?'Схема РГ 19.html':'Заявка.html'),copies=path.join(dir,'Ревизии',path.basename(file));
 const copy=path.join(root,'Отдельный проект.html');
 if(real)await fs.cp(real,dir,{recursive:true});
 else await fs.writeFile(file,'<!DOCTYPE html><script id="pipeline-document" type="application/json">'+JSON.stringify(project)+'</script>');
 await fs.writeFile(path.join(dir,'Рядом.txt'),'Данные');
 const original=await fs.readFile(file,'utf8');
 // A portable export starts with no history. A project folder can already
 // contain snapshots that must survive creating and restoring a revision.
 let previous=[];
 if(real)try{previous=await fs.readdir(copies)}catch(e){if(e.code!=='ENOENT')throw e}
 const browser=desktop?await launchTestDesktop(path.join(root,'profile'),{args:[file]}):await playwright.chromium.launch(launchOptions);
 let p;const errors=[];
 try{
  p=desktop?await browser.firstWindow():await browser.newPage({viewport:{width:1180,height:840}});
  p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});p.setDefaultTimeout(9500);
  if(!desktop){
   // File System Access tests use a fresh, secure origin and the browser's
   // own temporary file system. No permission prompts or user paths.
   await p.route('https://studio.test/',route=>route.fulfill({path:path.resolve('Pipeline-Studio.html'),contentType:'text/html; charset=utf-8'}));
   await p.goto('https://studio.test/');
   await p.waitForSelector('#home-new');
   await p.evaluate(async ({project,name})=>{
    const root=await navigator.storage.getDirectory();
    const handle=await root.getFileHandle(name,{create:true}),out=await handle.createWritable();
    await out.write(JSON.stringify(project));await out.close();
    window.showDirectoryPicker=async()=>root;
    await Studio.activateDocument(project,{name,handle});
   },{project,name:path.basename(file)});
  }
  await p.waitForSelector('#stage');await p.evaluate(()=>Studio.ready);
  const el=sel=>p.locator(sel),click=sel=>p.click(sel);
  const read=()=>p.evaluate(()=>Studio.state.project.pages[0].nodes[0].title);
  const edit=name=>p.evaluate(name=>Studio.change(()=>Studio.state.project.pages[0].nodes[0].title=name),name);
  const menu=async id=>{await p.evaluate(()=>action('menu'));await click('.modal [data-action="'+id+'"]')};
  const expectText=async (selector,match)=>p.waitForFunction(([s,t])=>document.querySelector(s)?.textContent.includes(t),[selector,match]);
  const all=el('.revision-row'),entry=all.filter({hasText:'До проверки'});
  const before=await read();
  await edit('Первая правка');
  await menu('save-revision');
  if(!desktop)await click('#revision-folder');
  await el('#revision-name').fill('До проверки');
  await click('#revision-add');await entry.waitFor();
  await p.keyboard.press('Escape');
  await edit('Вторая правка');
  await menu('project-feature-settings');
  await click('#revisions-tab');await entry.click();
  await el('#revision-copy').waitFor();
  const length=await all.count();
  assert.equal(length,previous.length+1);
  if(desktop){
   if(process.env.STUDIO_REVISION_SHOT)await desktopScreenshot(browser,el('.modal'),process.env.STUDIO_REVISION_SHOT);
   await browser.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({filePath:target,canceled:false});},file);
   await click('#revision-copy');await expectText('.revision-status','новое имя');
   await browser.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({filePath:target,canceled:false});},copy);
  }
  await click('#revision-copy');await expectText('.revision-status','Создан отдельный проект');
  const text=desktop?await fs.readFile(copy,'utf8'):await p.evaluate(async()=>{
   const folder=await navigator.storage.getDirectory();
   for await(const [name,handle] of folder.entries())if(name.includes('До проверки'))return (await handle.getFile()).text();
  });
  const result=await p.evaluate(text=>Studio.parseDocumentText(text),text);
  assert.notEqual(result.id,await p.evaluate(()=>Studio.state.project.id));
  assert.equal(result.pages[0].nodes[0].title,'Первая правка');
  if(!real)assert.equal(result.materials[0].path,desktop?'Рабочие файлы/Рядом.txt':'Рядом.txt');
  else{
   const sources=await p.evaluate(()=>Studio.state.project.materials);
   assert.equal(result.materials.length,sources.length);
   for(const source of sources){
    const saved=result.materials.find(m=>m.id===source.id);
    assert.ok(saved);
    if(source.target)assert.deepEqual(saved.target,source.target);
    if(source.htmlSource)assert.ok(saved.htmlSource===source.htmlSource);
    for(const key of ['path','previewPath']){
     if(!source[key]||path.isAbsolute(source[key]))continue;
     assert.ok(saved[key]&&!path.isAbsolute(saved[key]));
     assert.equal(path.resolve(root,saved[key]),path.resolve(dir,source[key]));
    }
   }
  }
  assert.equal(await read(),'Вторая правка');
  await click('#revision-restore');
  await p.waitForFunction(()=>Studio.state.project.pages[0].nodes[0].title==='Первая правка'&&!Studio.state.saving);
  assert.equal(await fs.readFile(file,'utf8'),original);
  assert(await p.evaluate(()=>Studio.state.fileDirty));
  await p.keyboard.press('Control+z');await p.waitForFunction(()=>Studio.state.project.pages[0].nodes[0].title==='Вторая правка');
  await menu('project-feature-settings');await click('#revisions-tab');
  await all.filter({hasText:'Перед возвратом'}).waitFor();
  assert.equal(await all.count(),length+1);
  if(desktop){
   const files=await fs.readdir(copies);assert.equal(files.length,length+1);
   for(const name of previous)assert.ok(files.includes(name));
   const target=files.find(key=>key.endsWith(' До проверки.json'));
   const raw=await fs.readFile(path.join(copies,target),'utf8');
   assert(!raw.includes(root));assert.equal(JSON.parse(raw).pages[0].nodes[0].title,'Первая правка');
   const call=(action,filename,text)=>p.evaluate(opts=>window.STUDIO_DESKTOP.call('file-revisions',opts),{nativePath:file,action,filename,text});
   await assert.rejects(call('add',target,raw));
   await assert.rejects(call('read','../Заявка.html'));
   await fs.appendFile(path.join(copies,target),' ');
   await entry.last().click();await expectText('.revision-status','повреждён');
   assert.equal(await read(),'Вторая правка');
   await fs.writeFile(path.join(copies,target),raw);
   await entry.last().click();
   await click('#revision-restore');
   await p.waitForFunction(()=>Studio.state.project.pages[0].nodes[0].title==='Первая правка'&&!Studio.state.saving);
   assert.equal(await fs.readFile(file,'utf8'),original);
   await p.keyboard.press('Control+s');await p.waitForFunction(()=>!Studio.state.fileDirty&&!Studio.state.saving);
   const saved=await fs.readFile(file,'utf8');
   assert.equal(await p.evaluate(text=>Studio.parseDocumentText(text).pages[0].nodes[0].title,saved),'Первая правка');
  }
  assert.notEqual(before,'Первая правка');assert.deepEqual(errors,[]);
  console.log('PASS',desktop?'desktop':'browser','named snapshot, copy, existing-file guard, restore draft, safety copy, undo');
 }catch(e){
  if(p)console.log(await p.locator('.modal,.revision-status,#toast').allInnerTexts().then(s=>s.join(' ').slice(-680)).catch(()=>''));throw e;
 }finally{await browser.close();await fs.rm(root,{recursive:true,force:true});}
})().catch(err=>{console.error(err);process.exitCode=1;});
