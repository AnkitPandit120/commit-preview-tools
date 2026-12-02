#!/usr/bin/env node
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const help = `commit-preview-pair <before-ref> [after-ref=HEAD] [options]

  --before-port <port>   Loopback port for the older ref (default 4173)
  --after-port <port>    Loopback port for the newer ref (default 4174)
  --app-dir <path>       App directory relative to each worktree root
  --script <name>        npm run script in both refs (default dev)
  --mode <mode>          vite or env (default vite)
  --no-install           Skip npm ci --ignore-scripts
  --health-path <path>   Local route used for readiness (default /)
  --timeout <seconds>    Server readiness timeout (default 60)
  --diff-file <file>     Write unified Git diff to a new file
  --code-only            Show changed files without starting servers
  --help / --version     Print help or version

Use Ctrl+C to stop the preview and remove its temporary checkouts.`;

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function positiveInteger(value, label, max) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) {
    throw new Error(label + ' must be between 1 and ' + max + '.');
  }
  return Number(value);
}

async function checkPort(port) {
  const server = createServer();
  server.listen(port, '127.0.0.1');
  try {
    await once(server, 'listening');
  } catch (error) {
    throw new Error('Cannot reserve port ' + port + ' (' + error.code + ').');
  }
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

function ensureInside(tree, subdirectory) {
  const directory = realpathSync(resolve(tree, subdirectory));
  const path = relative(realpathSync(tree), directory);
  if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) {
    throw new Error('--app-dir must resolve inside the checkout.');
  }
  return directory;
}

function start(args, cwd, env, children) {
  const process = spawn('npm', args, { cwd, env, detached: true, stdio: 'inherit' });
  const child = { process, finished: false, error: null };
  child.done = new Promise(resolve => {
    process.once('error', error => {
      child.error = error;
      child.finished = true;
      resolve(1);
    });
    process.once('exit', code => {
      child.finished = true;
      resolve(code ?? 1);
    });
  });
  children.push(child);
  return child;
}

function terminate(child, signal) {
  const pid = child.process.pid;
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function ready(url, child, deadline, signal) {
  while (Date.now() < deadline && !signal.aborted) {
    if (child.finished) throw new Error('Server exited before becoming ready at ' + url + '.');
    try {
      const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(1200) });
      await response.body?.cancel();
      if (response.status >= 200 && response.status < 400 && !child.finished) return;
    } catch {
      // The process may still be starting.
    }
    await delay(150);
  }
  signal.throwIfAborted();
  throw new Error('Timed out waiting for a successful response from ' + url + '.');
}

async function run(before, after, options) {
  const root = git(process.cwd(), 'rev-parse', '--show-toplevel').trim();
  const commits = [before, after].map(ref =>
    git(root, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim());
  const diffOptions = ['--no-ext-diff', '--no-textconv'];
  const stat = git(root, 'diff', ...diffOptions, '--stat', ...commits, '--');
  if (options['diff-file']) {
    const patch = git(root, 'diff', ...diffOptions, '--binary', ...commits, '--');
    writeFileSync(resolve(options['diff-file']), patch, { flag: 'wx' });
  }
  console.log('Before ' + commits[0] + '\nAfter  ' + commits[1]);
  console.log(stat.trimEnd() || 'No committed changes.');
  if (options['code-only']) return;
  if (process.platform === 'win32') throw new Error('Live preview requires macOS or Linux.');

  const ports = [
    positiveInteger(options['before-port'], '--before-port', 65535),
    positiveInteger(options['after-port'], '--after-port', 65535)
  ];
  if (ports[0] === ports[1]) throw new Error('Choose two distinct ports.');
  if (!['vite', 'env'].includes(options.mode)) throw new Error('Choose vite or env mode.');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(options.script)) throw new Error('Invalid npm script name.');
  if (isAbsolute(options['app-dir'])) throw new Error('--app-dir must be relative.');
  const path = options['health-path'];
  if (!path.startsWith('/') || /^\/[/\\]/.test(path)) throw new Error('Choose a local --health-path.');
  const timeout = positiveInteger(options.timeout, '--timeout', 900) * 1000;
  for (const port of ports) await checkPort(port);

  const temp = mkdtempSync(join(tmpdir(), 'commit-preview-'));
  const controller = new AbortController();
  const signal = controller.signal;
  const trees = [];
  const children = [];
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const stopped = new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  async function untilStopped(result) {
    return Promise.race([result, stopped]);
  }
  try {
    const servers = [];
    for (const [index, label] of ['before', 'after'].entries()) {
      const tree = join(temp, label);
      git(root, 'worktree', 'add', '--detach', tree, commits[index]);
      trees.push(tree);
      const cwd = ensureInside(tree, options['app-dir']);
      const env = { ...process.env, PORT: String(ports[index]), HOST: '127.0.0.1', BROWSER: 'none' };
      if (!options['no-install']) {
        const install = start(['ci', '--ignore-scripts', '--no-fund', '--no-audit'], cwd, env, children);
        const result = await untilStopped(install.done);
        if (signal.aborted) return;
        if (result !== 0) throw new Error('Dependency installation failed in ' + label + '.');
      }
      const args = ['run', options.script];
      if (options.mode === 'vite') {
        args.push('--', '--host', '127.0.0.1', '--port', String(ports[index]), '--strictPort');
      }
      servers.push(start(args, cwd, env, children));
    }
    const urls = ports.map(port => 'http://127.0.0.1:' + port);
    await Promise.all(servers.map((server, i) => ready(urls[i] + path, server, Date.now() + timeout, signal)));
    console.log('READY before=' + urls[0] + ' after=' + urls[1]);
    await untilStopped(Promise.race(servers.map(server => server.done)));
    if (!signal.aborted) throw new Error('A preview server stopped unexpectedly.');
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    for (const child of children) terminate(child, 'SIGTERM');
    if (children.length) await delay(250);
    for (const child of children) terminate(child, 'SIGKILL');
    let removeFailed = false;
    for (const tree of trees.reverse()) {
      try {
        git(root, 'worktree', 'remove', '--force', tree);
      } catch {
        removeFailed = true;
        console.error('Temporary worktree retained at ' + tree + '.');
      }
    }
    if (!removeFailed) rmSync(temp, { recursive: true, force: true });
    else process.exitCode = 1;
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    'before-port': { type: 'string', default: '4173' }, 'after-port': { type: 'string', default: '4174' },
    'app-dir': { type: 'string', default: '.' }, script: { type: 'string', default: 'dev' },
    mode: { type: 'string', default: 'vite' }, 'no-install': { type: 'boolean' },
    'health-path': { type: 'string', default: '/' }, timeout: { type: 'string', default: '60' },
    'diff-file': { type: 'string' }, 'code-only': { type: 'boolean' }
  } });
  if (values.help) console.log(help);
  else if (values.version) console.log('0.1.0');
  else {
    const [before, after = 'HEAD', extra] = positionals;
    if (!before || extra) throw new Error('Provide one or two Git refs. See --help.');
    await run(before, after, values);
  }
} catch (error) {
  console.error('commit-preview-pair: ' + error.message);
  process.exitCode = 1;
}
