'use strict';
const path = require('node:path');

const protocol = 'pipelinestudio';
const programFolders = [...new Set([process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)']])]
  .filter(folder => folder && path.isAbsolute(folder));
const libreOfficeFolders = programFolders.map(folder => path.join(folder, 'LibreOffice', 'program'));
const convertersIn = folder => ['soffice.com', 'soffice.exe'].map(name => path.join(folder, name));

module.exports = {
  icon: 'icon.ico',
  executable: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath,
  officePrograms: {
    r7: programFolders.map(folder => path.join(folder, 'R7-Office', 'Editors', 'DesktopEditors.exe')),
    libreoffice: libreOfficeFolders.map(folder => path.join(folder, 'soffice.exe'))
  },
  bundledOfficeConverters(resources) {
    return convertersIn(path.join(resources, 'libreoffice', 'program'));
  },
  officeConverters: libreOfficeFolders.flatMap(convertersIn),
  initialize(app) {
    app.setAppUserModelId('com.pipelinestudio.desktop');
  },
  registerProtocol(app, executable, appPath) {
    if (app.isPackaged) app.setAsDefaultProtocolClient(protocol, executable);
    else app.setAsDefaultProtocolClient(protocol, process.execPath, [appPath]);
  }
};
