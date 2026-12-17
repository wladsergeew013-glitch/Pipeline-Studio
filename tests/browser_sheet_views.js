'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { playwright, launchOptions, launchTestDesktop } = require('./browser_runtime');

(async () => {
  const desktop = process.argv.includes('--desktop');
  const profile = desktop && fs.mkdtempSync(path.join(os.tmpdir(), 'ps-sheet-views-'));
  const browser = desktop ? await launchTestDesktop(profile) : await playwright.chromium.launch(launchOptions);
  try {
    const p = desktop ? await browser.firstWindow() : await browser.newPage();
    const errors = [];
    p.setDefaultTimeout(7500);
    p.on('pageerror', err => errors.push(err.message));
    await p.setViewportSize({ width: 1440, height: 900 });
    if (!desktop) await p.goto(pathToFileURL(path.resolve(__dirname, '../Pipeline-Studio.html')).href);
    await p.waitForSelector('#home-new');
    const open = readOnly => p.evaluate(async readOnly => {
      const sheet = id => ({ ...Studio.Core.createPage(id), id });
      const block = (id, x, y) => ({ id, title: id, type: 'block', x, y, w: 160, h: 84, materials: [] });
      const a = sheet('overview'), b = sheet('detail');
      a.nodes = [{ ...block('link', 120, 110), processPage: b.id }];
      b.nodes = [block('start', 100, 100), block('end', 4500, 3600)];
      const link = { id: 'to-first', kind: 'page', title: 'Обзор', target: { pageId: a.id } };
      await Studio.activateDocument({ id: 'sheets', format: 'pipeline-studio', title: 'Пример', schemaVersion: 6,
        pages: [a, b, sheet('empty')], materials: [link], viewState: { compact: false } },
        { name: 'Sheets.html', readOnly });
    }, readOnly);
    const view = () => p.evaluate(() => ({
      sheet: Studio.state.project.pages[Studio.state.pageIndex].id,
      ...Studio.state.view,
      transform: document.querySelector('#world').style.transform,
      zoom: document.querySelector('#zoom-label').textContent
    }));
    const tab = n => p.locator('[data-footer-page="' + n + '"]');
    const list = async n => {
      await p.locator('.canvas-pages [data-action=pages]').click();
      await p.locator('[data-switch-page="' + n + '"]').click();
    };
    async function panAndZoom(delta) {
      const { x, y } = await p.locator('#stage').boundingBox();
      const start = await view();
      await p.mouse.move(x + 420, y + 320);
      await p.mouse.down({ button: 'middle' });
      await p.mouse.move(x + 475, y + 286, { steps: 4 });
      await p.mouse.up({ button: 'middle' });
      const moved = await view();
      assert.notEqual(moved.x, start.x);
      assert.notEqual(moved.y, start.y);
      await p.mouse.wheel(0, delta);
      await p.waitForFunction(z => Studio.state.view.z !== z, start.z);
      return view();
    }

    for (const reader of [false, true]) {
      await open(reader);
      assert.equal(await tab(0).getAttribute('draggable'),String(!reader));
      const link = p.locator('[data-node=link] [data-node-sheet=detail]');
      assert(await link.evaluate(button=>{
        const node=button.closest('[data-node]').getBoundingClientRect(),icon=button.getBoundingClientRect();
        return icon.top>=node.top && icon.right<=node.right && icon.right>node.right-icon.width && icon.top<node.top+icon.height;
      }),'Sheet link is anchored inside the upper right corner');
      const action = 'Перейти на лист «detail»';
      assert.equal(await link.getAttribute('aria-label'), action);
      const title = await link.getAttribute('title');
      assert.equal(title.split('\n')[0], action);
      assert.equal(title.includes('положение значка'), !reader);
      assert.equal(await link.evaluate(el => getComputedStyle(el).cursor), 'pointer');
      assert.notEqual(await link.locator('svg').innerHTML(), await p.locator('.canvas-pages [data-action=pages] svg').first().innerHTML());
      if (!reader) {
        const {x,y,width,height} = await link.boundingBox();
        await p.mouse.move(x+width/2,y+height/2);
        await p.mouse.down();
        await p.mouse.move(x+width/2+40,y+height/2+20,{steps:5});
        await p.mouse.up();
        assert.equal((await view()).sheet,'overview','dragging the sheet icon must not follow the link');
        assert(Math.abs((await link.boundingBox()).x-x-40)<2);
        await link.click({button:'right'});
        await p.locator('[data-sheet-corner]').click();
        assert(Math.abs((await link.boundingBox()).x-x)<2);
        await open(false); // Begin the navigation-only assertions with a clean history.
      }
      const first = await panAndZoom(-200);
      await link.click();
      const fitted = await view();
      assert.equal(fitted.sheet, 'detail');
      assert(fitted.z < .25, 'fit the large sheet on first visit');
      const detail = await panAndZoom(-800);
      await p.locator('#inspection-back').click();
      assert.deepEqual(await view(), first, 'return to the exact source view after inspecting a linked sheet');
      assert.equal(await p.locator('#inspection-command').isVisible(), false);
      await p.locator('[data-node=link] [data-node-sheet=detail]').click();
      assert.deepEqual(await view(), detail);
      await p.locator('#inspection-close').click();
      await list(0);
      assert.deepEqual(await view(), first);
      await tab(1).click();
      assert.deepEqual(await view(), detail);
      await tab(2).click();
      assert.equal((await view()).z, 1, 'blank sheet gets its own initial view');
      const blank = await panAndZoom(250);
      await p.evaluate(() => Studio.openMaterial('to-first'));
      assert.deepEqual(await view(), first);
      await p.locator('[data-node=link] [data-node-sheet=detail]').click();
      assert.deepEqual(await view(), detail);
      await p.locator('#inspection-back').click();
      assert.deepEqual(await view(), first);
      await p.locator('#inspection-back').click();
      assert.deepEqual(await view(), blank);
      assert.equal(await p.locator('#inspection-command').isVisible(), false);
      await list(2);
      assert.deepEqual(await view(), blank);
      await p.evaluate(() => Studio.jumpToNode({ pageId: 'detail', nodeId: 'end' }));
      assert(await p.locator('#nodes [data-node=end]').evaluate(el => {
        const node = el.getBoundingClientRect(), stage = document.querySelector('#stage').getBoundingClientRect();
        return Math.abs(node.x + node.width / 2 - stage.x - stage.width / 2) < 3 &&
          Math.abs(node.y + node.height / 2 - stage.y - stage.height / 2) < 3;
      }));
      const focused = await view();
      await tab(2).click();
      assert.deepEqual(await view(), blank);
      await tab(1).click();
      assert.deepEqual(await view(), focused);
      assert.deepEqual(await p.evaluate(() => [Studio.state.fileDirty, Studio.state.history.length]), [false, 0]);
      console.log('PASS pan, zoom, tabs, links, list, blank sheet and targeted jump in ' + (reader ? 'reader' : 'editor'));
    }
    await open(false);
    const first = await panAndZoom(-150);
    const order=()=>p.evaluate(()=>Studio.state.project.pages.map(pg=>pg.id));
    await tab(0).dragTo(tab(2));
    assert.deepEqual(await order(),['detail','empty','overview']);
    assert.deepEqual(await view(),first);
    await tab(0).click({button:'right'});
    await p.locator('[data-move-footer="1"]').click();
    assert.deepEqual(await order(),['empty','detail','overview']);
    await p.locator('.canvas-pages [data-action=pages]').click();
    await p.locator('[data-move-sheet="2"][data-delta="-1"]').click();
    await p.keyboard.press('Escape');
    assert.deepEqual(await order(),['empty','overview','detail']);
    assert.deepEqual(await view(),first);
    const saved=await p.evaluate(async()=>Studio.parseDocumentText(await Studio.buildDocumentHTML(await Studio.portableProject())));
    assert.deepEqual(saved.pages.map(pg=>pg.id),await order());
    assert.equal(saved.pages[saved.viewState.page].nodes[0].processPage,'detail');
    for(let i=0;i<3;i++)await p.keyboard.press('Control+z');
    assert.deepEqual(await order(),['overview','detail','empty']);
    assert.deepEqual(await view(),first);
    console.log('PASS reorder by dragging, tab menu, list, preservation of active view, links, export and undo');
    await tab(1).click();
    assert((await view()).z < .25, 'another document with the same IDs gets fresh views');
    const detail = await panAndZoom(-450);
    await tab(1).click({ button: 'right' });
    await p.locator('[data-delete-footer]').click();
    await p.locator('#delete-sheet-confirm').click();
    assert.equal((await view()).sheet, 'empty');
    await p.keyboard.press('Control+z');
    assert.deepEqual(await view(), detail);
    await tab(0).click();
    assert.deepEqual(await view(), first);
    await tab(0).click({ button: 'right' });
    await p.locator('[data-delete-footer]').click();
    await p.locator('#delete-sheet-confirm').click();
    assert.deepEqual(await view(), detail, 'deleting a preceding sheet preserves the view by ID');
    for (const [tool,cursor] of [['pan','grab'],['pen','crosshair']]) {
      await p.evaluate(tool=>Studio.setTool(tool),tool);
      await p.keyboard.press('Escape');
      assert.deepEqual(await p.evaluate(()=>[Studio.state.tool,document.querySelector('#stage').style.cursor]),[tool,cursor]);
    }
    await p.evaluate(()=>{
      Studio.setTool('select');
      for(let i=0;i<8;i++)Studio.state.project.pages.push(Studio.Core.createPage('Длинный лист '+i));
      Studio.render();
    });
    for (const zoom of [80,100,120,130]) {
      await p.evaluate(zoom=>{setUIScale(zoom);Studio.render();},zoom);
      const aligned = await p.locator('.canvas-pages').evaluate(nav=>{
        const tabs=nav.querySelector('#canvas-page-tabs');
        if(tabs.clientHeight===tabs.offsetHeight)tabs.style.paddingBottom='10px';
        const y=[...nav.querySelectorAll('button')].map(b=>b.getBoundingClientRect().top);
        return tabs.scrollWidth>tabs.clientWidth && Math.max(...y)-Math.min(...y)<1;
      });
      assert(aligned,'sheet strip aligned at '+zoom+'%');
      await p.locator('[data-footer-page]').last().evaluate(btn=>btn.click());
      assert(await p.locator('#canvas-page-tabs').evaluate(tabs=>
        tabs.querySelector('[aria-current]').getBoundingClientRect().right<=tabs.getBoundingClientRect().right+1));
      await tab(0).evaluate(btn=>btn.click());
    }
    assert.deepEqual(errors, []);
    console.log('PASS document isolation, delete, undo and changed tab index');
  } finally {
    await browser.close();
    if (profile) fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
