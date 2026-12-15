'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {playwright, launchOptions} = require('./browser_runtime');

(async () => {
  const browser = await playwright.chromium.launch(launchOptions);
  try {
    const page = await browser.newPage({viewport: {width: 1330, height: 900}});
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const activate = async () => {
      await page.locator('#home-new').waitFor();
      await page.evaluate(() => Studio.activateDocument({format: 'pipeline-studio', schemaVersion: 6,
        id: 'toolrail-test', title: 'Проверка ленты', pages: [Studio.Core.createPage('Лист')], materials: []}));
    };
    await page.goto(pathToFileURL(path.resolve(__dirname, '../Pipeline-Studio.html')).href);
    await activate();
    const panel = page.locator('#toolrail-panel');
    const handle = page.locator('#toolrail-grip');
    const tools = page.locator('#tools');
    const placement = page.locator('#toolrail-placement-menu');
    const dock = () => panel.getAttribute('data-dock');
    const canvas = () => page.locator('#toolrail-area').boundingBox();
    assert.equal(await dock(), 'left');
    assert.deepEqual(await tools.locator('.toolrail-label').allTextContents(), ['Режимы', 'Редактирование', 'Создание', 'История']);
    assert.ok(await tools.locator('.toolrail-label').evaluateAll(labels => labels.every(el => parseFloat(getComputedStyle(el).fontSize) >= 12)));

    const drag = async (x, y) => {
      const box = await handle.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, y, {steps: 8});
    };
    const bounds = await canvas();
    const original = await panel.boundingBox();
    const view = await page.evaluate(() => Studio.state.view);
    await drag(bounds.x + 200, bounds.y + 120);
    assert.ok((await panel.boundingBox()).x > original.x + 100);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.deepEqual(await panel.boundingBox(), original);

    await drag(bounds.x + 210, bounds.y + 170);
    await page.mouse.up();
    assert.equal(await dock(), 'floating');
    const floating = await panel.boundingBox();
    assert.ok(floating.x > original.x + 150);
    assert.deepEqual(await page.evaluate(() => Studio.state.view), view);
    await page.reload();
    await activate();
    assert.equal(await dock(), 'floating');
    const restored = await panel.boundingBox();
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(restored[key] - floating[key]) < 1, key);

    let area = await canvas();
    await drag(area.x + area.width - 6, area.y + 180);
    await page.mouse.up();
    assert.equal(await dock(), 'right');
    const right = await panel.boundingBox();
    assert.ok(Math.abs(right.x + right.width - area.x - area.width) < 2);
    await handle.press('Enter');
    await placement.locator('[data-toolrail-dock=top]').click();
    assert.equal(await dock(), 'top');
    assert.equal(await tools.getAttribute('aria-orientation'), 'horizontal');

    const horizontalPreview = async side => {
      assert.equal(await dock(), side);
      assert.equal(await tools.getAttribute('aria-orientation'), 'horizontal');
      assert.equal(await tools.locator('.toolrail-label').first().evaluate(el => getComputedStyle(el).writingMode), 'horizontal-tb');
      const box = await panel.boundingBox();
      const edgeGap = side === 'top' ? box.y - area.y : area.y + area.height - box.y - box.height;
      assert.ok(Math.abs(edgeGap) < 1);
      return box;
    };
    const releaseAtPreview = async preview => {
      await page.mouse.up();
      const placed = await panel.boundingBox();
      for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(placed[key] - preview[key]) < 1, key);
    };
    for (const side of ['top', 'bottom']) {
      if (await dock() !== side) {
        await handle.click();
        await placement.locator(`[data-toolrail-dock=${side}]`).click();
      }
      const start = await handle.boundingBox();
      const initial = await panel.boundingBox();
      await drag(start.x + start.width / 2 + 120, start.y + start.height / 2);
      const preview = await horizontalPreview(side);
      assert.ok(Math.abs(preview.x - initial.x - 120) < 1);
      await releaseAtPreview(preview);
    }
    await drag(area.x + 260, area.y + area.height / 2);
    assert.equal(await dock(), 'floating');
    await page.mouse.move(area.x + 260, area.y + 8, {steps: 8});
    await releaseAtPreview(await horizontalPreview('top'));

    await handle.click();
    await placement.locator('[data-toolrail-fixed]').check();
    await page.keyboard.press('Escape');
    const fixed = await panel.boundingBox();
    await drag(area.x + 140, area.y + 200);
    await page.mouse.up();
    assert.deepEqual(await panel.boundingBox(), fixed);
    await handle.click();
    await placement.locator('[data-toolrail-dock=bottom]').click();
    assert.equal(await dock(), 'bottom');
    await page.locator('#toolrail-close').click();
    assert.ok(await tools.isHidden());
    await page.reload();
    await activate();
    assert.ok(await tools.isHidden());
    await page.locator('#top-actions [data-action=inspector-panels]').click();
    await page.locator('#inspector-panels-menu [data-show-toolrail]').check();
    await page.keyboard.press('Escape');
    assert.equal(await dock(), 'bottom');
    assert.ok(await tools.isVisible());
    assert.notEqual(await panel.getAttribute('data-fixed'), null);

    await page.setViewportSize({width: 620, height: 570});
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--ui-scale', '1.25');
      document.documentElement.setAttribute('data-scaled-ui', '');
    });
    await page.waitForFunction(() => {
      const rail = document.querySelector('#toolrail-panel').getBoundingClientRect();
      const stage = document.querySelector('#stage').getBoundingClientRect();
      const footer = document.querySelector('.canvas-footer').getBoundingClientRect();
      const tools = document.querySelector('#tools');
      return rail.width > 0 && rail.right <= stage.right && rail.bottom <= footer.top && tools.scrollWidth > tools.clientWidth;
    });
    await tools.locator('[data-tool=figure]').click();
    await page.locator('[data-form-tool=ellipse]').click();
    assert.deepEqual(await page.evaluate(() => [Studio.state.tool,Studio.state.drawingForm]), ['figure','ellipse']);
    assert.deepEqual(errors, []);
    console.log('PASS Toolrail labels, live horizontal docking and movement, cancel, lock, hide, restore and narrow UI scale');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
