import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const script = await readFile(new URL('../prototype/combined-check/panel-scope.js', import.meta.url), 'utf8');
const create = new Function(script+'\nreturn createComboPanelScope;')();
const origin = 'chrome-extension://fictional-id/';
const urlFor = (tabId,windowId) => origin+'panel-tab.html?webTab='+tabId+'&webWindow='+windowId;
const tab = (id,windowId,active=true) => ({id,windowId,active,incognito:false});
const context = (id,t,w,overrides={}) => ({contextType:'SIDE_PANEL', documentId:id,
  documentUrl:urlFor(t,w), tabId:-1, windowId:-1, incognito:false, ...overrides});
const sender = (id,t,w,overrides={}) => ({id:'fictional-id',documentId:id,url:urlFor(t,w),...overrides});
function fake() {
  const docs=[], opts=new Map(), tabs=new Map(), log=[], handlers={};
  const on = name => ({addListener(fn){handlers[name]=fn;}});
  const browser = {
    runtime:{id:'fictional-id',getURL:path=>origin+path,
      async getContexts(query){return docs.filter(doc=>query.contextTypes.includes(doc.contextType) &&
        query.documentUrls.includes(doc.documentUrl) && (!query.documentIds || query.documentIds.includes(doc.documentId)));}},
    action:{onClicked:on('action')},
    tabs:{onRemoved:on('removed'),onDetached:on('detached'),async get(id){return tabs.get(id);}},
    sidePanel:{onClosed:on('closed'),setPanelBehavior:async()=>{},
      async setOptions(options){log.push(['configure',options.tabId]);opts.set(options.tabId,options);},
      async getOptions({tabId}){return opts.get(tabId)??{path:'panel.html',enabled:true};},
      async open(target){log.push(['open',target.tabId??target.windowId]);}},
  };
  const init = () => { const scope=create({browser,demoUrl:origin+'offline-demo.html'});scope.install();return scope; };
  return {scope:init(),init,docs,opts,tabs,log,handlers};
}
test('verified toolbar paths resolve separate native panes when Chrome omits both context IDs', async () => {
  const {scope,docs,opts,tabs,log,handlers}=fake();
  const a=tab(1,10), b=tab(2,20);
  tabs.set(1,a); tabs.set(2,b);
  docs.push(context('a',1,10),context('b',2,20));
  await assert.rejects(scope.verify(sender('a',1,10)),/panel-/);
  assert(handlers.action(a));
  assert(handlers.action(b));
  assert.deepEqual(log,[['configure',1],['open',1],['configure',2],['open',2]]);
  assert.notEqual(opts.get(1).path,opts.get(2).path);
  for (const [id,t,w] of [['a',1,10],['b',2,20]]) {
    const {tabId,windowId,documentId,binding}=await scope.verify(sender(id,t,w));
    assert.deepEqual({tabId,windowId,documentId},{tabId:t,windowId:w,documentId:id});
    assert(binding);
  }
});
test('wrong option, document, identity, and moved or inactive tab all fail closed', async () => {
  const {scope,docs,opts,tabs,log,handlers}=fake(), a=tab(1,10);
  tabs.set(1,a);
  const expected=context('actual',1,10); docs.push(expected);
  assert.equal(handlers.action(tab(-1,10)),false);
  assert.equal(handlers.action(tab(2,-1)),false);
  assert.equal(handlers.action(tab(2,10,false)),false);
  assert.deepEqual(log,[]);
  handlers.action(a);
  const option=opts.get(1); opts.delete(1);
  await assert.rejects(scope.verify(sender('actual',1,10)),/panel-/);
  opts.set(1,option);
  await assert.rejects(scope.verify(sender('forged',1,10)),/panel-/);
  await assert.rejects(scope.verify(sender('actual',1,10,{tab:{id:2,windowId:10}})),/panel-/);
  expected.windowId=20;
  await assert.rejects(scope.verify(sender('actual',1,10)),/panel-/);
  expected.windowId=-1; expected.tabId=2;
  await assert.rejects(scope.verify(sender('actual',1,10)),/panel-/);
  expected.tabId='1';
  await assert.rejects(scope.verify(sender('actual',1,10)),/panel-owner/);
  expected.tabId=-1; expected.windowId=-2;
  await assert.rejects(scope.verify(sender('actual',1,10)),/panel-owner/);
  expected.windowId=-1; a.active=false;
  await assert.rejects(scope.verify(sender('actual',1,10)),/panel-/);
  a.active=true; a.windowId=20;
  await assert.rejects(scope.verify(sender('actual',1,10)),/panel-/);
});
test('an omitted sender document ID resolves only to the sole native pane at the scoped path', async () => {
  const {scope,docs,tabs,handlers}=fake(), a=tab(1,10), b=tab(2,20);
  const anonymous=(t,w,overrides={})=>sender(undefined,t,w,overrides);
  tabs.set(1,a); tabs.set(2,b); handlers.action(a); handlers.action(b);
  await assert.rejects(scope.verify(anonymous(1,10)),/panel-document/);
  docs.push(context('a',1,10),context('b',2,20));
  assert.equal((await scope.verify(anonymous(1,10))).documentId,'a');
  assert.equal((await scope.verify(anonymous(2,20))).documentId,'b');
  await assert.rejects(scope.verify(anonymous(1,10,{tab:{id:9,windowId:10}})),/panel-sender/);
  docs.push(context('duplicate',1,10));
  await assert.rejects(scope.verify(anonymous(1,10)),/panel-document/);
});
test('a worker restart restores the toolbar record; replaced documents and moved tabs do not reuse it', async () => {
  const {scope,init,docs,opts,tabs,handlers}=fake(), a=tab(1,10);
  tabs.set(1,a); docs.push(context('old',1,10)); handlers.action(a);
  const first=await scope.verify(sender('old',1,10));
  assert.equal((await scope.verify(sender('old',1,10))).binding,first.binding);
  docs[0]=context('new',1,10);
  const second=await scope.verify(sender('new',1,10));
  assert.notEqual(second.binding,first.binding,'an older session must not continue in a new document');
  const restarted=init();
  const restored=await restarted.verify(sender('new',1,10));
  assert.equal(restored.documentId,'new');
  assert.equal((await restarted.verify(sender('new',1,10))).binding,restored.binding);
  a.windowId=20; handlers.detached(1);
  await assert.rejects(restarted.verify(sender('new',1,10)),/panel-tab/);
  a.windowId=10; opts.delete(1);
  await assert.rejects(init().verify(sender('new',1,10)),/panel-options/);
});
