'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const pathDirectories = (process.env.PATH || '').split(path.delimiter).filter(path.isAbsolute);
const onPath = (...names) => pathDirectories.flatMap(dir => names.map(name => path.join(dir, name)));

module.exports = {
  icon: 'icon.png',
  executable: fs.realpathSync(process.execPath),
  bundledOfficeConverters(resources) {
    return [path.join(resources, 'libreoffice', 'program', 'soffice')];
  },
  officePrograms: {
    r7: ['/usr/bin/r7-office-desktopeditors', ...onPath('r7-office-desktopeditors'), '/opt/r7-office/desktopeditors/DesktopEditors'],
    libreoffice: [path.join(os.homedir(), '.local/bin/libreoffice'), ...onPath('libreoffice', 'soffice'), '/usr/bin/libreoffice']
  }
};
