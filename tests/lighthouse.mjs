import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const port = 4180;
const outDir = path.resolve('docs/test-results');
mkdirSync(outDir, { recursive: true });

function waitFor(url) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const response = await fetch(url);
        if (response.ok) {
          resolve();
          return;
        }
      } catch { /* 伺服器還沒起來 */ }
      if (Date.now() - started > 8000) reject(new Error(`打不開 ${url}`));
      else setTimeout(tick, 150);
    };
    tick();
  });
}

const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
  stdio: 'ignore',
});

try {
  await waitFor(`http://127.0.0.1:${port}/`);
  const chromePath = chromium.executablePath();
  const output = path.join(outDir, 'lighthouse.json');
  const args = [
    '--yes',
    'lighthouse@12',
    `http://127.0.0.1:${port}/`,
    `--chrome-path=${chromePath}`,
    '--quiet',
    '--output=json',
    `--output-path=${output}`,
    '--only-categories=pwa',
    '--form-factor=mobile',
    '--screenEmulation.mobile',
    '--chrome-flags=--headless=new --no-sandbox',
  ];
  const exitCode = await new Promise((resolve) => {
    const child = spawn('npx', args, { stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 1));
  });
  const summaryPath = path.join(outDir, 'lighthouse-summary.txt');
  let summary = `lighthouse exit ${exitCode}\n`;
  try {
    const report = JSON.parse(await (await import('node:fs')).promises.readFile(output, 'utf8'));
    const audits = report.audits || {};
    const interesting = ['installable-manifest', 'service-worker', 'works-offline', 'maskable-icon', 'apple-touch-icon', 'themed-omnibox', 'viewport', 'splash-screen'];
    summary += `categories: ${Object.keys(report.categories || {}).join(', ') || '(none)'}\n`;
    if (report.categories && report.categories.pwa) summary += `pwa score: ${report.categories.pwa.score}\n`;
    for (const id of interesting) {
      if (!audits[id]) continue;
      summary += `${id}: ${audits[id].score} ${audits[id].title}\n`;
    }
  } catch (error) {
    summary += `無法讀取 lighthouse 報告：${error.message}\n`;
  }
  const local = localInstallability();
  summary += '\nLighthouse 12 已移除 PWA 分類，下面是同等的本機安裝性檢查。\n';
  for (const item of local) summary += `${item.pass ? 'PASS' : 'FAIL'} ${item.name}\n`;
  writeFileSync(path.join(outDir, 'installability.json'), `${JSON.stringify({ lighthouseVersion: 'see lighthouse.json', checks: local }, null, 2)}\n`);
  writeFileSync(summaryPath, summary);
  console.log(summary);
  if (exitCode !== 0) process.exitCode = exitCode;
  if (local.some((item) => !item.pass)) process.exitCode = 1;
} finally {
  server.kill();
}

function pngSize(file) {
  const bytes = readFileSync(file);
  if (bytes.length < 24 || bytes[0] !== 0x89 || bytes.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`${file} 不是 PNG`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function localInstallability() {
  const html = readFileSync('index.html', 'utf8');
  const sw = readFileSync('sw.js', 'utf8');
  const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
  const checks = [];
  const check = (name, pass) => checks.push({ name, pass: Boolean(pass) });

  check('manifest 可解析，name 為零用記', manifest.name === '零用記' && manifest.short_name === '零用記');
  check('start_url 與 scope 為相對路徑 ./', manifest.start_url === './' && manifest.scope === './');
  check('display 為 standalone', manifest.display === 'standalone');
  check('lang 為 zh-Hant', manifest.lang === 'zh-Hant');
  const icons = manifest.icons || [];
  const findIcon = (size, purpose) => icons.find((icon) => icon.sizes === size && String(icon.purpose || '').includes(purpose));
  for (const spec of [
    ['192x192', 'any', 'icons/icon-192.png', 192],
    ['512x512', 'any', 'icons/icon-512.png', 512],
    ['512x512', 'maskable', 'icons/icon-maskable-512.png', 512],
  ]) {
    const icon = findIcon(spec[0], spec[1]);
    let sizeOk = false;
    if (icon && icon.src.startsWith('./')) {
      const file = icon.src.slice(2);
      const size = pngSize(file);
      sizeOk = file === spec[2] && size.width === spec[3] && size.height === spec[3];
    }
    check(`圖示 ${spec[0]} ${spec[1]}`, sizeOk);
  }
  const apple = pngSize('icons/icon-180.png');
  check('apple-touch-icon 180×180 PNG', apple.width === 180 && apple.height === 180);
  check('viewport-fit=cover', html.includes('viewport-fit=cover'));
  check('apple-mobile-web-app-capable', html.includes('name="apple-mobile-web-app-capable" content="yes"'));
  check('apple-mobile-web-app-status-bar-style', html.includes('apple-mobile-web-app-status-bar-style'));
  check('manifest 連結為相對路徑', html.includes('href="./manifest.json"'));
  check('service worker 快取有版本號', /const CACHE = 'lingyong-ji-v\d+'/.test(sw));
  check('service worker 會清掉舊快取', sw.includes("key.startsWith('lingyong-ji-')") && sw.includes('caches.delete'));
  check('service worker 預先快取 app shell', ['./index.html', './css/app.css', './js/app.js', './manifest.json', './icons/icon-192.png'].every((asset) => sw.includes(asset)));
  return checks;
}
