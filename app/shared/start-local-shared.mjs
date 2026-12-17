import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {stdin, stdout} from 'node:process';
import {createInterface} from 'node:readline/promises';
import {DatabaseSync} from 'node:sqlite';
import {Writable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import passwordPolicy from '../h5/js/account-forms.js';
import {canRecover} from './backup-state.mjs';

const programDir = fileURLToPath(new URL('../', import.meta.url));
const defaultDirectory = join(programDir, 'shared-data');
const profile = join(process.env.LOCALAPPDATA || homedir(), 'Simax', 'shared-data-path.txt');
const database = 'simax.sqlite';
const chooseAgain = process.argv.includes('--select-db');
const explicitDirectory = process.env.SIMAX_DATA_DIR;
let muted = false;
let reader;
function ask(prompt, secret = false) {
  reader ??= createInterface({
    input: stdin,
    output: new Writable({
      write(chunk, _encoding, done) {
        if (muted) done();
        else stdout.write(chunk, done);
      },
    }),
    terminal: !!(stdin.isTTY && stdout.isTTY),
    historySize: 0,
  });
  if (!secret) return reader.question(prompt);
  stdout.write(prompt);
  muted = true;
  return reader.question('').finally(() => {
    muted = false;
    stdout.write('\n');
  });
}
function hasDatabase(directory) {
  return directory && (existsSync(join(directory, database)) || canRecover(directory));
}
function visibleDirectories(path) {
  try {
    return readdirSync(path, {withFileTypes: true}).filter(entry => entry.isDirectory());
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return [];
    throw error;
  }
}
function findNearbyDatabases() {
  const directories = new Set();
  const desktop = join(process.env.USERPROFILE || homedir(), 'Desktop');
  const roots = new Set([programDir, dirname(resolve(programDir)), desktop]);
  for (const root of roots) {
    for (const entry of visibleDirectories(root)) {
      if (!/^(?:simax|shared-data|pco)/i.test(entry.name)) continue;
      const child = join(root, entry.name);
      if (hasDatabase(child)) directories.add(child);
      for (const item of visibleDirectories(child)) {
        if (/^shared-data/i.test(item.name) && hasDatabase(join(child, item.name))) {
          directories.add(join(child, item.name));
        }
      }
    }
  }
  return [...directories];
}
async function selectDirectory() {
  const savedDirectory = existsSync(profile) ? readFileSync(profile, 'utf8').trim() : '';
  if (!chooseAgain) {
    if (explicitDirectory) {
      const directory = resolve(explicitDirectory);
      if (hasDatabase(directory)) return directory;
      if (existsSync(join(directory, 'start.mjs')) || existsSync(join(directory, 'h5'))) {
        throw new Error('SIMAX_DATA_DIR 指向了程序目录。请另建空的数据目录，不要把数据库放在程序里面。');
      }
      mkdirSync(directory, {recursive: true});
      return directory;
    }
    if (hasDatabase(savedDirectory)) return savedDirectory;
    if (!savedDirectory && hasDatabase(defaultDirectory)) return defaultDirectory;
    if (!savedDirectory && process.env.SIMAX_ADMIN_PASSWORD) return defaultDirectory;
    if (savedDirectory) console.log('上次使用的共享库找不到：' + savedDirectory);
  }

  const existing = findNearbyDatabases();
  const mayCreateDefault = !hasDatabase(defaultDirectory);
  console.log('请选择已有的共享数据库。');
  existing.forEach((directory, index) => console.log(`${index + 1}. ${directory}`));
  console.log('也可以粘贴含有 simax.sqlite 的目录路径，或直接粘贴该文件路径。');
  if (mayCreateDefault) console.log('第一次使用时输入 N 新建共享库。');
  console.log('按 Enter 退出。');
  while (true) {
    const answer = (await ask('请选择：')).trim();
    if (!answer) return null;
    if (mayCreateDefault && /^n$/i.test(answer)) return defaultDirectory;
    const value = answer.replace(/^"(.*)"$/, '$1');
    const path = existing[Number(value) - 1] || resolve(value);
    const directory = basename(path).toLowerCase() === database ? dirname(path) : path;
    if (hasDatabase(directory)) return directory;
    console.log('这个位置没有 simax.sqlite，请检查后重试。');
  }
}
function hasUsers(directory) {
  if (canRecover(directory)) return true;
  if (!hasDatabase(directory)) return false;
  const db = new DatabaseSync(join(directory, database), {readOnly: true});
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    if (!tables.length) return false;
    if (!tables.some(({name}) => name === 'users') || !tables.some(({name}) => name === 'entities')) {
      throw new Error('选择的文件不是 Simax 共享数据库。请用 --select-db 换一个目录。');
    }
    return !!db.prepare('SELECT 1 FROM users LIMIT 1').get();
  } finally {
    db.close();
  }
}

try {
  const directory = await selectDirectory();
  if (directory) {
    if (!hasUsers(directory) && !process.env.SIMAX_ADMIN_PASSWORD) {
      if (!stdin.isTTY) throw new Error('首次空库初始化需要管理员密码。请在启动窗口中按提示输入，或仅在第一次启动前设置 SIMAX_ADMIN_PASSWORD。已有 simax.sqlite 的目录不会重新初始化。');
      const password = await ask(`首次初始化，请设置管理员密码（至少 ${passwordPolicy.min} 个字符，输入不显示）：`, true);
      if (!passwordPolicy.valid(password)) {
        throw new Error(passwordPolicy.message + '。请重新启动后再输入。');
      }
      process.env.SIMAX_ADMIN_PASSWORD = password;
    }
    process.env.SIMAX_DATA_DIR = directory;
    await import('../start.mjs');
    mkdirSync(dirname(profile), {recursive: true});
    writeFileSync(profile, directory + '\n', {encoding: 'utf8', mode: 0o600});
  }
} catch (error) {
  console.error('共享模式启动失败：' + error.message);
  process.exitCode = 1;
} finally {
  reader?.close();
  delete process.env.SIMAX_ADMIN_PASSWORD;
}
