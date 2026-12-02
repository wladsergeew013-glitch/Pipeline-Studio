'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createOfficeViewer } = require('../desktop/office-viewer.cjs');

test('Office viewer selection persists and launches only the configured programs for Office files', async context => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-office-'));
  context.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const r7 = path.join(profile, 'DesktopEditors.exe');
  const libreoffice = path.join(profile, 'soffice.exe');
  const started = [];
  const system = [];
  const options = { profile, candidates: { r7: [r7], libreoffice: [libreoffice] }, openDefault: file => system.push(file) };
  const original = path.join(profile, 'Проект & смета.DOCX');
  const pdf = path.join(profile, 'Превью.pdf');
  context.mock.method(childProcess, 'spawn', (executable, args, settings) => {
    assert(!settings.shell);
    started.push({ executable, args });
    const child = new EventEmitter();
    child.unref = () => {};
    process.nextTick(() => child.emit('spawn'));
    return child;
  });

  const viewer = createOfficeViewer(options);
  assert.equal(viewer.get().selected, 'system');
  await viewer.open(original);
  assert.deepEqual(system, [original]);
  assert.throws(() => viewer.set(r7), /Неизвестный просмотрщик/);
  assert.throws(() => viewer.set('r7'), /не найдено/);
  assert.equal(viewer.get().options.find(option => option.id === 'r7').available, false);

  fs.writeFileSync(r7, '', { mode: 0o700 });
  fs.writeFileSync(libreoffice, '', { mode: 0o700 });
  viewer.set('r7');
  const restarted = createOfficeViewer(options);
  assert.equal(restarted.get().selected, 'r7');
  assert.equal(restarted.get().options.find(option => option.id === 'r7').available, true);
  await restarted.open(original);
  await restarted.open(pdf);
  assert.deepEqual(system, [original, pdf]);

  restarted.set('libreoffice');
  await restarted.open(original);
  assert.deepEqual(started, [
    { executable: r7, args: [original] },
    { executable: libreoffice, args: ['--view', original] }
  ]);
  fs.unlinkSync(libreoffice);
  await assert.rejects(restarted.open(original), /LibreOffice не найден/);
  restarted.set('system');
  assert.equal(createOfficeViewer(options).get().selected, 'system');
});
