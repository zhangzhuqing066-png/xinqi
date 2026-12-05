import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const projectDirectory = fileURLToPath(new URL('.', import.meta.url));
const serverFile = fileURLToPath(new URL('./server.mjs', import.meta.url));
const address = 'http://127.0.0.1:8787';

async function running() {
  try {
    const response = await fetch(`${address}/api/health`, {
      signal: AbortSignal.timeout(450),
    });
    const health = response.ok && await response.json();
    return health?.ok === true && health.app === 'xinqi';
  } catch {
    return false;
  }
}

async function launch() {
  if (Number(process.versions.node.split('.')[0]) < 24) {
    throw new Error('请使用 Node.js 24 或更高版本打开「心栖」。');
  }

  if (!await running()) {
    const server = spawn(process.execPath, [serverFile], {
      cwd: projectDirectory,
      detached: true,
      env: { ...process.env, HOST: '127.0.0.1', PORT: '8787' },
      stdio: 'ignore',
      windowsHide: true,
    });
    let launchError = false;
    server.on('error', () => { launchError = true; });
    server.unref();
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await running()) break;
      if (launchError) throw new Error('无法启动「心栖」。');
      await delay(150);
    }
    if (!await running()) throw new Error('「心栖」暂时无法启动。请关闭占用 8787 端口的程序，再打开一次。');
  }

  if (process.argv.includes('--no-browser')) {
    process.stdout.write(`${address}\n`);
    return;
  }
  const browser = spawn('explorer.exe', [address], { stdio: 'ignore', windowsHide: true });
  browser.on('error', () => {
    process.stderr.write(`请在浏览器打开 ${address}\n`);
    process.exitCode = 1;
  });
}

launch().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
