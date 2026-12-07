'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {playwright, launchOptions} = require('./browser_runtime');

(async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-reader-'));
  const browser = await playwright.chromium.launch(launchOptions);
  try {
    const context = await browser.newContext({viewport: {width: 1440, height: 900}});
    const editor = await context.newPage();
    const errors = [];
    editor.on('pageerror', error => errors.push(error.message));
    await editor.goto(pathToFileURL(path.resolve(__dirname, '../Pipeline-Studio.html')).href);
    await editor.locator('#home-new').waitFor();
    await editor.evaluate(async () => {
      const sheet = Studio.Core.createPage('Общий лист');
      sheet.layoutOptions.autoSpace = false;
      sheet.nodes = [
        {id: 'first', type: 'block', title: 'Основной текст', x: 120, y: 180, w: 230, h: 140,
          bold: true, fontSize: 17, align: 'left', verticalAlign: 'top',
          textField: {x: .12, y: .12, w: .65, h: .28}, materials: ['checked'],
          textFields: [{id: 'caption', title: 'Подпись', rect: {x: .22, y: .45, w: .5, h: .24},
            align: 'right', verticalAlign: 'bottom', italic: true, fontSize: 19, color: '#342ed2'}],
          icons: [{x: 196, y: 10, w: 24, h: 24, src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'}]},
        {id: 'second', type: 'text', title: 'Второй блок', x: 410, y: 185, w: 160, h: 75, materials: []}
      ];
      sheet.edges = [{id: 'e', source: 'first', target: 'second', sourcePort: 'right', targetPort: 'left', label: 'Дальше'}];
      await Studio.activateDocument({format: 'pipeline-studio', schemaVersion: 6, id: 'reader-test',
        title: 'Проверка экспорта', pages: [sheet, Studio.Core.createPage('Второй лист')], materials: [
          {id: 'checked', title: 'Подтверждённый PDF', kind: 'pdf', path: 'report.pdf'},
          {id: 'mismatch', title: 'Текстовый источник', kind: 'pdf', path: 'notes.pdf'}
        ]});
    });
    const files = ['viewer.html', 'editable.html'].map(name => path.join(folder, name));
    const [download] = await Promise.all([
      editor.waitForEvent('download'), editor.evaluate(() => Studio.action('download-html'))
    ]);
    await download.saveAs(files[0]);
    const editableHTML = await editor.evaluate(() => Studio.buildDocumentHTML(Studio.state.project, {editableHTML: true}));
    await fs.writeFile(files[1], editableHTML);

    const viewer = await context.newPage();
    viewer.on('pageerror', error => errors.push(error.message));
    await viewer.goto(pathToFileURL(files[0]).href);
    const first = viewer.locator('#nodes [data-node=first]');
    await first.waitFor();
    assert.ok(await viewer.locator('#topbar-host').isHidden());
    assert.ok(await viewer.locator('#tools').isHidden());
    assert.ok(await viewer.locator('#connection-command').isHidden());
    assert.ok(await viewer.locator('#right-panel').isVisible());
    assert.ok(await viewer.locator('.canvas-pages').isVisible());
    assert.ok(await viewer.locator('#dock [data-action=registry]').isVisible());
    assert.match(await viewer.locator('.inspector-hints').innerText(), /Shift/);

    const fields = p => p.locator('#nodes [data-node=first]').evaluate(el => {
      const data = field => {
        const label = field.querySelector('.node-label,.attached-icon') || field;
        const css = getComputedStyle(label);
        return [field.style.cssText, label.textContent, css.fontSize, css.fontWeight, css.fontStyle,
          css.textAlign, css.color, label.getAttribute('src')];
      };
      return [...el.querySelectorAll('[data-block-field], [data-icon-index]')].map(data);
    });
    assert.deepEqual(await fields(viewer), await fields(editor));
    assert.equal(await first.locator('.attached-icon').evaluate(img => img.decode().then(() => img.naturalWidth)), 1);
    assert.ok(await first.locator('[data-material-id=checked]').first().isVisible());

    const state = () => viewer.evaluate(() => ({view: {...Studio.state.view},
      nodes: Studio.state.project.pages[0].nodes.map(n => [n.x, n.y]),
      selected: [...Studio.state.selected].sort()}));
    const drag = async (x, y, toX, toY) => {
      await viewer.mouse.move(x, y); await viewer.mouse.down();
      await viewer.mouse.move(toX, toY, {steps: 6}); await viewer.mouse.up();
    };
    const before = await state();
    let box = await first.boundingBox();
    await drag(box.x + 30, box.y + 24, box.x + 82, box.y + 56);
    const moved = await state();
    assert.deepEqual(moved.nodes, before.nodes);
    assert.deepEqual(moved.view, {...before.view, x: before.view.x + 52, y: before.view.y + 32});
    box = await first.boundingBox();
    await viewer.mouse.click(box.x + 30, box.y + 24);
    assert.deepEqual((await state()).selected, ['first']);
    assert.match(await viewer.locator('#inspector').innerText(), /Основной текст/);
    const second = await viewer.locator('#nodes [data-node=second]').boundingBox();
    await viewer.keyboard.down('Shift');
    await drag(box.x - 12, Math.min(box.y, second.y) - 12, second.x + second.width + 12,
      Math.max(box.y + box.height, second.y + second.height) + 12);
    await viewer.keyboard.up('Shift');
    assert.deepEqual((await state()).selected, ['first', 'second']);
    await viewer.keyboard.press('m');
    assert.deepEqual(await state(), {...moved, selected: ['first', 'second']});

    await viewer.evaluate(async () => {
      Studio.document.sessionFiles.set('mismatch', new File(['Ordinary text'], 'notes.pdf', {type: 'text/plain'}));
      Studio.document.sessionFiles.set('checked', new File(['%PDF-1.4\nFixture'], 'report.pdf'));
      await Studio.openMaterial('mismatch');
    });
    assert.equal(await viewer.locator('.modal iframe').count(), 0);
    assert.match(await viewer.locator('.modal .notice').innerText(), /нужен PDF-файл/);
    await viewer.keyboard.press('Escape');
    await viewer.evaluate(() => Studio.openMaterial('checked'));
    const frame = viewer.locator('.modal iframe');
    const frameURL = await frame.getAttribute('src');
    assert.match(frameURL, /^blob:/);
    assert.equal(await viewer.evaluate(async url => (await fetch(url)).headers.get('Content-Type'), frameURL), 'application/pdf');

    const editable = await context.newPage();
    editable.on('pageerror', error => errors.push(error.message));
    await editable.goto(pathToFileURL(files[1]).href);
    await editable.locator('#nodes [data-node=first]').waitFor();
    assert.ok(await editable.locator('#topbar-host').isVisible());
    assert.ok(await editable.locator('#tools').isVisible());
    assert.deepEqual(await fields(editable), await fields(editor));
    assert.deepEqual(errors, []);
    console.log('PASS HTML reader chrome, field parity, hand pan, box selection, PDF verification and editable export');
  } finally {
    await browser.close();
    await fs.rm(folder, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
