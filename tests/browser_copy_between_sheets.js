'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { playwright, launchOptions } = require('./browser_runtime');

(async () => {
  const browser = await playwright.chromium.launch(launchOptions);
  const p = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  p.on('pageerror', error => errors.push(error.message));
  p.setDefaultTimeout(7500);
  try {
    await p.goto(pathToFileURL(path.resolve(__dirname, '../Pipeline-Studio.html')).href);
    await p.locator('#home-new').waitFor();
    await p.evaluate(async () => {
      const { Core: C, state: S } = Studio;
      const source = C.createPage('Исходный лист');
      const target = C.createPage('Другой лист');
      const node = (id, x, extra = {}) => ({ id, type: 'block', title: id, x, y: 170, w: 165, h: 78, materials: [], ...extra });
      source.nodes = [node('request', 120, { relativeExcluded: ['review'], processPage: target.id }), node('review', 430), node('other', 710)];
      const edge = (id, source, target) => ({ id, source, target, sourcePort: 'right', targetPort: 'left', arrow: true });
      source.edges = [edge('sequence', 'request', 'review'), edge('outside', 'review', 'other')];
      target.nodes = [node('reference', 120, { html: '<a href="#material" data-open-material="original">reference</a>' })];
      const material = { id: 'original', kind: 'node', title: 'Оригинал', target: { pageId: source.id, nodeId: 'request' }, version: 1 };
      source.layoutOptions.autoSpace = target.layoutOptions.autoSpace = false;
      await Studio.activateDocument({ id: 'copy-test', title: 'Копирование', schemaVersion: 6, format: 'pipeline-studio',
        pages: [source, target], materials: [material], viewState: { compact: false } });
      S.view = { x: 65, y: 65, z: 1 };
      Studio.render();
    });

    assert.equal(await p.locator('#nodes [data-node=request] [data-block-number]').textContent(), '№1');
    await p.locator('#nodes [data-node=request] .node-label').click();
    await p.locator('#nodes [data-node=review] .node-label').click({ modifiers: ['Shift'] });
    await p.keyboard.press('Control+c');
    assert.match(await p.locator('#paste-command').textContent(), /Скопировано · 2/);
    await p.locator('[data-footer-page="1"]').click();
    await p.keyboard.press('Control+v');
    await p.locator('#paste-preview').waitFor();
    assert.equal(await p.locator('#paste-preview .paste-shape').count(),2);
    assert.equal(await p.evaluate(()=>Studio.state.project.pages[1].nodes.length),1);
    await p.keyboard.press('Enter');

    const snapshot = () => p.evaluate(() => ({
      source: Studio.state.project.pages[0],
      target: Studio.state.project.pages[1],
      selection: [...Studio.state.selected]
    }));
    const pasted = await snapshot();
    const copy = pasted.target.nodes.find(n => n.title === 'request');
    const review = pasted.target.nodes.find(n => n.title === 'review');
    assert.equal(pasted.source.nodes.length, 3);
    assert.equal(pasted.source.edges.length, 2);
    assert.deepEqual(pasted.selection, [copy.id, review.id]);
    assert.notEqual(copy.id, 'request');
    assert.notEqual(review.id, 'review');
    assert.deepEqual(pasted.source.nodes.map(n => n.blockNumber), [1, 2, 3]);
    assert.deepEqual(pasted.target.nodes.map(n => n.blockNumber), [1, 2, 3]);
    assert.deepEqual(copy.relativeExcluded, [review.id]);
    assert.equal(pasted.target.edges.length, 1);
    assert.notEqual(pasted.target.edges[0].id, 'sequence');
    assert.equal(pasted.target.edges[0].source, copy.id);
    assert.equal(pasted.target.edges[0].target, review.id);

    await p.keyboard.press('Control+z');
    assert.deepEqual((await snapshot()).target.nodes.map(n => n.id), ['reference']);
    await p.keyboard.press('Control+Shift+z');
    assert.deepEqual((await snapshot()).target.nodes.map(n => n.id), ['reference', copy.id, review.id]);
    assert.deepEqual((await snapshot()).target.nodes.map(n => n.blockNumber), [1, 2, 3]);
    await p.evaluate(() => Studio.fit());
    await p.locator('#nodes [data-node=reference] .node-body').click({ position: { x: 12, y: 12 } });
    const identity = p.locator('[data-section$=":element-identity"]');
    assert.equal(await identity.locator('[data-identity=number]').textContent(), '1');
    assert.equal(await identity.locator('[data-identity=element]').textContent(), 'reference');
    assert.equal(await identity.locator('[data-identity=target]').textContent(), 'request');
    assert.equal(await identity.locator('[data-identity=sheet]').textContent(), pasted.target.id);
    await p.locator('#nodes [data-node=reference] a').click();
    assert.equal(await p.locator('[data-footer-page][aria-current=page]').textContent(), 'Исходный лист');
    assert.deepEqual((await snapshot()).selection, ['request']);

    await p.locator('#nodes [data-node=review] .node-label').click({ button: 'right' });
    await p.locator('[data-context=copy-selection]').click();
    await p.locator('[data-footer-page="1"]').click();
    await p.locator('#stage').click({ button: 'right', position: { x: 240, y: 570 } });
    await p.locator('[data-context=paste-selection]').click();
    await p.locator('#paste-preview').waitFor();
    assert.equal((await snapshot()).target.nodes.length,3);
    await p.keyboard.press('Enter');
    const afterMenu = await snapshot();
    assert.equal(afterMenu.target.nodes.length, 4);
    assert.equal(afterMenu.target.edges.length, 1);
    assert.notEqual(afterMenu.selection[0], review.id);
    assert.equal(afterMenu.target.nodes.at(-1).title, 'review');
    assert.equal(afterMenu.target.nodes.at(-1).blockNumber, 4);

    await p.evaluate(async () => {
      const html = await Studio.buildDocumentHTML(Studio.state.project);
      await Studio.activateDocument(Studio.parseDocumentText(html));
    });
    assert.deepEqual((await snapshot()).target.nodes.map(n => n.id), afterMenu.target.nodes.map(n => n.id));
    assert.deepEqual((await snapshot()).target.edges.map(e => e.id), afterMenu.target.edges.map(e => e.id));
    assert.deepEqual((await snapshot()).target.nodes.map(n => n.blockNumber), [1, 2, 3, 4]);

    await p.locator('[data-action=search-dialog]').click();
    await p.locator('#quick-search').fill('№ 1');
    const numberResult = p.locator('#search-results [data-result-node]');
    assert.deepEqual(await numberResult.locator('small').allTextContents(), ['№1 · Исходный лист', '№1 · Другой лист']);
    await p.locator('#quick-search').fill('№ 4');
    assert.equal(await numberResult.count(), 1);
    await numberResult.click();
    assert.deepEqual((await snapshot()).selection, afterMenu.selection);
    await p.keyboard.press('Delete');
    assert.deepEqual((await snapshot()).target.nodes.map(n => n.blockNumber), [1, 2, 3]);
    await p.locator('[data-action=search-dialog]').click();
    await p.locator('#quick-search').fill('№1');
    await p.locator('#search-results [data-result-node=reference]').click();
    await p.keyboard.press('Control+d');
    assert.deepEqual((await snapshot()).target.nodes.map(n => n.blockNumber), [1, 2, 3, 5]);
    assert.deepEqual((await snapshot()).source.nodes.map(n => n.blockNumber), [1, 2, 3]);

    await p.locator('[data-action=visibility-menu]').click();
    const visibility = p.getByLabel('Номера блоков');
    await visibility.uncheck();
    assert.equal(await p.locator('#nodes [data-block-number]').count(), 0);
    await visibility.check();
    assert.equal(await p.locator('#nodes [data-block-number]').count(), 4);
    await p.keyboard.press('Escape');
    const strip = p.locator('.canvas-pages');
    const tab = index => p.locator('[data-footer-page="' + index + '"]');
    const current = () => p.locator('[data-footer-page][aria-current=page]').innerText();
    const actions = () => p.locator('#dock button[data-action]').evaluateAll(items => items.map(b => b.dataset.action));
    const allActions = await actions();
    const more = p.locator('#view-more');
    for (const [width, scale] of [[1900, 100], [1440, 120], [900, 100], [780, 130], [520, 130]]) {
      await p.setViewportSize({ width, height: 900 });
      await p.evaluate(scale => {
        const root = document.documentElement;
        root.style.setProperty('--ui-scale', scale / 100);
        root.toggleAttribute('data-scaled-ui', scale !== 100);
      }, scale);
      for (let i = 0; i < 2; i++) {
        await p.locator('#inspector-toggle').click();
        // Allow the footer ResizeObserver to repack commands before checking the bar.
        await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        await p.waitForFunction(() => {
          const box = s => document.querySelector(s).getBoundingClientRect();
          const canvas = box('#stage'), sheets = box('.canvas-pages'), view = box('.canvas-view-controls');
          const inspector = box('#right-panel');
          const buttons = [...document.querySelectorAll('.canvas-view-controls button:not([hidden])')];
          const aligned = buttons.every(el => {
            const b = el.getBoundingClientRect();
            return Math.abs(b.top + b.height / 2 - (view.top + view.height / 2)) < 1 &&
              b.left >= view.left && b.right <= view.right;
          });
          return Math.abs(sheets.left + sheets.width / 2 - (canvas.left + canvas.width / 2)) < 1 &&
            Math.abs(sheets.bottom - view.bottom) < 1 && canvas.bottom - view.bottom < 10 &&
            canvas.right - view.right > 0 && canvas.right - view.right < 10 &&
            (!inspector.width || view.right <= inspector.left || view.top >= inspector.bottom) &&
            view.left > sheets.right && aligned;
        });
        const shown = await p.locator('#dock button[data-action]:visible').evaluateAll(items => items.map(b => b.dataset.action));
        assert.deepEqual(await actions(), allActions);
        assert.equal(await more.isVisible(), shown.length < allActions.length);
        if (width === 1900) assert.deepEqual(shown, allActions);
        if (width === 900 && i === 1) assert(await more.isVisible());
        if (await more.isVisible()) {
          await more.click();
          const menu = p.locator('#view-overflow-menu');
          const hidden = await menu.locator('[data-view-action]').evaluateAll(items => items.map(b => b.dataset.viewAction));
          assert.deepEqual(hidden, allActions.filter(name => !shown.includes(name)));
          assert((await menu.boundingBox()).y < (await more.boundingBox()).y);
          if (hidden.includes('visibility-menu')) {
            await menu.locator('[data-view-action="visibility-menu"]').click();
            assert(await p.locator('#visibility-status').isVisible());
            await p.keyboard.press('Escape');
          } else {
            await p.keyboard.press('Escape');
          }
          assert(await menu.isHidden());
        }
        await p.locator('#view-toggle').click();
        assert(await p.locator('#dock').isHidden());
        await p.locator('#view-toggle').click();
        assert(await p.locator('#dock').isVisible());
      }
    }
    console.log('PASS The entire sheets panel stays centred on the canvas, and one row plus More exposes every view command');
    await p.setViewportSize({ width: 1400, height: 900 });
    await p.evaluate(() => {
      document.documentElement.style.setProperty('--ui-scale', 1);
      document.documentElement.removeAttribute('data-scaled-ui');
    });
    await tab(0).click({ button: 'right' });
    await p.locator('[data-delete-footer]').click();
    assert.match(await p.locator('.modal-content').textContent(), /Исходный лист/);
    await p.keyboard.press('Escape');
    assert.equal(await current(), 'Другой лист');
    assert.equal(await strip.locator('[data-footer-page]').count(), 2);

    await strip.locator('[data-action=pages]').click();
    await p.locator('[data-delete-sheet]').first().click();
    await p.locator('#delete-sheet-confirm').click();
    assert.equal(await current(), 'Другой лист');
    assert.equal(await tab(1).count(), 0);
    const remaining = await p.evaluate(() => Studio.state.project);
    assert.equal(remaining.pages[0].id, pasted.target.id);
    assert.equal(remaining.materials.some(m => m.id === 'original'), false);
    assert.equal(remaining.pages[0].nodes[0].html, 'reference');
    await strip.locator('[data-action=pages]').click();
    assert(await p.locator('[data-delete-sheet]').isDisabled());
    await p.keyboard.press('Escape');
    await p.keyboard.press('Control+z');
    assert.equal(await current(), 'Другой лист');
    assert.equal((await snapshot()).source.nodes.length, 3);
    assert.match((await snapshot()).target.nodes[0].html, /data-open-material="original"/);
    await p.keyboard.press('Control+Shift+z');
    assert.equal(await tab(1).count(), 0);
    await p.keyboard.press('Control+z');

    await tab(1).click({ button: 'right' });
    await p.locator('[data-delete-footer]').click();
    await p.locator('#delete-sheet-confirm').click();
    assert.equal(await current(), 'Исходный лист');
    assert.equal((await snapshot()).source.nodes[0].processPage, undefined);
    await p.keyboard.press('Control+z');
    assert.equal(await current(), 'Другой лист');
    assert.equal((await snapshot()).source.nodes[0].processPage, pasted.target.id);
    await p.keyboard.press('Control+Shift+z');
    await p.evaluate(async () => {
      const html = await Studio.buildDocumentHTML(await Studio.portableProject());
      await Studio.activateDocument(Studio.parseDocumentText(html), { readOnly: true });
    });
    assert.equal(await current(), 'Исходный лист');
    assert.equal(await tab(1).count(), 0);
    await strip.locator('[data-action=pages]').click();
    assert.equal(await p.locator('[data-delete-sheet]').count(), 0);
    console.log('PASS Delete current and background sheets, undo and redo with links, guard the last sheet, reopen read-only');
    assert.deepEqual(errors, []);
    console.log('PASS Cross-sheet copies, distinct IDs and block numbers, original link target, undo, HTML reopen and number visibility');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
