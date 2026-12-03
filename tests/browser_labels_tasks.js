'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { playwright, launchOptions } = require('./browser_runtime');

const makeNode = (id, x, y, extra = {}) => ({
  id, type: 'block', title: id, x, y, w: 154, h: 72, materials: [], relativeLock: false, ...extra
});
const project = {
  format: 'pipeline-studio',
  schemaVersion: 6,
  id: 'labels-tasks-test',
  title: 'Проверка кулис',
  materials: [],
  viewState: { compact: false, collapsed: { p: [], other: [] } },
  pages: [{
    id: 'p', title: 'Основной', groups: [], buses: [], drawings: [], layoutOptions: { autoSpace: false },
    nodes: [makeNode('Вызов', 120, 110), makeNode('Сделать', 120, 310), makeNode('Проверить', 395, 310),
      makeNode('junction', 334, 346, { type: 'text', title: '', junction: true, w: .02, h: .02 })],
    edges: [
      { id: 'feed', source: 'Сделать', target: 'junction', sourcePort: 'right', targetPort: 'left', arrow: false },
      { id: 'validate', source: 'junction', target: 'Проверить', sourcePort: 'right', targetPort: 'left', arrow: true }
    ]
  }]
};

(async () => {
  const browser = await playwright.chromium.launch(launchOptions);
  const p = await browser.newPage({ viewport: { width: 1500, height: 900 }, acceptDownloads: true });
  const errors = [];
  p.on('pageerror', error => errors.push(error.message));
  p.setDefaultTimeout(7500);
  const readinessTab = p.locator('[data-inspector-tab=readiness]');
  const frame = () => p.locator('#nodes .label-node');
  try {
    await p.goto(pathToFileURL(path.resolve(__dirname, '../Pipeline-Studio.html')).href);
    await p.locator('#home-new').waitFor();
    await p.evaluate(async doc => {
      await Studio.activateDocument(doc);
      Studio.state.view = { x: 65, y: 65, z: 1 };
      Studio.render();
    }, project);

    assert(await readinessTab.isHidden());
    assert(await p.locator('#tools [data-tool=label]').isVisible());
    await p.evaluate(() => Studio.action('project-feature-settings'));
    await p.locator('[data-project-feature=development]').check();
    await p.locator('#apply-project-features').click();
    assert(await readinessTab.isVisible());
    await p.locator('#tools [data-tool=label]').click();
    const stage = await p.locator('#stage').boundingBox();
    await p.mouse.click(stage.x + 660, stage.y + 250);
    await frame().waitFor();
    const labelId = await frame().getAttribute('data-node');
    await p.locator('#label-mode').selectOption('frame');
    await p.locator('#inspector [data-label-command=polygon]').click();
    const preview = p.locator('#label-polygon-preview');
    for (const [x, y] of [[11, 12], [180, 12], [195, 110], [11, 140]]) {
      await preview.click({ position: { x, y } });
    }
    await p.locator('#label-polygon-save').click();
    assert.equal(await p.locator('#frames .label-frame polygon').count(), 1);
    await p.locator('#inspector [data-label-command=members]').click();
    await p.locator('[data-label-member="Сделать"]').check();
    await p.locator('[data-label-member="Проверить"]').check();
    await p.locator('#label-members-save').click();

    await frame().locator('[data-label-command=fold]').click();
    assert.equal(await p.locator('#nodes [data-node="Сделать"]').count(), 0);
    assert.equal(await p.locator('#nodes [data-node=junction]').count(), 0);
    assert.equal(await p.locator('#nodes [data-node="Вызов"]').count(), 1);
    await frame().locator('[data-label-command=fold]').click();
    assert.equal(await p.locator('#nodes [data-node="Сделать"]').count(), 1);
    await p.locator('#label-mode').selectOption('hidden');
    assert.equal(await p.locator('#frames .label-frame').count(), 0);
    assert(await frame().locator('.label-invisible-handle').isVisible());

    await p.locator('[data-inspector-tab=properties]').click();
    await p.locator('#nodes [data-node="Вызов"] .node-label').dblclick();
    await p.locator('#text-edit').selectText();
    await p.locator('#text-link').click();
    await p.locator('#block-link-kind').selectOption('label');
    await p.locator('#block-link-add').click();
    await p.locator('#text-save').click();
    await p.locator('#nodes [data-node="Вызов"] [data-open-material]').click();
    await p.locator('#label-scope-exit').waitFor();
    assert.equal(await p.locator('#nodes [data-node="Вызов"]').count(), 0);
    assert.equal(await p.locator('#nodes [data-node="Сделать"]').count(), 1);
    assert.equal(await p.locator('#nodes [data-node=junction]').count(), 1);
    assert.deepEqual(await p.evaluate(() => Studio.state.display.edges.map(edge => edge.id).sort()), ['feed', 'validate']);
    await p.keyboard.press('Escape');
    assert.equal(await p.locator('#nodes [data-node="Вызов"]').count(), 1);

    await p.locator('#nodes [data-node="Сделать"] .node-label').click({ button: 'right' });
    await p.locator('[data-context="edit-development-task"]').click();
    await p.locator('#development-title').fill('Сделать форму');
    await p.locator('#development-criteria').fill('Принимает описание\nВалидирует поля');
    await p.locator('[data-development-check="0"]').check();
    await p.locator('#development-apply').click();
    const status = p.locator('#nodes [data-node="Сделать"] .task-status-chip');
    assert.equal(await status.innerText(), 'Запланировано');
    const badge = await status.boundingBox();
    const x = badge.x + badge.width / 2, y = badge.y + badge.height / 2;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x + 25, y + 34, { steps: 6 });
    await p.mouse.up();
    assert(await p.evaluate(() => {
      const node = Studio.state.project.pages[0].nodes.find(n => n.id === 'Сделать');
      return node.x === 120 && node.y === 310 && node.nodeControls.task.x === 25 && node.nodeControls.task.y === 34;
    }));

    await p.evaluate(() => Studio.action('development-tasks'));
    await p.locator('[data-development-state="0"]').selectOption('done');
    assert.equal(await p.locator('#development-summary').innerText(), 'Готово 1 из 1');
    const jsonPromise = p.waitForEvent('download');
    await p.locator('#development-json').click();
    const result = JSON.parse(await fs.readFile(await (await jsonPromise).path(), 'utf8'));
    assert.equal(result.tasks[0].nodeId, 'Сделать');
    assert.equal(result.tasks[0].state, 'done');
    assert.equal(result.tasks[0].checklist[0].done, true);
    const csvPromise = p.waitForEvent('download');
    await p.locator('#development-csv').click();
    const csv = await fs.readFile(await (await csvPromise).path(), 'utf8');
    assert(csv.includes('Сделать форму;Готово;') && csv.includes('[x] Принимает описание'));
    await p.locator('[data-development-jump="0"]').click();
    assert.equal(await p.evaluate(() => Studio.state.selected.has('Сделать')), true);

    await p.evaluate(id => Studio.focusNode(id), labelId);
    await readinessTab.click();
    assert((await p.locator('#inspector').innerText()).includes('Готово задач 1 из 1'));
    await p.locator('[data-readiness-index="1"]').check();
    assert((await p.locator('#inspector').innerText()).includes('Выполнено критериев 2 из 2'));
    const snapshot = await p.evaluate(async () => Studio.parseDocumentText(await Studio.buildDocumentHTML(Studio.state.project)));
    assert.equal(snapshot.settings.features.development, true);
    assert.equal(snapshot.pages[0].nodes.find(n => n.id === labelId).labelMode, 'hidden');
    assert.equal(snapshot.pages[0].nodes.find(n => n.id === 'Сделать').task.state, 'done');
    assert.deepEqual(errors, []);
    console.log('PASS Label insertion, polygon and membership, internal scope, opt-in readiness and task exports');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
