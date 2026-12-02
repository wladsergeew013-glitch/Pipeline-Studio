'use strict';
const fs=require('fs'),path=require('path'),os=require('os');
let playwright;try{playwright=require('playwright');}catch{playwright=require(path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));}
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath=process.env.STUDIO_CHROMIUM||(fs.existsSync(edge)?edge:null);
const desktopPath=process.platform==='win32'?'desktop/dist/windows/win-unpacked/Pipeline Studio.exe':'desktop/dist/linux/linux-unpacked/start.sh';
const desktopExecutable=process.env.STUDIO_DESKTOP_EXE||path.join(__dirname,'..',desktopPath);
module.exports={playwright,desktopExecutable,launchOptions:{headless:true,...(executablePath?{executablePath}:{})}};
