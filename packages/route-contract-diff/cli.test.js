import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('./cli.js', import.meta.url));

async function server(t, handle) {
  const instance = createServer(handle).listen(0, '127.0.0.1');
  await once(instance, 'listening');
  t.after(() => new Promise(resolve => instance.close(resolve)));
  return 'http://127.0.0.1:' + instance.address().port;
}

async function run(...args) {
  const child = spawn(process.execPath, [cli, ...args]);
  let output = '';
  let error = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { error += chunk; });
  const [status] = await once(child, 'close');
  return { status, output, error };
}

test('reports HTTP, first redirect, and parsed HTML differences without following redirects', async t => {
  const origin = async newer => server(t, (req, res) => {
    if (req.url === '/unvisited') throw new Error('Redirect must not be followed');
    if (req.url === '/go') {
      res.writeHead(newer ? 307 : 302, { Location: '/unvisited' }).end();
    } else if (req.url === '/page') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(newer ? '<title>A &amp; B</title><h1> New <em>heading</em></h1>' :
        '<title>Old</title><h1> Old heading</h1>');
    } else res.writeHead(204).end();
  });
  const before = await origin(false);
  const after = await origin(true);
  const result = await run('--before', before, '--after', after, '--route', '/go',
    '--route', '/page', '--route', '/same', '--check', '--format', 'json');
  assert.equal(result.status, 1, result.error);
  const report = JSON.parse(result.output);
  assert.equal(report.changedRoutes, 2);
  assert.deepEqual(report.routes[0].changes, ['status']);
  assert.equal(report.routes[0].after.redirect, '/unvisited');
  assert.deepEqual(report.routes[1].changes, ['title', 'headings']);
  assert.equal(report.routes[1].after.title, 'A & B');
  assert.deepEqual(report.routes[1].after.headings, [['h1', 'New heading']]);
  assert.deepEqual(report.routes[2].changes, []);
});

test('rejects remote origins and absolute-path overrides before any request', async t => {
  let requested = false;
  const local = await server(t, (req, res) => { requested = true; res.end(); });
  assert.equal((await run('--before', local, '--after', 'http://example.com', '--route', '/')).status, 2);
  assert.equal((await run('--before', local, '--after', local, '--route', '//example.com')).status, 2);
  assert.equal(requested, false);
});

test('normalizes same-origin absolute redirects and produces a passing Markdown check', async t => {
  const local = await server(t, (req, res) => {
    res.writeHead(302, { Location: 'http://' + req.headers.host + '/next?q=1' }).end();
  });
  const second = await server(t, (req, res) => res.writeHead(302, { Location: '/next?q=1' }).end());
  const result = await run('--before', local, '--after', second, '--route', '/',
    '--format', 'markdown', '--check');
  assert.equal(result.status, 0, result.error);
  assert.match(result.output, /0 of 1 route/);
});
