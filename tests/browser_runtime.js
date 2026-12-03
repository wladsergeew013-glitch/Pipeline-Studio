'use strict';
const fs=require('fs'),path=require('path'),playwright=require('playwright');
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath=process.env.STUDIO_CHROMIUM||(fs.existsSync(edge)?edge:null);
const desktopPath=process.platform==='win32'?'desktop/dist/windows/win-unpacked/Pipeline Studio.exe':'desktop/dist/linux/linux-unpacked/start.sh';
const desktopExecutable=process.env.STUDIO_DESKTOP_EXE||path.join(__dirname,'..',desktopPath);
const python=process.env.STUDIO_PYTHON||process.env.PYTHON||(process.platform==='win32'?'python':'python3');
const screenshotDir=section=>path.join(__dirname,'..',process.env.STUDIO_UPDATE_DOC_IMAGES==='1'?'docs/images':'qa',section);
module.exports={playwright,desktopExecutable,python,screenshotDir,launchOptions:{headless:true,...(executablePath?{executablePath}:{})}};
