// Lumen Studio — Pure-JS AArch64 Freestanding .LMD Hook Execution VM (LumenCoreVM)
// Executes real compiled LMOD v1/v2 AArch64 plugin binaries (zero FP/SIMD/LSE, freestanding)
// inside a mock Lumen Core ABI v15 sandbox to capture EVERY genuine menu/HUD/overlay/style
// registration hook (`osd_register_page`, `osd_mount`, `osd_register_hud`, `osd_register_overlay`,
// `ps_mgr->register_style`, `service_register`, `hook_inline`, `hook_bl`, `register_guarded_setting`),
// invoke the plugin's own `get_count()` & `get_item()` callbacks in both ZH & EN, and run live
// interactive `on_action()` callbacks directly in the browser!

const MASK64 = 0xFFFFFFFFFFFFFFFFn;
const MASK32 = 0xFFFFFFFFn;
const SIGN64 = 0x8000000000000000n;
const SIGN32 = 0x80000000n;

// Exact Lumen Core ABI v15 memory regions (verified from mods/sd_loader/core_api.h)
const API_VA        = 0x102A00000n;
const SVC_PS_MGR_VA = 0x102A10000n;
const SVC_SD_SES_VA = 0x102A11000n;
const PERSIST_VA    = 0x102A44000n;
const LEDGER_VA     = 0x102A40000n;
const FOCUS_VA      = 0x102C20000n;
const PLUGIN_BASE   = 0x102E00000n;
const HEAP_BASE     = 0x103100000n;
const SCRATCH_VA    = 0x103400000n;
const STACK_TOP     = 0x103578000n;
const TRAP_BASE     = 0x1F0000000n;
const RETURN_SENT   = 0x1FF000000n;
const FONT_LANG_VA  = 0x1211786F0n; // 2 = Chinese, 0 = English (verified from s5m2_ui_state.h & plugins)

export const CATEGORY_KEYS = ['quality', 'shoot', 'display', 'extensions'];

export const ICON_ENUM_NAMES = [
  'none', 'iris', 'camera', 'display', 'grid',
  'adjust', 'basic', 'chip', 'shield', 'flash',
  'sound', 'timer', 'speed', 'link', 'burst',
  'theme', 'card', 'pulse', 'reset', 'power',
  'lock', 'color', 'video', 'back', 'right',
  'down', 'check', 'brand',
];

export const LAYOUT_ENUM_NAMES = ['auto', 'segments', 'wide'];
export const SUMMARY_ENUM_NAMES = ['none', 'value', 'meter'];
export const VAL_KIND_NAMES = ['info', 'toggle', 'preset', 'action'];

// Exact byte offsets of struct s5m2_core_api function pointers (verified via clang offsetof)
const API_FP_SLOTS = [
  ['patch_bytes',               0x020],
  ['patch_zero_fill',           0x028],
  ['patch_u32',                 0x030],
  ['patch_u16',                 0x038],
  ['patch_u8',                  0x040],
  ['rollback_owner',            0x048],
  ['flush_icache',              0x050],
  ['clean_dcache',              0x058],
  ['file_read',                 0x060],
  ['file_write',                0x068],
  ['log_line',                  0x070],
  ['get_gpio_keys',             0x078],
  ['kv_get_u32',                0x080],
  ['kv_set_u32',                0x088],
  ['kv_flush',                  0x090],
  ['heap_alloc',                0x098],
  ['heap_free',                 0x0a0],
  ['heap_free_owner',           0x0a8],
  ['heap_get_stats',            0x0b0],
  ['register_deinit',           0x0b8],
  ['hook_inline',               0x0c0],
  ['hook_bl',                   0x0c8],
  ['hook_remove',               0x0d0],
  ['hook_remove_owner',         0x0d8],
  ['hook_get_stats',            0x0e0],
  ['cave_alloc',                0x0e8],
  ['cave_free',                 0x0f0],
  ['get_component_range',       0x0f8],
  ['verify_fingerprints',       0x100],
  ['kv_get_u32_ns',             0x108],
  ['kv_set_u32_ns',             0x110],
  ['register_guarded_setting',  0x118],
  ['guarded_setting_sync',      0x120],
  ['service_register',          0x128],
  ['service_get',               0x130],
  ['osd_register_page',         0x138],
  ['osd_register_hud',          0x140],
  ['osd_report_error',          0x148],
  ['osd_clear_error',           0x150],
  ['osd_is_open',               0x158],
  ['osd_set_open',              0x160],
  ['osd_place_rows',            0x168],
  ['osd_mount',                 0x170],
  ['osd_register_overlay',      0x178],
  ['osd_request_redraw',        0x180],
  ['osd_open_keyboard',         0x188],
  ['get_feature_flags',         0x190],
  ['now_us',                    0x198],
  ['get_orientation',           0x1a0],
  ['get_tid',                   0x1a8],
  ['is_static_task',            0x1b0],
  ['io_read_dma',               0x1b8],
  ['io_write_dma',              0x1c0],
  ['hook_mid_add',              0x1c8],
  ['hook_mid_remove',           0x1d0],
  ['hotkey_register',           0x1d8],
  ['hotkey_unregister',         0x1e0],
  ['plugin_register_lifecycle', 0x1e8],
  ['reload_plugins_epoch',      0x1f0],
  ['lyre_send',                 0x1f8],
  ['lyre_subscribe',            0x200],
  ['lyre_poll',                 0x208],
  ['log_async',                 0x210],
];

// Extra service trap slots
const EXTRA_TRAPS = {
  ps_mgr_register: 100,
  ps_mgr_detach:   101,
  sd_ses_begin:    102,
  sd_ses_valid:    103,
  sd_ses_redraw:   104,
  sd_ses_end:      105,
  dummy_next_fn:   106,
};

function signExtend(val, bits) {
  return BigInt.asIntN(bits, val) & MASK64;
}

function s64(v) {
  return BigInt.asIntN(64, v);
}

function s32(v) {
  return BigInt.asIntN(32, v & MASK32);
}

function decodeBitmask(immN, imms, immr, sf) {
  const combined = (immN << 6) | (~imms & 0x3F);
  let len = -1;
  for (let b = 6; b >= 0; b--) {
    if ((combined >> b) & 1) { len = b; break; }
  }
  if (len < 1 || (!sf && len > 5)) return 0n;
  const levels = (1 << len) - 1;
  const S = imms & levels;
  const R = immr & levels;
  if (S === levels) return 0n;
  const esize = 1 << len;
  const esizeB = BigInt(esize);
  const emask = (1n << esizeB) - 1n;
  const welem = (1n << BigInt(S + 1)) - 1n;
  const rB = BigInt(R);
  const rotated = R === 0 ? welem : (((welem >> rB) | (welem << (esizeB - rB))) & emask);
  let out = 0n;
  const total = sf ? 64 : 32;
  for (let shift = 0; shift < total; shift += esize) {
    out |= rotated << BigInt(shift);
  }
  return out;
}

function ror(val, shift, bits) {
  const b = BigInt(bits);
  const mask = (1n << b) - 1n;
  const v = val & mask;
  const s = BigInt(shift % bits);
  if (s === 0n) return v;
  return ((v >> s) | (v << (b - s))) & mask;
}

class SparseMemory {
  constructor(romMaps = []) {
    this.pages = new Map();
    this.romMaps = romMaps; // Optional host-only read-only ROM slices [{ baseVa, endVa, bytes }]
  }

  _getPage(pageIdx, create) {
    let p = this.pages.get(pageIdx);
    if (!p && create) {
      p = new Uint8Array(4096);
      // Copy-on-write initialize from any overlapping read-only ROM slice
      const pageBase = pageIdx << 12n;
      for (const rm of this.romMaps) {
        if (pageBase + 4096n > rm.baseVa && pageBase < rm.endVa) {
          const start = pageBase > rm.baseVa ? pageBase : rm.baseVa;
          const end = (pageBase + 4096n) < rm.endVa ? (pageBase + 4096n) : rm.endVa;
          const dstOff = Number(start - pageBase);
          const srcOff = Number(start - rm.baseVa);
          p.set(rm.bytes.subarray(srcOff, srcOff + Number(end - start)), dstOff);
        }
      }
      this.pages.set(pageIdx, p);
    }
    return p;
  }

  _readRomByte(a) {
    for (const rm of this.romMaps) {
      if (a >= rm.baseVa && a < rm.endVa) return rm.bytes[Number(a - rm.baseVa)];
    }
    return 0;
  }

  readU8(addr) {
    const a = addr & MASK64;
    const p = this.pages.get(a >> 12n);
    return p ? p[Number(a & 0xFFFn)] : this._readRomByte(a);
  }

  writeU8(addr, val) {
    const a = addr & MASK64;
    const p = this._getPage(a >> 12n, true);
    p[Number(a & 0xFFFn)] = Number(val) & 0xFF;
  }

  readU16(addr) {
    const a = addr & MASK64;
    const off = Number(a & 0xFFFn);
    if (off <= 4094) {
      const p = this.pages.get(a >> 12n);
      if (p) return p[off] | (p[off + 1] << 8);
    }
    return this.readU8(a) | (this.readU8(a + 1n) << 8);
  }

  writeU16(addr, val) {
    const a = addr & MASK64;
    const v = Number(val) & 0xFFFF;
    const off = Number(a & 0xFFFn);
    if (off <= 4094) {
      const p = this._getPage(a >> 12n, true);
      p[off] = v & 0xFF;
      p[off + 1] = (v >>> 8) & 0xFF;
      return;
    }
    this.writeU8(a, v & 0xFF);
    this.writeU8(a + 1n, (v >>> 8) & 0xFF);
  }

  readU32(addr) {
    const a = addr & MASK64;
    const off = Number(a & 0xFFFn);
    if (off <= 4092) {
      const p = this.pages.get(a >> 12n);
      if (p) return (p[off] | (p[off + 1] << 8) | (p[off + 2] << 16) | (p[off + 3] << 24)) >>> 0;
    }
    return (this.readU8(a) | (this.readU8(a + 1n) << 8) | (this.readU8(a + 2n) << 16) | (this.readU8(a + 3n) << 24)) >>> 0;
  }

  writeU32(addr, val) {
    const a = addr & MASK64;
    const v = Number(val) >>> 0;
    const off = Number(a & 0xFFFn);
    if (off <= 4092) {
      const p = this._getPage(a >> 12n, true);
      p[off] = v & 0xFF;
      p[off + 1] = (v >>> 8) & 0xFF;
      p[off + 2] = (v >>> 16) & 0xFF;
      p[off + 3] = (v >>> 24) & 0xFF;
      return;
    }
    this.writeU8(a, v & 0xFF);
    this.writeU8(a + 1n, (v >>> 8) & 0xFF);
    this.writeU8(a + 2n, (v >>> 16) & 0xFF);
    this.writeU8(a + 3n, (v >>> 24) & 0xFF);
  }

  readU64(addr) {
    const lo = BigInt(this.readU32(addr));
    const hi = BigInt(this.readU32(addr + 4n));
    return lo | (hi << 32n);
  }

  writeU64(addr, val) {
    const v = val & MASK64;
    this.writeU32(addr, Number(v & MASK32));
    this.writeU32(addr + 4n, Number((v >> 32n) & MASK32));
  }

  writeBytes(addr, bytes) {
    for (let i = 0; i < bytes.length; i++) {
      this.writeU8(addr + BigInt(i), bytes[i]);
    }
  }

  readBytes(addr, len) {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = this.readU8(addr + BigInt(i));
    }
    return out;
  }

  readCString(addr, maxLen = 128) {
    if (!addr) return '';
    const bytes = [];
    for (let i = 0; i < maxLen; i++) {
      const b = this.readU8(addr + BigInt(i));
      if (b === 0) break;
      bytes.push(b);
    }
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  }

  readU16String(addr, maxChars = 160) {
    if (!addr) return '';
    const codes = [];
    for (let i = 0; i < maxChars; i++) {
      const ch = this.readU16(addr + BigInt(i * 2));
      if (ch === 0) break;
      codes.push(ch);
    }
    return String.fromCharCode(...codes);
  }
}

export class LumenCoreVM {
  constructor(opts = {}) {
    this.mem = new SparseMemory(opts.romMaps || []);
    this.x = new BigUint64Array(31);
    this.sp = STACK_TOP;
    this.pc = 0n;
    this.N = false;
    this.Z = false;
    this.C = false;
    this.V = false;

    this.apiVer = opts.apiVer ?? 15;
    this.ownerSlot = opts.ownerSlot ?? 1;
    this.heapPtr = HEAP_BASE;
    this.cavePtr = 0x11CBA0000n;
    this.hookHandleSeq = 1;
    this.midHandleSeq = 1;
    this.hotkeySeq = 1;
    this.totalInsns = 0;

    // In-memory KV store & virtual files
    this.kv = new Map();
    this.vfs = new Map();
    this.services = new Map();

    // Captured hook telemetry & UI registrations
    this.modName = '';
    this.header = null;
    this.baseVa = PLUGIN_BASE;
    this.codeEndVa = PLUGIN_BASE;
    this.parEl1 = 0n;
    this.initRc = null;
    this.hookRecoveryUsed = false;
    this.pageDesc = null;
    this.mounts = [];
    this.hudDesc = null;
    this.overlayDesc = null;
    this.photoStyles = [];
    this.registeredServices = [];
    this.guardedSettings = [];
    this.inlineHooks = [];
    this.blHooks = [];
    this.midHooks = [];
    this.patchedAddrs = [];
    this.logs = [];
    this.errors = [];
    this.deinitFn = 0n;
    this.unsupportedInsn = null;

    this._trapMap = new Map();
    this._setupMockCore();
  }

  _setupMockCore() {
    // 1. struct s5m2_core_api @ API_VA
    this.mem.writeU32(API_VA + 0x000n, 0x43415049); // "CAPI"
    this.mem.writeU32(API_VA + 0x004n, this.apiVer);
    this.mem.writeU32(API_VA + 0x008n, 0x0374);     // LMOD_TARGET_FW
    this.mem.writeU32(API_VA + 0x00Cn, this.ownerSlot);
    this.mem.writeU64(API_VA + 0x010n, PERSIST_VA);
    this.mem.writeU32(API_VA + 0x018n, 16384);

    API_FP_SLOTS.forEach(([name, off], idx) => {
      const trapAddr = TRAP_BASE + BigInt(idx * 4);
      this.mem.writeU64(API_VA + BigInt(off), trapAddr);
      this._trapMap.set(trapAddr, name);
    });

    // 2. Mock ps_mgr service @ SVC_PS_MGR_VA
    const psRegTrap = TRAP_BASE + BigInt(EXTRA_TRAPS.ps_mgr_register * 4);
    const psDetTrap = TRAP_BASE + BigInt(EXTRA_TRAPS.ps_mgr_detach * 4);
    this.mem.writeU32(SVC_PS_MGR_VA + 0x00n, 0x474D5350); // "PSMG"
    this.mem.writeU32(SVC_PS_MGR_VA + 0x04n, 2);          // api_ver = 2
    this.mem.writeU64(SVC_PS_MGR_VA + 0x08n, psRegTrap);
    this.mem.writeU64(SVC_PS_MGR_VA + 0x10n, psDetTrap);
    this._trapMap.set(psRegTrap, '__ps_mgr_register');
    this._trapMap.set(psDetTrap, '__ps_mgr_detach');
    this.services.set('ps_mgr', SVC_PS_MGR_VA);

    // 3. Mock sd.session.v1 service @ SVC_SD_SES_VA
    const sdBegin = TRAP_BASE + BigInt(EXTRA_TRAPS.sd_ses_begin * 4);
    const sdValid = TRAP_BASE + BigInt(EXTRA_TRAPS.sd_ses_valid * 4);
    const sdRedrw = TRAP_BASE + BigInt(EXTRA_TRAPS.sd_ses_redraw * 4);
    const sdEnd   = TRAP_BASE + BigInt(EXTRA_TRAPS.sd_ses_end * 4);
    this.mem.writeU64(SVC_SD_SES_VA + 0x00n, sdBegin);
    this.mem.writeU64(SVC_SD_SES_VA + 0x08n, sdValid);
    this.mem.writeU64(SVC_SD_SES_VA + 0x10n, sdRedrw);
    this.mem.writeU64(SVC_SD_SES_VA + 0x18n, sdEnd);
    this._trapMap.set(sdBegin, '__sd_ses_begin');
    this._trapMap.set(sdValid, '__sd_ses_valid');
    this._trapMap.set(sdRedrw, '__sd_ses_redraw');
    this._trapMap.set(sdEnd, '__sd_ses_end');
    this.services.set('sd.session.v1', SVC_SD_SES_VA);

    // Dummy chained next-function target
    const dummyNext = TRAP_BASE + BigInt(EXTRA_TRAPS.dummy_next_fn * 4);
    this._trapMap.set(dummyNext, '__dummy_next');
    this._dummyNextVa = dummyNext;

    // 4. Standard S5M2 V3.7 hardware state memory seeds (publicly documented in core_api.h / plugins)
    this.setLanguage('zh');
    // Core Ledger magic @ 0x102A40000
    this.mem.writeU32(LEDGER_VA, 0x474C4B44); // "DKLG"
    this.mem.writeU32(LEDGER_VA + 4n, 1);
    // FOCUSPLUS 8-slot shared descriptor header @ 0x102C20000 (ABI v4, thresholds 70 / 15)
    this.mem.writeU32(FOCUS_VA + 0x00n, 4);  // abi = FOCUS_ABI (4)
    this.mem.writeU32(FOCUS_VA + 0x04n, 8);  // slots bound
    this.mem.writeU32(FOCUS_VA + 0x08n, 8);  // ready
    this.mem.writeU32(FOCUS_VA + 0x0Cn, 70); // candidate18 default
    this.mem.writeU32(FOCUS_VA + 0x10n, 15); // threshold18 default
    // Seed realistic S5M2 LUT / Shutter sample files in virtual SD for plugins that read them
    this.vfs.set('\\LUMIX\\SHUTTER\\LIST.TXT', new TextEncoder().encode('CLICK.RAW\nSOFT.RAW\n'));
  }

  setLanguage(lang) {
    // Verified S5M2 font register: 2 = Chinese, 0 = English
    this.mem.writeU32(FONT_LANG_VA, lang === 'en' ? 0 : 2);
  }

  loadLmod(rawBytes) {
    const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
    if (bytes.length < 64) throw new Error('LMOD too small');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (dv.getUint32(0, true) !== 0x444F4D4C) throw new Error('Invalid LMOD magic');

    const abiVer     = dv.getUint16(4, true);
    const flags      = dv.getUint16(6, true);
    const targetFw   = dv.getUint32(8, true);
    const minApiVer  = dv.getUint32(12, true);
    const loadVa     = (BigInt(dv.getUint32(20, true)) << 32n) | BigInt(dv.getUint32(16, true));
    const entryOff   = dv.getUint32(24, true);
    const codeSize   = dv.getUint32(28, true);
    const bssSize    = dv.getUint32(32, true);
    const crc32      = dv.getUint32(36, true);
    const nameBytes  = bytes.subarray(40, 56);
    const nulIdx     = nameBytes.indexOf(0);
    this.modName     = new TextDecoder('utf-8').decode(nulIdx >= 0 ? nameBytes.subarray(0, nulIdx) : nameBytes);
    const relocCount = abiVer === 2 ? dv.getUint32(56, true) : 0;

    const baseVa = (abiVer === 1 && loadVa !== 0n) ? loadVa : PLUGIN_BASE;
    this.baseVa = baseVa;
    this.codeEndVa = baseVa + BigInt(codeSize);
    this.entryVa = baseVa + BigInt(entryOff);
    this.header = { abiVer, flags, targetFw, minApiVer, baseVa, entryOff, codeSize, bssSize, crc32, relocCount, name: this.modName };

    // Map code bytes
    const code = bytes.subarray(64, 64 + codeSize);
    this.mem.writeBytes(baseVa, code);

    // Apply LMOD v2 R_AARCH64_ABS64 relocations
    if (abiVer === 2 && relocCount > 0) {
      const relOff = 64 + codeSize;
      for (let i = 0; i < relocCount; i++) {
        const off = dv.getUint32(relOff + i * 4, true);
        const addr = baseVa + BigInt(off);
        const orig = this.mem.readU64(addr);
        this.mem.writeU64(addr, (orig + baseVa) & MASK64);
      }
    }

    // Zero .bss explicitly
    const bssEnd = baseVa + BigInt(codeSize + bssSize);
    for (let a = baseVa + BigInt(codeSize); a < bssEnd; a += 8n) {
      this.mem.writeU64(a, 0n);
    }

    return this.header;
  }

  initPlugin(maxSteps = 900000) {
    const rcBig = this.call(this.entryVa, [API_VA], maxSteps);
    this.initRc = Number(BigInt.asIntN(32, rcBig & MASK32));
    // Stage-2 Generic Hook-Site Recovery:
    // If mod_main() aborted early solely because bare-metal camera ROM anchors in 06_compress_pr
    // are not mapped in browser RAM, recover the exact &page_desc / &mounts / &hud / &overlay
    // pointers directly from the compiled AArch64 `ldr xR, [xApi, #0x138/#0x170/#0x140/#0x178]`
    // call sites in the .LMD binary and then execute the plugin's real get_count()/get_item()!
    if (!this.pageDesc && this.photoStyles.length === 0 && this.registeredServices.length === 0) {
      this._recoverUiHooksFromBinary();
    }
    return this.initRc;
  }

  _recoverUiHooksFromBinary() {
    // Scan AArch64 code for `ldr xRt, [xRn, #imm]` matching Core API UI hook slots:
    // 0x138 = osd_register_page, 0x140 = osd_register_hud, 0x170 = osd_mount, 0x178 = osd_register_overlay
    const targets = new Map([
      [0x128, 'service_register'],
      [0x138, 'osd_register_page'],
      [0x140, 'osd_register_hud'],
      [0x170, 'osd_mount'],
      [0x178, 'osd_register_overlay'],
    ]);
    const codeLen = Number(this.codeEndVa - this.baseVa);
    let foundAny = false;

    const evalBlockRegs = (endOff) => {
      // Lightweight backward-window forward evaluator over up to 24 instructions before BLR
      const startOff = Math.max(0, endOff - 24 * 4);
      const regs = new BigUint64Array(32);
      for (let off = startOff; off < endOff; off += 4) {
        const pc = this.baseVa + BigInt(off);
        const insn = this.mem.readU32(pc);
        const op0 = (insn >>> 25) & 0xF;
        if ((op0 & 0xE) === 0x8) {
          const op1 = (insn >>> 23) & 7;
          const sf = (insn >>> 31) & 1;
          const rd = insn & 31;
          const rn = (insn >>> 5) & 31;
          if ((op1 & 6) === 0) { // ADR / ADRP
            const immlo = (insn >>> 29) & 3;
            const immhi = (insn >>> 5) & 0x7FFFF;
            const sImm = signExtend(BigInt((immhi << 2) | immlo), 21);
            regs[rd] = sf ? (((pc & ~0xFFFn) + (sImm << 12n)) & MASK64) : ((pc + sImm) & MASK64);
          } else if ((op1 & 6) === 2 && ((insn >>> 29) & 1) === 0) { // ADD / SUB imm
            const sub = (insn >>> 30) & 1;
            const sh = (insn >>> 22) & 1;
            let imm = BigInt((insn >>> 10) & 0xFFF);
            if (sh) imm <<= 12n;
            const lhs = rn === 31 ? 0n : regs[rn];
            regs[rd] = (sub ? (lhs - imm) : (lhs + imm)) & (sf ? MASK64 : MASK32);
          } else if (op1 === 5) { // MOVZ / MOVN / MOVK
            const opc = (insn >>> 29) & 3;
            const hw = (insn >>> 21) & 3;
            const imm16 = BigInt((insn >>> 5) & 0xFFFF);
            const pos = BigInt(hw * 16);
            const mask = sf ? MASK64 : MASK32;
            if (opc === 2) regs[rd] = (imm16 << pos) & mask;
            else if (opc === 0) regs[rd] = (~(imm16 << pos)) & mask;
            else if (opc === 3) regs[rd] = (regs[rd] & ~(0xFFFFn << pos)) | (imm16 << pos);
          } else if (op1 === 4) { // Logical imm (e.g. ORR w1, wzr, #1 -> mov w1, #1)
            const opc = (insn >>> 29) & 3;
            if (opc === 1 && rn === 31) {
              const imm = decodeBitmask((insn >>> 22) & 1, (insn >>> 10) & 0x3F, (insn >>> 16) & 0x3F, sf);
              regs[rd] = imm & (sf ? MASK64 : MASK32);
            }
          }
        } else if ((op0 & 0x7) === 0x5 && ((insn >>> 28) & 1) === 0 && ((insn >>> 24) & 1) === 0) {
          // MOV Xd, Xm -> ORR Xd, XZR, Xm
          const opc = (insn >>> 29) & 3;
          const sf = (insn >>> 31) & 1;
          const rn = (insn >>> 5) & 31;
          const rm = (insn >>> 16) & 31;
          const rd = insn & 31;
          if (opc === 1 && rn === 31 && ((insn >>> 10) & 0x3F) === 0 && ((insn >>> 21) & 1) === 0) {
            regs[rd] = regs[rm] & (sf ? MASK64 : MASK32);
          }
        }
      }
      return regs;
    };

    for (let off = 0; off < codeLen; off += 4) {
      const insn = this.mem.readU32(this.baseVa + BigInt(off));
      // Match 64-bit unsigned-offset LDR Xt, [Xn, #imm]: bits [31:22] == 1111100101 (0x3E5)
      if ((insn >>> 22) !== 0x3E5) continue;
      const immBytes = ((insn >>> 10) & 0xFFF) * 8;
      const trapName = targets.get(immBytes);
      if (!trapName) continue;
      const loadReg = insn & 31;

      // Look ahead up to 16 instructions for `BLR xLoadReg` (or `BR xLoadReg` tail-call!)
      for (let k = 1; k <= 16 && off + k * 4 < codeLen; k++) {
        const nextOff = off + k * 4;
        const ni = this.mem.readU32(this.baseVa + BigInt(nextOff));
        const isBlr = (ni >>> 21) === 0x6B1 && ((ni >>> 5) & 31) === loadReg;
        const isBr  = (ni >>> 21) === 0x6B0 && ((ni >>> 5) & 31) === loadReg;
        if (!isBlr && !isBr) continue;
        const regs = evalBlockRegs(nextOff);
        const arg0 = regs[0];
        const arg1 = regs[1];
        if (arg0 >= this.baseVa && arg0 < this.codeEndVa + 0x100000n) {
          this.x[0] = arg0;
          this.x[1] = trapName === 'osd_mount' ? (arg1 || 1n) : arg1;
          this._handleTrap(trapName);
          foundAny = true;
        }
        break;
      }
    }
    if (foundAny) this.hookRecoveryUsed = true;
  }

  call(fnVa, args = [], maxSteps = 200000) {
    if (!fnVa || fnVa === 0n) return 0n;
    const savedSp = this.sp;
    for (let i = 0; i < 8; i++) {
      this.x[i] = i < args.length ? (BigInt(args[i]) & MASK64) : 0n;
    }
    this.x[30] = RETURN_SENT;
    this.pc = fnVa & MASK64;

    let steps = 0;
    while (this.pc !== RETURN_SENT && steps < maxSteps) {
      if (this.pc >= TRAP_BASE && this.pc < RETURN_SENT) {
        const name = this._trapMap.get(this.pc);
        if (name) {
          this._handleTrap(name);
          this.pc = this.x[30];
          steps++;
          continue;
        }
      }
      // External RTOS function call boundary (never execute seeded firmware prologues!)
      if (this.pc < this.baseVa || this.pc >= this.codeEndVa) {
        if (this.pc === 0x11CF342C0n) { // DFS_GetMount(drive, &handle)
          if (this.x[1]) this.mem.writeU64(this.x[1], 0x1001n);
          this.x[0] = 0n;
        } else if (this.pc === 0x11CF33AE0n) { // DFS_Find -> empty dir cleanly
          if (this.x[4]) this.mem.writeU32(this.x[4], 0);
          this.x[0] = 1n;
        } else {
          this.x[0] = 0n;
        }
        this.pc = this.x[30];
        steps++;
        continue;
      }
      const insn = this.mem.readU32(this.pc);
      this._step(insn);
      steps++;
      this.totalInsns++;
    }
    this.sp = savedSp;
    return this.x[0];
  }

  _handleTrap(name) {
    const a0 = this.x[0], a1 = this.x[1], a2 = this.x[2], a3 = this.x[3], a4 = this.x[4];
    switch (name) {
      case 'verify_fingerprints': {
        // Generic fingerprint verifier: seed expected_insn into mock DRAM so any subsequent
        // direct instruction-word self-checks (e.g. `*(u32*)va == expected_insn`) naturally pass!
        const fpsVa = a1;
        const count = Number(a2 & MASK32);
        for (let i = 0; i < Math.min(count, 256); i++) {
          const base = fpsVa + BigInt(i * 16);
          const va = this.mem.readU64(base);
          const expected = this.mem.readU32(base + 8n);
          if (va) this.mem.writeU32(va, expected);
        }
        this.x[0] = 0n;
        return;
      }
      case 'get_component_range': {
        const compId = Number(a0 & MASK32);
        // Verified S5M2 V3.7 component base addresses
        let base = 0x11CA36000n, sz = 0x02600000;
        if (compId === 1) { base = 0x100000000n; sz = 0x02000000; }
        else if (compId === 3) { base = 0x11F000000n; sz = 0x01000000; }
        if (a1) this.mem.writeU64(a1, base);
        if (a2) this.mem.writeU32(a2, sz);
        this.x[0] = 0n;
        return;
      }
      case 'patch_bytes': {
        const va = a0, newb = a2, len = Number(a3 & MASK32);
        if (va && newb && len > 0 && len <= 4096) {
          this.mem.writeBytes(va, this.mem.readBytes(newb, len));
          this.patchedAddrs.push({ va: '0x' + va.toString(16), len });
        }
        this.x[0] = 0n;
        return;
      }
      case 'patch_zero_fill': {
        const va = a0, newb = a1, len = Number(a2 & MASK32);
        if (va && newb && len > 0 && len <= 4096) {
          this.mem.writeBytes(va, this.mem.readBytes(newb, len));
          this.patchedAddrs.push({ va: '0x' + va.toString(16), len });
        }
        this.x[0] = 0n;
        return;
      }
      case 'patch_u32': {
        if (a0) { this.mem.writeU32(a0, Number(a2 & MASK32)); this.patchedAddrs.push({ va: '0x' + a0.toString(16), len: 4 }); }
        this.x[0] = 0n;
        return;
      }
      case 'patch_u16': {
        if (a0) { this.mem.writeU16(a0, Number(a2 & 0xFFFFn)); this.patchedAddrs.push({ va: '0x' + a0.toString(16), len: 2 }); }
        this.x[0] = 0n;
        return;
      }
      case 'patch_u8': {
        if (a0) { this.mem.writeU8(a0, Number(a2 & 0xFFn)); this.patchedAddrs.push({ va: '0x' + a0.toString(16), len: 1 }); }
        this.x[0] = 0n;
        return;
      }
      case 'hook_inline': {
        const target = a0, outH = a2, outNext = a3;
        const h = this.hookHandleSeq++;
        if (outH) this.mem.writeU32(outH, h);
        if (outNext) this.mem.writeU64(outNext, this._dummyNextVa);
        this.inlineHooks.push('0x' + target.toString(16));
        this.x[0] = 0n;
        return;
      }
      case 'hook_bl': {
        const target = a0, outH = a2, outNext = a3;
        const h = this.hookHandleSeq++;
        if (outH) this.mem.writeU32(outH, h);
        if (outNext) this.mem.writeU64(outNext, this._dummyNextVa);
        this.blHooks.push('0x' + target.toString(16));
        this.x[0] = 0n;
        return;
      }
      case 'hook_mid_add': {
        const target = a0, outH = this.x[5];
        const h = this.midHandleSeq++;
        if (outH) this.mem.writeU32(outH, h);
        this.midHooks.push('0x' + target.toString(16));
        this.x[0] = 0n;
        return;
      }
      case 'cave_alloc': {
        const sz = (Number(a0 & MASK32) + 15) & ~15;
        const addr = this.cavePtr;
        this.cavePtr += BigInt(Math.max(sz, 16));
        this.x[0] = addr;
        return;
      }
      case 'heap_alloc': {
        const sz = (Number(a0 & MASK32) + 63) & ~63;
        const addr = this.heapPtr;
        this.heapPtr += BigInt(Math.max(sz, 64));
        this.x[0] = addr;
        return;
      }
      case 'kv_get_u32': {
        const key = `${this.modName.toLowerCase()}/${this.mem.readCString(a0, 32)}`;
        if (this.kv.has(key)) {
          if (a1) this.mem.writeU32(a1, this.kv.get(key));
          this.x[0] = 0n;
        } else {
          this.x[0] = MASK64; // -1 not found -> use plugin default
        }
        return;
      }
      case 'kv_set_u32': {
        const key = `${this.modName.toLowerCase()}/${this.mem.readCString(a0, 32)}`;
        this.kv.set(key, Number(a1 & MASK32));
        this.x[0] = 0n;
        return;
      }
      case 'kv_get_u32_ns': {
        const ns = this.mem.readCString(a0, 32).toLowerCase();
        const k = this.mem.readCString(a1, 32);
        const full = `${ns}/${k}`;
        if (this.kv.has(full)) {
          if (a2) this.mem.writeU32(a2, this.kv.get(full));
          this.x[0] = 0n;
        } else {
          this.x[0] = MASK64;
        }
        return;
      }
      case 'kv_set_u32_ns': {
        const ns = this.mem.readCString(a0, 32).toLowerCase();
        const k = this.mem.readCString(a1, 32);
        this.kv.set(`${ns}/${k}`, Number(a2 & MASK32));
        this.x[0] = 0n;
        return;
      }
      case 'file_read':
      case 'io_read_dma': {
        const path = this.mem.readCString(a0, 96).toUpperCase();
        const maxLen = Number(a2 & MASK32);
        const data = this.vfs.get(path);
        if (data && a1) {
          const n = Math.min(data.length, maxLen);
          this.mem.writeBytes(a1, data.subarray(0, n));
          if (a3) this.mem.writeU32(a3, n);
          this.x[0] = 0n;
        } else {
          if (a3) this.mem.writeU32(a3, 0);
          this.x[0] = MASK64;
        }
        return;
      }
      case 'register_deinit': {
        this.deinitFn = a0;
        this.x[0] = 0n;
        return;
      }
      case 'register_guarded_setting': {
        if (a0) {
          this.guardedSettings.push({
            kvKey: this.mem.readCString(this.mem.readU64(a0), 32),
            eepVa: '0x' + this.mem.readU64(a0 + 8n).toString(16),
            customVal: this.mem.readU32(a0 + 28n),
            fallbackVal: this.mem.readU32(a0 + 32n),
          });
        }
        this.x[0] = 0n;
        return;
      }
      case 'service_register': {
        const svcName = this.mem.readCString(a0, 48).trim();
        if (svcName && /^[A-Za-z0-9._\-]{2,40}$/.test(svcName)) {
          this.services.set(svcName, a1);
          if (!this.registeredServices.includes(svcName)) {
            this.registeredServices.push(svcName);
          }
        }
        this.x[0] = 0n;
        return;
      }
      case 'service_get': {
        const svcName = this.mem.readCString(a0, 48);
        this.x[0] = this.services.get(svcName) ?? 0n;
        return;
      }
      case 'osd_register_page': {
        if (a0) {
          this.pageDesc = {
            ptr: a0,
            tabTitlePtr: this.mem.readU64(a0 + 0x00n),
            tabSubPtr:   this.mem.readU64(a0 + 0x08n),
            getCount:    this.mem.readU64(a0 + 0x10n),
            getItem:     this.mem.readU64(a0 + 0x18n),
            onAction:    this.mem.readU64(a0 + 0x20n),
            getActive:   this.mem.readU64(a0 + 0x28n),
            getPill:     this.mem.readU64(a0 + 0x30n),
          };
        }
        this.x[0] = 0n;
        return;
      }
      case 'osd_mount': {
        const itemsVa = a0;
        const count = Number(a1 & MASK32);
        this.mounts = [];
        for (let i = 0; i < Math.min(count, 16); i++) {
          const mVa = itemsVa + BigInt(i * 72);
          const category = this.mem.readU8(mVa + 0x00n);
          const kind = this.mem.readU8(mVa + 0x01n);
          const order = this.mem.readU16(mVa + 0x02n);
          const first = this.mem.readU16(mVa + 0x04n);
          const rowCount = this.mem.readU16(mVa + 0x06n);
          const icon = this.mem.readU8(mVa + 0x08n);
          const layout = this.mem.readU8(mVa + 0x09n);
          const summary = this.mem.readU8(mVa + 0x0An);
          const flags = this.mem.readU8(mVa + 0x0Bn);
          const disabledKind = this.mem.readU8(mVa + 0x0Cn);
          const styleCount = this.mem.readU16(mVa + 0x0En);
          const stylesPtr = this.mem.readU64(mVa + 0x10n);
          const titleEn = this.mem.readU16String(this.mem.readU64(mVa + 0x18n));
          const titleZh = this.mem.readU16String(this.mem.readU64(mVa + 0x20n));
          const noteEn = this.mem.readU16String(this.mem.readU64(mVa + 0x28n));
          const noteZh = this.mem.readU16String(this.mem.readU64(mVa + 0x30n));
          const resetPtr = this.mem.readU64(mVa + 0x38n);
          const reqPlugin = this.mem.readCString(this.mem.readU64(mVa + 0x40n), 24);

          const styles = [];
          if (stylesPtr && styleCount > 0) {
            for (let s = 0; s < Math.min(styleCount, 128); s++) {
              const sIcon = this.mem.readU8(stylesPtr + BigInt(s * 2));
              const sLay = this.mem.readU8(stylesPtr + BigInt(s * 2 + 1));
              styles.push({
                icon: ICON_ENUM_NAMES[sIcon] || 'none',
                layout: LAYOUT_ENUM_NAMES[sLay] || 'auto',
              });
            }
          }

          let reset = null;
          if (resetPtr) {
            reset = {
              promptEn: this.mem.readU16String(this.mem.readU64(resetPtr + 0x00n)),
              promptZh: this.mem.readU16String(this.mem.readU64(resetPtr + 0x08n)),
              detailEn: this.mem.readU16String(this.mem.readU64(resetPtr + 0x10n)),
              detailZh: this.mem.readU16String(this.mem.readU64(resetPtr + 0x18n)),
            };
          }

          this.mounts.push({
            category: CATEGORY_KEYS[category] || 'extensions',
            categoryIdx: category,
            kind: kind === 1 ? 'subpage' : 'inline',
            order,
            first,
            count: rowCount,
            icon: ICON_ENUM_NAMES[icon] || 'none',
            layout: LAYOUT_ENUM_NAMES[layout] || 'auto',
            summary: SUMMARY_ENUM_NAMES[summary] || 'none',
            flags,
            disabledKind,
            styles,
            title: { en: titleEn, zh: titleZh || titleEn },
            note: { en: noteEn, zh: noteZh || noteEn },
            reset,
            requiresPlugin: reqPlugin || null,
          });
        }
        this.x[0] = 0n;
        return;
      }
      case 'osd_register_hud': {
        if (a0) this.hudDesc = { formatHud: this.mem.readU64(a0) };
        this.x[0] = 0n;
        return;
      }
      case 'osd_register_overlay': {
        if (a0) this.overlayDesc = { formatTags: this.mem.readU64(a0), onLiveKey: this.mem.readU64(a0 + 8n) };
        this.x[0] = 0n;
        return;
      }
      case 'osd_report_error': {
        this.errors.push({ title: this.mem.readU16String(a0), va: '0x' + a1.toString(16), rc: Number(s32(a4)) });
        this.x[0] = 0n;
        return;
      }
      case 'log_line': {
        if (a0) this.logs.push(this.mem.readCString(a0, 128));
        this.x[0] = 0n;
        return;
      }
      case 'get_feature_flags': {
        this.x[0] = 0xFFn; // All ABI v15 extended features active
        return;
      }
      case 'hotkey_register': {
        this.x[0] = BigInt(this.hotkeySeq++);
        return;
      }
      case '__ps_mgr_register': {
        // Capture struct s5m2_ps_desc (verified offsets from mods/photo_style_mgr/ps_mgr_api.h)
        if (a0) {
          const styleId = this.mem.readU16(a0 + 0x04n);
          const flags = this.mem.readU32(a0 + 0x10n);
          const lutSize = Number(this.mem.readU64(a0 + 0x38n));
          const logName = this.mem.readCString(this.mem.readU64(a0 + 0x50n), 32);
          const titlePoolPtr = this.mem.readU64(a0 + 0x58n);
          const langOffPtr = this.mem.readU64(a0 + 0x60n);
          const langLenPtr = this.mem.readU64(a0 + 0x68n);
          const univLen = this.mem.readU16(a0 + 0x70n);

          let title = '';
          let titleEn = '';
          if (titlePoolPtr) {
            const readLangSlot = (idx) => {
              const off = this.mem.readU16(langOffPtr + BigInt(idx * 2));
              const len = this.mem.readU16(langLenPtr + BigInt(idx * 2));
              if (!len) return '';
              const chars = [];
              for (let k = 0; k < Math.min(len, 48); k++) {
                const c = this.mem.readU16(titlePoolPtr + BigInt((off + k) * 2));
                if (c === 0) break;
                chars.push(c);
              }
              return String.fromCharCode(...chars);
            };
            if (langOffPtr && langLenPtr) {
              // Panasonic 29-language table: 0=JA, 1=EN, 14/26=ZH-CN
              titleEn = readLangSlot(1) || readLangSlot(0);
              title = titleEn;
            } else if (univLen > 0) {
              const chars = [];
              for (let k = 0; k < Math.min(univLen, 48); k++) {
                const c = this.mem.readU16(titlePoolPtr + BigInt(k * 2));
                if (c === 0) break;
                chars.push(c);
              }
              title = String.fromCharCode(...chars);
              titleEn = title;
            } else {
              title = this.mem.readU16String(titlePoolPtr, 48);
              titleEn = title;
            }
          }
          this.photoStyles.push({
            styleId,
            logName: logName || this.modName,
            title: title || logName || this.modName,
            titleEn: titleEn || title || logName || this.modName,
            flags,
            lutSize,
            pathBLut: Boolean(flags & (1 << 7)),
            logParams: Boolean(flags & (1 << 8)),
          });
        }
        this.x[0] = 0n;
        return;
      }
      case '__sd_ses_valid': {
        this.x[0] = 1n;
        return;
      }
      default: {
        this.x[0] = 0n;
        return;
      }
    }
  }

  // ---- Query live registered page rows by invoking plugin's real AArch64 callbacks ----
  queryRows(lang = 'zh') {
    if (!this.pageDesc || !this.pageDesc.getCount || !this.pageDesc.getItem) return [];
    this.setLanguage(lang);
    const total = Math.min(Number(this.call(this.pageDesc.getCount) & MASK32), 128);
    const viewVa = SCRATCH_VA;
    const rows = [];
    for (let i = 0; i < total; i++) {
      // Core zeroes struct s5m2_osd_item_view (80 bytes) before calling get_item
      for (let off = 0; off < 80; off += 8) this.mem.writeU64(viewVa + BigInt(off), 0n);
      const rc = Number(s32(this.call(this.pageDesc.getItem, [BigInt(i), viewVa])));
      if (rc !== 0) continue;

      const name = this.mem.readU16String(this.mem.readU64(viewVa + 0x00n), 96);
      const badge = this.mem.readU16String(this.mem.readU64(viewVa + 0x08n), 32);
      const val = this.mem.readU16String(this.mem.readU64(viewVa + 0x10n), 64);
      const desc = this.mem.readU16String(this.mem.readU64(viewVa + 0x18n), 96);
      const meta = this.mem.readU16String(this.mem.readU64(viewVa + 0x20n), 64);
      const badgeColor = this.mem.readU8(viewVa + 0x28n);
      const valKindIdx = this.mem.readU8(viewVa + 0x29n);
      const isOn = this.mem.readU8(viewVa + 0x2An) !== 0;
      const isWarn = this.mem.readU8(viewVa + 0x2Bn) !== 0;
      const optCount = Math.min(this.mem.readU32(viewVa + 0x2Cn), 32);
      const curOpt = this.mem.readU32(viewVa + 0x30n);
      const optsPtr = this.mem.readU64(viewVa + 0x38n);

      const options = [];
      if (optsPtr && optCount > 0) {
        for (let k = 0; k < optCount; k++) {
          const sPtr = this.mem.readU64(optsPtr + BigInt(k * 8));
          options.push(this.mem.readU16String(sPtr, 64));
        }
      }

      rows.push({
        idx: i,
        name,
        badge,
        val,
        desc,
        meta,
        badgeColor,
        isSection: Boolean(badgeColor & 0x20),
        isDisabled: Boolean(badgeColor & 0x40),
        showNote: Boolean(badgeColor & 0x10),
        optPreview: Boolean(badgeColor & 0x80),
        valKind: VAL_KIND_NAMES[valKindIdx] || 'info',
        isOn,
        isWarn,
        options,
        currentOption: curOpt,
      });
    }
    return rows;
  }

  queryHud(lang = 'zh') {
    if (!this.hudDesc || !this.hudDesc.formatHud) return null;
    this.setLanguage(lang);
    const bufVa = SCRATCH_VA + 0x200n;
    const dotVa = SCRATCH_VA + 0x300n;
    const txtVa = SCRATCH_VA + 0x304n;
    for (let off = 0; off < 128; off += 8) this.mem.writeU64(bufVa + BigInt(off), 0n);
    this.mem.writeU32(dotVa, 0);
    this.mem.writeU32(txtVa, 0);
    const len = Number(s32(this.call(this.hudDesc.formatHud, [bufVa, 48n, dotVa, txtVa])));
    const text = this.mem.readU16String(bufVa, 48);
    if (!text && len <= 0) return null;
    return {
      text,
      dotRgba: this.mem.readU32(dotVa),
      textRgba: this.mem.readU32(txtVa),
    };
  }

  queryOverlay(lang = 'zh') {
    if (!this.overlayDesc || !this.overlayDesc.formatTags) return [];
    this.setLanguage(lang);
    const tagsVa = SCRATCH_VA + 0x400n;
    for (let off = 0; off < 16 * 56; off += 8) this.mem.writeU64(tagsVa + BigInt(off), 0n);
    const count = Math.min(Number(this.call(this.overlayDesc.formatTags, [tagsVa, 16n]) & MASK32), 16);
    const tags = [];
    for (let i = 0; i < count; i++) {
      const t = tagsVa + BigInt(i * 56);
      tags.push({
        x: (this.mem.readU16(t + 0n) << 16) >> 16,
        y: (this.mem.readU16(t + 2n) << 16) >> 16,
        w: (this.mem.readU16(t + 4n) << 16) >> 16,
        h: (this.mem.readU16(t + 6n) << 16) >> 16,
        bgRgba: this.mem.readU32(t + 8n),
        borderRgba: this.mem.readU32(t + 12n),
        textRgba: this.mem.readU32(t + 16n),
        fontPx: this.mem.readU8(t + 20n),
        radius: this.mem.readU8(t + 21n),
        borderPx: this.mem.readU8(t + 22n),
        text: this.mem.readU16String(t + 24n, 16),
      });
    }
    return tags;
  }

  invokeAction(rowIdx, actionKind) {
    if (!this.pageDesc || !this.pageDesc.onAction) return -1;
    return Number(s32(this.call(this.pageDesc.onAction, [BigInt(rowIdx), BigInt(actionKind)])));
  }

  extractFullDescriptor() {
    const rowsZh = this.queryRows('zh');
    const rowsEn = this.queryRows('en');
    const hudZh = this.queryHud('zh');
    const hudEn = this.queryHud('en');
    const overlayTags = this.queryOverlay('zh');

    let tabTitle = '';
    let tabSub = '';
    if (this.pageDesc) {
      // Read live tab_title / tab_sub pointers (may have been updated by mod_main)
      const tt = this.mem.readU64(this.pageDesc.ptr + 0x00n);
      const ts = this.mem.readU64(this.pageDesc.ptr + 0x08n);
      tabTitle = this.mem.readU16String(tt, 64);
      tabSub = this.mem.readU16String(ts, 64);
    }

    // Replicate exact Core s5m2_ui_mount.h generic page fallback:
    // If plugin called osd_register_page() WITHOUT osd_mount(), auto-mount in Extensions!
    let effectiveMounts = this.mounts;
    let genericFallback = false;
    if (this.pageDesc && this.mounts.length === 0 && rowsZh.length > 0) {
      genericFallback = true;
      effectiveMounts = [{
        category: 'extensions',
        categoryIdx: 3,
        kind: 'subpage',
        order: 900,
        first: 0,
        count: rowsZh.length,
        icon: 'grid',
        layout: 'auto',
        summary: 'none',
        flags: 0,
        disabledKind: 0,
        styles: [],
        title: { en: tabTitle || this.modName, zh: tabTitle || this.modName },
        note: { en: tabSub, zh: tabSub },
        reset: null,
        requiresPlugin: null,
      }];
    }

    return {
      id: this.modName.toUpperCase(),
      initRc: this.initRc,
      hookRecoveryUsed: this.hookRecoveryUsed,
      insnsExecuted: this.totalInsns,
      unsupportedInsn: this.unsupportedInsn,
      tabTitle,
      tabSub,
      hasPage: Boolean(this.pageDesc),
      hasAction: Boolean(this.pageDesc?.onAction),
      genericFallback,
      mounts: effectiveMounts,
      rows: { zh: rowsZh, en: rowsEn },
      hud: (hudZh || hudEn) ? { zh: hudZh, en: hudEn } : null,
      overlayTags,
      photoStyles: this.photoStyles,
      guardedSettings: this.guardedSettings,
      hooks: {
        osdRegisterPage: Boolean(this.pageDesc),
        osdMountCount: this.mounts.length,
        osdRegisterHud: Boolean(this.hudDesc),
        osdRegisterOverlay: Boolean(this.overlayDesc),
        psMgrStyles: this.photoStyles.length,
        servicesRegistered: this.registeredServices,
        guardedSettingsCount: this.guardedSettings.length,
        inlineHookCount: this.inlineHooks.length,
        blHookCount: this.blHooks.length,
        midHookCount: this.midHooks.length,
        patchCount: this.patchedAddrs.length,
        logs: this.logs,
      },
    };
  }

  // =========================================================================
  // AArch64 Integer Instruction Decoder & Executor (ARMv8-A General Regs Only)
  // =========================================================================
  _getX(r, spOk = false) {
    if (r === 31) return spOk ? this.sp : 0n;
    return this.x[r];
  }

  _setX(r, val, sf = 1, spOk = false) {
    const v = sf ? (val & MASK64) : (val & MASK32);
    if (r === 31) {
      if (spOk) this.sp = v;
      return;
    }
    this.x[r] = v;
  }

  _addWithCarry(a, b, carryIn, sf, setFlags) {
    const mask = sf ? MASK64 : MASK32;
    const sign = sf ? SIGN64 : SIGN32;
    const ua = a & mask;
    const ub = b & mask;
    const sum = ua + ub + (carryIn ? 1n : 0n);
    const res = sum & mask;
    if (setFlags) {
      this.N = (res & sign) !== 0n;
      this.Z = res === 0n;
      this.C = sum > mask;
      this.V = (((ua ^ res) & (ub ^ res) & sign) !== 0n);
    }
    return res;
  }

  _evalCond(cond) {
    let r;
    switch (cond >>> 1) {
      case 0: r = this.Z; break;                     // EQ / NE
      case 1: r = this.C; break;                     // CS / CC
      case 2: r = this.N; break;                     // MI / PL
      case 3: r = this.V; break;                     // VS / VC
      case 4: r = this.C && !this.Z; break;          // HI / LS
      case 5: r = this.N === this.V; break;          // GE / LT
      case 6: r = !this.Z && (this.N === this.V); break; // GT / LE
      default: return true;                          // AL / NV
    }
    return (cond & 1) ? !r : r;
  }

  _shiftReg(val, type, amt, sf) {
    const bits = sf ? 64 : 32;
    const mask = sf ? MASK64 : MASK32;
    const v = val & mask;
    const s = amt & (bits - 1);
    if (s === 0) return v;
    const sB = BigInt(s);
    switch (type) {
      case 0: return (v << sB) & mask;                                         // LSL
      case 1: return v >> sB;                                                  // LSR
      case 2: return (BigInt.asIntN(bits, v) >> sB) & mask;                    // ASR
      case 3: return ((v >> sB) | (v << BigInt(bits - s))) & mask;             // ROR
      default: return v;
    }
  }

  _extendReg(val, option, shift, sf) {
    let v;
    switch (option) {
      case 0: v = val & 0xFFn; break;                                   // UXTB
      case 1: v = val & 0xFFFFn; break;                                 // UXTH
      case 2: v = val & MASK32; break;                                  // UXTW
      case 3: v = val & MASK64; break;                                  // UXTX
      case 4: v = BigInt.asIntN(8, val & 0xFFn) & MASK64; break;        // SXTB
      case 5: v = BigInt.asIntN(16, val & 0xFFFFn) & MASK64; break;     // SXTH
      case 6: v = BigInt.asIntN(32, val & MASK32) & MASK64; break;      // SXTW
      case 7: v = val & MASK64; break;                                  // SXTX
      default: v = val;
    }
    const mask = sf ? MASK64 : MASK32;
    return (v << BigInt(shift)) & mask;
  }

  _step(insn) {
    const nextPc = (this.pc + 4n) & MASK64;
    const op0 = (insn >>> 25) & 0xF;

    // 1. Data Processing -- Immediate (op0 = 100x -> 8 or 9)
    if ((op0 & 0xE) === 0x8) {
      const op1 = (insn >>> 23) & 7;
      const sf = (insn >>> 31) & 1;
      const rd = insn & 31;
      const rn = (insn >>> 5) & 31;

      if ((op1 & 6) === 0) {
        // ADR / ADRP
        const immlo = (insn >>> 29) & 3;
        const immhi = (insn >>> 5) & 0x7FFFF;
        const imm21 = BigInt((immhi << 2) | immlo);
        const sImm = signExtend(imm21, 21);
        if (sf) {
          this._setX(rd, ((this.pc & ~0xFFFn) + (sImm << 12n)) & MASK64, 1);
        } else {
          this._setX(rd, (this.pc + sImm) & MASK64, 1);
        }
        this.pc = nextPc;
        return;
      }
      if ((op1 & 6) === 2) {
        // ADD/ADDS/SUB/SUBS (immediate)
        const sub = (insn >>> 30) & 1;
        const setF = (insn >>> 29) & 1;
        const sh = (insn >>> 22) & 1;
        let imm = BigInt((insn >>> 10) & 0xFFF);
        if (sh) imm <<= 12n;
        const lhs = this._getX(rn, true);
        const mask = sf ? MASK64 : MASK32;
        const res = sub
          ? this._addWithCarry(lhs, (~imm) & mask, true, sf, setF)
          : this._addWithCarry(lhs, imm, false, sf, setF);
        this._setX(rd, res, sf, !setF);
        this.pc = nextPc;
        return;
      }
      if (op1 === 4) {
        // Logical (immediate): AND / ORR / EOR / ANDS
        const opc = (insn >>> 29) & 3;
        const immN = (insn >>> 22) & 1;
        const immr = (insn >>> 16) & 0x3F;
        const imms = (insn >>> 10) & 0x3F;
        const imm = decodeBitmask(immN, imms, immr, sf);
        const mask = sf ? MASK64 : MASK32;
        const lhs = this._getX(rn, false) & mask;
        let res;
        if (opc === 0) res = lhs & imm;
        else if (opc === 1) res = lhs | imm;
        else if (opc === 2) res = lhs ^ imm;
        else {
          res = lhs & imm;
          this.N = (res & (sf ? SIGN64 : SIGN32)) !== 0n;
          this.Z = res === 0n;
          this.C = false;
          this.V = false;
        }
        this._setX(rd, res, sf, opc !== 3);
        this.pc = nextPc;
        return;
      }
      if (op1 === 5) {
        // Move Wide (immediate): MOVN / MOVZ / MOVK
        const opc = (insn >>> 29) & 3;
        const hw = (insn >>> 21) & 3;
        const imm16 = BigInt((insn >>> 5) & 0xFFFF);
        const pos = BigInt(hw * 16);
        const mask = sf ? MASK64 : MASK32;
        let res;
        if (opc === 0) res = (~(imm16 << pos)) & mask;          // MOVN
        else if (opc === 2) res = (imm16 << pos) & mask;        // MOVZ
        else if (opc === 3) {                                   // MOVK
          const cur = this._getX(rd, false) & mask;
          res = (cur & ~(0xFFFFn << pos)) | (imm16 << pos);
        } else res = 0n;
        this._setX(rd, res, sf);
        this.pc = nextPc;
        return;
      }
      if (op1 === 6) {
        // Bitfield: SBFM / BFM / UBFM
        const opc = (insn >>> 29) & 3;
        const immr = (insn >>> 16) & 0x3F;
        const imms = (insn >>> 10) & 0x3F;
        const bits = sf ? 64 : 32;
        const mask = sf ? MASK64 : MASK32;
        const src = this._getX(rn, false) & mask;
        let res;
        if (imms >= immr) {
          const width = imms - immr + 1;
          const field = (src >> BigInt(immr)) & ((1n << BigInt(width)) - 1n);
          if (opc === 0) { // SBFM (SBFX / ASR / SXTB / SXTH / SXTW)
            res = BigInt.asIntN(width, field) & mask;
          } else if (opc === 2) { // UBFM (UBFX / LSR / UXTB / UXTH)
            res = field;
          } else { // BFM (BFXIL)
            const dst = this._getX(rd, false) & mask;
            const fmask = (1n << BigInt(width)) - 1n;
            res = (dst & ~fmask) | field;
          }
        } else {
          const width = imms + 1;
          const lsb = bits - immr;
          const field = src & ((1n << BigInt(width)) - 1n);
          if (opc === 0) { // SBFM (SBFIZ)
            const sField = BigInt.asIntN(width, field);
            res = (sField << BigInt(lsb)) & mask;
          } else if (opc === 2) { // UBFM (UBFIZ / LSL)
            res = (field << BigInt(lsb)) & mask;
          } else { // BFM (BFI)
            const dst = this._getX(rd, false) & mask;
            const fmask = ((1n << BigInt(width)) - 1n) << BigInt(lsb);
            res = (dst & ~fmask) | ((field << BigInt(lsb)) & mask);
          }
        }
        this._setX(rd, res, sf);
        this.pc = nextPc;
        return;
      }
      if (op1 === 7) {
        // EXTR
        const rm = (insn >>> 16) & 31;
        const imms = (insn >>> 10) & 0x3F;
        const bits = sf ? 64 : 32;
        const mask = sf ? MASK64 : MASK32;
        const hi = this._getX(rn, false) & mask;
        const lo = this._getX(rm, false) & mask;
        const concat = (hi << BigInt(bits)) | lo;
        this._setX(rd, (concat >> BigInt(imms)) & mask, sf);
        this.pc = nextPc;
        return;
      }
    }

    // 2. Branches, Exception Generating & System Instructions (op0 = 101x -> 10 or 11)
    if ((op0 & 0xE) === 0xA) {
      const op26 = (insn >>> 26) & 0x3F;
      // B / BL
      if (op26 === 0x05 || op26 === 0x25) {
        const imm26 = BigInt(insn & 0x03FFFFFF);
        const off = signExtend(imm26, 26) << 2n;
        if (op26 === 0x25) this.x[30] = nextPc;
        this.pc = (this.pc + off) & MASK64;
        return;
      }
      const op25 = (insn >>> 25) & 0x3F; // bits [30:25]
      // CBZ / CBNZ (bits [30:25] == 011010)
      if (op25 === 0x1A) {
        const sf = (insn >>> 31) & 1;
        const nz = (insn >>> 24) & 1;
        const rt = insn & 31;
        const imm19 = BigInt((insn >>> 5) & 0x7FFFF);
        const val = this._getX(rt, false) & (sf ? MASK64 : MASK32);
        const take = nz ? (val !== 0n) : (val === 0n);
        this.pc = take ? ((this.pc + (signExtend(imm19, 19) << 2n)) & MASK64) : nextPc;
        return;
      }
      // TBZ / TBNZ (bits [30:25] == 011011)
      if (op25 === 0x1B) {
        const b5 = (insn >>> 31) & 1;
        const nz = (insn >>> 24) & 1;
        const b40 = (insn >>> 19) & 0x1F;
        const bit = (b5 << 5) | b40;
        const imm14 = BigInt((insn >>> 5) & 0x3FFF);
        const rt = insn & 31;
        const set = ((this._getX(rt, false) >> BigInt(bit)) & 1n) !== 0n;
        const take = nz ? set : !set;
        this.pc = take ? ((this.pc + (signExtend(imm14, 14) << 2n)) & MASK64) : nextPc;
        return;
      }
      // B.cond
      if ((insn >>> 24) === 0x54) {
        const cond = insn & 0xF;
        const imm19 = BigInt((insn >>> 5) & 0x7FFFF);
        this.pc = this._evalCond(cond) ? ((this.pc + (signExtend(imm19, 19) << 2n)) & MASK64) : nextPc;
        return;
      }
      // Unconditional branch register: BR / BLR / RET
      if ((insn >>> 25) === 0x6B) {
        const opc = (insn >>> 21) & 0xF;
        const rn = (insn >>> 5) & 31;
        const target = this._getX(rn, false);
        if (opc === 1) this.x[30] = nextPc; // BLR
        this.pc = target;
        return;
      }
      // System / Barriers / NOP / Hints / AT / MRS / MSR
      if ((insn >>> 22) === 0x354) {
        const masked = (insn & 0xFFFFFFE0) >>> 0;
        // AT S1E1R, Xt (0xD5087800 | rt): S5M2 EL1 Tier-2 VA->PA (+0x300000000)
        if (masked === 0xD5087800) {
          const va = this._getX(insn & 31, false);
          this.parEl1 = ((va + 0x300000000n) & ~0xFFFn);
          this.pc = nextPc;
          return;
        }
        // MRS Xt, sysreg
        if ((insn >>> 21) & 1) {
          if (masked === 0xD5387400) {
            // MRS Xt, PAR_EL1
            this._setX(insn & 31, this.parEl1, 1);
          } else {
            this._setX(insn & 31, BigInt(this.totalInsns), 1);
          }
        }
        this.pc = nextPc;
        return;
      }
      // NOP / DMB / DSB / ISB / CLREX / BRK
      this.pc = nextPc;
      return;
    }

    // 3. Loads and Stores (op0 = x1x0 -> (op0 & 5) === 4)
    if ((op0 & 0x5) === 0x4) {
      const op1 = (insn >>> 28) & 0xF;
      const op2 = (insn >>> 26) & 1; // V bit (0 for general regs)
      const op3 = (insn >>> 23) & 3;
      const rt = insn & 31;
      const rn = (insn >>> 5) & 31;

      if (op2 === 0) {
        // Load register literal (LDR Wt/Xt / LDRSW)
        if ((op1 & 3) === 1 && ((insn >>> 24) & 3) === 0) {
          const opc = (insn >>> 30) & 3;
          const imm19 = BigInt((insn >>> 5) & 0x7FFFF);
          const addr = (this.pc + (signExtend(imm19, 19) << 2n)) & MASK64;
          if (opc === 0) this._setX(rt, BigInt(this.mem.readU32(addr)), 0);
          else if (opc === 1) this._setX(rt, this.mem.readU64(addr), 1);
          else if (opc === 2) this._setX(rt, signExtend(BigInt(this.mem.readU32(addr)), 32), 1);
          this.pc = nextPc;
          return;
        }

        // Load/Store Register Pair: STP / LDP / LDPSW
        if ((op1 & 3) === 2) {
          const opc = (insn >>> 30) & 3;
          const L = (insn >>> 22) & 1;
          const mode = (insn >>> 23) & 3; // 0=NP, 1=post, 2=signed-off, 3=pre
          const imm7 = BigInt((insn >>> 15) & 0x7F);
          const rt2 = (insn >>> 10) & 31;
          const scale = (opc === 2) ? 3 : 2;
          const offset = signExtend(imm7, 7) << BigInt(scale);
          const base = this._getX(rn, true);
          const addr = (mode === 1) ? base : ((base + offset) & MASK64);
          const stride = BigInt(1 << scale);
          if (L) {
            if (opc === 2) {
              this._setX(rt, this.mem.readU64(addr), 1);
              this._setX(rt2, this.mem.readU64(addr + stride), 1);
            } else if (opc === 1) {
              this._setX(rt, signExtend(BigInt(this.mem.readU32(addr)), 32), 1);
              this._setX(rt2, signExtend(BigInt(this.mem.readU32(addr + stride)), 32), 1);
            } else {
              this._setX(rt, BigInt(this.mem.readU32(addr)), 0);
              this._setX(rt2, BigInt(this.mem.readU32(addr + stride)), 0);
            }
          } else {
            if (opc === 2) {
              this.mem.writeU64(addr, this._getX(rt, false));
              this.mem.writeU64(addr + stride, this._getX(rt2, false));
            } else {
              this.mem.writeU32(addr, Number(this._getX(rt, false) & MASK32));
              this.mem.writeU32(addr + stride, Number(this._getX(rt2, false) & MASK32));
            }
          }
          if (mode === 1 || mode === 3) {
            this._setX(rn, (base + offset) & MASK64, 1, true);
          }
          this.pc = nextPc;
          return;
        }

        // Load/Store Register (unsigned imm, unscaled, pre/post index, register offset)
        if ((op1 & 3) === 3) {
          const size = (insn >>> 30) & 3;
          const opc = (insn >>> 22) & 3;
          const isUnsignedImm = ((insn >>> 24) & 1) === 1;
          const base = this._getX(rn, true);
          let addr = base;
          let wb = false;
          let wbVal = base;

          if (isUnsignedImm) {
            const imm12 = BigInt((insn >>> 10) & 0xFFF);
            addr = (base + (imm12 << BigInt(size))) & MASK64;
          } else if (((insn >>> 21) & 1) === 1 && ((insn >>> 10) & 3) === 2) {
            // Register offset
            const rm = (insn >>> 16) & 31;
            const option = (insn >>> 13) & 7;
            const S = (insn >>> 12) & 1;
            const shift = S ? size : 0;
            const off = this._extendReg(this._getX(rm, false), option, shift, 1);
            addr = (base + off) & MASK64;
          } else {
            // Unscaled / Post-index / Pre-index
            const imm9 = BigInt((insn >>> 12) & 0x1FF);
            const off = signExtend(imm9, 9);
            const subMode = (insn >>> 10) & 3;
            if (subMode === 0 || subMode === 2) {
              addr = (base + off) & MASK64;
            } else if (subMode === 1) { // post-index
              addr = base;
              wb = true;
              wbVal = (base + off) & MASK64;
            } else if (subMode === 3) { // pre-index
              addr = (base + off) & MASK64;
              wb = true;
              wbVal = addr;
            }
          }

          // Execute load or store based on (size, opc)
          if (opc === 0) {
            // STRB / STRH / STR W / STR X
            const v = this._getX(rt, false);
            if (size === 0) this.mem.writeU8(addr, Number(v & 0xFFn));
            else if (size === 1) this.mem.writeU16(addr, Number(v & 0xFFFFn));
            else if (size === 2) this.mem.writeU32(addr, Number(v & MASK32));
            else this.mem.writeU64(addr, v);
          } else if (opc === 1) {
            // LDRB / LDRH / LDR W / LDR X
            if (size === 0) this._setX(rt, BigInt(this.mem.readU8(addr)), 0);
            else if (size === 1) this._setX(rt, BigInt(this.mem.readU16(addr)), 0);
            else if (size === 2) this._setX(rt, BigInt(this.mem.readU32(addr)), 0);
            else this._setX(rt, this.mem.readU64(addr), 1);
          } else if (opc === 2) {
            // LDRSB X / LDRSH X / LDRSW X / PRFM (size=3 -> no-op)
            if (size === 0) this._setX(rt, signExtend(BigInt(this.mem.readU8(addr)), 8), 1);
            else if (size === 1) this._setX(rt, signExtend(BigInt(this.mem.readU16(addr)), 16), 1);
            else if (size === 2) this._setX(rt, signExtend(BigInt(this.mem.readU32(addr)), 32), 1);
          } else if (opc === 3) {
            // LDRSB W / LDRSH W
            if (size === 0) this._setX(rt, signExtend(BigInt(this.mem.readU8(addr)), 8), 0);
            else if (size === 1) this._setX(rt, signExtend(BigInt(this.mem.readU16(addr)), 16), 0);
          }

          if (wb) this._setX(rn, wbVal, 1, true);
          this.pc = nextPc;
          return;
        }

        // Load-Acquire / Store-Release (LDAR / STLR / LDARB / STLRB / LDARH / STLRH)
        if ((op1 & 3) === 0 && ((insn >>> 24) & 1) === 0) {
          const size = (insn >>> 30) & 3;
          const L = (insn >>> 22) & 1;
          const addr = this._getX(rn, true);
          if (L) {
            if (size === 0) this._setX(rt, BigInt(this.mem.readU8(addr)), 0);
            else if (size === 1) this._setX(rt, BigInt(this.mem.readU16(addr)), 0);
            else if (size === 2) this._setX(rt, BigInt(this.mem.readU32(addr)), 0);
            else this._setX(rt, this.mem.readU64(addr), 1);
          } else {
            const v = this._getX(rt, false);
            if (size === 0) this.mem.writeU8(addr, Number(v & 0xFFn));
            else if (size === 1) this.mem.writeU16(addr, Number(v & 0xFFFFn));
            else if (size === 2) this.mem.writeU32(addr, Number(v & MASK32));
            else this.mem.writeU64(addr, v);
          }
          this.pc = nextPc;
          return;
        }
      }
      // Unused SIMD/FP mem op fallback (should never occur in -mgeneral-regs-only)
      this.pc = nextPc;
      return;
    }

    // 4. Data Processing -- Register (op0 = x101 -> (op0 & 7) === 5)
    if ((op0 & 0x7) === 0x5) {
      const sf = (insn >>> 31) & 1;
      const op28 = (insn >>> 28) & 1;
      const op24 = (insn >>> 24) & 1;
      const op21 = (insn >>> 21) & 0xF;
      const rd = insn & 31;
      const rn = (insn >>> 5) & 31;
      const rm = (insn >>> 16) & 31;
      const mask = sf ? MASK64 : MASK32;

      if (op28 === 0 && op24 === 0) {
        // Logical (shifted register): AND, BIC, ORR, ORN, EOR, EON, ANDS, BICS
        const opc = (insn >>> 29) & 3;
        const shift = (insn >>> 22) & 3;
        const N = (insn >>> 21) & 1;
        const imm6 = (insn >>> 10) & 0x3F;
        const lhs = this._getX(rn, false) & mask;
        let rhs = this._shiftReg(this._getX(rm, false), shift, imm6, sf);
        if (N) rhs = (~rhs) & mask;
        let res;
        if (opc === 0) res = lhs & rhs;
        else if (opc === 1) res = lhs | rhs;
        else if (opc === 2) res = lhs ^ rhs;
        else {
          res = lhs & rhs;
          this.N = (res & (sf ? SIGN64 : SIGN32)) !== 0n;
          this.Z = res === 0n;
          this.C = false;
          this.V = false;
        }
        this._setX(rd, res, sf);
        this.pc = nextPc;
        return;
      }

      if (op28 === 0 && op24 === 1) {
        const sub = (insn >>> 30) & 1;
        const setF = (insn >>> 29) & 1;
        if (((insn >>> 21) & 1) === 0) {
          // Add/Sub (shifted register)
          const shift = (insn >>> 22) & 3;
          const imm6 = (insn >>> 10) & 0x3F;
          const lhs = this._getX(rn, false) & mask;
          const rhs = this._shiftReg(this._getX(rm, false), shift, imm6, sf);
          const res = sub
            ? this._addWithCarry(lhs, (~rhs) & mask, true, sf, setF)
            : this._addWithCarry(lhs, rhs, false, sf, setF);
          this._setX(rd, res, sf);
        } else {
          // Add/Sub (extended register)
          const option = (insn >>> 13) & 7;
          const imm3 = (insn >>> 10) & 7;
          const lhs = this._getX(rn, true) & mask;
          const rhs = this._extendReg(this._getX(rm, false), option, imm3, sf);
          const res = sub
            ? this._addWithCarry(lhs, (~rhs) & mask, true, sf, setF)
            : this._addWithCarry(lhs, rhs, false, sf, setF);
          this._setX(rd, res, sf, !setF);
        }
        this.pc = nextPc;
        return;
      }

      if (op28 === 1 && op24 === 0) {
        if (op21 === 0) {
          // Add/Sub with carry: ADC / ADCS / SBC / SBCS
          const sub = (insn >>> 30) & 1;
          const setF = (insn >>> 29) & 1;
          const lhs = this._getX(rn, false) & mask;
          const rhs = this._getX(rm, false) & mask;
          const res = sub
            ? this._addWithCarry(lhs, (~rhs) & mask, this.C, sf, setF)
            : this._addWithCarry(lhs, rhs, this.C, sf, setF);
          this._setX(rd, res, sf);
          this.pc = nextPc;
          return;
        }
        if (op21 === 2) {
          // Conditional compare (register / immediate): CCMN / CCMP
          const sub = (insn >>> 30) & 1;
          const isImm = ((insn >>> 11) & 1) === 1;
          const cond = (insn >>> 12) & 0xF;
          const nzcv = insn & 0xF;
          if (this._evalCond(cond)) {
            const lhs = this._getX(rn, false) & mask;
            const rhs = isImm ? BigInt(rm) : (this._getX(rm, false) & mask);
            if (sub) this._addWithCarry(lhs, (~rhs) & mask, true, sf, true);
            else this._addWithCarry(lhs, rhs, false, sf, true);
          } else {
            this.N = Boolean(nzcv & 8);
            this.Z = Boolean(nzcv & 4);
            this.C = Boolean(nzcv & 2);
            this.V = Boolean(nzcv & 1);
          }
          this.pc = nextPc;
          return;
        }
        if (op21 === 4) {
          // Conditional select: CSEL / CSINC / CSINV / CSNEG
          const inv = (insn >>> 30) & 1;
          const inc = (insn >>> 10) & 1;
          const cond = (insn >>> 12) & 0xF;
          let res;
          if (this._evalCond(cond)) {
            res = this._getX(rn, false) & mask;
          } else {
            res = this._getX(rm, false) & mask;
            if (inv) res = (~res) & mask;
            if (inc) res = (res + 1n) & mask;
          }
          this._setX(rd, res, sf);
          this.pc = nextPc;
          return;
        }
        if (op21 === 6) {
          const S = (insn >>> 29) & 1;
          const op = (insn >>> 30) & 1;
          if (op === 1 && S === 0) {
            // Data-processing (1 source): RBIT / REV16 / REV32 / REV / CLZ / CLS
            const opcode = (insn >>> 10) & 0x3F;
            const src = this._getX(rn, false) & mask;
            const bits = sf ? 64 : 32;
            let res = 0n;
            if (opcode === 0) { // RBIT
              for (let b = 0; b < bits; b++) {
                if ((src >> BigInt(b)) & 1n) res |= 1n << BigInt(bits - 1 - b);
              }
            } else if (opcode === 1) { // REV16
              for (let sh = 0; sh < bits; sh += 16) {
                const h = (src >> BigInt(sh)) & 0xFFFFn;
                res |= (((h & 0xFFn) << 8n) | (h >> 8n)) << BigInt(sh);
              }
            } else if (opcode === 2) { // REV32 (or REV for 32-bit)
              for (let sh = 0; sh < bits; sh += 32) {
                const w = (src >> BigInt(sh)) & MASK32;
                const rev = ((w & 0xFFn) << 24n) | ((w & 0xFF00n) << 8n) | ((w >> 8n) & 0xFF00n) | ((w >> 24n) & 0xFFn);
                res |= rev << BigInt(sh);
              }
            } else if (opcode === 3) { // REV64
              for (let b = 0; b < 8; b++) {
                res |= ((src >> BigInt(b * 8)) & 0xFFn) << BigInt((7 - b) * 8);
              }
            } else if (opcode === 4) { // CLZ
              let cnt = 0;
              for (let b = bits - 1; b >= 0; b--) {
                if ((src >> BigInt(b)) & 1n) break;
                cnt++;
              }
              res = BigInt(cnt);
            } else if (opcode === 5) { // CLS
              const signBit = (src >> BigInt(bits - 1)) & 1n;
              let cnt = 0;
              for (let b = bits - 2; b >= 0; b--) {
                if (((src >> BigInt(b)) & 1n) !== signBit) break;
                cnt++;
              }
              res = BigInt(cnt);
            }
            this._setX(rd, res, sf);
            this.pc = nextPc;
            return;
          }
          if (op === 0 && S === 0) {
            // Data-processing (2 source): UDIV / SDIV / LSLV / LSRV / ASRV / RORV
            const opcode = (insn >>> 10) & 0x3F;
            const lhs = this._getX(rn, false) & mask;
            const rhs = this._getX(rm, false) & mask;
            const bits = sf ? 64 : 32;
            let res = 0n;
            if (opcode === 2) { // UDIV
              res = rhs === 0n ? 0n : (lhs / rhs);
            } else if (opcode === 3) { // SDIV
              const sl = BigInt.asIntN(bits, lhs);
              const sr = BigInt.asIntN(bits, rhs);
              res = sr === 0n ? 0n : ((sl / sr) & mask);
            } else if (opcode === 8) { // LSLV
              res = (lhs << (rhs & BigInt(bits - 1))) & mask;
            } else if (opcode === 9) { // LSRV
              res = lhs >> (rhs & BigInt(bits - 1));
            } else if (opcode === 10) { // ASRV
              res = (BigInt.asIntN(bits, lhs) >> (rhs & BigInt(bits - 1))) & mask;
            } else if (opcode === 11) { // RORV
              res = ror(lhs, Number(rhs & BigInt(bits - 1)), bits);
            }
            this._setX(rd, res, sf);
            this.pc = nextPc;
            return;
          }
        }
      }

      if (op28 === 1 && op24 === 1) {
        // Data-processing (3 source): MADD / MSUB / SMADDL / SMSUBL / SMULH / UMADDL / UMSUBL / UMULH
        const op31 = (insn >>> 21) & 7;
        const o0 = (insn >>> 15) & 1;
        const ra = (insn >>> 10) & 31;
        const vn = this._getX(rn, false);
        const vm = this._getX(rm, false);
        const va = this._getX(ra, false);
        let res = 0n;
        if (op31 === 0) { // MADD / MSUB
          const prod = (vn & mask) * (vm & mask);
          res = (o0 ? ((va & mask) - prod) : ((va & mask) + prod)) & mask;
          this._setX(rd, res, sf);
        } else if (op31 === 1) { // SMADDL / SMSUBL
          const prod = BigInt.asIntN(32, vn & MASK32) * BigInt.asIntN(32, vm & MASK32);
          res = (o0 ? (va - prod) : (va + prod)) & MASK64;
          this._setX(rd, res, 1);
        } else if (op31 === 2) { // SMULH
          const prod = s64(vn) * s64(vm);
          res = (prod >> 64n) & MASK64;
          this._setX(rd, res, 1);
        } else if (op31 === 5) { // UMADDL / UMSUBL
          const prod = (vn & MASK32) * (vm & MASK32);
          res = (o0 ? (va - prod) : (va + prod)) & MASK64;
          this._setX(rd, res, 1);
        } else if (op31 === 6) { // UMULH
          const prod = vn * vm;
          res = (prod >> 64n) & MASK64;
          this._setX(rd, res, 1);
        }
        this.pc = nextPc;
        return;
      }
    }

    // Record any unexpected instruction for diagnostics and advance safely
    if (!this.unsupportedInsn) {
      this.unsupportedInsn = { pc: '0x' + this.pc.toString(16), insn: '0x' + insn.toString(16).padStart(8, '0') };
    }
    this.pc = nextPc;
  }
}

export function inspectLmdWithVm(rawBytes, opts = {}) {
  const vm = new LumenCoreVM(opts);
  const header = vm.loadLmod(rawBytes);
  vm.initPlugin();
  const descriptor = vm.extractFullDescriptor();
  return { vm, header, descriptor };
}
