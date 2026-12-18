import assert from 'node:assert/strict';

// Chrome dispatches its own toolbar event for this CDP command. Used only
// by disposable browser CI against the two intercepted fictional hosts:
// https://developer.chrome.com/blog/debug-extensions-puppeteer-devtools-agents
export async function verifyCombinedToolbarScope({context,viewer,until,sites}) {
  const infos = () => viewer.evaluate(async () =>
    (await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})).map(c=>c.documentUrl));
  const urlA=sites[0]+'/toolbar-a', urlB=sites[1]+'/toolbar-b', urlC=sites[0]+'/toolbar-c';
  const pages=[];
  const a=await context.newPage(); pages.push(a); await a.goto(urlA);
  const secondWindowId=await viewer.evaluate(async url=>(await chrome.windows.create({url,type:'normal'})).id,urlB);
  const b=await until(()=>context.pages().find(page=>page.url()===urlB),'fictional secondary window did not open'); pages.push(b);
  const realTab = page => toolbarTab(viewer,page);
  const open = page => openCombinedToolbar({context,viewer,page,until});
  const side = (url,command) => viewer.evaluate(({url,command})=>{
    const views=chrome.extension.getViews().filter(v=>v!==window&&v.location.href===url);
    if(views.length!==1 || views[0].document.readyState!=='complete') return null;
    const d=views[0].document;
    const root=d.querySelector('[data-workflow-root]');
    const click = el=>{if(!el||el.disabled)throw Error('scoped UI unavailable');el.click();};
    if(command==='start') {
      click(d.getElementById('webTab'));
      click([...root.querySelectorAll('button')].find(el=>el.textContent==='＋手順を追加'));
      click(root.querySelector('[data-workflow-kind="scroll"]'));
      click(root.querySelector('[data-workflow-pick]'));
    } else if(command==='stop') click(d.getElementById('webCancel'));
    return root.querySelector('[data-workflow-pick-status]')?.textContent??d.getElementById('webStatus').textContent;
  },{url,command});
  const overlay = page=>page.evaluate(()=>[...document.documentElement.children].some(node=>node.style?.cursor==='crosshair'));
  const effects = page=>page.evaluate(()=>window.comboEvents);
  try {
    const entryA=await open(a);
    const entryB=await open(b);
    assert.equal(entryB.tab.windowId,secondWindowId);
    assert.notEqual(entryA.tab.windowId,entryB.tab.windowId);
    assert.notEqual(entryA.url,entryB.url);
    assert((await infos()).includes(entryA.url),'both native panels must coexist');
    await until(async()=>await side(entryB.url,'read')!==null,'scoped pane B not ready');
    await side(entryB.url,'start');
    try {
      await until(async()=>Boolean((await side(entryB.url,'read'))?.includes('青い枠'))&&await overlay(b),'toolbar scope B did not bind');
    } catch (err) {
      throw Error(err.message+': '+(await side(entryB.url,'read')));
    }
    assert.equal(await overlay(a),false,'selection must not be armed in the other window');
    const bounds=await b.locator('#item').boundingBox();
    assert(bounds);
    await b.mouse.click(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
    await until(async()=>Boolean((await side(entryB.url,'read'))?.includes('対象を選びました')),'native selection did not finish');
    assert.deepEqual(await effects(b),[]);
    assert.deepEqual(await effects(a),[]);
    await side(entryB.url,'stop');

    // A regular extension tab can copy the exact scoped URL but is not the
    // recorded native document. Verify rejection without browser effects.
    const clone=await context.newPage();pages.push(clone);await clone.goto(entryB.url);
    await b.bringToFront();
    const forged=await clone.evaluate(()=>new Promise((done,reject)=>{
      const port=chrome.runtime.connect({name:'combo-web-panel'});
      const timer=setTimeout(()=>{port.disconnect();reject(Error('forged page did not terminate'));},4000);
      port.onMessage.addListener(msg=>{
        if(msg.kind==='bound') {clearTimeout(timer);done('bound');port.disconnect();}
        if(msg.kind==='end'){clearTimeout(timer);done(msg.code);port.disconnect();}
      });
      port.onDisconnect.addListener(()=>{clearTimeout(timer);done('disconnected');});
      port.postMessage({action:'bind',hint:null,column:'1',role:'scroll',mark:1});
    }));
    assert.match(forged,/^panel-(?:sender|document)$/,'a same-path non-native extension tab must not bind');
    assert.equal(await overlay(b),false);
    await clone.close();

    // After changing tabs in a window with an armed pane, the selection stays with
    // the old tab and never moves into the new one, which needs its own toolbar action.
    await a.bringToFront();
    await until(async()=>await side(entryA.url,'read')!==null,'scoped pane A not ready');
    await side(entryA.url,'start');
    await until(()=>overlay(a),'toolbar scope A did not bind');
    await viewer.evaluate(({windowId,url})=>chrome.tabs.create({windowId,url,active:true}),{windowId:entryA.tab.windowId,url:urlC});
    const c=await until(()=>context.pages().find(page=>page.url()===urlC),'fictional same-window sibling did not open');
    pages.push(c); await c.bringToFront();
    assert.equal((await realTab(c)).windowId,entryA.tab.windowId);
    assert.equal(await overlay(a),true,'switching tabs must not end the selection');
    assert.equal(await overlay(c),false);
    const other=await c.locator('#item').boundingBox();
    await c.mouse.click(other.x+other.width/2,other.y+other.height/2);
    assert.match(await side(entryA.url,'read'),/青い枠/,'a click in another tab chose a target');
    assert((await effects(c)).every(([type])=>type==='click'),'the other tab was operated');
    const entryC=await open(c);
    assert.notEqual(entryC.url,entryA.url);
    assert.equal(await overlay(a),true);
    await side(entryA.url,'stop');
    await until(async()=>!await overlay(a),'the stop button did not release the page');
    console.log('COMBO_TOOLBAR_SCOPE_PASS: real toolbar event, separate windows and tabs, native document proof, no cross-tab operation');
  } finally {
    await Promise.all(pages.map(page=>page.close().catch(()=>{})));
  }
}
async function toolbarTab(viewer,page) {
  return viewer.evaluate(async url=>{
    const tabs=await chrome.tabs.query({url});
    if(tabs.length!==1) throw Error('expected one fictional tab');
    return {id:tabs[0].id, windowId:tabs[0].windowId, active:tabs[0].active};
  },page.url());
}

// An extension without site access cannot query tabs by URL. Tab IDs are shared
// across extensions, so a granted test viewer may locate the tab instead.
export async function openCombinedToolbar({context,viewer,page,until,locator=viewer}) {
  const browser=context.browser();
  const cdp=browser ? await browser.newBrowserCDPSession() : await context.newCDPSession(viewer);
  try {
    await page.bringToFront();
    const tab=await toolbarTab(locator,page);
    assert(tab.active, 'toolbar fixture must select the actual foreground tab');
    const extensionId=await viewer.evaluate(()=>chrome.runtime.id);
    const path='panel-tab.html?webTab='+tab.id+'&webWindow='+tab.windowId;
    const {targetInfos}=await cdp.send('Target.getTargets',{filter:[{type:'tab',exclude:false},{exclude:true}]});
    const matches=targetInfos.filter(t=>t.type==='tab' && t.url===page.url());
    assert.equal(matches.length,1,'CDP must identify the real tab target, not a page target');
    await cdp.send('Extensions.triggerAction',{id:extensionId,targetId:matches[0].targetId});
    const url='chrome-extension://'+extensionId+'/'+path;
    await until(async ()=>await viewer.evaluate(async expected=>
      (await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL'],documentUrls:[expected]})).length===1,url),
      'toolbar did not open the exact tab-scoped native path');
    const options=await viewer.evaluate(id=>chrome.sidePanel.getOptions({tabId:id}),tab.id);
    assert.equal(options.path,path, 'Chrome must report the exact tab option, never a global path');
    assert.equal(options.enabled,true);
    return {url,tab};
  } finally { await cdp.detach(); }
}

