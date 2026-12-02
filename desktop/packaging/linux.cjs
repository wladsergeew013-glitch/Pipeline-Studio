'use strict';
const common = require('./common.cjs')('linux');

module.exports = {
  ...common,
  directories: { output: 'dist/linux' },
  linux: {
    target: 'tar.gz',
    executableName: 'pipeline-studio',
    icon: 'icon.png',
    artifactName: 'Pipeline-Studio-${version}-linux-${arch}.${ext}'
  },
  extraFiles: [{ from: 'platform/start-linux.sh', to: 'start.sh' }]
};
