'use strict';

const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const office = require('./libreoffice.json');

const version = readFileSync(path.join(__dirname, '../../VERSION'), 'utf8').trim();
if (!/^(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}$/.test(version)) {
  throw new Error('Invalid VERSION: ' + version);
}

module.exports = platform => {
  const cache = path.resolve(process.env.STUDIO_OFFICE_CACHE || path.join(__dirname, '../.office-cache'));
  const runtime = path.join(cache, `libreoffice-${platform}-${office.version}-${office[platform].sha256.slice(0, 12)}`);
  return {
    appId: 'com.pipelinestudio.desktop',
    productName: 'Pipeline Studio',
    asar: true,
    extraMetadata: { version },
    beforePack() {
      const python = process.env.STUDIO_BUILD_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
      execFileSync(python, [path.join(__dirname, '../prepare.py'), version], { stdio: 'inherit' });
      execFileSync(python, [path.join(__dirname, '../../tools/prepare_office.py'), platform, cache], { stdio: 'inherit' });
    },
    electronDownload: {
      force: false,
      checksums: require('electron/checksums.json')
    },
    files: [
      'main.cjs',
      'preload.cjs',
      'file-bridge.cjs',
      'editor-origin.cjs',
      'office-viewer.cjs',
      'office-preview.cjs',
      'platform/*.cjs',
      'ui/Pipeline-Studio.html',
      'ui/Checklist.html',
      'icon.ico',
      'icon.png'
    ],
    extraResources: [
      { from: runtime, to: 'libreoffice', filter: ['**/*', '!.studio-office-package'] },
      { from: '../THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
      { from: '../licenses', to: 'licenses' }
    ]
  };
};
