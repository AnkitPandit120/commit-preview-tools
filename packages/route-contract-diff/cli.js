#!/usr/bin/env node
import { parse } from 'parse5';
import { parseArgs } from 'node:util';

const help = `route-contract-diff --before <origin> --after <origin> --route <path> [--route <path> ...]

  --format <format>   text, json, or markdown (default text)
  --check             Exit 1 when any compared route changes
  --help / --version  Print help or version

Use HTTP loopback origins and explicitly list the routes to compare.`;

function originFor(input) {
  const url = new URL(input);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use a bare HTTP loopback origin such as http://127.0.0.1:4173.');
  }
  return url.origin;
}

function urlFor(origin, route) {
  if (!route.startsWith('/') || /[\\\x00-\x20\x7f]/.test(route)) {
    throw new Error('Routes must start with a slash and use URL-encoded characters.');
  }
  const url = new URL(route, origin);
  if (url.origin !== origin || url.hash) throw new Error('Use a local route without a fragment.');
  return url;
}

function textOf(node) {
  if (node.nodeName === '#text') return node.value;
  if (['script', 'style', 'template'].includes(node.nodeName)) return '';
  return node.childNodes?.map(textOf).join('') ?? '';
}

function outline(html) {
  let title = null;
  const headings = [];
  const document = parse(html, { scriptingEnabled: true });
  function visit(node) {
    if (node.nodeName === 'title' && title === null) title = textOf(node).replace(/\s+/g, ' ').trim();
    if (/^h[12]$/.test(node.nodeName)) {
      headings.push([node.nodeName, textOf(node).replace(/\s+/g, ' ').trim()]);
    }
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(document);
  return { title, headings };
}

async function limitedBody(response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 2 * 1024 * 1024) throw new Error('HTML exceeds the 2 MiB comparison limit.');
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function redirect(location, url) {
  if (!location) return null;
  try {
    const target = new URL(location, url);
    if (target.origin === url.origin) return target.pathname + target.search + target.hash;
    return target.href;
  } catch {
    return location;
  }
}

async function inspect(url) {
  let response;
  try {
    response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
  } catch (error) {
    throw new Error('Could not fetch ' + url.origin + url.pathname + ' (' + (error.cause?.code ?? error.name) + ').');
  }
  const state = { status: response.status, redirect: null, title: null, headings: [] };
  if (response.status >= 300 && response.status < 400) {
    state.redirect = redirect(response.headers.get('location'), url);
    await response.body?.cancel();
  } else if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'text/html') {
    Object.assign(state, outline(await limitedBody(response)));
  } else {
    await response.body?.cancel();
  }
  return state;
}

function render(report, format) {
  if (format === 'json') return JSON.stringify(report, null, 2);
  const lines = [report.changedRoutes + ' of ' + report.routes.length + ' route(s) changed.'];
  for (const { route, before, after, changes } of report.routes) {
    lines.push(JSON.stringify(route) + ' · ' + before.status + ' → ' + after.status);
    for (const field of changes) {
      lines.push('  ' + field + ' · ' + JSON.stringify(before[field]) + ' → ' + JSON.stringify(after[field]));
    }
  }
  const clean = lines.map(line => line.replace(/[\x00-\x1f\x7f-\x9f]/g, '?')).join('\n');
  return format === 'markdown' ? '### Route contract diff\n\n    ' + clean.replaceAll('\n', '\n    ') : clean;
}

try {
  const { values } = parseArgs({ options: {
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    before: { type: 'string' }, after: { type: 'string' }, route: { type: 'string', multiple: true },
    format: { type: 'string', default: 'text' }, check: { type: 'boolean' }
  } });
  if (values.help) console.log(help);
  else if (values.version) console.log('0.1.0');
  else {
    if (!values.before || !values.after || !values.route?.length) {
      throw new Error('Provide both origins and at least one --route.');
    }
    if (!['text', 'json', 'markdown'].includes(values.format)) throw new Error('Invalid --format.');
    const beforeOrigin = originFor(values.before);
    const afterOrigin = originFor(values.after);
    const routes = [];
    const pairs = [...new Set(values.route)].map(route => ({
      route, left: urlFor(beforeOrigin, route), right: urlFor(afterOrigin, route)
    }));
    for (const { route, left, right } of pairs) {
      const [before, after] = await Promise.all([inspect(left), inspect(right)]);
      const changes = ['status', 'redirect', 'title', 'headings'].filter(field =>
        JSON.stringify(before[field]) !== JSON.stringify(after[field]));
      routes.push({ route, before, after, changes });
    }
    const report = { version: 1, changedRoutes: routes.filter(item => item.changes.length).length, routes };
    console.log(render(report, values.format));
    if (values.check && report.changedRoutes) process.exitCode = 1;
  }
} catch (error) {
  console.error('route-contract-diff: ' + error.message.replace(/[\x00-\x1f\x7f-\x9f]/g, '?'));
  process.exitCode = 2;
}
