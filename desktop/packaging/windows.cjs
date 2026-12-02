'use strict';
const common = require('./common.cjs')('windows');

module.exports = {
  ...common,
  directories: { output: 'dist/windows' },
  win: { target: 'portable', icon: 'icon.ico', signExecutable: false },
  portable: {
    artifactName: 'Pipeline-Studio-${version}-${arch}.exe',
    unpackDirName: true
  }
};
