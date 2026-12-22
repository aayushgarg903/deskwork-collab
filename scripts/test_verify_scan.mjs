import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import scan from './verify_deskwork.js';

test('Network scan excludes only the root Graphify output directory', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'deskwork-scan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, contents = '') {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
    return target;
  }
  for (const file of ['server.mjs', 'reel.py', 'src/cloudBoost.mjs']) write(file);
  const host = 'https://unreviewed.invalid/';
  write('graphify-out/graph.html', host);
  scan(root);
  for (const file of ['graphify-out-copy/graph.html', 'src/graphify-out/file.js', 'graphify-out.js']) {
    const target = write(file, host);
    assert.throws(() => scan(root), /Review network host unreviewed\.invalid/);
    fs.unlinkSync(target);
  }
});
