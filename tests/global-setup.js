import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const pidFile = path.resolve('tests/.subpath.pid');
const siteRoot = '/tmp/lingyong-ji-site';

function stopOld() {
  if (!existsSync(pidFile)) return;
  const pid = Number(readFileSync(pidFile, 'utf8'));
  try { process.kill(pid); } catch { /* 已經結束 */ }
  rmSync(pidFile, { force: true });
}

async function waitFor(url) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < 8000) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw lastError || new Error(`打不開 ${url}`);
}

export default async function globalSetup() {
  mkdirSync(path.resolve('docs/screenshots'), { recursive: true });
  mkdirSync(path.resolve('docs/test-results'), { recursive: true });
  stopOld();
  rmSync(siteRoot, { recursive: true, force: true });
  mkdirSync(siteRoot, { recursive: true });
  const link = path.join(siteRoot, 'repo-name');
  const { symlink } = await import('node:fs/promises');
  await symlink(path.resolve('.'), link);

  const child = spawn(
    'python3',
    ['-m', 'http.server', '4174', '--bind', '127.0.0.1', '--directory', siteRoot],
    { stdio: 'ignore', detached: true },
  );
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  await waitFor('http://127.0.0.1:4174/repo-name/');
}
