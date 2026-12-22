'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const assert=require('node:assert/strict');
const {playwright,launchOptions,launchTestDesktop}=require('./browser_runtime');
const desktop=process.argv.includes('--desktop');
(async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'studio-glossary-'));
 const browser=desktop?await launchTestDesktop(path.join(dir,'profile')):await playwright.chromium.launch(launchOptions);
 let p;
 try{
  const errors=[];
  p=desktop?await browser.firstWindow():await browser.newPage({offline:true});
  await p.setViewportSize({width:1320,height:840});
  p.setDefaultTimeout(7500);
  p.on('pageerror',err=>{errors.push(err.message);console.error(err.message)});
  if(!desktop){
   // Use an offline secure origin to obtain a temporary file handle.
   await p.route('https://studio.test/',r=>r.fulfill({path:path.resolve(__dirname,'../Pipeline-Studio.html'),contentType:'text/html; charset=utf-8'}));
   await p.goto('https://studio.test/');
  }
  const el=sel=>p.locator(sel),click=sel=>el(sel).click();
  await p.waitForSelector('#home-new');
  await p.evaluate(async()=>{
   const pages=['Вход','Выход'].map(name=>Studio.Core.createPage(name));
   const block=(id,title,x,y,extra)=>({id,title,x,y,type:'block',w:320,h:110,fontSize:17,...extra});
   pages[0].nodes=[block('alpha','СловоТест передаёт документ',50,50,{html:'<strong>Слово</strong>Тест передаёт документ'}),
    block('beta','СловоТестовый',470,50),block('table','Таблица',50,300,
    {type:'table',table:{cells:[[{text:'СловоТест'}]],widths:[320]}})];
   pages[1].nodes=[block('second','СловоТест · РГ · Рабочая группа',85,125)];
   await Studio.activateDocument({id:'term-test',title:'Термины',schemaVersion:6,format:'pipeline-studio',pages,
    materials:[{id:'ref',kind:'document',title:'Инструкция',path:'Guide.docx',filename:'Guide.docx'}],viewState:{compact:false}},{name:'Тест.html'});
   Studio.fit();
  });
  const point=()=>p.evaluate(()=>{
   const r=document.createRange(),first=document.querySelector('[data-node=alpha] .node-label');
   r.selectNodeContents(first);
   const rect=r.getClientRects()[0];
   return [rect.left+6,rect.top+rect.height/2];
  });
  const start=await p.evaluate(()=>JSON.stringify(Studio.state.project.pages[0].nodes));
  await p.mouse.click(...await point(),{button:'right'});
  await click('[data-term-edit]');
  assert.equal(await p.inputValue('#term-name'),'СловоТест');
  await p.fill('#term-definition','Группа, которая проверяет заявку.');
  assert.equal(await el('#term-words,#term-alias[list],#term-name[list],#proof-local,#proof-shared').count(),0);
  await click('#term-add-source');
  await p.selectOption('#term-source','ref');
  await p.fill('#term-location','Пункт 7');
  await click('#proof-apply');
  const marked=n=>p.waitForFunction(count=>CSS.highlights.get('studio-terms')?.size===count,n);
  await marked(2);
  assert.equal(await p.evaluate(()=>JSON.stringify(Studio.state.project.pages[0].nodes)),start);
  await p.mouse.move(...await point());
  assert.match(await p.innerText('#term-hint'),/проверяет заявку/);
  await click('#term-hint button');
  assert.match(await p.innerText('#term-open-source'),/Инструкция/);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Control+z');
  await p.waitForFunction(()=>!CSS.highlights.has('studio-terms'));
  await p.keyboard.press('Control+y');
  await marked(2);
  const settings=()=>p.evaluate(()=>Studio.action('project-feature-settings'));
  await settings();await p.fill('#project-block-font','19');await click('#terms-tab');
  await click('#term-new');await p.fill('#term-name','Передаёт документ');
  await p.fill('#term-definition','Проверка выделенной фразы.');
  await click('#term-new');await p.fill('#term-name','Рабочая группа');
  const definition='Группа рассматривает инициативы. '.repeat(8).trim();
  await p.fill('#term-definition',definition);
  await click('#term-short');
  await p.fill('#term-alias','РГ');
  await p.selectOption('#term-link',{label:'Рабочая группа'});
  assert.equal(await p.inputValue('#term-definition'),definition);
  await click('#term-full');
  assert.equal(await p.inputValue('#term-alias'),'РГ');
  await click('#proof-apply');await el('#project-block-font').waitFor();
  assert.equal(await p.inputValue('#project-block-font'),'19');
  await p.keyboard.press('Escape');
  await marked(3);
  assert.ok(await p.evaluate(async()=>{
   const s=Studio.state.project;
   const next=Studio.parseDocumentText(await Studio.buildDocumentHTML(s,{editableHTML:true}));
   return next.glossary.length===3&&next.glossary[0].sources[0].material==='ref'&&!Studio.Core.removeMaterial(next,'ref').glossary[0].sources[0].material;
  }));
  await p.evaluate(()=>Studio.action('preview'));await marked(3);
  await p.mouse.move(...await point());await el('#term-hint').waitFor();
  const hover=async word=>{
   const pos=await p.evaluate(w=>{
    const r=[...CSS.highlights.get('studio-terms')].find(x=>x.toString().toLowerCase()===w).getClientRects()[0];
    return [r.left+4,r.top+r.height/2];
   },word);
   await p.mouse.move(...pos);
  };
  await hover('передаёт документ');
  assert.match(await p.innerText('#term-hint'),/Проверка выделенной фразы/);
  assert.equal(await el('#term-hint button').count(),0);
  const numbers=selector=>el(selector+' sup.term-number').evaluateAll(nodes=>nodes.map(el=>el.dataset.number));
  assert.deepEqual(await numbers('[data-node=alpha]'),['1','2']);
  assert.deepEqual(await numbers('[data-node=table]'),['1']);
  await click('[data-footer-page="1"]');await marked(3);
  await el('[data-node=second] sup.term-number').first().waitFor();
  assert.deepEqual(await numbers('[data-node=second]'),['1','2','2']);
  assert.equal(await el('[data-node=second] .node-label').textContent(),'СловоТест · РГ · Рабочая группа');
  await el('[data-node=second] sup.term-number').nth(1).click();
  assert.equal(await p.textContent('.term-details p'),definition);
  await p.keyboard.press('Escape');
  await p.mouse.move(1,1);
  await hover('рг');
  assert.match(await p.innerText('#term-hint'),/Рабочая группа/);
  assert.doesNotMatch(await p.innerText('#term-hint'),/рассматривает/);
  await click('[data-term-details]');
  assert.equal(await p.textContent('.term-details p'),definition);
  await p.keyboard.press('Escape');
  await p.evaluate(()=>Studio.action('preview'));
  console.log('PASS terms, word boundaries, preserved markup, table, source, undo and reader');
  const tasks=[{id:'1',title:'Сохранение',text:'Проверить правки',status:'todo'},
   {id:'2',title:'Просмотр',text:'Открыть файл',status:'todo'}];
  const file=path.join(dir,'Checklist.html');
  const template=await fs.readFile(path.join(__dirname,'../app/static/acceptance.html'),'utf8');
  const html=template.replace('id="data">[]','id="data">'+JSON.stringify(tasks));
  const source=html.replace('</body>','<script>throw Error("Untrusted script ran");</script></body>');
  await fs.writeFile(file,source);
  if(desktop)await browser.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[f]})},file);
  else await p.evaluate(async text=>{
   const folder=await navigator.storage.getDirectory();
   window.testHandle=await folder.getFileHandle('Checklist.html',{create:true});
   const stream=await testHandle.createWritable();await stream.write(text);await stream.close();
   window.showOpenFilePicker=async()=>[testHandle];
  },source);
  const read=()=>desktop?fs.readFile(file,'utf8'):p.evaluate(async()=>(await testHandle.getFile()).text());
  const frame=p.frameLocator('#accept-sheet');
  await settings();await click('#acceptance-tab');
  const bank=JSON.parse(await fs.readFile(path.join(__dirname,'../app/static/acceptance-tasks.json'),'utf8'));
  assert.ok(bank.length>100);
  await frame.locator('#item-1 summary').waitFor();
  assert.equal(await frame.locator('#list article').count(),bank.length);
  assert.equal(await frame.locator('select[data-status=todo]').count(),bank.length);
  await frame.locator('#item-2 summary').press('Enter');
  await frame.locator('#item-2 textarea').fill('Отметка в профиле');
  await frame.locator('#item-2 select').selectOption('partial');
  await p.waitForFunction(()=>document.querySelector('#accept-info').innerText.includes('Записано'));
  await click('.modal-head [data-close]');
  await el('#acceptance-tab').waitFor();
  await p.keyboard.press('Escape');
  await p.evaluate(()=>Studio.projectMenu());
  await click('.document-menu [data-action=open-acceptance]');
  assert.equal(await frame.locator('#item-2 textarea').inputValue(),'Отметка в профиле');
  assert.equal(await frame.locator('#item-2 select').inputValue(),'partial');
  await click('.modal-head [data-close]');
  await el('.document-menu [data-action=open-acceptance]').waitFor();
  await p.keyboard.press('Escape');
  console.log('PASS checklist opens automatically from both menus and retains progress');
  await settings();await click('#acceptance-tab');await click('#accept-pick');
  await el('#accept-default').waitFor();
  await frame.locator('#item-3').waitFor({state:'detached'});
  await frame.locator('#item-1 summary').press('Enter');
  const note='<'+ '/script><b>новый текст</b>';
  await frame.locator('#item-1 textarea').fill(note);
  await frame.locator('#item-1 select').selectOption('redo');
  await p.waitForFunction(()=>document.querySelector('#accept-info').innerText.includes('Записано'));
  const saved=await read();
  const data=text=>JSON.parse(text.match(/<script type="application\/json" id="data">([\s\S]*?)<[/]script>/)[1]);
  assert.equal(data(saved)[0].note,note);
  assert.equal(data(saved)[0].status,'redo');assert.ok(!saved.includes(note));
  assert.ok(!await p.evaluate(async()=>JSON.stringify(Studio.state.project).includes('новый текст')));
  await click('.modal-head [data-close]');
  await el('#acceptance-tab').waitFor();
  await p.keyboard.press('Escape');
  await p.evaluate(()=>Studio.projectMenu());
  await click('.document-menu [data-action=open-acceptance]');
  await frame.locator('#item-1 textarea').waitFor();
  assert.equal(await frame.locator('#item-1 textarea').inputValue(),note);
  if(desktop)await fs.appendFile(file,' ');
  else await p.evaluate(async text=>{
   const stream=await testHandle.createWritable();await stream.write(text);await stream.close();
  },saved+' ');
  await frame.locator('#item-2 select').selectOption('done');
  await el('#accept-info.is-error').waitFor();
  assert.equal((await read())===saved+' ',true);
  await click('.modal-head [data-close]');await click('#draft-discard');
  await el('.document-menu [data-action=open-acceptance]').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS shared HTML file binding, inert data, direct save and reopen, conflict prevention');
 }catch(e){
  if(p)await p.screenshot({path:path.resolve('qa/terms-failure.png')}).catch(()=>{});
  throw e;
 }finally{await browser.close();await fs.rm(dir,{recursive:true,force:true})}
})().catch(err=>{console.error(err);process.exitCode=1});
