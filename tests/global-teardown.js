import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

export default async function globalTeardown() {
  const pidFile = path.resolve('tests/.subpath.pid');
  if (!existsSync(pidFile)) return;
  const pid = Number(readFileSync(pidFile, 'utf8'));
  try { process.kill(pid); } catch { /* 已經結束 */ }
  rmSync(pidFile, { force: true });
}
