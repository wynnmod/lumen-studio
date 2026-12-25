#!/usr/bin/env node
/**
 * Generic Lumen L3 Plugin Menu/Hook Extractor (Zero Hardcoding).
 *
 * Executes every compiled AArch64 `.LMD` plugin binary in a directory inside
 * `LumenCoreVM` (../lumen_vm.js), capturing its genuine Lumen Core ABI v15
 * registrations (`osd_register_page`, `osd_mount`, `osd_register_hud`,
 * `osd_register_overlay`, `ps_mgr->register_style`, `service_register`,
 * `register_guarded_setting`, inline/BL/mid hooks) and invoking its real
 * `get_count()` + `get_item()` callbacks in both ZH & EN.
 *
 * Usage:
 *   node scripts/extract_lumen_hooks.mjs \
 *     --mods-dir /path/to/dist \
 *     [--rom-dir /path/to/dec_v37_full] \
 *     --out extracted_hooks.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LumenCoreVM } from '../lumen_vm.js';
import { parseLmod } from '../binary_inspect.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const out = {
    modsDir: '',
    romDir: '',
    outFile: path.join(STUDIO_ROOT, 'extracted_hooks.js'),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--mods-dir' && argv[i + 1]) out.modsDir = path.resolve(argv[++i]);
    else if (argv[i] === '--rom-dir' && argv[i + 1]) out.romDir = path.resolve(argv[++i]);
    else if (argv[i] === '--out' && argv[i + 1]) out.outFile = path.resolve(argv[++i]);
  }
  return out;
}

function loadOptionalRomMaps(romDir) {
  if (!romDir || !fs.existsSync(romDir)) return [];
  const specs = [
    { file: '06_compress_pr_raw.bin', baseVa: 0x11CA36000n },
    { file: '07_postboot1_r.bin',     baseVa: 0x11EDB6000n },
    { file: '12_postboot1_r.bin',     baseVa: 0x120F96000n },
  ];
  const maps = [];
  for (const s of specs) {
    const fp = path.join(romDir, s.file);
    if (fs.existsSync(fp)) {
      const bytes = new Uint8Array(fs.readFileSync(fp));
      maps.push({ baseVa: s.baseVa, endVa: s.baseVa + BigInt(bytes.length), bytes });
    }
  }
  return maps;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.modsDir || !fs.existsSync(args.modsDir)) {
    console.error(`Error: --mods-dir directory not found: ${args.modsDir || '(empty)'}`);
    process.exit(1);
  }
  const romMaps = loadOptionalRomMaps(args.romDir);
  console.log(`[extract] romMaps loaded: ${romMaps.length}`);

  const allFiles = fs.readdirSync(args.modsDir)
    .filter(f => f.toUpperCase().endsWith('.LMD'))
    .sort();

  let coreBinary = null;
  const files = [];
  for (const file of allFiles) {
    if (file.toUpperCase() === 'LUMEN.LMD') {
      const bytes = new Uint8Array(fs.readFileSync(path.join(args.modsDir, file)));
      const parsed = parseLmod(bytes, file);
      if (parsed.valid) {
        coreBinary = {
          filename: file.toUpperCase(),
          totalSize: parsed.totalSize,
          codeSize: parsed.header.codeSize,
          bssSize: parsed.header.bssSize,
          wholeCrc32: parsed.wholeCrc32,
          hdrCrc32: parsed.header.hdrCrc32,
          lmet: parsed.lmet,
        };
      }
    } else {
      files.push(file);
    }
  }

  const plugins = {};
  let okCount = 0;
  let uiPluginCount = 0;
  let lmetCount = 0;

  for (const file of files) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(args.modsDir, file)));
    const parsedLmod = parseLmod(bytes, file);
    if (parsedLmod.lmet) lmetCount++;
    const vm = new LumenCoreVM({ romMaps });
    const hdr = vm.loadLmod(bytes);
    vm.initPlugin(1500000);
    const desc = vm.extractFullDescriptor();
    const id = parsedLmod.lmet?.pluginId || desc.id || file.toUpperCase().replace(/\.LMD$/, '');

    const compactRows = (arr) => arr.map(r => {
      const o = {
        idx: r.idx,
        name: r.name,
        val: r.val,
        valKind: r.valKind,
        isOn: r.isOn,
      };
      if (r.badge) o.badge = r.badge;
      if (r.desc) o.desc = r.desc;
      if (r.meta) o.meta = r.meta;
      if (r.isSection) o.isSection = true;
      if (r.isDisabled) o.isDisabled = true;
      if (r.showNote) o.showNote = true;
      if (r.optPreview) o.optPreview = true;
      if (r.isWarn) o.isWarn = true;
      if (r.options && r.options.length > 0) {
        o.options = r.options;
        o.currentOption = r.currentOption;
      }
      return o;
    });

    plugins[id] = {
      id,
      filename: file.toUpperCase(),
      abiVer: hdr.abiVer,
      totalSize: bytes.length,
      codeSize: hdr.codeSize,
      bssSize: hdr.bssSize,
      crc32: hdr.crc32.toString(16).padStart(8, '0'),
      wholeCrc32: parsedLmod.wholeCrc32,
      lmet: parsedLmod.lmet || null,
      initRc: desc.initRc,
      hookStage: desc.hookRecoveryUsed ? 'S2_CALLSITE' : 'S1_VM_EXEC',
      insnsExecuted: desc.insnsExecuted,
      tabTitle: desc.tabTitle,
      tabSub: desc.tabSub,
      hasPage: desc.hasPage,
      hasAction: desc.hasAction,
      genericFallback: desc.genericFallback,
      mounts: desc.mounts,
      rows: {
        zh: compactRows(desc.rows.zh),
        en: compactRows(desc.rows.en),
      },
      hud: desc.hud,
      overlayTags: desc.overlayTags,
      photoStyles: desc.photoStyles,
      guardedSettings: desc.guardedSettings,
      hooks: {
        osdRegisterPage: desc.hooks.osdRegisterPage,
        osdMountCount: desc.hooks.osdMountCount,
        osdRegisterHud: desc.hooks.osdRegisterHud,
        osdRegisterOverlay: desc.hooks.osdRegisterOverlay,
        psMgrStyles: desc.hooks.psMgrStyles,
        servicesRegistered: desc.hooks.servicesRegistered,
        guardedSettingsCount: desc.hooks.guardedSettingsCount,
        inlineHookCount: desc.hooks.inlineHookCount,
        blHookCount: desc.hooks.blHookCount,
        midHookCount: desc.hooks.midHookCount,
        patchCount: desc.hooks.patchCount,
      },
    };

    if (desc.initRc === 0 || desc.mounts.length > 0 || desc.photoStyles.length > 0) okCount++;
    if (desc.mounts.length > 0) uiPluginCount++;
  }

  const outContent = `// AUTO-GENERATED BY scripts/extract_lumen_hooks.mjs — DO NOT HAND-EDIT!
// Extracted directly from real compiled AArch64 .LMD binaries:
// - LMET v1 embedded metadata (.rodata.lmet): titleZh, titleEn, summary, version, Core ABI, deps & conflicts
// - Core ABI v15 runtime hooks via LumenCoreVM (lumen_vm.js): menus, HUDs, overlays, photo styles & services

export const EXTRACTED_HOOKS_META = ${JSON.stringify({
    generator: 'scripts/extract_lumen_hooks.mjs',
    vmEngine: 'LumenCoreVM (Pure-JS AArch64 ABI v15)',
    pluginCount: Object.keys(plugins).length,
    uiPluginCount,
    lmetCount,
    coreBinary,
  }, null, 2)};

export const EXTRACTED_PLUGIN_HOOKS = ${JSON.stringify(plugins, null, 2)};
`;

  fs.writeFileSync(args.outFile, outContent, 'utf-8');
  console.log(
    `[extract] wrote ${args.outFile} (${(outContent.length / 1024).toFixed(1)} KiB, ` +
    `${Object.keys(plugins).length} plugins, ${lmetCount} LMET v1, ${okCount} active, ${uiPluginCount} with OSD mounts)`
  );
}

main();
