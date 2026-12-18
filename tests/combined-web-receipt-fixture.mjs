// CI only. Install on an isolated Playwright browser context with serviceWorkers:'block'.
// All requests are fulfilled from memory or blocked. Never put this file in an extension ZIP.
export const receiptSites = ['http://combo-a.csvbroin.invalid', 'https://combo-b.csvbroin.invalid'];
export const receiptCases = ['SAMPLE-001', 'SAMPLE-002', 'SAMPLE-003'];
export const receiptPath = '/fictional-demo';
const form = `<!doctype html><html lang="ja"><meta charset="utf-8"><link rel="icon" href="data:,">
<title>架空受付</title><style>#key,#receipt,#final,#echo{display:inline-block;min-width:5em;min-height:1.5em} #deep{position:absolute;top:150vh}</style><form id="practice" action="/mock-accept" method="post"><label>依頼番号<input id="case"></label><label>試行キー<input id="attempt" name="attempt"></label>
<button id="next" type="button">詳細を表示</button><output id="details"></output>
<button id="submit" type="submit">架空登録</button></form>
<div id="deep">スクロール対象</div><section id="result"><span id="final"></span><span id="key"></span><span id="receipt"></span><span id="echo"></span></section>
<script>
  const el = id => document.getElementById(id);
  el('next').onclick = () => { el('details').textContent = '詳細'; };
  el('practice').onsubmit = async ev => { ev.preventDefault();
    const response = await fetch('/mock-accept', {method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({rowKey:el('case').value,attempt:el('attempt').value})});
    if (!response.ok) return;
    const res = await response.json();
    el('final').textContent = '受付確定'; el('key').textContent = res.rowKey; el('receipt').textContent = res.receiptId; el('case').value=''; el('attempt').value=''; el('echo').textContent=res.attempt;
  };
</script></html>`;

export function createReceiptFixture() {
  const accepted = new Map(); let attempts = 0, duplicates = 0, blocked = 0;
  const routeRequest = async route => {
    const req = route.request(), url = new URL(req.url());
    const deny = () => { ++blocked; return route.abort('blockedbyclient'); };
    if (!receiptSites.includes(url.origin) || url.search || url.hash) return deny();
    if (url.pathname === receiptPath && req.method() === 'GET' && req.isNavigationRequest()) {
      return route.fulfill({status:200, contentType:'text/html; charset=utf-8', body:form});
    }
    if (url.pathname !== '/mock-accept' || req.method() !== 'POST' ||
        req.frame().url() !== url.origin + receiptPath || req.frame().parentFrame() ||
        req.resourceType() !== 'fetch') return deny();
    let data; try { data = JSON.parse(req.postData()); } catch { return deny(); }
    if (!data || Object.keys(data).length !== 2 || !receiptCases.includes(data.rowKey) || !/^[a-f0-9]{32}$/.test(data.attempt)) return deny();
    ++attempts;
    const key = url.origin + ':' + data.rowKey;
    if (accepted.has(key)) { ++duplicates; return route.fulfill({status:409, json:{code:'DUPLICATE'}}); }
    const receiptId = 'R-' + (accepted.size + 1);
    accepted.set(key, receiptId);
    return route.fulfill({status:200, json:{rowKey:data.rowKey,receiptId,attempt:data.attempt}});
  };
  return Object.freeze({routeRequest,counts:() => ({attempts, accepted:accepted.size, duplicates, blocked})});
}
export async function installReceiptFixture(context) {
  const f=createReceiptFixture();
  await context.routeWebSocket('**/*', ws => ws.close());
  await context.route('**/*', f.routeRequest);
  return f;
}

// Smoke for the TEST fixture itself, not a substitute for the extension-through-panel test.
// Caller provides a fresh browser context for CI; no real page or accepted record outside this mock.
export async function verifyReceiptFixture(context, assert) {
  const f=await installReceiptFixture(context);
  for(const host of receiptSites) {
    const page=await context.newPage();
    await page.goto(host+receiptPath);
    await page.locator('#case').fill(receiptCases[0]); await page.locator('#attempt').fill('0'.repeat(32));
    await page.locator('#next').click();
    assert.equal(await page.locator('#details').textContent(),'詳細');
    const send=async () => {
      const response=page.waitForResponse(r=>r.url()===host+'/mock-accept');
      await page.locator('#submit').click(); return (await response).status();
    };
    assert.equal(await send(),200);
    await page.waitForFunction(()=>document.querySelector('#final').textContent==='受付確定');
    assert.equal(await page.locator('#key').textContent(),receiptCases[0]);
    const id=await page.locator('#receipt').textContent(); assert.match(id,/^R-[12]$/);
    // Reload clears the visible result but not the fixture's per-host record ledger.
    await page.reload(); await page.locator('#case').fill(receiptCases[0]); await page.locator('#attempt').fill('1'.repeat(32));
    assert.equal(await send(),409); assert.equal(await page.locator('#receipt').textContent(),'');
    await page.close();
  }
  assert.deepEqual(f.counts(),{attempts:4,accepted:2,duplicates:2,blocked:0});
}
