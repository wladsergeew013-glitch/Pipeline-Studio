// The choice of control belongs to the project. Toggling a callout is a
// viewing operation scoped to the currently open document and sheet.
const Callouts=(()=>{
 const views=new WeakMap();
 const modes={'':'Без кнопок',icons:'Скрепка и комментарий',dots:'Точки у выносок'};
 const clip='<path d="M20 10.36l-8.32 8.32a4.49 4.49 0 0 1-6.36-6.36l7.44-7.44a2.99 2.99 0 0 1 4.24 4.24l-7.44 7.44a1.49 1.49 0 0 1-2.12-2.12l7-7"/>';
 const bubble='<path d="M4 4h16v12H9l-5 4zM8 10h8"/>';
 const enabled=n=>n.calloutMode==='icons'||n.calloutMode==='dots';
 const key=(pg,id,what)=>JSON.stringify([pg.id,id,what]);
 const closed=(pg,id,what)=>views.get(DOC)?.has(key(pg,id,what));
 const attached=(pg,n)=>pg.nodes.filter(c=>c.type==='comment'&&c.commentHost===n.id&&!c.canvasHidden&&!C.hiddenComment(pg,c));
 function settings(n){
  if(!n.materials?.length&&!attached(page(),n).length&&!enabled(n))return '';
  return `<label class="field">Выноски<select id="callout-mode">${optionList(modes,n.calloutMode||'')}</select></label>`;
 }
 function choose(n,v){
  if(!Object.hasOwn(modes,v))return;
  change(()=>{if(v)n.calloutMode=v;else delete n.calloutMode});
 }
 function visibleScene(pg,display){
  const set=views.get(DOC);
  if(!set?.size||S.showHidden)return display;
  const hosts=new Set(display.nodes.filter(n=>enabled(n)&&closed(pg,n.id,'comments')).map(n=>n.id));
  const hidden=new Set(display.nodes.filter(c=>c.type==='comment'&&hosts.has(c.commentHost)).map(c=>c.id));
  if(!hidden.size)return display;
  for(const n of display.nodes)if(hidden.has(n.anchorId))hidden.add(n.id);
  return C.cleanBuses({...display,nodes:display.nodes.filter(n=>!hidden.has(n.id)),
   edges:display.edges.filter(e=>!hidden.has(e.source)&&!hidden.has(e.target)).map(e=>({...e}))});
 }
 function render(pg,n,sources){
  if(!enabled(n)||n._ghost||S.showHidden)return '';
  const comments=attached(pg,n);
  const icons=[],dots=[];
  function button(what,label,art,point){
   const open=!closed(pg,n.id,what);
   const title=(open?'Скрыть ':'Показать ')+label;
   const attrs=`type="button" class="callout-toggle" data-callout="${what}" aria-expanded="${open}" title="${title}" aria-label="${title}"`;
   if(n.calloutMode==='dots'&&point&&!dots.some(d=>Math.hypot(d.x-point.x,d.y-point.y)<18)){
    const horizontal=Math.abs(point.x-.5*n.w)/n.w>=Math.abs(point.y-.5*n.h)/n.h;
    const dx=horizontal?Math.sign(point.x-.5*n.w):0,dy=horizontal?0:Math.sign(point.y-.5*n.h);
    dots.push({...point,html:`<button ${attrs} data-callout-dot style="left:${point.x}px;top:${point.y}px;--dx:${dx};--dy:${dy}"></button>`});
    return;
   }
   icons.push(`<button ${attrs}><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true">${art}</svg></button>`);
  }
  if(sources){
   const anchor=C.materialBadgeAnchor(n);
   button('sources','источники',clip,anchor&&{x:n.w*anchor.x,y:n.h*anchor.y});
  }
  if(comments.length){
   const edge=comments.length===1&&pg.edges.find(e=>e.source===n.id&&e.target===comments[0].id||e.source===comments[0].id&&e.target===n.id);
   const pt=edge&&C.edgeEndpoint(n,edge,edge.source===n.id?'source':'target');
   button('comments',comments.length>1?'комментарии ('+comments.length+')':'комментарий',bubble,pt&&{x:pt.x-n.x,y:pt.y-n.y});
  }
  const scale=nodeControlValue(n,'sheet').scale/100;
  const contour=nodeContour(n);
  const base=Array.isArray(contour)&&contour.filter(([,y])=>y===1);
  const inset=base?.length?(1-Math.max(...base.map(([x])=>x)))*n.w:0;
  return dots.map(d=>d.html).join('')+(icons.length?`<div class="callout-icons" style="--callout-factor:${scale};--callout-inset:${inset}px">${icons.join('')}</div>`:'');
 }
 function toggle(btn){
  const pg=page(),id=btn.closest('[data-node]').dataset.node,what=btn.dataset.callout;
  const host=pg.nodes.find(n=>n.id===id);
  if(!host||!enabled(host)||S.justDragged||S.space||S.pendingPort||S.placement||memberPick)return;
  if(!views.has(DOC))views.set(DOC,new Set());
  const set=views.get(DOC),value=key(pg,id,what);
  if(set.has(value))set.delete(value);
  else{
   set.add(value);
   if(what==='comments'){
    const ids=new Set(attached(pg,host).map(n=>n.id));
    for(const id of ids)S.selected.delete(id);
    for(const edge of pg.edges)if(ids.has(edge.source)||ids.has(edge.target)){
     S.selectedEdges.delete(edge.id);
     if(edge.id===S.selectedEdge)S.selectedEdge=null;
    }
   }
  }
  const focus=btn.matches(':focus-visible');
  renderScene();renderInspector();
  if(focus)sourceLeaderHost(id)?.querySelector('[data-callout="'+what+'"]')?.focus({preventScroll:true});
 }
 return {settings,choose,visibleScene,render,toggle,
  hideSources:(pg,n)=>enabled(n)&&!S.showHidden&&closed(pg,n.id,'sources')};
})();
