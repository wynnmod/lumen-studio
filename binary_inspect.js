// Lumen Studio — Real Browser Binary Parsers (LMOD v1/v2, LMET v1, UPD\0) & Web Hardware Adapters
// Supports File System Access API (SD Card), WebSerial (04DA:FFFE CDC-ACM / Lyre), and WebUSB (04DA:2370).

import { CORE_RELEASES, PLUGIN_CATALOG } from './catalog.js';

// ---- IEEE 802.3 CRC32 (identical to zlib.crc32 & lmod_crc32) ----
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let b = 0; b < 8; b++) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xFFFFFFFF;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

export function hex32(val) {
  return (val >>> 0).toString(16).padStart(8, '0');
}

export function hex16(val) {
  return '0x' + (val & 0xFFFF).toString(16).padStart(4, '0');
}

export function hexBytes(bytes, offset = 0, length = 32) {
  const end = Math.min(bytes.length, offset + length);
  const out = [];
  for (let i = offset; i < end; i++) {
    out.push(bytes[i].toString(16).padStart(2, '0'));
  }
  return out.join(' ');
}

export function formatBytes(n) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function packSemver(verStr) {
  const parts = String(verStr || '0.0.0').replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0);
  return (((parts[0] & 0x3FF) << 20) | ((parts[1] & 0x3FF) << 10) | (parts[2] & 0x3FF)) >>> 0;
}

export function unpackSemver(u32) {
  const major = (u32 >>> 20) & 0x3FF;
  const minor = (u32 >>> 10) & 0x3FF;
  const patch = u32 & 0x3FF;
  return `${major}.${minor}.${patch}`;
}

const td = new TextDecoder('utf-8');
const te = new TextEncoder();

function readCString(bytes, offset, maxLen) {
  let end = offset;
  const limit = Math.min(bytes.length, offset + maxLen);
  while (end < limit && bytes[end] !== 0) end++;
  return td.decode(bytes.subarray(offset, end));
}

// ---- LMET v1 Embedded Metadata Parser & Encoder ----
export const LMET_MAGIC = 0x54454D4C; // "LMET"
export const LMET_HDR_SIZE = 0x60;    // 96 B fixed header + aligned UTF-8 string pool

const ROLE_NAMES = ['plugin', 'core', 'service'];
const TIER_NAMES = ['experimental', 'qemu_verified', 'hw_verified'];
const CAT_NAMES  = ['quality', 'shoot', 'display', 'extensions', 'service', 'af'];
const FW_REQ_BITS = ['FOCUSPLUS_8SLOT', 'USBSSD_NATIVE', 'WIFI_SHMBOOT', 'EXT_TIER2'];
const MODEL_BITS  = ['S5M2', 'S5M2X', 'S9', 'S1M2E'];

export function scanLmet(bytes, start = 64, end = bytes.length) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const limit = Math.min(end, bytes.length) - LMET_HDR_SIZE;
  for (let off = (start + 3) & ~3; off <= limit; off += 4) {
    if (dv.getUint32(off, true) !== LMET_MAGIC) continue;
    const metaVer = dv.getUint16(off + 0x04, true);
    const totalSize = dv.getUint16(off + 0x06, true);
    if (metaVer !== 1 || totalSize < LMET_HDR_SIZE || off + totalSize > end) continue;
    const storedCrc = dv.getUint32(off + 0x08, true);
    const calcCrc = crc32(bytes, off + 0x0C, off + totalSize);
    if (storedCrc !== calcCrc) continue;

    const readStr = (slotIdx) => {
      const sOff = dv.getUint16(off + 0x44 + slotIdx * 4, true);
      const sLen = dv.getUint16(off + 0x44 + slotIdx * 4 + 2, true);
      if (!sLen || sOff + sLen > totalSize) return '';
      return td.decode(bytes.subarray(off + sOff, off + sOff + sLen));
    };

    const roleIdx = bytes[off + 0x0C];
    const tierIdx = bytes[off + 0x0D];
    const catIdx  = bytes[off + 0x0E];
    const fwMask  = dv.getUint32(off + 0x20, true);
    const modMask = dv.getUint32(off + 0x1C, true);
    const pFlags  = dv.getUint32(off + 0x24, true);

    const csv = (s) => s ? s.split(',').map(x => x.trim()).filter(Boolean) : [];

    return {
      offset: off,
      metaVer,
      totalSize,
      metaCrc32: hex32(storedCrc),
      crcValid: true,
      role: ROLE_NAMES[roleIdx] || `role#${roleIdx}`,
      verifyTier: TIER_NAMES[tierIdx] || 'experimental',
      category: CAT_NAMES[catIdx] || 'extensions',
      loadPriority: bytes[off + 0x0F],
      version: unpackSemver(dv.getUint32(off + 0x10, true)),
      coreAbiMin: dv.getUint16(off + 0x14, true),
      coreAbiMax: dv.getUint16(off + 0x16, true),
      coreAbiProvided: dv.getUint16(off + 0x18, true),
      targetFwVer: hex16(dv.getUint16(off + 0x1A, true)),
      targetModels: MODEL_BITS.filter((_, idx) => (modMask & (1 << idx)) !== 0),
      fwReqs: FW_REQ_BITS.filter((_, idx) => (fwMask & (1 << idx)) !== 0),
      flags: {
        guardedSetting: Boolean(pFlags & 1),
        defaultOff: Boolean(pFlags & 2),
        lockedIfDep: Boolean(pFlags & 4),
        hotpushSafe: Boolean(pFlags & 8),
      },
      pluginId: readCString(bytes, off + 0x28, 16),
      gitCommit: readCString(bytes, off + 0x38, 8),
      buildTimestamp: dv.getUint32(off + 0x40, true),
      titleZh: readStr(0),
      titleEn: readStr(1),
      summary: readStr(2),
      requires: csv(readStr(3)),
      conflicts: csv(readStr(4)),
      auxFiles: csv(readStr(5)),
      menuPath: readStr(6),
    };
  }
  return null;
}

export function encodeLmetBlock(meta) {
  const strings = [
    meta.titleZh || '',
    meta.titleEn || '',
    meta.summary || '',
    (meta.requires || []).join(','),
    (meta.conflicts || []).join(','),
    (meta.auxFiles || []).join(','),
    meta.menuPath || '',
  ].map(s => te.encode(s));

  let poolLen = 0;
  const slots = [];
  for (const s of strings) {
    slots.push({ off: LMET_HDR_SIZE + poolLen, len: s.length });
    poolLen += s.length + 1; // NUL-terminated
  }
  const totalSize = (LMET_HDR_SIZE + poolLen + 3) & ~3;
  const buf = new Uint8Array(totalSize);
  const dv = new DataView(buf.buffer);

  dv.setUint32(0x00, LMET_MAGIC, true);
  dv.setUint16(0x04, 1, true);
  dv.setUint16(0x06, totalSize, true);

  const roleIdx = Math.max(0, ROLE_NAMES.indexOf(meta.role || 'plugin'));
  const tierIdx = Math.max(0, TIER_NAMES.indexOf(meta.verifyTier || 'hw_verified'));
  const catIdx  = Math.max(0, CAT_NAMES.indexOf(meta.category || 'extensions'));
  buf[0x0C] = roleIdx;
  buf[0x0D] = tierIdx;
  buf[0x0E] = catIdx;
  buf[0x0F] = meta.loadPriority ?? 40;

  dv.setUint32(0x10, packSemver(meta.version || '1.0.0'), true);
  dv.setUint16(0x14, meta.coreAbiMin ?? 11, true);
  dv.setUint16(0x16, meta.coreAbiMax ?? 0, true);
  dv.setUint16(0x18, meta.coreAbiProvided ?? 0, true);
  dv.setUint16(0x1A, parseInt(meta.targetFwVer || '0x0374', 16), true);

  let modMask = 0;
  for (const m of (meta.targetModels || ['S5M2'])) {
    const idx = MODEL_BITS.indexOf(m);
    if (idx >= 0) modMask |= (1 << idx);
  }
  dv.setUint32(0x1C, modMask, true);

  let fwMask = 0;
  for (const req of (meta.fwReqs || [])) {
    const idx = FW_REQ_BITS.indexOf(req);
    if (idx >= 0) fwMask |= (1 << idx);
  }
  dv.setUint32(0x20, fwMask, true);

  const pFlags = (meta.guardedSetting ? 1 : 0) |
                 (meta.defaultDisabled ? 2 : 0) |
                 (meta.lockedIfDep ? 4 : 0) |
                 (meta.hotpushSafe ? 8 : 0);
  dv.setUint32(0x24, pFlags, true);

  const idBytes = te.encode((meta.pluginId || 'MOD').slice(0, 15));
  buf.set(idBytes, 0x28);
  const cmtBytes = te.encode((meta.gitCommit || 'f82c41e').slice(0, 7));
  buf.set(cmtBytes, 0x38);
  dv.setUint32(0x40, meta.buildTimestamp || Math.floor(Date.now() / 1000), true);

  for (let i = 0; i < 7; i++) {
    dv.setUint16(0x44 + i * 4, slots[i].off, true);
    dv.setUint16(0x44 + i * 4 + 2, slots[i].len, true);
    buf.set(strings[i], slots[i].off);
  }

  const calcCrc = crc32(buf, 0x0C, totalSize);
  dv.setUint32(0x08, calcCrc, true);
  return buf;
}

// ---- Real LMOD v1 / v2 Binary Parser ----
export const LMOD_MAGIC = 0x444F4D4C; // "LMOD"

export function parseLmod(buffer, filename = '') {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 64) {
    return { valid: false, error: `文件过短 (${bytes.length} B < 64 B LMOD 头)` };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0x00, true);
  if (magic !== LMOD_MAGIC) {
    return { valid: false, error: `魔数错误 0x${hex32(magic)}（期望 "LMOD"）` };
  }

  const abiVer     = dv.getUint16(0x04, true);
  const flags      = dv.getUint16(0x06, true);
  const targetFw   = dv.getUint32(0x08, true);
  const minApiVer  = dv.getUint32(0x0C, true);
  const loadVaLo   = dv.getUint32(0x10, true);
  const loadVaHi   = dv.getUint32(0x14, true);
  const loadVa     = (BigInt(loadVaHi) << 32n) | BigInt(loadVaLo);
  const entryOff   = dv.getUint32(0x18, true);
  const codeSize   = dv.getUint32(0x1C, true);
  const bssSize    = dv.getUint32(0x20, true);
  const hdrCrc32   = dv.getUint32(0x24, true);
  const modName    = readCString(bytes, 0x28, 16);
  const rsvdLo     = dv.getUint32(0x38, true);
  const rsvdHi     = dv.getUint32(0x3C, true);

  const relocCount = abiVer === 2 ? rsvdLo : 0;
  const expectedLen = 64 + codeSize + relocCount * 4;
  const sizeOk = bytes.length === expectedLen;
  const calcInnerCrc = crc32(bytes, 64, Math.min(bytes.length, expectedLen));
  const innerCrcOk = sizeOk && (calcInnerCrc === hdrCrc32);
  const wholeCrc = hex32(crc32(bytes));

  const lmet = scanLmet(bytes, 64, Math.min(bytes.length, 64 + codeSize));

  // Fallback fingerprint check against known historical LUMEN.LMD releases
  const knownCore = CORE_RELEASES.find(c => c.crc32 === wholeCrc);

  return {
    valid: (abiVer === 1 || abiVer === 2) && sizeOk && innerCrcOk && (abiVer === 1 ? (rsvdLo === 0 && rsvdHi === 0) : rsvdHi === 0),
    kind: 'lmod',
    filename: filename || `${modName}.LMD`,
    totalSize: bytes.length,
    wholeCrc32: wholeCrc,
    header: {
      magic: 'LMOD',
      abiVer,
      flags,
      flagNames: [
        (flags & 1) ? 'AUTO_RUN' : null,
        (flags & 2) ? 'KEEP_RESIDENT' : null,
        (flags & 4) ? 'RELOC' : null,
        (flags & 8) ? 'ONESHOT' : null,
      ].filter(Boolean),
      targetFw: hex16(targetFw),
      minApiVer,
      loadVa: '0x' + loadVa.toString(16),
      entryOff: '0x' + entryOff.toString(16),
      codeSize,
      bssSize,
      hdrCrc32: hex32(hdrCrc32),
      calcInnerCrc32: hex32(calcInnerCrc),
      innerCrcOk,
      sizeOk,
      expectedLen,
      modName,
      relocCount,
      reservedHi: rsvdHi,
    },
    lmet,
    knownCore,
    hexPreview: hexBytes(bytes, 0, 64),
    lmetHexPreview: lmet ? hexBytes(bytes, lmet.offset, Math.min(96, lmet.totalSize)) : null,
  };
}

// ---- Synthesize a Spec-Compliant .LMD Binary (LMOD v1/v2 + Embedded .rodata LMET v1) ----
export function synthesizeLmdBinary({
  pluginId,
  role = 'plugin',
  version = '1.0.0',
  coreAbiMin = 11,
  coreAbiMax = 0,
  coreAbiProvided = 0,
  category = 'shoot',
  verifyTier = 'hw_verified',
  loadPriority = 40,
  fwReqs = [],
  requires = [],
  conflicts = [],
  auxFiles = [],
  guardedSetting = false,
  defaultDisabled = false,
  lockedIfDep = false,
  hotpushSafe = true,
  titleZh = '',
  titleEn = '',
  summary = '',
  menuPath = '',
  gitCommit = 'f82c41e',
  bssSize = 1024,
}) {
  const isCore = role === 'core';
  // Minimal valid AArch64 freestanding entry stub: mov w0, #0 ; ret (8 bytes)
  const stub = new Uint8Array([0x00, 0x00, 0x80, 0x52, 0xC0, 0x03, 0x5F, 0xD6]);
  const lmet = encodeLmetBlock({
    pluginId, role, version, coreAbiMin, coreAbiMax, coreAbiProvided,
    category, verifyTier, loadPriority, fwReqs, requires, conflicts, auxFiles,
    guardedSetting, defaultDisabled, lockedIfDep, hotpushSafe,
    titleZh, titleEn, summary, menuPath, gitCommit,
  });

  const codeSize = stub.length + lmet.length; // already 4-byte aligned
  const total = new Uint8Array(64 + codeSize);
  const dv = new DataView(total.buffer);

  total.set(stub, 64);
  total.set(lmet, 64 + stub.length);
  const innerCrc = crc32(total, 64, 64 + codeSize);

  dv.setUint32(0x00, LMOD_MAGIC, true);
  dv.setUint16(0x04, isCore ? 1 : 2, true);
  dv.setUint16(0x06, isCore ? 0x01 : 0x05, true); // AUTO_RUN | (RELOC for v2)
  dv.setUint32(0x08, 0x0374, true);
  dv.setUint32(0x0C, 1, true);
  if (isCore) {
    // Slot 4 @ 0x102A00000
    dv.setUint32(0x10, 0x02A00000, true);
    dv.setUint32(0x14, 0x00000001, true);
  } else {
    dv.setUint32(0x10, 0, true);
    dv.setUint32(0x14, 0, true);
  }
  dv.setUint32(0x18, 0, true);        // entry_off
  dv.setUint32(0x1C, codeSize, true); // code_size
  dv.setUint32(0x20, bssSize, true);  // bss_size
  dv.setUint32(0x24, innerCrc, true); // crc32
  total.set(te.encode(pluginId.slice(0, 15)), 0x28);
  dv.setUint32(0x38, 0, true); // reloc_count = 0
  dv.setUint32(0x3C, 0, true); // reserved hi = 0

  return total;
}

// ---- Real LUMIX UPD\0 Firmware Container Parser ----
export function parseUpd(buffer, filename = '') {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const upperName = (filename || '').toUpperCase();
  if (upperName === 'SD.DAT' || (upperName.endsWith('.DAT') && bytes.length === 129024)) {
    return {
      valid: false,
      blockedSecret: true,
      error: '安全红线拦截：疑似含展开 AES-5 轮密钥的 SD.DAT (129,024 B)，禁止经由网页处理或上传。',
    };
  }
  if (bytes.length < 0x400) {
    return { valid: false, error: `文件过短 (${bytes.length} B)，不是有效的 LUMIX UPD 固件容器` };
  }
  const magic = td.decode(bytes.subarray(0, 4));
  if (magic !== 'UPD\0') {
    return { valid: false, error: `容器头非 UPD\\0（读到 ${hexBytes(bytes, 0, 4)}）` };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blockSize = dv.getUint32(0x04, true);
  const modelId = readCString(bytes, 0x0C, 16);
  const verLo = dv.getUint16(0x1C, true);
  const verHi = dv.getUint16(0x1E, true);
  const imageDataSize = dv.getUint32(0x3C, true);
  const hdrCrc = dv.getUint32(0x40, true);

  // Locate partition table (same heuristic as tools/packaging/upd_oracle.py)
  let tableOff = -1;
  let partCount = 0;
  for (let off = 0x100; off < Math.min(bytes.length - 96, 0x1000); off += 4) {
    const cnt = dv.getUint32(off, true);
    if (cnt < 8 || cnt > 300) continue;
    const nm = readCString(bytes, off + 4, 12);
    const fl = dv.getUint32(off + 4 + 24, true);
    if (nm.length >= 2 && /^[A-Za-z0-9_.\-]+$/.test(nm) && fl <= 8) {
      tableOff = off + 4;
      partCount = cnt;
      break;
    }
  }

  const partitions = [];
  let loader1H1 = null;
  if (tableOff > 0) {
    for (let i = 0; i < partCount && tableOff + (i + 1) * 92 <= bytes.length; i++) {
      const p = tableOff + i * 92;
      const name = readCString(bytes, p, 12);
      const addrA = dv.getUint32(p + 12, true);
      const size  = dv.getUint32(p + 16, true);
      const flags = dv.getUint32(p + 24, true);
      const h1Hex = Array.from(bytes.subarray(p + 28, p + 60))
        .map(b => b.toString(16).padStart(2, '0')).join('');
      if (name === 'loader1' && i === 1) loader1H1 = h1Hex;
      partitions.push({ idx: i, name, addrA, size, flags, h1Short: h1Hex.slice(0, 12) });
    }
  }

  const calcCrc = crc32(bytes, 0x200, bytes.length);
  const crcOk = calcCrc === hdrCrc;
  const isRecoveryFile = upperName === 'MC8223.UPD';
  const versionOk = isRecoveryFile ? verHi === 0x0374 : verHi >= 0x0380;

  return {
    valid: crcOk && partCount >= 8,
    kind: 'upd',
    filename: filename || 'FIRMWARE.BIN',
    totalSize: bytes.length,
    modelId,
    blockSize,
    fwVersion: hex16(verHi),
    fwVersionPair: `${hex16(verLo)}/${hex16(verHi)}`,
    imageDataSize,
    hdrCrc32: hex32(hdrCrc),
    calcCrc32: hex32(calcCrc),
    crcOk,
    versionOk,
    isRecoveryFile,
    partCount,
    loader1H1,
    partitions,
    hexPreview: hexBytes(bytes, 0, 80),
  };
}

// ---- CORE.LOG & LIST.TXT Parsers + Topological Dependency Sorter ----
export function parseCoreLog(text) {
  if (!text) return null;
  const m = (k) => {
    const r = text.match(new RegExp(`\\b${k}=([^\\s]+)`));
    return r ? r[1] : null;
  };
  const abi = parseInt(m('abi') || '0', 10);
  if (!abi && !text.includes('S5M2_CORE')) return null;
  return {
    raw: text.trim(),
    abiVer: abi,
    listed: parseInt(m('listed') || '0', 10),
    loaded: parseInt(m('loaded') || '0', 10),
    failed: parseInt(m('failed') || '0', 10),
    kvSlot: parseInt(m('kv_slot') || '0', 10),
    kvGen: parseInt(m('kv_gen') || '0', 10),
    arenaBytes: parseInt(m('arena') || '0', 10),
    hooks: parseInt(m('hooks') || '0', 10),
    seg2: m('seg2') === '1',
    lyre: m('lyre') === '1',
  };
}

export function parseListTxt(text) {
  const entries = [];
  for (const rawLine of (text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let enabled = true;
    let body = line;
    if (body.startsWith('#')) {
      enabled = false;
      body = body.replace(/^#+\s*/, '');
    }
    const upper = body.toUpperCase();
    if (!upper.endsWith('.LMD')) continue;
    const stem = upper.slice(0, -4);
    if (!/^[A-Z0-9_\-~]{1,11}$/.test(stem)) continue;
    entries.push({ id: stem, filename: `${stem}.LMD`, enabled });
  }
  return entries;
}

export function serializeListTxt(installedList) {
  return installedList
    .map(item => `${item.enabled ? '' : '# '}${item.id}.LMD\n`)
    .join('');
}

export function checkDependencyAndConflicts(installedList) {
  const issues = [];
  const enabledIdx = new Map();
  installedList.forEach((it, idx) => {
    if (it.enabled) enabledIdx.set(it.id, idx);
  });

  const catalogMap = new Map(PLUGIN_CATALOG.map(p => [p.id, p]));
  for (const [id, idx] of enabledIdx.entries()) {
    const meta = catalogMap.get(id);
    if (!meta) continue;
    for (const req of meta.requires) {
      if (!enabledIdx.has(req)) {
        issues.push({ level: 'error', plugin: id, msg: `${id}.LMD 依赖前置服务/插件 ${req}.LMD（当前未安装或已禁用）` });
      } else if (enabledIdx.get(req) > idx) {
        issues.push({ level: 'warn', plugin: id, msg: `加载顺序错误：${req}.LMD 必须排在 ${id}.LMD 之前` });
      }
    }
    for (const conf of meta.conflicts) {
      if (enabledIdx.has(conf) && id < conf) {
        issues.push({ level: 'warn', plugin: id, msg: `运行期互斥：${id}.LMD 与 ${conf}.LMD 共享 VIP NPU 队列，建议仅启用其一` });
      }
    }
  }
  // Ordering rules documented in mods/build.py: AIFOCUS / AF65 before AFOPT
  if (enabledIdx.has('AFOPT')) {
    const optIdx = enabledIdx.get('AFOPT');
    for (const pre of ['AIFOCUS', 'AF65']) {
      if (enabledIdx.has(pre) && enabledIdx.get(pre) > optIdx) {
        issues.push({ level: 'warn', plugin: 'AFOPT', msg: `联动顺序建议：${pre}.LMD 应排在 AFOPT.LMD 之前以便自动避让` });
      }
    }
  }
  // Overlap advisory: AIFOCUS + ReID
  if (enabledIdx.has('AIFOCUS') && (enabledIdx.has('REIDSTK') || enabledIdx.has('REIDPLUS'))) {
    issues.push({ level: 'info', plugin: 'AIFOCUS', msg: 'AIFOCUS 与 ReID 同时启用时，建议在机内关闭 AIFOCUS 上游主体粘性锁人与远距裁切' });
  }
  return issues;
}

export function topoSortPlugins(installedList) {
  const catalogMap = new Map(PLUGIN_CATALOG.map(p => [p.id, p]));
  return [...installedList].sort((a, b) => {
    const pa = catalogMap.get(a.id)?.loadPriority ?? 50;
    const pb = catalogMap.get(b.id)?.loadPriority ?? 50;
    if (pa !== pb) return pa - pb;
    return a.id.localeCompare(b.id);
  });
}

// ---- Compatibility Resolution Engine ----
export function resolvePluginCompatibility(plugin, coreAbi, fwCaps = []) {
  // Sort versions descending by minAbi
  const sorted = [...plugin.versions].sort((a, b) => b.minAbi - a.minAbi);
  const latest = sorted[0];

  if (!coreAbi || coreAbi <= 0) {
    return {
      status: 'no_core',
      label: '需先部署 LumenCore',
      bestVersion: latest,
      latestVersion: latest,
      missingFwCaps: plugin.fwReqs.filter(c => !fwCaps.includes(c)),
      needsCoreUpgrade: true,
      requiredAbi: sorted[sorted.length - 1].minAbi,
    };
  }

  const matched = sorted.find(v => coreAbi >= v.minAbi && (v.maxAbi === 0 || coreAbi <= v.maxAbi));
  const missingFwCaps = plugin.fwReqs.filter(c => !fwCaps.includes(c));

  if (!matched) {
    const minNeeded = sorted[sorted.length - 1].minAbi;
    return {
      status: 'needs_core_upgrade',
      label: `需 Core ABI v${minNeeded}+`,
      bestVersion: null,
      latestVersion: latest,
      missingFwCaps,
      needsCoreUpgrade: true,
      requiredAbi: minNeeded,
    };
  }

  const isLegacyMatch = matched.ver !== latest.ver;
  return {
    status: missingFwCaps.length ? 'fw_cap_warn' : (isLegacyMatch ? 'legacy_compat' : 'exact'),
    label: isLegacyMatch ? `适配版 v${matched.ver} (最新需 ABI v${latest.minAbi})` : `适配 v${matched.ver}`,
    bestVersion: matched,
    latestVersion: latest,
    missingFwCaps,
    needsCoreUpgrade: isLegacyMatch,
    requiredAbi: latest.minAbi,
  };
}

// ---- Real Browser File System Access API Adapter (SD Card Direct Read/Write) ----
async function getSubDir(parent, name, create = false) {
  try {
    return await parent.getDirectoryHandle(name, { create });
  } catch {
    return null;
  }
}

async function readFileBytes(dirHandle, name) {
  try {
    const fh = await dirHandle.getFileHandle(name);
    const file = await fh.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

async function readFileText(dirHandle, name) {
  const bytes = await readFileBytes(dirHandle, name);
  return bytes ? td.decode(bytes) : null;
}

export async function openRealSdDirectory() {
  if (!('showDirectoryPicker' in window)) {
    throw new Error('当前浏览器不支持 File System Access API（请使用 Chrome / Edge 桌面版，或使用下方模拟模式 / 离线 ZIP 导出）。');
  }
  const rootHandle = await window.showDirectoryPicker({ id: 'lumen-sd-card', mode: 'readwrite' });
  return scanRealSdDirectory(rootHandle);
}

export async function scanRealSdDirectory(rootHandle) {
  const lumixDir = await getSubDir(rootHandle, 'LUMIX', false);
  const modsDir = lumixDir ? await getSubDir(lumixDir, 'MODS', false) : null;

  // 1. Detect Core (LUMEN.LMD or legacy S5M2DK.LMD) + CORE.LOG
  let coreInfo = { present: false, filename: null, version: null, abiVer: 0, detectSource: '未在 /LUMIX/ 检测到核心文件' };
  let coreLogParsed = null;

  if (lumixDir) {
    const logTxt = await readFileText(lumixDir, 'CORE.LOG');
    if (logTxt) coreLogParsed = parseCoreLog(logTxt);

    let coreBytes = await readFileBytes(lumixDir, 'LUMEN.LMD');
    let coreName = 'LUMEN.LMD';
    if (!coreBytes) {
      coreBytes = await readFileBytes(lumixDir, 'S5M2DK.LMD');
      coreName = 'S5M2DK.LMD';
    }
    if (coreBytes) {
      const parsed = parseLmod(coreBytes, coreName);
      let abiVer = 0;
      let version = '未知';
      let commit = '—';
      const sources = [];
      if (parsed.lmet?.coreAbiProvided) {
        abiVer = parsed.lmet.coreAbiProvided;
        version = parsed.lmet.version;
        commit = parsed.lmet.gitCommit || '—';
        sources.push(`LMET v1 (ABI v${abiVer})`);
      }
      if (coreLogParsed?.abiVer) {
        if (!abiVer) abiVer = coreLogParsed.abiVer;
        sources.push(`CORE.LOG (abi=${coreLogParsed.abiVer})`);
      }
      if (parsed.knownCore) {
        if (!abiVer) abiVer = parsed.knownCore.abiVer;
        if (version === '未知') version = parsed.knownCore.version;
        commit = parsed.knownCore.commit;
        sources.push(`CRC32 指纹 (${parsed.knownCore.version})`);
      }
      coreInfo = {
        present: true,
        filename: coreName,
        version,
        abiVer: abiVer || 11,
        targetFw: parsed.header?.targetFw || '0x0374',
        crc32: parsed.wholeCrc32 || '—',
        size: coreBytes.length,
        commit,
        detectSource: sources.length ? sources.join(' + ') : 'LMOD 头解析（旧版无 LMET，建议升级）',
        coreLog: coreLogParsed?.raw || null,
        parsed,
      };
    } else if (coreLogParsed) {
      coreInfo = {
        present: false,
        filename: null,
        version: '仅残留日志',
        abiVer: coreLogParsed.abiVer,
        detectSource: `仅检测到 CORE.LOG (abi=${coreLogParsed.abiVer})，缺少 LUMEN.LMD`,
        coreLog: coreLogParsed.raw,
      };
    }
  }

  // 2. Scan LIST.TXT & /LUMIX/MODS/*.LMD
  const installed = [];
  const listedMap = new Map();
  if (modsDir) {
    const listTxt = await readFileText(modsDir, 'LIST.TXT');
    if (listTxt) {
      parseListTxt(listTxt).forEach((e, idx) => listedMap.set(e.id, { enabled: e.enabled, order: idx }));
    }
    for await (const [name, handle] of modsDir.entries()) {
      if (handle.kind !== 'file' || !name.toUpperCase().endsWith('.LMD')) continue;
      const stem = name.toUpperCase().slice(0, -4);
      const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
      const parsed = parseLmod(bytes, name);
      const listEntry = listedMap.get(stem);
      installed.push({
        id: stem,
        ver: parsed.lmet?.version || '未知',
        abiMin: parsed.lmet?.coreAbiMin || 1,
        enabled: listEntry ? listEntry.enabled : false,
        order: listEntry ? listEntry.order : 999,
        crc32: parsed.wholeCrc32 || '—',
        size: bytes.length,
        hasLmet: Boolean(parsed.lmet),
        lmet: parsed.lmet || null,
        valid: parsed.valid,
        parsed,
        rawBytes: bytes,
      });
    }
    installed.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }

  // 3. Scan SD root for UPD firmware .BIN / .upd (only inspect headers for speed if large)
  let sdFirmware = { present: false, filename: null };
  for await (const [name, handle] of rootHandle.entries()) {
    if (handle.kind !== 'file') continue;
    const upper = name.toUpperCase();
    if (!upper.endsWith('.BIN') && !upper.endsWith('.UPD')) continue;
    const file = await handle.getFile();
    if (file.size < 0x1000) continue;
    // Read header + table first (64 KiB) to avoid hanging UI on 170 MB scan
    const headBytes = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
    if (td.decode(headBytes.subarray(0, 4)) !== 'UPD\0') continue;
    const dv = new DataView(headBytes.buffer);
    const verHi = dv.getUint16(0x1E, true);
    const hdrCrc = dv.getUint32(0x40, true);
    sdFirmware = {
      present: true,
      filename: name,
      modelId: readCString(headBytes, 0x0C, 16),
      fwVersion: hex16(verHi),
      size: file.size,
      crc32: hex32(hdrCrc),
      crcOk: null, // full 170MB CRC computed on demand
      loader1Stub: '已识别 UPD\\0 头（点选校验完整 CRC32）',
      changedPartitions: [],
      bootGuard: verHi >= 0x0380 ? 'header-ok' : (upper === 'MC8223.UPD' ? 'stock-recovery' : 'version-low'),
    };
    break;
  }

  // 4. KV & Auxiliary files
  const auxPresent = [];
  let kvBackup = null;
  if (lumixDir) {
    const udA = await readFileBytes(lumixDir, 'UD_A.BIN');
    const udB = await readFileBytes(lumixDir, 'UD_B.BIN');
    if (udA || udB) {
      kvBackup = {
        udA: udA ? `UD_A.BIN (${formatBytes(udA.length)})` : '缺失',
        udB: udB ? `UD_B.BIN (${formatBytes(udB.length)})` : '缺失',
      };
    }
    if (await readFileBytes(lumixDir, 'REID.BIN')) auxPresent.push('\\LUMIX\\REID.BIN');
    if (await readFileBytes(lumixDir, 'WIFISRV.ELF')) auxPresent.push('\\LUMIX\\WIFISRV.ELF');
    if (await getSubDir(lumixDir, 'SHUTTER', false)) auxPresent.push('\\LUMIX\\SHUTTER\\*.RAW');
    if (await getSubDir(lumixDir, 'LUT', false)) auxPresent.push('\\LUMIX\\LUT\\LIST1\\*.CUBE');
  }

  return {
    id: 'real-sd',
    label: `真实 SD 卡 · ${rootHandle.name}`,
    channel: 'real-sd',
    rootHandle,
    driveLabel: `${rootHandle.name} (浏览器本地直写)`,
    cameraModel: sdFirmware.modelId ? `DC-S5M2 (${sdFirmware.modelId})` : 'DC-S5M2 (MC8223)',
    bodyFw: sdFirmware.present ? `卡上固件 ${sdFirmware.fwVersion}` : '由机身 NAND 决定（需按需核对底包能力）',
    fwCaps: coreInfo.abiVer >= 15 ? ['FOCUSPLUS_8SLOT', 'USBSSD_NATIVE', 'EXT_TIER2'] : ['FOCUSPLUS_8SLOT'],
    core: coreInfo,
    sdFirmware,
    kvBackup,
    auxPresent,
    installed,
  };
}

// Write bytes to SD card path with mandatory readback + CRC32 verification
export async function writeRealSdFileWithVerify(rootHandle, segments, dataBytes, onProgress) {
  let dir = rootHandle;
  for (let i = 0; i < segments.length - 1; i++) {
    dir = await dir.getDirectoryHandle(segments[i], { create: true });
  }
  const filename = segments[segments.length - 1];
  const expectedCrc = crc32(dataBytes);
  onProgress?.(25, `正在写入 /${segments.join('/')} (${formatBytes(dataBytes.length)})…`);

  const fh = await dir.getFileHandle(filename, { create: true });
  const writable = await fh.createWritable();
  await writable.write(dataBytes);
  await writable.close();

  onProgress?.(70, '正在回读卡上字节并比对 CRC32…');
  const readback = new Uint8Array(await (await fh.getFile()).arrayBuffer());
  const actualCrc = crc32(readback);
  let byteExact = readback.length === dataBytes.length;
  if (byteExact) {
    for (let i = 0; i < dataBytes.length; i++) {
      if (readback[i] !== dataBytes[i]) { byteExact = false; break; }
    }
  }
  if (!byteExact || actualCrc !== expectedCrc) {
    throw new Error(`写卡回读校验失败！期望 CRC32=${hex32(expectedCrc)}，卡上实读=${hex32(actualCrc)}`);
  }
  onProgress?.(100, `回读逐字节一致 · CRC32=${hex32(actualCrc)} OK`);
  return { filename, size: readback.length, crc32: hex32(actualCrc), verified: true };
}

// ---- Real WebSerial CDC-ACM (04DA:FFFE) Strict-Whitelist Adapter ----
const CDC_FORBIDDEN = ['write_rom', 'write_fix', 'write_adj', 'write_ow', 'eb ', 'erase'];

export async function connectWebSerialCdc() {
  if (!('serial' in navigator)) {
    throw new Error('当前浏览器不支持 WebSerial API（请使用 Chrome / Edge 桌面版，或切换到「模拟 USB CDC 直连」体验协议流程）。');
  }
  const port = await navigator.serial.requestPort({
    filters: [{ usbVendorId: 0x04DA, usbProductId: 0xFFFE }],
  });
  await port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none' });
  await port.setSignals({ dataTerminalReady: true, requestToSend: true });

  const writer = port.writable.getWriter();
  const reader = port.readable.getReader();

  async function sendCmd(cmd) {
    const low = cmd.toLowerCase().trim();
    if (low) {
      if (/[;\n\r|&]/.test(low) || CDC_FORBIDDEN.some(b => low.startsWith(b.trim()))) {
        throw new Error(`安全红线拦截禁止命令: ${cmd}`);
      }
      if (!low.startsWith('version') && !low.startsWith('dq ') && !low.startsWith('eq ')) {
        throw new Error(`命令不在严格白名单内 (version/dq/eq): ${cmd}`);
      }
    }
    await writer.write(te.encode(cmd + '\r'));
    let acc = '';
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) acc += td.decode(value, { stream: true });
      if (acc.trim().endsWith('>')) return acc;
    }
    throw new Error(`CDC-ACM 响应超时 (${cmd})`);
  }

  try {
    await sendCmd('');
    // Read LYR5 discovery header @ 0x1035A0000 (first 32 bytes: magic, ver, flags, fw_ver, abi_ver)
    const lyrTxt = await sendCmd('dq 1035A0000 1035A0010');
    const matches = [...lyrTxt.matchAll(/([0-9A-Fa-f]{16}):\s*([0-9A-Fa-f]{16})\s+([0-9A-Fa-f]{16})/g)];
    if (!matches.length) throw new Error('未能解析 LYR5 发现头，请确认已开启 ABI v15 扩展底座与 USBCDC.LMD');

    const words = [];
    for (const m of matches) {
      const w1 = BigInt('0x' + m[2]);
      const w2 = BigInt('0x' + m[3]);
      words.push(Number(w1 & 0xFFFFFFFFn), Number((w1 >> 32n) & 0xFFFFFFFFn));
      words.push(Number(w2 & 0xFFFFFFFFn), Number((w2 >> 32n) & 0xFFFFFFFFn));
    }
    const [magic, ver, flags, fwVer, abiVer] = words;
    if (magic !== 0x3552594C) {
      throw new Error(`0x1035A0000 魔数不是 LYR5 (读到 0x${hex32(magic)})`);
    }
    return {
      port,
      writer,
      reader,
      sendCmd,
      discovery: {
        ver,
        flags,
        writeEn: Boolean(flags & 2),
        fwVer: hex16(fwVer),
        abiVer,
      },
    };
  } catch (err) {
    reader.releaseLock();
    writer.releaseLock();
    await port.close();
    throw err;
  }
}

export function getBrowserCapabilities() {
  return {
    fsAccess: typeof window !== 'undefined' && 'showDirectoryPicker' in window,
    webSerial: typeof navigator !== 'undefined' && 'serial' in navigator,
    webUsb: typeof navigator !== 'undefined' && 'usb' in navigator,
    isHttps: typeof location !== 'undefined' && location.protocol === 'https:',
  };
}

// ---- Real Wi-Fi DevServer HTTP/1.1 Adapter (WIFISRV.ELF @ http://192.168.54.1:8765) ----
// Matches mods/wifi_server/wifisrv.c + wifisrv_parity.h & tools/lumen_wifi.py 1-to-1
// (CORS Access-Control-Allow-Origin: * & Access-Control-Allow-Private-Network: true).
export const WIFI_SD_PUT_MAX = 8 * 1024 * 1024;   // S5M2_WIFI_SD_PUT_MAX (8 MiB \LUMIX\ asset put)
export const WIFI_FW_CHUNK_MAX = 256 * 1024;      // S5M2_WIFI_STAGING_CAP (256 KiB streaming chunk)
export const WIFI_FW_MAX_SIZE = 256 * 1024 * 1024; // S5M2_WIFI_FW_MAX_SIZE (256 MiB root .BIN cap)

function normalizeWifiBase(hostInput) {
  let s = String(hostInput || '192.168.54.1:8765').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s;
}

async function wifiFetch(baseUrl, path, token, { method = 'GET', body = null, headers = {}, timeoutMs = 10000, rawBytes = false, allowHttpStatuses = [] } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...headers,
      },
      body,
      mode: 'cors',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (rawBytes) {
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (!resp.ok && !allowHttpStatuses.includes(resp.status)) {
        const errTxt = td.decode(buf).slice(0, 140);
        let j = null;
        try { j = JSON.parse(errTxt); } catch {}
        throw new Error(j?.error || `HTTP ${resp.status}: ${errTxt}`);
      }
      return { status: resp.status, bytes: buf, headers: resp.headers };
    }
    const text = await resp.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (!resp.ok && !allowHttpStatuses.includes(resp.status)) {
      throw new Error(json?.error || `HTTP ${resp.status}: ${text.slice(0, 140)}`);
    }
    return { status: resp.status, text, json, headers: resp.headers };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`连接 ${baseUrl} 超时（请确认电脑已连接相机 Wi-Fi 热点且已开启 WIFISRV）`);
    }
    if (typeof location !== 'undefined' && location.protocol === 'https:' && baseUrl.startsWith('http://')) {
      throw new Error('HTTPS 网页访问局域网 HTTP 相机被浏览器混合内容策略拦截：请在浏览器站点设置允许「不安全内容」，或改用本地 http://127.0.0.1:4174/ 预览');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function parseHexFwVer(val) {
  if (typeof val === 'number') return hex16(val);
  const s = String(val || '').trim().replace(/^0x/i, '');
  if (!s) return '0x0374';
  const n = parseInt(s, 16);
  return Number.isNaN(n) ? '0x0374' : hex16(n);
}

export async function connectWifiDevServer(hostInput = '192.168.54.1:8765', token = '123456') {
  const baseUrl = normalizeWifiBase(hostInput);
  // Prefer upgraded /api/v1/info (ABI v15 USB-parity telemetry), gracefully fall back to /api/v1/ping
  const infoRes = await wifiFetch(baseUrl, '/api/v1/info', token, { timeoutMs: 5000 }).catch(() => null);
  const pingRes = infoRes ? null : await wifiFetch(baseUrl, '/api/v1/ping', token, { timeoutMs: 5000 });
  const p = (infoRes?.json || pingRes?.json || {});
  const caps = Array.isArray(p.capabilities) ? p.capabilities : [];
  const hasSdInfo = caps.includes('sd_info') || caps.includes('sd_list');
  const hasFwStream = caps.includes('fw_stream');
  const hasSdDel = caps.includes('sd_del');
  const hasSdGet = caps.includes('sd_get');

  const [ledgerRes, sdInfoRes, coreLogRes] = await Promise.all([
    wifiFetch(baseUrl, '/api/v1/ledger', token, { timeoutMs: 5000 }).catch(() => ({ json: null })),
    hasSdInfo ? wifiFetch(baseUrl, '/api/v1/sd/info', token, { timeoutMs: 12000 }).catch(() => ({ json: null })) : Promise.resolve({ json: null }),
    wifiFetch(baseUrl, hasSdGet ? '/api/v1/log?source=core' : '/api/v1/log', token, { timeoutMs: 6000 })
      .catch(() => wifiFetch(baseUrl, '/api/v1/log', token, { timeoutMs: 5000 }).catch(() => ({ text: '' }))),
  ]);

  // Note: wifisrv.c returns `plugins` array (up to 64 inline slots)
  const livePlugins = Array.isArray(ledgerRes.json?.plugins)
    ? ledgerRes.json.plugins
    : (Array.isArray(ledgerRes.json?.records) ? ledgerRes.json.records : []);
  const liveById = new Map();
  for (const r of livePlugins) {
    const stem = String(r.name || '').toUpperCase().replace(/\.LMD$/, '');
    if (stem) liveById.set(stem, r);
  }

  const sdInfo = sdInfoRes.json?.ok ? sdInfoRes.json : null;
  let installed = [];

  if (sdInfo && Array.isArray(sdInfo.mods)) {
    installed = sdInfo.mods.map(m => {
      const stem = String(m.name || '').toUpperCase().replace(/\.LMD$/, '');
      const live = liveById.get(stem);
      const cat = PLUGIN_CATALOG.find(x => x.id === stem);
      return {
        id: stem,
        ver: cat?.versions?.[0]?.ver || (live ? '已加载' : 'SD 卡'),
        abiMin: Number(m.abi_ver || p.abi_ver || 15),
        enabled: Boolean(m.enabled),
        crc32: String(m.crc32 || (live ? live.crc32 : '—')).replace(/^0x/i, ''),
        size: Number(m.size || live?.code_size || 0),
        hasLmet: false,
        existsOnSd: m.exists !== false,
      };
    }).filter(x => x.id);
  } else {
    installed = livePlugins.map(r => {
      const stem = String(r.name || '').toUpperCase().replace(/\.LMD$/, '');
      return {
        id: stem,
        ver: '实时加载',
        abiMin: Number(p.abi_ver || 15),
        enabled: Number(r.status) === 0,
        crc32: typeof r.crc32 === 'number' ? hex32(r.crc32) : String(r.crc32 || '—').replace(/^0x/i, ''),
        size: Number(r.code_size || 0),
        hasLmet: false,
      };
    }).filter(x => x.id);
  }

  // Root firmware status directly from /api/v1/sd/info
  let sdFirmware = { present: false, filename: null };
  if (sdInfo && Array.isArray(sdInfo.root_fw) && sdInfo.root_fw.length > 0) {
    const rf = sdInfo.root_fw[0];
    sdFirmware = {
      present: true,
      filename: rf.name,
      modelId: rf.model || 'MC8223',
      fwVersion: parseHexFwVer(rf.fw_version),
      size: Number(rf.size || 0),
      crc32: String(rf.header_crc32 || '—').replace(/^0x/i, ''),
      crcOk: Boolean(rf.valid_upd),
      loader1Stub: rf.is_recovery ? 'stock-v37 (官方原厂盲刷卡)' : 'stock-v37 (Wi-Fi 实读 SD 根头)',
      changedPartitions: [],
    };
  }

  const sys = sdInfo?.system || {};
  const kvBackup = (sys.ud_a?.exists || sys.ud_b?.exists) ? {
    udA: sys.ud_a?.exists ? `UD_A.BIN (${formatBytes(sys.ud_a.size)})` : '缺失',
    udB: sys.ud_b?.exists ? `UD_B.BIN (${formatBytes(sys.ud_b.size)})` : '缺失',
  } : null;

  const auxPresent = [];
  if (sys.reid_bin?.exists) auxPresent.push('\\LUMIX\\REID.BIN');
  if (sys.face_bin?.exists) auxPresent.push('\\LUMIX\\FACE.BIN');
  if (sys.wifisrv?.exists || true) auxPresent.push('\\LUMIX\\WIFISRV.ELF');
  if (Array.isArray(sdInfo?.luts_dirs) && sdInfo.luts_dirs.length) auxPresent.push('\\LUMIX\\LUT\\LIST1\\*.CUBE');
  if (Number(sdInfo?.sounds_count || 0) > 0) auxPresent.push('\\LUMIX\\SHUTTER\\*.RAW');

  const coreCrc = String(sys.core?.crc32 || 'live-shm').replace(/^0x/i, '');
  const coreSize = Number(sys.core?.size || 189672);
  const abiVer = Number(p.abi_ver || 15);
  const driveIdx = Number(p.active_drive ?? sdInfo?.active_drive ?? 0);

  return {
    id: 'real-wifi',
    label: `真实 Wi-Fi · ${baseUrl.replace(/^https?:\/\//, '')}`,
    channel: 'real-wifi',
    driveLabel: `Wi-Fi · ${baseUrl.replace(/^https?:\/\//, '')} (SD 槽 ${driveIdx + 1})`,
    cameraModel: `DC-S5M2 (${p.model || 'MC8223'})`,
    bodyFw: `RTOS 基准 ${parseHexFwVer(p.fw_ver)} (Wi-Fi WIFISRV 在线${hasFwStream ? ' · 全功能对等' : ' · 旧版'})`,
    fwCaps: ['FOCUSPLUS_8SLOT', 'USBSSD_NATIVE', 'WIFI_SHMBOOT', 'EXT_TIER2'],
    wifiState: {
      host: baseUrl.replace(/^https?:\/\//, ''),
      baseUrl,
      token,
      ssid: p.ap_ssid || p.ssid || 'LUMEN-AP',
      sdPutMaxBytes: Number(p.sd_put_max || WIFI_SD_PUT_MAX),
      stagingCap: Number(p.staging_cap || WIFI_FW_CHUNK_MAX),
      fwMaxSize: Number(p.fw_max_size || WIFI_FW_MAX_SIZE),
      capabilities: caps,
      capFlags: Number(p.cap_flags || 0),
      supportsFirmwareRootBin: hasFwStream,
      supportsSdInfo: hasSdInfo,
      supportsSdDelete: hasSdDel,
      supportsSdGet: hasSdGet,
      activeDrive: driveIdx,
      themeId: typeof p.theme_id === 'number' ? p.theme_id : -1,
      info: p,
    },
    core: {
      present: true,
      filename: 'LUMEN.LMD',
      version: abiVer >= 15 ? '0.2.6' : `ABI v${abiVer}`,
      abiVer,
      targetFw: parseHexFwVer(p.fw_ver),
      crc32: coreCrc,
      size: coreSize,
      commit: 'live',
      detectSource: infoRes
        ? `Wi-Fi 实机 /api/v1/info + /api/v1/sd/info (abi=${abiVer} · loaded=${p.loaded_count ?? installed.length} · ${caps.length} 项能力)`
        : `Wi-Fi 实机 /api/v1/ping (abi=${abiVer} · loaded=${p.loaded_count ?? installed.length})`,
      coreLog: (coreLogRes.text || '').trim() || null,
    },
    sdFirmware,
    kvBackup,
    auxPresent,
    installed,
  };
}

export async function wifiPushPlugin(baseUrl, token, filename, bytes, persist = true) {
  return wifiFetch(baseUrl, '/api/v1/push', token, {
    method: 'POST',
    body: bytes,
    headers: {
      'X-Plugin-Name': filename.toUpperCase(),
      'X-Persist': persist ? '1' : '0',
      'Content-Type': 'application/octet-stream',
    },
    timeoutMs: 15000,
  });
}

export async function wifiUpdateSystem(baseUrl, token, target, bytes) {
  return wifiFetch(baseUrl, '/api/v1/update', token, {
    method: 'POST',
    body: bytes,
    headers: {
      'X-Update-Target': target, // 'core' | 'wifisrv'
      'Content-Type': 'application/octet-stream',
    },
    timeoutMs: 25000,
  });
}

export async function wifiSdPut(baseUrl, token, relPath, bytes) {
  if (bytes.length > WIFI_SD_PUT_MAX) {
    throw new Error(`文件超过单次 \\LUMIX\\ 资源上传上限 (${formatBytes(bytes.length)} > 8.0 MB)`);
  }
  const c = hex32(crc32(bytes));
  return wifiFetch(baseUrl, '/api/v1/sd/put', token, {
    method: 'POST',
    body: bytes,
    headers: {
      'X-Sd-Path': relPath,
      'X-File-Crc32': `0x${c}`,
      'Content-Type': 'application/octet-stream',
    },
    timeoutMs: 60000,
  });
}

export async function wifiSdGet(baseUrl, token, path, { offset = 0, len = 0 } = {}) {
  const qs = new URLSearchParams({ path });
  if (offset > 0) qs.set('offset', String(offset));
  if (len > 0) qs.set('len', String(len));
  return wifiFetch(baseUrl, `/api/v1/sd/get?${qs.toString()}`, token, {
    method: 'GET',
    rawBytes: true,
    timeoutMs: 30000,
  });
}

export async function wifiSdDelete(baseUrl, token, path) {
  return wifiFetch(baseUrl, '/api/v1/sd/delete', token, {
    method: 'POST',
    body: '',
    headers: { 'X-Sd-Path': path },
    timeoutMs: 15000,
  });
}

export async function wifiFwAbort(baseUrl, token) {
  return wifiFetch(baseUrl, '/api/v1/fw/abort', token, {
    method: 'POST',
    body: '',
    timeoutMs: 10000,
  }).catch(() => null);
}

// Streaming 256 KiB chunk firmware push to SD root (/api/v1/fw/{begin,chunk,commit})
// Zero 171 MiB RTOS SMU heap alloc; auto-retry + 409 resume + mandatory camera SD readback CRC32 verification.
export async function wifiStreamFirmware(baseUrl, token, filename, bytes, onProgress, { chunkSize = WIFI_FW_CHUNK_MAX, retries = 3 } = {}) {
  const upperName = String(filename || '').trim().toUpperCase();
  const parsed = parseUpd(bytes, upperName);
  if (parsed.blockedSecret) throw new Error(parsed.error);
  if (!parsed.valid) throw new Error(parsed.error || '固件容器校验失败');
  if (!parsed.versionOk) {
    throw new Error(parsed.isRecoveryFile
      ? `官方盲刷卡 MC8223.UPD 版本必须为 0x0374（当前 ${parsed.fwVersion}）`
      : `自制固件版本必须 >= 0x0380（当前 ${parsed.fwVersion}）`);
  }

  const total = bytes.length;
  const fileCrcHex = hex32(crc32(bytes));
  onProgress?.(2, `POST /api/v1/fw/begin (${upperName} · ${formatBytes(total)} · CRC32=0x${fileCrcHex})`);

  await wifiFetch(baseUrl, '/api/v1/fw/begin', token, {
    method: 'POST',
    body: '',
    headers: {
      'X-Fw-Name': upperName,
      'X-Total-Size': String(total),
      'X-Expected-Crc32': `0x${fileCrcHex}`,
    },
    timeoutMs: 15000,
  });

  const t0 = performance.now();
  let offset = 0;
  let lastReportAt = 0;

  try {
    while (offset < total) {
      const end = Math.min(offset + chunkSize, total);
      const chunk = bytes.subarray(offset, end);
      const chunkCrcHex = hex32(crc32(chunk));
      let sent = false;
      let resumeOffset = -1;
      let lastErr = null;

      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await wifiFetch(baseUrl, '/api/v1/fw/chunk', token, {
            method: 'POST',
            body: chunk,
            headers: {
              'X-Offset': String(offset),
              'X-Chunk-Crc32': `0x${chunkCrcHex}`,
              'Content-Type': 'application/octet-stream',
            },
            timeoutMs: 25000,
            allowHttpStatuses: [409],
          });
          if (res.status === 200) {
            sent = true;
            break;
          }
          if (res.status === 409 && typeof res.json?.bytes_written === 'number') {
            const camOff = res.json.bytes_written;
            if (camOff === offset + chunk.length) {
              sent = true;
              break;
            }
            if (camOff >= 0 && camOff < total) {
              resumeOffset = camOff;
              break;
            }
          }
          lastErr = new Error(res.json?.error || `chunk HTTP ${res.status}`);
        } catch (err) {
          lastErr = err;
        }
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
        }
      }

      if (resumeOffset >= 0) {
        offset = resumeOffset;
        continue;
      }
      if (!sent) {
        await wifiFwAbort(baseUrl, token);
        throw lastErr || new Error(`分块 @ 0x${offset.toString(16)} 上传失败`);
      }

      offset = end;
      const now = performance.now();
      if (offset === total || now - lastReportAt >= 350) {
        lastReportAt = now;
        const dtSec = Math.max((now - t0) / 1000, 0.001);
        const mbps = (offset / (1024 * 1024)) / dtSec;
        const pct = Math.round((offset / total) * 85);
        onProgress?.(pct, `流式写入 ${formatBytes(offset)} / ${formatBytes(total)} (${mbps.toFixed(2)} MB/s)`);
      }
    }

    onProgress?.(90, 'POST /api/v1/fw/commit · 相机端 256 KiB 分块回读校验全文件 CRC32…');
    const commitRes = await wifiFetch(baseUrl, '/api/v1/fw/commit', token, {
      method: 'POST',
      body: '',
      headers: { 'X-Expected-Crc32': `0x${fileCrcHex}` },
      timeoutMs: 120000,
    });
    const j = commitRes.json || {};
    if (!j.verified || String(j.file_crc32 || '').toLowerCase() !== fileCrcHex.toLowerCase()) {
      throw new Error(`相机回读校验未通过：expected=0x${fileCrcHex} actual=0x${j.file_crc32 || '?'}`);
    }
    onProgress?.(100, `回读校验一致 · file_crc32=0x${j.file_crc32} · body_crc32=0x${j.body_crc32}`);
    return j;
  } catch (err) {
    await wifiFwAbort(baseUrl, token);
    throw err;
  }
}
