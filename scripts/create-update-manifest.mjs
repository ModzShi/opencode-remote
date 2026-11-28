#!/usr/bin/env node
/*
 * Gera o manifest do Expo Updates (protocolo 1) a partir do `expo export`.
 * O GitHub Pages serve JSON estático; o app não precisa de headers especiais.
 */
import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const value = process.argv[index];
  if (!value.startsWith('--')) continue;
  const [key, inline] = value.slice(2).split('=');
  args.set(key, inline ?? process.argv[index + 1]);
  if (inline === undefined) index += 1;
}

const dir = path.resolve(args.get('dir') || 'dist');
const publicUrl = String(args.get('url') || '').replace(/\/+$/, '');
const runtimeVersion = args.get('runtime-version');
const scopeKey = args.get('scope-key') || 'opencode-remote';
const appJsonPath = path.resolve(args.get('app-json') || 'app.json');

if (!publicUrl) {
  console.error('Uso: node scripts/create-update-manifest.mjs --dir dist --url https://.../updates');
  process.exit(1);
}

const metadata = JSON.parse(await readFile(path.join(dir, 'metadata.json'), 'utf8'));
const ios = metadata?.fileMetadata?.ios;
if (!ios?.bundle) {
  console.error('metadata.json não tem fileMetadata.ios.bundle');
  process.exit(1);
}

const appJson = JSON.parse(await readFile(appJsonPath, 'utf8'));
const version = runtimeVersion || appJson?.expo?.version;
if (!version) {
  console.error('runtimeVersion ausente (use --runtime-version ou app.json version)');
  process.exit(1);
}

const posix = (value) => String(value).replace(/\\/g, '/').replace(/^\/+/, '');
const mime = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  json: 'application/json',
  hbc: 'application/javascript',
  js: 'application/javascript',
};

async function assetInfo(filePath, ext) {
  const absolute = path.join(dir, filePath);
  const bytes = await readFile(absolute);
  const info = await stat(absolute);
  if (info.size === 0) throw new Error(`asset vazio: ${filePath}`);
  return {
    key: posix(filePath),
    url: `${publicUrl}/${posix(filePath)}`,
    hash: createHash('sha256').update(bytes).digest('base64url'),
    ext: String(ext || path.extname(filePath).slice(1) || 'bin').replace(/^\./, '').toLowerCase(),
  };
}

const launch = await assetInfo(ios.bundle);
const assets = [];
for (const item of Array.isArray(ios.assets) ? ios.assets : []) {
  if (!item?.path) continue;
  const info = await assetInfo(item.path, item.ext);
  assets.push({
    key: info.key,
    url: info.url,
    hash: info.hash,
    contentType: mime[info.ext] || 'application/octet-stream',
    fileExtension: info.ext,
  });
}

const digest = createHash('sha256')
  .update(launch.hash)
  .update(assets.map((item) => item.hash).join(':'))
  .digest('hex')
  .slice(0, 32);
const uuidBytes = Buffer.from(digest, 'hex');
uuidBytes[6] = (uuidBytes[6] & 0x0f) | 0x50;
uuidBytes[8] = (uuidBytes[8] & 0x3f) | 0x80;
const hex = uuidBytes.toString('hex');
const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

const manifest = {
  id,
  createdAt: new Date().toISOString(),
  runtimeVersion: String(version),
  launchAsset: {
    key: launch.key,
    url: launch.url,
    hash: launch.hash,
    contentType: mime[launch.ext] || 'application/javascript',
  },
  assets,
  metadata: {},
  extra: {
    scopeKey,
    expoClient: {
      name: appJson?.expo?.name || 'OpenCode Remote',
      slug: appJson?.expo?.slug || 'opencode-remote',
      version: String(appJson?.expo?.version || version),
      runtimeVersion: String(version),
      ios: {
        bundleIdentifier: appJson?.expo?.ios?.bundleIdentifier,
        buildNumber: appJson?.expo?.ios?.buildNumber,
      },
    },
  },
};

await writeFile(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`manifest.json: ${assets.length} assets, runtime ${version}, id ${id}`);
