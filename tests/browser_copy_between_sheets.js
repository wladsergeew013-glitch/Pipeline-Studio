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
    assert.match(await p.locator('#toast').textContent(), /Скопировано элементов: 2/);
    await p.locator('[data-footer-page="1"]').click();
    await p.keyboard.press('Control+v');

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
    assert.deepEqual(errors, []);
    console.log('PASS Cross-sheet copies, distinct IDs and block numbers, original link target, undo, HTML reopen and number visibility');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
