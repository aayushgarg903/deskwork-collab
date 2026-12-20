import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listClientWorkspaces, readClientPitch } from '../src/clientWorkspace.mjs';

const temp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'deskwork-clients-'));
const root = path.join(temp, 'clients');
const write = (file, content) => fs.writeFileSync(file, content, 'utf8');
const touch = (file, date) => fs.utimesSync(file, date, date);
let passed = 0, skipped = 0;

function check(name, fn) {
  fn();
  passed++;
  console.log('PASS: ' + name);
}

try {
  check('missing and empty clients root', () => {
    assert.deepEqual(listClientWorkspaces(root), []);
    assert.equal(readClientPitch(root, 'clinic'), null);
    fs.mkdirSync(root);
    assert.deepEqual(listClientWorkspaces(root), []);
    assert.equal(readClientPitch(root, 'clinic'), null);
  });

  const older = path.join(root, 'older-clinic');
  const clinic = path.join(root, 'clinic_2');
  fs.mkdirSync(older);
  fs.mkdirSync(path.join(clinic, 'site'), { recursive: true });
  write(path.join(clinic, 'profile.json'), '{}');
  write(path.join(clinic, 'site', 'index.html'), '<h1>Clinic</h1>');
  const pitch = '# Clinic pitch\nHello! नमस्ते\n';
  write(path.join(clinic, 'pitch.md'), pitch);
  const oldDate = new Date('2024-01-01T00:00:00Z');
  const newDate = new Date('2024-02-01T00:00:00Z');
  for (const file of [older, clinic, path.join(clinic, 'site'),
    path.join(clinic, 'profile.json'), path.join(clinic, 'site', 'index.html')]) {
    touch(file, oldDate);
  }
  touch(path.join(clinic, 'pitch.md'), newDate);

  check('detect artifacts, build preview URL, sort by newest artifact', () => {
    assert.deepEqual(listClientWorkspaces(root), [
      { slug: 'clinic_2', hasProfile: true, hasSite: true, hasPitch: true,
        previewUrl: '/preview/clinic_2/', updatedAt: newDate.toISOString() },
      { slug: 'older-clinic', hasProfile: false, hasSite: false, hasPitch: false,
        previewUrl: null, updatedAt: oldDate.toISOString() }
    ]);
  });

  check('readClientPitch returns exact UTF-8 and null for missing pitch', () => {
    assert.deepEqual(readClientPitch(root, 'clinic_2'), { slug: 'clinic_2', content: pitch });
    assert.equal(readClientPitch(root, 'older-clinic'), null);
    assert.equal(readClientPitch(root, 'missing'), null);
  });

  check('ignore hidden entries, invalid names and non-directories; reject traversal', () => {
    for (const name of ['.hidden', 'UPPER', 'bad.name', 'con', 'a'.repeat(64)]) {
      // Windows cannot create device-name directories; slug rejection is still tested.
      if (process.platform === 'win32' && name === 'con') continue;
      fs.mkdirSync(path.join(root, name));
    }
    write(path.join(root, 'plain-file'), 'x');
    assert.deepEqual(listClientWorkspaces(root).map(client => client.slug), ['clinic_2', 'older-clinic']);
    for (const slug of ['..', '../clinic_2', 'clinic_2/../clinic_2', '..\\clinic_2',
      path.resolve(clinic), '.hidden', 'UPPER', 'con', 'clinic_2\n', '%2e%2e', null, {}]) {
      assert.equal(readClientPitch(root, slug), null);
    }
    assert.deepEqual(listClientWorkspaces(root + '/..' + '/clients'), []);
  });

  check('ignore directories pretending to be artifact files', () => {
    fs.mkdirSync(path.join(older, 'profile.json'));
    fs.mkdirSync(path.join(older, 'pitch.md'));
    fs.mkdirSync(path.join(older, 'site', 'index.html'), { recursive: true });
    const summary = listClientWorkspaces(root).find(client => client.slug === 'older-clinic');
    assert.equal(summary.hasProfile, false);
    assert.equal(summary.hasPitch, false);
    assert.equal(summary.hasSite, false);
    assert.equal(summary.previewUrl, null);
    assert.equal(readClientPitch(root, 'older-clinic'), null);
  });

  const outside = path.join(temp, 'outside');
  fs.mkdirSync(outside);
  write(path.join(outside, 'pitch.md'), 'outside secret');
  write(path.join(outside, 'index.html'), 'outside page');
  write(path.join(outside, 'profile.json'), '{}');

  check('reject hard-linked pitches', () => {
    const hard = path.join(root, 'hard-link');
    fs.mkdirSync(hard);
    fs.linkSync(path.join(outside, 'pitch.md'), path.join(hard, 'pitch.md'));
    assert.equal(readClientPitch(root, 'hard-link'), null);
    assert.equal(listClientWorkspaces(root).find(client => client.slug === 'hard-link').hasPitch, false);
  });

  // Directory links use junctions on Windows, which do not normally need admin
  // privileges. File symlinks can require Developer Mode or elevated privileges.
  const dirLink = (target, file) => fs.symlinkSync(target, file, process.platform === 'win32' ? 'junction' : 'dir');
  check('reject linked client directories, site directories, and root/ancestor links', () => {
    dirLink(outside, path.join(root, 'linked-client'));
    const linkedSite = path.join(root, 'linked-site');
    fs.mkdirSync(linkedSite);
    dirLink(outside, path.join(linkedSite, 'site'));
    assert.equal(listClientWorkspaces(root).some(client => client.slug === 'linked-client'), false);
    assert.equal(readClientPitch(root, 'linked-client'), null);
    assert.equal(listClientWorkspaces(root).find(client => client.slug === 'linked-site').hasSite, false);
    const rootLink = path.join(temp, 'root-link');
    dirLink(root, rootLink);
    assert.deepEqual(listClientWorkspaces(rootLink), []);
    assert.equal(readClientPitch(rootLink, 'clinic_2'), null);
    const parentLink = path.join(temp, 'parent-link');
    dirLink(temp, parentLink);
    assert.deepEqual(listClientWorkspaces(path.join(parentLink, 'clients')), []);
    assert.equal(readClientPitch(path.join(parentLink, 'clients'), 'clinic_2'), null);
  });

  const linkedFiles = path.join(root, 'linked-files');
  fs.mkdirSync(path.join(linkedFiles, 'site'), { recursive: true });
  try {
    fs.symlinkSync(path.join(outside, 'pitch.md'), path.join(linkedFiles, 'pitch.md'), 'file');
    fs.symlinkSync(path.join(outside, 'profile.json'), path.join(linkedFiles, 'profile.json'), 'file');
    fs.symlinkSync(path.join(outside, 'index.html'), path.join(linkedFiles, 'site', 'index.html'), 'file');
    check('reject symlinked files even inside a valid client', () => {
      const summary = listClientWorkspaces(root).find(client => client.slug === 'linked-files');
      assert.equal(summary.hasProfile, false);
      assert.equal(summary.hasSite, false);
      assert.equal(summary.hasPitch, false);
      assert.equal(summary.previewUrl, null);
      assert.equal(readClientPitch(root, 'linked-files'), null);
    });
  } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(error.code)) throw error;
    skipped++;
    console.log('SKIP: file symlinks require Windows Developer Mode or sufficient privileges');
  }
  console.log(passed + ' passed, ' + skipped + ' skipped');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
