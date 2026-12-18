'use strict';
const assert=require('node:assert/strict'),C=require('../app/static/core');
const block=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:120,h:60,relativeLock:true,materials:[],ports:[],icons:[],...extra});
const line=(id,source,target,extra={})=>({id,source,target,sourcePort:'right',targetPort:'left',arrow:true,label:'',...extra});
const sheet=(nodes,edges=[])=>({id:'s',nodes,edges,buses:[],groups:[],drawings:[],collapseMode:'nodes',layoutOptions:{autoSpace:false}});
const check=(title,fn)=>{fn();console.log('PASS',title)};
check('Merge transfers only material references, retains destination settings and tracks server deletions',()=>{
 const old='m.1',dest='m.2',html='<a data-open-material="m.1">m.1</a> <a data-open-material="m.10">Другой</a>';
 const a=block('a',0,0,{materials:[old,dest],sourceLabels:[{id:old,tag:'Old'},{id:dest,tag:'Keep'}],html,
  textFields:[{html}],icons:[{material:old}],imageMaterial:old});
 const b=block('b',0,0,{materials:[old],sourceLabels:[{id:old,width:142}],table:{captionFields:[{html}],cells:[[
  {material:old,materials:[dest,'other'],html,sourceOptions:{[old]:{title:'Old'},[dest]:{title:'Keep'}}},
  {materials:[old],sourceOptions:{[old]:{display:'icon'}}},null]]}});
 const data={pages:[sheet([a]),{...sheet([b]),id:'p2'}],materials:[
  {id:old,kind:'image',version:6,baseVersion:4},{id:dest,kind:'image',version:2},
  {id:'doc',kind:'document',previewMaterial:old},{id:'page',kind:'page'},{id:'other',kind:'image',previewMaterial:old}]};
 const before=C.clone(data);
 for(const to of [old,'page','doc','other','missing'])assert.throws(()=>C.mergeMaterials(data,old,to));
 const merged=C.mergeMaterials(data,old,dest);
 assert.deepEqual(data,before);
 assert.deepEqual(merged.deletedMaterials,[{id:old,version:4}]);
 assert.equal(merged.materials.length,4);assert.deepEqual(merged.materials[0],data.materials[1]);
 assert.equal(merged.materials[1].previewMaterial,dest);
 const [x,y]=merged.pages.map(pg=>pg.nodes[0]),[cell,other]=y.table.cells[0];
 assert.deepEqual(x.materials,[dest]);assert.deepEqual(x.sourceLabels,[{id:dest,tag:'Keep'}]);
 assert.equal(x.imageMaterial,dest);assert.equal(x.icons[0].material,dest);
 assert.deepEqual(y.sourceLabels,[{id:dest,width:142}]);
 for(const item of [x,x.textFields[0],y.table.captionFields[0],cell])assert.equal(item.html,html.replace(old,dest));
 assert.equal(cell.material,dest);assert.deepEqual(cell.materials,['other']);
 assert.deepEqual(cell.sourceOptions,{[dest]:{title:'Keep'}});
 assert.deepEqual(other.sourceOptions,{[dest]:{display:'icon'}});
});
check('Only explicit decision outcomes get automatic colours, without overwriting manual styles',()=>{
 const pg=sheet([block('q',0,0,{type:'decision'}),block('a',300,0),block('b',300,140),block('note',300,280,{type:'comment'})],
  [line('y','q','a',{label:'Да'}),line('n','q','b',{decisionResult:'no'}),
   line('ordinary','a','b',{label:'Да'}),line('note-edge','q','note',{label:'Нет'})]);
 const scene=()=>C.display(pg,new Set(),false);
 const colors=()=>scene().edges.map(e=>e.stroke);
 assert.deepEqual(colors(),['#548350','#b85450',undefined,undefined]);
 assert(!C.materializeLayout(pg,scene()).edges.some(e=>e.stroke));
 pg.edges[0].label='Нет';pg.edges[1].stroke='#276def';
 assert.deepEqual(colors().slice(0,2),['#b85450','#276def']);
 pg.edges[0].decisionResult='custom';assert.equal(colors()[0],undefined);
 delete pg.edges[0].decisionResult;pg.edges[0].label='Нет ответа';assert.equal(colors()[0],undefined);
});
check('Connection appearance is independent from endpoints, manual bends, caption content and direction',()=>{
 const a=block('a',100,125),b=block('b',550,225);
 const original=line('e','a','b',{sourcePortOffset:12,targetPortOffset:-5,style:'wire',label:'Своя подпись',
  labelSegment:2,labelOffsetY:21,labelFill:'#fab321',labelRuns:[{start:0,end:4,style:{italic:true}}],
  endDot:true,arrow:false,manualRoute:[{dx:24,dy:80}],parentRole:'target'});
 const plain=line('sample','b','a');
 const cleared=C.applyProperties(original,'edge',C.propertySnapshot(plain,'edge'));
 for(const key of ['labelFill','labelRuns','endDot'])assert(!Object.hasOwn(cleared,key));
 const styled=line('sample','b','a',{width:5,stroke:'#bb3355',dashed:true,linePattern:'dotted',label:'Очень длинная строка',
  labelFill:'#acc1ff',labelRuns:[{start:0,end:18,style:{bold:true}}]});
 const sample=C.propertySnapshot(styled,'edge');styled.labelRuns[0].style.bold=false;
 const painted=C.applyProperties(original,'edge',sample);
 assert.deepEqual(painted.labelRuns,[{start:0,end:original.label.length,style:{bold:true}}]);
 for(const key of ['source','target','sourcePortOffset','targetPortOffset','style','label','labelSegment','labelOffsetY','manualRoute','parentRole']){
  assert.deepEqual(cleared[key],original[key]);assert.deepEqual(painted[key],original[key]);
 }
 assert.deepEqual(C.applyProperties(original,'edge',C.propertySnapshot(styled,'edge','fill')),{...original,labelFill:styled.labelFill});
 const pg=sheet([a,b],[painted]);C.validatePresentation({pages:[pg]});
 painted.labelFill='transparent';C.validatePresentation({pages:[pg]});
 for(const value of ['#fff','rgb(1,2,3)','url(#id)',false,12,['#ffffff']]){
  painted.labelFill=value;assert.throws(()=>C.validatePresentation({pages:[pg]}),/фон подписи/);
 }
});
check('Field pixel bounds, pinning and legacy fractional fallback',()=>{
 const n=block('a',0,0),pg=sheet([n]),project={pages:[pg]};
 n.textField=C.pixelFieldRect(n,{x:17,y:8,w:40,h:15,anchor:'se'});
 assert.deepEqual(n.textField.px,{x:80,y:45,w:40,h:15,anchor:'se'});
 assert.deepEqual(C.positionField({w:190,h:120},n.textField.px),{x:150,y:105,w:40,h:15});
 assert.deepEqual(C.positionField(n,{x:198,y:-5,w:50,h:70}),{x:70,y:0,w:50,h:60});
 C.validatePresentation(project);
 const rect=n.textField;
 for(const invalid of [{x:-1},{h:0},{y:Infinity},{autoSize:'yes'},{anchor:'__proto__'},{anchor:['center']}]){
  n.textField={...rect,px:{...rect.px,...invalid}};
  assert.throws(()=>C.validatePresentation(project),/пикселях/);
 }
 n.textField={x:.1,y:.3,w:.8,h:.4};
 C.validatePresentation(project);
});
check('Resizing keeps the actual aligned port and respects an offset, locks and bends',()=>{
 const a=block('a',90,20,{portOffsets:{bottom:.25}}),b=block('b',60,180);
 const pg=sheet([a,b],[line('ab','a','b',{sourcePort:'bottom',targetPort:'top'})]);
 const resized=C.clone(pg);resized.nodes[0].w=200;
 C.retainConnectionAxes(pg,resized);
 assert.equal(resized.nodes[0].x,70);assert.equal(resized.nodes[0].y,20);
 assert.equal(C.endpoint(resized.nodes[0],'bottom').x,C.endpoint(b,'top').x);
 b.x=92;assert.deepEqual(C.resizeAxes(pg,a),{});
 b.x=60;a.locked=true;assert.deepEqual(C.resizeAxes(pg,a),{});
});
check('A comment with an input passes movement downstream, and explicit ownership takes precedence',()=>{
 const a=block('136',0,0),b=block('150',180,0,{type:'comment'}),c=block('216',360,0);
 const link=line('bc',b.id,c.id),pg=sheet([a,b,c],[line('ab',a.id,b.id),link]);
 const moving=n=>[...C.dragPlan(pg,new Set([n.id]),new Set(),{moveChain:false}).ids].sort();
 assert.deepEqual(moving(b),['150','216']);assert.deepEqual(moving(c),['216']);
 link.parentRole='target';assert.deepEqual(moving(c),['150','216']);
 link.parentRole='none';assert.deepEqual(moving(b),['150']);assert.deepEqual(moving(c),['216']);
 delete link.parentRole;b.commentHost=c.id;assert.equal(C.edgeRelationship(pg,link).parent,c.id);
});
check('Signed connection offsets are local to the edge, project onto contours and survive a split',()=>{
 const a=block('a',0,0,{shape:'diamond'}),b=block('b',430,0,{type:'table',w:200,table:{cells:[[{text:'A'},{text:'B'}]],heights:[44],widths:[80,120]}});
 b.portConfig={body:['bottom'],rows:['left','right','top']};C.initTable(b);b.h=C.tableMetrics(b).total;
 const row=C.ports(b).find(p=>p.rowId&&p.side==='left'),col=C.ports(b).find(p=>p.colId&&p.side==='top');
 const edge=line('e',a.id,b.id,{sourcePortOffset:15,targetPort:row.id,targetPortOffset:-7});
 const pg=sheet([a,b],[edge]),nodes=new Map(pg.nodes.map(n=>[n.id,n]));
 assert.deepEqual(C.edgeEndpoint(a,edge,'source'),{x:90,y:45,side:'right'});
 assert.deepEqual(C.endpoint(a,'right'),{x:120,y:30,side:'right'});
 const target=C.endpoint(b,row.id),points=C.edgePath(edge,nodes).points;
 const near=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`);
 assert.equal(points[0].x,90);near(points.at(-1).y,target.y-7);
 near(C.edgeEndpoint(b,{...edge,targetPortOffset:999},'target').y,target.y+22);
 near(C.edgeEndpoint(b,{targetPort:col.id,targetPortOffset:999},'target').x,b.x+80);
 const junction=C.junctionNode(235,45),tap=C.nearestRoutePoint(points,{x:235,y:45});
 const [first,last]=C.splitConnectionAt(pg,edge,points,tap,junction);
 assert.equal(first.sourcePortOffset,15);assert.equal(last.targetPortOffset,-7);
 assert.equal(first.targetPortOffset,undefined);assert.equal(last.sourcePortOffset,undefined);
 first.sourcePortOffset=Infinity;assert.throws(()=>C.validatePresentation({pages:[pg]}));
});

check('Reordering captions moves row ports without changing the table data',()=>{
 const n=block('t',0,0,{type:'table',w:220,table:{cells:[[{text:'Данные'}]],widths:[220],heights:[44],autoSize:false,
  captionFields:[{id:'owner',name:'Автор',title:'Иван'}]}});
 C.initTable(n);const before=C.tableMetrics(n);
 n.table.fieldLayout=[{id:'title'},{id:'grid',gap:7},{id:'owner'}];
 const after=C.tableMetrics(n);
 assert.equal(after.centers[0],before.centers[0]-before.fieldHeights[0]+7);
 assert.equal(after.total,before.total+7);
 n.table.fieldLayout[1].gap=-1;
 assert.throws(()=>C.validatePresentation({pages:[sheet([n])]}),/компоновка/);
});
check('Closing a directed cycle does not drag the preceding block',()=>{
 const pg=sheet([block('start',0,0),block('condition',250,0,{type:'decision'}),block('next',500,0),block('last',750,0)],
  [line('a','start','condition'),line('b','condition','next'),line('c','next','last'),line('d','last','start')]);
 assert.deepEqual([...C.dragPlan(pg,['condition']).ids],['condition','next','last']);
 pg.nodes[1].movementScope='neighbors';
 assert.deepEqual([...C.dragPlan(pg,['condition']).ids],['condition','next']);
 pg.nodes[1].relativeLock=false;
 assert.deepEqual([...C.dragPlan(pg,['condition']).ids],['condition']);
 assert.equal(C.graph(pg).adj.get('last')[0],'start');
});
check('Collapse includes enclosed blocks but movement includes only members, even after cutting',()=>{
 const frame=block('frame',0,0,{type:'label',labelMode:'frame',labelMembers:['a'],w:550,h:260});
 const pg=sheet([frame,block('a',90,100),block('b',320,100),block('other',620,100)],[line('a-b','a','b')]);
 assert.deepEqual(C.labelFoldIds(pg,frame),new Set(['a','b']));
 assert.deepEqual(C.dragPlan(pg,['frame'],new Set(['frame'])).ids,new Set(['frame','a']));
 const separate={...pg,edges:[]};
 assert.deepEqual(C.display(separate,new Set(['frame']),false).hidden,new Set(['a','b']));
 assert.deepEqual(frame.labelMembers,['a']);
 const captured=C.captureSelection(pg,['a']);
 const cut=C.deleteSelection(pg,{node:['a'],edge:[],bus:[],drawing:[]});
 const pasted=C.insertSelection(cut,captured);
 assert.deepEqual(pasted.page.nodes[0].labelMembers,pasted.ids);
 assert.deepEqual(C.insertSelection({...pg,id:'different'},captured).page.nodes[0].labelMembers,['a']);
});
check('Auto-sized labels follow explicit members and nested frames without adopting bystanders',()=>{
 const label=(id,ids)=>block(id,0,0,{type:'label',labelMode:'frame',labelAutoSize:true,labelMembers:ids,w:1400,h:700});
 const outer=label('outer',['inner','b']),inner=label('inner',['a']);
 const a=block('a',100,110,{offsetX:4,offsetY:-6}),b=block('b',430,330);
 const pg=sheet([outer,inner,a,b,block('outside',900,120)]);
 const bounds=n=>[n.x,n.y,n.w,n.h];
 const show=folds=>C.display(pg,new Set(folds),false);
 const initial=C.clone(pg);
 assert.deepEqual(bounds(show().nodes.find(n=>n.id==='outer')),[72,72,494,334]);
 assert.deepEqual(pg,initial,'projection does not overwrite manual sizes');
 C.fitAutoLabels(pg);
 assert.deepEqual(bounds(inner),[88,88,152,92]);
 assert.deepEqual(bounds(outer),[72,72,494,334]);
 assert.deepEqual(C.fitAutoLabels(pg),[]);
 assert.deepEqual(show(['outer']).hidden,new Set(['a','b','inner']));
 assert(!show(['outer']).nodes.some(n=>n.id==='inner'));
 assert.deepEqual(bounds(outer),[72,72,494,334]);
 outer.labelMembers=['inner'];C.fitAutoLabels(pg);
 assert.deepEqual(bounds(outer),[72,72,184,124]);
 inner.labelMembers=[];C.fitAutoLabels(pg);
 assert.deepEqual(bounds(inner),[88,88,152,92],'an empty frame keeps its last dimensions');
 inner.labelMembers=['outer'];C.fitAutoLabels(pg);
 assert.deepEqual(bounds(outer),[72,72,184,124],'a bad ownership cycle cannot inflate frames');
 assert.throws(()=>C.validatePresentation({pages:[sheet([{...outer,labelAutoSize:'false'}])]}),/авторазмер/);
});
check('Fitting accounts for the title, round outlines and an attached block without feedback',()=>{
 const frame=block('frame',0,0,{type:'label',labelMode:'sign',labelAutoSize:true,labelMembers:['a'],fontSize:14});
 const pg=sheet([frame,block('a',300,210),block('child',0,0,{anchorId:'a',anchorX:180,anchorY:55}),
  block('decoration',0,0,{anchorId:'frame',anchorX:-60,anchorY:-60}),
  block('child-of-decoration',0,0,{anchorId:'decoration',anchorX:-50,anchorY:-50})]);
 C.fitAutoLabels(pg);
 assert(frame.y<210-16-14&&frame.x===284&&frame.x+frame.w===616);
 assert.deepEqual(C.fitAutoLabels(pg),[]);
 for(const shape of ['oval','circle','diamond','triangle']){
  frame.shape=shape;C.fitAutoLabels(pg);
  assert(C.isInsideLabel(frame,pg.nodes[1]),shape);
  assert(C.isInsideLabel(frame,{...pg.nodes[2],x:480,y:265}),shape);
 }
});
check('Old projected body ports return to the current contour and accept manual offsets',()=>{
 const n=block('note',0,0,{type:'comment',ports:[{id:'left',x:.11,y:.5,side:'left'},{id:'right',x:.89,y:.5,side:'right'}]});
 assert.equal(C.port(n,'left').x,0);assert.equal(C.port(n,'right').x,1);
 n.portOffsets={right:.25};assert.equal(C.port(n,'right').y,.25);
 n.type='decision';assert(C.port(n,'right').x<1);
});
check('A wide frame does not prevent three-way symmetry at the destination ports',()=>{
 const pg=sheet([block('origin',10,300,{type:'decision'}),block('a',430,60),block('b',500,660),block('c',420,400),
  block('frame',-400,-400,{w:4600,h:1800,type:'label',labelMode:'frame'})],
  [line('top','origin','a',{sourcePort:'top'}),line('bottom','origin','b',{sourcePort:'bottom'}),line('middle','origin','c')]);
 const out=C.updateSymmetry(pg,'condition','origin',{branchSymmetry:true,branchGap:64,branchAxis:'y',branchCrossings:false});
 const d=C.display(out,new Set(),false),ports=out.edges.map(e=>C.endpoint(d.nodes.find(n=>n.id===e.target),e.targetPort));
 assert(Math.abs(ports[0].y+ports[1].y-2*ports[2].y)<.01);
 assert(Math.abs(ports[0].x-ports[1].x)<.01);
});
check('A persistent junction can gain a branch and be removed without deleting that branch',()=>{
 const edge=line('link','a','b',{label:'Main'}),j=C.junctionNode(300,30,'tap');
 const pg=sheet([block('a',0,0),block('b',500,0),block('c',240,220),j],[edge]);
 const points=[{x:120,y:30},{x:500,y:30}];
 const halves=C.splitConnectionAt(pg,edge,points,C.nearestRoutePoint(points,{x:300,y:30}),j);
 assert.equal(halves.length,2);assert.equal(C.freeJunctionSide(pg,j,'bottom'),'bottom');
 pg.edges.push(line('branch','tap','c',{sourcePort:'bottom',targetPort:'top'}));
 const restored=C.bypassJunction(pg,'tap',C.bundleRoutes(C.display(pg,new Set(),false)).routes);
 assert.deepEqual(restored.page.edges.map(e=>[e.source,e.target]),[['a','b'],['a','c']]);
 assert.equal(restored.page.edges[0].label,'Main');
 const p=restored.page;
 assert(C.insertBlockOnRoute(p,p.edges[0],points,block('mid',0,0)));
 assert.equal(p.nodes.at(-1).x,250);
 assert.deepEqual(p.edges.slice(0,2).map(e=>[e.source,e.target]),[['a','mid'],['mid','b']]);
});
check('Crossings are distinct from junctions and overlapping dashes can share a stroke',()=>{
 const d={edges:[{id:'a',dashed:true,mergeDashes:true},{id:'b'},{id:'c',dashed:true}]};
 const bundle={buses:[],routes:new Map([['a',{points:[{x:0,y:25},{x:80,y:25}]}],['b',{points:[{x:40,y:0},{x:40,y:50}]}],['c',{points:[{x:10,y:25},{x:60,y:25}]}]])};
 const {marks,overlaps}=C.crossings(d,bundle);
 assert.equal(marks.length,1);assert.equal(marks[0].mode,'dot');
 assert.deepEqual(overlaps.get('c'),[{a:{x:10,y:25},b:{x:60,y:25}}]);
 d.crossingStyles={[marks[0].key]:'bridge'};assert.equal(C.crossings(d,bundle).marks[0].mode,'bridge');
});
check('Phantoms and summaries synchronize by stable IDs across sheets',()=>{
 const table=block('t',0,0,{type:'table',table:C.tableTemplate('legend')});C.initTable(table);
 const rowId=table.table.rowIds[1];
 const summary=block('summary',0,0,{type:'table',table:C.tableTemplate('empty'),summaryRows:[{pageId:'s',nodeId:'t',rowId,id:'local'}]});
 const a=block('a',5,30,{styleRuns:[{start:0,end:1,style:{bold:true}}]}),p=block('p',700,55,{phantomOf:{pageId:'s',nodeId:'a'}});
 const project={pages:[sheet([table,a]),{...sheet([summary,p]),id:'other'}]};
 C.refreshReferences(project);assert.equal(summary.table.cells[0][1].text,'В работе');
 assert.deepEqual(p.styleRuns,a.styleRuns);assert.equal(p.x,700);
 table.table.cells[1][1].text='Правка';a.title='Update';C.refreshReferences(project);
 assert.equal(p.title,'Update');assert.equal(summary.table.cells[0][1].text,'Правка');
 assert.equal(summary.table.rowIds[0],'local');C.validateTable(summary.table);
 project.pages.shift();C.refreshReferences(project);
 assert(!p.phantomOf);assert.equal(summary.table.cells[0][0].text,'Строка недоступна');
});

check('Block summaries keep the selected columns, filters and stable links across sheets',()=>{
 const source=block('a',12,48,{type:'decision',blockNumber:157,fieldOrigin:'sw'}),target=block('b',215,48);
 const pg=sheet([source,target],[line('ab','a','b',{label:'Да'})]);pg.title='Лист 1';
 const cfg={mode:'stack',columns:2,cards:[],properties:['number','conditions','outgoing','sheet','width'],links:true,
  filter:{source:'',column:1,op:'equals',value:'Да'}};
 const ref=C.summaryBlockRef('s','a');
 const summary=block('report',0,0,{type:'table',table:{...C.tableTemplate('empty'),summaryLayout:cfg},summaryRows:[ref]});
 const project={pages:[pg,{...sheet([summary]),id:'other'}]};
 C.refreshReferences(project);C.validatePresentation(project);
 assert.equal(summary.type,'summaryTable');assert(!C.canSummarize(summary));
 assert.deepEqual(summary.table.cells[0].map(c=>c.text),['157','Да','1','Лист 1','120']);
 assert(C.summaryRowMatches(summary,0));
 source.conditions=['Нет'];source.w=150;C.refreshReferences(project);
 assert(!C.summaryRowMatches(summary,0));assert.equal(summary.table.cells[0][4].text,'150');
 const columns=summary.table.colIds.slice();
 project.pages.shift();C.refreshReferences(project);
 assert.equal(summary.table.cells[0][0].text,'Объект недоступен');
 assert.deepEqual(summary.table.colIds,columns);assert.deepEqual(summary.table.rowIds,[ref.id]);
 for(const properties of [[],['title','title'],['unavailable']]){
  summary.table.summaryLayout.properties=properties;
  assert.throws(()=>C.validatePresentation(project),/свойства сводной/);
 }
});


check('Stage summary follows direct comments on either end of a connector and refreshes after edits',()=>{
 const stage=block('a',12,48,{title:'Этап 1.3\nСогласование'}),next=block('b',215,48);
 const note=block('note',12,135,{type:'comment',title:'Статус Инициативы: На согласовании\nОтветственный: Руководитель\nСрок исполнения: 5 рабочих дней'});
 const other=block('other',215,135,{type:'comment',title:'Статус: Передано\nСрок: 5 дней'});
 const summaryLayout={mode:'stack',columns:2,cards:[],properties:['title','status','responsible','deadline'],links:true,
  filter:{source:'',column:-1,op:'contains',value:''}};
 const report=block('report',0,300,{type:'table',table:{...C.tableTemplate('empty'),summaryLayout},summaryRows:['a','b'].map(id=>C.summaryBlockRef('s',id))});
 const pg=sheet([stage,next,note,other,report],[line('ab','a','b'),line('an','a','note'),line('ob','other','b')]);
 const refresh=()=>{C.refreshReferences({pages:[pg]});return report.table.cells.map(row=>row.map(c=>c.text));};
 assert.deepEqual(refresh(),[[stage.title,'На согласовании','Руководитель','5 рабочих дней'],['b','Передано','','5 дней']]);
 note.title='Статус: Согласовано';pg.edges.pop();
 assert.deepEqual(refresh(),[[stage.title,'Согласовано','',''],['b','','','']]);
 C.validatePresentation({pages:[pg]});
});

check('Deleting a sheet preserves external materials and unlinks just the deleted targets',()=>{
 const html='<a data-open-material="node"><b>Подпись</b></a> <a data-open-material="web">Сайт</a>';
 const first=sheet([block('n',100,30)]);
 const target={pageId:first.id,nodeId:'n'};
 const refs=sheet([block('copy',0,0,{phantomOf:target}),
  block('note',200,0,{processPage:'s',html,materials:['page','web'],textFields:[{html}]}),
  block('table',400,0,{type:'table',table:{cells:[[{html,material:'cell',materials:['cell','web'],sourceOptions:{cell:{},web:{}}}]]}})]);
 refs.id='next';
 const web={id:'web',kind:'link',url:'https://example.invalid'};
 const project={pages:[first,refs],materials:[web,...['page','node','cell'].map(id=>({id,kind:id,target,baseVersion:3}))],
  viewState:{page:1,collapsed:{s:['n'],next:[]},collapsedRows:{s:['row']}}};
 const out=C.removeSheet(project,'s');C.refreshReferences(out);
 assert.equal(project.pages.length,2);assert.equal(project.pages[1].nodes[1].html,html);
 assert.deepEqual(out.materials,[web]);
 assert.deepEqual(out.deletedMaterials,['page','node','cell'].map(id=>({id,version:3})));
 assert.deepEqual(out.viewState,{page:0,collapsed:{next:[]},collapsedRows:{}});
 const [copy,note,table]=out.pages[0].nodes,cell=table.table.cells[0][0];
 assert.equal(copy.phantomOf,undefined);
 assert.equal(note.processPage,undefined);
 assert.equal(note.html,'<b>Подпись</b> <a data-open-material="web">Сайт</a>');
 assert.equal(note.textFields[0].html,note.html);
 assert.equal(cell.html,note.html);assert.equal(cell.material,undefined);
 assert.deepEqual(cell.materials,['web']);assert.deepEqual(cell.sourceOptions,{web:{}});
 assert.deepEqual(C.navigationIssues(out),[]);
 assert.throws(()=>C.removeSheet(out,'next'),/хотя бы один лист/);
 assert.throws(()=>C.removeSheet(out,'missing'),/не найден/);
});

check('Independent crossing permissions, diagonal strokes and shared junctions',()=>{
 const pg=sheet([block('a',0,0),block('b',320,0),block('x',170,0),block('y',220,5),
  block('c',165,-180),block('d',165,180)],
  [line('ab','a','b',{throughBlocks:true}),line('cd','c','d',{sourcePort:'bottom',targetPort:'top',throughBlocks:true})]);
 const d=C.display(pg,new Set(),false),routes=C.bundleRoutes(d);
 const issues=permissions=>C.geometryConflicts(d,true,routes,permissions);
 const all={blocks:true,through:true,lines:true};
 assert.deepEqual(issues(all),[]);
 assert.deepEqual(issues({...all,lines:false}),['lines:ab|cd']);
 assert(issues({...all,blocks:false}).includes('blocks:x|y'));
 assert(issues({...all,through:false}).includes('line-block:ab|x'));
 const p={x:0,y:0},q={x:200,y:200};
 assert(C.segmentBox(p,q,block('middle',70,70)));
 assert(!C.segmentBox(p,q,block('side',100,0)));
 assert.deepEqual(C.routeIntersection(p,q,{x:200,y:0},{x:0,y:200}),{x:100,y:100});
 const joined=sheet([block('a',0,0),block('j',199,29,{junction:true,type:'text',w:2,h:2}),block('b',320,0)],
  [line('aj','a','j'),line('jb','j','b')]);
 assert.deepEqual(C.geometryConflicts(C.display(joined,new Set(),false),true),[]);
});

check('A dragged segment and a free comb use the same permission to pass through objects',()=>{
 const rules={lines:true,through:false,blocks:true};
 const pg=sheet([block('start',0,0),block('end',400,240),block('obstacle',230,110)],[line('wire','start','end')]);
 const d=C.display(pg,new Set(),false),ns=new Map(d.nodes.map(n=>[n.id,n]));
 const route=C.bundleRoutes(d).routes.get('wire'),seg=C.routeSegments(route).find(s=>!s.terminal&&s.vertical);
 const next=C.moveVisibleSegment(d.edges[0],ns,seg.index,270-seg.a.x,route);
 assert.equal(C.routeEditAllowed(d,'wire',next,null,rules),false);
 assert.equal(C.routeEditAllowed(d,'wire',next,null,{...rules,through:true}),true);
 const comb=sheet([block('a',0,0),block('b',0,240),block('c',500,0),block('d',500,240),block('obstacle',300,100)],
  [line('ac','a','c',{bus:'bar'}),line('bd','b','d',{bus:'bar'})]);
 comb.buses.push({id:'bar',mode:'free',orientation:'vertical',axis:220});
 const scene=C.display(comb,new Set(),false);
 assert(C.busEditAllowed(scene,'bar',235,null,rules));
 assert(!C.busEditAllowed(scene,'bar',340,null,rules));
 assert(C.busEditAllowed(scene,'bar',340,null,{...rules,through:true}));
});

check('Explicit caption positions survive a junction, a new branch and removal in both flow directions',()=>{
 const routes=pg=>C.bundleRoutes(C.display(pg,new Set(),false)).routes;
 const checkCaption=(pg,map,pos)=>{
  const labels=pg.edges.filter(e=>e.label);
  assert.equal(labels.length,1);
  const label=labels[0],route=map.get(label.id),actual=C.labelPlacement(label,route);
  assert(C.routeSegments(route)[label.labelSegment]);
  assert.equal(actual.angle,pos.angle);
  assert(Math.hypot(actual.x-pos.x,actual.y-pos.y)<.01);
  assert.equal(label.label,'Документ');assert.equal(label.labelRuns[0].style.italic,true);
  assert.equal(label.labelFill,'#c7e2fb');assert.equal(label.labelAlign,'right');
  assert(pg.edges.every(e=>e===label||!e.labelRuns));
 };
 for(const reverse of [false,true])for(const segment of [0,1,2]){
  for(const [x,y] of [[180,30],[300,100],[450,230]]){
   const edge=line('through','a','b',{arrow:!reverse,arrowStart:reverse,parentRole:reverse?'target':'source',
    label:'Документ',labelSegment:segment,labelOffsetX:3,labelOffsetY:8,labelAlign:'right',labelFill:'#c7e2fb',
    labelRuns:[{start:0,end:4,style:{italic:true}}],manualRouteMode:'junction-orthogonal',
    manualRoute:[{dx:180,dy:0},{dx:180,dy:200}]});
   const pg=sheet([block('a',0,0),block('b',550,200),block('extra',600,450)],[edge]);
   const route=routes(pg).get('through'),before=C.labelPlacement(edge,route),j=C.junctionNode(x,y,'tap');
   const parts=C.splitConnectionAt(pg,edge,route.points,C.nearestRoutePoint(route.points,{x,y}),j);
   pg.nodes.push(j);
   assert.equal(parts[reverse?1:0].id,'through');
   pg.edges.push(line('branch','tap','extra',{sourcePort:C.freeJunctionSide(pg,j,'bottom'),targetPort:'top'}));
   const reopened=JSON.parse(JSON.stringify(pg));
   const after=routes(reopened);
   checkCaption(reopened,after,before);
   const bypass=C.bypassJunction(reopened,'tap',after);
   assert(bypass.page.edges.some(e=>e.id==='branch'));
   checkCaption(bypass.page,routes(bypass.page),before);
  }
 }
});
check('Split routes keep manually shifted labels on the correct side and decisions on their own output',()=>{
 for(const type of ['block','decision']){
  const pg=sheet([block('a',0,0,{type}),block('b',500,0)],[line('original','a','b',
   {label:'Да',labelSegment:0,labelOffsetX:105,labelOffsetY:-11})]);
  const points=[{x:120,y:30},{x:500,y:30}],j=C.junctionNode(360,30,'tap');
  const label=C.labelPlacement(pg.edges[0],C.pathData(points));
  const parts=C.splitConnectionAt(pg,pg.edges[0],points,C.nearestRoutePoint(points,{x:360,y:30}),j);
  pg.nodes.push(j);
  const owner=parts[type==='decision'?0:1];
  assert.equal(owner.label,'Да');
  assert.deepEqual(C.labelPlacement(owner,C.bundleRoutes(C.display(pg,new Set(),false)).routes.get(owner.id)),label);
 }
});

check('A pinned decision caption retains its direction, result and segment across a junction',()=>{
 const near=(a,b)=>assert(Math.abs(a-b)<.01, a+' vs '+b);
 const routes=pg=>C.bundleRoutes(C.display(pg,new Set(),false)).routes;
 for(const centered of [true,false])for(const segment of [0,1,2]){
  for(const [x,y] of [[180,30],[300,100],[450,230]]){
   const edge=line('condition','a','b',{decisionResult:'yes',label:'Да',labelCentered:centered,
    ...centered?{labelSegment:segment}:{},labelOffsetX:3,labelOffsetY:8,
    manualRouteMode:'junction-orthogonal',manualRoute:[{dx:180,dy:0},{dx:180,dy:200}]});
   const pg=sheet([block('a',0,0,{type:'decision'}),block('b',550,200)],[edge]);
   const route=routes(pg).get(edge.id),before=C.labelPlacement(edge,route);
   const junction=C.junctionNode(x,y,'tap');
   const [first,last]=C.splitConnectionAt(pg,edge,route.points,C.nearestRoutePoint(route.points,{x,y}),junction);
   pg.nodes.push(junction);
   assert.equal(C.decisionResult(first),'yes');assert.equal(C.decisionResult(last),null);
   const split=routes(pg),placed=C.labelPlacement(first,split.get(first.id));
   for(const key of ['x','y','angle'])near(placed[key],before[key]);
   const merged=C.bypassJunction(pg,junction.id,split);
   const after=C.labelPlacement(merged.edge,routes(merged.page).get(merged.edge.id));
   for(const key of ['x','y','angle'])near(after[key],before[key]);
   assert.equal(after.segment,before.segment);
   assert.equal(merged.edge.junctionLabelAngle,undefined);
   first.junctionLabelAngle=60;
   assert.throws(()=>C.validatePresentation({pages:[pg]}),/угол подписи/);
  }
 }
});
