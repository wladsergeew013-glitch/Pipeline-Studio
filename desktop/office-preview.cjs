'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { findExecutable, officeExtensions } = require('./office-viewer.cjs');

const isolatedProfile = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
 <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
  <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
  <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
 </item>
</oor:items>`;

async function sourceStamp(file) {
  const stat = await fsp.stat(file, { bigint: true }).catch(error => {
    if (error.code === 'ENOENT') throw Error('Исходный файл перемещён или удалён');
    if (error.code === 'EACCES' || error.code === 'EPERM') throw Error('Нет доступа к исходному файлу');
    throw error;
  });
  if (!stat.isFile()) throw Error('По этому пути нет офисного файла');
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

function stopConverter(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') {
      const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const stop = spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      stop.on('error', () => child.kill('SIGKILL'));
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    child.kill('SIGKILL');
  }
}

function temporaryRoot() {
  let temporary = os.tmpdir();
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    // Keep LibreOffice's nested profile below the usual Windows path limits.
    const userTemp = path.join(process.env.LOCALAPPDATA, 'Temp');
    if (path.isAbsolute(userTemp) && fs.existsSync(userTemp)) temporary = userTemp;
  }
  const resolved = fs.realpathSync.native(temporary).replace(/^[a-z]:/, drive => drive.toUpperCase());
  return process.platform === 'linux' && needsLinuxLauncher(resolved) ? '/tmp' : resolved;
}

const needsLinuxLauncher = file => /[^\x20-\x7e]|[#?%]/.test(file);
const linuxLaunchers = new Set(['soffice', 'soffice.bin', 'oosplash', 'javaldx']);

async function stageLinuxLauncher(executable, destination) {
  const program = path.dirname(executable);
  const runtime = path.dirname(program);
  const stagedProgram = path.join(destination, 'program');
  await fsp.mkdir(stagedProgram, { recursive: true });
  try {
    // The launcher resolves physical paths. Link the large runtime resources
    // and copy the small programs that are executed, plus the user presets
    // that LibreOffice copies when it initializes the isolated profile.
    for (const name of await fsp.readdir(runtime)) {
      if (name === 'program') continue;
      const source = path.join(runtime, name), target = path.join(destination, name);
      if (name === 'presets') await fsp.cp(source, target, { recursive: true, dereference: true });
      else await fsp.symlink(source, target);
    }
    for (const name of await fsp.readdir(program)) {
      const source = path.join(program, name), target = path.join(stagedProgram, name);
      if (linuxLaunchers.has(name)) await fsp.copyFile(source, target);
      else await fsp.symlink(source, target);
    }
    return path.join(stagedProgram, path.basename(executable));
  } catch (error) {
    await fsp.rm(destination, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function createOfficePreview(candidates, { bundled = [] } = {}) {
  const cached = new Map(), pending = new Map();
  let temporary, directory, stagedLauncher, running, closed = false, queue = Promise.resolve();

  function runConverter(executable, args, work) {
    return new Promise((resolve, reject) => {
      const windows = process.platform === 'win32';
      const env = windows ? { ...process.env, TEMP: temporary, TMP: temporary } : process.env;
      const child = spawn(executable, args, { cwd: work, env, stdio: 'ignore', windowsHide: true, detached: !windows });
      running = child;
      let timedOut = false, failedToStart = false;
      const timeout = setTimeout(() => {
        timedOut = true;
        stopConverter(child);
      }, 90_000);
      child.once('error', () => { failedToStart = true; });
      child.once('close', code => {
        clearTimeout(timeout);
        if (running === child) running = null;
        if (timedOut) reject(Error('LibreOffice не успел подготовить предпросмотр за 90 секунд'));
        else if (failedToStart) reject(Error('Не удалось запустить LibreOffice для предпросмотра'));
        else if (code !== 0) reject(Error('LibreOffice не удалось открыть документ для предпросмотра'));
        else resolve();
      });
    });
  }

  async function convert(file, extension, stamp, key) {
    if (closed) throw Error('Studio завершает работу');
    const converter = findExecutable(candidates);
    if (!converter) throw Error('Для встроенного предпросмотра установите LibreOffice');
    let executable = fs.realpathSync.native(converter);
    temporary ||= temporaryRoot();
    directory ||= fs.mkdtempSync(path.join(temporary, 'studio-'));
    if (process.platform === 'linux' && bundled.includes(converter) && needsLinuxLauncher(executable)) {
      stagedLauncher ||= await stageLinuxLauncher(executable, path.join(directory, 'office-runtime'));
      executable = stagedLauncher;
    }
    if (closed) throw Error('Studio завершает работу');
    const work = await fsp.mkdtemp(path.join(directory, 'p-'));
    const input = path.join(work, 'document' + extension), pdf = path.join(work, 'document.pdf');
    const profile = path.join(work, 'profile'), user = path.join(profile, 'user');
    let keep = false;
    try {
      await fsp.mkdir(user, { recursive: true });
      await fsp.writeFile(path.join(user, 'registrymodifications.xcu'), isolatedProfile);
      await fsp.copyFile(file, input);
      if (await sourceStamp(file) !== stamp) throw Error('Документ изменился. Откройте предпросмотр ещё раз');
      if (closed) throw Error('Studio завершает работу');
      const profileOption = '-env:UserInstallation=' + pathToFileURL(profile).href;
      await runConverter(executable, [profileOption, '--headless', '--norestore', '--convert-to', 'pdf', '--outdir', work, input], work);
      if (await sourceStamp(file) !== stamp) throw Error('Документ изменился. Откройте предпросмотр ещё раз');
      const handle = await fsp.open(pdf, 'r').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        throw Error('LibreOffice не создал PDF. Проверьте, открывается ли оригинал');
      });
      try {
        const header = Buffer.alloc(5);
        await handle.read(header, 0, header.length, 0);
        if (header.toString('ascii') !== '%PDF-') throw Error('Не удалось получить PDF для предпросмотра');
      } finally {
        await handle.close();
      }
      await fsp.rm(profile, { recursive: true, force: true });
      await fsp.unlink(input);
      cached.set(key, { pdf, work });
      keep = true;
      if (cached.size > 12) {
        const [oldKey, old] = cached.entries().next().value;
        cached.delete(oldKey);
        await fsp.rm(old.work, { recursive: true, force: true }).catch(() => {});
      }
      return { fileURL: pathToFileURL(pdf).href };
    } finally {
      if (!keep) await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function open(file) {
    const extension = path.extname(file).toLowerCase();
    if (!officeExtensions.has(extension)) throw Error('Для этого формата предпросмотр недоступен');
    const stamp = await sourceStamp(file), key = file + '\0' + stamp;
    const hit = cached.get(key);
    if (hit && fs.existsSync(hit.pdf)) {
      cached.delete(key);
      cached.set(key, hit);
      return { fileURL: pathToFileURL(hit.pdf).href };
    }
    if (pending.has(key)) return pending.get(key);
    const job = queue.then(() => convert(file, extension, stamp, key)).finally(() => pending.delete(key));
    pending.set(key, job);
    queue = job.catch(() => {});
    return job;
  }

  function close() {
    closed = true;
    stopConverter(running);
    if (directory) {
      try { fs.rmSync(directory, { recursive: true, force: true }); } catch {}
    }
  }

  return { open, close };
}

module.exports = { createOfficePreview };
