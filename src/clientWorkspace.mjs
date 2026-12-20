import fs from 'node:fs';
import path from 'node:path';

// Match the worker output contract, including Windows device names.
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const validSlug = slug => typeof slug === 'string'
  && /^[a-z0-9][a-z0-9_-]{0,62}$/.test(slug)
  && !/[^a-z0-9_-]/.test(slug)
  && !reserved.test(slug);

const unavailable = error => [
  'ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP', 'EBUSY', 'ESTALE'
].includes(error?.code);

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '' && relative !== '..'
    && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// A native realpath must agree with the lexical path. This rejects redirected
// ancestors as well as symlinks/junctions at the final path component.
function safeStat(target, type) {
  try {
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()
      || (type === 'dir' ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
      || path.relative(target, fs.realpathSync.native(target)) !== '') return null;
    return stat;
  } catch (error) {
    if (unavailable(error)) return null;
    throw error;
  }
}

function rootPath(clientsRoot) {
  if (typeof clientsRoot !== 'string' || !clientsRoot.length
    || clientsRoot.includes('\0')
    || clientsRoot.split(/[/\\]/).includes('..')) return null;
  const root = path.resolve(clientsRoot);
  return safeStat(root, 'dir') ? root : null;
}

function clientPath(root, slug) {
  if (!validSlug(slug)) return null;
  const client = path.join(root, slug);
  return inside(root, client) && safeStat(client, 'dir') ? client : null;
}

function artifact(root, target, type = 'file') {
  return inside(root, target) ? safeStat(target, type) : null;
}

/**
 * Read-only inventory. updatedAt is an ISO timestamp based on the newest
 * directory or recognized artifact mtime (not a recursive crawl of assets).
 * Missing or unsafe roots return an empty array; unsafe entries are ignored.
 */
export function listClientWorkspaces(clientsRoot) {
  const root = rootPath(clientsRoot);
  if (!root) return [];

  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (unavailable(error)) return [];
    throw error;
  }

  const summaries = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const slug = entry.name;
    const client = clientPath(root, slug);
    if (!client) continue;
    const clientStat = safeStat(client, 'dir');
    if (!clientStat) continue;

    const profile = artifact(root, path.join(client, 'profile.json'));
    const siteDir = path.join(client, 'site');
    const site = artifact(root, siteDir, 'dir');
    const index = site ? artifact(root, path.join(siteDir, 'index.html')) : null;
    const pitch = artifact(root, path.join(client, 'pitch.md'));
    if (!safeStat(client, 'dir')) continue;

    summaries.push({
      slug,
      hasProfile: Boolean(profile),
      hasSite: Boolean(index),
      hasPitch: Boolean(pitch),
      previewUrl: index ? '/preview/' + slug + '/' : null,
      updatedAt: new Date(Math.max(...[clientStat, profile, site, index, pitch]
        .filter(Boolean).map(stat => stat.mtimeMs))).toISOString()
    });
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)
    || a.slug.localeCompare(b.slug));
}

function sameFile(a, b) {
  return Boolean(a && b && a.dev === b.dev && a.ino === b.ino);
}

/**
 * Return a local pitch as UTF-8, or null for missing/unsafe clients and files.
 * Do not follow a symlink at open time where the platform supports NOFOLLOW.
 * Confirm the open descriptor refers to the validated regular file.
 */
export function readClientPitch(clientsRoot, slug) {
  const root = rootPath(clientsRoot);
  if (!root) return null;
  const client = clientPath(root, slug);
  if (!client) return null;
  const file = path.join(client, 'pitch.md');
  const before = artifact(root, file);
  if (!before) return null;

  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY
      | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || !sameFile(before, opened)
      || !sameFile(opened, artifact(root, file))) return null;

    const content = fs.readFileSync(fd, 'utf8');
    if (!sameFile(opened, artifact(root, file))) return null;
    return { slug, content };
  } catch (error) {
    if (unavailable(error)) return null;
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
