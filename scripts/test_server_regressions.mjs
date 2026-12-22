import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deskwork-server-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

async function serve(root, hour, run, overrides = {}) {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const clock = path.join(root, 'clock.cjs');
  fs.writeFileSync(clock, `
    const RealDate = Date;
    let now = new RealDate(2026, 3, 10, ${hour}, 15).getTime();
    global.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    };
    process.on('message', ({ hours }) => { now += hours * 3600000; });
  `);
  const child = fork(new URL('../server.mjs', import.meta.url), [], {
    execArgv: ['--require', clock],
    env: { ...process.env, DESKWORK_PORT: String(port), DESKWORK_WORKSPACE: root,
      LOCALAPPDATA: root, DESKWORK_DATA: path.join(root, 'data'),
      DESKWORK_EXTERNAL_OLLAMA: '1', DESKWORK_OLLAMA_PORT: '11434', ...overrides },
  });
  const exit = once(child, 'exit');
  const request = (url, body, method = 'POST') => fetch(origin + url, body === undefined ? {} : {
    method, headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  async function api(...args) {
    const response = await request(...args);
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    return result;
  }
  try {
    const [message] = await Promise.race([once(child, 'message', { signal: AbortSignal.timeout(15000) }), exit]);
    assert.ok(message?.ready, 'Server exited before readiness');
    await run({ api, request, advance: hours => child.send({ hours }) });
  } finally {
    child.kill();
    await exit;
  }
}

test('Daily catch-up survives restart and wake, excludes late changes and keeps approval', async t => {
  const root = workspace(t);
  const folder = fs.mkdtempSync(path.join(root, 'reports-'));
  const daily = { root: folder, action: 'inventory', report: true, freq: 'daily', at: '09:00' };
  await serve(root, 8, async ({ api }) => {
    await api('/api/save', { ...daily, name: 'Missed' });
    await api('/api/save', { ...daily, name: 'Wake', at: '12:00' });
    await api('/api/save', { ...daily, name: 'Edit', at: '15:00' });
  });
  await serve(root, 11, async ({ api, advance }) => {
    const state = () => api('/api/state');
    const edit = (await state()).find(w => w.name === 'Edit');
    await api('/api/save', { ...daily, name: 'Edit', id: edit.id });
    await api('/api/save', { ...daily, name: 'Late' });
    await sleep(2400);
    const missed = (await state()).find(w => w.name === 'Missed');
    assert.equal(missed.history[0]?.status, 'Awaiting approval');
    advance(2);
    await sleep(2400);
    assert.equal((await state()).find(w => w.name === 'Wake').runs, 1);
  });
  await serve(root, 14, async ({ api, advance }) => {
    await sleep(2400);
    const counts = async () => Object.fromEntries((await api('/api/state')).map(w => [w.name, w.runs]));
    assert.deepEqual(await counts(), { Missed: 1, Wake: 1, Edit: 0, Late: 0 });
    advance(48);
    await sleep(2400);
    assert.deepEqual(await counts(), { Missed: 2, Wake: 2, Edit: 1, Late: 1 });
    assert.deepEqual(fs.readdirSync(folder), []);
  });
});

test('POST and PUT reject non-object JSON before dispatch', async t => {
  await serve(workspace(t), 10, async ({ request }) => {
    for (const [method, url] of [
      ['POST', '/api/save'], ['POST', '/api/workers/create'], ['POST', '/api/backup'],
      ['POST', '/api/advisor/review'], ['PUT', '/api/personal/profile'], ['PUT', '/api/calendar'],
    ]) {
      for (const body of [null, [], 'text', false, 42]) {
        const response = await request(url, body, method);
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: 'Request body must be a JSON object.' });
      }
    }
  });
});

test('Server and engine start without LOCALAPPDATA and respect data overrides', async t => {
  const root = workspace(t);
  const env = { LOCALAPPDATA: undefined, HOME: root, USERPROFILE: root, XDG_DATA_HOME: root };
  const check = async ({ api }) => assert.deepEqual(await api('/api/state'), []);
  await serve(root, 10, check, env);
  assert.ok(fs.existsSync(path.join(root, 'data', 'workspace.sqlite')));
  await serve(root, 10, check, { ...env, DESKWORK_DATA: undefined });
  assert.ok(fs.existsSync(path.join(root, 'Deskwork', 'workspace.sqlite')));
  const local = path.join(root, 'local');
  await serve(root, 10, check, { ...env, DESKWORK_DATA: undefined, LOCALAPPDATA: local });
  assert.ok(fs.existsSync(path.join(local, 'Deskwork', 'workspace.sqlite')));
});
