'use strict';
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url');
const {playwright,launchOptions}=require('./browser_runtime');

(async()=>{
 const browser=await playwright.chromium.launch(launchOptions);
 try{
  const p=await browser.newPage({offline:true,viewport:{width:1500,height:840}}),errors=[];
  p.setDefaultTimeout(6000);
  p.on('pageerror',err=>errors.push(err.message));
  const open=async()=>{
   await p.goto(pathToFileURL(path.resolve(__dirname,'../Pipeline-Studio.html')).href);
   await p.waitForSelector('#home-new');
   await p.click('#home-settings');
   await p.click('#proof-words');
   await p.keyboard.press('Escape');
   await p.waitForSelector('#ui-scale');
   await p.keyboard.press('Escape');
   await p.evaluate(async()=>{
    const pg=Studio.Core.createPage('Маршрут');
    pg.nodes=[
     {id:'a',title:'Проверка орфаграфии в документах',html:'Проверка орфа<strong>графии</strong> в документах',type:'block',x:60,y:70,w:320,h:110,fontSize:19},
     {id:'b',title:'Рассмотрение инициативы',type:'block',x:680,y:70,w:280,h:110,fontSize:19},
     {id:'t',title:'Анкета участника',type:'table',x:60,y:300,w:640,h:130,fontSize:18,
      table:{cells:[[{text:'Даннные,проверка'},{text:'слово слово'}],[{text:'Фёдор РГ МТР'},{text:'Заполненные анкеты'}]],widths:[320,320]}}
    ];
    pg.edges=[{id:'one',source:'a',target:'b',sourcePort:'right',targetPort:'left',arrow:true,label:'Проврка',labelSize:18}];
    await Studio.activateDocument({id:'ru-proof',schemaVersion:6,format:'pipeline-studio',title:'Текст',materials:[],pages:[pg],viewState:{compact:false}},{name:'Текст.html'});
   });
  };
  const waitMark=(name,word,expected=true)=>p.waitForFunction(([name,word,expected])=>{
   const root=document.querySelector('.draft-input')||document;
   return [...CSS.highlights.get('studio-'+name)||[]].some(r=>root.contains(r.startContainer)&&r.toString()===word)===expected;
  },[name,word,expected],{polling:100});
  const toggle=async()=>{
   if(!await p.isVisible('#visibility-proofreading'))await p.click('[data-action=visibility-menu]');
   await p.click('#visibility-proofreading');
  };
  await open();
  const snapshot=()=>p.evaluate(()=>JSON.stringify(Studio.state.project));
  const before=await snapshot();
  assert.equal(await p.evaluate(()=>CSS.highlights.has('studio-spelling')),false);
  await toggle();
  await waitMark('spelling','орфаграфии');
  await waitMark('spelling','Даннные');
  await waitMark('typography','слово');
  await waitMark('typography',',');
  await waitMark('spelling','Проврка');
  assert.equal(await p.locator('.proof-waves path').count(),1);
  assert.deepEqual(await p.evaluate(()=>Array.from(CSS.highlights.get('studio-spelling'),r=>r.toString()).sort()),
    ['орфаграфии','Даннные','Проврка'].sort());
  const proof=async(word,color='spelling')=>{
   await waitMark(color,word);
   const point=await p.evaluate(([word,color])=>{
    const root=document.querySelector('.draft-input')||document;
    const range=[...CSS.highlights.get('studio-'+color)].find(r=>root.contains(r.startContainer)&&r.toString()===word);
    const rect=range.getClientRects()[0];
    return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
   },[word,color]);
   if(word==='  '||word==='орфаграфии'){
    await p.mouse.move(point.x,point.y);
    await p.waitForSelector('#proof-hint');
    assert.match(await p.innerText('#proof-hint'),word==='  '?/Лишний пробел/:/Орфография/);
   }
   await p.mouse.click(point.x,point.y,{button:'right'});
   await p.click('[data-category=proof]');
  };
  const add=async(word,target)=>{
   await proof(word);
   assert.equal(await p.locator('[data-proof-add]:visible').count(),0);
   await p.click('[data-proof-choose]');
   await p.click('[data-proof-add='+target+']');
   await waitMark('spelling',word,false);
  };
  assert.equal(await p.locator('#proof-show-blocks b').textContent(),'2');
  await p.click('#proof-show-blocks');
  assert.deepEqual(await p.evaluate(()=>[...Studio.state.selected].sort()),['a','t']);
  await proof('орфаграфии');
  assert.equal(await p.textContent('[data-proof-fix]'),'орфографии');
  await p.click('[data-proof-fix]');
  assert.equal(await p.textContent('#nodes [data-node="a"] .node-label'),'Проверка орфографии в документах');
  await p.keyboard.press('Control+z');
  await p.keyboard.press('Escape');
  await waitMark('spelling','орфаграфии');
  await add('Даннные','local');
  await add('Проврка','shared');
  const words=async()=>{
   await p.evaluate(()=>Studio.action('interface-settings'));
   await p.click('#proof-words');
  };
  await words();
  assert.equal(await p.inputValue('#proof-local'),'Даннные');
  await p.setInputFiles('#proof-file',{name:'ru-words.txt',mimeType:'text/plain',buffer:Buffer.from('Проврка\nМетапроцессинг\n')});
  await p.waitForFunction(()=>document.querySelector('#proof-shared').value.includes('Метапроцессинг'));
  const [download]=await Promise.all([p.waitForEvent('download'),p.click('#proof-export')]);
  const data=await fs.readFile(await download.path(),'utf8');
  assert.equal(download.suggestedFilename(),'ru-words.txt');
  assert(data.includes('Метапроцессинг')&&!data.includes('Даннные')&&data.includes('предпросмотр'));
  assert.equal(data.split('Проврка').length,2);
  await p.fill('#proof-local','Даннные\nЛичныйтермин');
  assert.equal(await p.locator('#term-name').count(),0);
  await p.click('#describe-word');
  assert.equal(await p.inputValue('#term-name'),'Личныйтермин');
  assert.equal(await p.locator('#proof-local,#term-name[list],#term-words').count(),0);
  await p.keyboard.press('Escape');
  await p.click('#draft-discard');
  await p.waitForSelector('#proof-local');
  assert.equal(await p.inputValue('#proof-local'),'Даннные\nЛичныйтермин');
  await p.click('#proof-apply');
  await p.waitForSelector('#program-ui-font');
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(async()=>/Личныйтермин|Метапроцессинг/.test(await Studio.buildDocumentHTML(Studio.state.project))),false);
  await waitMark('spelling','Даннные',false);
  assert.equal(JSON.parse(await snapshot()).pages[0].nodes[0].title,JSON.parse(before).pages[0].nodes[0].title);
  await toggle();
  assert.equal(await p.evaluate(()=>CSS.highlights.has('studio-spelling')||CSS.highlights.has('studio-typography')),false);
  assert.equal(await p.locator('.proof-waves').count(),0);
  await toggle();
  await waitMark('spelling','орфаграфии');
  await open();
  await waitMark('spelling','орфаграфии');
  await waitMark('spelling','Даннные',false);
  await waitMark('spelling','Проврка',false);
  await words();
  assert.equal(await p.inputValue('#proof-local'),'Даннные\nЛичныйтермин');
  await p.fill('#proof-local','не-слово');
  await p.click('#proof-apply');
  assert.match(await p.innerText('#proof-message'),/русские слова/);
  await p.keyboard.press('Escape');
  await p.click('#draft-resume');
  await p.fill('#proof-local','');
  await p.click('#proof-apply');
  await p.keyboard.press('Escape');
  await waitMark('spelling','Даннные');
  await p.dblclick('#nodes [data-node="a"] .node-label');
  const draft=p.locator('.draft-input').first();
  await draft.fill('Докуменнт  проекта');
  await waitMark('spelling','Докуменнт');
  await waitMark('typography','  ');
  await draft.fill('Документ проекта');
  await waitMark('spelling','Докуменнт',false);
  assert.equal(await draft.innerText(),'Документ проекта');
  await draft.fill('Уведомление о завершениии процесса');
  await waitMark('spelling','завершениии');
  await proof('завершениии');
  assert.equal(await p.textContent('[data-proof-fix]'),'завершении');
  await p.click('[data-proof-fix]');
  assert.equal(await draft.innerText(),'Уведомление о завершении процесса');
  await draft.fill('Если заявка одобрена то проверьте чтобы всё работало.');
  await waitMark('typography',' то');
  await waitMark('typography',' чтобы');
  await proof(' чтобы','typography');
  await p.click('[data-proof-fix]');
  assert.equal(await draft.innerText(),'Если заявка одобрена то проверьте, чтобы всё работало.');
  await waitMark('typography',' чтобы',false);
  await draft.fill('Там где требуется запятая');
  await waitMark('typography',' где');
  await draft.fill('Там, где требуется запятая. Не забудьте что-нибудь.');
  await waitMark('typography',' где',false);
  for(const [text,marked,expected] of [
   ['Там  где нужна запятая','  где','Там, где нужна запятая'],
   ['Уточните есть ли срок',' есть','Уточните, есть ли срок'],
   ['Проверьте что всё готово',' что','Проверьте, что всё готово'],
   ['Сообщите если есть вопросы',' если','Сообщите, если есть вопросы'],
   ['Укажите кто отвечает за этап',' кто','Укажите, кто отвечает за этап'],
   ['Пришлите  документы','  ','Пришлите документы'],
   ['Слово  слово','слово','Слово'],
   ['Срок , дата',' ,','Срок, дата'],
   ['Заявка.Ответ','.','Заявка. Ответ']
  ]){
   await draft.fill(text);
   await proof(marked,'typography');
   assert.equal(await p.locator('[data-proof-choose]').count(),0);
   await p.click('[data-proof-fix]');
   assert.equal(await draft.innerText(),expected);
   await waitMark('typography',marked,false);
  }
  await draft.fill('Если выбрать то направление, всё получится. Проверьте что-нибудь. Сообщите, если есть вопросы. Там, где нужно. Тестт');
  await waitMark('spelling','Тестт');
  assert.deepEqual(await p.evaluate(()=>[...CSS.highlights.get('studio-typography')].filter(r=>
   r.startContainer.parentElement.closest('.draft-input')).map(r=>r.toString())),[]);
  await draft.fill('Словопроба');
  await waitMark('spelling','Словопроба');
  await add('Словопроба','shared');
  assert.equal(await draft.innerText(),'Словопроба');
  assert.deepEqual(errors,[]);
  console.log('PASS offline Russian spelling, inflections, inline formatting, typography, visibility, custom words and draft editing');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
