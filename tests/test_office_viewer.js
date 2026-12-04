'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createOfficeViewer } = require('../desktop/office-viewer.cjs');
const { createOfficePreview } = require('../desktop/office-preview.cjs');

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

test('A packaged Linux preview stages its launcher from a Unicode runtime path', { skip: process.platform !== 'linux' }, async context => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-converter-test-'));
  const root = path.join(tmp, 'Съёмный диск # 1');
  const program = path.join(root, 'program'), presets = path.join(root, 'presets');
  fs.mkdirSync(program, { recursive: true });
  fs.mkdirSync(presets);
  fs.writeFileSync(path.join(presets, 'template'), 'profile template');
  fs.writeFileSync(path.join(program, 'library.so'), 'bundled runtime');
  const launcher = path.join(program, 'soffice'), source = path.join(tmp, 'Требования.docx');
  fs.writeFileSync(source, 'original');
  fs.writeFileSync(launcher, `#!/bin/sh
set -eu
program_dir=$(dirname "$0")
case "$program_dir" in *'#'*) exit 12;; esac
test ! -L "$program_dir/../presets"
test -f "$program_dir/../presets/template"
test -L "$program_dir/library.so"
while [ "$1" != '--outdir' ]; do shift; done
printf '%%PDF-1.4\\n' > "$2/document.pdf"
`, { mode: 0o700 });
  const preview = createOfficePreview([launcher], { bundled: [launcher] });
  context.after(() => { preview.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const first = await preview.open(source), file = new URL(first.fileURL);
  assert.match(fs.readFileSync(file, 'utf8'), /^%PDF-/);
  assert.equal((await preview.open(source)).fileURL, first.fileURL);
  assert.equal(fs.readFileSync(source, 'utf8'), 'original');
  preview.close();
  assert(!fs.existsSync(file));
});
