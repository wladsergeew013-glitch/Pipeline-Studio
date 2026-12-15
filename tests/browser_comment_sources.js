'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {playwright, launchOptions} = require('./browser_runtime');

(async () => {
  const browser = await playwright.chromium.launch(launchOptions);
  try {
    const p = await browser.newPage({viewport: {width: 1440, height: 900}});
    p.setDefaultTimeout(7500);
    const errors = [];
    p.on('pageerror', error => errors.push(error.message));
    await p.goto(pathToFileURL(path.resolve(__dirname, '../Pipeline-Studio.html')).href);
    await p.locator('#home-new').waitFor();
    await p.evaluate(async () => {
      const page = Studio.Core.createPage('Общий лист');
      const block = (id, type, title, x, y) => ({id, type, title, x, y, w: 190, h: 90, materials: []});
      page.nodes = [
        block('step', 'block', 'Согласовать заявку', 150, 210),
        block('comment', 'comment', 'Проверить срок\nУточнить у исполнителя', 440, 210),
        block('teaser', 'block', 'Про регламент', 150, 410)
      ];
      page.edges = [{id: 'comment-edge', source: 'step', target: 'comment', sourcePort: 'right', targetPort: 'left', dashed: true}];
      page.layoutOptions.autoSpace = false;
      await Studio.activateDocument({format: 'pipeline-studio', schemaVersion: 6, id: 'comment-sources',
        title: 'Источники', pages: [page], materials: [], viewState: {compact: false}});
    });
    const block = id => p.locator('#nodes [data-node="'+id+'"]');
    const snapshot = () => p.evaluate(() => Studio.Core.clone(Studio.state.project));
    const activate = (project, readOnly = false) => p.evaluate(({project, readOnly}) => Studio.activateDocument(project, {readOnly}), {project, readOnly});

    const curtain = p.locator('[data-tool=label] svg');
    const commentIcon = p.locator('[data-tool=comment] svg');
    assert.notEqual(await curtain.innerHTML(), await commentIcon.innerHTML());
    assert.match(await curtain.innerHTML(), /M3 4h18/);
    await block('teaser').locator('.node-body').click();
    await p.locator('#node-type').click();
    await p.locator('[data-block-kind=text]').click();
    await p.locator('#block-type-apply').click();
    assert.equal(await block('teaser').locator('.node-label').textContent(), 'Про регламент');
    assert.deepEqual(await block('teaser').evaluate(el => {
      const style = getComputedStyle(el);
      return [el.classList.contains('text'), style.backgroundColor, style.borderTopColor];
    }), [true, 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
    await p.locator('[data-tool=text]').click();
    await p.locator('#stage').click({position: {x: 810, y: 440}});
    assert.equal((await snapshot()).pages[0].nodes.at(-1).type, 'text');

    const bind = async () => {
      await block('comment').locator('.node-body').click({button: 'right'});
      await p.locator('#canvas-context [data-category=binding]').click();await p.locator('[data-context=bind-comment]').click();
      assert.equal(await p.locator('#comment-host').inputValue(), 'step');
      await p.locator('#comment-hide').check();
      await p.locator('#comment-bind').click();
    };
    await bind();
    assert.equal(await block('comment').count(), 0);
    assert.equal(await p.locator('#edges [data-edge=comment-edge]').count(), 0);
    const linked = await snapshot();
    assert.equal(linked.pages[0].edges[0].id, 'comment-edge');
    const [source] = linked.materials;
    assert.equal(source.kind, 'node');
    assert.equal(source.target.nodeId, 'comment');
    assert.deepEqual(linked.pages[0].nodes[0].materials, [source.id]);
    assert.ok(await p.evaluate(() => {
      const {Core, state} = Studio;
      const pg = state.project.pages[0], ids = new Set(['step']);
      const move = Core.prepareMove(pg, ids, 'step', state.display, {strict: true});
      const preview = Core.moveNodes(pg, ids, 12, 0, 'step', move).movement.display;
      return preview.nodes.every(n => n.id !== 'comment') && preview.edges.every(e => e.id !== 'comment-edge');
    }));
    const badge = () => block('step').locator('[data-material-action=preview][data-material-id="'+source.id+'"]');
    await badge().click();
    assert.equal(await p.locator('.comment-preview-text').textContent(), 'Проверить срок\nУточнить у исполнителя');
    await p.locator('#comment-edit-text').click();
    await p.locator('#text-edit').fill('Срок согласован');
    await p.locator('#text-save').click();
    assert.equal(await block('comment').count(), 0);
    assert.equal(await badge().getAttribute('title'), 'Срок согласован');

    const reopened = await p.evaluate(async () => Studio.parseDocumentText(await Studio.buildDocumentHTML(Studio.state.project)));
    await activate(reopened, true);
    assert.equal(await block('comment').count(), 0);
    await badge().click();
    assert.equal(await p.locator('.comment-preview-text').textContent(), 'Срок согласован');
    assert.equal(await p.locator('#comment-show-on-canvas, #comment-edit-text').count(), 0);
    await p.keyboard.press('Escape');

    await activate(reopened);
    await p.locator('[data-action=registry]').click();
    await p.locator('[data-registry-section=internal]').click();
    await p.locator('[data-registry-filter=format]').selectOption('comment');
    const row = p.locator('[data-registry-id="'+source.id+'"]');
    await row.getByRole('button', {name: 'Просмотреть комментарий'}).click();
    await p.locator('#comment-show-on-canvas').click();
    assert.equal(await block('comment').count(), 1);
    assert.ok(await p.locator('#edges [data-edge=comment-edge]').count());
    assert.equal(await badge().count(), 0);
    await bind();
    assert.deepEqual((await snapshot()).pages[0].nodes[0].materials, [source.id]);
    assert.equal((await snapshot()).materials.length, 1);

    await block('step').locator('.node-body').click({position: {x: 40, y: 12}});
    await p.keyboard.press('Delete');
    assert.equal(await block('step').count(), 0);
    assert.equal(await block('comment').count(), 1);
    assert.equal((await snapshot()).pages[0].nodes.find(n => n.id === 'comment').commentHost, undefined);
    await p.keyboard.press('Control+z');
    assert.equal(await block('comment').count(), 0);
    assert.equal(await badge().count(), 1);
    await badge().click();
    await p.locator('#comment-show-on-canvas').click();
    await p.keyboard.press('Delete');
    assert.equal((await snapshot()).materials.length, 0);
    assert.deepEqual(errors, []);
    console.log('PASS Text block type, curtain icon, comment binding, source preview, HTML reader, restore and deletion');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
