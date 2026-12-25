// Lumen Studio — Pixel-Authentic 960x640 S5M2 In-Camera Preview Engine (Zero Hardcoding)
// Visual chrome, FDL vector lettering (`assets/lettering.js`), OpenVG icons (`#lm-*`),
// raised category rail, sliding segment tracks, 5-bar meters, 8.4cqw toggles, section dividers,
// and right-edge cascade drawer are ported 1-to-1 from `docs/01-specs/design/`.
// Menu tree, icons, rows, presets, HUDs, overlays & photo styles are 100% driven by
// `LumenCoreVM` (`lumen_vm.js`) + `extracted_hooks.js` (zero hardcoded per-plugin menus).

import { EXTRACTED_PLUGIN_HOOKS } from './extracted_hooks.js';
import { inspectLmdWithVm } from './lumen_vm.js';
import { lettering } from './assets/lettering.js';

export const LUMEN_CAMERA_THEMES = [
  { id: 0, key: 'daylight',     nameZh: '极简亮白', nameEn: 'Daylight',     panel: '#ffffff', active: '#121212', isLight: true },
  { id: 1, key: 'graphite',     nameZh: '石墨暗黑', nameEn: 'Graphite',     panel: '#232323', active: '#ededed', isLight: false },
  { id: 2, key: 'slate_orange', nameZh: '信号橙灰', nameEn: 'Slate Orange', panel: '#1c1d22', active: '#f06418', isLight: false },
  { id: 3, key: 'darkroom',     nameZh: '暗房黄铜', nameEn: 'Darkroom',     panel: '#1a1512', active: '#daa856', isLight: false },
  { id: 4, key: 'noir_red',     nameZh: '纯黑红线', nameEn: 'Noir Red',     panel: '#111113', active: '#e5282e', isLight: false },
  { id: 5, key: 'lumix_native', nameZh: '松下原生', nameEn: 'LUMIX Native', panel: '#000000', active: '#ffe400', isLight: false },
];

export const CAMERA_CATEGORIES = [
  { id: 'quality',    labelZh: '画质', labelEn: 'Quality',    lmIcon: 'layers' },
  { id: 'shoot',      labelZh: '拍摄', labelEn: 'Shoot',      lmIcon: 'shoot' },
  { id: 'display',    labelZh: '显示', labelEn: 'Display',    lmIcon: 'display' },
  { id: 'extensions', labelZh: '扩展', labelEn: 'Extensions', lmIcon: 'extensions' },
];

// Map Core ABI `S5M2_ICON_*` enum names (from lumen_vm.js) -> exact `#lm-*` symbol IDs from docs/01-specs/design/
const ICON_NAME_TO_SYMBOL = {
  none: '',
  iris: 'layers',
  camera: 'shoot',
  display: 'display',
  grid: 'extensions',
  adjust: 'adjust',
  basic: 'basic',
  chip: 'chip',
  shield: 'protect',
  flash: 'flash',
  sound: 'sound',
  timer: 'timer',
  speed: 'speed',
  link: 'link',
  burst: 'burst',
  theme: 'theme',
  card: 'card',
  pulse: 'pulse',
  reset: 'reset',
  power: 'power',
  lock: 'lock',
  color: 'color',
  video: 'video',
  back: 'back',
  right: 'right',
  down: 'down',
  check: 'check',
  brand: 'layers',
};

// Core ABI v11 action constants (mods/sd_loader/core_api.h)
export const OSD_ACT_TOGGLE     = 1;
export const OSD_ACT_QUICK      = 2;
export const OSD_ACT_RESET      = 3;
export const OSD_ACT_RESET_PAGE = 4;
export const OSD_ACT_SELECT     = 0x100;

// ---- Live In-Browser AArch64 VM Registry (dropped .LMD / real SD card / Wi-Fi .LMD) ----
const liveRuntimeMap = new Map();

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

// Exact `icon()` & `word()` helpers ported 1-to-1 from docs/01-specs/design/main.js!
function lmIcon(symName) {
  const sym = ICON_NAME_TO_SYMBOL[symName] ?? symName;
  if (!sym) return '';
  return `<svg class="lm-icon" aria-hidden="true"><use href="#lm-${esc(sym)}"/></svg>`;
}

function lmWord(text) {
  if (!text) return '';
  const str = String(text);
  // Use authentic S5M2 V3.7 FDL/OpenVG vector outlines when available (identical to design/main.js!)
  if (Object.hasOwn(lettering, str) || (str.length <= 16 && [...str].every(ch => Object.hasOwn(lettering, ch)))) {
    const parts = Object.hasOwn(lettering, str) ? [str] : [...str];
    let width = 0;
    const paths = parts.map(part => {
      const [advance, d] = lettering[part];
      const shape = `<path transform="translate(${width} 0)" d="${d}"/>`;
      width += advance;
      return shape;
    });
    const size = parts.length > 1 && width > 6900 ? ' long-name' : '';
    return `<span class="word${size}"><span class="copy">${esc(str)}</span><svg aria-hidden="true" viewBox="0 0 ${width} 1000">${paths.join('')}</svg></span>`;
  }
  return `<span class="word text-run">${esc(str)}</span>`;
}

// Hydrate raw `struct s5m2_osd_item_view` + `s5m2_osd_row_style` into authentic prototype row model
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

  const layout = rowStyle?.layout || 'auto';
  const iconName = rowStyle?.icon || 'none';
  let type = rawRow.valKind || 'info';
  const canSegment =
    type === 'preset' &&
    opts.length >= 2 &&
    opts.length <= 4 &&
    (layout === 'segments' || layout === 'wide') &&
    opts.every(o => !o.includes('\n') && o.length <= 12);

  if (canSegment) type = 'segments';

  const label = titleOverride || rawRow.name || rawRow.badge || `${pluginId}#${rawRow.idx}`;
  // Respect `S5M2_OSD_ITEM_NOTE` (or explicit mount note) for clean 2-line captions, matching real camera!
  const note = noteOverride || (rawRow.showNote ? rawRow.desc : '') || rawRow.meta || '';

  return {
    type,
    layout,
    icon: iconName,
    label,
    note,
    desc: rawRow.desc || '',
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

// Render ONE row using the EXACT DOM markup & classes of docs/01-specs/design/main.js!
function renderDesignRow(row, idx, { interactive = false, compact = false, isTopPreset = false, drawerRowIdx = -1 } = {}) {
  const newCls = (row._isNew || row._highlight) ? ' is-new' : '';
  const openCls = idx === drawerRowIdx ? ' drawer-open' : '';

  if (row.type === 'section') {
    return `
      <div class="lm-row section" role="separator">
        <span class="sec-title">${lmWord(row.label)}</span>
        ${row.rule ? `<span class="sec-note">${lmWord(row.rule)}</span>` : ''}
      </div>
    `;
  }

  if (row.type === 'segments') {
    const isWide = row.layout === 'wide';
    const selIdx = Math.max(0, Math.min(row.currentOption ?? 0, row.options.length - 1));
    return `
      <div class="lm-row segment${isWide ? ' is-wide' : ''}${newCls}">
        <span class="lm-label">${lmIcon(row.icon)}${lmWord(row.label)}</span>
        <div class="lm-track" role="radiogroup" style="--count:${row.options.length};--selected:${selIdx}">
          <i class="lm-selection"></i>
          ${row.options.map((opt, oi) => `
            <button role="radio" aria-checked="${oi === selIdx}" ${interactive ? `data-cam-seg="${idx}:${oi}"` : ''} type="button">
              ${lmWord(opt.split('\n')[0])}
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }

  if (row.disabledBadge) {
    return `
      <div class="lm-row info is-disabled${newCls}">
        ${lmIcon(row.icon)}
        <span class="lm-caption">${lmWord(row.label)}${!compact && row.note ? lmWord(row.note) : ''}</span>
        <span class="lm-value">${lmWord(row.disabledBadge)}</span>
      </div>
    `;
  }

  if (row.type === 'toggle') {
    return `
      <button class="lm-row${newCls}" role="switch" aria-checked="${row.on ? 'true' : 'false'}"
              ${interactive ? `data-cam-toggle="${idx}"` : ''} type="button">
        ${lmIcon(row.icon)}
        <span class="lm-caption">${lmWord(row.label)}${!compact && row.note ? lmWord(row.note) : ''}</span>
        <i class="lm-toggle"></i>
      </button>
    `;
  }

  if (row.type === 'subpage') {
    let meterHtml = '';
    if (row.summaryKind === 'meter' && row.meterTotal > 0) {
      const nBars = Math.min(row.meterTotal, 5);
      const onCount = Math.round((row.meterActive / row.meterTotal) * nBars);
      meterHtml = `<span class="lm-meter" aria-hidden="true">${Array.from({ length: nBars }, (_, bi) =>
        `<i class="${bi < onCount ? 'on' : ''}"></i>`
      ).join('')}</span>`;
    }
    const valTxt = row.summaryKind === 'meter' ? `${row.meterActive} / ${row.meterTotal}` : (row.summary || '');
    return `
      <button class="lm-row link${newCls}" ${interactive ? `data-cam-open-sub="${esc(row.subKey)}"` : ''} type="button">
        ${lmIcon(row.icon)}
        <span class="lm-caption">${lmWord(row.title || row.label)}${!compact && row.note ? lmWord(row.note) : ''}</span>
        <span class="lm-value">${meterHtml}${valTxt ? lmWord(valTxt) : ''}${lmIcon('right')}</span>
      </button>
    `;
  }

  if (row.type === 'preset') {
    const valTxt = row.value || '';
    const arrow = row.drawer ? lmIcon(isTopPreset ? 'down' : 'right') : '';
    return `
      <button class="lm-row select${isTopPreset ? ' is-top-preset' : ''}${newCls}${openCls}"
              ${interactive && row.drawer ? `data-cam-open-drawer="${idx}"` : ''} type="button">
        ${lmIcon(row.icon)}
        <span class="lm-caption">${lmWord(row.label)}${!compact && row.note ? lmWord(row.note) : ''}</span>
        <span class="lm-value">${valTxt ? lmWord(valTxt) : ''}${arrow}</span>
      </button>
    `;
  }

  if (row.type === 'action') {
    return `
      <button class="lm-row action${newCls}" ${interactive ? `data-cam-action="${idx}"` : ''} type="button">
        ${lmIcon(row.icon)}
        <span class="lm-caption">${lmWord(row.label)}${!compact && row.note ? lmWord(row.note) : ''}</span>
        <span class="lm-value">${lmWord(row.value || '执行')}</span>
      </button>
    `;
  }

  // Read-only info row
  return `
    <div class="lm-row info${newCls}">
      ${lmIcon(row.icon)}
      <span class="lm-caption">${lmWord(row.label)}${!compact && row.note ? lmWord(row.note) : ''}</span>
      <span class="lm-value">${row.value ? lmWord(row.value) : ''}</span>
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
  const catHeading = {};

  enabledIds.forEach((id, ownerIdx) => {
    const desc = getPluginHookDescriptor(id);
    if (!desc || !desc.mounts || desc.mounts.length === 0) return;
    const langRows = (desc.rows?.[lang]?.length ? desc.rows[lang] : desc.rows?.zh) || [];

    desc.mounts.forEach((m, mountIdx) => {
      const cat = rawByCat[m.category] ? m.category : 'extensions';
      if ((m.flags & 2) && desc.tabTitle && !catHeading[cat]) {
        catHeading[cat] = desc.tabTitle; // S5M2_OSD_HEADING (exact Core behavior!)
      }
      rawByCat[cat].push({
        pluginId: id,
        desc,
        mount: m,
        langRows,
        ownerIdx,
        mountIdx,
        sortTuple: [m.order ?? 500, ownerIdx, mountIdx],
      });
    });
  });

  const byCat = { quality: [], shoot: [], display: [], extensions: [] };
  const catReset = {};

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
        if (m.reset && !catReset[catKey]) {
          catReset[catKey] = { pluginId, reset: m.reset };
        }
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

        let summaryText = '';
        let meterActive = 0;
        let meterTotal = 0;
        if (m.summary === 'value' && hydratedChildren.length > 0) {
          summaryText = hydratedChildren[0].value || '';
        } else if (m.summary === 'meter') {
          const toggleKids = hydratedChildren.filter(c => c.type !== 'section');
          meterTotal = toggleKids.length;
          meterActive = toggleKids.filter(c => c.on).length;
          summaryText = `${meterActive} / ${meterTotal}`;
        }

        const subTitle = (m.title?.[lang] || m.title?.zh || m.title?.en || desc.tabTitle || pluginId);
        const subNote = (m.note?.[lang] || m.note?.zh || m.note?.en || '');

        byCat[catKey].push({
          type: 'subpage',
          icon: m.icon || 'grid',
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

  // Authentic Core built-in rows (matching s5m2_ui_menu.h & docs/01-specs/design/menu.js)
  byCat.display.push({
    type: 'info',
    icon: 'theme',
    label: isZh ? '显示主题' : 'Menu Theme',
    value: '',
    _coreBuiltin: 'theme',
  });

  byCat.extensions.unshift(
    {
      type: 'subpage',
      icon: 'card',
      title: isZh ? 'SD 插件管理' : 'SD Plugin Manager',
      label: isZh ? 'SD 插件管理' : 'SD Plugin Manager',
      summary: isZh ? `${enabledIds.length} 个已启用` : `${enabledIds.length} active`,
      subKey: 'CORE:mgr',
      _coreBuiltin: true,
    },
    {
      type: 'info',
      icon: 'protect',
      label: isZh ? '受保护设置' : 'Guarded Settings',
      value: isZh ? '关机自动回退' : 'PRE_FLUSH Safe',
      _coreBuiltin: true,
    },
    {
      type: 'info',
      icon: 'pulse',
      label: isZh ? '运行状态与诊断' : 'Runtime Status',
      value: 'Core ABI v15',
      _coreBuiltin: true,
    },
  );

  subpages['CORE:mgr'] = {
    pluginId: 'LUMEN',
    cat: 'extensions',
    title: isZh ? 'SD 插件管理' : 'SD Plugin Manager',
    rows: enabledIds.map(id => {
      const d = getPluginHookDescriptor(id);
      return {
        type: 'info',
        icon: d?.mounts?.[0]?.icon || (d?.photoStyles?.length ? 'color' : 'chip'),
        label: `${id}.LMD`,
        value: d?.isLiveVm ? (isZh ? '实时 VM' : 'Live VM') : (isZh ? '已加载' : 'Loaded'),
        note: formatHookProvenance(d),
        _plugin: id,
      };
    }),
    reset: null,
    provenance: 'LUMEN.LMD Core ABI v15 Built-in',
  };

  return { byCat, subpages, catHeading, catReset };
}

// =========================================================================
// 1. MINI 3:2 INSPECTOR PREVIEW (EXACT SAME `.lm-screen` PROTOTYPE CHROME!)
// =========================================================================
export function renderMiniCameraPreview(pluginId, themeId = 1, lang = 'zh') {
  const desc = getPluginHookDescriptor(pluginId);
  const isZh = lang !== 'en';
  if (!desc) return '';

  const { surface, primaryCat } = inferPluginSurface(desc);
  const langRows = (desc.rows?.[lang]?.length ? desc.rows[lang] : desc.rows?.zh) || [];
  let screenHtml = '';
  let caption = '';

  if (surface === 'stock_ps' && desc.photoStyles?.length) {
    const ps = desc.photoStyles[0];
    const tiles = [
      { code: 'STD.',  name: isZh ? '标准' : 'Standard', selected: false, injected: false },
      { code: 'VLOG',  name: 'V-Log', selected: false, injected: false },
      { code: 'CNED2', name: 'Cinelike D2', selected: false, injected: false },
      { code: ps.logName.slice(0, 5), name: ps.title, selected: true, injected: true },
    ];
    screenHtml = `
      <div class="lcd-bezel is-mini"><div class="lcd-screen">
        <div class="cam-stock-screen">
          <div class="cam-stock-head">
            <span class="cam-stock-pill">PS_MGR</span>
            <span>${isZh ? '原厂照片格调 (register_style 钩子)' : 'Stock Photo Style'}</span>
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
      </div></div>
    `;
    caption = `ps_mgr->register_style(id=${ps.styleId}, "${ps.title}")`;
  } else {
    let heading = pluginId;
    let rows = [];
    let isWideTop = false;
    let railCat = primaryCat;

    if (surface === 'lumen' && desc.mounts?.length) {
      const m = desc.mounts[0];
      const slice = langRows.slice(m.first, Math.min(m.first + m.count, m.first + 4));
      rows = slice.map((r, relIdx) => hydrateHookRow(r, {
        pluginId,
        lang,
        rowStyle: m.styles?.[relIdx] || { icon: m.icon, layout: m.layout },
        titleOverride: (m.count === 1 && (m.title?.[lang] || m.title?.zh)) ? (m.title[lang] || m.title.zh) : '',
      }));
      isWideTop = rows[0]?.type === 'segments' && rows[0]?.layout === 'wide';
      heading = (m.title?.[lang] || m.title?.zh || desc.tabTitle || pluginId);
      const catMeta = CAMERA_CATEGORIES.find(c => c.id === primaryCat) || CAMERA_CATEGORIES[1];
      caption = `osd_mount(${isZh ? catMeta.labelZh : catMeta.labelEn}, ${m.kind}, order=${m.order}, ${m.count}行)`;
    } else {
      railCat = 'extensions';
      const svcs = desc.hooks?.servicesRegistered || [];
      heading = `${pluginId}.LMD`;
      rows = [
        { type: 'info', icon: 'chip', label: isZh ? '注册服务' : 'Services', value: svcs.length ? svcs.join(', ') : (isZh ? '原厂钩子' : 'Stock Hook') },
        { type: 'info', icon: 'protect', label: isZh ? '核心钩子' : 'Hooks', value: `mount=${desc.hooks?.osdMountCount || 0} gset=${desc.hooks?.guardedSettingsCount || 0}` },
        { type: 'info', icon: 'pulse', label: isZh ? '解析源' : 'Source', value: desc.isLiveVm ? 'Live VM' : 'AArch64 VM' },
      ];
      caption = formatHookProvenance(desc);
    }

    screenHtml = `
      <div class="lm-screen" data-lm-theme="${themeId}">
        <header class="lm-header">
          <div class="lm-brand"><img src="assets/iris.svg" alt="">${lmWord('Lumen')}</div>
          <div class="lm-title"><h1>${lmWord(heading)}</h1></div>
        </header>
        <nav class="lm-categories">
          ${CAMERA_CATEGORIES.map(c => `
            <button type="button" ${c.id === railCat ? 'aria-current="page"' : ''}>
              ${lmIcon(c.lmIcon)}${lmWord(isZh ? c.labelZh : c.labelEn)}
            </button>
          `).join('')}
        </nav>
        <section class="lm-panel${isWideTop ? ' is-wide-top' : ''}" style="--rows:${Math.max(3, rows.length)};--rest-rows:${Math.max(2, rows.length - 1)}">
          ${rows.map((r, i) => renderDesignRow(r, i, { interactive: false, compact: true })).join('')}
        </section>
      </div>
    `;
  }

  return `
    <div class="lcd-mini-wrap">
      ${screenHtml}
      <div class="lcd-mini-bar">
        <span class="muted mono" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(formatHookProvenance(desc))}">${esc(caption)}</span>
        <button class="btn-ghost" id="btn-expand-preview" type="button" style="color:var(--accent);font-weight:600;height:26px;padding:0 8px;flex-shrink:0;">全屏交互预览 ↗</button>
      </div>
    </div>
  `;
}

// =========================================================================
// 2. FULL INTERACTIVE 960x640 S5M2 EMULATOR (EXACT `docs/01-specs/design/` UI!)
// =========================================================================
export function renderFullCameraPreview({
  enabledIds,
  installedEnabledIds = [],
  highlightPluginId = '',
  themeId = 1,
  lang = 'zh',
  activeCat = 'shoot',
  activeSubKey = null,
  previewSurface = 'lumen',
  drawerState = null,
  toggleOverrides = {},
  maximized = false,
}) {
  const theme = LUMEN_CAMERA_THEMES[themeId] || LUMEN_CAMERA_THEMES[1];
  const isZh = lang !== 'en';
  const installedSet = new Set(installedEnabledIds);
  const { byCat, subpages, catHeading, catReset } = buildActiveLumenMenu(enabledIds, {
    highlightPluginId,
    installedSet,
    lang,
    overrides: toggleOverrides,
  });

  const enabledDescs = enabledIds.map(id => getPluginHookDescriptor(id)).filter(Boolean);
  const liveCount = enabledDescs.filter(d => d.isLiveVm).length;

  // ---- Surface A: Hook-Driven LiveView ----
  if (previewSurface === 'liveview') {
    const hudPills = [];
    const overlayBoxes = [];
    const overlayPlugins = [];
    for (const d of enabledDescs) {
      const h = d.hud?.[lang] || d.hud?.zh;
      if (h?.text) hudPills.push({ pluginId: d.id, text: h.text });
      if (d.hooks?.osdRegisterOverlay) {
        overlayPlugins.push(d.id);
        for (const tag of (d.overlayTags || [])) overlayBoxes.push({ ...tag, pluginId: d.id });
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
                <span>SS 1/125</span><span>F2.0</span><span>ISO 640</span>
                <span>${esc(enabledDescs.filter(d => d.hooks?.osdRegisterHud || d.hooks?.osdRegisterOverlay).map(d => d.id).join('+') || 'STOCK LV')}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // ---- Surface B: Hook-Driven Stock Photo Style Menu ----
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

  // ---- Surface C: Live Core ABI Hook Provenance Matrix ----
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

  // ---- Surface D: Pixel-Authentic `docs/01-specs/design/` 960x640 In-Camera Lumen Menu! ----
  const sub = activeSubKey ? subpages[activeSubKey] : null;
  const rowsRaw = sub ? sub.rows : (byCat[activeCat] || []);
  const rows = rowsRaw.map(r => {
    if (r._coreBuiltin === 'theme') return { ...r, value: isZh ? theme.nameZh : theme.nameEn };
    return r;
  });

  const catObj = CAMERA_CATEGORIES.find(c => c.id === activeCat) || CAMERA_CATEGORIES[1];
  const defaultCatTitles = isZh
    ? { quality: '画质处理', shoot: '拍摄增强', display: '显示辅助', extensions: '扩展管理' }
    : { quality: 'Image Quality', shoot: 'Shooting', display: 'Display', extensions: 'Extensions' };
  const heading = sub ? sub.title : (catHeading[activeCat] || defaultCatTitles[activeCat] || catObj.labelZh);

  const hasReset = Boolean(sub?.reset || (!sub && catReset[activeCat]));
  const resetTooltip = sub?.reset
    ? (isZh ? (sub.reset.detailZh || sub.reset.promptZh) : (sub.reset.detailEn || sub.reset.promptEn))
    : (catReset[activeCat]?.reset ? (isZh ? catReset[activeCat].reset.detailZh : catReset[activeCat].reset.detailEn) : '');

  const scrollable = rows.length > 6 || rows.some(r => r.type === 'section');
  const isWideTop = !scrollable && rows[0]?.type === 'segments' && rows[0]?.layout === 'wide';
  const railCat = sub ? sub.cat : activeCat;

  const drawerWide = Boolean(drawerState && (
    drawerState.options.some(o => String(o).includes('\n')) ||
    drawerState.options.some(o => String(o).length > 14)
  ));

  return `
    <div class="lm-camera-wrap${maximized ? ' is-maximized' : ''}">
      <div class="lm-screen" data-lm-theme="${themeId}">
        <header class="lm-header">
          <div class="lm-brand">
            <img src="assets/iris.svg" alt="">
            <span>${lmWord('Lumen')}</span>
          </div>
          ${sub ? `<button class="lm-return" data-cam-back="1" type="button" aria-label="返回">${lmIcon('back')}</button>` : ''}
          <div class="lm-title">
            <h1>${lmWord(heading)}</h1>
          </div>
          ${sub?.isLiveVm ? `<span class="lm-vm-pill">${esc(sub.pluginId)} · VM</span>` : ''}
          ${hasReset ? `<button class="lm-restore" data-cam-reset-sub="1" type="button" title="${esc(resetTooltip)}">${lmIcon('reset')}${lmWord(isZh ? '重置' : 'Reset')}</button>` : ''}
          <button class="lm-full" data-cam-full="1" type="button" aria-label="${maximized ? '退出全屏' : '放大至全屏'}">
            ${lmIcon(maximized ? 'shrink' : 'expand')}
          </button>
        </header>

        <nav class="lm-categories" aria-label="设置分类">
          ${CAMERA_CATEGORIES.map(c => `
            <button data-cam-cat="${c.id}" type="button" ${c.id === railCat ? 'aria-current="page"' : ''}>
              ${lmIcon(c.lmIcon)}${lmWord(isZh ? c.labelZh : c.labelEn)}
            </button>
          `).join('')}
        </nav>

        <section class="lm-panel${scrollable ? ' scrollable' : ''}${isWideTop ? ' is-wide-top' : ''}"
                 style="--rows:${Math.max(3, rows.length)};--rest-rows:${Math.max(2, rows.length - 1)}">
          ${rows.length === 0 ? `
            <div class="lm-empty">${isZh ? '该分类下暂无插件通过 osd_mount() 挂载菜单项。勾选右侧插件或拖入任意 .LMD 文件即可实时解析生成。' : 'No osd_mount() items in this category yet.'}</div>
          ` : rows.map((r, i) => renderDesignRow(r, i, {
            interactive: true,
            compact: false,
            isTopPreset: scrollable && i === 0 && r.type === 'preset',
            drawerRowIdx: drawerState ? drawerState.rowIdx : -1,
          })).join('')}
        </section>

        ${drawerState ? `
          <div class="lm-drawer-layer" data-cam-close-drawer="1">
            <div class="lm-drawer-scrim" aria-hidden="true"></div>
            <aside class="lm-drawer${drawerWide ? ' wide' : ''}" role="dialog" onclick="event.stopPropagation()">
              <div class="lm-drawer-head">
                <button class="lm-drawer-title" data-cam-close-drawer="1" type="button">
                  ${lmIcon('back')}${lmWord(drawerState.title)}
                </button>
                <span class="lm-drawer-meta">${lmWord(isZh ? `${drawerState.options.length} 项` : `${drawerState.options.length} opts`)}</span>
              </div>
              <div class="lm-drawer-body" role="listbox">
                ${drawerState.options.map((opt, oi) => {
                  const [line1, ...rest] = String(opt).split('\n');
                  const line2 = rest.join(' · ');
                  const isSel = oi === drawerState.currentIdx;
                  return `
                    <button class="lm-drow${line2 ? ' has-note' : ''}" role="option" aria-selected="${isSel}"
                            data-cam-pick-drawer="${drawerState.rowIdx}:${oi}" type="button">
                      <span class="lm-caption">${lmWord(line1)}${line2 ? lmWord(line2) : ''}</span>
                      ${isSel ? lmIcon('check') : ''}
                    </button>
                  `;
                }).join('')}
              </div>
            </aside>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}
