'use strict';
const assert=require('node:assert/strict'),C=require('../app/static/core');
const block=(id,x,y,extra={})=>({id,title:id,type:'block',x,y,w:120,h:60,relativeLock:true,materials:[],icons:[],...extra});
const line=(source,target)=>({id:source+target,source,target,sourcePort:'right',targetPort:'left',arrow:true});
const p={...C.createPage('Example'),nodes:[
 block('root',120,180,{collapsible:true}),block('status',350,50,{type:'comment'}),
 block('decision',350,180),block('last',580,180),block('other',350,350),block('fixed',550,350,{locked:true})
],edges:[line('root','status'),line('root','decision'),line('decision','last')]};
const owner=p.nodes[0],folds=new Set(['root']);
const display=()=>C.display(p,folds,false);
const plan=()=>C.dragPlan(p,['root'],new Set()).ids;
assert(display().hidden.has('decision'));
const initial=plan();
owner.collapseMembers=['status'];
assert.deepEqual(display().hidden,new Set(['status']));
assert.deepEqual(plan(),initial);
assert(display().edges.some(e=>e.source==='root'&&e.target==='decision'));
owner.moveMembers=['decision','fixed'];
assert.deepEqual(plan(),new Set(['root','decision']));
assert.deepEqual(C.dragPlan(p,['root'],folds).ids,plan());
assert.deepEqual(C.dragPlan(p,['root','other'],folds).ids,new Set(['root','decision','other']));
assert.deepEqual(C.dragPlan(p,['root'],folds,{oneTimeScope:'selection'}).ids,new Set(['root']));
owner.collapseMembers=['other','decision'];
assert.deepEqual(display().hidden,new Set(['other','decision']));
assert(display().edges.some(e=>e.source==='root'&&e.target==='last'&&e.proxy));
assert.deepEqual(C.display(p,new Set(),false).hidden,new Set());
const copy=C.insertSelection(C.createPage('Copy'),C.captureSelection(p,['root','other','decision']),{copyMode:'copy'});
const named=title=>copy.page.nodes.find(n=>n.title===title);
assert.deepEqual(named('root').moveMembers,[named('decision').id]);
assert.deepEqual(named('root').collapseMembers,[named('other').id,named('decision').id]);
const removed=C.deleteSelection(p,{node:['decision'],edge:[],bus:[],drawing:[]});
assert.deepEqual(removed.nodes[0].collapseMembers,['other']);
assert.deepEqual(removed.nodes[0].moveMembers,['fixed']);
delete owner.moveMembers;delete owner.collapseMembers;
assert.deepEqual(plan(),initial);assert(display().hidden.has('last'));
console.log('PASS Explicit fold and move groups, exact non-transitive selection, disconnected members, locked items, proxy lines, copy and deletion');
