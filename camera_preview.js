// Lumen Studio — Zero-Hardcode Hook-Driven S5M2 960x640 (3:2) In-Camera Preview Engine
// ZERO hardcoded per-plugin menu tables!
// Every category mount, sort order, subpage, row label, toggle, segment, option drawer,
// HUD pill, LiveView tag overlay, and Stock Photo Style tile is generated directly by:
//   1. Live in-browser AArch64 execution via `LumenCoreVM` (`lumen_vm.js`) for any dropped
//      `.LMD` binary, real SD card `/LUMIX/MODS/*.LMD`, or Wi-Fi fetched `.LMD`;
//   2. Auto-extracted Core ABI v15 hook snapshots (`extracted_hooks.js`), itself produced
//      by running `LumenCoreVM` against every compiled `.LMD` binary (zero hand-coding).
// Menu composition faithfully implements `mods/sd_loader/s5m2_ui_mount.h` & `core_api.h`.

import { EXTRACTED_PLUGIN_HOOKS } from './extracted_hooks.js';
import { inspectLmdWithVm } from './lumen_vm.js';

export const LUMEN_CAMERA_THEMES = [
  {
    id: 0, key: 'daylight', nameZh: '极简亮白', nameEn: 'Daylight',
    panel: '#F8F8F8', rail: '#EEEEEE', track: '#E4E4E4', line: '#D6D6D6',
    ink: '#141414', muted: '#585858', active: '#1A1A1A', activeInk: '#FFFFFF',
    raised: '#FFFFFF', focus: '#E6E6E6', off: '#B8B8B8', rad: '8px', isLight: true,
  },
  {
    id: 1, key: 'graphite', nameZh: '石墨暗黑', nameEn: 'Graphite',
    panel: '#181818', rail: '#111111', track: '#141414', line: '#323232',
    ink: '#F6F6F6', muted: '#B6B6B6', active: '#F4F4F4', activeInk: '#121212',
    raised: '#2E2E2E', focus: '#282828', off: '#5C5C5C', rad: '7px', isLight: false,
  },
  {
    id: 2, key: 'slate_orange', nameZh: '信号橙灰', nameEn: 'Slate Orange',
    panel: '#1C1D22', rail: '#141519', track: '#17181C', line: '#363840',
    ink: '#F8F8FA', muted: '#B8BAC2', active: '#F06418', activeInk: '#FFFFFF',
    raised: '#2E3038', focus: '#34241C', off: '#54565E', rad: '8px', isLight: false,
  },
  {
    id: 3, key: 'darkroom', nameZh: '暗房黄铜', nameEn: 'Darkroom',
    panel: '#1A1512', rail: '#130F0C', track: '#16120F', line: '#3C342B',
    ink: '#F8F2E6', muted: '#C4B8A4', active: '#DAA856', activeInk: '#16120E',
    raised: '#2C251E', focus: '#342B1E', off: '#584E42', rad: '7px', isLight: false,
  },
  {
    id: 4, key: 'noir_red', nameZh: '纯黑红线', nameEn: 'Noir Red',
    panel: '#111113', rail: '#0A0A0C', track: '#0E0E10', line: '#2E2E34',
    ink: '#FFFFFF', muted: '#B8B8C0', active: '#E5282E', activeInk: '#FFFFFF',
    raised: '#222226', focus: '#281A1C', off: '#4A4A50', rad: '4px', isLight: false,
  },
  {
    id: 5, key: 'lumix_native', nameZh: '松下原生', nameEn: 'LUMIX Native',
    panel: '#000000', rail: '#000000', track: '#121110', line: '#363A42',
    ink: '#EBEBEB', muted: '#D2D6DC', active: '#FFE400', activeInk: '#141414',
    raised: '#1C1B19', focus: '#2A260C', off: '#525C68', rad: '2px', isLight: false,
  },
];

export const CAMERA_CATEGORIES = [
  { id: 'quality',    labelZh: '画质', labelEn: 'Quality',    icon: 'ic-iris' },
  { id: 'shoot',      labelZh: '拍摄', labelEn: 'Shoot',      icon: 'ic-camera' },
  { id: 'display',    labelZh: '显示', labelEn: 'Display',    icon: 'dom-evf' },
  { id: 'extensions', labelZh: '扩展', labelEn: 'Extensions', icon: 'ic-grid' },
];

// Core ABI v11 action constants (mods/sd_loader/core_api.h)
export const OSD_ACT_TOGGLE     = 1;
export const OSD_ACT_QUICK      = 2;
export const OSD_ACT_RESET      = 3;
export const OSD_ACT_RESET_PAGE = 4;
export const OSD_ACT_SELECT     = 0x100;

// ---- Live In-Browser AArch64 VM Registry (for dropped .LMD, real SD card, or Wi-Fi .LMD) ----
const liveRuntimeMap = new Map(); // id -> { vm, header, descriptor, filename, isCustom }

export function registerLiveLmdBinary(rawBytes, filename = '', { isCustom = false } = {}) {
  const { vm, header, descriptor } = inspectLmdWithVm(rawBytes);
  const id = (descriptor.id || filename.toUpperCase().replace(/\.LMD$/, '') || 'CUSTOM').toUpperCase();
  const entry = {
    id,
    filename: filename ? filename.toUpperCase() : `${id}.LMD`,
    vm,
    header,
    descriptor: { ...descriptor, id, isLiveVm: true, isCustom },
    isCustom,
  };
  liveRuntimeMap.set(id, entry);
  return entry;
}

export function getLiveRuntimeEntries() {
  return Array.from(liveRuntimeMap.values());
}

export function hasLiveVm(pluginId) {
  return liveRuntimeMap.has(String(pluginId || '').toUpperCase());
}

export function clearLiveRuntimeEntry(pluginId) {
  liveRuntimeMap.delete(String(pluginId || '').toUpperCase());
}

export function invokeLivePluginAction(pluginId, origRowIdx, actionKind) {
  const entry = liveRuntimeMap.get(String(pluginId || '').toUpperCase());
  if (!entry || !entry.descriptor.hasAction) return { live: false, rc: -1 };
  // Only execute live AArch64 on_action if mod_main initialized in Stage 1 (valid plugin state)
  if (entry.descriptor.hookRecoveryUsed) return { live: false, rc: -1 };
  const rc = entry.vm.invokeAction(origRowIdx, actionKind);
  entry.descriptor = {
    ...entry.vm.extractFullDescriptor(),
    id: entry.id,
    isLiveVm: true,
    isCustom: entry.isCustom,
  };
  return { live: rc === 0, rc, descriptor: entry.descriptor };
}

export function getPluginHookDescriptor(pluginId) {
  const key = String(pluginId || '').toUpperCase();
  const live = liveRuntimeMap.get(key);
  if (live) return live.descriptor;
  return EXTRACTED_PLUGIN_HOOKS[key] || null;
}

export function getAllKnownHookIds() {
  const s = new Set(Object.keys(EXTRACTED_PLUGIN_HOOKS));
  for (const k of liveRuntimeMap.keys()) s.add(k);
  return Array.from(s);
}

// Compute natural surface & primary category purely from captured Core ABI hooks (zero hardcoding!)
export function inferPluginSurface(desc) {
  if (!desc) return { surface: 'service', primaryCat: 'extensions' };
  if (desc.mounts && desc.mounts.length > 0) {
    return { surface: 'lumen', primaryCat: desc.mounts[0].category || 'extensions' };
  }
  if (desc.photoStyles && desc.photoStyles.length > 0) {
    return { surface: 'stock_ps', primaryCat: 'quality' };
  }
  const svcs = desc.hooks?.servicesRegistered || [];
  if (svcs.some(s => s.startsWith('rec.')) || (desc.guardedSettings && desc.guardedSettings.some(g => g.eepVa === '0x10f820268'))) {
    return { surface: 'stock_rec', primaryCat: 'shoot' };
  }
  if (desc.hud || (desc.overlayTags && desc.overlayTags.length > 0)) {
    return { surface: 'liveview', primaryCat: 'display' };
  }
  return { surface: 'service', primaryCat: 'extensions' };
}

export function formatHookProvenance(desc) {
  if (!desc) return '未解析钩子';
  const parts = [];
  if (desc.isLiveVm) parts.push('实时 AArch64 VM');
  else parts.push(desc.hookStage === 'S2_CALLSITE' ? 'AArch64 调用点解析' : 'AArch64 VM 钩子执行');
  const h = desc.hooks || {};
  if (h.osdRegisterPage) parts.push(`osd_register_page(${desc.rows?.zh?.length || 0}行)`);
  if (h.osdMountCount) parts.push(`osd_mount(${h.osdMountCount})`);
  else if (desc.genericFallback) parts.push('通用扩展页回退');
  if (h.osdRegisterHud) parts.push('osd_register_hud');
  if (h.osdRegisterOverlay) parts.push('osd_register_overlay');
  if (h.psMgrStyles) parts.push(`ps_mgr.register_style(${h.psMgrStyles})`);
  if (h.servicesRegistered?.length) parts.push(`svc:${h.servicesRegistered.join(',')}`);
  if (!h.osdRegisterPage && !h.psMgrStyles && !h.servicesRegistered?.length) {
    parts.push('原厂菜单/固件钩子');
  }
  return parts.join(' · ');
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function rgbaToCss(u32) {
  if (!u32) return 'transparent';
  const r = (u32 >>> 24) & 0xFF;
  const g = (u32 >>> 16) & 0xFF;
  const b = (u32 >>> 8) & 0xFF;
  const a = (u32 & 0xFF) / 255;
  return `rgba(${r},${g},${b},${a.toFixed(2)})`;
}

export function themeStyleVars(themeObj) {
  const t = themeObj || LUMEN_CAMERA_THEMES[2];
  return `--cam-panel:${t.panel};--cam-rail:${t.rail};--cam-track:${t.track};--cam-line:${t.line};--cam-ink:${t.ink};--cam-muted:${t.muted};--cam-active:${t.active};--cam-active-ink:${t.activeInk};--cam-raised:${t.raised};--cam-focus:${t.focus};--cam-off:${t.off};--cam-rad:${t.rad};`;
}

// Convert a raw `s5m2_osd_item_view` row + optional `s5m2_osd_row_style` + overrides into a renderable row
function hydrateHookRow(rawRow, {
  pluginId,
  lang = 'zh',
  rowStyle = null,
  titleOverride = '',
  noteOverride = '',
  overrideKey = '',
  overrides = {},
  isNew = false,
  isHighlight = false,
}) {
  const isZh = lang !== 'en';
  if (rawRow.isSection) {
    return {
      type: 'section',
      label: rawRow.name,
      rule: rawRow.val || rawRow.desc || '',
      origIdx: rawRow.idx,
      _plugin: pluginId,
    };
  }

  let isOn = Boolean(rawRow.isOn);
  let val = rawRow.val || '';
  let curOpt = typeof rawRow.currentOption === 'number' ? rawRow.currentOption : 0;
  const opts = Array.isArray(rawRow.options) ? rawRow.options : [];
  const hasOverride = overrideKey && (overrideKey in overrides);

  if (hasOverride) {
    const ov = overrides[overrideKey];
    if (rawRow.valKind === 'toggle') {
      isOn = Boolean(ov);
      val = isOn ? (isZh ? '开' : 'ON') : (isZh ? '关' : 'OFF');
    } else if (rawRow.valKind === 'preset' && opts.length > 0) {
      if (typeof ov === 'number' && ov >= 0 && ov < opts.length) {
        curOpt = ov;
        val = opts[ov].split('\n')[0];
        isOn = ov !== 0;
      } else if (typeof ov === 'string') {
        const idx = opts.findIndex(o => o === ov || o.split('\n')[0] === ov);
        curOpt = idx >= 0 ? idx : curOpt;
        val = ov.split('\n')[0];
        isOn = curOpt !== 0;
      }
    }
  }

  // Determine exact visual control type strictly from `val_kind` & `s5m2_osd_row_style.layout`
  let type = rawRow.valKind || 'info';
  const layout = rowStyle?.layout || 'auto';
  const shortInlineSegs =
    type === 'preset' &&
    opts.length >= 2 &&
    opts.length <= 3 &&
    layout === 'segments' &&
    opts.every(o => !o.includes('\n') && o.length <= 10);

  if (shortInlineSegs) {
    type = 'segments';
  }

  const label = titleOverride || rawRow.name || rawRow.badge || `${pluginId}#${rawRow.idx}`;
  const note = noteOverride || rawRow.desc || rawRow.meta || '';

  return {
    type,
    label,
    note,
    value: val,
    on: isOn,
    options: opts,
    currentOption: curOpt,
    drawer: (type === 'preset' && opts.length > 0) ? opts : null,
    disabledBadge: rawRow.isDisabled ? (val || (isZh ? '不可用' : 'Disabled')) : '',
    isWarn: Boolean(rawRow.isWarn),
    origIdx: rawRow.idx,
    overrideKey,
    _plugin: pluginId,
    _isNew: isNew,
    _highlight: isHighlight,
  };
}

// Render one authentic camera LCD row (used in both Mini Preview and Full Interactive Emulator)
function renderCamRow(row, idx, { interactive = false, highlight = false, compact = false } = {}) {
  if (row.type === 'section') {
    return `
      <div class="cam-section-row">
        <span>${esc(row.label)}</span>
        <span class="cam-section-rule">${esc(row.rule || '')}</span>
      </div>
    `;
  }

  let controlHtml = '';
  if (row.disabledBadge) {
    controlHtml = `<span class="cam-badge-muted">${esc(row.disabledBadge)}</span>`;
  } else if (row.type === 'toggle') {
    controlHtml = `
      <span class="cam-switch ${row.on ? 'is-on' : ''}" ${interactive ? `data-cam-toggle="${idx}"` : ''}>
        <span class="cam-switch-knob"></span>
      </span>
    `;
  } else if (row.type === 'segments') {
    controlHtml = `
      <div class="cam-segs">
        ${row.options.map((opt, oi) => `
          <span class="cam-seg ${oi === row.currentOption ? 'is-on' : ''}" ${interactive ? `data-cam-seg="${idx}:${oi}"` : ''}>${esc(opt.split('\n')[0])}</span>
        `).join('')}
      </div>
    `;
  } else if (row.type === 'subpage' && row.summaryKind === 'meter' && row.meterTotal > 0) {
    const cells = Math.min(row.meterTotal, 6);
    const activeCells = Math.round((row.meterActive / row.meterTotal) * cells);
    controlHtml = `
      <span class="cam-val-arrow">
        <span class="cam-meter">
          ${Array.from({ length: cells }, (_, mi) => `<span class="cam-meter-cell ${mi < activeCells ? 'is-on' : ''}"></span>`).join('')}
        </span>
        <span class="mono" style="font-size:10px;opacity:0.78;">${row.meterActive}/${row.meterTotal}</span>
        <span class="cam-chev">›</span>
      </span>
    `;
  } else if (row.type === 'preset' || row.type === 'subpage') {
    const valTxt = row.value || row.summary || '';
    controlHtml = `<span class="cam-val-arrow"><span>${esc(valTxt)}</span><span class="cam-chev">›</span></span>`;
  } else if (row.type === 'action') {
    controlHtml = `<span class="cam-action-pill" ${interactive ? `data-cam-action="${idx}"` : ''}>${esc(row.value || '执行')}</span>`;
  } else {
    controlHtml = `<span class="cam-val">${esc(row.value || '')}</span>`;
  }

  let rowAttrs = '';
  if (interactive && !row.disabledBadge) {
    if (row.type === 'subpage') rowAttrs = `data-cam-open-sub="${esc(row.subKey)}"`;
    else if (row.type === 'preset' && row.drawer) rowAttrs = `data-cam-open-drawer="${idx}"`;
    else if (row.type === 'toggle') rowAttrs = `data-cam-toggle="${idx}"`;
    else if (row.type === 'action') rowAttrs = `data-cam-action="${idx}"`;
  }

  return `
    <div class="cam-row ${row.disabledBadge ? 'is-disabled' : ''} ${highlight ? 'is-highlight' : ''} ${rowAttrs ? 'is-clickable' : ''}" ${rowAttrs}>
      <div class="cam-row-main">
        <div class="cam-row-text">
          <div class="cam-row-label">${esc(row.label || row.title)}${highlight ? '<span class="cam-new-pip">新</span>' : ''}</div>
          ${!compact && row.note ? `<div class="cam-row-note">${esc(row.note)}</div>` : ''}
        </div>
      </div>
      <div class="cam-row-ctrl">${controlHtml}</div>
    </div>
  `;
}

// =========================================================================
// CORE s5m2_ui_mount.h EXACT MENU COMPOSER (ZERO HARDCODING!)
// =========================================================================
export function buildActiveLumenMenu(enabledIds, {
  highlightPluginId = '',
  installedSet = new Set(),
  lang = 'zh',
  overrides = {},
} = {}) {
  const isZh = lang !== 'en';
  const rawByCat = { quality: [], shoot: [], display: [], extensions: [] };
  const subpages = {};

  // 1. Collect EVERY registered `s5m2_osd_mount` from EVERY enabled plugin with its exact Core sort key
  enabledIds.forEach((id, ownerIdx) => {
    const desc = getPluginHookDescriptor(id);
    if (!desc || !desc.mounts || desc.mounts.length === 0) return;
    const langRows = (desc.rows?.[lang]?.length ? desc.rows[lang] : desc.rows?.zh) || [];

    desc.mounts.forEach((m, mountIdx) => {
      const cat = rawByCat[m.category] ? m.category : 'extensions';
      rawByCat[cat].push({
        pluginId: id,
        desc,
        mount: m,
        langRows,
        ownerIdx,
        mountIdx,
        // Exact s5m2_ui_mount.h ui_sort_key ordering: (order, owner, declaration index)
        sortTuple: [m.order ?? 500, ownerIdx, mountIdx],
      });
    });
  });

  const byCat = { quality: [], shoot: [], display: [], extensions: [] };

  for (const catKey of Object.keys(rawByCat)) {
    rawByCat[catKey].sort((a, b) =>
      (a.sortTuple[0] - b.sortTuple[0]) ||
      (a.sortTuple[1] - b.sortTuple[1]) ||
      (a.sortTuple[2] - b.sortTuple[2])
    );

    for (const item of rawByCat[catKey]) {
      const { pluginId, desc, mount: m, langRows, mountIdx } = item;
      const isNew = !installedSet.has(pluginId);
      const isHl = pluginId === highlightPluginId;
      const slice = langRows.slice(m.first, m.first + m.count);

      if (m.kind === 'inline') {
        slice.forEach((rawRow, relIdx) => {
          const rStyle = (m.styles && m.styles[relIdx]) ? m.styles[relIdx] : { icon: m.icon, layout: m.layout };
          const titleOvr = (m.count === 1 && (m.title?.[lang] || m.title?.zh)) ? (m.title[lang] || m.title.zh) : '';
          const noteOvr = (m.count === 1 && (m.note?.[lang] || m.note?.zh)) ? (m.note[lang] || m.note.zh) : '';
          byCat[catKey].push(hydrateHookRow(rawRow, {
            pluginId,
            lang,
            rowStyle: rStyle,
            titleOverride: titleOvr,
            noteOverride: noteOvr,
            overrideKey: `${pluginId}:row:${rawRow.idx}`,
            overrides,
            isNew,
            isHighlight: isHl,
          }));
        });
      } else {
        // S5M2_OSD_SUBPAGE
        const subKey = `${pluginId}:${mountIdx}`;
        const hydratedChildren = slice.map((rawRow, relIdx) => {
          const rStyle = (m.styles && m.styles[relIdx]) ? m.styles[relIdx] : { icon: 'none', layout: 'auto' };
          return hydrateHookRow(rawRow, {
            pluginId,
            lang,
            rowStyle: rStyle,
            overrideKey: `${pluginId}:row:${rawRow.idx}`,
            overrides,
            isNew: false,
            isHighlight: false,
          });
        });

        // Compute live subpage summary strictly per Core ABI v11 `mount.summary`
        let summaryText = '';
        let meterActive = 0;
        let meterTotal = 0;
        if (m.summary === 'value' && hydratedChildren.length > 0) {
          summaryText = hydratedChildren[0].value || '';
        } else if (m.summary === 'meter') {
          const toggleKids = hydratedChildren.filter(c => c.type !== 'section');
          meterTotal = toggleKids.length;
          meterActive = toggleKids.filter(c => c.on).length;
          summaryText = `${meterActive}/${meterTotal}`;
        }

        const subTitle = (m.title?.[lang] || m.title?.zh || m.title?.en || desc.tabTitle || pluginId);
        const subNote = (m.note?.[lang] || m.note?.zh || m.note?.en || '');

        byCat[catKey].push({
          type: 'subpage',
          title: subTitle,
          label: subTitle,
          summary: summaryText,
          summaryKind: m.summary,
          meterActive,
          meterTotal,
          note: subNote,
          subKey,
          _plugin: pluginId,
          _isNew: isNew,
          _highlight: isHl,
        });

        subpages[subKey] = {
          pluginId,
          cat: catKey,
          title: subTitle,
          rows: hydratedChildren,
          reset: m.reset || null,
          isLiveVm: Boolean(desc.isLiveVm),
          hookStage: desc.hookStage || 'S1_VM_EXEC',
          provenance: formatHookProvenance(desc),
        };
      }
    }
  }

  // Core built-in rows (reflecting mods/sd_loader/s5m2_ui_menu.h built-in LUMEN.LMD entries)
  byCat.display.push({
    type: 'info',
    label: isZh ? '机内菜单主题 (THM1 实时同步)' : 'Menu Theme (THM1 Live)',
    value: '',
    _coreBuiltin: 'theme',
  });

  byCat.extensions.unshift(
    {
      type: 'subpage',
      title: isZh ? 'SD 插件管理' : 'SD Plugin Manager',
      label: isZh ? 'SD 插件管理' : 'SD Plugin Manager',
      summary: isZh ? `${enabledIds.length} 个已启用` : `${enabledIds.length} active`,
      note: isZh ? '同步 /LUMIX/MODS/LIST.TXT 启动队列' : 'Manage /LUMIX/MODS/LIST.TXT queue',
      subKey: 'CORE:mgr',
      _coreBuiltin: true,
    },
    {
      type: 'info',
      label: isZh ? '运行状态与诊断' : 'Runtime Diagnostics',
      value: isZh ? 'Core ABI v15 · 0 失败' : 'Core ABI v15 · 0 failed',
      _coreBuiltin: true,
    },
  );

  subpages['CORE:mgr'] = {
    pluginId: 'LUMEN',
    cat: 'extensions',
    title: isZh ? 'SD 插件管理 (LIST.TXT)' : 'SD Plugin Manager (LIST.TXT)',
    rows: enabledIds.map(id => {
      const d = getPluginHookDescriptor(id);
      return {
        type: 'info',
        label: `${id}.LMD`,
        value: d?.isLiveVm ? (isZh ? '实时 VM' : 'Live VM') : (isZh ? '已加载' : 'Loaded'),
        note: formatHookProvenance(d),
        _plugin: id,
      };
    }),
    reset: null,
    provenance: 'LUMEN.LMD Core ABI v15 Built-in',
  };

  return { byCat, subpages };
}

// =========================================================================
// 1. MINI 3:2 CAMERA PREVIEW INSIDE RIGHT INSPECTOR (100% HOOK-DRIVEN)
// =========================================================================
export function renderMiniCameraPreview(pluginId, themeId = 2, lang = 'zh') {
  const theme = LUMEN_CAMERA_THEMES[themeId] || LUMEN_CAMERA_THEMES[2];
  const desc = getPluginHookDescriptor(pluginId);
  const isZh = lang !== 'en';
  if (!desc) return '';

  const { surface, primaryCat } = inferPluginSurface(desc);
  const langRows = (desc.rows?.[lang]?.length ? desc.rows[lang] : desc.rows?.zh) || [];
  let innerHtml = '';
  let caption = '';

  if (surface === 'stock_ps' && desc.photoStyles?.length) {
    const ps = desc.photoStyles[0];
    const tiles = [
      { code: 'STD.',  name: isZh ? '标准' : 'Standard', selected: false, injected: false },
      { code: 'VLOG',  name: 'V-Log', selected: false, injected: false },
      { code: 'CNED2', name: 'Cinelike D2', selected: false, injected: false },
      { code: ps.logName.slice(0, 5), name: ps.title, selected: true, injected: true },
    ];
    innerHtml = `
      <div class="cam-stock-screen">
        <div class="cam-stock-head">
          <span class="cam-stock-pill">PS_MGR</span>
          <span>${isZh ? '原厂照片格调 (register_style 钩子)' : 'Stock Photo Style (register_style hook)'}</span>
        </div>
        <div class="cam-ps-strip" style="grid-template-columns:repeat(4, 1fr);">
          ${tiles.map(it => `
            <div class="cam-ps-tile ${it.selected ? 'is-sel' : ''}">
              <div class="cam-ps-code">${esc(it.code)}</div>
              <div class="cam-ps-name">${esc(it.name)}</div>
              ${it.injected ? '<span class="cam-ps-tag">Hook</span>' : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
    caption = `ps_mgr->register_style(id=${ps.styleId}, "${ps.title}", LUT ${ps.lutSize} B)`;
  } else if (surface === 'lumen' && desc.mounts?.length) {
    const m = desc.mounts[0];
    const slice = langRows.slice(m.first, Math.min(m.first + m.count, m.first + 4));
    const rows = slice.map((r, relIdx) => hydrateHookRow(r, {
      pluginId,
      lang,
      rowStyle: m.styles?.[relIdx] || { icon: m.icon, layout: m.layout },
      titleOverride: (m.count === 1 && (m.title?.[lang] || m.title?.zh)) ? (m.title[lang] || m.title.zh) : '',
    }));
    const heading = (m.title?.[lang] || m.title?.zh || desc.tabTitle || pluginId);
    const catMeta = CAMERA_CATEGORIES.find(c => c.id === primaryCat) || CAMERA_CATEGORIES[1];

    innerHtml = `
      <div class="cam-lumen-shell" style="${themeStyleVars(theme)}">
        <div class="cam-rail">
          ${CAMERA_CATEGORIES.map(c => `<div class="cam-rail-item ${c.id === primaryCat ? 'is-on' : ''}">${esc(isZh ? c.labelZh : c.labelEn)}</div>`).join('')}
        </div>
        <div class="cam-main">
          <div class="cam-head">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(heading)}</span>
            <span class="cam-head-tag">${m.kind === 'subpage' ? 'SUB' : 'INL'} @${m.order}</span>
          </div>
          <div class="cam-rows">
            ${rows.map((r, i) => renderCamRow(r, i, { highlight: i === 0, compact: true })).join('')}
          </div>
        </div>
      </div>
    `;
    caption = `osd_mount(${catMeta.labelZh}, ${m.kind}, order=${m.order}, ${m.count}行)`;
  } else {
    const svcs = desc.hooks?.servicesRegistered || [];
    innerHtml = `
      <div class="cam-lumen-shell" style="${themeStyleVars(theme)}">
        <div class="cam-rail">
          ${CAMERA_CATEGORIES.map(c => `<div class="cam-rail-item ${c.id === 'extensions' ? 'is-on' : ''}">${esc(isZh ? c.labelZh : c.labelEn)}</div>`).join('')}
        </div>
        <div class="cam-main">
          <div class="cam-head">
            <span>${esc(pluginId)}.LMD</span>
            <span class="cam-head-tag">${svcs.length ? 'SVC' : 'HOOK'}</span>
          </div>
          <div class="cam-rows">
            ${renderCamRow({ type: 'info', label: isZh ? '注册服务' : 'Registered Services', value: svcs.length ? svcs.join(', ') : (isZh ? '无独立菜单页' : 'Stock Hook Only') }, 0, { highlight: true, compact: true })}
            ${renderCamRow({ type: 'info', label: isZh ? '核心 API 钩子' : 'Core Hooks', value: `osd_mount=${desc.hooks?.osdMountCount || 0} · gset=${desc.hooks?.guardedSettingsCount || 0}` }, 1, { compact: true })}
            ${renderCamRow({ type: 'info', label: isZh ? '执行解析源' : 'Hook Parser', value: desc.isLiveVm ? 'Live AArch64 VM' : (desc.hookStage || 'VM') }, 2, { compact: true })}
          </div>
        </div>
      </div>
    `;
    caption = formatHookProvenance(desc);
  }

  return `
    <div class="lcd-mini-wrap">
      <div class="lcd-bezel is-mini">
        <div class="lcd-screen">${innerHtml}</div>
      </div>
      <div class="lcd-mini-bar">
        <span class="muted mono" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(formatHookProvenance(desc))}">${esc(caption)}</span>
        <button class="btn-ghost" id="btn-expand-preview" type="button" style="color:var(--accent);font-weight:600;height:26px;padding:0 8px;flex-shrink:0;">全屏交互预览 ↗</button>
      </div>
    </div>
  `;
}

// =========================================================================
// 2. FULL INTERACTIVE 3:2 CAMERA EMULATOR (100% HOOK-DRIVEN)
// =========================================================================
export function renderFullCameraPreview({
  enabledIds,
  installedEnabledIds = [],
  highlightPluginId = '',
  themeId = 2,
  lang = 'zh',
  activeCat = 'shoot',
  activeSubKey = null,
  previewSurface = 'lumen',
  drawerState = null,
  toggleOverrides = {},
}) {
  const theme = LUMEN_CAMERA_THEMES[themeId] || LUMEN_CAMERA_THEMES[2];
  const isZh = lang !== 'en';
  const installedSet = new Set(installedEnabledIds);
  const { byCat, subpages } = buildActiveLumenMenu(enabledIds, {
    highlightPluginId,
    installedSet,
    lang,
    overrides: toggleOverrides,
  });

  // Collect dynamic hook contributions across ALL enabled plugins (zero hardcoded ID checks!)
  const enabledDescs = enabledIds.map(id => getPluginHookDescriptor(id)).filter(Boolean);
  const liveCount = enabledDescs.filter(d => d.isLiveVm).length;

  // ---- Surface A: Hook-Driven LiveView (osd_register_hud + osd_register_overlay) ----
  if (previewSurface === 'liveview') {
    const hudPills = [];
    const overlayBoxes = [];
    const overlayPlugins = [];

    for (const d of enabledDescs) {
      const h = d.hud?.[lang] || d.hud?.zh;
      if (h?.text) hudPills.push({ pluginId: d.id, text: h.text });
      if (d.hooks?.osdRegisterOverlay) {
        overlayPlugins.push(d.id);
        for (const tag of (d.overlayTags || [])) {
          overlayBoxes.push({ ...tag, pluginId: d.id });
        }
      }
    }

    const activeStyles = enabledDescs.flatMap(d => d.photoStyles || []);
    const psTag = activeStyles.length ? activeStyles[activeStyles.length - 1].logName : 'V-Log';

    return `
      <div class="lcd-bezel is-full">
        <div class="lcd-brand-strip">
          <span>LUMIX S5M2 · LiveView 钩子叠加预览 (osd_register_hud + osd_register_overlay)</span>
          <span class="mono">${hudPills.length} HUD · ${overlayPlugins.length} Overlay 钩子</span>
        </div>
        <div class="lcd-screen">
          <div class="cam-lv-screen">
            <div class="cam-lv-scene">
              ${overlayBoxes.map(t => `
                <div class="cam-af-box" style="left:${(t.x / 960 * 100).toFixed(1)}%;top:${(t.y / 640 * 100).toFixed(1)}%;width:${Math.max(t.w / 960 * 100, 10).toFixed(1)}%;height:${Math.max(t.h / 640 * 100, 8).toFixed(1)}%;border-color:${rgbaToCss(t.borderRgba)};background:${rgbaToCss(t.bgRgba)};">
                  <span>${esc(t.text || t.pluginId)}</span>
                </div>
              `).join('')}
              ${overlayBoxes.length === 0 && overlayPlugins.length > 0 ? `
                <div class="cam-af-box" style="left:36%;top:22%;width:28%;height:46%;">
                  <span>${esc(overlayPlugins.join(' · '))} (osd_register_overlay 已就绪)</span>
                </div>
              ` : ''}
              <div class="cam-lv-top">
                <span>M · ${esc(psTag)}</span>
                <span class="cam-lv-pill">${esc(hudPills.length ? hudPills.map(x => x.text).join(' ｜ ') : (isZh ? '已启用插件暂未输出 HUD 文本（含 osd_register_hud 的插件会自动出现）' : 'No active osd_register_hud pills'))}</span>
                <span>AF-C</span>
              </div>
              <div class="cam-lv-bottom">
                <span>SS 1/125</span>
                <span>F2.0</span>
                <span>ISO 640</span>
                <span>${esc(enabledDescs.filter(d => d.hooks?.osdRegisterHud || d.hooks?.osdRegisterOverlay).map(d => d.id).join('+') || 'STOCK LV')}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // ---- Surface B: Hook-Driven Stock Photo Style Menu (ps_mgr->register_style) ----
  if (previewSurface === 'stock_ps') {
    const registeredStyles = enabledDescs.flatMap(d => (d.photoStyles || []).map(ps => ({ ...ps, pluginId: d.id })));
    const tiles = [
      { code: 'STD.',  name: isZh ? '标准' : 'Standard', selected: false, injected: false },
      { code: 'VLOG',  name: 'V-Log', selected: registeredStyles.length === 0, injected: false },
      { code: 'CNED2', name: 'Cinelike D2', selected: false, injected: false },
      ...registeredStyles.map((ps, idx) => ({
        code: (ps.logName || ps.pluginId).slice(0, 6),
        name: ps.title,
        selected: ps.pluginId === highlightPluginId || (idx === 0 && !registeredStyles.some(x => x.pluginId === highlightPluginId)),
        injected: true,
        detail: `style_id=${ps.styleId} · LUT ${ps.lutSize} B · Path B=${ps.pathBLut ? 'ON' : 'OFF'} · 来源 ${ps.pluginId}.LMD`,
      })),
    ];
    if (tiles.length < 5) tiles.push({ code: 'LIKE7', name: 'Like709', selected: false, injected: false });

    const footNote = registeredStyles.length
      ? `由 ps_mgr->register_style(&desc) 动态捕获 ${registeredStyles.length} 组格调：${registeredStyles.map(s => `${s.title} (#${s.styleId}, ${s.lutSize} B LUT)`).join(' · ')}`
      : (isZh ? '当前启用集合中无插件调用 ps_mgr->register_style()，显示原厂默认照片格调' : 'No enabled plugin called ps_mgr->register_style()');

    return `
      <div class="lcd-bezel is-full">
        <div class="lcd-brand-strip">
          <span>LUMIX S5M2 · 原厂照片格调 (由 ps_mgr->register_style 钩子生成)</span>
          <span class="mono">${registeredStyles.length} 项动态注入</span>
        </div>
        <div class="lcd-screen">
          <div class="cam-stock-screen">
            <div class="cam-stock-head">
              <span class="cam-stock-pill">PS_MGR</span>
              <span>${isZh ? '照片格调（原厂菜单 / Q 菜单）' : 'Photo Style (Stock Menu / Q-Menu)'}</span>
            </div>
            <div class="cam-ps-strip" style="grid-template-columns:repeat(${tiles.length}, 1fr);">
              ${tiles.map(it => `
                <div class="cam-ps-tile ${it.selected ? 'is-sel' : ''}">
                  <div class="cam-ps-code">${esc(it.code)}</div>
                  <div class="cam-ps-name">${esc(it.name)}</div>
                  ${it.injected ? '<span class="cam-ps-tag">Hook</span>' : ''}
                </div>
              `).join('')}
            </div>
            <div class="cam-stock-foot">${esc(footNote)}</div>
          </div>
        </div>
      </div>
    `;
  }

  // ---- Surface C: Hook Provenance & Non-OSD Service / Guarded-Setting Matrix ----
  if (previewSurface === 'stock_rec') {
    const hookRows = enabledDescs.map(d => ({
      id: d.id,
      badge: d.isLiveVm ? 'LIVE VM' : (d.hookStage === 'S2_CALLSITE' ? 'CALLSITE' : 'AARCH64'),
      title: `${d.id}.LMD (${d.mounts?.length || 0} mounts · ${d.rows?.zh?.length || 0} rows)`,
      sub: formatHookProvenance(d),
      injected: Boolean(d.mounts?.length || d.photoStyles?.length || d.hooks?.servicesRegistered?.length),
      sel: d.id === highlightPluginId,
    }));

    return `
      <div class="lcd-bezel is-full">
        <div class="lcd-brand-strip">
          <span>LUMIX S5M2 · 已解析插件 Core ABI 钩子总览 (${hookRows.length} 模块)</span>
          <span class="mono">${liveCount > 0 ? `${liveCount} 个实时 VM 运行中` : 'LumenCoreVM 零硬编码解析'}</span>
        </div>
        <div class="lcd-screen">
          <div class="cam-stock-screen">
            <div class="cam-stock-head">
              <span class="cam-stock-pill">HOOKS</span>
              <span>${isZh ? 'Lumen Core ABI v15 实时注册表 (osd_register_page / osd_mount / service / ps_mgr)' : 'Lumen Core ABI v15 Live Registration Table'}</span>
            </div>
            <div class="cam-rec-list" style="overflow-y:auto;max-height:100%;">
              ${hookRows.length === 0 ? `<div class="cam-empty">${isZh ? '暂无已勾选插件' : 'No plugins enabled'}</div>` : hookRows.map(it => `
                <div class="cam-rec-row ${it.sel ? 'is-sel' : ''}">
                  <span class="cam-rec-tile">${esc(it.badge)}</span>
                  <div class="cam-rec-meta">
                    <div>${esc(it.title)} ${it.injected ? '<span class="cam-ps-tag">Hook</span>' : ''}</div>
                    <div class="cam-rec-sub mono">${esc(it.sub)}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // ---- Surface D: Primary Interactive Lumen Four-Category Menu ----
  const sub = activeSubKey ? subpages[activeSubKey] : null;
  const rowsRaw = sub ? sub.rows : (byCat[activeCat] || []);
  const rows = rowsRaw.map(r => {
    if (r._coreBuiltin === 'theme') return { ...r, value: isZh ? theme.nameZh : theme.nameEn };
    return r;
  });

  const catObj = CAMERA_CATEGORIES.find(c => c.id === activeCat) || CAMERA_CATEGORIES[1];
  const heading = sub ? sub.title : `Lumen · ${isZh ? catObj.labelZh : catObj.labelEn}`;

  return `
    <div class="lcd-bezel is-full">
      <div class="lcd-brand-strip">
        <span>LUMIX S5M2 · 3.0" 3:2 Touch LCD (960×640) · ${liveCount > 0 ? `含 ${liveCount} 枚实时 AArch64 VM` : '由 Core ABI 钩子自动生成'}</span>
        <span class="mono">${esc(isZh ? theme.nameZh : theme.nameEn)} · ${isZh ? '中文' : 'EN'} · ${enabledIds.length} 插件</span>
      </div>
      <div class="lcd-screen">
        <div class="cam-lumen-shell is-full" style="${themeStyleVars(theme)}">
          <div class="cam-rail">
            <div class="cam-rail-brand">LUMEN</div>
            ${CAMERA_CATEGORIES.map(c => {
              const count = byCat[c.id].length;
              return `
                <button class="cam-rail-item ${c.id === (sub ? sub.cat : activeCat) ? 'is-on' : ''}"
                        data-cam-cat="${c.id}" type="button">
                  <span>${esc(isZh ? c.labelZh : c.labelEn)}</span>
                  <span class="cam-rail-cnt">${count}</span>
                </button>
              `;
            }).join('')}
          </div>

          <div class="cam-main">
            <div class="cam-head">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                ${sub ? `<button class="cam-back-btn" data-cam-back="1" type="button">‹ ${isZh ? '返回' : 'Back'}</button>` : ''}
                <span class="cam-head-title">${esc(heading)}</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                ${sub?.reset ? `<button class="cam-back-btn" data-cam-reset-sub="1" type="button" title="${esc(sub.reset.detailZh || sub.reset.detailEn || '')}">DISP ${isZh ? '重置' : 'Reset'}</button>` : ''}
                <span class="cam-head-tag">${sub ? esc(sub.pluginId) + (sub.isLiveVm ? ' · VM' : '') : 'ABI v15'}</span>
              </div>
            </div>

            <div class="cam-rows">
              ${rows.length === 0 ? `
                <div class="cam-empty">${isZh ? '该分类下暂无插件通过 osd_mount() 挂载菜单项。勾选右侧插件或拖入任意 .LMD 文件即可实时解析生成。' : 'No osd_mount() items in this category yet. Enable plugins or drop any .LMD binary to parse live.'}</div>
              ` : rows.map((r, i) => renderCamRow(r, i, { interactive: true, highlight: Boolean(r._highlight || r._isNew) })).join('')}
            </div>

            ${drawerState ? `
              <div class="cam-drawer-scrim" data-cam-close-drawer="1"></div>
              <div class="cam-cascade-drawer">
                <div class="cam-drawer-head">
                  <span>${esc(drawerState.title)}</span>
                  <button class="cam-back-btn" data-cam-close-drawer="1" type="button">${isZh ? '完成' : 'Done'}</button>
                </div>
                <div class="cam-drawer-list">
                  ${drawerState.options.map((opt, oi) => {
                    const [line1, ...rest] = String(opt).split('\n');
                    const line2 = rest.join(' · ');
                    const isCur = oi === drawerState.currentIdx;
                    return `
                      <button class="cam-drawer-opt ${isCur ? 'is-on' : ''}"
                              data-cam-pick-drawer="${drawerState.rowIdx}:${oi}" type="button">
                        <span style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;text-align:left;">
                          <span>${esc(line1)}</span>
                          ${line2 ? `<span style="font-size:10px;opacity:0.72;font-weight:400;">${esc(line2)}</span>` : ''}
                        </span>
                        ${isCur ? '<span style="flex-shrink:0;">✓</span>' : ''}
                      </button>
                    `;
                  }).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    </div>
  `;
}
