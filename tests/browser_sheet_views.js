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
      const first = await panAndZoom(-200);
      await p.locator('[data-node=link] [data-node-sheet=detail]').click();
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
    assert.deepEqual(errors, []);
    console.log('PASS document isolation, delete, undo and changed tab index');
  } finally {
    await browser.close();
    if (profile) fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
