#!/usr/bin/env node
/**
 * Validate `registry/plugins/*.json`, optionally verify compiled `.LMD` binaries
 * via `binary_inspect.js` + `LumenCoreVM`, and generate/check `registry/index.json`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseLmod } from '../binary_inspect.js';
import { LumenCoreVM } from '../lumen_vm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_ROOT = path.resolve(__dirname, '..');
const REG_DIR = path.join(STUDIO_ROOT, 'registry');
const PLUGINS_DIR = path.join(REG_DIR, 'plugins');
const INDEX_PATH = path.join(REG_DIR, 'index.json');

const VALID_TIERS = new Set(['experimental', 'qemu_verified', 'hw_verified']);
const VALID_CATS = new Set(['quality', 'shoot', 'display', 'extensions', 'service', 'af']);
const VALID_ASSET_TIERS = new Set(['pure_source', 'system_service', 'stock_asset']);
const ID_RE = /^[A-Z0-9_]{2,8}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function parseArgs(argv) {
  const out = { writeIndex: false, checkIndex: false, lmdDir: '', verifyDownloads: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--write-index') out.writeIndex = true;
    else if (argv[i] === '--check-index') out.checkIndex = true;
    else if (argv[i] === '--verify-downloads') out.verifyDownloads = true;
    else if (argv[i] === '--lmd-dir' && argv[i + 1]) out.lmdDir = path.resolve(argv[++i]);
  }
  return out;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function validateEntry(file, entry) {
  const expectedId = path.basename(file, '.json');
  assert(entry && typeof entry === 'object' && !Array.isArray(entry), `${file}: root must be an object`);
  assert(ID_RE.test(entry.plugin_id || ''), `${file}: plugin_id must match ${ID_RE}`);
  assert(entry.plugin_id === expectedId, `${file}: filename must match plugin_id (${entry.plugin_id}.json)`);
  assert(SEMVER_RE.test(entry.version || ''), `${file}: version must be semver (x.y.z)`);
  assert(Number.isInteger(entry.core_abi_min) && entry.core_abi_min >= 1, `${file}: invalid core_abi_min`);
  assert(VALID_TIERS.has(entry.verify_tier), `${file}: invalid verify_tier ${entry.verify_tier}`);
  assert(VALID_CATS.has(entry.category), `${file}: invalid category ${entry.category}`);
  assert(VALID_ASSET_TIERS.has(entry.asset_tier || 'pure_source'), `${file}: invalid asset_tier`);
  assert(typeof entry.repo === 'string' && entry.repo.startsWith('https://'), `${file}: repo must be https:// URL`);
  assert(typeof entry.title_en === 'string' && entry.title_en.length > 0, `${file}: title_en required`);
  assert(typeof entry.summary === 'string' && entry.summary.length > 0, `${file}: summary required`);
  if (entry.download_url) {
    assert(entry.download_url.startsWith('https://'), `${file}: download_url must use https://`);
    assert(SHA256_RE.test(entry.sha256 || ''), `${file}: download_url requires lowercase 64-hex sha256`);
  }
  if (entry.plugin_id === 'CINEA2' || entry.plugin_id === 'LOGC3') {
    assert(!entry.download_url, `${file}: stock color-science plugins must not publish public binary download_url`);
  }
}

function verifyBinary(bytes, filename, expectedId, expectedSha256 = '') {
  if (expectedSha256) {
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    assert(actual === expectedSha256, `${filename}: sha256 mismatch (expected ${expectedSha256}, got ${actual})`);
  }
  const parsed = parseLmod(bytes, filename);
  assert(parsed.valid && parsed.header.innerCrcOk, `${filename}: invalid LMOD header or CRC32`);
  assert(parsed.lmet, `${filename}: missing embedded LMET v1 metadata`);
  assert(parsed.lmet.pluginId === expectedId, `${filename}: LMET pluginId ${parsed.lmet.pluginId} != ${expectedId}`);

  const vm = new LumenCoreVM({ romMaps: [] });
  vm.loadLmod(bytes);
  vm.initPlugin(1500000);
  const desc = vm.extractFullDescriptor();
  return { parsed, desc };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  assert(fs.existsSync(PLUGINS_DIR), `Registry plugins directory missing: ${PLUGINS_DIR}`);

  const files = fs.readdirSync(PLUGINS_DIR).filter(f => f.endsWith('.json')).sort();
  assert(files.length > 0, 'registry/plugins/ contains no manifests');

  const entries = [];
  const seen = new Set();
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(PLUGINS_DIR, file), 'utf-8'));
    validateEntry(file, raw);
    assert(!seen.has(raw.plugin_id), `Duplicate plugin_id: ${raw.plugin_id}`);
    seen.add(raw.plugin_id);
    entries.push(raw);
  }

  entries.sort((a, b) => (a.load_priority ?? 40) - (b.load_priority ?? 40) || a.plugin_id.localeCompare(b.plugin_id));

  let verifiedBins = 0;
  if (args.lmdDir) {
    for (const e of entries) {
      const lmdPath = path.join(args.lmdDir, `${e.plugin_id}.LMD`);
      if (!fs.existsSync(lmdPath)) continue;
      const bytes = new Uint8Array(fs.readFileSync(lmdPath));
      const { parsed, desc } = verifyBinary(bytes, `${e.plugin_id}.LMD`, e.plugin_id);
      verifiedBins++;
      console.log(
        `  [LMD OK] ${e.plugin_id.padEnd(9)} v${parsed.lmet.version} abi>=${parsed.lmet.coreAbiMin} ` +
        `rc=${desc.initRc} mounts=${desc.mounts.length} rows=${desc.rows.zh.length}`
      );
    }
  }

  if (args.verifyDownloads) {
    for (const e of entries) {
      if (!e.download_url) continue;
      const res = await fetch(e.download_url);
      assert(res.ok, `${e.plugin_id}: download failed HTTP ${res.status} (${e.download_url})`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      verifyBinary(bytes, `${e.plugin_id}.LMD`, e.plugin_id, e.sha256);
      verifiedBins++;
      console.log(`  [URL OK] ${e.plugin_id} verified sha256 + LMET + LumenCoreVM`);
    }
  }

  const indexDoc = {
    schema_version: 1,
    plugin_count: entries.length,
    plugins: entries,
  };
  const rendered = JSON.stringify(indexDoc, null, 2) + '\n';

  if (args.writeIndex) {
    fs.writeFileSync(INDEX_PATH, rendered, 'utf-8');
    console.log(`[registry] wrote ${INDEX_PATH} (${entries.length} entries)`);
  } else if (args.checkIndex) {
    assert(fs.existsSync(INDEX_PATH), `Missing ${INDEX_PATH}; run: node scripts/validate_registry.mjs --write-index`);
    const current = fs.readFileSync(INDEX_PATH, 'utf-8');
    assert(current === rendered, 'registry/index.json is out of date; run: node scripts/validate_registry.mjs --write-index');
  }

  console.log(`[registry] PASS: ${entries.length} plugin manifests valid (binaries verified: ${verifiedBins})`);
}

main().catch(err => {
  console.error(`[registry] FAIL: ${err.message}`);
  process.exit(1);
});
