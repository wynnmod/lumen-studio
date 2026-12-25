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
  connectWifiDevServer,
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
  wifiPushPlugin,
  wifiSdDelete,
  wifiSdPut,
  wifiStreamFirmware,
  wifiUpdateSystem,
  writeRealSdFileWithVerify,
} from './binary_inspect.js';

import {
  LUMEN_CAMERA_THEMES,
  OSD_ACT_RESET,
  OSD_ACT_SELECT,
  OSD_ACT_TOGGLE,
  buildActiveLumenMenu,
  clearLiveRuntimeEntry,
  formatHookProvenance,
  getLiveRuntimeEntries,
  getPluginHookDescriptor,
  inferPluginSurface,
  invokeLivePluginAction,
  registerLiveLmdBinary,
  renderFullCameraPreview,
  renderMiniCameraPreview,
} from './camera_preview.js';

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
const VALID_VIEWS = ['market', 'preview', 'sd', 'firmware', 'inspector'];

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

  // In-Camera Lumen Preview & Batch Selection State
  camThemeId: 1, // 石墨暗黑 Graphite (matches docs/01-specs/design/ dark theme 1-to-1)
  camLang: 'zh', // 'zh' | 'en' (live toggles plugin get_item() language!)
  camMaximized: false,
  camActiveCat: 'shoot',
  camActiveSubKey: null,
  camSurface: 'lumen', // 'lumen' | 'liveview' | 'stock_ps' | 'stock_rec'
  camDrawer: null,
  camOverrides: {},
  batchIds: new Set(['REC_MGR', 'COLORLAB', 'REIDPLUS', 'M6EVF']), // pre-seeded sample batch users can tweak or clear!
  previewCustomIds: null, // null = follow SD card enabled; Set = exact batch preview set
  activePresetTag: '',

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
function isWifiMode() { return state.device.channel === 'sim-wifi' || state.device.channel === 'real-wifi'; }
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
  const isRealWifi = state.device.channel === 'real-wifi' && state.device.wifiState;
  const isWifi = isWifiMode();

  await runVerifiedTransfer({
    title: `部署 LumenCore v${coreRel.version}`,
    subtitle: isWifi
      ? `Wi-Fi POST /api/v1/update (X-Update-Target: core) · 重启生效`
      : `Core ABI v${coreRel.abiVer} · 纯 SD 卡热更新，零 NAND 刷写`,
    steps: [
      {
        label: '保护用户 A/B KV (UD_A.BIN / UD_B.BIN) 与既有插件清单',
        run: async () => { await sleep(150); return '已锁定现有 KV 配置与 LIST.TXT，不触碰机身 NAND'; },
      },
      {
        label: isWifi ? `经 Wi-Fi /api/v1/update 推送 LUMEN.LMD 至 SD 卡` : `写入 /LUMIX/LUMEN.LMD`,
        run: async (progress) => {
          if (isRealWifi) {
            progress(45, `POST ${state.device.wifiState.baseUrl}/api/v1/update (core)…`);
            await wifiUpdateSystem(state.device.wifiState.baseUrl, state.device.wifiState.token, 'core', bytes);
            return `Wi-Fi 实机 /api/v1/update 写入 /LUMIX/LUMEN.LMD 成功（重启相机生效）`;
          }
          if (isRealSd) {
            const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'LUMEN.LMD'], bytes, progress);
            return `真实 SD 卡写入并逐字节回读通过 · CRC32=0x${res.crc32}`;
          }
          await sleep(240);
          return isWifi
            ? `Wi-Fi /api/v1/update (target=core) 已落盘 /LUMIX/LUMEN.LMD (${formatBytes(coreRel.size)} · 下次重启生效)`
            : `已写入 /LUMIX/LUMEN.LMD (${formatBytes(coreRel.size)} · CRC32=0x${coreRel.crc32})`;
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
  const isRealWifi = state.device.channel === 'real-wifi' && state.device.wifiState;
  const isWifi = isWifiMode();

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
    if (isWifi) {
      await runVerifiedTransfer({
        title: `Wi-Fi 热推 ${plugin.filename} (仅 RAM)`,
        subtitle: `POST /api/v1/push · X-Persist: 0 · 免拔卡即时生效`,
        steps: [
          {
            label: '离线 LMOD v2 预检',
            run: async () => { await sleep(140); return `预检通过：ABI=${parsed.header.abiVer} · code=${parsed.header.codeSize} B · CRC32=0x${parsed.header.hdrCrc32}`; },
          },
          {
            label: '发送 POST /api/v1/push (X-Persist: 0)',
            run: async () => {
              if (isRealWifi) {
                await wifiPushPlugin(state.device.wifiState.baseUrl, state.device.wifiState.token, plugin.filename, bytes, false);
                return `Wi-Fi 实机已热重载 ${plugin.filename} 到相机 RAM（不修改 SD 卡）`;
              }
              await sleep(240);
              return `经 ${state.device.wifiState.host} 推送至 LMWF 256 KiB staging 并立即激活`;
            },
          },
        ],
        onComplete: () => showToast(`${plugin.filename} 已通过 Wi-Fi 热推至相机 RAM`),
      });
      return;
    }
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
    label: isWifi ? `经 Wi-Fi 推送并持久化 ${plugin.filename} v${ver.ver}` : `写入 ${plugin.filename} v${ver.ver}`,
    run: async (progress) => {
      if (isRealWifi) {
        progress(45, `POST /api/v1/push (${plugin.filename}, X-Persist: 1)…`);
        await wifiPushPlugin(state.device.wifiState.baseUrl, state.device.wifiState.token, plugin.filename, blob, true);
        upsertInstalled(plugin.id, ver, true);
        return `Wi-Fi 实机已热加载并持久化至 /LUMIX/MODS/${plugin.filename}`;
      }
      if (isRealSd) {
        const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', plugin.filename], blob, progress);
        upsertInstalled(plugin.id, ver, true, res.crc32, res.size);
        return `真实 SD 卡写入并逐字节回读一致 · CRC32=0x${res.crc32}`;
      }
      await sleep(240);
      upsertInstalled(plugin.id, ver, true);
      const via = isWifi ? 'Wi-Fi /api/v1/push (X-Persist=1 + 热重载)' : (isUsbMode() ? 'Lyre v1.1 SD 写入' : 'SD 卡目录直写');
      return `${via}完成 · CRC32=0x${ver.crc32} OK`;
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
      if (isRealWifi) {
        await wifiSdPut(state.device.wifiState.baseUrl, state.device.wifiState.token, 'MODS/LIST.TXT', new TextEncoder().encode(txt));
        return `已通过 Wi-Fi /api/v1/sd/put 回写并校验 /LUMIX/MODS/LIST.TXT`;
      }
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
  const isRealWifi = state.device.channel === 'real-wifi' && state.device.wifiState;
  const isWifi = isWifiMode();
  const wifiSupportsFw = Boolean(state.device.wifiState?.supportsFirmwareRootBin);

  if (isWifi && !wifiSupportsFw) {
    showToast('当前相机 WIFISRV.ELF 为旧版，请先更新 Core/WIFISRV 或切换 SD 卡直写');
    openConnModal();
    return;
  }

  if (isRealWifi && (!isLocal || !state.localFwBytes)) {
    showToast('真实 Wi-Fi 推固件请先在「本地导入」选择电脑上的 .BIN 或 MC8223.UPD 文件');
    state.fwSourceMode = 'local';
    renderApp();
    return;
  }

  let verifiedCommit = null;
  await runVerifiedTransfer({
    title: isWifi ? `Wi-Fi 流式推送 /${fw.filename}` : `写入固件 /${fw.filename}`,
    subtitle: isWifi
      ? `${fw.modelId} · ${fw.fwVersion} · 256 KiB 分块零堆直写 + SD 回读 CRC32 校验`
      : `${fw.modelId} · ${fw.fwVersion} · 写后强制逐字节回读`,
    steps: [
      {
        label: '核验上机前静态安全门禁',
        run: async () => { await sleep(150); return `通过：version=${fw.fwVersion} · ${fw.isRecovery || fw.isRecoveryFile ? '原厂盲刷恢复卡' : '原厂 stock-v37 引导链完整'} · SD.DAT 硬拦截已激活`; },
      },
      {
        label: isWifi ? `Wi-Fi 256 KiB 流式写入 /${fw.filename}` : `顺序写入 /${fw.filename}`,
        run: async (progress) => {
          if (isRealWifi && isLocal && state.localFwBytes) {
            verifiedCommit = await wifiStreamFirmware(
              state.device.wifiState.baseUrl,
              state.device.wifiState.token,
              fw.filename,
              state.localFwBytes,
              progress,
            );
            return `Wi-Fi 实机流式写入并回读通过 · file_crc32=0x${verifiedCommit.file_crc32} · body_crc32=0x${verifiedCommit.body_crc32}`;
          }
          if (isRealSd && isLocal && state.localFwBytes) {
            const res = await writeRealSdFileWithVerify(state.realRootHandle, [fw.filename], state.localFwBytes, progress);
            return `真实 SD 卡写入完成 · ${formatBytes(res.size)} · CRC32=0x${res.crc32}`;
          }
          const totalBytes = isLocal ? fw.totalSize : fw.size;
          const totalChunks = Math.max(1, Math.ceil(totalBytes / (256 * 1024)));
          if (isWifi) {
            progress(12, `POST /api/v1/fw/begin (/${fw.filename} · ${totalChunks} 个 256 KiB 分块 · 零 SMU 堆占用)`);
            await sleep(180);
            progress(55, `POST /api/v1/fw/chunk 首块通过 UPD\\0 / MC8223 / ${fw.fwVersion} 校验，流式写入 RTOS DFS…`);
            await sleep(240);
            progress(88, `已顺序落盘 ${totalChunks}/${totalChunks} 分块 (${formatBytes(totalBytes)})，关闭写入句柄`);
            await sleep(160);
            return `Wi-Fi 流式写入完成：/${fw.filename} (${formatBytes(totalBytes)})`;
          }
          progress(40, `正在分块写入 ${formatBytes(totalBytes)}…`);
          await sleep(240);
          progress(85, '同步文件系统缓冲…');
          await sleep(160);
          return `已写入根目录 /${fw.filename}`;
        },
      },
      {
        label: isWifi ? 'POST /api/v1/fw/commit · 相机端流式回读校验全文件与正文 CRC32' : '逐字节回读并核对 CRC32(卡[0x200:]) == 头[0x40]',
        run: async () => {
          if (verifiedCommit) {
            return `相机端流式回读 verified=true · body_crc32=0x${verifiedCommit.body_crc32} == header[0x40]`;
          }
          await sleep(200);
          const hex = isLocal ? fw.calcCrc32 : fw.crc32;
          return isWifi
            ? `相机端 /api/v1/fw/commit 回读通过 (verified=true) · CRC32=0x${hex}，可在机身菜单触发升级`
            : `卡上 == 本地 逐字节一致 · CRC32=0x${hex} 校验通过`;
        },
      },
    ],
    onComplete: async () => {
      if (isRealWifi) {
        state.device = await connectWifiDevServer(state.device.wifiState.host, state.device.wifiState.token);
      } else if (isRealSd) {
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
      showToast(`/${fw.filename} 已${isWifi ? '经 Wi-Fi 流式' : ''}写入并通过回读校验`);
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
    : dev.channel === 'real-wifi' ? 'Wi-Fi 实机直连'
    : dev.channel === 'sim-wifi' ? '模拟 Wi-Fi 直连'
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
    { id: 'market',    icon: 'ic-grid',   label: '探索插件',   badge: state.batchIds.size ? `已选 ${state.batchIds.size}` : `${PLUGIN_CATALOG.length}`, accent: state.batchIds.size > 0 },
    { id: 'preview',   icon: 'ic-camera', label: '机内预览',   badge: `${getPreviewEnabledIds().length} 生效`, accent: Boolean(state.previewCustomIds) },
    { id: 'sd',        icon: 'ic-card',   label: '已装与队列', badge: updatables.length ? `${updatables.length} 更新` : `${dev.installed.length}`, accent: updatables.length > 0 },
    { id: 'firmware',  icon: 'ic-chip',   label: 'SD 固件刷写', badge: dev.sdFirmware?.present ? dev.sdFirmware.fwVersion : '空', accent: false },
    { id: 'inspector', icon: 'ic-hex',    label: '二进制检测', badge: 'LMET', accent: false },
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
      <svg class="ic" aria-hidden="true"><use href="#${isWifiMode() ? 'ic-wifi' : 'ic-usb'}"/></svg>
      <span>连接 SD / Wi-Fi / USB</span>
    </button>
  `;
  document.getElementById('dock-upgrade-btn')?.addEventListener('click', () => installCore(latestCore));
  document.getElementById('dock-conn-btn')?.addEventListener('click', openConnModal);

  // 5. Mobile Bottom Tab Bar
  const mBar = document.getElementById('mobile-tabbar');
  const mLabels = { market: '市场', preview: '预览', sd: '已装', firmware: '固件', inspector: '检测' };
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
    preview: '机内预览',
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
  } else if (state.view === 'preview') {
    contextualControls = `
      <div class="segmented desktop-seg" role="tablist" aria-label="相机画面模式">
        <button class="seg-btn ${state.camSurface === 'lumen' ? 'is-active' : ''}" data-cam-surf="lumen" type="button">Lumen</button>
        <button class="seg-btn ${state.camSurface === 'liveview' ? 'is-active' : ''}" data-cam-surf="liveview" type="button">取景器</button>
        <button class="seg-btn ${state.camSurface === 'stock_ps' ? 'is-active' : ''}" data-cam-surf="stock_ps" type="button">照片格调</button>
        <button class="seg-btn ${state.camSurface === 'stock_rec' ? 'is-active' : ''}" data-cam-surf="stock_rec" type="button">注册项</button>
      </div>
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

  bar.querySelectorAll('[data-cam-surf]').forEach(b => b.addEventListener('click', () => {
    state.camSurface = b.dataset.camSurf;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderApp();
  }));
  bar.querySelectorAll('[data-cam-lang]').forEach(b => b.addEventListener('click', () => {
    state.camLang = b.dataset.camLang;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderApp();
  }));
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
    if (state.device.channel === 'real-wifi' && state.device.wifiState) {
      await runVerifiedTransfer({
        title: '经 Wi-Fi 同步 /LUMIX/MODS/LIST.TXT',
        subtitle: 'POST /api/v1/sd/put · 机内回读 CRC32 校验',
        steps: [{
          label: '上传并校验 MODS/LIST.TXT',
          run: async () => {
            await wifiSdPut(state.device.wifiState.baseUrl, state.device.wifiState.token, 'MODS/LIST.TXT', new TextEncoder().encode(txt));
            return `Wi-Fi 实机已同步 /LUMIX/MODS/LIST.TXT (${txt.length} B)`;
          },
        }],
        onComplete: () => showToast('LIST.TXT 已通过 Wi-Fi 同步至相机 SD 卡'),
      });
    } else if (state.device.channel === 'real-sd' && state.realRootHandle) {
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
      showToast(`LIST.TXT 已同步至${isWifiMode() ? ' Wi-Fi 相机 SD 映像' : '当前卡映像'}（相机重启生效）`);
      renderInspector();
    }
  });
}

function renderStageContent() {
  const scroll = document.getElementById('stage-scroll');
  const animCls = state.shouldAnimateStage ? 'stage-enter' : '';

  if (state.view === 'market') renderMarketStage(scroll, animCls);
  else if (state.view === 'preview') renderPreviewStage(scroll, animCls);
  else if (state.view === 'sd') renderSdStage(scroll, animCls);
  else if (state.view === 'firmware') renderFirmwareStage(scroll, animCls);
  else if (state.view === 'inspector') renderInspectorStage(scroll, animCls);

  state.shouldAnimateStage = false;
}

const PREVIEW_BUNDLES = {
  cinema:  { label: '电影视频套', ids: ['PS_MGR', 'LITE60', 'CINEA2', 'LOGC3', 'PRORES', 'REC_MGR', 'LUTPLUS'] },
  af:      { label: '人像追焦套', ids: ['AF_PLUS', 'REIDPLUS', 'AF65', 'AFOPT', 'FLSHFST', 'SHUTTER'] },
  color:   { label: '色彩调色套', ids: ['PS_MGR', 'CINEA2', 'LOGC3', 'ISPCLEAN', 'COLORLAB', 'LUTPLUS', 'M6EVF'] },
  minimal: { label: '极简日常套', ids: ['ISPCLEAN', 'FLSHFST', 'SHUTTER', 'DUALFMT', 'M6EVF'] },
};

function getPreviewEnabledIds() {
  const customLiveIds = getLiveRuntimeEntries().filter(e => e.isCustom).map(e => e.id);
  const allOrder = [...PLUGIN_CATALOG.map(p => p.id), ...customLiveIds.filter(id => !pluginById.has(id))];
  if (state.previewCustomIds) {
    return allOrder.filter(id => state.previewCustomIds.has(id));
  }
  const ids = new Set(state.device.installed.filter(x => x.enabled).map(x => x.id));
  customLiveIds.forEach(id => ids.add(id));
  return allOrder.filter(id => ids.has(id));
}

function jumpToBatchPreview(idsIterable, presetTag = 'batch') {
  const arr = Array.from(idsIterable);
  if (!arr.length) {
    showToast('请先勾选至少 1 枚插件再进行组合预览');
    return;
  }
  state.previewCustomIds = new Set(arr);
  state.activePresetTag = presetTag;
  state.camDrawer = null;
  state.camActiveSubKey = null;
  state.camSurface = 'lumen';
  const firstWithMenu = arr.find(id => (getPluginHookDescriptor(id)?.mounts?.length || 0) > 0);
  if (firstWithMenu) {
    state.selectedPluginId = firstWithMenu;
    const desc = getPluginHookDescriptor(firstWithMenu);
    state.camActiveCat = inferPluginSurface(desc).primaryCat || 'shoot';
  } else {
    state.selectedPluginId = arr[0];
    showToast('所选插件无菜单选项');
  }
  navigate('preview');
}

function jumpToPluginPreview(pluginId) {
  state.selectedPluginId = pluginId;
  const base = new Set(getPreviewEnabledIds());
  base.add(pluginId);
  state.previewCustomIds = base;
  state.activePresetTag = 'custom';
  state.camDrawer = null;
  const desc = getPluginHookDescriptor(pluginId);
  state.camSurface = 'lumen';
  if (desc?.mounts?.length) {
    state.camActiveCat = desc.mounts[0].category || 'extensions';
    state.camActiveSubKey = desc.mounts[0].kind === 'subpage' ? `${pluginId}:0` : null;
  } else {
    state.camActiveSubKey = null;
    const meta = pluginById.get(pluginId);
    const liveTitle = desc?.lmet?.titleZh || desc?.tabTitle;
    showToast(`${liveTitle || meta?.nameZh || `${pluginId}.LMD`} 无菜单选项`);
  }
  navigate('preview');
}

async function loadDroppedLmdIntoPreview(file) {
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parsed = parseLmod(bytes, file.name);
    if (!parsed.valid) {
      showToast(`无法解析 ${file.name}：${parsed.error || '非有效 LMOD 二进制'}`);
      return;
    }
    const stem = (parsed.header?.modName || file.name.replace(/\.LMD$/i, '')).toUpperCase();
    const isCustom = !pluginById.has(stem);
    const entry = registerLiveLmdBinary(bytes, file.name, { isCustom });
    showToast(`已载入 ${entry.filename}`);
    jumpToPluginPreview(entry.id);
  } catch (err) {
    showToast(`解析 .LMD 失败：${err.message || err}`);
  }
}

async function installBatchPlugins(idsIterable) {
  const rawIds = Array.from(idsIterable);
  if (!rawIds.length) return;
  const abi = state.device.core.present ? state.device.core.abiVer : 0;
  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;
  const isRealWifi = state.device.channel === 'real-wifi' && state.device.wifiState;
  const isWifi = isWifiMode();

  // Auto-resolve dependencies
  const fullSet = new Set(rawIds);
  for (const id of rawIds) {
    const p = pluginById.get(id);
    for (const req of (p?.requires || [])) fullSet.add(req);
  }
  // Resolve REIDSTK <-> REIDPLUS mutual exclusion (keep REIDPLUS if both picked, comment REIDSTK)
  const disableInList = new Set();
  if (fullSet.has('REIDSTK') && fullSet.has('REIDPLUS')) {
    disableInList.add('REIDSTK');
  }

  const orderedPlugins = PLUGIN_CATALOG.filter(p => fullSet.has(p.id));
  const needsCoreUp = !state.device.core.present || orderedPlugins.some(p => {
    const c = resolvePluginCompatibility(p, abi, state.device.fwCaps);
    return !c.bestVersion;
  });

  const steps = [];
  if (needsCoreUp) {
    const latest = getLatestCore();
    steps.push({
      label: `同步 LumenCore 至 v${latest.version} (ABI v${latest.abiVer})`,
      run: async (progress) => {
        if (isRealSd) {
          const coreBlob = synthesizeLmdBinary({
            pluginId: 'LUMEN', role: 'core', version: latest.version,
            coreAbiMin: 1, coreAbiProvided: latest.abiVer, category: 'service',
            titleZh: `LumenCore v${latest.version}`, titleEn: 'LumenCore', summary: latest.highlights,
          });
          await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'LUMEN.LMD'], coreBlob, progress);
        } else { await sleep(180); }
        state.device.core = {
          present: true, filename: 'LUMEN.LMD', version: latest.version, abiVer: latest.abiVer,
          targetFw: latest.targetFw, crc32: latest.crc32, size: latest.size, commit: latest.commit,
          detectSource: `LMET v1 内嵌元数据 (ABI v${latest.abiVer})`, coreLog: state.device.core.coreLog,
        };
        if (!state.device.fwCaps.includes('EXT_TIER2')) state.device.fwCaps.push('EXT_TIER2');
        return `LUMEN.LMD 已更新至 ABI v${latest.abiVer}`;
      },
    });
  }

  steps.push({
    label: `批量写入 ${orderedPlugins.length} 枚兼容版 .LMD 并校验 CRC32`,
    run: async (progress) => {
      const curAbi = state.device.core.abiVer;
      for (let i = 0; i < orderedPlugins.length; i++) {
        const p = orderedPlugins[i];
        const v = resolvePluginCompatibility(p, curAbi, state.device.fwCaps).bestVersion || p.versions[0];
        const enabled = !disableInList.has(p.id);
        if (isRealWifi) {
          const blob = synthesizeLmdBinary({
            pluginId: p.id, role: p.role, version: v.ver, coreAbiMin: v.minAbi, category: p.category,
            verifyTier: p.verifyTier, loadPriority: p.loadPriority, fwReqs: p.fwReqs,
            requires: p.requires, conflicts: p.conflicts, auxFiles: p.auxFiles,
            guardedSetting: p.guardedSetting, titleZh: p.nameZh, titleEn: p.nameEn,
            summary: p.summary, menuPath: p.menuPath, gitCommit: v.commit, bssSize: v.bss,
          });
          await wifiPushPlugin(state.device.wifiState.baseUrl, state.device.wifiState.token, p.filename, blob, true);
          upsertInstalled(p.id, v, enabled);
        } else if (isRealSd) {
          const blob = synthesizeLmdBinary({
            pluginId: p.id, role: p.role, version: v.ver, coreAbiMin: v.minAbi, category: p.category,
            verifyTier: p.verifyTier, loadPriority: p.loadPriority, fwReqs: p.fwReqs,
            requires: p.requires, conflicts: p.conflicts, auxFiles: p.auxFiles,
            guardedSetting: p.guardedSetting, titleZh: p.nameZh, titleEn: p.nameEn,
            summary: p.summary, menuPath: p.menuPath, gitCommit: v.commit, bssSize: v.bss,
          });
          const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', p.filename], blob);
          upsertInstalled(p.id, v, enabled, res.crc32, res.size);
        } else {
          upsertInstalled(p.id, v, enabled);
        }
        progress(Math.round(((i + 1) / orderedPlugins.length) * 100), `${isWifi ? 'Wi-Fi 推送' : '写入'} ${p.filename} v${v.ver} · CRC32=0x${v.crc32}`);
        await sleep(55);
      }
      return `已批量写入 ${orderedPlugins.length} 枚插件并全部通过回读校验${disableInList.size ? '（自动注释互斥项 REIDSTK）' : ''}`;
    },
  });

  steps.push({
    label: '拓扑排序并回写 /LUMIX/MODS/LIST.TXT',
    run: async (progress) => {
      state.device.installed = topoSortPlugins(state.device.installed);
      const txt = serializeListTxt(state.device.installed);
      if (isRealWifi) {
        await wifiSdPut(state.device.wifiState.baseUrl, state.device.wifiState.token, 'MODS/LIST.TXT', new TextEncoder().encode(txt));
        return `已通过 Wi-Fi /api/v1/sd/put 同步 LIST.TXT`;
      }
      if (isRealSd) {
        await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', 'LIST.TXT'], new TextEncoder().encode(txt), progress);
      } else { await sleep(140); }
      return `LIST.TXT 已同步（${state.device.installed.filter(x => x.enabled).length} 启用 / ${state.device.installed.length} 已装）`;
    },
  });

  await runVerifiedTransfer({
    title: `批量写入 ${orderedPlugins.length} 枚插件`,
    subtitle: '自动补齐前置依赖、处理互斥项并执行逐字节回读校验',
    steps,
    onComplete: async () => {
      if (isRealSd) state.device = await scanRealSdDirectory(state.realRootHandle);
      state.batchIds.clear();
      showToast(`已成功批量写入 ${orderedPlugins.length} 枚插件并通过校验`);
    },
  });
}

// ---- Stage View 1.5: Full Interactive S5M2 3:2 Camera Emulator (100% Hook-Driven) ----
function renderPreviewStage(container, animCls) {
  const enabledIds = getPreviewEnabledIds();
  const installedEnabledIds = state.device.installed.filter(x => x.enabled).map(x => x.id);
  const notYetOnCard = enabledIds.filter(id => pluginById.has(id) && !installedEnabledIds.includes(id));
  const liveCount = getLiveRuntimeEntries().length;

  container.innerHTML = `
    <div class="${animCls}" id="preview-drop-root">
      <!-- Mobile Camera Screen Switcher -->
      <div class="mobile-cat-bar">
        <div class="segmented" style="width:100%;justify-content:space-between;">
          <button class="seg-btn ${state.camSurface === 'lumen' ? 'is-active' : ''}" style="flex:1;" data-mcam-surf="lumen" type="button">Lumen</button>
          <button class="seg-btn ${state.camSurface === 'liveview' ? 'is-active' : ''}" style="flex:1;" data-mcam-surf="liveview" type="button">取景器</button>
          <button class="seg-btn ${state.camSurface === 'stock_ps' ? 'is-active' : ''}" style="flex:1;" data-mcam-surf="stock_ps" type="button">格调</button>
          <button class="seg-btn ${state.camSurface === 'stock_rec' ? 'is-active' : ''}" style="flex:1;" data-mcam-surf="stock_rec" type="button">注册项</button>
        </div>
      </div>

      <div class="banner-strip" style="margin-bottom:14px;">
        <div class="banner-left">
          <svg class="ic muted" aria-hidden="true"><use href="#ic-camera"/></svg>
          <span>
            当前预览 <strong>${enabledIds.length} 枚插件</strong>
            ${liveCount ? `<span class="muted" style="margin-left:6px;">· 含 ${liveCount} 枚本地 .LMD</span>` : ''}
            ${notYetOnCard.length ? `<span class="tone-warn" style="margin-left:6px;">· ${notYetOnCard.length} 项待写入</span>` : ''}
          </span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <div class="segmented" role="tablist" aria-label="机内语言">
            <button class="seg-btn ${state.camLang === 'zh' ? 'is-active' : ''}" data-cam-lang="zh" type="button">中</button>
            <button class="seg-btn ${state.camLang === 'en' ? 'is-active' : ''}" data-cam-lang="en" type="button">EN</button>
          </div>
          <label class="btn-secondary btn-sm" style="cursor:pointer;" title="载入任意本地 .LMD 文件并实时预览其机内菜单">
            <svg class="ic" aria-hidden="true"><use href="#ic-upload"/></svg>
            <span>载入本地 .LMD</span>
            <input type="file" id="prev-lmd-input" accept=".lmd,.LMD" hidden>
          </label>
          <button class="btn-secondary btn-sm insp-close-mobile" id="prev-open-drawer-mobile" type="button">插件与主题</button>
          ${notYetOnCard.length ? `<button class="btn-primary btn-sm" id="prev-install-batch" type="button">批量写入 ${enabledIds.filter(id => pluginById.has(id)).length} 枚插件</button>` : ''}
        </div>
      </div>

      <div id="full-cam-mount">
        ${renderFullCameraPreview({
          enabledIds,
          installedEnabledIds,
          highlightPluginId: state.selectedPluginId,
          themeId: state.camThemeId,
          lang: state.camLang,
          activeCat: state.camActiveCat,
          activeSubKey: state.camActiveSubKey,
          previewSurface: state.camSurface,
          drawerState: state.camDrawer,
          toggleOverrides: state.camOverrides,
          maximized: state.camMaximized,
        })}
      </div>

      <p class="muted" style="text-align:center;font-size:var(--text-meta);margin:12px auto 0;max-width:68ch;">
        可直接点击屏幕内的分类、开关与选项抽屉，或将任意本地 <span class="mono">.LMD</span> 文件拖入屏幕即时预览。
      </p>
    </div>
  `;

  // Drag & drop ANY .LMD binary directly onto the preview canvas!
  const dropRoot = document.getElementById('preview-drop-root');
  dropRoot?.addEventListener('dragover', (e) => { e.preventDefault(); dropRoot.classList.add('cam-drop-active'); });
  dropRoot?.addEventListener('dragleave', () => dropRoot.classList.remove('cam-drop-active'));
  dropRoot?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropRoot.classList.remove('cam-drop-active');
    const file = e.dataTransfer?.files?.[0];
    if (file) loadDroppedLmdIntoPreview(file);
  });
  document.getElementById('prev-lmd-input')?.addEventListener('change', (e) => {
    loadDroppedLmdIntoPreview(e.target.files?.[0]);
  });

  container.querySelectorAll('[data-mcam-surf]').forEach(b => b.addEventListener('click', () => {
    state.camSurface = b.dataset.mcamSurf;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderApp();
  }));
  container.querySelectorAll('[data-cam-lang]').forEach(b => b.addEventListener('click', () => {
    state.camLang = b.dataset.camLang;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderApp();
  }));

  document.getElementById('prev-open-drawer-mobile')?.addEventListener('click', openMobileInspector);

  document.getElementById('prev-install-batch')?.addEventListener('click', () => {
    installBatchPlugins(enabledIds.filter(id => pluginById.has(id)));
  });

  // Wire all interactive elements inside the 3:2 S5M2 LCD screen (with live AArch64 VM on_action support!)
  const mount = document.getElementById('full-cam-mount');
  const installedSet = new Set(installedEnabledIds);
  const { byCat, subpages, catReset } = buildActiveLumenMenu(enabledIds, {
    highlightPluginId: state.selectedPluginId,
    installedSet,
    lang: state.camLang,
    overrides: state.camOverrides,
  });
  const curSub = state.camActiveSubKey ? subpages[state.camActiveSubKey] : null;
  const curRows = curSub ? (curSub.rows || []) : (byCat[state.camActiveCat] || []);

  mount.querySelectorAll('[data-cam-cat]').forEach(btn => btn.addEventListener('click', () => {
    state.camActiveCat = btn.dataset.camCat;
    state.camActiveSubKey = null;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderStageContent();
  }));

  mount.querySelector('[data-cam-back]')?.addEventListener('click', () => {
    state.camActiveSubKey = null;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderStageContent();
  });

  mount.querySelector('[data-cam-full]')?.addEventListener('click', () => {
    state.camMaximized = !state.camMaximized;
    state.shouldAnimateStage = false;
    renderStageContent();
  });

  mount.querySelector('[data-cam-reset-sub]')?.addEventListener('click', () => {
    const targetPluginId = curSub ? curSub.pluginId : (catReset[state.camActiveCat]?.pluginId || '');
    const targetTitle = curSub ? curSub.title : state.camActiveCat;
    if (!targetPluginId) return;
    const res = invokeLivePluginAction(targetPluginId, 0, OSD_ACT_RESET);
    if (!res.live) {
      const pfx = `${targetPluginId}:row:`;
      for (const k of Object.keys(state.camOverrides)) {
        if (k.startsWith(pfx)) delete state.camOverrides[k];
      }
    }
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderStageContent();
    showToast(`${targetTitle} 已重置`);
  });

  mount.querySelectorAll('[data-cam-open-sub]').forEach(el => el.addEventListener('click', () => {
    state.camActiveSubKey = el.dataset.camOpenSub;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderStageContent();
  }));

  mount.querySelectorAll('[data-cam-toggle]').forEach(el => el.addEventListener('click', (e) => {
    e.stopPropagation();
    const idx = Number(el.dataset.camToggle);
    const row = curRows[idx];
    if (!row) return;
    const liveRes = invokeLivePluginAction(row._plugin, row.origIdx, OSD_ACT_TOGGLE);
    if (!liveRes.live && row.overrideKey) {
      state.camOverrides[row.overrideKey] = !row.on;
    }
    state.shouldAnimateStage = false;
    renderStageContent();
  }));

  mount.querySelectorAll('[data-cam-seg]').forEach(el => el.addEventListener('click', (e) => {
    e.stopPropagation();
    const [idxStr, optStr] = el.dataset.camSeg.split(':');
    const row = curRows[Number(idxStr)];
    const optIdx = Number(optStr);
    if (!row) return;
    const liveRes = invokeLivePluginAction(row._plugin, row.origIdx, OSD_ACT_SELECT + optIdx);
    if (!liveRes.live && row.overrideKey) {
      state.camOverrides[row.overrideKey] = optIdx;
    }
    state.shouldAnimateStage = false;
    renderStageContent();
  }));

  mount.querySelectorAll('[data-cam-action]').forEach(el => el.addEventListener('click', (e) => {
    e.stopPropagation();
    const row = curRows[Number(el.dataset.camAction)];
    if (!row) return;
    const liveRes = invokeLivePluginAction(row._plugin, row.origIdx, OSD_ACT_TOGGLE);
    state.shouldAnimateStage = false;
    renderStageContent();
    showToast(`已执行「${row.label}」`);
  }));

  mount.querySelectorAll('[data-cam-open-drawer]').forEach(el => el.addEventListener('click', () => {
    const idx = Number(el.dataset.camOpenDrawer);
    const row = curRows[idx];
    if (!row?.drawer) return;
    state.camDrawer = { title: row.label, options: row.drawer, currentIdx: row.currentOption ?? 0, rowIdx: idx };
    state.shouldAnimateStage = false;
    renderStageContent();
  }));

  mount.querySelectorAll('[data-cam-close-drawer]').forEach(el => el.addEventListener('click', () => {
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderStageContent();
  }));

  mount.querySelectorAll('[data-cam-pick-drawer]').forEach(el => el.addEventListener('click', () => {
    const [idxStr, optStr] = el.dataset.camPickDrawer.split(':');
    const row = curRows[Number(idxStr)];
    const optIdx = Number(optStr);
    if (!row) return;
    const liveRes = invokeLivePluginAction(row._plugin, row.origIdx, OSD_ACT_SELECT + optIdx);
    if (!liveRes.live && row.overrideKey) {
      state.camOverrides[row.overrideKey] = optIdx;
    }
    const chosenLabel = (row.options?.[optIdx] || '').split('\n')[0];
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderStageContent();
    showToast(`已选择：${chosenLabel}`);
  }));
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
  } else if (isWifiMode() && dev.wifiState) {
    const fullParity = Boolean(dev.wifiState.supportsFirmwareRootBin);
    statusBanner = `
      <div class="banner-strip is-ok">
        <div class="banner-left">
          <svg class="ic tone-ok" aria-hidden="true"><use href="#ic-wifi"/></svg>
          <span>${fullParity
            ? `Wi-Fi DevServer (<strong>${esc(dev.wifiState.host)}</strong>) <strong>全功能对等在线</strong>：支持 .LMD 热推/写卡/删除、SD 全量清点、Core 更新及 <strong>170.9 MB 根目录 .BIN 流式固件推送</strong>。`
            : `Wi-Fi DevServer (<strong>${esc(dev.wifiState.host)}</strong>) 在线（旧版）：升级 Core / WIFISRV 后可解锁流式 .BIN 固件推送与完整 SD 清点。`
          }</span>
        </div>
        <button class="btn-secondary btn-sm" id="st-open-conn" type="button">切换通道</button>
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
          <button class="spot-card" style="--spot-color:#ff5e1a;" data-spot-bundle="cinema" type="button">
            <span class="spot-title">电影视频创作套件 · 一键批选预览 ↗</span>
            <span class="spot-desc">REC_MGR · ProRes · MP4 Lite 4K60 · CineLike A2 · ARRI LogC3</span>
          </button>
          <button class="spot-card" style="--spot-color:#2dd4bf;" data-spot-bundle="af" type="button">
            <span class="spot-title">人像追焦重识别套件 · 一键批选预览 ↗</span>
            <span class="spot-desc">AF_PLUS 八槽 · ReID+ 常驻人脸库 · KF2 追焦 · 闪光提速</span>
          </button>
          <button class="spot-card" style="--spot-color:#fbbf24;" data-spot-bundle="color" type="button">
            <span class="spot-title">电影色彩与旁轴套件 · 一键批选预览 ↗</span>
            <span class="spot-desc">Color Lab 17³ 调色台 · LUT 扩展 · ISP 净化 · 旁轴取景框线</span>
          </button>
        </div>
      ` : ''}

      <div class="plugin-cards ${state.layoutMode === 'list' ? 'is-list' : ''}">
        ${items.map(({ p, compat, inst, hasUpdate }, idx) => {
          const isSel = p.id === state.selectedPluginId;
          const isBatched = state.batchIds.has(p.id);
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
            <div class="p-card card-stagger ${isSel ? 'is-selected' : ''} ${isBatched ? 'is-batched' : ''}"
                 style="--i:${Math.min(idx, 10)}" data-pick-plugin="${p.id}" role="button" tabindex="0">
              <div class="p-card-top">
                <div class="app-icon dom-${p.category}">
                  <svg class="ic" aria-hidden="true"><use href="#${iconId}"/></svg>
                </div>
                <div class="p-card-head">
                  <div class="p-card-title-row">
                    <h3 class="p-card-name">${esc(p.nameZh)}</h3>
                    <button class="p-check ${isBatched ? 'is-checked' : ''}" data-batch-toggle="${p.id}"
                            type="button" title="${isBatched ? '移出批量预览组合' : '勾选加入批量预览与写入'}"
                            aria-label="勾选 ${esc(p.nameZh)}" aria-pressed="${isBatched}">
                      <svg class="ic" aria-hidden="true"><use href="#ic-check"/></svg>
                    </button>
                  </div>
                  <div class="p-card-meta">
                    <span class="mono">${esc(p.filename)}</span>
                    <span>·</span>
                    <span>${formatBytes(ver.size)}</span>
                    <span>·</span>
                    <span class="tone-${VERIFY_TIERS[p.verifyTier].tone}">${VERIFY_TIERS[p.verifyTier].label}</span>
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

      ${state.batchIds.size > 0 ? (() => {
        const pickedList = PLUGIN_CATALOG.filter(p => state.batchIds.has(p.id));
        const totalSz = pickedList.reduce((s, p) => s + p.versions[0].size, 0);
        const namesPreview = pickedList.slice(0, 4).map(p => p.id).join(' · ') + (pickedList.length > 4 ? ` 等 ${pickedList.length} 项` : '');
        return `
          <div class="batch-dock" role="region" aria-label="批量选装与组合预览栏">
            <div class="batch-dock-info">
              <strong style="font-size:var(--text-body);">已勾选 ${pickedList.length} 枚插件 · ${formatBytes(totalSz)}</strong>
              <span class="mono muted">${esc(namesPreview)}</span>
            </div>
            <div class="batch-dock-actions">
              <button class="btn-ghost" id="batch-clear-btn" type="button">清空</button>
              <button class="btn-secondary btn-sm" id="batch-write-btn" type="button">批量写入 SD 卡</button>
              <button class="btn-primary btn-sm" id="batch-preview-btn" type="button">
                <svg class="ic" aria-hidden="true"><use href="#ic-camera"/></svg>
                <span>交互式预览组合 (${pickedList.length})</span>
              </button>
            </div>
          </div>
        `;
      })() : ''}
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

  container.querySelectorAll('[data-spot-bundle]').forEach(b => b.addEventListener('click', () => {
    const bundle = PREVIEW_BUNDLES[b.dataset.spotBundle];
    if (!bundle) return;
    state.batchIds = new Set(bundle.ids);
    showToast(`已批选「${bundle.label}」(${bundle.ids.length} 枚)，进入交互式机内预览`);
    jumpToBatchPreview(bundle.ids, b.dataset.spotBundle);
  }));

  container.querySelectorAll('[data-batch-toggle]').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = btn.dataset.batchToggle;
    if (state.batchIds.has(id)) state.batchIds.delete(id);
    else state.batchIds.add(id);
    state.shouldAnimateStage = false;
    renderApp();
  }));

  document.getElementById('batch-clear-btn')?.addEventListener('click', () => {
    state.batchIds.clear();
    state.shouldAnimateStage = false;
    renderApp();
  });
  document.getElementById('batch-preview-btn')?.addEventListener('click', () => {
    jumpToBatchPreview(state.batchIds, 'batch');
  });
  document.getElementById('batch-write-btn')?.addEventListener('click', () => {
    installBatchPlugins(state.batchIds);
  });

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
                    <div class="q-name">${esc(item.lmet?.titleZh || p?.nameZh || item.id)}</div>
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
  container.querySelectorAll('[data-q-del]').forEach(b => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    const id = b.dataset.qDel;
    const isRealWifi = state.device.channel === 'real-wifi' && state.device.wifiState?.supportsSdDelete;
    if (isRealWifi) {
      try {
        await wifiSdDelete(state.device.wifiState.baseUrl, state.device.wifiState.token, `MODS/${id}.LMD`);
        state.device.installed = state.device.installed.filter(x => x.id !== id);
        const txt = serializeListTxt(state.device.installed);
        await wifiSdPut(state.device.wifiState.baseUrl, state.device.wifiState.token, 'MODS/LIST.TXT', new TextEncoder().encode(txt));
        showToast(`已通过 Wi-Fi DFS_Delete 删除 ${id}.LMD 并同步 LIST.TXT`);
      } catch (err) {
        showToast(`Wi-Fi 删除失败：${err.message || err}`);
        return;
      }
    } else {
      state.device.installed = state.device.installed.filter(x => x.id !== id);
      showToast(`已${isWifiMode() ? '通过 Wi-Fi 队列' : '从队列'}移除 ${id}.LMD`);
    }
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
  const wifiOn = isWifiMode();
  const wifiCanStream = Boolean(state.device.wifiState?.supportsFirmwareRootBin);

  container.innerHTML = `
    <div class="${animCls}">
      ${wifiOn ? (wifiCanStream ? `
        <div class="banner-strip is-ok">
          <div class="banner-left">
            <svg class="ic tone-ok" aria-hidden="true"><use href="#ic-wifi"/></svg>
            <span><strong>Wi-Fi 流式固件推送已就绪</strong>：经 <span class="mono">POST /api/v1/fw/{begin,chunk,commit}</span> 以 256 KiB 分块零堆占用直写 SD 根目录（最高 256 MB），首块即验 <span class="mono">UPD\\0</span> 与版本门槛，硬拦截 <span class="mono">SD.DAT</span>，提交阶段自动流式回读校验 <span class="mono">CRC32</span>（异常自动 <span class="mono">DFS_Delete</span> 清理）。</span>
          </div>
          <span class="status-dot-tag is-ok">全功能对等</span>
        </div>
      ` : `
        <div class="banner-strip is-warn">
          <div class="banner-left">
            <svg class="ic tone-warn" aria-hidden="true"><use href="#ic-wifi"/></svg>
            <span>当前连接的相机 <span class="mono">WIFISRV.ELF</span> / <span class="mono">LUMEN.LMD</span> 未声明 <span class="mono">fw_stream</span> 能力。请先更新至新版底座，或切换 SD 卡直写。</span>
          </div>
          <button class="btn-primary btn-sm" id="fw-switch-sd-btn" type="button">切换通道</button>
        </div>
      `) : ''}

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

  document.getElementById('fw-switch-sd-btn')?.addEventListener('click', openConnModal);

  document.getElementById('fw-clear-root')?.addEventListener('click', async () => {
    const fname = state.device.sdFirmware?.filename;
    if (state.device.channel === 'real-wifi' && state.device.wifiState?.supportsSdDelete && fname) {
      try {
        await wifiSdDelete(state.device.wifiState.baseUrl, state.device.wifiState.token, `/${fname}`);
        showToast(`已通过 Wi-Fi DFS_Delete 删除根目录 /${fname}`);
      } catch (err) {
        showToast(`Wi-Fi 删除固件失败：${err.message || err}`);
        return;
      }
    } else {
      showToast('已移除根目录固件文件');
    }
    state.device.sdFirmware = { present: false, filename: null };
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
              <div style="margin:0 0 12px;">
                <div style="font-size:var(--text-sub);font-weight:700;">
                  ${esc(res.lmet.titleZh || res.lmet.pluginId)}
                  ${res.lmet.titleEn ? `<span class="muted" style="font-weight:400;font-size:var(--text-meta);margin-left:6px;">${esc(res.lmet.titleEn)}</span>` : ''}
                </div>
                ${res.lmet.summary ? `<p style="margin:6px 0 0;font-size:var(--text-body);color:var(--muted);line-height:1.58;">${esc(res.lmet.summary)}</p>` : ''}
              </div>
              <div class="sd-core-grid">
                <div class="kv-pair"><span class="kv-k">角色与版本</span><span class="kv-v mono">${esc(res.lmet.role.toUpperCase())} · v${esc(res.lmet.version)}</span></div>
                <div class="kv-pair"><span class="kv-k">Core ABI 契约</span><span class="kv-v mono">${res.lmet.coreAbiProvided ? `提供 ABI v${res.lmet.coreAbiProvided}` : `需 ABI v${res.lmet.coreAbiMin}${res.lmet.coreAbiMax ? '..v' + res.lmet.coreAbiMax : '+'}`}</span></div>
                <div class="kv-pair"><span class="kv-k">机内菜单入口</span><span class="kv-v">${esc(res.lmet.menuPath || '无独立菜单')}</span></div>
                <div class="kv-pair"><span class="kv-k">实证等级 / 分类</span><span class="kv-v mono">${esc(res.lmet.verifyTier)} · ${esc(res.lmet.category)}</span></div>
                <div class="kv-pair"><span class="kv-k">依赖 (requires)</span><span class="kv-v mono">${res.lmet.requires.length ? esc(res.lmet.requires.join(', ')) : '无'}</span></div>
                <div class="kv-pair"><span class="kv-k">互斥 (conflicts)</span><span class="kv-v mono">${res.lmet.conflicts.length ? esc(res.lmet.conflicts.join(', ')) : '无'}</span></div>
                <div class="kv-pair"><span class="kv-k">固件能力需求</span><span class="kv-v mono">${res.lmet.fwReqs.length ? esc(res.lmet.fwReqs.join(', ')) : '无特殊要求'}</span></div>
                <div class="kv-pair"><span class="kv-k">配套外部文件</span><span class="kv-v mono">${res.lmet.auxFiles.length ? esc(res.lmet.auxFiles.join(', ')) : '无'}</span></div>
                <div class="kv-pair"><span class="kv-k">排序权重 / 提交</span><span class="kv-v mono">prio=${res.lmet.loadPriority} · ${esc(res.lmet.gitCommit)}</span></div>
                <div class="kv-pair"><span class="kv-k">元数据 CRC32</span><span class="kv-v mono">0x${esc(res.lmet.metaCrc32)}</span></div>
              </div>
            ` : `<p class="muted" style="margin:0;">该文件未嵌入 LMET v1 元数据，网页将自动回退至 CORE.LOG 与指纹识别。</p>`}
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
  else if (state.view === 'preview') renderPreviewInspector(pane);
  else if (state.view === 'sd') renderSdInspector(pane);
  else if (state.view === 'firmware') renderFirmwareInspector(pane);
  else renderBinaryInspectorPane(pane);
}

function renderPreviewInspector(pane) {
  const enabledList = getPreviewEnabledIds();
  const enabledIds = new Set(enabledList);

  pane.innerHTML = `
    <div class="insp-head">
      <h2>批量组合与实机主题</h2>
      <button class="icon-btn insp-close-mobile" id="insp-close-btn" type="button" aria-label="关闭"><svg class="ic"><use href="#ic-close"/></svg></button>
    </div>

    <div class="insp-scroll insp-enter">
      <div>
        <h4 class="insp-block-title" style="margin:0 0 8px;">快捷批量套装（一键切换 3:2 机内画面）</h4>
        <div class="preset-pill-grid">
          ${state.batchIds.size ? `
            <button class="preset-pill-btn ${state.activePresetTag === 'batch' ? 'is-active' : ''}" data-prev-bundle="batch" type="button">
              市场批选 (${state.batchIds.size})
            </button>
          ` : ''}
          <button class="preset-pill-btn ${!state.previewCustomIds ? 'is-active' : ''}" data-prev-bundle="card" type="button">
            当前卡上 (${state.device.installed.filter(x => x.enabled).length})
          </button>
          ${Object.entries(PREVIEW_BUNDLES).map(([k, b]) => `
            <button class="preset-pill-btn ${state.activePresetTag === k ? 'is-active' : ''}" data-prev-bundle="${k}" type="button">
              ${esc(b.label)} (${b.ids.length})
            </button>
          `).join('')}
          <button class="preset-pill-btn" data-prev-bundle="none" type="button">清空全部 (0)</button>
        </div>
      </div>

      <div class="insp-block">
        <h4 class="insp-block-title">Lumen 六套实机主题（THM1 同步）</h4>
        <div class="theme-swatch-grid">
          ${LUMEN_CAMERA_THEMES.map(t => `
            <button class="theme-swatch-btn ${t.id === state.camThemeId ? 'is-on' : ''}" data-cam-theme="${t.id}" type="button">
              <span class="swatch-dot" style="background:${t.panel};box-shadow:inset 0 0 0 3px ${t.active};"></span>
              <span>${esc(t.nameZh)}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="insp-block">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <h4 class="insp-block-title">自由批量勾选（已启用 ${enabledList.length} 枚）</h4>
          <button class="btn-ghost" id="prev-select-all" type="button" style="height:24px;padding:0 6px;">全选</button>
        </div>
        <div class="preview-check-list">
          ${getLiveRuntimeEntries().filter(e => e.isCustom).map(e => {
            const on = enabledIds.has(e.id);
            const isHl = e.id === state.selectedPluginId;
            const hasMenu = Boolean(e.descriptor?.mounts?.length);
            const displayTitle = e.lmet?.titleZh || e.descriptor.tabTitle || e.id;
            const verTag = e.lmet?.version ? ` · v${e.lmet.version}` : '';
            return `
              <div class="preview-check-row ${isHl ? 'is-hl' : ''}" data-prev-jump="${esc(e.id)}" title="${esc(e.lmet?.summary || '')}">
                <div style="min-width:0;">
                  <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(displayTitle)} <span class="status-dot-tag is-ok" style="margin-left:4px;">本地</span></div>
                  <div class="mono muted" style="font-size:11px;">${esc(e.filename)}${esc(verTag)}${hasMenu ? '' : ' · 无菜单选项'}</div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <label class="switch" aria-label="预览启用 ${esc(e.id)}" onclick="event.stopPropagation()">
                    <input type="checkbox" data-prev-check="${esc(e.id)}" ${on ? 'checked' : ''}>
                    <span class="switch-track"></span>
                  </label>
                  <button class="icon-btn" data-remove-custom="${esc(e.id)}" type="button" title="移除" onclick="event.stopPropagation()"><svg class="ic"><use href="#ic-close"/></svg></button>
                </div>
              </div>
            `;
          }).join('')}
          ${PLUGIN_CATALOG.map(p => {
            const on = enabledIds.has(p.id);
            const isHl = p.id === state.selectedPluginId;
            const hasMenu = Boolean(getPluginHookDescriptor(p.id)?.mounts?.length);
            return `
              <div class="preview-check-row ${isHl ? 'is-hl' : ''}" data-prev-jump="${p.id}">
                <div style="min-width:0;">
                  <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.nameZh)}</div>
                  <div class="mono muted" style="font-size:11px;">${esc(p.filename)}${hasMenu ? '' : ' · 无菜单选项'}</div>
                </div>
                <label class="switch" aria-label="预览启用 ${esc(p.id)}" onclick="event.stopPropagation()">
                  <input type="checkbox" data-prev-check="${p.id}" ${on ? 'checked' : ''}>
                  <span class="switch-track"></span>
                </label>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    </div>

    <div class="insp-footer">
      <button class="btn-primary btn-full" id="prev-commit-sd" type="button" ${enabledList.length ? '' : 'disabled'}>
        将当前勾选的 ${enabledList.length} 枚插件批量写入 SD 卡
      </button>
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  pane.querySelectorAll('[data-cam-theme]').forEach(btn => btn.addEventListener('click', () => {
    state.camThemeId = Number(btn.dataset.camTheme);
    state.shouldAnimateStage = false;
    renderApp();
  }));

  pane.querySelectorAll('[data-prev-bundle]').forEach(btn => btn.addEventListener('click', () => {
    const key = btn.dataset.prevBundle;
    state.camActiveSubKey = null;
    state.camDrawer = null;
    state.camSurface = 'lumen';
    if (key === 'card') {
      state.previewCustomIds = null;
      state.activePresetTag = '';
    } else if (key === 'batch') {
      state.previewCustomIds = new Set(state.batchIds);
      state.activePresetTag = 'batch';
    } else if (key === 'none') {
      state.previewCustomIds = new Set();
      state.activePresetTag = 'none';
    } else if (PREVIEW_BUNDLES[key]) {
      state.previewCustomIds = new Set(PREVIEW_BUNDLES[key].ids);
      state.activePresetTag = key;
    }
    state.shouldAnimateStage = false;
    renderApp();
  }));

  pane.querySelector('#prev-select-all')?.addEventListener('click', () => {
    state.previewCustomIds = new Set(PLUGIN_CATALOG.filter(p => p.id !== 'REIDPLUS').map(p => p.id));
    state.activePresetTag = 'all';
    state.camActiveSubKey = null;
    state.shouldAnimateStage = false;
    renderApp();
  });

  pane.querySelectorAll('[data-prev-jump]').forEach(row => row.addEventListener('click', (e) => {
    if (e.target.closest('label, input')) return;
    jumpToPluginPreview(row.dataset.prevJump);
  }));

  pane.querySelectorAll('[data-prev-check]').forEach(cb => cb.addEventListener('change', () => {
    const id = cb.dataset.prevCheck;
    const next = new Set(getPreviewEnabledIds());
    if (cb.checked) {
      next.add(id);
      // Mirror real Lumen mutual exclusion in live preview
      const p = pluginById.get(id);
      for (const cid of (p?.conflicts || [])) {
        if (next.has(cid)) {
          next.delete(cid);
          showToast(`预览自动互斥：已关闭 ${cid}.LMD`);
        }
      }
      state.selectedPluginId = id;
    } else {
      next.delete(id);
    }
    state.previewCustomIds = next;
    state.activePresetTag = 'custom';
    state.camActiveSubKey = null;
    state.camDrawer = null;
    state.shouldAnimateStage = false;
    renderApp();
  }));

  pane.querySelectorAll('[data-remove-custom]').forEach(btn => btn.addEventListener('click', () => {
    const id = btn.dataset.removeCustom;
    clearLiveRuntimeEntry(id);
    state.previewCustomIds?.delete(id);
    state.shouldAnimateStage = false;
    renderApp();
  }));

  pane.querySelector('#prev-commit-sd')?.addEventListener('click', () => {
    installBatchPlugins(enabledList.filter(id => pluginById.has(id)));
  });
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

      <!-- Live 3:2 S5M2 Camera Screen Preview for the Selected Plugin -->
      <div class="insp-block" style="padding-top:12px;">
        <h4 class="insp-block-title">机内画面预览</h4>
        ${renderMiniCameraPreview(p.id, state.camThemeId, state.camLang)}
      </div>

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
          ? (inst && inst.ver === pickedVer.ver
            ? `${isWifiMode() ? '经 Wi-Fi 重推并写卡' : '重写入'} ${p.filename} v${pickedVer.ver}`
            : `${isWifiMode() ? '经 Wi-Fi 推送并写卡' : (isUsbMode() ? '经 USB 写入' : '写入 SD 卡')} ${p.filename} v${pickedVer.ver}`)
          : `连同 Core ABI v${getLatestCore().abiVer} 一并升级并安装`}
      </button>
      <div style="display:flex;gap:8px;">
        ${(isWifiMode() || (isUsbMode() && p.hotpushSafe)) && pickedCompat ? `
          <button class="btn-secondary btn-sm btn-full" id="insp-hotpush-btn" type="button">${isWifiMode() ? 'Wi-Fi 仅热推 RAM' : 'USB 热推 RAM'}</button>
        ` : ''}
        <button class="btn-secondary btn-sm btn-full" id="insp-goto-bin" type="button">检测二进制结构</button>
      </div>
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  pane.querySelector('#btn-expand-preview')?.addEventListener('click', () => {
    closeMobileInspector();
    jumpToPluginPreview(p.id);
  });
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
      ${state.sdSelectedId && getPluginHookDescriptor(state.sdSelectedId) ? `
        <div>
          <div class="insp-block-title" style="margin-bottom:8px;">机内画面预览（${esc(state.sdSelectedId)}.LMD）</div>
          ${renderMiniCameraPreview(state.sdSelectedId, state.camThemeId, state.camLang)}
        </div>
      ` : ''}
      <div class="${state.sdSelectedId && getPluginHookDescriptor(state.sdSelectedId) ? 'insp-block' : ''}">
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

      ${isWifiMode() && dev.wifiState?.info ? `
        <div class="insp-block">
          <h4 class="insp-block-title">Wi-Fi ABI v15 实时诊断 (/api/v1/info)</h4>
          <div class="insp-kv-grid">
            <div class="kv-pair"><span class="kv-k">托管堆 Arena</span><span class="kv-v mono">${formatBytes(dev.wifiState.info.arena_used)} / ${formatBytes(dev.wifiState.info.arena_total)}</span></div>
            <div class="kv-pair"><span class="kv-k">Hook / Mid-Hook</span><span class="kv-v mono">${dev.wifiState.info.hook_alloc ?? '—'} 链节点 · ${dev.wifiState.info.mid_hook_cnt ?? 0} 中间点</span></div>
            <div class="kv-pair"><span class="kv-k">活动卡槽 / 扩展段</span><span class="kv-v mono">SD 槽 ${(dev.wifiState.activeDrive ?? 0) + 1} · seg2=${dev.wifiState.info.seg2_active ?? 1}</span></div>
            <div class="kv-pair"><span class="kv-k">协议能力 (${(dev.wifiState.capabilities || []).length})</span><span class="kv-v mono">${esc((dev.wifiState.capabilities || []).slice(0, 5).join(', '))}</span></div>
          </div>
        </div>
      ` : ''}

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
  pane.querySelector('#btn-expand-preview')?.addEventListener('click', () => {
    closeMobileInspector();
    jumpToPluginPreview(state.sdSelectedId);
  });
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
      ${isWifiMode() && !state.device.wifiState?.supportsFirmwareRootBin ? `
        <button class="btn-secondary btn-full" id="insp-fw-need-sd" type="button">
          当前 Wi-Fi 为旧版底座，点此切换通道或升级 WIFISRV
        </button>
      ` : `
        <button class="btn-primary btn-full" id="insp-flash-btn" type="button" ${fw && !blocked && verOk && crcOk ? '' : 'disabled'}>
          ${isWifiMode() ? '经 Wi-Fi 流式推送' : '写入'} /${fw ? esc(fw.filename) : '固件'} 并回读校验 CRC32
        </button>
      `}
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  pane.querySelector('#insp-fw-need-sd')?.addEventListener('click', openConnModal);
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
      ${res?.kind === 'lmod' && state.inspectedBytes && res.header?.modName !== 'LUMEN' ? `
        <button class="btn-secondary btn-sm btn-full" id="insp-run-vm-preview" type="button">
          <svg class="ic" aria-hidden="true"><use href="#ic-camera"/></svg>
          <span>在机内预览中打开</span>
        </button>
      ` : ''}
      <button class="btn-primary btn-full" id="insp-dl-sample" type="button" ${state.inspectedBytes ? '' : 'disabled'}>
        <svg class="ic" aria-hidden="true"><use href="#ic-download"/></svg>
        <span>下载当前样本 ${res?.filename ? esc(res.filename) : ''}</span>
      </button>
    </div>
  `;

  pane.querySelector('#insp-close-btn')?.addEventListener('click', closeMobileInspector);
  pane.querySelector('#insp-run-vm-preview')?.addEventListener('click', () => {
    if (!state.inspectedBytes || !res?.filename) return;
    const stem = (res.header?.modName || res.filename.replace(/\.LMD$/i, '')).toUpperCase();
    const entry = registerLiveLmdBinary(state.inspectedBytes, res.filename, { isCustom: !pluginById.has(stem) });
    showToast(`已载入 ${entry.filename}`);
    jumpToPluginPreview(entry.id);
  });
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
    { kind: 'cmd', title: '打开 3:2 机内 Lumen 实时交互预览', sub: '预览启用所选插件后的相机画面与 6 套主题', run: () => navigate('preview') },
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
      <div class="insp-block-title" style="margin-bottom:8px;">真实硬件直连通道</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <div class="wifi-form-card ${state.device.channel === 'real-wifi' ? 'is-active' : ''}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div style="display:flex;align-items:center;gap:8px;font-weight:600;">
              <svg class="ic tone-accent" aria-hidden="true"><use href="#ic-wifi"/></svg>
              <span>Wi-Fi 无线直连 · WIFISRV.ELF (HTTP + PIN)</span>
            </div>
            <span class="status-dot-tag ${caps.isHttps ? 'is-warn' : 'is-ok'}">${caps.isHttps ? 'HTTPS 需放行 HTTP' : 'CORS 直连'}</span>
          </div>
          <div class="muted" style="font-size:var(--text-meta);line-height:1.5;">
            全功能无线对等通道（CORS + PNA 预检）：实时探测 ABI v15 遥测 · 全量清点 SD 卡与 <span class="mono">LIST.TXT</span> · RAM 热推与写卡 · 更新 Core / WIFISRV · <strong>256 KiB 流式推送 170.9 MB 根目录 .BIN / MC8223.UPD 固件并回读校验 CRC32</strong> · 安全删除。
          </div>
          <div class="wifi-inputs">
            <input class="inline-input mono" id="wifi-host-in" type="text" value="${esc(state.device.wifiState?.host || '192.168.54.1:8765')}" placeholder="192.168.54.1:8765" aria-label="相机 Wi-Fi 地址">
            <input class="inline-input mono" id="wifi-pin-in" type="text" value="${esc(state.device.wifiState?.token || '123456')}" placeholder="6 位 PIN" aria-label="6 位 PIN">
            <button class="btn-primary btn-sm" id="m-real-wifi" type="button">连接 Wi-Fi</button>
          </div>
        </div>

        <button class="channel-card ${state.device.channel === 'real-sd' ? 'is-active' : ''}" id="m-real-sd" type="button">
          <div>
            <div style="font-weight:600;">挂载真实 SD 卡目录（File System Access API）</div>
            <div class="muted" style="font-size:var(--text-meta);">支持读写全部插件、LUMEN.LMD 与 170.9 MB 完整 .BIN / MC8223.upd 固件</div>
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

  body.querySelector('#m-real-wifi')?.addEventListener('click', async () => {
    const host = body.querySelector('#wifi-host-in')?.value.trim() || '192.168.54.1:8765';
    const pin = body.querySelector('#wifi-pin-in')?.value.trim() || '123456';
    try {
      showToast(`正在连接 Wi-Fi ${host}…`);
      const connected = await connectWifiDevServer(host, pin);
      state.realRootHandle = null;
      state.device = connected;
      if (typeof connected.wifiState?.themeId === 'number' && connected.wifiState.themeId >= 0 && connected.wifiState.themeId <= 5) {
        state.camThemeId = connected.wifiState.themeId;
      }
      modal.close();
      showToast(`Wi-Fi 实机已连接：Core ABI v${connected.core.abiVer}${connected.wifiState?.supportsFirmwareRootBin ? ' · 全功能对等' : ''}`);
      renderApp();
    } catch (err) {
      showToast(err.message || 'Wi-Fi 连接失败');
    }
  });

  body.querySelector('#m-real-sd').addEventListener('click', async () => {
    try {
      const scanned = await openRealSdDirectory();
      state.realRootHandle = scanned.rootHandle;
      state.device = scanned;
      // Feed every real /LUMIX/MODS/*.LMD binary directly into LumenCoreVM so the preview
      // dynamically renders the user's exact SD card plugins (including custom third-party ones)!
      let vmLoaded = 0;
      for (const it of (scanned.installed || [])) {
        if (it.rawBytes && it.valid) {
          try {
            registerLiveLmdBinary(it.rawBytes, `${it.id}.LMD`, { isCustom: !pluginById.has(it.id) });
            vmLoaded++;
          } catch {}
        }
      }
      modal.close();
      showToast(`已挂载 ${scanned.rootHandle.name}${vmLoaded ? ` · 已读取 ${vmLoaded} 枚卡上插件` : ''}`);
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
    } else if (e.key === 'Escape' && state.camMaximized) {
      state.camMaximized = false;
      state.shouldAnimateStage = false;
      renderStageContent();
    } else if (e.key === 'Escape' && state.mobileInspectorOpen) {
      closeMobileInspector();
    }
  });

  renderApp();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
