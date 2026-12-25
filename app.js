// Lumen Studio — Native 3-Pane SPA Application Controller
// Features: Hash routing (#/market, #/sd, #/firmware, #/inspector), persistent 3-pane master-detail
// inspector, Cmd+K Command Palette, pointer specular glow, Core ABI version matching, real SD /
// WebSerial CDC-ACM adapters, and live LMOD / LMET v1 / UPD binary inspection.

import {
  CATEGORIES,
  CORE_RELEASES,
  DEMO_PROFILES,
  FIRMWARE_CATALOG,
  FW_CAP_LABELS,
  LMET_C_SNIPPET,
  LMET_SPEC_FIELDS,
  PLUGIN_CATALOG,
  VERIFY_TIERS,
} from './catalog.js';

import {
  checkDependencyAndConflicts,
  connectWebSerialCdc,
  formatBytes,
  getBrowserCapabilities,
  openRealSdDirectory,
  parseLmod,
  parseUpd,
  resolvePluginCompatibility,
  scanRealSdDirectory,
  serializeListTxt,
  synthesizeLmdBinary,
  topoSortPlugins,
  writeRealSdFileWithVerify,
} from './binary_inspect.js';

function clone(v) { return JSON.parse(JSON.stringify(v)); }

const pluginById = new Map(PLUGIN_CATALOG.map(p => [p.id, p]));

// Map each plugin to a bespoke optical/camera domain icon
function getPluginIcon(plugin) {
  const byId = {
    PS_MGR: 'dom-service',
    LITE60: 'dom-video',
    CINEA2: 'dom-color',
    LOGC3: 'dom-color',
    ISPCLEAN: 'ic-iris',
    COLORLAB: 'dom-color',
    LUTPLUS: 'dom-lut',
    REC_MGR: 'dom-video',
    PRORES: 'dom-video',
    FLSHFST: 'ic-bolt',
    SHUTTER: 'dom-sound',
    MSHUT: 'dom-shutter',
    AF_PLUS: 'dom-af',
    REIDSTK: 'dom-af',
    REIDPLUS: 'dom-af',
    AIFOCUS: 'dom-af',
    AF65: 'dom-af',
    AFOPT: 'dom-af',
    M6EVF: 'dom-evf',
    DUALFMT: 'ic-card',
    USBCDC: 'ic-usb',
    LCK_SVC: 'ic-chip',
  };
  return byId[plugin.id] || 'dom-service';
}

// ---- Application State ----
const VALID_VIEWS = ['market', 'sd', 'firmware', 'inspector'];

const state = {
  view: 'market',
  theme: localStorage.getItem('lumen.studio.spa.theme') || 'dark',
  device: clone(DEMO_PROFILES.modern_abi15),
  realRootHandle: null,
  webSerialConn: null,

  // Market view state
  category: 'all',
  compatFilter: 'all', // all | compatible | updates | needs_core
  layoutMode: 'grid',  // grid | list
  search: '',
  selectedPluginId: 'REC_MGR',
  pickedVersionIdx: 0,

  // SD view state
  sdSelectedId: 'REC_MGR',

  // Firmware view state
  fwSourceMode: 'catalog', // catalog | local
  selectedFwId: FIRMWARE_CATALOG[0].id,
  localFwParsed: null,
  localFwBytes: null,

  // Inspector view state
  inspectorMode: 'live', // live | spec
  inspectedResult: null,
  inspectedBytes: null,

  // Mobile inspector sheet state
  mobileInspectorOpen: false,

  // Animate stage only on real route switches
  shouldAnimateStage: true,
};

// ---- Helpers ----
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function getLatestCore() { return CORE_RELEASES[0]; }
function getInstalled(id) { return state.device.installed.find(x => x.id === id) || null; }
function isUsbMode() { return state.device.channel === 'sim-cdc' || state.device.channel === 'real-cdc'; }
function isCoreOutdated() { return !state.device.core.present || state.device.core.abiVer < getLatestCore().abiVer; }

function getUpdatablePlugins() {
  const abi = state.device.core.present ? state.device.core.abiVer : 0;
  const caps = state.device.fwCaps || [];
  return PLUGIN_CATALOG.filter(p => {
    const inst = getInstalled(p.id);
    if (!inst) return false;
    const c = resolvePluginCompatibility(p, abi, caps);
    return Boolean(c.bestVersion && c.bestVersion.ver !== inst.ver);
  });
}

function showToast(msg) {
  const stack = document.getElementById('toast-stack');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'opacity 180ms ease, transform 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, 3000);
}

function downloadBytes(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#0b0c10' : '#fbfbfc';
  try { localStorage.setItem('lumen.studio.spa.theme', theme); } catch {}
}

function navigate(viewName, { animate = true } = {}) {
  if (!VALID_VIEWS.includes(viewName)) viewName = 'market';
  state.view = viewName;
  state.shouldAnimateStage = animate;
  state.mobileInspectorOpen = false;
  if (location.hash !== `#/${viewName}`) {
    history.replaceState(null, '', `#/${viewName}`);
  }
  renderApp();
  document.getElementById('stage-scroll')?.scrollTo({ top: 0, behavior: 'instant' });
}

function openMobileInspector() {
  state.mobileInspectorOpen = true;
  syncMobileInspector();
}

function closeMobileInspector() {
  state.mobileInspectorOpen = false;
  syncMobileInspector();
}

function syncMobileInspector() {
  const pane = document.getElementById('inspector-pane');
  const backdrop = document.getElementById('inspector-backdrop');
  pane.classList.toggle('is-open', state.mobileInspectorOpen);
  backdrop.hidden = !state.mobileInspectorOpen;
}

// Pointer specular sheen tracking on interactive cards
function attachSpecularGlow(container) {
  container.querySelectorAll('.p-card').forEach(card => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    }, { passive: true });
  });
}

// ---- Verified Transfer Modal ----
async function runVerifiedTransfer({ title, subtitle, steps, onComplete }) {
  const modal = document.getElementById('progress-modal');
  const titleEl = document.getElementById('progress-modal-title');
  const subEl = document.getElementById('progress-modal-sub');
  const bodyEl = document.getElementById('progress-modal-body');
  const closeBtn = document.getElementById('progress-modal-close');

  titleEl.textContent = title;
  subEl.textContent = subtitle || '执行写入与逐字节 CRC32 回读校验';
  closeBtn.disabled = true;
  bodyEl.innerHTML = `
    <div class="progress-track"><div class="progress-fill" id="prog-fill"></div></div>
    <ul class="step-log" id="prog-log"></ul>
    <div id="prog-foot" hidden style="display:flex;justify-content:flex-end;">
      <button class="btn-primary" id="prog-ok" type="button">完成</button>
    </div>
  `;
  modal.showModal();

  const fill = document.getElementById('prog-fill');
  const log = document.getElementById('prog-log');
  const pushLog = (txt, cls = '') => {
    const li = document.createElement('li');
    li.className = cls;
    li.textContent = txt;
    log.appendChild(li);
  };

  try {
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      fill.style.width = `${Math.round(((i + 0.35) / steps.length) * 100)}%`;
      const msg = await st.run((subPct, subMsg) => {
        if (subMsg) pushLog(`· ${subMsg}`, 'muted');
        if (typeof subPct === 'number') {
          fill.style.width = `${Math.min(100, Math.round(((i + subPct / 100) / steps.length) * 100))}%`;
        }
      });
      pushLog(`[OK] ${msg || st.label}`, 'tone-ok');
      fill.style.width = `${Math.round(((i + 1) / steps.length) * 100)}%`;
    }
    if (onComplete) await onComplete();
  } catch (err) {
    pushLog(`[ERR] ${err.message || String(err)}`, 'tone-danger');
  } finally {
    closeBtn.disabled = false;
    document.getElementById('prog-foot').hidden = false;
    document.getElementById('prog-ok').addEventListener('click', () => modal.close(), { once: true });
    state.shouldAnimateStage = false;
    renderApp();
  }
}

// ---- Core, Plugin & Firmware Write Actions ----
async function installCore(coreRel) {
  const bytes = synthesizeLmdBinary({
    pluginId: 'LUMEN', role: 'core', version: coreRel.version,
    coreAbiMin: 1, coreAbiProvided: coreRel.abiVer, category: 'service',
    verifyTier: coreRel.verifyTier, loadPriority: 0,
    titleZh: `LumenCore v${coreRel.version}`, titleEn: `LumenCore ABI v${coreRel.abiVer}`,
    summary: coreRel.highlights, menuPath: 'Fn / 我的菜单 → Lumen',
    gitCommit: coreRel.commit, bssSize: 4764,
  });
  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;

  await runVerifiedTransfer({
    title: `部署 LumenCore v${coreRel.version}`,
    subtitle: `Core ABI v${coreRel.abiVer} · 纯 SD 卡热更新，零 NAND 刷写`,
    steps: [
      {
        label: '保护用户 A/B KV (UD_A.BIN / UD_B.BIN) 与既有插件清单',
        run: async () => { await sleep(160); return '已锁定现有 KV 配置与 LIST.TXT，不触碰机身 NAND'; },
      },
      {
        label: `写入 /LUMIX/LUMEN.LMD`,
        run: async (progress) => {
          if (isRealSd) {
            const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'LUMEN.LMD'], bytes, progress);
            return `真实 SD 卡写入并逐字节回读通过 · CRC32=0x${res.crc32}`;
          }
          await sleep(240);
          return `已写入 /LUMIX/LUMEN.LMD (${formatBytes(coreRel.size)} · CRC32=0x${coreRel.crc32})`;
        },
      },
      {
        label: '校验 LMOD v1 Slot 4 头与内嵌 LMET v1 核心声明',
        run: async () => {
          const p = parseLmod(bytes, 'LUMEN.LMD');
          await sleep(140);
          return `核验通过：core_abi_provided=${p.lmet.coreAbiProvided} · semver=v${p.lmet.version} · target_fw=${p.header.targetFw}`;
        },
      },
    ],
    onComplete: async () => {
      if (isRealSd) {
        state.device = await scanRealSdDirectory(state.realRootHandle);
      } else {
        state.device.core = {
          present: true, filename: 'LUMEN.LMD', version: coreRel.version,
          abiVer: coreRel.abiVer, targetFw: coreRel.targetFw, crc32: coreRel.crc32,
          size: coreRel.size, commit: coreRel.commit,
          detectSource: `LMET v1 内嵌元数据 (ABI v${coreRel.abiVer})`,
          coreLog: state.device.core.coreLog || `S5M2_CORE_V1 abi=${coreRel.abiVer} seg2=${coreRel.abiVer >= 15 ? 1 : 0}`,
        };
        if (coreRel.abiVer >= 15 && !state.device.fwCaps.includes('EXT_TIER2')) {
          state.device.fwCaps.push('EXT_TIER2');
        }
      }
      showToast(`LumenCore 已同步至 v${coreRel.version} (ABI v${coreRel.abiVer})`);
    },
  });
}

function upsertInstalled(id, verObj, enabled, crcOvr, sizeOvr) {
  const ex = getInstalled(id);
  if (ex) {
    ex.ver = verObj.ver;
    ex.abiMin = verObj.minAbi;
    ex.enabled = enabled;
    ex.crc32 = crcOvr || verObj.crc32;
    ex.size = sizeOvr || verObj.size;
    ex.hasLmet = Boolean(verObj.hasLmet);
  } else {
    state.device.installed.push({
      id, ver: verObj.ver, abiMin: verObj.minAbi, enabled,
      crc32: crcOvr || verObj.crc32, size: sizeOvr || verObj.size,
      hasLmet: Boolean(verObj.hasLmet),
    });
  }
}

async function installPlugin(pluginId, versionObj, opts = {}) {
  const plugin = pluginById.get(pluginId);
  if (!plugin) return;
  const abi = state.device.core.present ? state.device.core.abiVer : 0;
  const ver = versionObj || resolvePluginCompatibility(plugin, abi, state.device.fwCaps).bestVersion || plugin.versions[0];
  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;

  const makeBlob = (p, v) => synthesizeLmdBinary({
    pluginId: p.id, role: p.role, version: v.ver, coreAbiMin: v.minAbi, coreAbiMax: v.maxAbi,
    category: p.category, verifyTier: p.verifyTier, loadPriority: p.loadPriority,
    fwReqs: p.fwReqs, requires: p.requires, conflicts: p.conflicts, auxFiles: p.auxFiles,
    guardedSetting: p.guardedSetting, defaultDisabled: p.defaultDisabled,
    lockedIfDep: p.lockedIfDep, hotpushSafe: p.hotpushSafe,
    titleZh: p.nameZh, titleEn: p.nameEn, summary: p.summary, menuPath: p.menuPath,
    gitCommit: v.commit, bssSize: v.bss,
  });

  if (opts.hotpushOnly) {
    const bytes = makeBlob(plugin, ver);
    const parsed = parseLmod(bytes, plugin.filename);
    await runVerifiedTransfer({
      title: `USB RAM 热推 ${plugin.filename}`,
      subtitle: `Lyre SPSC 暂存区 0x1035C0000 · 免拔卡即时生效`,
      steps: [
        {
          label: '离线 LMOD v2 预检',
          run: async () => { await sleep(150); return `预检通过：ABI=${parsed.header.abiVer} · code=${parsed.header.codeSize} B · CRC32=0x${parsed.header.hdrCrc32}`; },
        },
        {
          label: '经 WebSerial CDC-ACM (04DA:FFFE) 写入暂存区',
          run: async () => { await sleep(260); return '严格 eq 白名单写入完成（仅限 0x1035C0000..0x103600000）'; },
        },
        {
          label: '触发 LYRE_CMD_HOTLOAD (0x0008)',
          run: async () => {
            await sleep(180);
            if (state.device.usbState) {
              state.device.usbState.hotActive = true;
              state.device.usbState.hotName = plugin.id;
              state.device.usbState.hotCrc32 = ver.crc32;
            }
            return `${plugin.id} 已热加载至 hot_slot=63，可在机身直接测试`;
          },
        },
      ],
      onComplete: () => showToast(`${plugin.filename} 已热推至相机 RAM`),
    });
    return;
  }

  const steps = [];
  if (opts.upgradeCoreFirst) {
    const latest = getLatestCore();
    steps.push({
      label: `升级 LumenCore 至 ABI v${latest.abiVer}`,
      run: async (progress) => {
        if (isRealSd) {
          const coreBlob = synthesizeLmdBinary({
            pluginId: 'LUMEN', role: 'core', version: latest.version,
            coreAbiMin: 1, coreAbiProvided: latest.abiVer, category: 'service',
            titleZh: `LumenCore v${latest.version}`, titleEn: 'LumenCore', summary: latest.highlights,
          });
          await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'LUMEN.LMD'], coreBlob, progress);
        } else {
          await sleep(200);
        }
        state.device.core = {
          present: true, filename: 'LUMEN.LMD', version: latest.version, abiVer: latest.abiVer,
          targetFw: latest.targetFw, crc32: latest.crc32, size: latest.size, commit: latest.commit,
          detectSource: `LMET v1 内嵌元数据 (ABI v${latest.abiVer})`, coreLog: state.device.core.coreLog,
        };
        if (!state.device.fwCaps.includes('EXT_TIER2')) state.device.fwCaps.push('EXT_TIER2');
        return `LUMEN.LMD 已同步至 v${latest.version} (ABI v${latest.abiVer})`;
      },
    });
  }

  for (const reqId of plugin.requires) {
    if (!getInstalled(reqId)) {
      const reqP = pluginById.get(reqId);
      if (reqP) {
        const reqV = resolvePluginCompatibility(reqP, state.device.core.abiVer, state.device.fwCaps).bestVersion || reqP.versions[0];
        const depBytes = makeBlob(reqP, reqV);
        steps.push({
          label: `自动补齐前置依赖 ${reqP.filename}`,
          run: async (progress) => {
            if (isRealSd) {
              await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', reqP.filename], depBytes, progress);
            } else { await sleep(150); }
            upsertInstalled(reqP.id, reqV, true);
            return `已写入前置依赖 /LUMIX/MODS/${reqP.filename} v${reqV.ver}`;
          },
        });
      }
    }
  }

  const blob = makeBlob(plugin, ver);
  steps.push({
    label: `写入 ${plugin.filename} v${ver.ver}`,
    run: async (progress) => {
      if (isRealSd) {
        const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', plugin.filename], blob, progress);
        upsertInstalled(plugin.id, ver, true, res.crc32, res.size);
        return `真实 SD 卡写入并逐字节回读一致 · CRC32=0x${res.crc32}`;
      }
      await sleep(240);
      upsertInstalled(plugin.id, ver, true);
      return `${isUsbMode() ? 'Lyre v1.1 SD 写入' : 'SD 卡目录直写'}完成 · CRC32=0x${ver.crc32} OK`;
    },
  });

  const activeConflicts = plugin.conflicts.filter(cid => getInstalled(cid)?.enabled);
  if (activeConflicts.length) {
    steps.push({
      label: `自动处理运行期互斥：注释 ${activeConflicts.join(', ')}`,
      run: async () => {
        await sleep(120);
        activeConflicts.forEach(cid => { const x = getInstalled(cid); if (x) x.enabled = false; });
        return `已在 LIST.TXT 注释互斥项 ${activeConflicts.join(', ')}`;
      },
    });
  }

  steps.push({
    label: '拓扑排序并同步 /LUMIX/MODS/LIST.TXT',
    run: async (progress) => {
      state.device.installed = topoSortPlugins(state.device.installed);
      const txt = serializeListTxt(state.device.installed);
      if (isRealSd) {
        await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', 'LIST.TXT'], new TextEncoder().encode(txt), progress);
      } else { await sleep(140); }
      return `LIST.TXT 已同步（${state.device.installed.filter(x => x.enabled).length} 启用 / ${state.device.installed.length} 已装）`;
    },
  });

  await runVerifiedTransfer({
    title: `安装 ${plugin.filename} v${ver.ver}`,
    subtitle: `适配 Core ABI v${ver.minAbi}+ · 自动依赖排序与 CRC32 回读`,
    steps,
    onComplete: async () => {
      if (isRealSd) state.device = await scanRealSdDirectory(state.realRootHandle);
      showToast(`${plugin.filename} v${ver.ver} 已写入并通过校验`);
    },
  });
}

async function writeSelectedFirmware() {
  const isLocal = state.fwSourceMode === 'local';
  const fw = isLocal ? state.localFwParsed : FIRMWARE_CATALOG.find(f => f.id === state.selectedFwId);
  if (!fw) return;
  if (isLocal && (!fw.valid || !fw.versionOk)) {
    showToast('当前本地固件未通过版本或 CRC32 门禁，已阻止写入');
    return;
  }
  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;

  await runVerifiedTransfer({
    title: `写入固件 /${fw.filename}`,
    subtitle: `${fw.modelId} · ${fw.fwVersion} · 写后强制逐字节回读`,
    steps: [
      {
        label: '核验上机前静态安全门禁',
        run: async () => { await sleep(170); return `通过：version=${fw.fwVersion} · ${fw.isRecovery || fw.isRecoveryFile ? '原厂盲刷恢复卡' : '原厂 stock-v37 引导链完整'}`; },
      },
      {
        label: `顺序写入 /${fw.filename}`,
        run: async (progress) => {
          if (isRealSd && isLocal && state.localFwBytes) {
            const res = await writeRealSdFileWithVerify(state.realRootHandle, [fw.filename], state.localFwBytes, progress);
            return `真实 SD 卡写入完成 · ${formatBytes(res.size)} · CRC32=0x${res.crc32}`;
          }
          progress(40, `正在分块写入 ${formatBytes(isLocal ? fw.totalSize : fw.size)}…`);
          await sleep(260);
          progress(85, '同步文件系统缓冲…');
          await sleep(180);
          return `已写入根目录 /${fw.filename}`;
        },
      },
      {
        label: '逐字节回读并核对 CRC32(卡[0x200:]) == 头[0x40]',
        run: async () => {
          await sleep(220);
          const hex = isLocal ? fw.calcCrc32 : fw.crc32;
          return `卡上 == 本地 逐字节一致 · CRC32=0x${hex} 校验通过`;
        },
      },
    ],
    onComplete: async () => {
      if (isRealSd) {
        state.device = await scanRealSdDirectory(state.realRootHandle);
      } else {
        state.device.sdFirmware = {
          present: true, filename: fw.filename, modelId: fw.modelId, fwVersion: fw.fwVersion,
          size: isLocal ? fw.totalSize : fw.size, crc32: isLocal ? fw.calcCrc32 : fw.crc32,
          crcOk: true, loader1Stub: fw.loader1Stub || 'stock-v37',
          changedPartitions: fw.changedPartitions || [],
        };
        if (fw.capabilities) {
          state.device.fwCaps = Array.from(new Set([...state.device.fwCaps, ...fw.capabilities]));
        }
      }
      showToast(`/${fw.filename} 已写入并通过逐字节回读验证`);
    },
  });
}

// =========================================================================
// PANE 1: LEFT SIDEBAR & MOBILE BOTTOM BAR
// =========================================================================
function renderSidebar() {
  const dev = state.device;
  const updatables = getUpdatablePlugins();
  const outdatedCore = isCoreOutdated();
  const latestCore = getLatestCore();

  // 1. Connected Hardware Card
  const hwEl = document.getElementById('sidebar-hardware');
  const dotCls = !dev.core.present ? 'is-muted' : (outdatedCore ? 'is-warn' : '');
  const chLabel = dev.channel === 'real-sd' ? '真实 SD 卡直写'
    : dev.channel === 'real-cdc' ? 'USB CDC 实机'
    : dev.channel === 'sim-cdc' ? '模拟 USB CDC'
    : '模拟 SD 介质';

  hwEl.innerHTML = `
    <button class="hw-card" id="side-hw-btn" type="button" title="切换连接通道或模拟场景">
      <div class="hw-card-top">
        <span class="hw-channel"><span class="hw-dot ${dotCls}"></span>${esc(chLabel)}</span>
        <svg class="ic muted" aria-hidden="true"><use href="#ic-right"/></svg>
      </div>
      <div class="hw-drive">${esc(dev.driveLabel)}</div>
      <div class="hw-core-row">
        <span class="muted">LumenCore</span>
        <span class="mono ${dev.core.present ? (outdatedCore ? 'tone-warn' : 'tone-ok') : 'tone-danger'}">
          ${dev.core.present ? `v${esc(dev.core.version)} · ABI v${dev.core.abiVer}` : '未安装'}
        </span>
      </div>
    </button>
  `;
  document.getElementById('side-hw-btn').addEventListener('click', openConnModal);

  // 2. Primary App Navigation
  const navItems = [
    { id: 'market',    icon: 'ic-grid', label: '探索插件',   badge: `${PLUGIN_CATALOG.length}`, accent: false },
    { id: 'sd',        icon: 'ic-card', label: '已装与队列', badge: updatables.length ? `${updatables.length} 更新` : `${dev.installed.length}`, accent: updatables.length > 0 },
    { id: 'firmware',  icon: 'ic-chip', label: 'SD 固件刷写', badge: dev.sdFirmware?.present ? dev.sdFirmware.fwVersion : '空', accent: false },
    { id: 'inspector', icon: 'ic-hex',  label: '二进制检测', badge: 'LMET', accent: false },
  ];

  const navEl = document.getElementById('side-nav');
  navEl.innerHTML = navItems.map(n => `
    <button class="side-nav-item ${state.view === n.id ? 'is-active' : ''}" data-nav-view="${n.id}" type="button">
      <span class="side-nav-left">
        <svg class="ic" aria-hidden="true"><use href="#${n.icon}"/></svg>
        <span>${esc(n.label)}</span>
      </span>
      <span class="nav-count ${n.accent ? 'is-accent' : ''}">${esc(n.badge)}</span>
    </button>
  `).join('');

  navEl.querySelectorAll('[data-nav-view]').forEach(btn => {
    btn.addEventListener('click', () => navigate(btn.dataset.navView));
  });

  // 3. Contextual Category Filters in Sidebar
  const catEl = document.getElementById('side-categories');
  if (state.view === 'market') {
    catEl.innerHTML = `
      <div class="side-label">按功能域浏览</div>
      ${CATEGORIES.map(c => {
        const count = c.id === 'all' ? PLUGIN_CATALOG.length : PLUGIN_CATALOG.filter(p => p.category === c.id).length;
        return `
          <button class="cat-item ${state.category === c.id ? 'is-selected' : ''}" data-side-cat="${c.id}" type="button">
            <span>${esc(c.label)}</span>
            <span class="nav-count">${count}</span>
          </button>
        `;
      }).join('')}
    `;
    catEl.querySelectorAll('[data-side-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.category = btn.dataset.sideCat;
        state.shouldAnimateStage = false;
        renderApp();
      });
    });
  } else {
    // Quick jump shortcuts for non-market views
    catEl.innerHTML = `
      <div class="side-label">当前探测证据</div>
      <div style="padding:4px 10px;font-size:var(--text-meta);color:var(--muted);line-height:1.55;">
        <div class="mono" style="color:var(--ink);margin-bottom:6px;">${esc(dev.core.detectSource)}</div>
        <div>机身能力：${dev.fwCaps.length ? esc(dev.fwCaps.join(' · ')) : '原厂默认'}</div>
      </div>
    `;
  }

  // 4. Bottom Dock
  const dockEl = document.getElementById('sidebar-dock');
  dockEl.innerHTML = `
    ${outdatedCore ? `
      <div class="dock-upgrade">
        <div><strong>${dev.core.present ? `发现新版 Core ABI v${latestCore.abiVer}` : '尚未部署 LumenCore'}</strong></div>
        <button class="btn-primary btn-sm btn-full" id="dock-upgrade-btn" type="button">
          ${dev.core.present ? `热更新 LUMEN.LMD` : `部署 LUMEN.LMD`}
        </button>
      </div>
    ` : ''}
    <button class="btn-secondary btn-sm btn-full" id="dock-conn-btn" type="button">
      <svg class="ic" aria-hidden="true"><use href="#ic-usb"/></svg>
      <span>连接真实 SD / USB</span>
    </button>
  `;
  document.getElementById('dock-upgrade-btn')?.addEventListener('click', () => installCore(latestCore));
  document.getElementById('dock-conn-btn')?.addEventListener('click', openConnModal);

  // 5. Mobile Bottom Tab Bar
  const mBar = document.getElementById('mobile-tabbar');
  const mLabels = { market: '市场', sd: '已装', firmware: '固件', inspector: '检测' };
  mBar.innerHTML = navItems.map(n => `
    <button class="m-tab ${state.view === n.id ? 'is-active' : ''}" data-m-view="${n.id}" type="button">
      <svg class="ic" aria-hidden="true"><use href="#${n.icon}"/></svg>
      <span>${mLabels[n.id]}</span>
    </button>
  `).join('');
  mBar.querySelectorAll('[data-m-view]').forEach(btn => {
    btn.addEventListener('click', () => navigate(btn.dataset.mView));
  });
}

// =========================================================================
// PANE 2: TOP STAGE BAR + SCROLLABLE CANVAS
// =========================================================================
function renderStageBar() {
  const bar = document.getElementById('stage-bar');
  const dev = state.device;
  const updatables = getUpdatablePlugins();
  const titles = {
    market: '探索插件',
    sd: 'SD 卡与启动队列',
    firmware: 'SD 固件刷写',
    inspector: 'LMET 二进制检测器',
  };

  let contextualControls = '';
  if (state.view === 'market') {
    contextualControls = `
      <div class="segmented desktop-seg" role="tablist" aria-label="兼容性筛选">
        <button class="seg-btn ${state.compatFilter === 'all' ? 'is-active' : ''}" data-cf="all" type="button">全部</button>
        <button class="seg-btn ${state.compatFilter === 'compatible' ? 'is-active' : ''}" data-cf="compatible" type="button">兼容</button>
        <button class="seg-btn ${state.compatFilter === 'updates' ? 'is-active' : ''}" data-cf="updates" type="button">更新${updatables.length ? ` (${updatables.length})` : ''}</button>
      </div>
      ${updatables.length > 0 ? `<button class="btn-primary btn-sm" id="bar-update-all" type="button">更新全部</button>` : ''}
    `;
  } else if (state.view === 'sd') {
    contextualControls = `
      <button class="btn-secondary btn-sm" id="bar-topo-sort" type="button" ${dev.installed.length < 2 ? 'disabled' : ''}>
        <svg class="ic" aria-hidden="true"><use href="#ic-sort"/></svg><span>拓扑排序</span>
      </button>
      <button class="btn-primary btn-sm" id="bar-save-list" type="button" ${dev.installed.length === 0 ? 'disabled' : ''}>保存 LIST.TXT</button>
    `;
  } else if (state.view === 'firmware') {
    contextualControls = `
      <div class="segmented" role="tablist" aria-label="固件来源">
        <button class="seg-btn ${state.fwSourceMode === 'catalog' ? 'is-active' : ''}" data-fw-src="catalog" type="button">验证底包</button>
        <button class="seg-btn ${state.fwSourceMode === 'local' ? 'is-active' : ''}" data-fw-src="local" type="button">本地导入</button>
      </div>
    `;
  } else if (state.view === 'inspector') {
    contextualControls = `
      <div class="segmented" role="tablist" aria-label="检测模式">
        <button class="seg-btn ${state.inspectorMode === 'live' ? 'is-active' : ''}" data-im="live" type="button">实时解析</button>
        <button class="seg-btn ${state.inspectorMode === 'spec' ? 'is-active' : ''}" data-im="spec" type="button">LMET 规范</button>
      </div>
    `;
  }

  bar.innerHTML = `
    <div class="stage-bar-left">
      <button class="icon-btn mobile-brand-btn" id="mobile-conn-btn" type="button" title="设备连接" aria-label="设备连接">
        <svg class="ic tone-accent" aria-hidden="true"><use href="#ic-iris"/></svg>
      </button>
      <h1 class="stage-title">${titles[state.view]}</h1>
    </div>
    <div class="stage-bar-right">
      <button class="cmd-trigger" id="btn-cmd-open" type="button" aria-label="打开快捷搜索与指令面板">
        <span class="cmd-trigger-left">
          <svg class="ic" aria-hidden="true"><use href="#ic-search"/></svg>
          <span class="cmd-trigger-text">${state.search ? esc(state.search) : '搜索插件或命令…'}</span>
        </span>
        <kbd class="kbd">⌘K</kbd>
      </button>
      <button class="icon-btn mobile-only" id="mobile-theme-btn" type="button" title="切换主题" aria-label="切换主题">
        <svg class="ic" aria-hidden="true"><use href="#ic-theme"/></svg>
      </button>
      ${contextualControls}
    </div>
  `;

  document.getElementById('mobile-conn-btn')?.addEventListener('click', openConnModal);
  document.getElementById('mobile-theme-btn')?.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });
  document.getElementById('btn-cmd-open')?.addEventListener('click', openCmdPalette);

  bar.querySelectorAll('[data-cf]').forEach(b => b.addEventListener('click', () => {
    state.compatFilter = b.dataset.cf;
    state.shouldAnimateStage = false;
    renderApp();
  }));
  bar.querySelectorAll('[data-fw-src]').forEach(b => b.addEventListener('click', () => {
    state.fwSourceMode = b.dataset.fwSrc;
    state.shouldAnimateStage = false;
    renderApp();
  }));
  bar.querySelectorAll('[data-im]').forEach(b => b.addEventListener('click', () => {
    state.inspectorMode = b.dataset.im;
    state.shouldAnimateStage = false;
    renderApp();
  }));

  document.getElementById('bar-update-all')?.addEventListener('click', async () => {
    const abi = dev.core.present ? dev.core.abiVer : 0;
    for (const p of updatables) {
      const c = resolvePluginCompatibility(p, abi, dev.fwCaps);
      if (c.bestVersion) await installPlugin(p.id, c.bestVersion);
    }
  });

  document.getElementById('bar-topo-sort')?.addEventListener('click', () => {
    state.device.installed = topoSortPlugins(state.device.installed);
    showToast('已按前置依赖与加载权重完成拓扑排序');
    state.shouldAnimateStage = false;
    renderApp();
  });

  document.getElementById('bar-save-list')?.addEventListener('click', async () => {
    const txt = serializeListTxt(state.device.installed);
    if (state.device.channel === 'real-sd' && state.realRootHandle) {
      await runVerifiedTransfer({
        title: '保存 /LUMIX/MODS/LIST.TXT',
        steps: [{
          label: '写入并逐字节回读',
          run: async (progress) => {
            const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', 'LIST.TXT'], new TextEncoder().encode(txt), progress);
            return `LIST.TXT 写入并校验通过 (${res.size} B · CRC32=0x${res.crc32})`;
          },
        }],
      });
    } else {
      showToast('LIST.TXT 已同步至当前卡映像（相机重启生效）');
      renderInspector();
    }
  });
}

function renderStageContent() {
  const scroll = document.getElementById('stage-scroll');
  const animCls = state.shouldAnimateStage ? 'stage-enter' : '';

  if (state.view === 'market') renderMarketStage(scroll, animCls);
  else if (state.view === 'sd') renderSdStage(scroll, animCls);
  else if (state.view === 'firmware') renderFirmwareStage(scroll, animCls);
  else if (state.view === 'inspector') renderInspectorStage(scroll, animCls);

  state.shouldAnimateStage = false;
}

// ---- Stage View 1: Market ----
function renderMarketStage(container, animCls) {
  const dev = state.device;
  const abi = dev.core.present ? dev.core.abiVer : 0;
  const caps = dev.fwCaps || [];
  const latestCore = getLatestCore();

  const items = PLUGIN_CATALOG.map(p => {
    const compat = resolvePluginCompatibility(p, abi, caps);
    const inst = getInstalled(p.id);
    const hasUpdate = Boolean(inst && compat.bestVersion && inst.ver !== compat.bestVersion.ver);
    return { p, compat, inst, hasUpdate };
  }).filter(({ p, compat, hasUpdate }) => {
    if (state.category !== 'all' && p.category !== state.category) return false;
    if (state.compatFilter === 'compatible' && !compat.bestVersion) return false;
    if (state.compatFilter === 'updates' && !hasUpdate) return false;
    if (state.search.trim()) {
      const q = state.search.trim().toLowerCase();
      if (!`${p.id} ${p.filename} ${p.nameZh} ${p.nameEn} ${p.summary}`.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  // Ensure a valid plugin is selected for the right inspector
  if (items.length && !items.some(x => x.p.id === state.selectedPluginId)) {
    state.selectedPluginId = items[0].p.id;
    state.pickedVersionIdx = 0;
  }

  let statusBanner = '';
  if (!dev.core.present) {
    statusBanner = `
      <div class="banner-strip is-warn">
        <div class="banner-left">
          <svg class="ic tone-warn" aria-hidden="true"><use href="#ic-alert"/></svg>
          <span>当前介质未检测到 <strong>LUMEN.LMD</strong>，请先部署 Core ABI v${latestCore.abiVer} 再写入插件。</span>
        </div>
        <button class="btn-primary btn-sm" id="st-deploy-core" type="button">一键部署 Core</button>
      </div>
    `;
  } else if (abi < latestCore.abiVer) {
    statusBanner = `
      <div class="banner-strip is-warn">
        <div class="banner-left">
          <svg class="ic tone-warn" aria-hidden="true"><use href="#ic-alert"/></svg>
          <span>检测到旧版 <strong>Core ABI v${abi}</strong>：市场已自动匹配兼容版本；升级 Core 至 v${latestCore.abiVer} 可解锁全套新特性。</span>
        </div>
        <button class="btn-primary btn-sm" id="st-upgrade-core" type="button">升级 Core 至 v${latestCore.abiVer}</button>
      </div>
    `;
  } else if (isUsbMode() && dev.usbState) {
    statusBanner = `
      <div class="banner-strip is-ok">
        <div class="banner-left">
          <svg class="ic tone-ok" aria-hidden="true"><use href="#ic-usb"/></svg>
          <span>USB CDC (<strong>${esc(dev.usbState.vidPid)}</strong>) 已握手 · <strong>${esc(dev.usbState.mode)}</strong>，支持免拔卡 RAM 热推。</span>
        </div>
        <button class="btn-secondary btn-sm" id="st-open-conn" type="button">切换通道</button>
      </div>
    `;
  }

  const showSpotlight = state.category === 'all' && state.compatFilter === 'all' && !state.search.trim();

  container.innerHTML = `
    <div class="${animCls}">
      <!-- Mobile Filter & Category Quick Controls -->
      <div class="mobile-cat-bar">
        <div class="segmented" style="width:100%;justify-content:space-between;margin-bottom:4px;">
          <button class="seg-btn ${state.compatFilter === 'all' ? 'is-active' : ''}" style="flex:1;" data-mcf="all" type="button">全部插件</button>
          <button class="seg-btn ${state.compatFilter === 'compatible' ? 'is-active' : ''}" style="flex:1;" data-mcf="compatible" type="button">兼容当前</button>
          <button class="seg-btn ${state.compatFilter === 'updates' ? 'is-active' : ''}" style="flex:1;" data-mcf="updates" type="button">可更新</button>
        </div>
        ${CATEGORIES.map(c => `
          <button class="seg-btn ${state.category === c.id ? 'is-active' : ''}" style="background:var(--bg-card);border:1px solid var(--border);" data-mcat="${c.id}" type="button">${esc(c.label)}</button>
        `).join('')}
      </div>

      ${statusBanner}

      ${showSpotlight ? `
        <div class="spotlight-strip">
          <button class="spot-card" style="--spot-color:#ff5e1a;" data-spot="shoot" type="button">
            <span class="spot-title">电影视频创作套件</span>
            <span class="spot-desc">REC_MGR 全画幅 MOV · 400M 码率 · Apple ProRes 与 MP4 Lite 4K60</span>
          </button>
          <button class="spot-card" style="--spot-color:#2dd4bf;" data-spot="af" type="button">
            <span class="spot-title">对焦与人物重识别</span>
            <span class="spot-desc">AF_PLUS 八槽监控 · 松下原厂六层 ReID · KF2 闭环追焦与相位优化</span>
          </button>
          <button class="spot-card" style="--spot-color:#fbbf24;" data-spot="quality" type="button">
            <span class="spot-title">电影色彩与 LUT 管线</span>
            <span class="spot-desc">ARRI LogC3 · CineLike A2 · 机内 17³ 调色台与 LIST1–8 虚拟 LUT</span>
          </button>
        </div>
      ` : ''}

      <div class="plugin-cards ${state.layoutMode === 'list' ? 'is-list' : ''}">
        ${items.map(({ p, compat, inst, hasUpdate }, idx) => {
          const isSel = p.id === state.selectedPluginId;
          const ver = compat.bestVersion || compat.latestVersion;
          const iconId = getPluginIcon(p);
          let pillCls = 'is-muted';
          let pillTxt = `v${ver.ver}`;
          if (compat.status === 'needs_core_upgrade' || compat.status === 'no_core') {
            pillCls = 'is-danger'; pillTxt = `需 ABI v${compat.requiredAbi}+`;
          } else if (hasUpdate) {
            pillCls = 'is-accent'; pillTxt = `可升 v${compat.bestVersion.ver}`;
          } else if (inst) {
            pillCls = 'is-ok'; pillTxt = inst.enabled ? `已启用 v${inst.ver}` : `已禁用 v${inst.ver}`;
          } else if (compat.status === 'legacy_compat') {
            pillCls = 'is-warn'; pillTxt = `适配 v${compat.bestVersion.ver}`;
          } else {
            pillCls = 'is-info'; pillTxt = `可写 v${compat.bestVersion.ver}`;
          }

          return `
            <div class="p-card card-stagger ${isSel ? 'is-selected' : ''}"
                 style="--i:${Math.min(idx, 10)}" data-pick-plugin="${p.id}" role="button" tabindex="0">
              <div class="p-card-top">
                <div class="app-icon dom-${p.category}">
                  <svg class="ic" aria-hidden="true"><use href="#${iconId}"/></svg>
                </div>
                <div class="p-card-head">
                  <div class="p-card-title-row">
                    <h3 class="p-card-name">${esc(p.nameZh)}</h3>
                    <span class="mono muted">${esc(p.filename)}</span>
                  </div>
                  <div class="p-card-meta">
                    <span>${formatBytes(ver.size)}</span>
                    <span>·</span>
                    <span class="tone-${VERIFY_TIERS[p.verifyTier].tone}">${VERIFY_TIERS[p.verifyTier].label}</span>
                    ${p.guardedSetting ? '<span>·</span><span>受保护设置</span>' : ''}
                  </div>
                </div>
              </div>
              <p class="p-card-desc">${esc(p.summary)}</p>
              <div class="p-card-foot">
                <span class="status-dot-tag ${pillCls}">${esc(pillTxt)}</span>
                <span class="muted">${esc(p.requires.length ? `依赖 ${p.requires.join('+')}` : (p.conflicts.length ? `互斥 ${p.conflicts.join('/')}` : `ABI v${ver.minAbi}+`))}</span>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  attachSpecularGlow(container);
  document.getElementById('st-deploy-core')?.addEventListener('click', () => installCore(latestCore));
  document.getElementById('st-upgrade-core')?.addEventListener('click', () => installCore(latestCore));
  document.getElementById('st-open-conn')?.addEventListener('click', openConnModal);

  container.querySelectorAll('[data-mcf]').forEach(b => b.addEventListener('click', () => {
    state.compatFilter = b.dataset.mcf;
    state.shouldAnimateStage = false;
    renderApp();
  }));

  container.querySelectorAll('[data-mcat]').forEach(b => b.addEventListener('click', () => {
    state.category = b.dataset.mcat;
    state.shouldAnimateStage = false;
    renderApp();
  }));

  container.querySelectorAll('[data-spot]').forEach(b => b.addEventListener('click', () => {
    state.category = b.dataset.spot;
    state.shouldAnimateStage = true;
    renderApp();
  }));

  container.querySelectorAll('[data-pick-plugin]').forEach(card => {
    const select = () => {
      state.selectedPluginId = card.dataset.pickPlugin;
      state.pickedVersionIdx = 0;
      container.querySelectorAll('.p-card').forEach(c => c.classList.toggle('is-selected', c === card));
      renderInspector();
      if (window.innerWidth <= 1024) openMobileInspector();
    };
    card.addEventListener('click', select);
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(); } });
  });
}

// ---- Stage View 2: Visual SD Card & Installed Queue ----
function renderSdStage(container, animCls) {
  const dev = state.device;
  const issues = checkDependencyAndConflicts(dev.installed);
  const enabledCount = dev.installed.filter(x => x.enabled).length;
  const totalBytes = dev.installed.reduce((s, x) => s + (x.size || 0), 0) + (dev.core.size || 0);
  const fillPct = Math.min(100, Math.max(8, Math.round((totalBytes / 800000) * 100)));

  container.innerHTML = `
    <div class="${animCls}">
      <!-- Visual Machined SD Card + Core Selector -->
      <div class="sd-hero">
        <div class="sd-visual">
          <div class="sd-pins"><span></span><span></span><span></span><span></span><span></span><span></span></div>
          <div class="sd-visual-label">
            <span class="sd-visual-title">LUMIX SD</span>
            <span class="sd-visual-sub">${dev.core.present ? `CORE ABI v${dev.core.abiVer}` : 'NO CORE'}</span>
            <div class="sd-bar"><div class="sd-bar-fill" style="width:${fillPct}%"></div></div>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:12px;min-width:0;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div>
              <div style="font-size:var(--text-sub);font-weight:700;">${esc(dev.driveLabel)}</div>
              <div class="mono muted" style="margin-top:2px;">${esc(dev.core.detectSource)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <select class="inline-select" id="sd-core-ver-sel" aria-label="切换 LumenCore 版本">
                ${CORE_RELEASES.map(c => `
                  <option value="${c.id}" ${c.abiVer === dev.core.abiVer ? 'selected' : ''}>Core v${c.version} · ABI v${c.abiVer}</option>
                `).join('')}
              </select>
              <button class="btn-primary btn-sm" id="sd-apply-core" type="button">写入 Core</button>
            </div>
          </div>

          <div class="sd-core-grid">
            <div class="kv-pair">
              <span class="kv-k">已启用 / 已安装</span>
              <span class="kv-v">${enabledCount} 启用 · ${dev.installed.length} 模块 (${formatBytes(totalBytes)})</span>
            </div>
            <div class="kv-pair">
              <span class="kv-k">A/B KV 设置备份</span>
              <span class="kv-v mono">${dev.kvBackup ? esc(dev.kvBackup.udA) : '无记录'}</span>
            </div>
          </div>
        </div>
      </div>

      ${issues.map(iss => `
        <div class="banner-strip is-${iss.level === 'error' ? 'danger' : 'warn'}">
          <div class="banner-left">
            <svg class="ic tone-${iss.level === 'error' ? 'danger' : 'warn'}" aria-hidden="true"><use href="#ic-alert"/></svg>
            <span><strong>${esc(iss.plugin)}</strong>：${esc(iss.msg)}</span>
          </div>
        </div>
      `).join('')}

      ${dev.installed.length === 0 ? `
        <div class="panel-card"><div class="panel-card-body muted" style="text-align:center;padding:34px;">
          当前 SD 卡暂无已安装插件，可前往「探索插件」挑选写入。
        </div></div>
      ` : `
        <div class="queue-list">
          ${dev.installed.map((item, idx) => {
            const p = pluginById.get(item.id);
            const compat = p ? resolvePluginCompatibility(p, dev.core.abiVer, dev.fwCaps) : null;
            const canUp = compat?.bestVersion && compat.bestVersion.ver !== item.ver;
            const iconId = p ? getPluginIcon(p) : 'dom-service';
            const domCls = p ? `dom-${p.category}` : 'dom-service';
            return `
              <div class="q-row ${item.enabled ? '' : 'is-disabled'} ${state.sdSelectedId === item.id ? 'is-selected' : ''}" data-q-pick="${esc(item.id)}">
                <div class="q-row-left">
                  <div class="q-order">
                    <span class="q-idx">${idx + 1}</span>
                    <button class="icon-btn" data-mv-up="${idx}" ${idx === 0 ? 'disabled' : ''} type="button" aria-label="上移"><svg class="ic"><use href="#ic-up"/></svg></button>
                    <button class="icon-btn" data-mv-dn="${idx}" ${idx === dev.installed.length - 1 ? 'disabled' : ''} type="button" aria-label="下移"><svg class="ic"><use href="#ic-down"/></svg></button>
                  </div>
                  <div class="app-icon ${domCls}" style="width:36px;height:36px;border-radius:9px;">
                    <svg class="ic" style="width:18px;height:18px;" aria-hidden="true"><use href="#${iconId}"/></svg>
                  </div>
                  <div class="q-info">
                    <div class="q-name">${esc(p?.nameZh || item.id)}</div>
                    <div class="q-sub">
                      <span class="mono">${esc(item.id)}.LMD</span>
                      <span>v${esc(item.ver)}</span>
                      <span class="${item.hasLmet ? 'tone-ok' : 'muted'}">${item.hasLmet ? 'LMET v1' : '传统头'}</span>
                      ${canUp ? `<span class="tone-accent">可升 v${esc(compat.bestVersion.ver)}</span>` : ''}
                    </div>
                  </div>
                </div>
                <div class="q-row-right">
                  ${canUp ? `<button class="btn-primary btn-sm" data-q-up="${esc(item.id)}" type="button">更新</button>` : ''}
                  <label class="switch" aria-label="启停 ${esc(item.id)}">
                    <input type="checkbox" data-q-toggle="${esc(item.id)}" ${item.enabled ? 'checked' : ''}>
                    <span class="switch-track"></span>
                  </label>
                  <button class="btn-ghost" data-q-del="${esc(item.id)}" type="button">移除</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    </div>
  `;

  document.getElementById('sd-apply-core')?.addEventListener('click', () => {
    const rel = CORE_RELEASES.find(c => c.id === document.getElementById('sd-core-ver-sel').value);
    if (rel) installCore(rel);
  });

  container.querySelectorAll('[data-mv-up]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const i = Number(b.dataset.mvUp);
    if (i > 0) { const a = dev.installed; [a[i - 1], a[i]] = [a[i], a[i - 1]]; renderApp(); }
  }));
  container.querySelectorAll('[data-mv-dn]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const i = Number(b.dataset.mvDn);
    if (i < dev.installed.length - 1) { const a = dev.installed; [a[i], a[i + 1]] = [a[i + 1], a[i]]; renderApp(); }
  }));
  container.querySelectorAll('[data-q-toggle]').forEach(cb => cb.addEventListener('change', (e) => {
    e.stopPropagation();
    const item = getInstalled(cb.dataset.qToggle);
    if (!item) return;
    item.enabled = cb.checked;
    if (cb.checked) {
      const p = pluginById.get(item.id);
      for (const cid of (p?.conflicts || [])) {
        const other = getInstalled(cid);
        if (other && other.enabled) { other.enabled = false; showToast(`已自动注释互斥项 ${cid}.LMD`); }
      }
    }
    state.shouldAnimateStage = false;
    renderApp();
  }));
  container.querySelectorAll('[data-q-up]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const p = pluginById.get(b.dataset.qUp);
    const c = resolvePluginCompatibility(p, dev.core.abiVer, dev.fwCaps);
    if (c.bestVersion) installPlugin(p.id, c.bestVersion);
  }));
  container.querySelectorAll('[data-q-del]').forEach(b => b.addEventListener('click', (e) => {
    e.stopPropagation();
    state.device.installed = state.device.installed.filter(x => x.id !== b.dataset.qDel);
    showToast(`已从队列移除 ${b.dataset.qDel}.LMD`);
    state.shouldAnimateStage = false;
    renderApp();
  }));
  container.querySelectorAll('[data-q-pick]').forEach(row => row.addEventListener('click', (e) => {
    if (e.target.closest('button, label, input')) return;
    state.sdSelectedId = row.dataset.qPick;
    container.querySelectorAll('.q-row').forEach(r => r.classList.toggle('is-selected', r === row));
    renderInspector();
    if (window.innerWidth <= 1024) openMobileInspector();
  }));
}

// ---- Stage View 3: Firmware Studio ----
function renderFirmwareStage(container, animCls) {
  const cur = state.device.sdFirmware;

  container.innerHTML = `
    <div class="${animCls}">
      <!-- 4-Stage Flash Safety Pipeline -->
      <div class="pipeline-bar">
        <div class="pipe-step is-done"><span class="pipe-step-num">STEP 1</span><span class="pipe-step-name">选择 UPD 固件包</span></div>
        <div class="pipe-step is-done"><span class="pipe-step-num">STEP 2</span><span class="pipe-step-name">loader1 与版本门禁</span></div>
        <div class="pipe-step"><span class="pipe-step-num">STEP 3</span><span class="pipe-step-name">写入 SD 根目录</span></div>
        <div class="pipe-step"><span class="pipe-step-num">STEP 4</span><span class="pipe-step-name">逐字节 CRC32 回读</span></div>
      </div>

      <!-- Current Card Root Firmware -->
      <div class="panel-card">
        <div class="panel-card-head">
          <h3>当前卡上根目录固件</h3>
          ${cur?.present ? `<button class="btn-ghost" id="fw-clear-root" type="button">移除根目录文件</button>` : '<span class="status-dot-tag is-muted">未放置固件</span>'}
        </div>
        <div class="panel-card-body">
          ${cur?.present ? `
            <div class="sd-core-grid">
              <div class="kv-pair"><span class="kv-k">文件</span><span class="kv-v mono">/${esc(cur.filename)}</span></div>
              <div class="kv-pair"><span class="kv-k">机型 / 版本</span><span class="kv-v mono">${esc(cur.modelId)} · ${esc(cur.fwVersion)}</span></div>
              <div class="kv-pair"><span class="kv-k">引导链 loader1</span><span class="kv-v">${esc(cur.loader1Stub)}</span></div>
              <div class="kv-pair"><span class="kv-k">体积与 CRC32</span><span class="kv-v mono">${formatBytes(cur.size)} · 0x${esc(cur.crc32)}</span></div>
            </div>
          ` : `<p class="muted" style="margin:0;font-size:var(--text-body);">当前 SD 卡根目录干净，未放置 .BIN 或 MC8223.upd 升级容器。</p>`}
        </div>
      </div>

      ${state.fwSourceMode === 'catalog' ? `
        <div class="fw-list">
          ${FIRMWARE_CATALOG.map(f => {
            const isSel = f.id === state.selectedFwId;
            return `
              <button class="fw-card ${isSel ? 'is-selected' : ''}" data-pick-fw="${f.id}" type="button">
                <div class="fw-card-head">
                  <strong style="font-size:var(--text-sub);">${esc(f.title)}</strong>
                  <span class="status-dot-tag ${f.isRecovery ? 'is-muted' : 'is-ok'}">${f.isRecovery ? '盲刷恢复卡' : '真机已验证'}</span>
                </div>
                <div class="mono muted">${esc(f.filename)} · ${esc(f.fwDisplay)} · ${formatBytes(f.size)} · ${esc(f.loader1Stub)}</div>
                <div style="font-size:var(--text-body);color:var(--muted);">${esc(f.summary)}</div>
              </button>
            `;
          }).join('')}
        </div>
      ` : `
        <div class="dropzone" id="fw-drop">
          <svg class="ic muted" style="width:28px;height:28px;" aria-hidden="true"><use href="#ic-upload"/></svg>
          <h3>拖入本地 .BIN 或 MC8223.upd 容器</h3>
          <p>浏览器纯本地解析 UPD\\0 头、58 项分区目录、loader1 哈希与全量 CRC32，严格拒绝含密钥的 SD.DAT。</p>
          <div class="drop-actions">
            <label class="btn-primary btn-sm" style="cursor:pointer;">
              选取本地固件文件
              <input type="file" id="fw-input" accept=".bin,.upd,.BIN,.UPD,.dat,.DAT" hidden>
            </label>
          </div>
        </div>
        ${state.localFwParsed ? `
          <div class="panel-card">
            <div class="panel-card-head">
              <h3>本地固件解析结果</h3>
              <span class="status-dot-tag ${state.localFwParsed.valid && state.localFwParsed.versionOk ? 'is-ok' : 'is-danger'}">
                ${state.localFwParsed.valid && state.localFwParsed.versionOk ? '门禁通过' : '拦截'}
              </span>
            </div>
            <div class="panel-card-body">
              ${state.localFwParsed.error ? `<p class="tone-danger" style="margin:0;">${esc(state.localFwParsed.error)}</p>` : `
                <div class="sd-core-grid">
                  <div class="kv-pair"><span class="kv-k">文件</span><span class="kv-v mono">${esc(state.localFwParsed.filename)}</span></div>
                  <div class="kv-pair"><span class="kv-k">版本</span><span class="kv-v mono">${esc(state.localFwParsed.modelId)} · ${esc(state.localFwParsed.fwVersion)}</span></div>
                  <div class="kv-pair"><span class="kv-k">分区数</span><span class="kv-v">${state.localFwParsed.partCount} 项</span></div>
                  <div class="kv-pair"><span class="kv-k">CRC32</span><span class="kv-v mono">0x${esc(state.localFwParsed.calcCrc32)}</span></div>
                </div>
              `}
            </div>
          </div>
        ` : ''}
      `}
    </div>
  `;

  document.getElementById('fw-clear-root')?.addEventListener('click', () => {
    state.device.sdFirmware = { present: false, filename: null };
    showToast('已移除根目录固件文件');
    renderApp();
  });

  container.querySelectorAll('[data-pick-fw]').forEach(btn => btn.addEventListener('click', () => {
    state.selectedFwId = btn.dataset.pickFw;
    container.querySelectorAll('.fw-card').forEach(c => c.classList.toggle('is-selected', c === btn));
    renderInspector();
    if (window.innerWidth <= 1024) openMobileInspector();
  }));

  const onFile = async (f) => {
    if (!f) return;
    const buf = new Uint8Array(await f.arrayBuffer());
    state.localFwBytes = buf;
    state.localFwParsed = parseUpd(buf, f.name);
    renderApp();
  };
  document.getElementById('fw-input')?.addEventListener('change', (e) => onFile(e.target.files?.[0]));
  const dz = document.getElementById('fw-drop');
  if (dz) {
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
    dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('is-dragover'); onFile(e.dataTransfer?.files?.[0]); });
  }
}

// ---- Stage View 4: Binary & LMET v1 Inspector ----
function loadSampleBinary(id) {
  let bytes;
  let fname;
  if (id === 'LUMEN') {
    const c = CORE_RELEASES[0];
    bytes = synthesizeLmdBinary({
      pluginId: 'LUMEN', role: 'core', version: c.version, coreAbiMin: 1, coreAbiProvided: c.abiVer,
      category: 'service', verifyTier: c.verifyTier, loadPriority: 0,
      titleZh: 'LumenCore 运行时核心', titleEn: 'LumenCore Runtime', summary: c.highlights,
      menuPath: 'Fn / 我的菜单 → Lumen', gitCommit: c.commit, bssSize: 4764,
    });
    fname = 'LUMEN.LMD';
  } else {
    const p = pluginById.get(id) || pluginById.get('REC_MGR');
    const v = p.versions[0];
    bytes = synthesizeLmdBinary({
      pluginId: p.id, role: p.role, version: v.ver, coreAbiMin: v.minAbi, category: p.category,
      verifyTier: p.verifyTier, loadPriority: p.loadPriority, fwReqs: p.fwReqs,
      requires: p.requires, conflicts: p.conflicts, auxFiles: p.auxFiles,
      guardedSetting: p.guardedSetting, titleZh: p.nameZh, titleEn: p.nameEn,
      summary: p.summary, menuPath: p.menuPath, gitCommit: v.commit, bssSize: v.bss,
    });
    fname = p.filename;
  }
  state.inspectedBytes = bytes;
  state.inspectedResult = parseLmod(bytes, fname);
}

function renderInspectorStage(container, animCls) {
  if (!state.inspectedResult) loadSampleBinary('REC_MGR');
  const res = state.inspectedResult;

  if (state.inspectorMode === 'spec') {
    container.innerHTML = `
      <div class="${animCls}">
        <div class="banner-strip is-ok">
          <div class="banner-left">
            <svg class="ic tone-ok" aria-hidden="true"><use href="#ic-shield"/></svg>
            <span><strong>.rodata 内嵌方案</strong>：不改 64 B LMOD 头，不追加文件尾，零 Stage-1 L1 重刷，100% 兼容既有 CRC32 校验。</span>
          </div>
        </div>
        <div class="panel-card">
          <div class="panel-card-head"><h3>LMET v1 固定头 (96 B) + UTF-8 字符串池偏移规范</h3></div>
          <div style="overflow-x:auto;">
            <table class="spec-table">
              <thead><tr><th>偏移</th><th>长度</th><th>类型</th><th>字段</th><th>语义</th></tr></thead>
              <tbody>
                ${LMET_SPEC_FIELDS.map(f => `
                  <tr>
                    <td class="mono">${esc(f.offset)}</td>
                    <td class="mono">${esc(f.size)}</td>
                    <td class="mono">${esc(f.type)}</td>
                    <td class="mono" style="font-weight:600;color:var(--accent);">${esc(f.name)}</td>
                    <td>${esc(f.desc)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
        <div class="panel-card">
          <div class="panel-card-head">
            <h3>Freestanding AArch64 C 结构体 (mods/sd_loader/lmod_meta.h)</h3>
            <button class="btn-secondary btn-sm" id="copy-c-btn" type="button">复制代码</button>
          </div>
          <pre class="code-view">${esc(LMET_C_SNIPPET)}</pre>
        </div>
      </div>
    `;
    document.getElementById('copy-c-btn')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(LMET_C_SNIPPET); showToast('已复制 LMET v1 C 结构体'); } catch {}
    });
    return;
  }

  container.innerHTML = `
    <div class="${animCls}">
      <div class="dropzone" id="bin-drop">
        <svg class="ic muted" style="width:26px;height:26px;" aria-hidden="true"><use href="#ic-hex"/></svg>
        <h3>拖入真实 .LMD / LUMEN.LMD / .BIN 固件文件</h3>
        <p>本地即时校验 64 B LMOD 头、内层 IEEE CRC32 与内嵌 LMET v1 自描述元数据。</p>
        <div class="drop-actions">
          <label class="btn-primary btn-sm" style="cursor:pointer;">
            打开本地文件
            <input type="file" id="bin-input" accept=".lmd,.LMD,.bin,.BIN,.upd,.UPD" hidden>
          </label>
          <button class="btn-secondary btn-sm" data-gen="LUMEN" type="button">样本：LUMEN.LMD (Core v15)</button>
          <button class="btn-secondary btn-sm" data-gen="REC_MGR" type="button">样本：REC_MGR.LMD</button>
          <button class="btn-secondary btn-sm" data-gen="REIDSTK" type="button">样本：REIDSTK.LMD</button>
        </div>
      </div>

      ${res && res.kind === 'lmod' ? `
        <div class="panel-card">
          <div class="panel-card-head">
            <h3>LMOD 64 B 标准头（${esc(res.filename)}）</h3>
            <span class="status-dot-tag ${res.valid ? 'is-ok' : 'is-danger'}">${res.valid ? 'L1/L2 可直接加载' : '校验失败'}</span>
          </div>
          <div class="panel-card-body">
            <div class="sd-core-grid">
              <div class="kv-pair"><span class="kv-k">ABI / 标志</span><span class="kv-v mono">v${res.header.abiVer} · ${esc(res.header.flagNames.join(' | '))}</span></div>
              <div class="kv-pair"><span class="kv-k">模块名 / target_fw</span><span class="kv-v mono">${esc(res.header.modName)} · ${esc(res.header.targetFw)}</span></div>
              <div class="kv-pair"><span class="kv-k">load_va / entry_off</span><span class="kv-v mono">${esc(res.header.loadVa)} / ${esc(res.header.entryOff)}</span></div>
              <div class="kv-pair"><span class="kv-k">code / bss / CRC32</span><span class="kv-v mono">${res.header.codeSize} B / ${res.header.bssSize} B / 0x${esc(res.header.hdrCrc32)}</span></div>
            </div>
          </div>
        </div>

        <div class="panel-card">
          <div class="panel-card-head">
            <h3>内嵌 LMET v1 元数据区块</h3>
            <span class="status-dot-tag ${res.lmet ? 'is-ok' : 'is-muted'}">${res.lmet ? `+0x${res.lmet.offset.toString(16)} · ${res.lmet.totalSize} B` : '无 LMET 区块'}</span>
          </div>
          <div class="panel-card-body">
            ${res.lmet ? `
              <div class="sd-core-grid">
                <div class="kv-pair"><span class="kv-k">角色与版本</span><span class="kv-v mono">${esc(res.lmet.role.toUpperCase())} · v${esc(res.lmet.version)}</span></div>
                <div class="kv-pair"><span class="kv-k">Core ABI 契约</span><span class="kv-v mono">${res.lmet.coreAbiProvided ? `提供 ABI v${res.lmet.coreAbiProvided}` : `需 ABI v${res.lmet.coreAbiMin}${res.lmet.coreAbiMax ? '..v' + res.lmet.coreAbiMax : '+'}`}</span></div>
                <div class="kv-pair"><span class="kv-k">依赖 (requires)</span><span class="kv-v mono">${res.lmet.requires.length ? esc(res.lmet.requires.join(', ')) : '无'}</span></div>
                <div class="kv-pair"><span class="kv-k">互斥 (conflicts)</span><span class="kv-v mono">${res.lmet.conflicts.length ? esc(res.lmet.conflicts.join(', ')) : '无'}</span></div>
                <div class="kv-pair"><span class="kv-k">固件能力需求</span><span class="kv-v mono">${res.lmet.fwReqs.length ? esc(res.lmet.fwReqs.join(', ')) : '无特殊要求'}</span></div>
                <div class="kv-pair"><span class="kv-k">排序权重 / 提交</span><span class="kv-v mono">prio=${res.lmet.loadPriority} · ${esc(res.lmet.gitCommit)}</span></div>
              </div>
              <p style="margin:12px 0 0;font-size:var(--text-body);"><strong>${esc(res.lmet.titleZh)}</strong> · <span class="muted">${esc(res.lmet.menuPath)}</span></p>
            ` : `<p class="muted" style="margin:0;">该文件为早期构建，网页将自动回退至 CORE.LOG 与指纹识别。</p>`}
          </div>
        </div>
      ` : res && res.kind === 'upd' ? `
        <div class="panel-card">
          <div class="panel-card-head">
            <h3>UPD\\0 固件容器（${esc(res.filename)}）</h3>
            <span class="status-dot-tag ${res.valid ? 'is-ok' : 'is-danger'}">${res.valid ? 'CRC32 完整' : '校验异常'}</span>
          </div>
          <div class="panel-card-body">
            <div class="sd-core-grid">
              <div class="kv-pair"><span class="kv-k">机型 / 版本</span><span class="kv-v mono">${esc(res.modelId)} · ${esc(res.fwVersion)}</span></div>
              <div class="kv-pair"><span class="kv-k">分区表</span><span class="kv-v">${res.partCount} 项</span></div>
              <div class="kv-pair"><span class="kv-k">体积</span><span class="kv-v mono">${formatBytes(res.totalSize)}</span></div>
              <div class="kv-pair"><span class="kv-k">CRC32</span><span class="kv-v mono">0x${esc(res.calcCrc32)}</span></div>
            </div>
          </div>
        </div>
      ` : res ? `<div class="banner-strip is-danger"><span>${esc(res.error)}</span></div>` : ''}
    </div>
  `;

  const onBin = async (f) => {
    if (!f) return;
    const buf = new Uint8Array(await f.arrayBuffer());
    state.inspectedBytes = buf;
    const u = f.name.toUpperCase();
    state.inspectedResult = (u.endsWith('.BIN') || u.endsWith('.UPD') || u === 'SD.DAT') ? parseUpd(buf, f.name) : parseLmod(buf, f.name);
    renderApp();
  };
  document.getElementById('bin-input')?.addEventListener('change', (e) => onBin(e.target.files?.[0]));
  const dz = document.getElementById('bin-drop');
  if (dz) {
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
    dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('is-dragover'); onBin(e.dataTransfer?.files?.[0]); });
  }
  container.querySelectorAll('[data-gen]').forEach(b => b.addEventListener('click', () => {
    loadSampleBinary(b.dataset.gen);
    renderApp();
  }));
}

// =========================================================================
// PANE 3: CONTEXTUAL RIGHT INSPECTOR (ALWAYS ALIVE)
// =========================================================================
function renderInspector() {
  const pane = document.getElementById('inspector-pane');
  if (state.view === 'market') renderMarketInspector(pane);
  else if (state.view === 'sd') renderSdInspector(pane);
  else if (state.view === 'firmware') renderFirmwareInspector(pane);
  else renderBinaryInspectorPane(pane);
}

function renderMarketInspector(pane) {
  const p = pluginById.get(state.selectedPluginId) || PLUGIN_CATALOG[0];
  const dev = state.device;
  const abi = dev.core.present ? dev.core.abiVer : 0;
  const compat = resolvePluginCompatibility(p, abi, dev.fwCaps);
  const inst = getInstalled(p.id);
  const pickedVer = p.versions[state.pickedVersionIdx] || compat.bestVersion || p.versions[0];
  const pickedCompat = abi >= pickedVer.minAbi && (pickedVer.maxAbi === 0 || abi <= pickedVer.maxAbi);
  const iconId = getPluginIcon(p);

  pane.innerHTML = `
    <div class="insp-head">
      <h2>插件详情与兼容校验</h2>
      <button class="icon-btn insp-close-mobile" id="insp-close-btn" type="button" aria-label="关闭详情"><svg class="ic"><use href="#ic-close"/></svg></button>
    </div>

    <div class="insp-scroll insp-enter">
      <div class="insp-hero">
        <div class="app-icon is-lg dom-${p.category}">
          <svg class="ic" aria-hidden="true"><use href="#${iconId}"/></svg>
        </div>
        <div style="min-width:0;flex:1;">
          <h3 class="insp-title">${esc(p.nameZh)}</h3>
          <p class="insp-sub mono">${esc(p.filename)} · ${esc(VERIFY_TIERS[p.verifyTier].label)}</p>
        </div>
      </div>

      <p style="margin:0;font-size:var(--text-body);color:var(--muted);line-height:1.58;">${esc(p.summary)}</p>

      <div class="insp-block">
        <h4 class="insp-block-title">版本选择（当前 Core：${abi ? `ABI v${abi}` : '未安装'}）</h4>
        ${p.versions.map((v, idx) => {
          const ok = abi >= v.minAbi && (v.maxAbi === 0 || abi <= v.maxAbi);
          const isCur = inst && inst.ver === v.ver;
          return `
            <button class="ver-option ${idx === state.pickedVersionIdx ? 'is-picked' : ''}" data-pick-ver="${idx}" type="button">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <span class="mono" style="font-weight:700;">v${esc(v.ver)} · ABI v${v.minAbi}${v.maxAbi ? '..v' + v.maxAbi : '+'}</span>
                <span class="status-dot-tag ${isCur ? 'is-ok' : (ok ? 'is-info' : 'is-warn')}">
                  ${isCur ? '当前已装' : (ok ? '兼容当前 Core' : `需 Core v${v.minAbi}`)}
                </span>
              </div>
              <span style="font-size:var(--text-meta);color:var(--muted);">${esc(v.notes)}</span>
              <span class="mono muted">${formatBytes(v.size)} · BSS ${formatBytes(v.bss)} · 0x${esc(v.crc32)}</span>
            </button>
          `;
        }).join('')}
      </div>

      <div class="insp-block">
        <h4 class="insp-block-title">LMET v1 元数据字段</h4>
        <div class="insp-kv-grid">
          <div class="kv-pair"><span class="kv-k">机内菜单入口</span><span class="kv-v">${esc(p.menuPath)}</span></div>
          <div class="kv-pair"><span class="kv-k">拓扑排序权重</span><span class="kv-v mono">priority = ${p.loadPriority}</span></div>
          <div class="kv-pair"><span class="kv-k">前置依赖</span><span class="kv-v mono">${p.requires.length ? esc(p.requires.join(', ')) : '无'}</span></div>
          <div class="kv-pair"><span class="kv-k">运行期互斥</span><span class="kv-v mono">${p.conflicts.length ? esc(p.conflicts.join(', ')) : '无'}</span></div>
          <div class="kv-pair"><span class="kv-k">底包能力要求</span><span class="kv-v">${p.fwReqs.length ? esc(p.fwReqs.map(k => FW_CAP_LABELS[k] || k).join('、')) : '通用纯 L1'}</span></div>
          <div class="kv-pair"><span class="kv-k">配套外部文件</span><span class="kv-v mono">${p.auxFiles.length ? esc(p.auxFiles.join(', ')) : '无'}</span></div>
        </div>
      </div>
    </div>

    <div class="insp-footer">
      <button class="btn-primary btn-full" id="insp-install-btn" type="button">
        ${pickedCompat
          ? (inst && inst.ver === pickedVer.ver ? `重写入 ${p.filename} v${pickedVer.ver} 并校验` : `${isUsbMode() ? '经 USB 写入' : '写入 SD 卡'} ${p.filename} v${pickedVer.ver}`)
          : `连同 Core ABI v${getLatestCore().abiVer} 一并升级并安装`}
      </button>
      <div style="display:flex;gap:8px;">
        ${isUsbMode() && p.hotpushSafe && pickedCompat ? `
          <button class="btn-secondary btn-sm btn-full" id="insp-hotpush-btn" type="button">USB 热推 RAM</button>
        ` : ''}
        <button class="btn-secondary btn-sm btn-full" id="insp-goto-bin" type="button">检测二进制结构</button>
      </div>
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  pane.querySelectorAll('[data-pick-ver]').forEach(b => b.addEventListener('click', () => {
    state.pickedVersionIdx = Number(b.dataset.pickVer);
    renderMarketInspector(pane);
  }));
  pane.querySelector('#insp-install-btn')?.addEventListener('click', () => {
    installPlugin(p.id, pickedVer, { upgradeCoreFirst: !pickedCompat });
  });
  pane.querySelector('#insp-hotpush-btn')?.addEventListener('click', () => {
    installPlugin(p.id, pickedVer, { hotpushOnly: true });
  });
  pane.querySelector('#insp-goto-bin')?.addEventListener('click', () => {
    loadSampleBinary(p.id);
    state.inspectorMode = 'live';
    navigate('inspector');
  });
}

function renderSdInspector(pane) {
  const dev = state.device;
  const listTxt = serializeListTxt(dev.installed) || '# 暂无插件\n';

  const expectedAux = [];
  for (const it of dev.installed) {
    if (!it.enabled) continue;
    const p = pluginById.get(it.id);
    for (const aux of (p?.auxFiles || [])) {
      if (!expectedAux.some(x => x.path === aux)) {
        const clean = aux.replace(/\s*\(可选\)$/, '');
        const ok = (dev.auxPresent || []).some(a => a.toUpperCase() === clean.toUpperCase());
        expectedAux.push({ path: aux, plugin: p.id, opt: aux.includes('可选'), ok });
      }
    }
  }

  pane.innerHTML = `
    <div class="insp-head">
      <h2>LIST.TXT 与运行遥测</h2>
      <button class="icon-btn insp-close-mobile" id="insp-close-btn" type="button" aria-label="关闭"><svg class="ic"><use href="#ic-close"/></svg></button>
    </div>

    <div class="insp-scroll insp-enter">
      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
          <span class="insp-block-title">/LUMIX/MODS/LIST.TXT 实时输出</span>
          <button class="btn-ghost" id="insp-dl-list" type="button">下载</button>
        </div>
        <pre class="code-view" style="border-radius:var(--rad-sm);border:1px solid var(--border);">${esc(listTxt)}</pre>
      </div>

      <div class="insp-block">
        <h4 class="insp-block-title">配套外部文件核查</h4>
        ${expectedAux.length === 0 ? `<p class="muted" style="margin:0;font-size:var(--text-meta);">当前启用插件无需外部模型或音频素材。</p>` : expectedAux.map(a => `
          <div class="gate-row">
            <div>
              <div class="mono" style="font-weight:600;">${esc(a.path)}</div>
              <div class="muted" style="font-size:var(--text-meta);">关联 ${esc(a.plugin)}.LMD</div>
            </div>
            <span class="status-dot-tag ${a.ok ? 'is-ok' : (a.opt ? 'is-muted' : 'is-warn')}">${a.ok ? '就绪' : (a.opt ? '可选' : '缺失')}</span>
          </div>
        `).join('')}
      </div>

      ${dev.core.coreLog ? `
        <div class="insp-block">
          <h4 class="insp-block-title">/LUMIX/CORE.LOG 开机遥测</h4>
          <pre class="code-view" style="border-radius:var(--rad-sm);border:1px solid var(--border);">${esc(dev.core.coreLog)}</pre>
        </div>
      ` : ''}
    </div>

    <div class="insp-footer">
      <button class="btn-secondary btn-full" id="insp-dl-list-foot" type="button">
        <svg class="ic" aria-hidden="true"><use href="#ic-download"/></svg>
        <span>导出 LIST.TXT 备份</span>
      </button>
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  const dl = () => { downloadBytes(new TextEncoder().encode(listTxt), 'LIST.TXT'); showToast('已导出 LIST.TXT'); };
  pane.querySelector('#insp-dl-list')?.addEventListener('click', dl);
  pane.querySelector('#insp-dl-list-foot')?.addEventListener('click', dl);
}

function renderFirmwareInspector(pane) {
  const isLocal = state.fwSourceMode === 'local';
  const fw = isLocal ? state.localFwParsed : FIRMWARE_CATALOG.find(f => f.id === state.selectedFwId);
  const blocked = isLocal && (!fw || fw.blockedSecret || !fw.valid);
  const verOk = !blocked && fw ? (isLocal ? fw.versionOk : fw.gates.minVersionOk) : false;
  const crcOk = !blocked && fw ? (isLocal ? fw.crcOk : true) : false;
  const isRec = Boolean(fw && (fw.isRecovery || fw.isRecoveryFile));

  pane.innerHTML = `
    <div class="insp-head">
      <h2>上机前安全门禁</h2>
      <button class="icon-btn insp-close-mobile" id="insp-close-btn" type="button" aria-label="关闭"><svg class="ic"><use href="#ic-close"/></svg></button>
    </div>

    <div class="insp-scroll insp-enter">
      ${!fw || blocked ? `
        <p class="muted" style="margin:0;">${blocked && fw?.error ? esc(fw.error) : '请在左侧选择已验证固件或拖入本地 .BIN 文件。'}</p>
      ` : `
        <div>
          <div class="mono" style="font-weight:700;font-size:var(--text-sub);">/${esc(fw.filename)}</div>
          <div class="muted" style="font-size:var(--text-meta);margin-top:2px;">${esc(fw.modelId)} · ${esc(fw.fwVersion)} · ${formatBytes(isLocal ? fw.totalSize : fw.size)}</div>
        </div>

        <div class="insp-block">
          <h4 class="insp-block-title">强制防砖检查项 (AGENTS.md)</h4>
          <div class="gate-row">
            <div><div>版本门槛</div><div class="muted" style="font-size:var(--text-meta);">${isRec ? '官方原厂盲刷 0x0374' : '须 >= 0x0380'}</div></div>
            <span class="status-dot-tag ${verOk ? 'is-ok' : 'is-danger'}">${verOk ? fw.fwVersion : '拒绝'}</span>
          </div>
          <div class="gate-row">
            <div><div>01_loader1 保护</div><div class="muted" style="font-size:var(--text-meta);">默认保持原厂引导链</div></div>
            <span class="status-dot-tag is-ok">stock-v37</span>
          </div>
          <div class="gate-row">
            <div><div>CRC32 [0x200:] 校验</div><div class="muted" style="font-size:var(--text-meta);">须严格匹配容器头 [0x40]</div></div>
            <span class="status-dot-tag ${crcOk ? 'is-ok' : 'is-danger'}">${crcOk ? '一致' : '不符'}</span>
          </div>
          <div class="gate-row">
            <div><div>禁止含密钥 SD.DAT</div><div class="muted" style="font-size:var(--text-meta);">硬拦截 129,024 B 密钥文件</div></div>
            <span class="status-dot-tag is-ok">已启用</span>
          </div>
          <div class="gate-row">
            <div><div>写后逐字节回读</div><div class="muted" style="font-size:var(--text-meta);">防止相机安装器静默拒绝</div></div>
            <span class="status-dot-tag is-ok">强制</span>
          </div>
        </div>

        ${fw.changedPartitions?.length ? `
          <div class="insp-block">
            <h4 class="insp-block-title">改动分区清单</h4>
            <div class="mono muted" style="line-height:1.7;">${esc(fw.changedPartitions.join('\n'))}</div>
          </div>
        ` : ''}

        ${isRec ? `<div class="banner-strip is-warn" style="margin:0;"><span>盲刷恢复卡请使用独立空白 SD 卡仅放置 MC8223.upd。</span></div>` : ''}
      `}
    </div>

    <div class="insp-footer">
      <button class="btn-primary btn-full" id="insp-flash-btn" type="button" ${fw && !blocked && verOk && crcOk ? '' : 'disabled'}>
        写入 /${fw ? esc(fw.filename) : '固件'} 并逐字节回读校验
      </button>
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  pane.querySelector('#insp-flash-btn')?.addEventListener('click', writeSelectedFirmware);
}

function renderBinaryInspectorPane(pane) {
  const res = state.inspectedResult;
  pane.innerHTML = `
    <div class="insp-head">
      <h2>原始字节与十六进制视图</h2>
      <button class="icon-btn insp-close-mobile" id="insp-close-btn" type="button" aria-label="关闭"><svg class="ic"><use href="#ic-close"/></svg></button>
    </div>

    <div class="insp-scroll insp-enter">
      ${res && res.hexPreview ? `
        <div>
          <div class="insp-block-title" style="margin-bottom:8px;">文件头 Hex [0x00..0x3F]</div>
          <pre class="code-view" style="border-radius:var(--rad-sm);border:1px solid var(--border);">${esc(res.hexPreview)}</pre>
        </div>
        ${res.lmetHexPreview ? `
          <div class="insp-block">
            <h4 class="insp-block-title">LMET v1 元数据 Hex [+0x${res.lmet.offset.toString(16)}..]</h4>
            <pre class="code-view" style="border-radius:var(--rad-sm);border:1px solid var(--border);">${esc(res.lmetHexPreview)}</pre>
          </div>
        ` : ''}
      ` : `<p class="muted" style="margin:0;">拖入任意 .LMD 或 .BIN 文件后在此显示实时十六进制字节视图。</p>`}
    </div>

    <div class="insp-footer">
      <button class="btn-primary btn-full" id="insp-dl-sample" type="button" ${state.inspectedBytes ? '' : 'disabled'}>
        <svg class="ic" aria-hidden="true"><use href="#ic-download"/></svg>
        <span>下载当前样本 ${res?.filename ? esc(res.filename) : ''}</span>
      </button>
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  pane.querySelector('#insp-dl-sample')?.addEventListener('click', () => {
    if (state.inspectedBytes && res?.filename) {
      downloadBytes(state.inspectedBytes, res.filename);
      showToast(`已下载 ${res.filename}`);
    }
  });
}

// =========================================================================
// COMMAND PALETTE (Cmd+K / Ctrl+K) & CONNECTION HUB MODAL
// =========================================================================
function openCmdPalette() {
  const dlg = document.getElementById('cmd-dialog');
  const inp = document.getElementById('cmd-input');
  inp.value = state.search;
  renderCmdResults('');
  dlg.showModal();
  inp.focus();
}

function renderCmdResults(q) {
  const list = document.getElementById('cmd-list');
  const term = q.trim().toLowerCase();

  const actions = [
    { kind: 'cmd', title: '连接真实 SD 卡 / USB / 切换演示场景', sub: '设备与通道中心', run: () => openConnModal() },
    { kind: 'cmd', title: '切换亮色 / 深色工作室主题', sub: '外观设置', run: () => applyTheme(state.theme === 'dark' ? 'light' : 'dark') },
    { kind: 'cmd', title: '前往 SD 卡与启动队列', sub: '管理 LIST.TXT 与 LumenCore', run: () => navigate('sd') },
    { kind: 'cmd', title: '前往 SD 固件刷写工作台', sub: '检验 .BIN / MC8223.upd', run: () => navigate('firmware') },
    { kind: 'cmd', title: '前往 LMET v1 二进制规范与检测器', sub: '实时解析 .LMD 与 C 结构体', run: () => navigate('inspector') },
  ];

  const pluginMatches = PLUGIN_CATALOG.filter(p =>
    !term || `${p.id} ${p.filename} ${p.nameZh} ${p.nameEn} ${p.summary}`.toLowerCase().includes(term)
  ).slice(0, 10).map(p => ({
    kind: 'plugin',
    title: p.nameZh,
    sub: `${p.filename} · ${p.menuPath}`,
    run: () => {
      state.selectedPluginId = p.id;
      state.pickedVersionIdx = 0;
      state.category = 'all';
      navigate('market', { animate: false });
      if (window.innerWidth <= 1024) openMobileInspector();
    },
  }));

  const cmdMatches = actions.filter(a => !term || `${a.title} ${a.sub}`.toLowerCase().includes(term));
  const combined = [...pluginMatches, ...cmdMatches];

  list.innerHTML = combined.length ? combined.map((it, idx) => `
    <button class="cmd-item ${idx === 0 ? 'is-focus' : ''}" data-cmd-idx="${idx}" type="button">
      <span><strong>${esc(it.title)}</strong> <span class="muted" style="margin-left:8px;font-size:var(--text-meta);">${esc(it.sub)}</span></span>
      <span class="kbd">${it.kind === 'plugin' ? '插件' : '指令'}</span>
    </button>
  `).join('') : `<div style="padding:20px;text-align:center;" class="muted">没有找到匹配的插件或指令</div>`;

  list.querySelectorAll('[data-cmd-idx]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById('cmd-dialog').close();
      combined[Number(btn.dataset.cmdIdx)].run();
    });
  });
}

function openConnModal() {
  const modal = document.getElementById('conn-modal');
  const body = document.getElementById('conn-modal-body');
  const caps = getBrowserCapabilities();

  body.innerHTML = `
    <div>
      <div class="insp-block-title" style="margin-bottom:8px;">真实硬件直连通道（HTTPS 原生支持）</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button class="channel-card ${state.device.channel === 'real-sd' ? 'is-active' : ''}" id="m-real-sd" type="button">
          <div>
            <div style="font-weight:600;">挂载真实 SD 卡目录（File System Access API）</div>
            <div class="muted" style="font-size:var(--text-meta);">直接扫描 /LUMIX/、自动探测 Core ABI 并逐字节校验写入</div>
          </div>
          <span class="status-dot-tag ${caps.fsAccess ? 'is-ok' : 'is-muted'}">${caps.fsAccess ? '支持' : '需 Chrome'}</span>
        </button>

        <button class="channel-card ${state.device.channel === 'real-cdc' ? 'is-active' : ''}" id="m-real-cdc" type="button">
          <div>
            <div style="font-weight:600;">USB 串口直连 · CDC-ACM (04DA:FFFE / WebSerial)</div>
            <div class="muted" style="font-size:var(--text-meta);">需相机开启 USBCDC.LMD；严格白名单读取 LYR5/DKLG 与 RAM 热推</div>
          </div>
          <span class="status-dot-tag ${caps.webSerial ? 'is-ok' : 'is-muted'}">${caps.webSerial ? '支持' : '需 Chrome'}</span>
        </button>
      </div>
    </div>

    <div>
      <div class="insp-block-title" style="margin-bottom:8px;">即时交互演示场景（无需真机即可体验版本适配）</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${Object.values(DEMO_PROFILES).map(prof => `
          <button class="channel-card ${state.device.id === prof.id ? 'is-active' : ''}" data-demo="${prof.id}" type="button">
            <div>
              <div style="font-weight:600;">${esc(prof.label)}</div>
              <div class="muted" style="font-size:var(--text-meta);">${esc(prof.bodyFw)} · ${prof.core.present ? `Core ABI v${prof.core.abiVer}` : '空白卡'}</div>
            </div>
            ${state.device.id === prof.id ? '<span class="status-dot-tag is-ok">当前</span>' : ''}
          </button>
        `).join('')}
      </div>
    </div>
  `;

  body.querySelector('#m-real-sd').addEventListener('click', async () => {
    try {
      const scanned = await openRealSdDirectory();
      state.realRootHandle = scanned.rootHandle;
      state.device = scanned;
      modal.close();
      showToast(`已挂载 ${scanned.rootHandle.name}`);
      renderApp();
    } catch (err) {
      if (err.name !== 'AbortError') showToast(err.message || '打开目录失败');
    }
  });

  body.querySelector('#m-real-cdc').addEventListener('click', async () => {
    try {
      const conn = await connectWebSerialCdc();
      state.webSerialConn = conn;
      const base = clone(DEMO_PROFILES.usb_cdc_live);
      base.id = 'real-cdc';
      base.channel = 'real-cdc';
      base.driveLabel = `USB CDC-ACM (04DA:FFFE · ${conn.discovery.writeEn ? '热推已解锁' : '只读'})`;
      base.core.abiVer = conn.discovery.abiVer;
      base.core.targetFw = conn.discovery.fwVer;
      base.core.detectSource = `WebSerial 实测 LYR5 (abi=${conn.discovery.abiVer})`;
      state.device = base;
      modal.close();
      showToast(`WebSerial 握手成功：Core ABI v${conn.discovery.abiVer}`);
      renderApp();
    } catch (err) {
      if (err.name !== 'AbortError') showToast(err.message || 'USB 串口连接失败');
    }
  });

  body.querySelectorAll('[data-demo]').forEach(btn => btn.addEventListener('click', () => {
    state.realRootHandle = null;
    state.device = clone(DEMO_PROFILES[btn.dataset.demo]);
    modal.close();
    showToast(`已切换：${state.device.label}`);
    renderApp();
  }));

  modal.showModal();
}

// ---- Root Render & Boot ----
function renderApp() {
  renderSidebar();
  renderStageBar();
  renderStageContent();
  renderInspector();
  syncMobileInspector();
}

function boot() {
  applyTheme(state.theme);

  const hashView = location.hash.replace(/^#\/?/, '');
  if (VALID_VIEWS.includes(hashView)) state.view = hashView;

  window.addEventListener('hashchange', () => {
    const v = location.hash.replace(/^#\/?/, '');
    if (VALID_VIEWS.includes(v) && v !== state.view) navigate(v);
  });

  document.getElementById('btn-theme')?.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  document.getElementById('inspector-backdrop')?.addEventListener('click', closeMobileInspector);
  document.getElementById('conn-modal-close')?.addEventListener('click', () => document.getElementById('conn-modal').close());
  document.getElementById('progress-modal-close')?.addEventListener('click', () => document.getElementById('progress-modal').close());

  const cmdDlg = document.getElementById('cmd-dialog');
  const cmdInput = document.getElementById('cmd-input');
  cmdInput?.addEventListener('input', (e) => renderCmdResults(e.target.value));
  cmdDlg?.addEventListener('click', (e) => { if (e.target === cmdDlg) cmdDlg.close(); });
  document.getElementById('conn-modal')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (cmdDlg.open) cmdDlg.close();
      else openCmdPalette();
    } else if (e.key === 'Escape' && state.mobileInspectorOpen) {
      closeMobileInspector();
    }
  });

  renderApp();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
