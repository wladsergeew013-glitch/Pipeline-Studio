// Print-only overrides are stored on the source sheet. Work with copies so
// that paths, formatted text, folds and the canvas selection stay intact.
const PrintEdits=(()=>{
 const shapes={rectangle:'Прямоугольник',rounded:'Скруглённый',oval:'Овал',hexagon:'Шестиугольник',diamond:'Ромб'};
 const marks={plain:'Прямоугольник',pill:'Капсула',line:'Подчёркнутая подпись'};
 const empty=()=>({node:[],edge:[],bus:[],drawing:[]});
 function saved(pg){
  const record=pg.printFragment;
  if(!record)return;
  const ids=empty();
  for(const [key,list] of Object.entries({node:pg.nodes,edge:pg.edges,bus:pg.buses,drawing:pg.drawings})){
   const keep=new Set(Array.isArray(record[key])?record[key]:[]);
   ids[key]=list.filter(x=>keep.has(x.id)).map(x=>x.id);
  }
  return Object.values(ids).some(a=>a.length)?ids:null;
 }
 const canEdit=n=>!n.table&&!n.junction&&!n.importPoint&&!['image','label','summary'].includes(n.type);
 function get(pg,key,id){
  const map=pg.printEdits?.[key];
  return map&&Object.hasOwn(map,id)?map[id]||{}:{};
 }
 function node(pg,n){
  if(!canEdit(n))return n;
  const {name,shape}=get(pg,'nodes',n.id);
  if(!name&&!shape)return n;
  const copy={...n};
  if(typeof name==='string'&&name){copy.title=name;delete copy.html}
  if(Object.hasOwn(shapes,shape)&&!C.customBlockData(n))copy.shape=shape;
  return copy;
 }
 function pairKeys(pg,leaves){
  const seen=new Set(),counts=new Map();
  for(const rect of leaves)for(const {group} of rect.marks){
   if(seen.has(group))continue;
   seen.add(group);
   // Number repeated cuts of the same bundle separately. Sheet numbers and
   // generated П codes can change when another sheet is added to the job.
   const route=JSON.stringify([...group.paths].map(p=>p.id).sort());
   const index=counts.get(route)||0;
   counts.set(route,index+1);
   group.key=route+':'+index;
   const {name,shape}=get(pg,'markers',group.key);
   if(typeof name==='string')group.name=name.slice(0,12);
   if(Object.hasOwn(marks,shape))group.shape=shape;
  }
 }
 const controls=()=>`<details id="paper-contents" class="paper-section" hidden>
   <summary></summary><div id="paper-items"></div>
   <label class="paper-toggle"><input type="checkbox" id="paper-external">Включить выделенные связи с другими блоками</label>
   <button id="paper-remember" type="button">Запомнить фрагмент</button>
  </details>
  <section class="paper-section" id="paper-edit" hidden>
   <label class="paper-toggle"><input type="checkbox" id="paper-edit-mode">Править только для печати</label>
   <div id="paper-edit-form" hidden>
    <label class="field">Блок или переход<select id="paper-object"></select></label>
    <label class="field">Подпись<textarea rows="2" id="paper-name" placeholder="Как на схеме"></textarea></label>
    <label class="field">Вид<select id="paper-shape"></select></label>
    <small id="paper-edit-info"></small>
    <div><button id="paper-default" type="button">Вернуть исходное</button><button type="button" class="primary" id="paper-apply">Применить</button></div>
   </div>
  </section>`;
 function setup(dialog,refresh,selection){
  const pg=page(),field=id=>$('#paper-'+id,dialog),mode=field('scope');
  const panel=field('contents'),items=field('items'),external=field('external'),remember=field('remember');
  const editor=field('edit'),edit=field('edit-mode'),form=field('edit-form'),object=field('object'),name=field('name'),shape=field('shape');
  let chosen,objects=[],current;
  const fragment=()=>['selection','saved'].includes(mode.value);
  const collect=()=>({...chosen,node:$$('input:checked',items).map(i=>i.value)});
  const modes=()=>({
   format:field('size').value,portrait:field('direction').value==='portrait',
   layout:field('layout').value,group:field('group').checked
  });
  const addSaved=()=>{if(!$('option[value=saved]',mode))mode.add(new Option('Сохранённый фрагмент','saved'))};
  if(saved(pg))addSaved();
  function contents(){
   if(!fragment()){panel.hidden=true;return}
   chosen=mode.value==='saved'?saved(pg):selection;
   if(!chosen)return;
   const record=mode.value==='saved'?pg.printFragment:null;
   external.checked=record?!!record.external:!chosen.node.length;
   if(record){
    if(Object.hasOwn(paperSizes,record.format))field('size').value=record.format;
    field('direction').value=record.portrait?'portrait':'landscape';
    if(['continuations','cuts','fit'].includes(record.layout))field('layout').value=record.layout;
    field('group').checked=record.group!==false;
   }
   items.replaceChildren();
   const ids=new Set(chosen.node);
   for(const n of pg.nodes.filter(n=>ids.has(n.id)).sort((a,b)=>a.blockNumber-b.blockNumber)){
    const label=document.createElement('label'),check=document.createElement('input'),text=document.createElement('span');
    check.type='checkbox';check.checked=true;check.value=n.id;check.onchange=refresh;
    text.textContent=(n.blockNumber?'№'+n.blockNumber+' · ':'')+(n.title||typeLabels[n.type]||'Блок').replace(/\s+/g,' ');
    label.title=text.textContent;label.append(check,text);items.append(label);
   }
   panel.hidden=false;remember.hidden=S.readOnly;
   external.parentElement.hidden=!ids.size||!(chosen.edge.length||chosen.bus.length);
   panel.open=ids.size>0&&ids.size<=8;
  }
  function options(event){
   if(!chosen||event?.target===mode)contents();
   if(!fragment())return modes();
   const pick=collect();
   const count=pick.node.length;
   $('summary',panel).textContent=chosen.node.length?'Блоки фрагмента · '+count+' из '+chosen.node.length:'Состав фрагмента';
   remember.disabled=!count&&!pick.drawing.length&&!external.checked;
   return {...modes(),selection:pick,external:external.checked};
  }
  external.onchange=refresh;
  remember.onclick=()=>{
   const record={...collect(),...modes(),external:external.checked};
   change(()=>{pg.printFragment=record},{trackBlockEdits:false});
   addSaved();toast('Фрагмент сохранён в проекте. Выберите его в списке «Что печатать».');
  };
  function choose(){
   current=objects[object.selectedIndex];
   if(!current)return;
   const {source,key,id,original}=current,mark=key==='markers',value=get(source,key,id);
   name.maxLength=mark?12:2000;name.rows=mark?1:3;
   name.value=value.name||original;name.placeholder=original;
   shape.innerHTML=optionList({'':mark?'Обычная метка':'Как на схеме',...(mark?marks:shapes)},value.shape||'');
   shape.parentElement.hidden=!!current.fixed;
   field('edit-info').textContent=mark?'Подпись изменится на обоих концах перехода. Номер страницы ставится автоматически.':'Меняется только печатный вид. Проверьте, помещается ли текст в блоке.';
   field('default').disabled=!value.name&&!value.shape;
  }
  object.onchange=choose;
  function show(item){
   const source=S.project.pages.find(p=>p.id===item.page);
   objects=[];
   if(!S.readOnly&&source){
    for(const n of item.rect.nodes.filter(canEdit)){
     const original=source.nodes.find(v=>v.id===n.id);if(!original)continue;
     objects.push({source,key:'nodes',id:n.id,original:original.title||'',fixed:!!C.customBlockData(n),
      label:(n.blockNumber?'№'+n.blockNumber+' · ':'')+(n.title||typeLabels[n.type]||'Блок').replace(/\s+/g,' ')});
    }
    for(const {group,to} of item.rect.marks)objects.push({source,key:'markers',id:group.key,code:group.code,original:group.code,label:(group.name||group.code)+' → стр. '+to});
   }
   editor.hidden=!objects.length;
   form.hidden=!edit.checked||editor.hidden;
   dialog.classList.toggle('editing-paper',!form.hidden);
   object.replaceChildren(...objects.map((o,i)=>new Option(o.label,i)));
   const old=objects.findIndex(o=>o.key===current?.key&&o.id===current.id&&o.source===current.source);
   if(old>=0)object.selectedIndex=old;
   choose();
   for(const el of $$('#proof-sheet [data-node],#proof-sheet .print-continuation',dialog)){
    const index=objects.findIndex(o=>el.dataset.node?o.key==='nodes'&&o.id===el.dataset.node:o.code==='П'+el.id.split('-')[2]);
    if(index>=0)el.dataset.paperIndex=index;
   }
  }
  edit.onchange=()=>{
   form.hidden=!edit.checked;
   dialog.classList.toggle('editing-paper',edit.checked);
   if(edit.checked)form.scrollIntoView({block:'nearest'});
  };
  $('#proof-view',dialog).addEventListener('click',e=>{
   const el=e.target.closest('[data-paper-index]');
   if(form.hidden||!el)return;
   e.preventDefault();e.stopPropagation();
   object.selectedIndex=+el.dataset.paperIndex;choose();
   name.focus();name.select();
  },true);
  function apply(reset){
   if(!current||S.readOnly)return;
   const {source,key,id,original,fixed}=current;
   const value={},title=name.value.trim();
   if(!reset&&title&&name.value!==original)value.name=title;
   if(!reset&&!fixed&&shape.value)value.shape=shape.value;
   change(()=>{
    const all={...source.printEdits},map={...all[key]};
    if(Object.keys(value).length)map[id]=value;else delete map[id];
    if(Object.keys(map).length)all[key]=map;else delete all[key];
    if(Object.keys(all).length)source.printEdits=all;else delete source.printEdits;
   },{trackBlockEdits:false});
   refresh({printEdit:true});
  }
  field('apply').onclick=()=>apply(false);
  field('default').onclick=()=>apply(true);
  // Keep the diagnostic trail local, separate from portable project data.
  const journal='print-history-v1:'+S.project.id;
  const job=plan=>({
   time:Date.now(),scope:mode.selectedOptions[0].textContent,...modes(),
   external:fragment()&&external.checked,
   pages:plan.sheets.map(s=>({page:s.page||pg.id,numbers:s.rect?s.rect.nodes.map(n=>n.blockNumber).filter(Boolean):[selected()?.blockNumber],
    edges:s.rect?.marks.length||0}))
  });
  async function log(record,kind){
   try{
    const old=await dbGet(journal)||[];
    await dbPut(journal,[{...record,kind},...old].slice(0,8));
   }catch{toast('Не удалось записать параметры в журнал печати.')}
  }
  const history=field('log'),body=$('div',history);
  history.ontoggle=async()=>{
   if(!history.open)return;
   body.replaceChildren();
   const list=await dbGet(journal).catch(()=>null);
   if(!list?.length){body.textContent='На этом устройстве пока нет записей для проекта.';return}
   for(const r of list){
    const entry=document.createElement('details'),head=document.createElement('summary');
    head.textContent=new Date(r.time).toLocaleString('ru-RU')+' · '+r.kind;
    entry.append(head,r.scope+' · '+r.format+' · '+(r.portrait?'книжная':'альбомная')+' · '+
     ({fit:'вписать',cuts:'сетка',continuations:'переходы'}[r.layout]||'')+(r.external?' · с внешними связями':''));
    for(const [i,row] of r.pages.entries()){
     const desc=document.createElement('p'),sheet=S.project.pages.find(p=>p.id===row.page);
     desc.textContent='Стр. '+(i+1)+' · '+(sheet?.title||'Лист удалён')+' · '+(row.numbers.length?'№ '+row.numbers.join(', '):'без блоков')+' · переходов '+row.edges;
     entry.append(desc);
    }
    body.append(entry);
   }
   const info=document.createElement('small');
   info.textContent='Последние 8 заданий проекта на этом устройстве. Статус «Диалог печати» не подтверждает печать на принтере.';
   const clear=document.createElement('button');clear.textContent='Очистить журнал';
   clear.onclick=async()=>{await dbPut(journal,[]);body.textContent='Журнал очищен.'};
   body.append(info,clear);
  };
  return {options,show,job,log};
 }
 return {node,controls,setup,pairKeys};
})();
