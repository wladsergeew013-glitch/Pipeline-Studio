'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { playwright, launchOptions } = require('./browser_runtime');
const root = path.resolve(__dirname, '..');
const check = (title, pass) => { assert(pass, title); console.log('PASS', title); };
const stamp = file => pathToFileURL(path.join(root, file)).href;
const fixture = {
  format: 'pipeline-studio',
  schemaVersion: 6,
  id: 'block-sdk-tests',
  title: 'Пользовательские блоки',
  materials: [],
  pages: [{
    id: 'page', title: 'Процесс',
    nodes: [{ id: 'target', type: 'block', title: 'Результат', x: 620, y: 180, w: 200, h: 90 }],
    edges: [], groups: [], buses: [], drawings: [], layoutOptions: { autoSpace: false }
  }]
};

(async () => {
  const browser = await playwright.chromium.launch(launchOptions);
  const p = await browser.newPage({ viewport: { width: 1440, height: 980 }, acceptDownloads: true });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.setDefaultTimeout(7500);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-block-sdk-'));
  const openLibrary=async()=>{
    assert.equal(await p.locator('#tools [data-action=block-library]').count(),0);
    await p.locator('#tools [data-tool=block]').click();await p.locator('#creation-type').click();
    await p.locator('#creation-library').click();
  };
  const card = id => p.locator(`[data-block-card="${id}"]`);
  const edit = id => card(id).locator('[data-block-command=edit]').click();
  const raw = p.locator('#block-def-json');
  const json = () => p.locator('[data-block-mode=json]').click();
  const save = p.locator('#block-def-save');
  try {
    await p.goto(stamp('Pipeline-Studio.html'));
    await p.waitForSelector('#home-new');
    await p.evaluate(async doc => {
      await Studio.activateDocument(doc, { name: 'Проверка SDK.html' });
      Studio.state.view = { x: 24, y: 24, z: 1 };
      Studio.render();
    }, fixture);
    await openLibrary();
    check('The three prototypes appear in the custom block library', await p.locator('[data-block-card]').count() === 3);
    await edit('ai-request');
    await p.locator('#block-def-name').fill('Запрос с параметрами');
    const grip = p.locator('[data-block-vertex="0"]');
    const handle = await grip.boundingBox();
    const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
    await p.mouse.move(x, y); await p.mouse.down();
    await p.mouse.move(x + 25, y + 9, { steps: 4 }); await p.mouse.up();
    await p.locator('#block-vertex-add').click();
    await p.getByText('Область текста, %', { exact: true }).click();
    await p.locator('#block-area-auto').uncheck();
    await p.locator('[data-block-area="0"]').fill('24');
    await p.locator('[data-block-area="1"]').fill('24');
    await p.locator('[data-block-area="2"]').fill('59');
    await p.locator('[data-block-area="3"]').fill('48');
    await p.screenshot({ path: path.join(root, 'qa', 'custom-block-constructor.png') });
    await json();
    const draft = JSON.parse(await raw.inputValue());
    check('Visual pointer edits and new vertices carry over into JSON',
      draft.name === 'Запрос с параметрами' && draft.outline.length === 6 && draft.outline[0][0] > .16);
    check('The visual text box edits produce the corresponding normalized coordinates in JSON',
      JSON.stringify(draft.textArea) === '[0.24,0.24,0.59,0.48]');
    const invalid = { ...draft, outline: [[0, 0], [1, 1], [1, 0], [0, 1]] };
    await raw.fill(JSON.stringify(invalid));
    check('The editor rejects a self-intersecting shape', await save.isDisabled() && await p.locator('#block-def-feedback').isVisible());
    draft.text = 'Сформировать заявку';
    draft.ports = { right: .69 };
    await raw.fill(JSON.stringify(draft));
    const exported = p.waitForEvent('download');
    await p.locator('#block-def-download').click();
    const download = await exported;
    check('A valid definition exports with the SDK file extension', download.suggestedFilename() === 'ai-request.pipeline-block.json');
    await download.saveAs(path.join(scratch, download.suggestedFilename()));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(scratch, download.suggestedFilename()), 'utf8')).ports, draft.ports);
    await p.locator('#block-def-place').click();
    const stage = await p.locator('#stage').boundingBox();
    await p.mouse.move(stage.x + 260, stage.y + 180);
    check('The shape follows the pointer before placement', await p.locator('#placement-preview polygon').isVisible());
    await p.mouse.click(stage.x + 260, stage.y + 180);
    const id = await p.evaluate(() => [...Studio.state.selected][0]);
    const node = p.locator(`#nodes [data-node="${id}"]`);
    check('Placing a definition creates a normal editable block with the expected text and shape',
      await node.locator('polygon').isVisible() && await node.locator('.node-label').innerText() === draft.text);
    check('The visible right port uses the declared position on the outline', await node.locator('[data-port=right]').evaluate(el => {
      const holder = el.closest('[data-node]'), box = holder.getBoundingClientRect(), port = el.getBoundingClientRect();
      return Math.abs((port.y + port.height / 2 - box.y) / box.height - .69) < .02;
    }));
    await p.evaluate(async id => {
      await Studio.connectPorts(id, 'right', 'target', 'left');
    }, id);
    check('A custom block connects using the usual port workflow', await p.evaluate(id =>
      Studio.state.project.pages[0].edges.some(e => e.source === id && e.target === 'target' && e.sourcePort === 'right'), id));
    await p.screenshot({ path: path.join(root, 'qa', 'custom-block-on-canvas.png') });

    await p.evaluate(() => {
      const state = Studio.state;
      state.selected = new Set(['target']);
      state.selectedEdges.clear();
      state.selectedEdge = null;
      Studio.render();
    });
    await p.locator('#node-type').click();
    await p.locator('label.block-shape-option').filter({ has: p.locator('[name=block-shape][value="custom:ai-request"]') }).click();
    await p.locator('#block-type-apply').click();
    check('The shape picker applies the library outline to an existing block without changing its text', await p.evaluate(() => {
      const target = Studio.state.project.pages[0].nodes.find(n => n.id === 'target');
      return target.customBlock.id === 'ai-request' && target.title === 'Результат';
    }));
    const picker = p.locator('#connection-template'), ghost = p.locator('#connection-ghost');
    const sourcePort = p.locator('#nodes [data-owner=target][data-port=right]');
    const counts = () => p.evaluate(() => {
      const { nodes, edges } = Studio.state.project.pages[0];
      return [nodes.length, edges.length];
    });
    const beforeConnection = await counts();
    check('The connection template picker is hidden on the idle canvas', await picker.isHidden());
    await sourcePort.click();
    check('The regular connection mode does not offer a block template', await picker.isHidden());
    await p.locator('[data-connection-mode=block]').click();
    await picker.click();await p.locator('[data-source-options]').click();
    await p.locator('[data-copy-part=size]').uncheck();
    await p.locator('[data-template="source-style"]').click();
    check('Source styling can be used without the original size', await p.evaluate(()=>Studio.state.sourceOptions.style&&!Studio.state.sourceOptions.size));
    await picker.click();await p.locator('[data-catalog=saved]').click();
    await p.locator('[data-template="saved:ai-request"]').click();
    const origin = await sourcePort.boundingBox();
    const from = { x: origin.x + origin.width / 2, y: origin.y + origin.height / 2 };
    const destination = { x: from.x - 280, y: from.y + 35 };
    await p.mouse.move(destination.x, destination.y);
    check('The connection preview draws the selected contour and ends at its authored port', await ghost.locator('polygon').isVisible() &&
      await ghost.evaluate(el => {
        const path = document.querySelector('#connection-preview path');
        const endpoint = path.getPointAtLength(path.getTotalLength());
        return Math.abs(endpoint.x - parseFloat(el.style.left) - parseFloat(el.style.width)) < 1 &&
          Math.abs(endpoint.y - parseFloat(el.style.top) - .69 * parseFloat(el.style.height)) < 1;
      }));
    await p.keyboard.press('Escape');
    check('Cancelling hides the template controls without adding a node or connection', await picker.isHidden() && await ghost.isHidden());
    assert.deepEqual(await counts(), beforeConnection);
    await p.mouse.move(from.x, from.y); await p.mouse.down();
    await p.mouse.move(destination.x, destination.y, { steps: 6 }); await ghost.locator('polygon').waitFor();
    await p.mouse.up();
    check('Dragging creates a block from the chosen template and links the same port', await p.evaluate(() => {
      const { nodes, edges } = Studio.state.project.pages[0], added = nodes.at(-1), edge = edges.at(-1);
      return added.customBlock?.id === 'ai-request' && edge.target === added.id && edge.targetPort === 'right';
    }));
    await p.keyboard.press('Control+z');
    assert.deepEqual(await counts(), beforeConnection);
    await sourcePort.click();await picker.click();await p.locator('[data-catalog=recent]').click();
    check('The selected user template is available in recent blocks', await p.locator('[data-template="saved:ai-request"]').isVisible());
    await p.locator('[data-template=""]').click();
    await p.mouse.move(destination.x, destination.y);
    check('The regular block remains available after using a template', await ghost.isVisible() && await ghost.locator('polygon').count() === 0);
    await p.keyboard.press('Escape');
    await openLibrary(); await edit('ai-request');
    await p.locator('#block-def-name').fill('Обновлённый шаблон');
    await save.click();
    await card('ai-request').locator('[data-block-command=remove]').click();
    await p.locator('#yes-confirm').click();
    check('Updating and removing the library entry preserves both placed snapshots', await p.evaluate(() => {
      const s = Studio.state;
      return s.project.settings.blockLibrary.length === 0 && s.project.pages[0].nodes.filter(n => n.customBlock?.name === 'Запрос с параметрами').length === 2;
    }));
    const chooser = p.waitForEvent('filechooser');
    await p.locator('#block-library-import').click();
    await (await chooser).setFiles(path.join(scratch, download.suggestedFilename()));
    await raw.waitFor();
    check('An exported definition imports as an editable JSON draft', JSON.parse(await raw.inputValue()).id === draft.id && await save.isEnabled());
    await save.click();
    check('Imported definitions are available for reuse', await card('ai-request').isVisible());

    await p.locator('[data-close]').click();
    await p.locator('#tools [data-tool=figure]').click();
    await p.locator('[data-form-tool=ellipse]').click();
    await p.mouse.move(stage.x + 660, stage.y + 380); await p.mouse.down();
    await p.mouse.move(stage.x + 817, stage.y + 466, { steps: 6 }); await p.mouse.up();
    const ellipse = p.locator('#ink [data-drawing]').last();
    await ellipse.click({ button: 'right' });
    await p.locator('[data-context=drawing-template]').click();
    await json();
    const ellipseDef = JSON.parse(await raw.inputValue());
    check('A drawn ellipse supplies a reusable outline and the original dimensions', ellipseDef.outline.length === 32 &&
      ellipseDef.style.fill === 'transparent' && ellipseDef.size.width === 157 && ellipseDef.size.height === 86);
    await p.locator('[data-close]').click();
    check('Building a template leaves the original drawing on the canvas', await ellipse.isVisible());

    const out = path.join(scratch, 'Проверка SDK.html');
    fs.writeFileSync(out, await p.evaluate(async () => Studio.buildDocumentHTML(await Studio.portableProject())));
    await p.evaluate(() => { Studio.state.dirty = Studio.state.fileDirty = false; });
    await p.goto(pathToFileURL(out).href);
    await p.waitForSelector('#stage');
    check('Reopening the portable HTML shows the custom outline and stable connection in the reader',
      await node.locator('polygon').isVisible() && await p.evaluate(id => Studio.state.readOnly &&
        Studio.state.project.pages[0].nodes.some(n => n.id === id && n.customBlock?.ports.right === .69) &&
        Studio.state.project.pages[0].edges.some(e => e.source === id), id));
    const demo = await browser.newPage({ viewport: { width: 1440, height: 980 } });
    await demo.goto(stamp('Pipeline-Studio.html'));
    await demo.waitForSelector('#home-open');
    await demo.evaluate(() => { window.showOpenFilePicker = undefined; });
    const sample = demo.waitForEvent('filechooser');
    await demo.locator('#home-open').click();
    await (await sample).setFiles(path.join(root, 'sdk', 'examples', 'request-workflow.json'));
    await demo.waitForSelector('#stage');
    check('The prototype opens with its custom blocks, group, and linked subprocess sheet',
      await demo.locator('#nodes [data-node=ai] polygon').isVisible() &&
      await demo.locator('#nodes [data-node=ai-scope]').isVisible() &&
      await demo.evaluate(() => Studio.state.project.pages.find(pg => pg.id === 'request').nodes.find(n => n.id === 'call').processPage === 'mapping'));
    await demo.screenshot({ path: path.join(root, 'qa', 'custom-block-request-prototype.png') });
    await demo.locator('[data-node-sheet="mapping"]').click();
    check('The prototype link opens the subprocess sheet', await demo.evaluate(() =>
      Studio.state.project.pages[Studio.state.pageIndex].id === 'mapping'));
    await demo.evaluate(() => Studio.change(() => {
      const { project } = Studio.state;
      const block = project.pages[0].nodes.find(n => n.id === 'call');
      block.processPage = 'deleted-sheet';
      block.html = '<a data-open-material="removed">Удалённый материал</a>';
      project.materials.push({ id: 'broken-link', kind: 'page', title: 'Битая ссылка', target: { pageId: 'nowhere' } });
    }));
    await demo.locator('#top-actions [data-action=menu]').click();
    await demo.locator('.document-command[data-action=review-links]').click();
    check('Project review reports broken navigation and material bindings across sheets', await demo.locator('[data-review-link]').count() === 3);
    await demo.locator('#review-link-kind').selectOption('sheet');
    await demo.locator('[data-review-link]').click();
    check('The review jumps directly to the affected block on its sheet', await demo.evaluate(() =>
      Studio.state.pageIndex === 0 && Studio.state.selected.has('call')));
    await demo.close();
    check('The editor and reader reported no JavaScript errors', errors.length === 0);
  } catch (error) {
    await p.screenshot({ path: path.join(root, 'qa', 'custom-block-failure.png') });
    console.error(await p.evaluate(() => ({ errors: document.body.innerText.slice(-1200), stage: !!document.querySelector('#stage') })));
    throw error;
  } finally {
    await browser.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
