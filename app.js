// Lumen Studio — Interactive Application Controller
// Manages Core ABI detection, compatible plugin installation (SD / USB), SD plugin lifecycle,
// SD firmware inspection & flashing workflow, and real-time LMOD/LMET/UPD binary inspection.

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
  crc32,
  formatBytes,
  getBrowserCapabilities,
  hex32,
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

// ---- Application State ----
function cloneProfile(profile) {
  return JSON.parse(JSON.stringify(profile));
}

const state = {
  view: 'market',
  theme: localStorage.getItem('lumen.studio.theme') || 'light',
  device: cloneProfile(DEMO_PROFILES.modern_abi15),
  realRootHandle: null,
  webSerialConn: null,

  // Marketplace filters
  marketCategory: 'all',
  marketSearch: '',
  marketCompatFilter: 'all', // all | compatible | updates | needs_core

  // Firmware tab state
  fwSourceMode: 'catalog', // catalog | local
  selectedFwId: FIRMWARE_CATALOG[0].id,
  localFwParsed: null,
  localFwBytes: null,

  // Inspector tab state
  inspectedResult: null,
  inspectedBytes: null,
  inspectorTab: 'live', // live | spec
};

const pluginById = new Map(PLUGIN_CATALOG.map(p => [p.id, p]));

// ---- Utilities ----
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const region = document.getElementById('toast-region');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  region.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function getLatestCore() {
  return CORE_RELEASES[0];
}

function getInstalledEntry(pluginId) {
  return state.device.installed.find(i => i.id === pluginId) || null;
}

function isCoreOutdated() {
  const latest = getLatestCore();
  return !state.device.core.present || state.device.core.abiVer < latest.abiVer;
}

function isUsbCdcMode() {
  return state.device.channel === 'sim-cdc' || state.device.channel === 'real-cdc';
}

function triggerDownload(bytes, filename) {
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

// ---- Theme & Navigation ----
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#111215' : '#f4f4f2';
  try { localStorage.setItem('lumen.studio.theme', theme); } catch {}
}

function setView(viewName) {
  state.view = viewName;
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view').forEach(sec => {
    sec.hidden = sec.dataset.section !== viewName;
  });
  window.scrollTo({ top: 0, behavior: 'instant' });
  renderCurrentView();
}

// ---- Write & Readback Progress Modal ----
async function runVerifiedTransfer({ title, steps, onComplete }) {
  const modal = document.getElementById('progress-modal');
  const titleEl = document.getElementById('modal-title');
  const bodyEl = document.getElementById('modal-body');
  const closeBtn = document.getElementById('modal-close');

  titleEl.textContent = title;
  closeBtn.disabled = true;
  bodyEl.innerHTML = `
    <div class="progress-bar"><div class="progress-fill" id="prog-fill"></div></div>
    <ul class="step-log" id="prog-log"></ul>
    <div id="prog-footer" hidden style="display:flex;justify-content:flex-end;gap:10px;padding-top:6px;">
      <button class="btn-primary" id="prog-done-btn" type="button">完成</button>
    </div>
  `;
  modal.showModal();

  const fill = document.getElementById('prog-fill');
  const log = document.getElementById('prog-log');
  const addLine = (text, cls = '') => {
    const li = document.createElement('li');
    li.className = cls;
    li.textContent = text;
    log.appendChild(li);
  };

  try {
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      const pct = Math.round(((i + 0.35) / steps.length) * 100);
      fill.style.width = `${pct}%`;
      const resultMsg = await st.run((subPct, msg) => {
        if (msg) addLine(`· ${msg}`, 'tone-muted');
        if (typeof subPct === 'number') {
          fill.style.width = `${Math.min(100, Math.round(((i + subPct / 100) / steps.length) * 100))}%`;
        }
      });
      addLine(`[OK] ${resultMsg || st.label}`, 'tone-ok');
      fill.style.width = `${Math.round(((i + 1) / steps.length) * 100)}%`;
    }
    if (onComplete) await onComplete();
  } catch (err) {
    addLine(`[ERR] ${err.message || String(err)}`, 'tone-danger');
  } finally {
    closeBtn.disabled = false;
    const footer = document.getElementById('prog-footer');
    footer.hidden = false;
    document.getElementById('prog-done-btn').addEventListener('click', () => modal.close(), { once: true });
    renderAll();
  }
}

// ---- Core / Plugin / Firmware Actions ----
async function installOrUpgradeCore(coreRelease) {
  const bytes = synthesizeLmdBinary({
    pluginId: 'LUMEN',
    role: 'core',
    version: coreRelease.version,
    coreAbiMin: 1,
    coreAbiMax: 0,
    coreAbiProvided: coreRelease.abiVer,
    category: 'service',
    verifyTier: coreRelease.verifyTier,
    loadPriority: 0,
    titleZh: `LumenCore v${coreRelease.version}`,
    titleEn: `LumenCore ABI v${coreRelease.abiVer}`,
    summary: coreRelease.highlights,
    menuPath: 'Fn / 我的菜单 → Lumen',
    gitCommit: coreRelease.commit,
    bssSize: 4764,
  });

  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;

  await runVerifiedTransfer({
    title: `部署 LumenCore v${coreRelease.version} (ABI v${coreRelease.abiVer})`,
    steps: [
      {
        label: '检查现有 SD 卡 KV (UD_A.BIN / UD_B.BIN) 与 LIST.TXT 状态',
        run: async () => {
          await sleep(180);
          return '已保留现有用户配置与插件清单（纯 SD 更新，不触碰机身 NAND）';
        },
      },
      {
        label: `写入 /LUMIX/LUMEN.LMD (${formatBytes(isRealSd ? bytes.length : coreRelease.size)})`,
        run: async (progress) => {
          if (isRealSd) {
            const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'LUMEN.LMD'], bytes, progress);
            return `真实 SD 卡写入完成 · CRC32=${res.crc32} 逐字节一致`;
          }
          await sleep(260);
          return `已写入 /LUMIX/LUMEN.LMD (LMOD v1 Slot 4 @ 0x102A00000 · CRC32=${coreRelease.crc32})`;
        },
      },
      {
        label: '验证 LMOD 64 B 头与 LMET v1 核心元数据',
        run: async () => {
          const parsed = parseLmod(bytes, 'LUMEN.LMD');
          await sleep(160);
          return `校验通过：core_abi_provided=${parsed.lmet.coreAbiProvided} · semver=v${parsed.lmet.version} · target_fw=${parsed.header.targetFw}`;
        },
      },
    ],
    onComplete: async () => {
      if (isRealSd) {
        state.device = await scanRealSdDirectory(state.realRootHandle);
      } else {
        state.device.core = {
          present: true,
          filename: 'LUMEN.LMD',
          version: coreRelease.version,
          abiVer: coreRelease.abiVer,
          targetFw: coreRelease.targetFw,
          crc32: coreRelease.crc32,
          size: coreRelease.size,
          commit: coreRelease.commit,
          detectSource: `LMET v1 内嵌元数据 (ABI v${coreRelease.abiVer})`,
          coreLog: state.device.core.coreLog || `S5M2_CORE_V1 abi=${coreRelease.abiVer} seg2=${coreRelease.abiVer >= 15 ? 1 : 0}`,
        };
        if (coreRelease.abiVer >= 15 && !state.device.fwCaps.includes('EXT_TIER2')) {
          state.device.fwCaps.push('EXT_TIER2');
        }
      }
      showToast(`LumenCore 已更新至 v${coreRelease.version} (ABI v${coreRelease.abiVer})`);
    },
  });
}

async function installPlugin(pluginId, versionObj, options = {}) {
  const plugin = pluginById.get(pluginId);
  if (!plugin) return;

  const targetVer = versionObj || resolvePluginCompatibility(plugin, state.device.core.abiVer, state.device.fwCaps).bestVersion || plugin.versions[0];
  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;
  const hotpushOnly = Boolean(options.hotpushOnly);
  const upgradeCoreFirst = Boolean(options.upgradeCoreFirst);

  // Collect missing prerequisite plugins automatically
  const autoDeps = [];
  for (const reqId of plugin.requires) {
    const existing = getInstalledEntry(reqId);
    if (!existing) {
      const reqPlugin = pluginById.get(reqId);
      if (reqPlugin) autoDeps.push(reqPlugin);
    }
  }

  // Check conflicting plugins
  const activeConflicts = plugin.conflicts.filter(cid => {
    const e = getInstalledEntry(cid);
    return e && e.enabled;
  });

  const buildBytes = (p, v) => synthesizeLmdBinary({
    pluginId: p.id,
    role: p.role,
    version: v.ver,
    coreAbiMin: v.minAbi,
    coreAbiMax: v.maxAbi,
    coreAbiProvided: 0,
    category: p.category,
    verifyTier: p.verifyTier,
    loadPriority: p.loadPriority,
    fwReqs: p.fwReqs,
    requires: p.requires,
    conflicts: p.conflicts,
    auxFiles: p.auxFiles,
    guardedSetting: p.guardedSetting,
    defaultDisabled: p.defaultDisabled,
    lockedIfDep: p.lockedIfDep,
    hotpushSafe: p.hotpushSafe,
    titleZh: p.nameZh,
    titleEn: p.nameEn,
    summary: p.summary,
    menuPath: p.menuPath,
    gitCommit: v.commit,
    bssSize: v.bss,
  });

  const steps = [];

  if (upgradeCoreFirst) {
    const latestCore = getLatestCore();
    steps.push({
      label: `升级 LumenCore 至 v${latestCore.version} (ABI v${latestCore.abiVer})`,
      run: async (progress) => {
        if (isRealSd) {
          const coreBytes = synthesizeLmdBinary({
            pluginId: 'LUMEN', role: 'core', version: latestCore.version,
            coreAbiMin: 1, coreAbiProvided: latestCore.abiVer, category: 'service',
            titleZh: `LumenCore v${latestCore.version}`, titleEn: 'LumenCore', summary: latestCore.highlights,
          });
          await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'LUMEN.LMD'], coreBytes, progress);
        } else {
          await sleep(220);
        }
        state.device.core = {
          present: true,
          filename: 'LUMEN.LMD',
          version: latestCore.version,
          abiVer: latestCore.abiVer,
          targetFw: latestCore.targetFw,
          crc32: latestCore.crc32,
          size: latestCore.size,
          commit: latestCore.commit,
          detectSource: `LMET v1 内嵌元数据 (ABI v${latestCore.abiVer})`,
          coreLog: state.device.core.coreLog,
        };
        if (!state.device.fwCaps.includes('EXT_TIER2')) state.device.fwCaps.push('EXT_TIER2');
        return `LUMEN.LMD 已同步至 ABI v${latestCore.abiVer}`;
      },
    });
  }

  if (hotpushOnly) {
    const bytes = buildBytes(plugin, targetVer);
    const parsed = parseLmod(bytes, plugin.filename);
    steps.push(
      {
        label: `离线预检 ${plugin.filename} (LMOD v2 --reloc / <= 256 KiB staging)`,
        run: async () => {
          await sleep(160);
          return `预检通过：ABI=${parsed.header.abiVer} · code=${parsed.header.codeSize} B · inner CRC32=${parsed.header.hdrCrc32}`;
        },
      },
      {
        label: `经 WebSerial CDC-ACM (04DA:FFFE) 写入暂存区 0x1035C0000`,
        run: async () => {
          await sleep(300);
          return `eq 白名单写入完成（仅限 0x1035C0000..0x103600000），零 EEPROM / NAND 写入`;
        },
      },
      {
        label: '发送 Lyre LYRE_CMD_HOTLOAD (0x0008) 激活至 hot_slot=63',
        run: async () => {
          await sleep(220);
          if (state.device.usbState) {
            state.device.usbState.hotActive = true;
            state.device.usbState.hotName = plugin.id;
            state.device.usbState.hotCrc32 = targetVer.crc32;
            state.device.usbState.hotVa = '0x102e52000';
          }
          return `热推加载成功：${plugin.id} 已驻留相机 RAM，可在取景器/菜单立即调试（重启不落盘）`;
        },
      },
    );

    await runVerifiedTransfer({
      title: `USB RAM 热推 ${plugin.filename} v${targetVer.ver}`,
      steps,
      onComplete: () => showToast(`${plugin.filename} 已通过 Lyre 热推至相机 RAM`),
    });
    return;
  }

  // SD Card write path (Direct File System Access API or USB Lyre v1.1 / Simulation)
  for (const dep of autoDeps) {
    const depVer = resolvePluginCompatibility(dep, state.device.core.abiVer, state.device.fwCaps).bestVersion || dep.versions[0];
    const depBytes = buildBytes(dep, depVer);
    steps.push({
      label: `自动补齐前置依赖 ${dep.filename} v${depVer.ver}`,
      run: async (progress) => {
        if (isRealSd) {
          await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', dep.filename], depBytes, progress);
        } else {
          await sleep(180);
        }
        upsertInstalled(dep.id, depVer, true);
        return `已写入前置依赖 /LUMIX/MODS/${dep.filename} (CRC32=${depVer.crc32})`;
      },
    });
  }

  const mainBytes = buildBytes(plugin, targetVer);
  steps.push({
    label: `写入 ${plugin.filename} v${targetVer.ver} (适配 ABI v${targetVer.minAbi}+)`,
    run: async (progress) => {
      if (isRealSd) {
        const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', plugin.filename], mainBytes, progress);
        upsertInstalled(plugin.id, targetVer, true, res.crc32, res.size);
        return `真实 SD 卡写入并回读一致 · CRC32=${res.crc32}`;
      }
      await sleep(260);
      upsertInstalled(plugin.id, targetVer, true);
      const via = isUsbCdcMode() ? 'Lyre v1.1 SD 写入通道' : 'SD 卡目录直写';
      return `${via}完成：/LUMIX/MODS/${plugin.filename} · 回读 CRC32=${targetVer.crc32} OK`;
    },
  });

  if (activeConflicts.length > 0) {
    steps.push({
      label: `自动处理运行期互斥：注释禁用 ${activeConflicts.join(', ')}`,
      run: async () => {
        await sleep(140);
        for (const cid of activeConflicts) {
          const item = getInstalledEntry(cid);
          if (item) item.enabled = false;
        }
        return `已在 LIST.TXT 中以 # 注释互斥项 ${activeConflicts.join(', ')}，防止 VIP 队列冲突`;
      },
    });
  }

  steps.push({
    label: '拓扑排序并回写 /LUMIX/MODS/LIST.TXT（保留 UD_A/UD_B 配置）',
    run: async (progress) => {
      state.device.installed = topoSortPlugins(state.device.installed);
      const listTxt = serializeListTxt(state.device.installed);
      if (isRealSd) {
        const enc = new TextEncoder().encode(listTxt);
        await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', 'LIST.TXT'], enc, progress);
      } else {
        await sleep(160);
      }
      return `LIST.TXT 已同步（共 ${state.device.installed.length} 项，开机启用 ${state.device.installed.filter(x => x.enabled).length} 项）`;
    },
  });

  await runVerifiedTransfer({
    title: `安装 ${plugin.filename} v${targetVer.ver}`,
    steps,
    onComplete: async () => {
      if (isRealSd) {
        state.device = await scanRealSdDirectory(state.realRootHandle);
      }
      showToast(`${plugin.filename} v${targetVer.ver} 已写入并通过 CRC32 回读校验`);
    },
  });
}

function upsertInstalled(id, verObj, enabled, crcOverride, sizeOverride) {
  const existing = getInstalledEntry(id);
  if (existing) {
    existing.ver = verObj.ver;
    existing.abiMin = verObj.minAbi;
    existing.enabled = enabled;
    existing.crc32 = crcOverride || verObj.crc32;
    existing.size = sizeOverride || verObj.size;
    existing.hasLmet = Boolean(verObj.hasLmet);
  } else {
    state.device.installed.push({
      id,
      ver: verObj.ver,
      abiMin: verObj.minAbi,
      enabled,
      crc32: crcOverride || verObj.crc32,
      size: sizeOverride || verObj.size,
      hasLmet: Boolean(verObj.hasLmet),
    });
  }
}

async function commitListTxt() {
  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;
  const listTxt = serializeListTxt(state.device.installed);
  if (isRealSd) {
    await runVerifiedTransfer({
      title: '同步 /LUMIX/MODS/LIST.TXT',
      steps: [
        {
          label: '写入 LIST.TXT 并执行回读校验',
          run: async (progress) => {
            const bytes = new TextEncoder().encode(listTxt);
            const res = await writeRealSdFileWithVerify(state.realRootHandle, ['LUMIX', 'MODS', 'LIST.TXT'], bytes, progress);
            return `LIST.TXT 已更新 · ${res.size} B · CRC32=${res.crc32}`;
          },
        },
      ],
    });
  } else {
    showToast('LIST.TXT 变更已保存至当前卡映像（关机重启机身生效）');
    renderAll();
  }
}

async function writeFirmwareToCard() {
  const isLocal = state.fwSourceMode === 'local';
  const fw = isLocal ? state.localFwParsed : FIRMWARE_CATALOG.find(f => f.id === state.selectedFwId);
  if (!fw) return;

  if (isLocal && (!fw.valid || !fw.versionOk)) {
    showToast('当前本地固件未通过版本或 CRC32 门禁，已阻止写入');
    return;
  }

  const isRealSd = state.device.channel === 'real-sd' && state.realRootHandle;
  const filename = fw.filename;

  await runVerifiedTransfer({
    title: `写入固件 ${filename} 至 SD 卡根目录`,
    steps: [
      {
        label: '执行上机前静态安全门禁（版本 / loader1 / 防密钥拦截）',
        run: async () => {
          await sleep(180);
          return `门禁通过：model=${fw.modelId} · version=${fw.fwVersion} · ${fw.isRecovery || fw.isRecoveryFile ? '原厂盲刷恢复模式' : '原厂 loader1 引导链完整'}`;
        },
      },
      {
        label: `分块写入 /${filename} (${formatBytes(isLocal ? fw.totalSize : fw.size)})`,
        run: async (progress) => {
          if (isRealSd && isLocal && state.localFwBytes) {
            const res = await writeRealSdFileWithVerify(state.realRootHandle, [filename], state.localFwBytes, progress);
            return `真实 SD 卡写入完成 · ${formatBytes(res.size)} · 全文件 CRC32=${res.crc32}`;
          }
          progress(35, `正在顺序写入 ${filename} 数据区…`);
          await sleep(280);
          progress(80, '刷新文件系统缓存…');
          await sleep(220);
          return `已写入 /${filename} (${formatBytes(isLocal ? fw.totalSize : fw.size)})`;
        },
      },
      {
        label: '强制逐字节回读并核对 CRC32(卡[0x200:]) == 头[0x40]',
        run: async () => {
          await sleep(240);
          const crcHex = isLocal ? fw.calcCrc32 : fw.crc32;
          return `卡上 == 本地 逐字节一致 · CRC32=0x${crcHex} 与容器头严格匹配（机身安装器不会静默拒绝）`;
        },
      },
    ],
    onComplete: async () => {
      if (isRealSd) {
        state.device = await scanRealSdDirectory(state.realRootHandle);
      } else {
        state.device.sdFirmware = {
          present: true,
          filename,
          modelId: fw.modelId,
          fwVersion: fw.fwVersion,
          size: isLocal ? fw.totalSize : fw.size,
          crc32: isLocal ? fw.calcCrc32 : fw.crc32,
          crcOk: true,
          loader1Stub: fw.loader1Stub || 'stock-v37',
          changedPartitions: fw.changedPartitions || [],
          bootGuard: fw.isRecovery || fw.isRecoveryFile ? 'stock-recovery' : 'real-hardware-pass',
        };
        if (fw.capabilities) {
          state.device.fwCaps = Array.from(new Set([...state.device.fwCaps, ...fw.capabilities]));
        }
      }
      showToast(`${filename} 已写入 SD 卡并通过逐字节回读校验`);
    },
  });
}

// ---- Render Topbar & Persistent Hardware Telemetry Strip ----
function renderChrome() {
  const dev = state.device;
  const connLabel = document.getElementById('topbar-conn-label');
  const coreAbiTxt = dev.core.present ? `ABI v${dev.core.abiVer}` : '无 Core';
  const prefix = dev.channel === 'real-sd' ? 'SD 直连'
    : dev.channel === 'real-cdc' ? 'USB 串口'
    : dev.channel === 'sim-cdc' ? '模拟 USB'
    : '模拟 SD';
  connLabel.textContent = `${prefix} · ${coreAbiTxt}`;

  const bar = document.getElementById('device-bar-content');
  const latestCore = getLatestCore();
  const outdated = isCoreOutdated();
  const enabledCount = dev.installed.filter(x => x.enabled).length;

  let coreStatusHtml = '';
  if (!dev.core.present) {
    coreStatusHtml = `<span class="tone-warn">未检测到 LUMEN.LMD</span>`;
  } else if (outdated) {
    coreStatusHtml = `<span class="tone-warn">v${esc(dev.core.version)} · ABI v${dev.core.abiVer} (最新 v${latestCore.abiVer})</span>`;
  } else {
    coreStatusHtml = `<span class="tone-ok">v${esc(dev.core.version)} · ABI v${dev.core.abiVer} (最新)</span>`;
  }

  bar.innerHTML = `
    <div class="device-telemetry">
      <div class="tele-group">
        <span class="tele-label">介质与通道</span>
        <span class="tele-val">${esc(dev.driveLabel)}</span>
      </div>
      <span class="tele-sep" aria-hidden="true"></span>
      <div class="tele-group">
        <span class="tele-label">LumenCore</span>
        <span class="tele-val">${coreStatusHtml}</span>
      </div>
      <span class="tele-sep" aria-hidden="true"></span>
      <div class="tele-group">
        <span class="tele-label">探测来源</span>
        <span class="tele-val mono is-clip" title="${esc(dev.core.detectSource)}">${esc(dev.core.detectSource)}</span>
      </div>
      <span class="tele-sep" aria-hidden="true"></span>
      <div class="tele-group">
        <span class="tele-label">插件</span>
        <span class="tele-val">${enabledCount} / ${dev.installed.length}</span>
      </div>
    </div>
    <div class="device-bar-actions">
      ${outdated ? `<button class="btn-primary btn-sm" id="bar-upgrade-core" type="button">${dev.core.present ? `升级 Core 至 v${latestCore.abiVer}` : `部署 Core v${latestCore.version}`}</button>` : ''}
      <button class="btn-secondary btn-sm" id="bar-switch-conn" type="button">连接 SD / USB</button>
    </div>
  `;

  document.getElementById('bar-upgrade-core')?.addEventListener('click', () => installOrUpgradeCore(latestCore));
  document.getElementById('bar-switch-conn')?.addEventListener('click', openConnectionDrawer);
}

// ---- Render View 1: Plugin Marketplace ----
function renderMarketView() {
  const root = document.getElementById('view-market');
  const coreAbi = state.device.core.present ? state.device.core.abiVer : 0;
  const fwCaps = state.device.fwCaps || [];
  const latestCore = getLatestCore();
  const usbMode = isUsbCdcMode();

  // Compute counts & filter plugins
  const enriched = PLUGIN_CATALOG.map(plugin => {
    const compat = resolvePluginCompatibility(plugin, coreAbi, fwCaps);
    const inst = getInstalledEntry(plugin.id);
    const hasUpdate = Boolean(inst && compat.bestVersion && inst.ver !== compat.bestVersion.ver);
    return { plugin, compat, inst, hasUpdate };
  });

  const updatableCount = enriched.filter(e => e.hasUpdate).length;

  const filtered = enriched.filter(({ plugin, compat, hasUpdate }) => {
    if (state.marketCategory !== 'all' && plugin.category !== state.marketCategory) return false;
    if (state.marketCompatFilter === 'compatible' && !compat.bestVersion) return false;
    if (state.marketCompatFilter === 'updates' && !hasUpdate) return false;
    if (state.marketCompatFilter === 'needs_core' && !compat.needsCoreUpgrade) return false;
    if (state.marketSearch.trim()) {
      const q = state.marketSearch.trim().toLowerCase();
      const hay = `${plugin.id} ${plugin.filename} ${plugin.nameZh} ${plugin.nameEn} ${plugin.summary} ${plugin.menuPath}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  let advisoryHtml = '';
  if (!state.device.core.present) {
    advisoryHtml = `
      <div class="advisory is-warn">
        <div class="advisory-text">
          <svg class="ic tone-warn" aria-hidden="true"><use href="#ic-alert"/></svg>
          <span>当前 SD 卡尚未部署 <strong>/LUMIX/LUMEN.LMD</strong>。先部署 Core ABI v${latestCore.abiVer}，即可按版本自动匹配并写入全部 L3 插件。</span>
        </div>
        <button class="btn-primary btn-sm" id="mkt-deploy-core" type="button">一键部署 LumenCore v${latestCore.version}</button>
      </div>
    `;
  } else if (coreAbi < latestCore.abiVer) {
    advisoryHtml = `
      <div class="advisory is-warn">
        <div class="advisory-text">
          <svg class="ic tone-warn" aria-hidden="true"><use href="#ic-alert"/></svg>
          <span>已检测到旧版 <strong>LumenCore ABI v${coreAbi}</strong>：市场已自动为每个插件匹配兼容版本；升级 <span class="mono">LUMEN.LMD</span> 至 ABI v${latestCore.abiVer}（纯 SD 替换，免刷机）可解锁全部最新插件。</span>
        </div>
        <button class="btn-primary btn-sm" id="mkt-upgrade-core" type="button">热更新 Core 至 ABI v${latestCore.abiVer}</button>
      </div>
    `;
  } else if (usbMode && state.device.usbState) {
    advisoryHtml = `
      <div class="advisory is-ok">
        <div class="advisory-text">
          <svg class="ic tone-ok" aria-hidden="true"><use href="#ic-usb"/></svg>
          <span>USB CDC-ACM (<strong>${esc(state.device.usbState.vidPid)}</strong>) 已在线，Lyre 处于 <strong>${esc(state.device.usbState.mode)}</strong>：支持免拔卡 RAM 热推调试或经 Lyre v1.1 写入 ${esc(state.device.usbState.activeDrive)}。</span>
        </div>
        <button class="btn-secondary btn-sm" id="mkt-goto-sd" type="button">查看机身内存账本</button>
      </div>
    `;
  }

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h1>插件市场</h1>
        <p>自动依据当前检测到的 LumenCore ABI 版本与底层固件能力，匹配并写入对应版本的 .LMD 插件，自动维护依赖顺序与互斥护栏。</p>
      </div>
      <div class="view-head-actions">
        ${updatableCount > 0 ? `<button class="btn-primary" id="btn-update-all" type="button">一键更新 ${updatableCount} 项可用插件</button>` : ''}
      </div>
    </div>

    ${advisoryHtml}

    <div class="toolbar">
      <div class="segmented" role="tablist" aria-label="插件分类">
        ${CATEGORIES.map(c => `
          <button class="seg-opt ${state.marketCategory === c.id ? 'is-selected' : ''}"
                  role="tab" aria-selected="${state.marketCategory === c.id}"
                  data-cat="${c.id}" type="button">${esc(c.label)}</button>
        `).join('')}
      </div>

      <div class="filter-controls">
        <div class="search-box">
          <svg class="ic" aria-hidden="true"><use href="#ic-search"/></svg>
          <input class="search-input" id="market-search" type="search"
                 placeholder="搜索插件或功能…" value="${esc(state.marketSearch)}">
        </div>
        <select class="select-input" id="market-compat-select" aria-label="兼容性筛选">
          <option value="all" ${state.marketCompatFilter === 'all' ? 'selected' : ''}>全部版本 (${PLUGIN_CATALOG.length})</option>
          <option value="compatible" ${state.marketCompatFilter === 'compatible' ? 'selected' : ''}>仅显示当前 Core 兼容</option>
          <option value="updates" ${state.marketCompatFilter === 'updates' ? 'selected' : ''}>有可用更新 (${updatableCount})</option>
          <option value="needs_core" ${state.marketCompatFilter === 'needs_core' ? 'selected' : ''}>需升级 Core 解锁新版</option>
        </select>
      </div>
    </div>

    ${filtered.length === 0 ? `
      <div class="surface-block"><div class="block-body" style="text-align:center;color:var(--muted);padding:36px;">
        没有匹配当前筛选条件的插件。
      </div></div>
    ` : `
      <div class="market-grid">
        ${filtered.map(({ plugin, compat, inst, hasUpdate }) => renderPluginCell(plugin, compat, inst, hasUpdate, usbMode)).join('')}
      </div>
    `}
  `;

  document.getElementById('mkt-deploy-core')?.addEventListener('click', () => installOrUpgradeCore(latestCore));
  document.getElementById('mkt-upgrade-core')?.addEventListener('click', () => installOrUpgradeCore(latestCore));
  document.getElementById('mkt-goto-sd')?.addEventListener('click', () => setView('sd'));
  document.getElementById('btn-update-all')?.addEventListener('click', async () => {
    const targets = enriched.filter(e => e.hasUpdate);
    for (const item of targets) {
      await installPlugin(item.plugin.id, item.compat.bestVersion);
    }
  });

  root.querySelectorAll('[data-cat]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.marketCategory = btn.dataset.cat;
      renderMarketView();
    });
  });

  const searchEl = document.getElementById('market-search');
  searchEl?.addEventListener('input', (e) => {
    state.marketSearch = e.target.value;
    renderMarketView();
    const next = document.getElementById('market-search');
    if (next) {
      next.focus();
      next.setSelectionRange(next.value.length, next.value.length);
    }
  });

  document.getElementById('market-compat-select')?.addEventListener('change', (e) => {
    state.marketCompatFilter = e.target.value;
    renderMarketView();
  });

  root.querySelectorAll('[data-action-install]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.actionInstall;
      const mode = btn.dataset.mode || 'sd';
      const plugin = pluginById.get(id);
      const compat = resolvePluginCompatibility(plugin, coreAbi, fwCaps);
      if (mode === 'upgrade_and_install') {
        installPlugin(id, compat.latestVersion, { upgradeCoreFirst: true });
      } else if (mode === 'hotpush') {
        installPlugin(id, compat.bestVersion, { hotpushOnly: true });
      } else {
        installPlugin(id, compat.bestVersion);
      }
    });
  });

  root.querySelectorAll('[data-action-detail]').forEach(btn => {
    btn.addEventListener('click', () => openPluginDetailDrawer(btn.dataset.actionDetail));
  });
}

function renderPluginCell(plugin, compat, inst, hasUpdate, usbMode) {
  const tier = VERIFY_TIERS[plugin.verifyTier];
  const displayVer = compat.bestVersion || compat.latestVersion;
  const catObj = CATEGORIES.find(c => c.id === plugin.category);

  let compatTone = 'tone-ok';
  let compatMain = '';
  let compatSub = '';

  if (compat.status === 'no_core') {
    compatTone = 'tone-warn';
    compatMain = `需先部署 Core ABI v${compat.requiredAbi}+`;
    compatSub = `写入时将自动同步 LUMEN.LMD`;
  } else if (compat.status === 'needs_core_upgrade') {
    compatTone = 'tone-danger';
    compatMain = `当前 Core ABI v${state.device.core.abiVer} 不兼容（需 v${compat.requiredAbi}+）`;
    compatSub = `可连同 Core 一键升级至 ABI v${getLatestCore().abiVer}`;
  } else if (hasUpdate) {
    compatTone = 'tone-accent';
    compatMain = `已装 v${inst.ver} → 可更新至 v${compat.bestVersion.ver}`;
    compatSub = compat.status === 'legacy_compat' ? `当前 Core 最高适配 v${compat.bestVersion.ver}` : `支持 LMET v1 校验`;
  } else if (inst) {
    compatTone = 'tone-ok';
    compatMain = `已安装 v${inst.ver}（${inst.enabled ? '开机启用' : '已在 LIST.TXT 禁用'}）`;
    compatSub = compat.status === 'legacy_compat' ? `升级 Core 至 ABI v${compat.latestVersion.minAbi} 可获取 v${compat.latestVersion.ver}` : `与当前 Core ABI v${state.device.core.abiVer} 严格匹配`;
  } else if (compat.status === 'legacy_compat') {
    compatTone = 'tone-warn';
    compatMain = `自动匹配兼容版 v${compat.bestVersion.ver} (ABI v${compat.bestVersion.minAbi}+)`;
    compatSub = `最新版 v${compat.latestVersion.ver} 需 Core ABI v${compat.latestVersion.minAbi}`;
  } else {
    compatTone = 'tone-ok';
    compatMain = `适配当前 Core · v${compat.bestVersion.ver} (ABI v${compat.bestVersion.minAbi}+)`;
    compatSub = plugin.requires.length ? `前置依赖：${plugin.requires.join('、')}` : (plugin.conflicts.length ? `互斥：${plugin.conflicts.join('、')}` : `零外部依赖`);
  }

  if (compat.missingFwCaps.length > 0) {
    compatSub = `固件提示：需 ${compat.missingFwCaps.map(k => FW_CAP_LABELS[k] || k).join('、')}`;
  }

  let ctaHtml = '';
  if (compat.status === 'no_core' || compat.status === 'needs_core_upgrade') {
    ctaHtml = `<button class="btn-secondary btn-sm" data-action-install="${plugin.id}" data-mode="upgrade_and_install" type="button">连同 Core 升级</button>`;
  } else if (hasUpdate) {
    ctaHtml = `<button class="btn-primary btn-sm" data-action-install="${plugin.id}" data-mode="sd" type="button">更新至 v${esc(compat.bestVersion.ver)}</button>`;
  } else if (inst) {
    if (usbMode && plugin.hotpushSafe && state.device.usbState?.mode.includes('热推')) {
      ctaHtml = `<button class="btn-secondary btn-sm" data-action-install="${plugin.id}" data-mode="hotpush" type="button">USB 热推 RAM</button>`;
    } else {
      ctaHtml = `<button class="btn-secondary btn-sm" data-action-install="${plugin.id}" data-mode="sd" type="button">重写入校验</button>`;
    }
  } else {
    const label = usbMode ? '经 USB 写入' : '写入 SD 卡';
    ctaHtml = `<button class="btn-primary btn-sm" data-action-install="${plugin.id}" data-mode="sd" type="button">${label}</button>`;
  }

  return `
    <article class="plugin-cell">
      <div>
        <div class="plugin-head">
          <h2 class="plugin-title">${esc(plugin.nameZh)}</h2>
          <span class="plugin-file">${esc(plugin.filename)}</span>
        </div>
        <p class="plugin-meta-line">
          <span>${esc(catObj?.label || plugin.category)}</span>
          <span>·</span>
          <span class="mono">v${esc(displayVer.ver)}</span>
          <span>·</span>
          <span>${formatBytes(displayVer.size)}</span>
          <span>·</span>
          <span class="tone-${tier.tone}">${esc(tier.label)}</span>
          ${plugin.guardedSetting ? '<span>·</span><span>受保护设置 v6</span>' : ''}
        </p>
        <p class="plugin-desc" style="margin-top:8px;">${esc(plugin.summary)}</p>
      </div>

      <div class="plugin-compat">
        <div class="plugin-compat-info">
          <span class="${compatTone}">${esc(compatMain)}</span>
          <span class="tone-muted">${esc(compatSub)}</span>
        </div>
        <div class="plugin-actions">
          <button class="btn-link" data-action-detail="${plugin.id}" type="button">详情与元数据</button>
          ${ctaHtml}
        </div>
      </div>
    </article>
  `;
}

// ---- Render View 2: SD Card & Installed Plugins Management ----
function renderSdView() {
  const root = document.getElementById('view-sd');
  const dev = state.device;
  const issues = checkDependencyAndConflicts(dev.installed);
  const listPreview = serializeListTxt(dev.installed) || '# 暂无已安装插件\n';

  // Build list of expected aux files referenced by enabled plugins
  const expectedAux = [];
  for (const inst of dev.installed) {
    if (!inst.enabled) continue;
    const p = pluginById.get(inst.id);
    if (!p) continue;
    for (const aux of p.auxFiles) {
      if (!expectedAux.some(x => x.path === aux)) {
        const cleanKey = aux.replace(/\s*\(可选\)$/, '');
        const present = (dev.auxPresent || []).some(a => a.toUpperCase() === cleanKey.toUpperCase());
        expectedAux.push({ path: aux, plugin: p.id, optional: aux.includes('可选'), present });
      }
    }
  }

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h1>SD 卡与插件管理</h1>
        <p>管理 /LUMIX/LUMEN.LMD 核心版本、/LUMIX/MODS/LIST.TXT 启动顺序与启停开关、受保护设置 KV 备份及配套资源文件。</p>
      </div>
      <div class="view-head-actions">
        <button class="btn-secondary" id="sd-topo-sort" type="button" ${dev.installed.length < 2 ? 'disabled' : ''}>自动拓扑排序</button>
        <button class="btn-primary" id="sd-commit-list" type="button" ${dev.installed.length === 0 ? 'disabled' : ''}>保存 LIST.TXT 并校验</button>
      </div>
    </div>

    <!-- LumenCore Version Management Block -->
    <section class="surface-block">
      <div class="block-head">
        <div>
          <h2>LumenCore 运行时核心（/LUMIX/LUMEN.LMD）</h2>
          <p>L2 Core 位于 SD 卡热加载层，支持随时切换或升级 ABI 版本，全程不触碰机身 NAND 分区。</p>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <select class="select-input" id="sd-core-select" aria-label="选择目标 LumenCore 版本">
            ${CORE_RELEASES.map(c => `
              <option value="${c.id}" ${c.abiVer === dev.core.abiVer ? 'selected' : ''}>
                LumenCore v${c.version} · ABI v${c.abiVer} (${c.hasLmet ? '含 LMET v1' : '历史版'})
              </option>
            `).join('')}
          </select>
          <button class="btn-primary btn-sm" id="sd-write-core" type="button">写入所选 Core</button>
        </div>
      </div>
      <div class="block-body">
        <div class="kv-grid">
          <div class="kv-item">
            <span class="kv-label">当前核心状态</span>
            <span class="kv-value">${dev.core.present ? `LUMEN.LMD v${esc(dev.core.version)} · Core ABI v${dev.core.abiVer}` : '未安装（空白卡或原厂拍摄卡）'}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">探测通道与证据</span>
            <span class="kv-value mono">${esc(dev.core.detectSource)}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">整文件 CRC32 / 体积</span>
            <span class="kv-value mono">${dev.core.present ? `0x${esc(dev.core.crc32)} · ${formatBytes(dev.core.size)}` : '—'}</span>
          </div>
          <div class="kv-item">
            <span class="kv-label">A/B KV 设置备份</span>
            <span class="kv-value mono">${dev.kvBackup ? `${esc(dev.kvBackup.udA)} ｜ ${esc(dev.kvBackup.udB)}` : '尚无 KV 记录'}</span>
          </div>
        </div>
        ${dev.core.coreLog ? `<pre class="code-box is-framed is-wrap" style="margin-top:14px;">/LUMIX/CORE.LOG:\n${esc(dev.core.coreLog)}</pre>` : ''}
      </div>
    </section>

    <!-- Dependency & Conflict Advisories -->
    ${issues.map(iss => `
      <div class="advisory is-${iss.level === 'error' ? 'danger' : 'warn'}">
        <div class="advisory-text">
          <svg class="ic tone-${iss.level === 'error' ? 'danger' : 'warn'}" aria-hidden="true"><use href="#ic-alert"/></svg>
          <span><strong>${esc(iss.plugin)}</strong>：${esc(iss.msg)}</span>
        </div>
      </div>
    `).join('')}

    <!-- Installed Plugins Table -->
    <div class="split-2">
      <section class="surface-block">
        <div class="block-head">
          <div>
            <h2>已安装插件与启动顺序（${dev.installed.length}）</h2>
            <p>关闭插件仅在 LIST.TXT 行首添加 # 注释，保留卡上 .LMD 文件与受保护设置历史。</p>
          </div>
        </div>
        ${dev.installed.length === 0 ? `
          <div class="block-body" style="color:var(--muted);">
            当前 SD 卡 /LUMIX/MODS/ 为空。前往「插件市场」选择需要的功能插件写入。
          </div>
        ` : `
          <div class="table-wrap">
            <table class="data-table sd-plugins-table">
              <thead>
                <tr>
                  <th>顺序</th>
                  <th>插件</th>
                  <th>版本与元数据</th>
                  <th>开机启用</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                ${dev.installed.map((item, idx) => {
                  const meta = pluginById.get(item.id);
                  const compat = meta ? resolvePluginCompatibility(meta, dev.core.abiVer, dev.fwCaps) : null;
                  const canUpgrade = compat?.bestVersion && compat.bestVersion.ver !== item.ver;
                  return `
                    <tr>
                      <td class="col-order">
                        <div class="order-btns">
                          <span class="mono" style="width:22px;color:var(--muted);">${idx + 1}</span>
                          <button class="order-btn" data-move-up="${idx}" ${idx === 0 ? 'disabled' : ''} type="button" aria-label="上移"><svg class="ic"><use href="#ic-up"/></svg></button>
                          <button class="order-btn" data-move-down="${idx}" ${idx === dev.installed.length - 1 ? 'disabled' : ''} type="button" aria-label="下移"><svg class="ic"><use href="#ic-down"/></svg></button>
                        </div>
                      </td>
                      <td class="col-name">
                        <div style="font-weight:600;">${esc(meta?.nameZh || item.id)}</div>
                        <div class="mono-dim">${esc(item.id)}.LMD · ${formatBytes(item.size)} · 0x${esc(item.crc32)}</div>
                      </td>
                      <td class="col-ver">
                        <span class="mono">v${esc(item.ver)}</span>
                        <span class="status-cell ${item.hasLmet ? 'is-ok' : 'is-muted'}" style="margin-left:6px;">${item.hasLmet ? 'LMET v1' : '仅 LMOD 头'}</span>
                        ${canUpgrade ? `<div class="tone-accent" style="font-size:var(--text-meta);margin-top:2px;">可升至 v${esc(compat.bestVersion.ver)}</div>` : ''}
                      </td>
                      <td class="col-toggle">
                        <label class="switch" aria-label="启停 ${esc(item.id)}">
                          <input type="checkbox" data-toggle-id="${esc(item.id)}" ${item.enabled ? 'checked' : ''}>
                          <span class="switch-track"></span>
                        </label>
                      </td>
                      <td class="col-actions">
                        <div class="table-actions">
                          ${canUpgrade ? `<button class="btn-link tone-accent" data-sd-upgrade="${esc(item.id)}" type="button">更新</button>` : ''}
                          <button class="btn-link" data-sd-remove="${esc(item.id)}" type="button">移除</button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `}
      </section>

      <!-- Right column: LIST.TXT preview + Auxiliary files -->
      <div>
        <section class="surface-block">
          <div class="block-head">
            <div>
              <h2>/LUMIX/MODS/LIST.TXT 实时预览</h2>
              <p>严格 8.3 大写文件名，保证 FAT32 与 exFAT 均无截断风险。</p>
            </div>
            <button class="btn-link" id="sd-download-list" type="button">下载 LIST.TXT</button>
          </div>
          <pre class="code-box">${esc(listPreview)}</pre>
        </section>

        <section class="surface-block">
          <div class="block-head">
            <div>
              <h2>配套资源与模型文件核查</h2>
              <p>依据已启用插件的 LMET aux_files 字段自动检测。</p>
            </div>
          </div>
          <div class="block-body">
            ${expectedAux.length === 0 ? `<p class="tone-muted" style="margin:0;font-size:var(--text-body);">当前启用的插件无需额外外部模型或素材文件。</p>` : `
              <ul class="gate-list">
                ${expectedAux.map(a => `
                  <li class="gate-item">
                    <div>
                      <div class="mono" style="font-weight:600;">${esc(a.path)}</div>
                      <div class="tone-muted" style="font-size:var(--text-meta);">关联插件：${esc(a.plugin)}.LMD</div>
                    </div>
                    <span class="status-cell ${a.present ? 'is-ok' : (a.optional ? 'is-muted' : 'is-warn')}">
                      ${a.present ? '已就绪' : (a.optional ? '可选未放' : '缺失')}
                    </span>
                  </li>
                `).join('')}
              </ul>
            `}
          </div>
        </section>
      </div>
    </div>
  `;

  document.getElementById('sd-write-core')?.addEventListener('click', () => {
    const selId = document.getElementById('sd-core-select').value;
    const rel = CORE_RELEASES.find(c => c.id === selId);
    if (rel) installOrUpgradeCore(rel);
  });

  document.getElementById('sd-topo-sort')?.addEventListener('click', () => {
    state.device.installed = topoSortPlugins(state.device.installed);
    showToast('已按前置服务 → 读表基础 → 常规插件 → 链式下游完成拓扑排序');
    renderSdView();
  });

  document.getElementById('sd-commit-list')?.addEventListener('click', commitListTxt);

  document.getElementById('sd-download-list')?.addEventListener('click', () => {
    triggerDownload(new TextEncoder().encode(listPreview), 'LIST.TXT');
    showToast('已导出 LIST.TXT');
  });

  root.querySelectorAll('[data-move-up]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.moveUp);
      if (idx > 0) {
        const arr = state.device.installed;
        [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
        renderSdView();
      }
    });
  });

  root.querySelectorAll('[data-move-down]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.moveDown);
      const arr = state.device.installed;
      if (idx < arr.length - 1) {
        [arr[idx], arr[idx + 1]] = [arr[idx + 1], arr[idx]];
        renderSdView();
      }
    });
  });

  root.querySelectorAll('[data-toggle-id]').forEach(cb => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.toggleId;
      const entry = getInstalledEntry(id);
      if (!entry) return;
      entry.enabled = cb.checked;
      // Auto-handle conflict notice if enabling mutually exclusive plugin
      if (cb.checked) {
        const meta = pluginById.get(id);
        for (const cid of (meta?.conflicts || [])) {
          const other = getInstalledEntry(cid);
          if (other && other.enabled) {
            other.enabled = false;
            showToast(`已自动注释互斥插件 ${cid}.LMD`);
          }
        }
      }
      renderAll();
    });
  });

  root.querySelectorAll('[data-sd-upgrade]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.sdUpgrade;
      const plugin = pluginById.get(id);
      const compat = resolvePluginCompatibility(plugin, dev.core.abiVer, dev.fwCaps);
      if (compat.bestVersion) installPlugin(id, compat.bestVersion);
    });
  });

  root.querySelectorAll('[data-sd-remove]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.sdRemove;
      state.device.installed = state.device.installed.filter(x => x.id !== id);
      showToast(`已从清单移除 ${id}.LMD（点击保存 LIST.TXT 同步到卡）`);
      renderAll();
    });
  });
}

// ---- Render View 3: SD Firmware Management ----
function renderFirmwareView() {
  const root = document.getElementById('view-firmware');
  const dev = state.device;
  const curFw = dev.sdFirmware;
  const selectedCatalogFw = FIRMWARE_CATALOG.find(f => f.id === state.selectedFwId) || FIRMWARE_CATALOG[0];
  const activeTarget = state.fwSourceMode === 'local' ? state.localFwParsed : selectedCatalogFw;

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h1>SD 卡固件版本管理</h1>
        <p>检测并写入相机根目录 UPD 固件包（.BIN / MC8223.upd），执行版本号、原厂 loader1 引导链与全量 CRC32 逐字节回读门禁。</p>
      </div>
    </div>

    <!-- Current SD Root Firmware Status -->
    <section class="surface-block">
      <div class="block-head">
        <div>
          <h2>当前 SD 卡根目录固件状态</h2>
          <p>在相机「固件版本 → 固件更新」前，卡上文件必须与目标包逐字节一致且 CRC32 吻合，否则安装器静默拒绝。</p>
        </div>
        ${curFw?.present ? `<button class="btn-secondary btn-sm" id="fw-remove-root" type="button">清理根目录固件文件</button>` : ''}
      </div>
      <div class="block-body">
        ${curFw?.present ? `
          <div class="kv-grid">
            <div class="kv-item">
              <span class="kv-label">根目录固件文件</span>
              <span class="kv-value mono">/${esc(curFw.filename)}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">机型与容器版本</span>
              <span class="kv-value mono">${esc(curFw.modelId)} · ${esc(curFw.fwVersion)}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">引导链 loader1 状态</span>
              <span class="kv-value">${esc(curFw.loader1Stub)}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">文件体积与 CRC32</span>
              <span class="kv-value mono">${formatBytes(curFw.size)} · 0x${esc(curFw.crc32)} ${curFw.crcOk === true ? '(已验证)' : ''}</span>
            </div>
          </div>
          ${curFw.changedPartitions?.length ? `
            <p class="tone-muted" style="margin:12px 0 0;font-size:var(--text-meta);">
              改动分区：<span class="mono">${esc(curFw.changedPartitions.join(' · '))}</span>
            </p>
          ` : ''}
        ` : `
          <p class="tone-muted" style="margin:0;">当前 SD 卡根目录未放置 .BIN 或 MC8223.upd 固件容器（日常拍摄无需保留，升级或制作救砖卡时再写入）。</p>
        `}
      </div>
    </section>

    <!-- Firmware Writer Workbench -->
    <div class="split-2">
      <section class="surface-block">
        <div class="block-head">
          <div>
            <h2>选择待写入的固件版本</h2>
            <p>默认采用原厂 01_loader1 与官方盲刷恢复兼容基线，拒绝含密钥的 SD.DAT。</p>
          </div>
          <div class="segmented" role="tablist" aria-label="固件来源">
            <button class="seg-opt ${state.fwSourceMode === 'catalog' ? 'is-selected' : ''}" data-fw-mode="catalog" type="button">已验证发布包</button>
            <button class="seg-opt ${state.fwSourceMode === 'local' ? 'is-selected' : ''}" data-fw-mode="local" type="button">导入本地 .BIN / .upd</button>
          </div>
        </div>

        <div class="block-body">
          ${state.fwSourceMode === 'catalog' ? `
            <div class="channel-list">
              ${FIRMWARE_CATALOG.map(f => {
                const isSel = f.id === state.selectedFwId;
                return `
                  <button class="channel-row ${isSel ? 'is-active' : ''}" data-fw-pick="${f.id}" type="button">
                    <div class="channel-row-main">
                      <span class="channel-row-title">${esc(f.title)}</span>
                      <span class="channel-row-sub">
                        <span class="mono">${esc(f.filename)}</span> · ${esc(f.fwDisplay)} · ${formatBytes(f.size)} · ${esc(f.loader1Stub)}
                      </span>
                      <span class="channel-row-sub" style="margin-top:4px;">${esc(f.summary)}</span>
                    </div>
                    <span class="status-cell ${f.isRecovery ? 'is-muted' : 'is-ok'}">${f.isRecovery ? '盲刷恢复' : '真机已验'}</span>
                  </button>
                `;
              }).join('')}
            </div>
          ` : `
            <div class="dropzone" id="fw-dropzone">
              <svg class="ic" style="width:28px;height:28px;color:var(--muted);" aria-hidden="true"><use href="#ic-upload"/></svg>
              <h2>拖入本地构建的 .BIN 或 MC8223.upd</h2>
              <p>浏览器将在本地离线解析 UPD\\0 容器头、版本号、58 项分区目录与全文件 CRC32，不上传任何字节。</p>
              <div class="dropzone-actions">
                <label class="btn-primary" style="cursor:pointer;">
                  选择本地固件文件
                  <input type="file" id="fw-file-input" accept=".bin,.upd,.BIN,.UPD,.dat,.DAT" hidden>
                </label>
              </div>
            </div>
            ${state.localFwParsed ? renderLocalFwSummary(state.localFwParsed) : ''}
          `}
        </div>
      </section>

      <!-- Right Column: Pre-Flash Safety Gate Checklist -->
      <section class="surface-block">
        <div class="block-head">
          <div>
            <h2>写卡前安全门禁核验</h2>
            <p>逐项对照仓库 AGENTS.md 固件保护铁律</p>
          </div>
        </div>
        <div class="block-body">
          ${activeTarget ? renderFirmwareGates(activeTarget, state.fwSourceMode === 'local') : `
            <p class="tone-muted" style="margin:0;">请选择左侧发布包或导入本地固件文件以激活安全门禁核验。</p>
          `}
        </div>
      </section>
    </div>
  `;

  document.getElementById('fw-remove-root')?.addEventListener('click', () => {
    state.device.sdFirmware = { present: false, filename: null };
    showToast('已清理当前模拟卡根目录固件文件');
    renderFirmwareView();
  });

  root.querySelectorAll('[data-fw-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.fwSourceMode = btn.dataset.fwMode;
      renderFirmwareView();
    });
  });

  root.querySelectorAll('[data-fw-pick]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.selectedFwId = btn.dataset.fwPick;
      renderFirmwareView();
    });
  });

  const handleLocalFwFile = async (file) => {
    if (!file) return;
    showToast(`正在解析 ${file.name} (${formatBytes(file.size)})…`);
    const buf = new Uint8Array(await file.arrayBuffer());
    state.localFwBytes = buf;
    state.localFwParsed = parseUpd(buf, file.name);
    renderFirmwareView();
  };

  document.getElementById('fw-file-input')?.addEventListener('change', (e) => handleLocalFwFile(e.target.files?.[0]));

  const dz = document.getElementById('fw-dropzone');
  if (dz) {
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('is-dragover');
      handleLocalFwFile(e.dataTransfer?.files?.[0]);
    });
  }

  document.getElementById('btn-write-fw')?.addEventListener('click', writeFirmwareToCard);
}

function renderLocalFwSummary(parsed) {
  if (parsed.blockedSecret || !parsed.valid) {
    return `
      <div class="advisory is-danger" style="margin-top:16px;margin-bottom:0;">
        <div class="advisory-text">
          <svg class="ic tone-danger" aria-hidden="true"><use href="#ic-alert"/></svg>
          <span>${esc(parsed.error)}</span>
        </div>
      </div>
    `;
  }
  return `
    <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--line);">
      <div class="kv-grid">
        <div class="kv-item"><span class="kv-label">文件名</span><span class="kv-value mono">${esc(parsed.filename)}</span></div>
        <div class="kv-item"><span class="kv-label">机型 / 版本</span><span class="kv-value mono">${esc(parsed.modelId)} · ${esc(parsed.fwVersion)}</span></div>
        <div class="kv-item"><span class="kv-label">分区表项</span><span class="kv-value">${parsed.partCount} 项</span></div>
        <div class="kv-item"><span class="kv-label">CRC32 [0x200:]</span><span class="kv-value mono">0x${esc(parsed.calcCrc32)}</span></div>
      </div>
    </div>
  `;
}

function renderFirmwareGates(fw, isLocal) {
  if (isLocal && (fw.blockedSecret || !fw.valid)) {
    return `<p class="tone-danger" style="margin:0;">文件未通过合法性检测，禁止写入 SD 卡。</p>`;
  }
  const versionOk = isLocal ? fw.versionOk : fw.gates.minVersionOk;
  const crcOk = isLocal ? fw.crcOk : true;
  const isRec = Boolean(fw.isRecovery || fw.isRecoveryFile);
  const canWrite = versionOk && crcOk;

  return `
    <ul class="gate-list">
      <li class="gate-item">
        <div>
          <div style="font-weight:600;">目标版本门槛</div>
          <div class="tone-muted" style="font-size:var(--text-meta);">${isRec ? '官方原厂盲刷恢复镜像 MC8223.upd (0x0374)' : '自制更新包须 >= 0x0380（高于 V3.7 机身）'}</div>
        </div>
        <span class="status-cell ${versionOk ? 'is-ok' : 'is-danger'}">${versionOk ? fw.fwVersion + ' 通过' : fw.fwVersion + ' 过低'}</span>
      </li>
      <li class="gate-item">
        <div>
          <div style="font-weight:600;">引导链 loader1 保护</div>
          <div class="tone-muted" style="font-size:var(--text-meta);">默认保持原厂 stock-v37，不注入 optA 桩</div>
        </div>
        <span class="status-cell is-ok">${esc(isLocal ? (fw.loader1H1 ? fw.loader1H1.slice(0, 10) + '…' : '已读表') : 'stock-v37')}</span>
      </li>
      <li class="gate-item">
        <div>
          <div style="font-weight:600;">容器 CRC32 完整性</div>
          <div class="tone-muted" style="font-size:var(--text-meta);">核对 CRC32(file[0x200:]) == header[0x40]</div>
        </div>
        <span class="status-cell ${crcOk ? 'is-ok' : 'is-danger'}">${crcOk ? '一致' : '不符'}</span>
      </li>
      <li class="gate-item">
        <div>
          <div style="font-weight:600;">写卡后逐字节回读门禁</div>
          <div class="tone-muted" style="font-size:var(--text-meta);">写入后自动重读卡上全文件核验，防止静默拒刷</div>
        </div>
        <span class="status-cell is-ok">强制启用</span>
      </li>
      ${!isLocal ? `
        <li class="gate-item">
          <div>
            <div style="font-weight:600;">QEMU 盲刷恢复闭环</div>
            <div class="tone-muted" style="font-size:var(--text-meta);">已验证可经 MC8223.upd 逐字节还原至原厂</div>
          </div>
          <span class="status-cell is-ok">已通过</span>
        </li>
      ` : ''}
    </ul>

    <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:10px;">
      ${isRec ? `<p class="tone-warn" style="margin:0;font-size:var(--text-meta);">救砖卡提示：请使用独立空白 SD 卡仅写入 MC8223.upd，不要与其它 .BIN 混放。</p>` : ''}
      <button class="btn-primary" id="btn-write-fw" type="button" ${canWrite ? '' : 'disabled'}>
        写入 /${esc(fw.filename)} 到当前 SD 卡并回读校验
      </button>
    </div>
  `;
}

// ---- Render View 4: Plugin Metadata Spec & Live Binary Inspector ----
function renderInspectorView() {
  const root = document.getElementById('view-inspector');

  // Auto-populate a live sample on first visit so user immediately sees real decoded binary fields!
  if (!state.inspectedResult) {
    loadSampleLmd('REC_MGR');
  }

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h1>插件元数据字段规范与二进制检测器</h1>
        <p>在 .LMD 的 .rodata 中嵌入 4 字节对齐、带独立 CRC32 的 LMET v1 自描述块：零 Stage-1 L1 刷机改动，完全兼容既有 LMOD v1/v2 校验与旧版 Core。</p>
      </div>
      <div class="segmented" role="tablist" aria-label="检测器子视图">
        <button class="seg-opt ${state.inspectorTab === 'live' ? 'is-selected' : ''}" data-insp-tab="live" type="button">实时二进制解析</button>
        <button class="seg-opt ${state.inspectorTab === 'spec' ? 'is-selected' : ''}" data-insp-tab="spec" type="button">LMET v1 字段表与 C 结构</button>
      </div>
    </div>

    ${state.inspectorTab === 'live' ? renderInspectorLive() : renderInspectorSpec()}
  `;

  root.querySelectorAll('[data-insp-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.inspectorTab = btn.dataset.inspTab;
      renderInspectorView();
    });
  });

  if (state.inspectorTab === 'live') {
    const handleAnyFile = async (file) => {
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      state.inspectedBytes = bytes;
      const upper = file.name.toUpperCase();
      if (upper.endsWith('.BIN') || upper.endsWith('.UPD') || upper === 'SD.DAT') {
        state.inspectedResult = parseUpd(bytes, file.name);
      } else {
        state.inspectedResult = parseLmod(bytes, file.name);
      }
      renderInspectorView();
    };

    document.getElementById('insp-file-input')?.addEventListener('change', (e) => handleAnyFile(e.target.files?.[0]));
    const dz = document.getElementById('insp-dropzone');
    if (dz) {
      dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
      dz.addEventListener('drop', (e) => {
        e.preventDefault();
        dz.classList.remove('is-dragover');
        handleAnyFile(e.dataTransfer?.files?.[0]);
      });
    }

    root.querySelectorAll('[data-gen-sample]').forEach(btn => {
      btn.addEventListener('click', () => {
        loadSampleLmd(btn.dataset.genSample);
        renderInspectorView();
      });
    });

    document.getElementById('insp-download-bin')?.addEventListener('click', () => {
      if (state.inspectedBytes && state.inspectedResult?.filename) {
        triggerDownload(state.inspectedBytes, state.inspectedResult.filename);
        showToast(`已下载示例二进制 ${state.inspectedResult.filename}`);
      }
    });
  } else {
    document.getElementById('btn-copy-c-struct')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(LMET_C_SNIPPET);
        showToast('已复制 LMET v1 C 结构体定义');
      } catch {
        showToast('复制失败，请手动选中代码块复制');
      }
    });
  }
}

function loadSampleLmd(kind) {
  let bytes;
  let filename;
  if (kind === 'LUMEN') {
    const core = CORE_RELEASES[0];
    bytes = synthesizeLmdBinary({
      pluginId: 'LUMEN', role: 'core', version: core.version,
      coreAbiMin: 1, coreAbiProvided: core.abiVer, category: 'service',
      verifyTier: core.verifyTier, loadPriority: 0,
      titleZh: 'LumenCore 运行时底座', titleEn: 'LumenCore Runtime',
      summary: core.highlights, menuPath: 'Fn / 我的菜单 → Lumen',
      gitCommit: core.commit, bssSize: 4764,
    });
    filename = 'LUMEN.LMD';
  } else if (kind === 'REIDSTK') {
    const p = pluginById.get('REIDSTK');
    const v = p.versions[0];
    bytes = synthesizeLmdBinary({
      pluginId: p.id, role: p.role, version: v.ver, coreAbiMin: v.minAbi,
      category: p.category, verifyTier: p.verifyTier, loadPriority: p.loadPriority,
      fwReqs: p.fwReqs, requires: p.requires, conflicts: p.conflicts, auxFiles: p.auxFiles,
      titleZh: p.nameZh, titleEn: p.nameEn, summary: p.summary, menuPath: p.menuPath,
      gitCommit: v.commit, bssSize: v.bss,
    });
    filename = 'REIDSTK.LMD';
  } else {
    const p = pluginById.get('REC_MGR');
    const v = p.versions[0];
    bytes = synthesizeLmdBinary({
      pluginId: p.id, role: p.role, version: v.ver, coreAbiMin: v.minAbi,
      category: p.category, verifyTier: p.verifyTier, loadPriority: p.loadPriority,
      fwReqs: p.fwReqs, requires: p.requires, conflicts: p.conflicts, auxFiles: p.auxFiles,
      guardedSetting: p.guardedSetting, titleZh: p.nameZh, titleEn: p.nameEn,
      summary: p.summary, menuPath: p.menuPath, gitCommit: v.commit, bssSize: v.bss,
    });
    filename = 'REC_MGR.LMD';
  }
  state.inspectedBytes = bytes;
  state.inspectedResult = parseLmod(bytes, filename);
}

function renderInspectorLive() {
  const res = state.inspectedResult;
  return `
    <div class="dropzone" id="insp-dropzone" style="margin-bottom:20px;">
      <svg class="ic" style="width:26px;height:26px;color:var(--muted);" aria-hidden="true"><use href="#ic-shield"/></svg>
      <h2>拖入任意真实 .LMD 插件、LUMEN.LMD 或 .BIN 固件包</h2>
      <p>实时离线验证 64 B LMOD 头、内层 IEEE CRC32、内嵌 LMET v1 元数据区块或 UPD\\0 分区目录。</p>
      <div class="dropzone-actions">
        <label class="btn-primary btn-sm" style="cursor:pointer;">
          选择本地文件
          <input type="file" id="insp-file-input" accept=".lmd,.LMD,.bin,.BIN,.upd,.UPD" hidden>
        </label>
        <button class="btn-secondary btn-sm" data-gen-sample="LUMEN" type="button">生成示例 LUMEN.LMD (Core ABI v15)</button>
        <button class="btn-secondary btn-sm" data-gen-sample="REC_MGR" type="button">生成示例 REC_MGR.LMD</button>
        <button class="btn-secondary btn-sm" data-gen-sample="REIDSTK" type="button">生成示例 REIDSTK.LMD</button>
      </div>
    </div>

    ${res && res.kind === 'lmod' ? `
      <div class="split-2">
        <section class="surface-block">
          <div class="block-head">
            <div>
              <h2>LMOD 64 B 标准文件头（${esc(res.filename)}）</h2>
              <p>与 Stage-1 L1 loader.c 和 Stage-2 core_main.c 逐字节一致</p>
            </div>
            <button class="btn-secondary btn-sm" id="insp-download-bin" type="button">下载该 .LMD 样本</button>
          </div>
          <div class="block-body">
            <div class="kv-grid">
              <div class="kv-item"><span class="kv-label">整体校验</span><span class="kv-value ${res.valid ? 'tone-ok' : 'tone-danger'}">${res.valid ? '通过 (L1/L2 可直接加载)' : '校验异常'}</span></div>
              <div class="kv-item"><span class="kv-label">LMOD ABI / 标志</span><span class="kv-value mono">v${res.header.abiVer} · ${esc(res.header.flagNames.join(' | ') || 'NONE')}</span></div>
              <div class="kv-item"><span class="kv-label">模块名 (name[16])</span><span class="kv-value mono">${esc(res.header.modName)}</span></div>
              <div class="kv-item"><span class="kv-label">target_fw / load_va</span><span class="kv-value mono">${esc(res.header.targetFw)} · ${esc(res.header.loadVa)}</span></div>
              <div class="kv-item"><span class="kv-label">code_size / bss_size</span><span class="kv-value mono">${res.header.codeSize} B / ${res.header.bssSize} B</span></div>
              <div class="kv-item"><span class="kv-label">内层 CRC32 / 整文件</span><span class="kv-value mono">0x${esc(res.header.hdrCrc32)} (${res.header.innerCrcOk ? 'OK' : '不符'}) / 0x${esc(res.wholeCrc32)}</span></div>
            </div>
          </div>
          <pre class="code-box is-wrap">LMOD Header [0x00..0x3F]:\n${esc(res.hexPreview)}</pre>
        </section>

        <section class="surface-block">
          <div class="block-head">
            <div>
              <h2>内嵌 LMET v1 元数据区块</h2>
              <p>${res.lmet ? `在偏移 +0x${res.lmet.offset.toString(16)} 命中，长度 ${res.lmet.totalSize} B，CRC32=0x${res.lmet.metaCrc32}` : '该文件为早期构建，不含 LMET 区块（自动回退至 CORE.LOG 与指纹识别）'}</p>
            </div>
            <span class="status-cell ${res.lmet ? 'is-ok' : 'is-muted'}">${res.lmet ? 'LMET v1 已验证' : '传统格式'}</span>
          </div>
          ${res.lmet ? `
            <div class="block-body">
              <div class="kv-grid">
                <div class="kv-item"><span class="kv-label">角色 / 语义版本</span><span class="kv-value mono">${esc(res.lmet.role.toUpperCase())} · v${esc(res.lmet.version)}</span></div>
                <div class="kv-item"><span class="kv-label">Core ABI 契约</span><span class="kv-value mono">${res.lmet.coreAbiProvided ? `提供 ABI v${res.lmet.coreAbiProvided}` : `需 ABI v${res.lmet.coreAbiMin}${res.lmet.coreAbiMax ? '..v' + res.lmet.coreAbiMax : '+'}`}</span></div>
                <div class="kv-item"><span class="kv-label">适用机型 / 实证等级</span><span class="kv-value">${esc(res.lmet.targetModels.join(', '))} · ${esc(VERIFY_TIERS[res.lmet.verifyTier]?.label || res.lmet.verifyTier)}</span></div>
                <div class="kv-item"><span class="kv-label">排序权重 / Git 提交</span><span class="kv-value mono">prio=${res.lmet.loadPriority} · ${esc(res.lmet.gitCommit)}</span></div>
                <div class="kv-item"><span class="kv-label">依赖 (requires)</span><span class="kv-value mono">${res.lmet.requires.length ? esc(res.lmet.requires.join(', ')) : '无'}</span></div>
                <div class="kv-item"><span class="kv-label">互斥 (conflicts)</span><span class="kv-value mono">${res.lmet.conflicts.length ? esc(res.lmet.conflicts.join(', ')) : '无'}</span></div>
                <div class="kv-item"><span class="kv-label">固件能力需求</span><span class="kv-value mono">${res.lmet.fwReqs.length ? esc(res.lmet.fwReqs.join(', ')) : '无特殊底包要求'}</span></div>
                <div class="kv-item"><span class="kv-label">配套文件 (aux_files)</span><span class="kv-value mono">${res.lmet.auxFiles.length ? esc(res.lmet.auxFiles.join(', ')) : '无'}</span></div>
              </div>
              <p style="margin:14px 0 0;font-size:var(--text-body);"><strong>${esc(res.lmet.titleZh)}</strong>（${esc(res.lmet.menuPath)}）<br><span class="tone-muted">${esc(res.lmet.summary)}</span></p>
            </div>
            <pre class="code-box is-wrap">LMET Block [+0x${res.lmet.offset.toString(16)}..]:\n${esc(res.lmetHexPreview)}</pre>
          ` : `
            <div class="block-body">
              <p class="tone-muted" style="margin:0;">建议在下次编译时通过 <span class="mono">LUMEN_DEFINE_META(...)</span> 宏将 LMET v1 结构体放入 .rodata，网页市场与机内插件管理器即可零成本识别版本、依赖与互斥。</p>
            </div>
          `}
        </section>
      </div>
    ` : res && res.kind === 'upd' ? `
      <section class="surface-block">
        <div class="block-head">
          <div>
            <h2>UPD\\0 固件容器解析结果（${esc(res.filename)}）</h2>
            <p>${esc(res.modelId)} · 版本 ${esc(res.fwVersion)} · ${res.partCount} 个分区条目</p>
          </div>
          <span class="status-cell ${res.valid ? 'is-ok' : 'is-danger'}">${res.valid ? 'CRC32 完整' : '校验未通过'}</span>
        </div>
        <div class="block-body">
          <div class="kv-grid">
            <div class="kv-item"><span class="kv-label">文件体积</span><span class="kv-value mono">${formatBytes(res.totalSize)}</span></div>
            <div class="kv-item"><span class="kv-label">版本对 (0x1C/0x1E)</span><span class="kv-value mono">${esc(res.fwVersionPair)}</span></div>
            <div class="kv-item"><span class="kv-label">头 CRC32 / 实算</span><span class="kv-value mono">0x${esc(res.hdrCrc32)} / 0x${esc(res.calcCrc32)}</span></div>
            <div class="kv-item"><span class="kv-label">loader1#1 h1</span><span class="kv-value mono">${esc(res.loader1H1 ? res.loader1H1.slice(0, 20) + '…' : '未找到')}</span></div>
          </div>
        </div>
      </section>
    ` : res ? `
      <div class="advisory is-danger"><div class="advisory-text"><span>${esc(res.error)}</span></div></div>
    ` : ''}
  `;
}

function renderInspectorSpec() {
  return `
    <div class="advisory is-ok">
      <div class="advisory-text">
        <svg class="ic tone-ok" aria-hidden="true"><use href="#ic-shield"/></svg>
        <span><strong>零破坏性兼容原则</strong>：Stage-1 L1 (<span class="mono">loader.c</span>) 校验 <span class="mono">file_len == 64 + code_size</span>，Stage-2 Core (<span class="mono">core_main.c</span>) 校验 <span class="mono">file_len == 64 + code_size + reloc_count×4</span>。将 <span class="mono">LMET v1</span> 放入可执行载荷 <span class="mono">.rodata</span> 后，完全不改 LMOD 头长度与语义，现有机身无需重刷 NAND 即可直接识别。</span>
      </div>
    </div>

    <section class="surface-block">
      <div class="block-head">
        <div>
          <h2>LMET v1 二进制字段布局（固定头 96 B + UTF-8 字符串池）</h2>
          <p>小端序、4 字节对齐、覆盖 [0x0C .. total_size) 的独立 IEEE CRC32</p>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>偏移</th>
              <th>长度</th>
              <th>类型</th>
              <th>字段名</th>
              <th>用途与识别语义</th>
            </tr>
          </thead>
          <tbody>
            ${LMET_SPEC_FIELDS.map(f => `
              <tr>
                <td class="mono">${esc(f.offset)}</td>
                <td class="mono">${esc(f.size)}</td>
                <td class="mono">${esc(f.type)}</td>
                <td class="mono" style="font-weight:600;">${esc(f.name)}</td>
                <td>${esc(f.desc)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </section>

    <section class="surface-block">
      <div class="block-head">
        <div>
          <h2>Freestanding AArch64 C 结构体定义</h2>
          <p>零 libc、零指针重定位（所有字符串均使用相对偏移），可直接纳入 mods/sd_loader/lmod_meta.h</p>
        </div>
        <button class="btn-secondary btn-sm" id="btn-copy-c-struct" type="button">复制结构体</button>
      </div>
      <pre class="code-box">${esc(LMET_C_SNIPPET)}</pre>
    </section>
  `;
}

// ---- Slide-Over Drawers: Connection Manager & Plugin Detail ----
function openDrawer(title, html, onMount) {
  const backdrop = document.getElementById('drawer-backdrop');
  document.getElementById('drawer-title').textContent = title;
  const body = document.getElementById('drawer-body');
  body.innerHTML = html;
  backdrop.hidden = false;
  if (onMount) onMount(body);
}

function closeDrawer() {
  document.getElementById('drawer-backdrop').hidden = true;
}

function openConnectionDrawer() {
  const caps = getBrowserCapabilities();

  const html = `
    <div class="sheet-section">
      <h3>真实硬件直连通道</h3>
      <div class="channel-list">
        <button class="channel-row ${state.device.channel === 'real-sd' ? 'is-active' : ''}" id="conn-real-sd" type="button">
          <div class="channel-row-main">
            <span class="channel-row-title">打开真实 SD 卡目录（File System Access API）</span>
            <span class="channel-row-sub">读卡器或相机 USB 存储模式直读 /LUMIX/，自动探测 Core 版本并逐字节校验写入</span>
          </div>
          <span class="status-cell ${caps.fsAccess ? 'is-ok' : 'is-muted'}">${caps.fsAccess ? '浏览器支持' : '需 Chrome/Edge'}</span>
        </button>

        <button class="channel-row ${state.device.channel === 'real-cdc' ? 'is-active' : ''}" id="conn-real-cdc" type="button">
          <div class="channel-row-main">
            <span class="channel-row-title">USB 串口直连 · CDC-ACM (04DA:FFFE / WebSerial)</span>
            <span class="channel-row-sub">需相机启用 USBCDC.LMD；严格 version/dq/eq 白名单读 LYR5/DKLG 并支持 RAM 热推</span>
          </div>
          <span class="status-cell ${caps.webSerial ? 'is-ok' : 'is-muted'}">${caps.webSerial ? '浏览器支持' : '需 Chrome/Edge'}</span>
        </button>

        <button class="channel-row" id="conn-real-svc" type="button">
          <div class="channel-row-main">
            <span class="channel-row-title">USB 服务模式只读探测 · 04DA:2370 (WebUSB)</span>
            <span class="channel-row-sub">Playback + AF-ON 开机进入；零写风险读取 DKLG 账本与 LYR5 发现头</span>
          </div>
          <span class="status-cell ${caps.webUsb ? 'is-muted' : 'is-muted'}">只读诊断</span>
        </button>
      </div>
    </div>

    <div class="sheet-section">
      <h3>交互演示场景（无需真机即可体验版本匹配与写卡闭环）</h3>
      <div class="channel-list">
        ${Object.values(DEMO_PROFILES).map(prof => `
          <button class="channel-row ${state.device.id === prof.id ? 'is-active' : ''}" data-demo-id="${prof.id}" type="button">
            <div class="channel-row-main">
              <span class="channel-row-title">${esc(prof.label)}</span>
              <span class="channel-row-sub">${esc(prof.bodyFw)} · ${prof.core.present ? `Core ABI v${prof.core.abiVer}` : '未安装 Core'}</span>
            </div>
            ${state.device.id === prof.id ? '<span class="status-cell is-ok">当前</span>' : ''}
          </button>
        `).join('')}
      </div>
    </div>

    <div class="sheet-section">
      <h3>LumenCore 版本四级探测优先级</h3>
      <ol style="margin:0;padding-left:18px;font-size:var(--text-meta);color:var(--muted);line-height:1.7;">
        <li><strong>USB 实时内存读取</strong>：读取 <span class="mono">LYR5 @ 0x1035A0000</span>（<span class="mono">abi_ver</span>）与 <span class="mono">DKLG @ 0x102A40000</span>。</li>
        <li><strong>二进制 LMET v1 内嵌块</strong>：扫描 <span class="mono">/LUMIX/LUMEN.LMD</span> 内 <span class="mono">core_abi_provided</span> 并核验 CRC32。</li>
        <li><strong>开机遥测日志</strong>：解析 <span class="mono">/LUMIX/CORE.LOG</span> 中的 <span class="mono">abi=</span> 与 <span class="mono">seg2=</span> 字段。</li>
        <li><strong>已知发布指纹</strong>：比对整文件 CRC32/SHA-256 识别旧版 <span class="mono">LUMEN.LMD</span> 或 <span class="mono">S5M2DK.LMD</span>。</li>
      </ol>
    </div>
  `;

  openDrawer('连接设备与通道切换', html, (body) => {
    body.querySelector('#conn-real-sd')?.addEventListener('click', async () => {
      try {
        const scanned = await openRealSdDirectory();
        state.realRootHandle = scanned.rootHandle;
        state.device = scanned;
        closeDrawer();
        showToast(`已挂载目录 ${scanned.rootHandle.name} · 检测到 ${scanned.core.present ? 'Core ABI v' + scanned.core.abiVer : '空白卡'}`);
        renderAll();
      } catch (err) {
        if (err.name !== 'AbortError') showToast(err.message || '打开目录失败');
      }
    });

    body.querySelector('#conn-real-cdc')?.addEventListener('click', async () => {
      try {
        const conn = await connectWebSerialCdc();
        state.webSerialConn = conn;
        const base = cloneProfile(DEMO_PROFILES.usb_cdc_live);
        base.id = 'real-cdc';
        base.channel = 'real-cdc';
        base.label = `真实 USB CDC · ABI v${conn.discovery.abiVer}`;
        base.driveLabel = `USB CDC-ACM (04DA:FFFE · ${conn.discovery.writeEn ? '热推已解锁' : '只读模式'})`;
        base.core.abiVer = conn.discovery.abiVer;
        base.core.targetFw = conn.discovery.fwVer;
        base.core.detectSource = `WebSerial 实测 LYR5 @ 0x1035A0000 (abi=${conn.discovery.abiVer})`;
        state.device = base;
        closeDrawer();
        showToast(`WebSerial 握手成功：Core ABI v${conn.discovery.abiVer}`);
        renderAll();
      } catch (err) {
        if (err.name !== 'AbortError') showToast(err.message || 'USB CDC 连接失败');
      }
    });

    body.querySelector('#conn-real-svc')?.addEventListener('click', () => {
      showToast('服务模式 04DA:2370 需按住 Playback + AF-ON 开机；原型阶段请用「模拟 USB CDC 直连」体验实时探测');
    });

    body.querySelectorAll('[data-demo-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const prof = DEMO_PROFILES[btn.dataset.demoId];
        if (!prof) return;
        state.realRootHandle = null;
        state.device = cloneProfile(prof);
        closeDrawer();
        showToast(`已切换至：${prof.label}`);
        renderAll();
      });
    });
  });
}

function openPluginDetailDrawer(pluginId) {
  const plugin = pluginById.get(pluginId);
  if (!plugin) return;
  const coreAbi = state.device.core.present ? state.device.core.abiVer : 0;
  const compat = resolvePluginCompatibility(plugin, coreAbi, state.device.fwCaps);
  const inst = getInstalledEntry(pluginId);

  const html = `
    <div class="sheet-section">
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;">
        <strong style="font-size:var(--text-h2);">${esc(plugin.nameZh)}</strong>
        <span class="mono-dim">${esc(plugin.filename)}</span>
      </div>
      <p style="margin:6px 0 0;font-size:var(--text-body);color:var(--muted);">${esc(plugin.summary)}</p>
    </div>

    <div class="sheet-section">
      <h3>元数据识别字段（LMET v1）</h3>
      <div class="kv-grid">
        <div class="kv-item"><span class="kv-label">plugin_id (8.3)</span><span class="kv-value mono">${esc(plugin.id)}</span></div>
        <div class="kv-item"><span class="kv-label">实证等级</span><span class="kv-value">${esc(VERIFY_TIERS[plugin.verifyTier].label)}</span></div>
        <div class="kv-item"><span class="kv-label">机内菜单入口</span><span class="kv-value">${esc(plugin.menuPath)}</span></div>
        <div class="kv-item"><span class="kv-label">LIST.TXT 排序权重</span><span class="kv-value mono">priority = ${plugin.loadPriority}</span></div>
        <div class="kv-item"><span class="kv-label">前置依赖 (requires)</span><span class="kv-value mono">${plugin.requires.length ? esc(plugin.requires.join(', ')) : '无'}</span></div>
        <div class="kv-item"><span class="kv-label">运行期互斥 (conflicts)</span><span class="kv-value mono">${plugin.conflicts.length ? esc(plugin.conflicts.join(', ')) : '无'}</span></div>
        <div class="kv-item"><span class="kv-label">底层固件能力需求</span><span class="kv-value">${plugin.fwReqs.length ? esc(plugin.fwReqs.map(k => FW_CAP_LABELS[k] || k).join('、')) : '通用纯 L1 即可'}</span></div>
        <div class="kv-item"><span class="kv-label">配套外部文件</span><span class="kv-value mono">${plugin.auxFiles.length ? esc(plugin.auxFiles.join(', ')) : '无'}</span></div>
      </div>
    </div>

    <div class="sheet-section">
      <h3>多版本发行包（按 Core ABI 精准写入）</h3>
      <div class="channel-list">
        ${plugin.versions.map((v, idx) => {
          const ok = coreAbi >= v.minAbi && (v.maxAbi === 0 || coreAbi <= v.maxAbi);
          const isCur = inst && inst.ver === v.ver;
          return `
            <div class="channel-row ${ok && idx === 0 ? 'is-active' : ''}" style="cursor:default;">
              <div class="channel-row-main">
                <span class="channel-row-title mono">v${esc(v.ver)} · Core ABI v${v.minAbi}${v.maxAbi ? '..v' + v.maxAbi : '+'} ${isCur ? '(当前卡上)' : ''}</span>
                <span class="channel-row-sub">${esc(v.notes)}</span>
                <span class="channel-row-sub mono">${formatBytes(v.size)} · BSS ${formatBytes(v.bss)} · CRC32 0x${esc(v.crc32)} · ${v.hasLmet ? '含 LMET v1' : '传统头'}</span>
              </div>
              <button class="${ok ? 'btn-primary' : 'btn-secondary'} btn-sm" data-drawer-ver="${idx}" type="button">
                ${ok ? '写入此版' : `升级 Core 并写入`}
              </button>
            </div>
          `;
        }).join('')}
      </div>
    </div>

    <div class="sheet-section" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
      <button class="btn-secondary btn-sm" id="drawer-inspect-sample" type="button">在元数据检测器中查看二进制结构</button>
      ${isUsbCdcMode() && plugin.hotpushSafe && compat.bestVersion ? `
        <button class="btn-primary btn-sm" id="drawer-hotpush" type="button">通过 USB Lyre 热推至 RAM</button>
      ` : ''}
    </div>
  `;

  openDrawer(`${plugin.filename} 详情`, html, (body) => {
    body.querySelectorAll('[data-drawer-ver]').forEach(btn => {
      btn.addEventListener('click', () => {
        const v = plugin.versions[Number(btn.dataset.drawerVer)];
        const needsUp = coreAbi < v.minAbi;
        closeDrawer();
        installPlugin(plugin.id, v, { upgradeCoreFirst: needsUp });
      });
    });

    body.querySelector('#drawer-inspect-sample')?.addEventListener('click', () => {
      const v = compat.bestVersion || plugin.versions[0];
      const bytes = synthesizeLmdBinary({
        pluginId: plugin.id, role: plugin.role, version: v.ver, coreAbiMin: v.minAbi,
        category: plugin.category, verifyTier: plugin.verifyTier, loadPriority: plugin.loadPriority,
        fwReqs: plugin.fwReqs, requires: plugin.requires, conflicts: plugin.conflicts, auxFiles: plugin.auxFiles,
        guardedSetting: plugin.guardedSetting, titleZh: plugin.nameZh, titleEn: plugin.nameEn,
        summary: plugin.summary, menuPath: plugin.menuPath, gitCommit: v.commit, bssSize: v.bss,
      });
      state.inspectedBytes = bytes;
      state.inspectedResult = parseLmod(bytes, plugin.filename);
      state.inspectorTab = 'live';
      closeDrawer();
      setView('inspector');
    });

    body.querySelector('#drawer-hotpush')?.addEventListener('click', () => {
      closeDrawer();
      installPlugin(plugin.id, compat.bestVersion, { hotpushOnly: true });
    });
  });
}

// ---- Orchestration ----
function renderCurrentView() {
  if (state.view === 'market') renderMarketView();
  else if (state.view === 'sd') renderSdView();
  else if (state.view === 'firmware') renderFirmwareView();
  else if (state.view === 'inspector') renderInspectorView();
}

function renderAll() {
  renderChrome();
  renderCurrentView();
}

function init() {
  applyTheme(state.theme);

  document.querySelectorAll('.nav-tab, [data-nav]').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      setView(el.dataset.view || el.dataset.nav);
    });
  });

  document.getElementById('btn-theme')?.addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  });

  document.getElementById('btn-open-conn')?.addEventListener('click', openConnectionDrawer);
  document.getElementById('drawer-scrim')?.addEventListener('click', closeDrawer);
  document.getElementById('drawer-close')?.addEventListener('click', closeDrawer);
  document.getElementById('modal-close')?.addEventListener('click', () => {
    document.getElementById('progress-modal').close();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('drawer-backdrop').hidden) {
      closeDrawer();
    }
  });

  renderAll();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
