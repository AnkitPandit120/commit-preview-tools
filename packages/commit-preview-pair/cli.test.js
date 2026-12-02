import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./cli.js', import.meta.url));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

async function ports(count) {
  const servers = Array.from({ length: count }, () => createServer().listen(0, '127.0.0.1'));
  await Promise.all(servers.map(server => once(server, 'listening')));
  const values = servers.map(server => server.address().port);
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
  return values;
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'commit-pair-fixture-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  writeFileSync(join(root, 'package.json'), '{"scripts":{"dev":"node server.cjs"}}');
  const file = join(root, 'server.cjs');
  for (const label of ['Old', 'New']) {
    writeFileSync(file, "require('node:http').createServer((req,response)=>response.end('<h1>" + label +
      "</h1>')).listen(Number(process.env.PORT),process.env.HOST)");
    git(root, 'add', '.');
    git(root, 'commit', '-qm', label);
  }
  return root;
}

test('starts both actual revisions, leaves local edits intact, and cleans up', { timeout: 15000 }, async t => {
  const root = fixture(t);
  const dirty = join(root, 'server.cjs');
  writeFileSync(dirty, 'local edit\n');
  const [before, after] = await ports(2);
  const child = spawn(process.execPath, [
    cli, 'HEAD~1', 'HEAD', '--mode', 'env', '--no-install', '--timeout', '8',
    '--before-port', String(before), '--after-port', String(after), '--diff-file', 'review.patch'
  ], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await closed;
  });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.includes('READY before=')) resolve();
    });
    child.stderr.on('data', chunk => { output += chunk; });
    closed.then(([code]) => reject(new Error('CLI exited ' + code + ': ' + output)));
  });
  await ready;
  assert.match(await (await fetch('http://127.0.0.1:' + before)).text(), /Old/);
  assert.match(await (await fetch('http://127.0.0.1:' + after)).text(), /New/);
  assert.match(readFileSync(join(root, 'review.patch'), 'utf8'), /\+.*<h1>New/);
  assert.equal(readFileSync(dirty, 'utf8'), 'local edit\n');
  child.kill('SIGINT');
  assert.deepEqual(await closed, [0, null]);
  assert.equal(git(root, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
  await assert.rejects(fetch('http://127.0.0.1:' + before));
  await assert.rejects(fetch('http://127.0.0.1:' + after));
});

test('code-only resolves refs and refuses to overwrite the patch', t => {
  const root = fixture(t);
  const options = { cwd: root, encoding: 'utf8', stdio: 'pipe' };
  const output = execFileSync(process.execPath, [cli, 'HEAD~1', '--code-only', '--diff-file', 'a.patch'], options);
  assert.match(output, /server\.cjs/);
  assert.throws(() => execFileSync(process.execPath, [cli, 'HEAD~1', '--code-only', '--diff-file', 'a.patch'], options), /EEXIST/);
});

test('fails early when ports are occupied or duplicate', async t => {
  const root = fixture(t);
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = String(server.address().port);
  const options = { cwd: root, encoding: 'utf8', stdio: 'pipe' };
  assert.throws(() => execFileSync(process.execPath, [cli, 'HEAD~1', '--before-port', port, '--after-port', port], options), /distinct/);
  const [free] = await ports(1);
  assert.throws(() => execFileSync(process.execPath, [cli, 'HEAD~1', '--before-port', port,
    '--after-port', String(free)], options), /EADDRINUSE/);
  assert.equal(git(root, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
});
