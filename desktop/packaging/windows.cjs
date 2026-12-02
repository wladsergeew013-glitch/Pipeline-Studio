'use strict';
const common = require('./common.cjs')('windows');

module.exports = {
  ...common,
  directories: { output: 'dist/windows' },
  win: {
    target: 'zip',
    icon: 'icon.ico',
    signExecutable: false,
    artifactName: 'Pipeline-Studio-${version}-windows-${arch}.${ext}'
  }
};
