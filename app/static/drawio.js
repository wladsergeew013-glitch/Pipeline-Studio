/* Offline import of editable draw.io diagrams. Keep XML and label markup out of the live document. */
(function(C){
'use strict';
const maxBytes=20*1024*1024,maxDepth=128;
const child=(el,name)=>Array.from(el?.children||[]).find(c=>c.localName===name);
const number=(el,key,fallback=0)=>{
 const raw=el?.getAttribute(key);if(!raw?.trim())return fallback;
 const value=Number(raw);if(!Number.isFinite(value)||Math.abs(value)>1e7)throw Error('Некорректное число в draw.io: '+key);
 return value;
};
function xml(text,budget){
 budget.bytes+=new TextEncoder().encode(text).length;
 if(budget.bytes>maxBytes)throw Error('Суммарный XML draw.io превышает 20 МБ');
 if(/<!DOCTYPE\b/i.test(text))throw Error('DTD в draw.io не поддерживается');
 const doc=new DOMParser().parseFromString(text,'application/xml');
 if(doc.getElementsByTagName('parsererror').length)throw Error('Не удалось прочитать XML draw.io');
 const root=doc.documentElement;
 const visit=(el,depth)=>{
  if(++budget.elements>100000||depth>maxDepth)throw Error('Слишком сложная структура XML draw.io');
  for(const entry of el.children)visit(entry,depth+1);
 };
 visit(root,1);return root;
}
async function pageModel(diagram,budget){
 if(diagram.localName==='mxGraphModel')return diagram;
 const model=child(diagram,'mxGraphModel');if(model)return model;
 const payload=diagram.textContent.trim();
 if(payload.startsWith('<'))return xml(payload,budget);
 if(!payload)throw Error('Пустая страница draw.io');
 return xml(await unpack(payload,budget),budget);
}
async function unpack(payload,budget){
 if(typeof DecompressionStream==='undefined')throw Error('Для сжатого draw.io нужен современный браузер');
 try{
  const packed=Uint8Array.from(atob(payload),c=>c.charCodeAt(0));
  const reader=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true}),chunks=[];let size=0;
  while(true){
   const {value,done}=await reader.read();if(done)break;
   size+=value.length;
   if(size>maxBytes-budget.bytes){await reader.cancel();throw new RangeError();}
   chunks.push(decoder.decode(value,{stream:true}));
  }
  chunks.push(decoder.decode());return decodeURIComponent(chunks.join(''));
 }catch(e){if(e instanceof RangeError)throw Error('Суммарный XML draw.io превышает 20 МБ');throw Error('Не удалось распаковать страницу draw.io');}
}
async function stencilShape(r,budget,cache){
 const packed=r.shape.match(/^stencil\((.+)\)$/)?.[1];if(!packed)return null;
 if(cache.has(packed))return cache.get(packed);
 const root=xml(await unpack(packed,budget),budget),path=root.querySelector('foreground > path, background > path');
 let result=null;
 if(path){
  const commands=Array.from(path.children);
  if(commands.length===5&&commands[0].localName==='move'&&commands.slice(1).every(c=>c.localName==='curve'))result={shape:'oval'};
  if(commands.every(c=>['move','line','close'].includes(c.localName))){
   let points=commands.filter(c=>c.localName!=='close').map(c=>[number(c,'x')/100,number(c,'y')/100]);
   if(points.length>2&&points[0].every((v,i)=>v===points.at(-1)[i]))points.pop();
   if(points.length===4&&points.every(p=>p.every(v=>v===0||v===1)))result={shape:'rectangle'};
   else if(points.length===6&&points.some(p=>p[0]===0&&p[1]===.5)&&points.some(p=>p[0]===1&&p[1]===.5))result={shape:'hexagon'};
   else if(points.length>=3&&points.length<=48&&points.every(p=>p.every(v=>v>=0&&v<=1))){
    const def={format:'pipeline-studio/block',version:1,id:'drawio-stencil',name:'Контур draw.io',type:'block',size:{width:120,height:80},outline:points};
    if(C.blockDefinitionData(def))result={customBlock:def};
   }
  }
 }
 cache.set(packed,result);return result;
}

function label(value,html){
 if(!html||!value)return value;
 const template=document.createElement('template');template.innerHTML=value;
 template.content.querySelectorAll('script,style,template,iframe,object').forEach(el=>el.remove());
 for(const el of template.content.querySelectorAll('br,div,p,li')){
  if(el.localName==='br')el.replaceWith('\n');else{el.before('\n');el.after('\n');}
 }
 return template.content.textContent.replaceAll('\u00a0',' ').replace(/\n[ \t]*\n+/g,'\n').trim();
}
function color(value,fallback){
 if(value==='none')return 'transparent';
 return /^(?:#[\da-f]{3}|#[\da-f]{6}|#[\da-f]{8}|[a-z]+)$/i.test(value||'')&&CSS.supports('color',value)?value:fallback;
}
function cellsOf(model){
 const root=child(model,'root');
 if(model.localName!=='mxGraphModel'||!root)throw Error('В файле нет схемы mxGraphModel/root');
 const cells=new Map();
 for(const wrapper of root.children){
  const cell=wrapper.localName==='mxCell'?wrapper:child(wrapper,'mxCell');if(!cell)continue;
  const id=wrapper.getAttribute('id')||cell.getAttribute('id');
  if(!id||cells.has(id))throw Error('Пустой или повторяющийся ID элемента draw.io');
  const style=Object.create(null),flags=[];
  const rawStyle=(cell.getAttribute('style')||'').replace(/(image=data:image\/(?:png|jpeg|gif|webp));base64,/ig,'$1,');
  for(const part of rawStyle.split(';').filter(Boolean)){
   const eq=part.indexOf('=');if(eq<0)flags.push(part);else style[part.slice(0,eq)]=part.slice(eq+1);
  }
  const geo=child(cell,'mxGeometry'),value=wrapper.getAttribute('label')??cell.getAttribute('value')??'';
  cells.set(id,{id,cell,geo,style,flags,title:label(value,style.html==='1'),children:[],link:wrapper.getAttribute('link')||cell.getAttribute('link'),
   parentId:cell.getAttribute('parent'),vertex:cell.getAttribute('vertex')==='1',edge:cell.getAttribute('edge')==='1',
   shape:style.shape||flags.find(f=>f!=='edgeLabel')||(style.rounded==='1'?'rounded':'rectangle')});
 }
 for(const r of cells.values()){r.parent=cells.get(r.parentId);r.parent?.children.push(r);}
 // A cell may precede its container in the XML. Resolve coordinates independently of paint order.
 function position(r,ancestors){
  if(r.position)return r.position;
  if(ancestors.has(r)||ancestors.size>=maxDepth)throw Error('Цикл или слишком большая вложенность блоков draw.io');
  ancestors.add(r);const p=r.parent?position(r.parent,ancestors):{x:0,y:0,w:0,h:0};ancestors.delete(r);
  r.depth=(r.parent?.depth||0)+1;
  if(r.depth>maxDepth)throw Error('Слишком большая вложенность блоков draw.io');
  const relative=r.geo?.getAttribute('relative')==='1',offset=relative&&Array.from(r.geo.children).find(v=>v.getAttribute('as')==='offset');
  const x=number(r.geo,'x'),y=number(r.geo,'y');
  r.position={x:p.x+(relative?x*p.w+number(offset||null,'x'):x),y:p.y+(relative?y*p.h+number(offset||null,'y'):y),w:number(r.geo,'width'),h:number(r.geo,'height')};
  return r.position;
 }
 for(const r of cells.values())position(r,new Set());
 return cells;
}
const shapes=new Map(Object.entries({rectangle:'rectangle',rect:'rectangle',rounded:'rounded',ellipse:'oval',rhombus:'diamond',triangle:'triangle',hexagon:'hexagon',trapezoid:'trapezoid',parallelogram:'parallelogram'}));
function nearestSide(x,y){
 return [['left',x],['right',1-x],['top',y],['bottom',1-y]].sort((a,b)=>a[1]-b[1])[0][0];
}
function port(node,r,style,prefix,other){
 if(node.junction)return C.junctionSide({x:node.x+node.w/2,y:node.y+node.h/2},{x:other.x+other.w/2,y:other.y+other.h/2});
 const {x,y,w,h}=r.position,clamp=n=>Math.max(0,Math.min(1,n));
 const dx=other.x+other.w/2-x-w/2,dy=other.y+other.h/2-y-h/2;
 let px=.5,py=.5;
 if(Math.abs(dx)>=Math.abs(dy))px=dx>=0?1:0;else py=dy>=0?1:0;
 const relativeX=Number(style[prefix+'X']),relativeY=Number(style[prefix+'Y']);
 if(Number.isFinite(relativeX)&&Number.isFinite(relativeY)){
  let vx=(relativeX-.5)*w+(Number(style[prefix+'Dx'])||0),vy=(relativeY-.5)*h+(Number(style[prefix+'Dy'])||0);
  if(r.style.flipH==='1')vx=-vx;if(r.style.flipV==='1')vy=-vy;
  const angle=(Number(r.style.rotation)||0)*Math.PI/180;
  px=.5+(vx*Math.cos(angle)-vy*Math.sin(angle))/(w||1);
  py=.5+(vx*Math.sin(angle)+vy*Math.cos(angle))/(h||1);
 }
 px=clamp((x+w*px-node.x)/node.w);py=clamp((y+h*py-node.y)/node.h);
 const side=nearestSide(px,py);
 if(side==='left'||side==='right')px=side==='right'?1:0;else py=side==='bottom'?1:0;
 if((side==='left'||side==='right'?py:px)===.5)return side;
 const id=side+'-'+px.toFixed(5)+'-'+py.toFixed(5);
 if(!node.ports.some(p=>p.id===id))node.ports.push({id,side,x:px,y:py});return id;
}
function tableRows(r){
 const native=r.shape==='table'||r.style.childLayout==='tableLayout';
 if(!native&&!['swimlane','group'].includes(r.shape))return null;
 const rows=r.children.filter(row=>row.vertex).sort((a,b)=>a.position.y-b.position.y||a.position.x-b.position.x);
 if(!rows.length)return null;
 if(rows.every(row=>row.children.some(c=>c.vertex))){
  if(!native&&!rows.every(row=>row.shape==='tableRow'))return null;
  return rows.map(row=>({row,cells:row.children.filter(c=>c.vertex).sort((a,b)=>a.position.x-b.position.x)}));
 }
 // Swimlane lists and flat grids. Reject decorations and sparse/incomplete rows.
 if(rows.some(row=>row.children.some(c=>c.vertex)||!native&&!['text','rectangle','tableRow'].includes(row.shape)))return null;
 const grid=[];
 for(const cell of rows){
  if(!grid.length||Math.abs(grid.at(-1).row.position.y-cell.position.y)>1)grid.push({row:cell,cells:[]});
  grid.at(-1).cells.push(cell);
 }
 const near=(a,b)=>Math.abs(a-b)<=1;
 if(grid.some(({row,cells},i)=>cells.length!==grid[0].cells.length||
   !near(cells[0].position.x,r.position.x)||!near(cells.at(-1).position.x+cells.at(-1).position.w,r.position.x+r.position.w)||
   i&&!near(grid[i-1].row.position.y+grid[i-1].row.position.h,row.position.y)||
   cells.some((c,j)=>!near(c.position.x,grid[0].cells[j].position.x)||j&&!near(c.position.x,cells[j-1].position.x+cells[j-1].position.w))))return null;
 if(!native&&(!near(grid.at(-1).row.position.y+grid.at(-1).row.position.h,r.position.y+r.position.h)||r.shape==='group'&&grid.length<2))return null;
 return grid;
}
function asJunction(n,x,y){
 const {w,h}=C.junctionNode(x,y,n.id);
 Object.assign(n,{type:'text',x:x-w/2,y:y-h/2,w,h,junction:true});
 delete n.importPoint;
}
C.restoreDrawioJunctions=function(page){
 if(page.layoutOptions?.drawioJunctions)return;
 page.layoutOptions={...page.layoutOptions,drawioJunctions:true};
 const nodes=new Map(page.nodes.map(n=>[n.id,n])),incidence=new Map();
 for(const e of page.edges)for(const id of new Set([e.source,e.target])){
  if(!incidence.has(id))incidence.set(id,[]);
  incidence.get(id).push(e);
 }
 const loose=[];
 for(const n of page.nodes){
  const degree=incidence.get(n.id)?.length||0;
  if(n.importPoint&&degree&&!n.title&&!n.editLocked&&!n.materials?.length&&!n.icons?.length)loose.push(n);
  else if(n.drawioText&&!n.title&&n.shape==='oval'&&Math.max(n.w,n.h)<=12&&degree>=2&&!n.icons?.length&&!n.materials?.length)
   asJunction(n,n.x+n.w/2,n.y+n.h/2);
 }
 if(!loose.length)return;
 const routes=new Map(page.edges.filter(e=>C.canSplitConnection(page,e)).map(e=>[e,C.edgePath(e,nodes)?.points||[]]));
 const tolerance=.75;
 for(const n of loose){
  const point={x:n.x+n.w/2,y:n.y+n.h/2};
  const matches=[];
  for(const [edge,points] of routes){
   if(edge.source===n.id||edge.target===n.id||points.length<2)continue;
   const tap=C.nearestRoutePoint(points,point);
   if(!tap||tap.distance>tolerance||[points[0],points.at(-1)].some(p=>Math.hypot(p.x-tap.x,p.y-tap.y)<=tolerance))continue;
   matches.push({edge,points,tap});
  }
  const named=matches.filter(m=>m.edge.sourceId===n.sourceId&&n.sourceId);
  const match=named.length===1?named[0]:matches.length===1?matches[0]:null;
  if(match){
   const {edge,points,tap}=match;
   asJunction(n,tap.x,tap.y);
   const parts=C.splitConnectionAt(page,edge,points,tap,n);
   if(!parts)continue;
   routes.delete(edge);
   for(const e of [...parts,...incidence.get(n.id)])if(page.edges.includes(e)&&C.canSplitConnection(page,e))routes.set(e,C.edgePath(e,nodes).points);
  }else if(incidence.get(n.id).length>1)asJunction(n,point.x,point.y);
 }
};
async function readPage(model,page,project,pageIds,budget,stencils){
 const cells=cellsOf(model),owners=new Map(),tableParts=new Set(),tables=new Map();
 const report={page:page.title,source_cells:cells.size,simplifications:[],unresolved_edges:[]};
 const materials=new Map(),rowOwners=new Map();
 function material(r){
  if(!r.link)return;
  if(materials.has(r.link))return materials.get(r.link);
  const destination=r.link.startsWith('data:page/id,')&&pageIds.get(r.link.slice(13));
  if(!destination&&!/^https?:\/\//i.test(r.link))return;
  const id=C.uid('m'),item={id,title:r.title||destination?.title||r.link,version:1};
  if(destination)Object.assign(item,{kind:'page',target:{pageId:destination.id},url:'data:page/id,'+destination.id});
  else Object.assign(item,{kind:'link',url:r.link});
  project.materials.push(item);materials.set(r.link,id);return id;
 }
 for(const r of cells.values()){
  const rows=tableRows(r);if(!rows)continue;
  tables.set(r,rows);
  for(const {row,cells} of rows){tableParts.add(row);for(const cell of cells)tableParts.add(cell);}
 }
 for(const r of cells.values()){
  if(!r.vertex||r.parent?.edge||tableParts.has(r)||(!r.title&&!r.position.w&&!r.position.h))continue;
  const s=r.style,rows=tables.get(r),group=['group','swimlane'].includes(r.shape),text=r.shape==='text';
  const type=rows?'table':group?'label':text?'text':r.shape==='rhombus'?'decision':r.shape==='document'?'comment':'block';
  const {x,y,w,h}=r.position,flags=Number(s.fontStyle)||0;
  const n={id:C.uid('node'),sourceId:r.id,title:r.title,type,x,y,w:Math.max(1,w||100),h:Math.max(1,h||50),autoSize:false,drawioText:true,
   fill:color(s.fillColor,text?'transparent':'#ffffff'),stroke:color(s.strokeColor,text?'transparent':'#000000'),color:color(s.fontColor,'#000000'),
   fontSize:Math.min(160,Math.max(8,Number(s.fontSize)||12)),bold:!!(flags&1),italic:!!(flags&2),underline:!!(flags&4),
   align:['left','right'].includes(s.align)?s.align:'center',verticalAlign:['top','bottom'].includes(s.verticalAlign)?s.verticalAlign:'middle',
   borderStyle:s.strokeColor==='none'?'none':s.dashed==='1'?'dashed':'solid',borderWidth:Math.min(16,Math.max(.5,Number(s.strokeWidth)||1)),
   ports:[],materials:[],icons:[],relativeLock:false,original:{x,y,w,h}};
  const bitmap=s.image?.match(/^data:image\/(png|jpeg|gif|webp),([a-z0-9+/=\s]+)$/i);
  if(r.shape==='waypoint')asJunction(n,x+w/2,y+h/2);
  else if(group&&!rows)Object.assign(n,{labelMode:r.shape==='swimlane'||r.title?'frame':'hidden',labelMembers:[]});
  else if(bitmap){
   n.fill='transparent';n.borderStyle='none';
   n.icons.push({id:C.uid('icon'),src:'data:image/'+bitmap[1]+';base64,'+bitmap[2].replace(/\s/g,''),x:0,y:0,w:n.w,h:n.h});
  }
  else if(rows){
   const cols=Math.max(...rows.map(row=>row.cells.length));
   if(rows.length*cols>100000)throw Error('Слишком большая таблица в draw.io');
   n.table={autoSize:false,widths:Array.from({length:cols},(_,i)=>Math.max(32,rows.find(row=>row.cells[i]).cells[i].position.w||100)),heights:rows.map(({row})=>row.position.h||32),
    cells:rows.map(({row,cells},iRow)=>{
     for(const part of [row,...cells])rowOwners.set(part,iRow);
     owners.set(row,n);
     return Array.from({length:cols},(_,i)=>{
      const c=cells[i],out={text:c?.title||'',rowspan:1,colspan:1};
      if(c){owners.set(c,n);out.fill=color(c.style.fillColor,'#ffffff');
       out.color=color(c.style.fontColor,n.color);out.bold=!!(Number(c.style.fontStyle)&1);out.italic=!!(Number(c.style.fontStyle)&2);
       out.align=['center','right'].includes(c.style.align)?c.style.align:'left';
       out.fontSize=Math.max(8,Math.min(96,Number(c.style.fontSize)||n.fontSize));const mid=material(c);if(mid)out.materials=[mid];}
      return out;
     });
    })};
   if(r.shape==='swimlane'&&s.collapsible!=='0'){n.table.foldBody=true;n.table.titleAlign=n.align;}
   n.table.wordWrap='hyphenate';n.portConfig={body:['left','right','top','bottom'],rows:['left','right']};
   C.initTable(n);n.h=C.tableMetrics(n).total;
  }else if(!text&&type!=='comment'){
   n.shape=r.shape==='rectangle'&&s.rounded==='1'?'rounded':shapes.get(r.shape)||'rectangle';
   if(r.shape==='triangle'&&s.direction!=='north'){
    const outline=s.direction==='south'?[[0,0],[1,0],[.5,1]]:s.direction==='west'?[[1,0],[1,1],[0,.5]]:[[0,0],[1,.5],[0,1]];
    n.customBlock={format:'pipeline-studio/block',version:1,id:'drawio-triangle',name:'Треугольник',type:'block',size:{width:120,height:80},outline};
   }
   const stencil=await stencilShape(r,budget,stencils);
   if(stencil)Object.assign(n,stencil);
   if(!stencil&&!shapes.has(r.shape))report.simplifications.push({id:r.id,message:'Фигура показана прямоугольником'});
  }
  const mid=material(r);if(mid)n.materials.push(mid);
  owners.set(r,n);page.nodes.push(n);
 }
 for(const r of cells.values()){
  const n=owners.get(r);if(!n||tableParts.has(r))continue;
  for(let parent=r.parent;parent;parent=parent.parent){
   const container=owners.get(parent);if(container?.type==='label'){container.labelMembers.push(n.id);break;}
  }
 }
 const terminals=new Map();
 function resolveTerminal(cell,point){
  if(owners.has(cell))return owners.get(cell);
  if(!point)return null;
  const {x,y}=point;
  // Zero-sized Visio vertices often mark a port on the outline of an ordinary block.
  const result=page.nodes.filter(n=>!n.importPoint&&n.type!=='label'&&x>=n.x-2&&x<=n.x+n.w+2&&y>=n.y-2&&y<=n.y+n.h+2&&
   Math.min(Math.abs(x-n.x),Math.abs(y-n.y),Math.abs(x-n.x-n.w),Math.abs(y-n.y-n.h))<=2).sort((a,b)=>a.w*a.h-b.w*b.h)[0];
  if(result)return result;
  const key=cell?.id||JSON.stringify([x,y]);
  if(!terminals.has(key)){
   const n={id:C.uid('node'),sourceId:cell?.id,type:'text',title:'',x:x-.01,y:y-.01,w:.02,h:.02,fill:'transparent',stroke:'transparent',borderStyle:'none',importPoint:true,ports:[],relativeLock:false};
   terminals.set(key,n);page.nodes.push(n);
  }
  return terminals.get(key);
 }
 for(const r of cells.values()){
  if(!r.edge)continue;
  const src=cells.get(r.cell.getAttribute('source')),dst=cells.get(r.cell.getAttribute('target')),s=r.style;
  const origin=r.parent?.position||{x:0,y:0};
  const point=el=>({x:origin.x+number(el,'x'),y:origin.y+number(el,'y')});
  const bends=Array.from(child(r.geo,'Array')?.children||[]).filter(el=>el.localName==='mxPoint').map(point);
  const endPoint=end=>Array.from(r.geo?.children||[]).find(el=>el.getAttribute('as')===end+'Point');
  const sourcePoint=src&&!src.edge?src.position:(endPoint('source')&&point(endPoint('source')));
  const targetPoint=dst&&!dst.edge?dst.position:(endPoint('target')&&point(endPoint('target')));
  const anchored=Boolean(src||dst);
  const a=anchored?resolveTerminal(src,sourcePoint):null,b=anchored?resolveTerminal(dst,targetPoint):null;
  const stroke=color(s.strokeColor,'#000000'),width=Math.min(1000,Math.max(.5,Number(s.strokeWidth)||1)),arrow=s.endArrow!=='none',arrowStart=!!s.startArrow&&s.startArrow!=='none';
  const title=[r.title,...r.children.filter(c=>c.vertex).map(c=>c.title)].filter(Boolean).join(' / ');
  if(a&&b){
   const pseudo=position=>({position:{...position,w:0,h:0},style:{}});
   const terminalPort=(node,cell,key,other)=>{
    const id=port(node,cell,s,key,other),side=C.port(node,id).side;
    return rowOwners.has(cell)&&['left','right'].includes(side)?'row:'+node.table.rowIds[rowOwners.get(cell)]+':'+side:id;
   };
   const sourcePort=terminalPort(a,src||pseudo(sourcePoint),'exit',b),targetPort=terminalPort(b,dst||pseudo(targetPoint),'entry',a),start=C.endpoint(a,sourcePort,'right');
   const e={id:C.uid('edge'),sourceId:r.id,source:a.id,target:b.id,sourcePort,targetPort,label:title,arrow,arrowStart,stroke,width,dashed:s.dashed==='1',
    style:(!s.edgeStyle||s.edgeStyle==='none')&&!bends.length?'straight':s.rounded==='1'?'wire':'orthogonal'};
   if(bends.length){e.manualRoute=bends.map(p=>({dx:p.x-start.x,dy:p.y-start.y}));e.manualRouteMode='imported';}
   page.edges.push(e);
  }else{
   const terminal=(end,node)=>{
    const el=Array.from(r.geo?.children||[]).find(el=>el.getAttribute('as')===end+'Point');
    if(el)return point(el);if(node)return {x:node.x+node.w/2,y:node.y+node.h/2};
   };
   const start=terminal('source',a),finish=terminal('target',b);
   if(!start||!finish){report.unresolved_edges.push(r.id);continue;}
   const points=[start,...bends,finish];if(arrowStart&&!arrow)points.reverse();
   page.drawings.push({id:C.uid('drawing'),type:arrow||arrowStart?'arrow':'line',points,color:stroke,width});
   if(title)page.nodes.push({id:C.uid('text'),type:'text',title,x:(start.x+finish.x)/2-55,y:(start.y+finish.y)/2-14,w:110,h:28,fill:'transparent',stroke:'transparent'});
  }
 }
 C.restoreDrawioJunctions(page);
 Object.assign(report,{nodes:page.nodes.length,edges:page.edges.length,drawings:page.drawings.length,tables:tables.size,junctions:page.nodes.filter(n=>n.junction).length});
 project.importReport.push(report);
}
C.importDrawio=async function(source,title){
 const budget={bytes:0,elements:0},root=xml(source,budget);
 const diagrams=root.localName==='mxfile'?Array.from(root.children).filter(el=>el.localName==='diagram'):[root];
 if(!['mxfile','diagram','mxGraphModel'].includes(root.localName))throw Error('Это не XML схемы draw.io');
 if(!diagrams.length||diagrams.length>128)throw Error('В draw.io должно быть от 1 до 128 листов');
 const pages=diagrams.map((d,i)=>C.createPage(d.getAttribute('name')||'Лист '+(i+1))),pageIds=new Map();
 diagrams.forEach((d,i)=>{const id=d.getAttribute('id');if(id){if(pageIds.has(id))throw Error('Повтор ID листа draw.io');pageIds.set(id,pages[i]);}});
 const project={id:C.uid('project'),format:'pipeline-studio',schemaVersion:6,title,revision:0,materials:[],pages,importReport:[],viewState:{compact:false}};
 const stencils=new Map();
 for(const [i,d] of diagrams.entries()){
  pages[i].layoutOptions={autoSpace:false,drawioLayout:true};
  try{await readPage(await pageModel(d,budget),pages[i],project,pageIds,budget,stencils);}
  catch(e){throw Error('Лист «'+pages[i].title+'»: '+e.message);}
 }
 return project;
};
})(Core);
