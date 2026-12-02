'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const officeExtensions = new Set('.doc .docx .odt .rtf .xls .xlsx .ods .csv .ppt .pptx .odp'.split(' '));
const programs = new Map([
  ['r7', { label: 'Р7 Офис', args: [] }],
  ['libreoffice', { label: 'LibreOffice', args: ['--view'] }]
]);

function findExecutable(candidates) {
  return candidates.find(file => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}

function launch(executable, args) {
  return new Promise((resolve, reject) => {
    const child = childProcess.spawn(executable, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function createOfficeViewer({ profile, candidates, openDefault }) {
  const file = path.join(profile, 'office-viewer.json');
  let selected = 'system';
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (programs.has(saved?.officeViewer)) selected = saved.officeViewer;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }

  const executable = id => findExecutable(candidates[id]);
  function get() {
    return {
      selected,
      options: [
        { id: 'system', label: 'Системное приложение', available: true },
        ...[...programs].map(([id, program]) => ({ id, label: program.label, available: Boolean(executable(id)) }))
      ]
    };
  }

  function set(id) {
    if (id !== 'system' && !programs.has(id)) throw Error('Неизвестный просмотрщик');
    if (id !== 'system' && !executable(id)) throw Error('Выбранное приложение не найдено');
    if (id === selected) return;
    fs.mkdirSync(profile, { recursive: true });
    const temporary = file + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify({ officeViewer: id }), 'utf8');
    fs.renameSync(temporary, file);
    selected = id;
  }

  async function open(original) {
    if (selected === 'system' || !officeExtensions.has(path.extname(original).toLowerCase())) {
      return openDefault(original);
    }
    const program = programs.get(selected);
    const command = executable(selected);
    if (!command) throw Error(`${program.label} не найден. Выберите приложение в настройках Studio.`);
    try {
      await launch(command, [...program.args, original]);
    } catch {
      throw Error(`Не удалось запустить ${program.label}. Проверьте установку приложения.`);
    }
  }

  return { get, set, open };
}

module.exports = { createOfficeViewer, findExecutable, officeExtensions };
