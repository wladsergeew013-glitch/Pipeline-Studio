'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {pathToFileURL,fileURLToPath}=require('node:url'),{execFileSync}=require('node:child_process');
const {playwright,launchOptions,python}=require('./browser_runtime');
const work=fs.mkdtempSync(path.join(os.tmpdir(),'studio-zip-'));
const root=path.resolve(__dirname,'..'),url=file=>pathToFileURL(file).href;
(async()=>{
 const browser=await playwright.chromium.launch(launchOptions),errors=[];
 try{
  const p=await browser.newPage({viewport:{width:1250,height:800}});
  p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(6000);
  await p.goto(url(path.join(root,'Pipeline-Studio.html')));await p.waitForSelector('#home-new');
  await p.evaluate(async()=>{
   const page=Studio.Core.createPage('Обзор');
   page.nodes.push({id:'step',title:'Материалы',type:'block',x:10,y:15,w:290,h:140,materials:['a','b','html']});
   const materials=[
    {id:'a',kind:'document',title:'Первая версия',path:'../А/Форма.docx',nativePath:'/old/a/Форма.docx',nativeOpenURL:'pipelinestudio://open?key=old',previewPath:'PDF/Пример.pdf',previewNativePath:'/old/preview.pdf'},
    {id:'b',kind:'document',title:'Другая версия',path:'../Б/форма.docx',nativePath:'/old/b/форма.docx'},
    {id:'html',kind:'html',title:'Интерактивный пример',filename:'Пример.html',htmlSource:'<!doctype html><h1>Проверка</h1>'},
    {id:'link',kind:'link',title:'Онлайн',url:'https://example.org/'},
    {id:'page',kind:'page',title:'Внутренний переход',target:{pageId:page.id}},
    {id:'old',kind:'image',title:'Вложение',asset:'old.png',filename:'old.png'},
    {id:'missing',kind:'document',title:'Документ',path:'План.docx'}
   ];
   await Studio.activateDocument({id:'zip-doc',schemaVersion:6,format:'pipeline-studio',title:'Перенос',pages:[page],materials,viewState:{compact:false},portableAssets:{'old.png':'data:image/png;base64,QUJD'}},{name:'Перенос.html'});
   Studio.document.sessionFiles.set('a',new File(['A'],'Форма.docx'));
   Studio.document.sessionFiles.set('b',new File(['B'],'форма.docx'));
   Studio.document.files.set('PDF/Пример.pdf',new File(['%PDF-1.6'],'Пример.pdf'));
  });
  const click=sel=>p.locator(sel).click();
  const original=await p.evaluate(()=>JSON.stringify(Studio.state.project));
  let downloads=0;p.on('download',()=>downloads++);
  await click('#top-actions [data-action=menu]');await click('[data-action=export-project-zip]');
  await click('#zip-create');await p.waitForSelector('#zip-missing button');
  assert.equal(downloads,0);
  assert.match(await p.locator('#zip-missing').innerText(),/План.docx/);
  const choice=p.waitForEvent('filechooser');await click('#zip-missing button');
  await (await choice).setFiles({name:'План.docx',mimeType:'application/octet-stream',buffer:Buffer.from('DOC')});
  await p.fill('#zip-name','Тест');
  const done=p.waitForEvent('download');await click('#zip-create');
  const download=await done;
  assert.equal(download.suggestedFilename(),'Тест.zip');
  const file=path.join(work,'export.zip');await download.saveAs(file);
  assert.equal(await p.evaluate(()=>JSON.stringify(Studio.state.project)),original);
  assert.equal(await p.evaluate(()=>Studio.state.history.length),0);
  execFileSync(python,['-c',[
   'from zipfile import ZipFile',
   'import sys',
   'with ZipFile(sys.argv[1]) as z:',
   ' assert z.testzip() is None',
   ' assert all(n.startswith("Тест/") and ".." not in n.split("/") for n in z.namelist())',
   ' assert len({n.lower() for n in z.namelist()})==len(z.namelist())',
   ' z.extractall(sys.argv[2])'].join('\n'),file,work]);
  const folder=path.join(work,'Тест'),read=n=>fs.readFileSync(path.join(folder,n),'utf8');
  assert.match(read('Пример.html'),/Проверка/);
  for(const name of ['Перенос.html','Перенос — просмотр.html']){
   await p.goto(url(path.join(folder,name)));await p.waitForSelector('#stage');
   const doc=await p.evaluate(()=>Studio.state.project),m=id=>doc.materials.find(t=>t.id===id);
   assert.equal(read(m('a').path),'A');assert.equal(read(m('b').path),'B');
   assert.equal(read(m('old').path),'ABC');assert.equal(read(m('missing').path),'DOC');
   assert.equal(read(m('a').previewPath),'%PDF-1.6');
   assert.equal(m('link').url,'https://example.org/');assert.equal(m('page').target.pageId,doc.pages[0].id);
   assert.equal(m('html').htmlSource,read('Пример.html'));
   assert.doesNotMatch(JSON.stringify(doc),/nativePath|nativeOpenURL|previewNativePath|\/old\//);
   await click('#nodes [data-material-id=a][data-material-action=preview]');
   assert.equal(fileURLToPath(await p.locator('.modal iframe').getAttribute('src')),path.join(folder,m('a').previewPath));
   await click('.modal [data-close]');
  }
  // Re-export the unpacked document from another location. Browser folder
  // permission is temporary and must not change the active document.
  fs.writeFileSync(path.join(folder,'Памятка.txt'),'Локальная памятка');
  fs.writeFileSync(path.join(folder,'Пример.html'),'Отдельная версия');
  await p.goto(url(path.join(folder,'Перенос.html')));await p.waitForSelector('#stage');
  await p.evaluate(()=>Object.defineProperty(window,'showDirectoryPicker',{value:undefined,configurable:true}));
  await click('#top-actions [data-action=menu]');await click('[data-action=export-project-zip]');
  const dirPicker=p.waitForEvent('filechooser');await click('#zip-root');
  await (await dirPicker).setFiles(folder);
  await p.waitForSelector('#zip-extras');
  assert.equal(await p.isChecked('#zip-extras'),false);
  await p.check('#zip-extras');await p.fill('#zip-name','Копия');
  const second=p.waitForEvent('download');await click('#zip-create');
  const copy=path.join(work,'copy.zip');await (await second).saveAs(copy);
  execFileSync(python,['-c',[
   'from zipfile import ZipFile',
   'import sys',
   'with ZipFile(sys.argv[1]) as z:',
   ' assert z.testzip() is None',
   ' assert z.read("Копия/Памятка.txt").decode()=="Локальная памятка"',
   ' assert z.read("Копия/Пример.html").decode()=="Отдельная версия"',
   ' assert z.read("Копия/PDF/Пример.pdf")==b"%PDF-1.6"',
   ' assert len(z.namelist())==9'].join('\n'),copy]);
  assert.equal(await p.evaluate(()=>Studio.document.folderName||''),'');
  assert.deepEqual(errors,[]);
  console.log('PASS ZIP relocation, same-name sources, embedded data, missing originals, PDF previews, stable links and unchanged editor');
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
