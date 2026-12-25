// Lumen Studio — Authentic S5M2 960x640 (3:2) In-Camera Lumen Screen Preview Engine
// Color tokens faithfully derived from mods/sd_loader/lumen_theme.h (6 official themes).
// Plugin menu mounts faithfully derived from mods/README.md and each plugin's README/source.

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
  { id: 'quality',    label: '画质', icon: 'ic-iris' },
  { id: 'shoot',      label: '拍摄', icon: 'ic-camera' },
  { id: 'display',    label: '显示', icon: 'dom-evf' },
  { id: 'extensions', label: '扩展', icon: 'ic-grid' },
];

// Authentic in-camera screen model for every single Lumen plugin (all 22 modules)
export const PLUGIN_UI_MODELS = {
  ISPCLEAN: {
    surface: 'lumen',
    primaryCat: 'quality',
    mounts: [
      {
        cat: 'quality', kind: 'inline', title: '画质处理 (ISP Clean)',
        rows: [
          { type: 'segments', label: '画质预设', options: ['原厂', 'Safe B1', '纯净', '自定义'], value: 1 },
          { type: 'meter',    label: '降噪旁路（3DNR / 2DNR / 锐化）', active: 3, total: 5, note: '已关闭机内过度涂抹与伪锐化' },
          { type: 'toggle',   label: '色度降噪柔化', on: true },
          { type: 'toggle',   label: '细节边缘锐化关闭', on: true },
        ],
      },
      {
        cat: 'shoot', kind: 'inline', title: '解除 5.9K / 6K 录制时限',
        rows: [
          { type: 'toggle', label: '解除 5.9K / 6K 30 分钟时限', on: true, note: '独立于画质预设保存' },
        ],
      },
    ],
  },

  COLORLAB: {
    surface: 'lumen',
    primaryCat: 'quality',
    mounts: [
      {
        cat: 'quality', kind: 'subpage', title: '专业调色台', summary: '槽位 1 · 17³ LUT', note: '机内 R2Y 3D LUT / LTM / 8 通道 HSL',
        subTitle: '专业调色台 (Color Lab)',
        rows: [
          { type: 'preset', label: '调色预设槽位', value: '槽位 1 · 胶片通透', drawer: ['原厂直通', '槽位 1 · 胶片通透', '槽位 2 · 漫展肤色', '槽位 3 · 暗调青橙', '槽位 4 · 黑白高反差'] },
          { type: 'toggle', label: '启用硬件 17³ 3D LUT', on: true },
          { type: 'info',   label: '五区影调曲线', value: '阴影 +4 · 高光 -6' },
          { type: 'info',   label: 'LTM 局部清晰度', value: '+12' },
          { type: 'info',   label: '8 通道硬件 HSL', value: '红/橙肤色已微调' },
          { type: 'action', label: '导出 17³ Adobe .cube', value: 'CLAB_01.cube' },
        ],
      },
    ],
  },

  REC_MGR: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: '视频规格与码率', summary: '全画幅日常均衡', note: '21 组全画幅 MOV + 码率与高帧调优',
        subTitle: '视频规格与码率',
        rows: [
          { type: 'preset',  label: '常用配置', value: '全画幅日常均衡', drawer: ['原厂默认', '全画幅日常均衡', '宽银幕电影 (XPan/CS6K)', '高画质高码率 (300/400M)', '轻量长录省空间', '高帧全补齐'] },
          { type: 'section', label: '4K 50/60p 槽位', rule: '3 项互斥 · 替换 B5/B6' },
          { type: 'toggle',  label: '3K Open Gate 50/60p (2880×1920)', on: true },
          { type: 'toggle',  label: '6K XPan 2.40:1 50/60p (3840×1600)', on: false },
          { type: 'section', label: '5.9K 宽银幕', rule: '3 项互斥' },
          { type: 'toggle',  label: 'CS6K 2.37:1 15ms 快读 (5952×2512)', on: true },
          { type: 'section', label: '6K 3:2 与其他码率', rule: '支持 400M 上限' },
          { type: 'toggle',  label: '300M 上限提速至 400M (V90/SSD)', on: true },
          { type: 'toggle',  label: 'PAL 100p 补 400M ALL-I', on: false, disabledBadge: 'PAL 模式启用' },
        ],
      },
    ],
  },

  FLSHFST: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: '闪光提速', summary: 'SAFE · 7.30 fps', note: '手动闪光灯机械快门连拍加速',
        subTitle: '闪光提速',
        rows: [
          { type: 'segments', label: '提速预设', options: ['原厂', 'SAFE', '自定义'], value: 1 },
          { type: 'info',     label: '帘幕下限', value: '14 ms' },
          { type: 'toggle',   label: '连拍快通道 (FastLane)', on: true },
          { type: 'toggle',   label: '连拍同步复用 (S1-A Sync)', on: true },
          { type: 'segments', label: '取景升频', options: ['关', 'LCD 120', '双屏 120'], value: 1 },
        ],
      },
      {
        cat: 'display', kind: 'inline', title: '连拍帧率显示',
        rows: [
          { type: 'toggle', label: '取景器连拍帧率 HUD', on: true, note: '显示本轮平均 fps 与最近两张间隔' },
        ],
      },
    ],
    liveviewOverlay: {
      badge: 'BURST 7.30 fps · Δ137ms',
      caption: '机械快门闪光连拍实时帧率 HUD 叠加',
    },
  },

  SHUTTER: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: '自定义快门声', summary: 'CLICK.RAW', note: '/LUMIX/SHUTTER/ 48kHz 无头 PCM',
        subTitle: '自定义快门声',
        rows: [
          { type: 'preset', label: '当前快门音效', value: 'CLICK.RAW', drawer: ['原厂默认', 'CLICK.RAW (旁轴清脆)', 'SOFT.RAW (静音轻触)', 'LEICA_M.RAW'] },
          { type: 'action', label: '试听当前快门声', value: '48 kHz · 16-bit' },
          { type: 'info',   label: '关机保护', value: '自动还原原厂音色' },
        ],
      },
    ],
  },

  LUTPLUS: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: 'LUT 扩展', summary: 'LIST1 · 8 组就绪', note: '直接映射 SD 卡原始 .cube 文件',
        subTitle: 'LUT 虚拟槽位扩展',
        rows: [
          { type: 'segments', label: '当前 LUT 组', options: ['LIST1', 'LIST2', 'LIST3', 'LIST4'], value: 0 },
          { type: 'toggle',   label: '启用虚拟槽位映射', on: true },
          { type: 'info',     label: '槽位 1', value: 'KODAK_2383_D65.cube' },
          { type: 'info',     label: '槽位 2', value: 'ARRI_K1S1_Rec709.cube' },
          { type: 'info',     label: '槽位 3', value: 'FUJI_CLASSIC_NEG.cube' },
        ],
      },
    ],
  },

  AF_PLUS: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: 'AF_PLUS', summary: '8 / 8 就绪 · 70/15', note: '八槽双人物网络与动物眼部监视',
        subTitle: 'AF_PLUS 模型与阈值',
        rows: [
          { type: 'info',   label: '八槽模型绑定 / VIP 就绪', value: '8 / 8' },
          { type: 'info',   label: '模式 2 · 眼部/面部/身体', value: '增强 / 就绪' },
          { type: 'info',   label: '模式 1 · 眼部/面部', value: '增强 / 就绪' },
          { type: 'info',   label: '动物眼部模型 (#52)', value: '增强 / 就绪' },
          { type: 'preset', label: '面部捕捉灵敏度 (ID 18)', value: '70', drawer: ['50', '60', '70 (默认)', '80', '90'] },
          { type: 'preset', label: '面部确认门槛 (ID 18)', value: '15', drawer: ['5', '10', '15 (默认)', '20', '25'] },
        ],
      },
    ],
  },

  REIDSTK: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: '原厂重识别 (ReID)', summary: '已开启 · 30 Hz', note: 'S1M2E 六层原厂 ReID · 与 REIDPLUS 互斥',
        subTitle: '松下原厂重识别',
        rows: [
          { type: 'toggle', label: '启用原厂 ReID 管线', on: true },
          { type: 'info',   label: 'VIP NPU 推理状态', value: 'REID.BIN · 30 Hz' },
          { type: 'toggle', label: '边追踪边录卡自适应', on: true },
          { type: 'info',   label: '8-Hook AF 双通道', value: '已接管 · 0 丢帧' },
        ],
      },
    ],
    liveviewOverlay: {
      badge: 'ReID 锁定 · VIP 30Hz',
      box: { label: 'LOCKED · 98%', x: 38, y: 20, w: 24, h: 48 },
      caption: 'S1M2E 原厂六层重识别跨遮挡回锁取景预览',
    },
  },

  REIDPLUS: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: '人物重识别 / 常驻人脸库', summary: '2 张脸谱启用', note: '触屏/摇杆锁人 + 6 槽彩色缩略图库',
        subTitle: '常驻人脸库 (Face Library)',
        rows: [
          { type: 'face',   label: '人物 1 · 小美', value: '自动锁定 开', active: true, color: '#e87954' },
          { type: 'face',   label: '人物 2 · 主角 B', value: '自动锁定 开', active: true, color: '#56a8e8' },
          { type: 'face',   label: '人物 3', value: '录入当前人脸', active: false, color: '#555' },
          { type: 'toggle', label: '长按摇杆 600ms 快捷开关', on: true },
          { type: 'info',   label: 'CPU3 离线算力引擎', value: '1 Hz 节能稳态' },
        ],
      },
    ],
    liveviewOverlay: {
      badge: 'ReID 人脸锁定 · 小美',
      box: { label: 'T1 小美', x: 36, y: 18, w: 26, h: 52 },
      caption: '点触/摇杆锁人 + 常驻人脸库纯净取景叠加',
    },
  },

  AIFOCUS: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: 'AI 对焦增强', summary: 'YUV ReID + 救援', note: '发布 aifocus_link 供 AFOPT 联动',
        subTitle: 'AI 对焦增强',
        rows: [
          { type: 'toggle', label: '主体粘性锁人', on: true },
          { type: 'toggle', label: 'YUV 外貌重识别', on: true },
          { type: 'toggle', label: '模板短时遮挡救援', on: true },
          { type: 'toggle', label: '远距 ISP 裁切增强', on: false },
          { type: 'toggle', label: 'HUMAN8.VPM 热加载', on: false, note: '开启将替换 Slot 1 模型' },
        ],
      },
    ],
  },

  AF65: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: 'KF2 闭环追焦', summary: '已启用 · 低拖尾', note: 'dt 感知双状态卡尔曼闭环追焦',
        subTitle: 'KF2 卡尔曼闭环追焦',
        rows: [
          { type: 'toggle',   label: '启用 KF2 闭环预测', on: true },
          { type: 'segments', label: '响应阻尼', options: ['平稳', '标准', '敏捷'], value: 1 },
          { type: 'info',     label: '服务发布状态', value: 'af65_active (AFOPT 避让)' },
        ],
      },
    ],
  },

  AFOPT: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'subpage', title: '相位追焦与马达', summary: 'PDAF 优先', note: '防 DFD 抽风 · 马达提速 · Z 轴预判',
        subTitle: '相位追焦与马达',
        rows: [
          { type: 'toggle', label: 'PDAF 优先 / 抑制 DFD 抽风', on: true },
          { type: 'toggle', label: '镜头马达跟手提速', on: true },
          { type: 'toggle', label: 'Z 轴迎面高速预判', on: true },
          { type: 'info',   label: '下游协同避让', value: '已检测到 af65_active' },
        ],
      },
    ],
  },

  MSHUT: {
    surface: 'lumen',
    primaryCat: 'shoot',
    mounts: [
      {
        cat: 'shoot', kind: 'inline', title: '关机合幕防尘',
        rows: [
          { type: 'toggle', label: '关机前自动闭合机械快门帘', on: true, note: '仅在 PRE_FLUSH 触发，零常驻钩子' },
        ],
      },
    ],
  },

  M6EVF: {
    surface: 'lumen',
    primaryCat: 'display',
    mounts: [
      {
        cat: 'display', kind: 'subpage', title: '旁轴风格取景器', summary: '35mm 框线 + 电量%', note: 'OpenVG 径向暗角与动态取景框线',
        subTitle: '旁轴风格取景器',
        rows: [
          { type: 'toggle',   label: '启用旁轴亮线框叠加', on: true },
          { type: 'segments', label: '等效焦段框线', options: ['1.0x', '1.4x', '2.0x'], value: 1 },
          { type: 'toggle',   label: '光学边缘径向暗角', on: true },
          { type: 'toggle',   label: '电池图标数字电量百分比', on: true },
        ],
      },
    ],
    liveviewOverlay: {
      rangefinder: true,
      badge: '84%',
      caption: '1.4x 旁轴亮线框 + 光学径向暗角 + 实时电量百分比',
    },
  },

  DUALFMT: {
    surface: 'lumen',
    primaryCat: 'extensions',
    mounts: [
      {
        cat: 'extensions', kind: 'subpage', title: '双卡安全格式化', summary: '保留当前启动卡 LUMIX', note: '通过 sd.session.v1 自动备份与还原',
        subTitle: '双卡安全格式化',
        rows: [
          { type: 'info',   label: '当前启动卡 (active_drive)', value: 'SD 槽 1 (自动保护)' },
          { type: 'info',   label: '保留目录', value: '\\LUMIX\\ (Core + 插件 + KV)' },
          { type: 'action', label: '格式化卡 1 与卡 2', value: '执行前需二次确认' },
        ],
      },
    ],
  },

  USBCDC: {
    surface: 'lumen',
    primaryCat: 'extensions',
    mounts: [
      {
        cat: 'extensions', kind: 'subpage', title: 'USB 调试与热推', summary: '串口 + RAM 热推', note: '零 EEPROM 写入 · 拔卡立即回原厂',
        subTitle: 'USB 调试与热推 (USBCDC)',
        rows: [
          { type: 'segments', label: 'USB 调试模式', options: ['原厂', '仅串口', '串口+热推'], value: 2 },
          { type: 'info',     label: 'VID:PID / 协议', value: '04DA:FFFE · Lyre v1' },
          { type: 'info',     label: 'EEPROM ow_9340', value: '0x0000 (零写入保护)' },
        ],
      },
    ],
  },

  // Plugins injecting directly into Panasonic Stock Menus (shown via authentic Stock Menu screen + Lumen Manager!)
  CINEA2: {
    surface: 'stock_ps',
    primaryCat: 'quality',
    stockScreen: {
      header: '照片格调 (原厂菜单 / Q 菜单)',
      items: [
        { code: 'STD.',  name: '标准',          selected: false },
        { code: 'VLOG',  name: 'V-Log',         selected: false },
        { code: 'CNED2', name: 'Cinelike D2',   selected: false },
        { code: 'CNEA2', name: 'Cinelike A2',   selected: true, injected: true, detail: 'S1M2E 3D LUT · Path B 0x10013 · 受保护设置' },
        { code: 'LOGC3', name: 'ARRI LogC3',    selected: false, injected: true },
      ],
    },
    mounts: [],
  },

  LOGC3: {
    surface: 'stock_ps',
    primaryCat: 'quality',
    stockScreen: {
      header: '照片格调 (原厂菜单 / Q 菜单)',
      items: [
        { code: 'VLOG',  name: 'V-Log',         selected: false },
        { code: 'CNED2', name: 'Cinelike D2',   selected: false },
        { code: 'CNEA2', name: 'Cinelike A2',   selected: false, injected: true },
        { code: 'LOGC3', name: 'ARRI LogC3',    selected: true, injected: true, detail: 'S1M2E ARRI LogC3 · 完整 3DNR/CNR/B2B 标定' },
        { code: 'LIKE7', name: 'Like709',       selected: false },
      ],
    },
    mounts: [],
  },

  LITE60: {
    surface: 'stock_rec',
    primaryCat: 'shoot',
    stockScreen: {
      header: '视频 → 录制质量 → MP4 (Lite)',
      items: [
        { badge: '3.8K | 29.97p', sub: '420/10-L · 50Mbps', title: '原厂 3.8K (Open Gate)', selected: false },
        { badge: '4K | 59.94p',   sub: '420/10-L · 50Mbps', title: '3840×2160 59.94p', selected: true, injected: true },
        { badge: 'FHD | 119.88p', sub: '420/10-L · 24Mbps', title: '1920×1080 119.88p', selected: false, injected: true },
        { badge: 'FHD | 59.94p',  sub: '420/10-L · 16Mbps', title: '1920×1080 59.94p', selected: false, injected: true },
      ],
    },
    mounts: [],
  },

  PRORES: {
    surface: 'stock_rec',
    primaryCat: 'shoot',
    stockScreen: {
      header: '视频 → 录制文件格式 → Apple ProRes',
      items: [
        { badge: '5.8K | 29.97p', sub: 'ProRes 422 HQ · USB-SSD', title: '5760×3040 422 HQ', selected: false, injected: true },
        { badge: 'C4K | 59.94p',  sub: 'ProRes 422 · USB-SSD',    title: '4096×2160 422',    selected: true, injected: true },
        { badge: 'FHD | 59.94p',  sub: 'ProRes 422 HQ · SD / SSD',title: '1920×1080 422 HQ', selected: false, injected: true },
        { badge: 'FHD | 29.97p',  sub: 'ProRes 422 · SD / SSD',   title: '1920×1080 422',    selected: false, injected: true },
      ],
    },
    mounts: [],
  },

  PS_MGR: {
    surface: 'service',
    primaryCat: 'extensions',
    mounts: [],
    serviceInfo: {
      title: '照片格调单写者服务 (PS_MGR)',
      detail: '在 Lumen → 扩展 → SD 插件管理中作为受保护核心服务锁定显示，为 CineLike A2 与 ARRI LogC3 提供独立 Path B LUT 缓存键与热重载指针。',
    },
  },

  LCK_SVC: {
    surface: 'service',
    primaryCat: 'extensions',
    mounts: [],
    serviceInfo: {
      title: '双核 Linux LNX5 跨核桥接 (LCK_SVC)',
      detail: '后台注册 dfs.v1 与 linux.v1 服务接口，复用统一守护进程 WIFISRV.ELF 为 RTOS 插件提供隔离 CPU3 算力，在诊断页中显示实时状态。',
    },
  },
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function themeStyleVars(themeObj) {
  const t = themeObj || LUMEN_CAMERA_THEMES[2];
  return `--cam-panel:${t.panel};--cam-rail:${t.rail};--cam-track:${t.track};--cam-line:${t.line};--cam-ink:${t.ink};--cam-muted:${t.muted};--cam-active:${t.active};--cam-active-ink:${t.activeInk};--cam-raised:${t.raised};--cam-focus:${t.focus};--cam-off:${t.off};--cam-rad:${t.rad};`;
}

// Render one camera LCD row (used in both Mini Preview and Full Interactive Emulator)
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
  if (row.type === 'toggle') {
    if (row.disabledBadge) {
      controlHtml = `<span class="cam-badge-muted">${esc(row.disabledBadge)}</span>`;
    } else {
      controlHtml = `
        <span class="cam-switch ${row.on ? 'is-on' : ''}" ${interactive ? `data-cam-toggle="${idx}"` : ''}>
          <span class="cam-switch-knob"></span>
        </span>
      `;
    }
  } else if (row.type === 'segments') {
    controlHtml = `
      <div class="cam-segs">
        ${row.options.map((opt, oi) => `
          <span class="cam-seg ${oi === row.value ? 'is-on' : ''}" ${interactive ? `data-cam-seg="${idx}:${oi}"` : ''}>${esc(opt)}</span>
        `).join('')}
      </div>
    `;
  } else if (row.type === 'meter') {
    controlHtml = `
      <div class="cam-meter">
        ${Array.from({ length: row.total }, (_, mi) => `<span class="cam-meter-cell ${mi < row.active ? 'is-on' : ''}"></span>`).join('')}
      </div>
    `;
  } else if (row.type === 'face') {
    controlHtml = `<span class="cam-val ${row.active ? 'is-accent' : ''}">${esc(row.value)}</span>`;
  } else if (row.type === 'preset' || row.type === 'subpage') {
    controlHtml = `<span class="cam-val-arrow"><span>${esc(row.value || row.summary || '')}</span><span class="cam-chev">›</span></span>`;
  } else {
    controlHtml = `<span class="cam-val">${esc(row.value || '')}</span>`;
  }

  const faceAvatar = row.type === 'face'
    ? `<span class="cam-face-dot" style="background:${row.color};">${row.active ? '●' : '+'}</span>`
    : '';

  const rowAttrs = interactive
    ? (row.type === 'subpage' ? `data-cam-open-sub="${esc(row.subKey)}"` : (row.type === 'preset' && row.drawer ? `data-cam-open-drawer="${idx}"` : (row.type === 'toggle' && !row.disabledBadge ? `data-cam-toggle="${idx}"` : '')))
    : '';

  return `
    <div class="cam-row ${row.disabledBadge ? 'is-disabled' : ''} ${highlight ? 'is-highlight' : ''} ${rowAttrs ? 'is-clickable' : ''}" ${rowAttrs}>
      <div class="cam-row-main">
        ${faceAvatar}
        <div class="cam-row-text">
          <div class="cam-row-label">${esc(row.label || row.title)}${highlight ? '<span class="cam-new-pip">新</span>' : ''}</div>
          ${!compact && row.note ? `<div class="cam-row-note">${esc(row.note)}</div>` : ''}
        </div>
      </div>
      <div class="cam-row-ctrl">${controlHtml}</div>
    </div>
  `;
}

// Render authentic Stock Menu / LiveView screen for non-Lumen-menu plugins
function renderStockOrLiveview(model, themeObj, compact = false) {
  if (model.surface === 'stock_ps' && model.stockScreen) {
    return `
      <div class="cam-stock-screen">
        <div class="cam-stock-head">
          <span class="cam-stock-pill">LUMIX</span>
          <span>${esc(model.stockScreen.header)}</span>
        </div>
        <div class="cam-ps-strip">
          ${model.stockScreen.items.map(it => `
            <div class="cam-ps-tile ${it.selected ? 'is-sel' : ''}">
              <div class="cam-ps-code">${esc(it.code)}</div>
              <div class="cam-ps-name">${esc(it.name)}</div>
              ${it.injected ? '<span class="cam-ps-tag">Lumen</span>' : ''}
            </div>
          `).join('')}
        </div>
        ${!compact ? `<div class="cam-stock-foot">${esc(model.stockScreen.items.find(x => x.selected)?.detail || '')}</div>` : ''}
      </div>
    `;
  }

  if (model.surface === 'stock_rec' && model.stockScreen) {
    return `
      <div class="cam-stock-screen">
        <div class="cam-stock-head">
          <span class="cam-stock-pill">REC</span>
          <span>${esc(model.stockScreen.header)}</span>
        </div>
        <div class="cam-rec-list">
          ${model.stockScreen.items.slice(0, compact ? 3 : 4).map(it => `
            <div class="cam-rec-row ${it.selected ? 'is-sel' : ''}">
              <span class="cam-rec-tile">${esc(it.badge)}</span>
              <div class="cam-rec-meta">
                <div>${esc(it.title)} ${it.injected ? '<span class="cam-ps-tag">Lumen</span>' : ''}</div>
                <div class="cam-rec-sub">${esc(it.sub)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  if (model.liveviewOverlay) {
    const lv = model.liveviewOverlay;
    return `
      <div class="cam-lv-screen">
        <div class="cam-lv-scene ${lv.rangefinder ? 'has-vignette' : ''}">
          ${lv.rangefinder ? '<div class="cam-rf-frame"><span class="cam-rf-tag">1.4× 50mm</span></div>' : ''}
          ${lv.box ? `<div class="cam-af-box" style="left:${lv.box.x}%;top:${lv.box.y}%;width:${lv.box.w}%;height:${lv.box.h}%;"><span>${esc(lv.box.label)}</span></div>` : ''}
          <div class="cam-lv-top">
            <span>M</span>
            <span class="cam-lv-pill">${esc(lv.badge)}</span>
            <span>AF-C</span>
          </div>
          <div class="cam-lv-bottom">
            <span>SS 1/125</span><span>F2.0</span><span>ISO 640</span><span>4K 60p</span>
          </div>
        </div>
      </div>
    `;
  }

  return '';
}

// ---- 1. Compact Live 3:2 Camera Preview inside Right Inspector ----
export function renderMiniCameraPreview(pluginId, themeId = 2) {
  const theme = LUMEN_CAMERA_THEMES[themeId] || LUMEN_CAMERA_THEMES[2];
  const model = PLUGIN_UI_MODELS[pluginId];
  if (!model) return '';

  let innerHtml = '';
  let caption = '';

  if (model.surface === 'stock_ps' || model.surface === 'stock_rec') {
    innerHtml = renderStockOrLiveview(model, theme, true);
    caption = '注入松下原厂菜单（关机/拔卡自动回退）';
  } else if (model.surface === 'service') {
    innerHtml = `
      <div class="cam-lumen-shell" style="${themeStyleVars(theme)}">
        <div class="cam-rail">
          ${CAMERA_CATEGORIES.map(c => `<div class="cam-rail-item ${c.id === 'extensions' ? 'is-on' : ''}">${esc(c.label)}</div>`).join('')}
        </div>
        <div class="cam-main">
          <div class="cam-head"><span>SD 插件管理</span><span class="cam-head-tag">服务锁定</span></div>
          <div class="cam-rows">
            ${renderCamRow({ type: 'info', label: pluginId + '.LMD', value: '运行中 · 核心服务' }, 0, { highlight: true, compact: true })}
            ${renderCamRow({ type: 'info', label: '自动依赖保护', value: '防误关锁定' }, 1, { compact: true })}
            ${renderCamRow({ type: 'info', label: '运行诊断', value: '0 错误 · 正常' }, 2, { compact: true })}
          </div>
        </div>
      </div>
    `;
    caption = model.serviceInfo?.title || '底层共享服务';
  } else {
    const m = model.mounts[0];
    const rows = (m.rows || []).slice(0, 4);
    const title = m.subTitle || m.title;
    innerHtml = `
      <div class="cam-lumen-shell" style="${themeStyleVars(theme)}">
        <div class="cam-rail">
          ${CAMERA_CATEGORIES.map(c => `<div class="cam-rail-item ${c.id === model.primaryCat ? 'is-on' : ''}">${esc(c.label)}</div>`).join('')}
        </div>
        <div class="cam-main">
          <div class="cam-head"><span>${esc(title)}</span><span class="cam-head-tag">Lumen</span></div>
          <div class="cam-rows">
            ${rows.map((r, i) => renderCamRow(r, i, { highlight: i === 0, compact: true })).join('')}
          </div>
        </div>
      </div>
    `;
    caption = `机内 Lumen → ${CAMERA_CATEGORIES.find(c => c.id === model.primaryCat)?.label} → ${m.title}`;
  }

  return `
    <div class="lcd-mini-wrap">
      <div class="lcd-bezel is-mini">
        <div class="lcd-screen">${innerHtml}</div>
      </div>
      <div class="lcd-mini-bar">
        <span class="muted" style="font-size:var(--text-meta);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(caption)}</span>
        <button class="btn-ghost" id="btn-expand-preview" type="button" style="color:var(--accent);font-weight:600;height:26px;padding:0 8px;">全屏交互预览 ↗</button>
      </div>
    </div>
  `;
}

// ---- 2. Full Interactive S5M2 3:2 Camera Emulator (Driven by Enabled + Previewed Plugins!) ----
export function buildActiveLumenMenu(enabledIds, highlightPluginId) {
  const byCat = { quality: [], shoot: [], display: [], extensions: [] };
  const subpages = {};

  for (const id of enabledIds) {
    const model = PLUGIN_UI_MODELS[id];
    if (!model || !model.mounts?.length) continue;
    for (let mi = 0; mi < model.mounts.length; mi++) {
      const m = model.mounts[mi];
      const isHl = id === highlightPluginId;
      if (m.kind === 'inline') {
        for (const r of m.rows) {
          byCat[m.cat].push({ ...r, _plugin: id, _highlight: isHl });
        }
      } else {
        const subKey = `${id}:${mi}`;
        byCat[m.cat].push({
          type: 'subpage',
          title: m.title,
          summary: m.summary,
          note: m.note,
          subKey,
          _plugin: id,
          _highlight: isHl,
        });
        subpages[subKey] = {
          pluginId: id,
          cat: m.cat,
          title: m.subTitle || m.title,
          rows: m.rows.map(r => ({ ...r })),
        };
      }
    }
  }

  // Always include Lumen Core built-in Display & Extensions rows (just like real LUMEN.LMD!)
  byCat.display.push({
    type: 'preset',
    label: '机内菜单主题 (THM1 实时同步)',
    value: '自动跟随所选主题',
    _coreBuiltin: 'theme',
  });

  byCat.extensions.unshift(
    {
      type: 'subpage',
      title: 'SD 插件管理',
      summary: `${enabledIds.length} 个插件已启用`,
      note: '即时修改 /LUMIX/MODS/LIST.TXT 启停项',
      subKey: 'CORE:mgr',
      _coreBuiltin: true,
    },
    {
      type: 'info',
      label: '运行状态与诊断',
      value: 'Core ABI v15 · 0 失败',
      _coreBuiltin: true,
    },
    {
      type: 'info',
      label: '受保护设置自动回退',
      value: 'PRE_FLUSH 零 SD 写保护',
      _coreBuiltin: true,
    },
  );

  subpages['CORE:mgr'] = {
    pluginId: 'LUMEN',
    cat: 'extensions',
    title: 'SD 插件管理 (LIST.TXT)',
    rows: enabledIds.map(id => ({
      type: 'toggle',
      label: `${id}.LMD`,
      on: true,
      note: id === 'PS_MGR' ? '核心格调服务（依赖锁定）' : '开机自动加载',
    })),
  };

  return { byCat, subpages };
}

export function renderFullCameraPreview({
  enabledIds,
  installedEnabledIds = [],
  highlightPluginId,
  themeId,
  activeCat,
  activeSubKey,
  previewSurface, // 'lumen' | 'liveview' | 'stock_ps' | 'stock_rec'
  drawerState,    // { title, options, current, rowIdx } | null
  toggleOverrides,
}) {
  const theme = LUMEN_CAMERA_THEMES[themeId] || LUMEN_CAMERA_THEMES[2];
  const enabledSet = new Set(enabledIds);
  const installedSet = new Set(installedEnabledIds);
  const { byCat, subpages } = buildActiveLumenMenu(enabledIds, highlightPluginId);

  // Combined LiveView overlay reflecting ALL enabled LiveView plugins in the batch
  if (previewSurface === 'liveview') {
    const hasM6 = enabledSet.has('M6EVF');
    const hasReidPlus = enabledSet.has('REIDPLUS');
    const hasReidStk = enabledSet.has('REIDSTK') && !hasReidPlus;
    const hasFlash = enabledSet.has('FLSHFST');
    const hasColor = enabledSet.has('COLORLAB') || enabledSet.has('LUTPLUS');

    const badges = [];
    if (hasReidPlus) badges.push('ReID+ 人脸锁定 · 小美');
    else if (hasReidStk) badges.push('原厂 ReID · VIP 30Hz');
    if (hasFlash) badges.push('BURST 7.30 fps · Δ137ms');
    if (hasColor) badges.push(enabledSet.has('COLORLAB') ? '17³ LUT · 槽位 1' : 'LUTPLUS · LIST1');
    if (badges.length === 0) badges.push('原厂纯净取景（可勾选 M6EVF / ReID / FLSHFST 叠加）');

    return `
      <div class="lcd-bezel is-full">
        <div class="lcd-brand-strip">
          <span>LUMIX S5M2 · LiveView 实时取景叠加预览</span>
          <span class="mono">${enabledIds.length} 枚插件组合生效</span>
        </div>
        <div class="lcd-screen">
          <div class="cam-lv-screen">
            <div class="cam-lv-scene ${hasM6 ? 'has-vignette' : ''}">
              ${hasM6 ? '<div class="cam-rf-frame"><span class="cam-rf-tag">1.4× 50mm 旁轴框线</span></div>' : ''}
              ${hasReidPlus ? '<div class="cam-af-box" style="left:36%;top:19%;width:26%;height:50%;"><span>T1 小美 · 人脸库</span></div>' : ''}
              ${hasReidStk ? '<div class="cam-af-box" style="left:38%;top:21%;width:24%;height:48%;"><span>LOCKED · VIP 98%</span></div>' : ''}
              <div class="cam-lv-top">
                <span>M · ${enabledSet.has('CINEA2') ? 'CNEA2' : (enabledSet.has('LOGC3') ? 'LogC3' : 'V-Log')}</span>
                <span class="cam-lv-pill">${esc(badges.join(' ｜ '))}</span>
                <span>${hasM6 ? '🔋 84%' : 'AF-C'}</span>
              </div>
              <div class="cam-lv-bottom">
                <span>SS 1/125</span>
                <span>F2.0</span>
                <span>ISO 640</span>
                <span>${enabledSet.has('PRORES') ? 'ProRes 422 · SSD' : (enabledSet.has('REC_MGR') ? 'MOV 3K OG 60p' : (enabledSet.has('LITE60') ? 'MP4(Lite) 4K 60p' : '4K 29.97p'))}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // Combined Stock Photo Style Q-Menu reflecting CINEA2 / LOGC3 in the batch
  if (previewSurface === 'stock_ps') {
    const tiles = [
      { code: 'STD.',  name: '标准',        selected: false, injected: false },
      { code: 'VLOG',  name: 'V-Log',       selected: !enabledSet.has('CINEA2') && !enabledSet.has('LOGC3'), injected: false },
      { code: 'CNED2', name: 'Cinelike D2', selected: false, injected: false },
    ];
    if (enabledSet.has('CINEA2')) tiles.push({ code: 'CNEA2', name: 'Cinelike A2', selected: highlightPluginId === 'CINEA2' || !enabledSet.has('LOGC3'), injected: true });
    if (enabledSet.has('LOGC3'))  tiles.push({ code: 'LOGC3', name: 'ARRI LogC3',  selected: highlightPluginId === 'LOGC3' || !enabledSet.has('CINEA2'), injected: true });
    if (tiles.length < 5) tiles.push({ code: 'LIKE7', name: 'Like709', selected: false, injected: false });

    const footNote = (enabledSet.has('CINEA2') || enabledSet.has('LOGC3'))
      ? `由 PS_MGR 统一托管 Path B 3D LUT 独立缓存键，关机/拔卡自动回退原厂（已注入 ${[enabledSet.has('CINEA2') && 'CineLike A2', enabledSet.has('LOGC3') && 'ARRI LogC3'].filter(Boolean).join(' + ')}）`
      : '当前批选未包含 CINEA2 或 LOGC3，显示松下原厂默认照片格调';

    return `
      <div class="lcd-bezel is-full">
        <div class="lcd-brand-strip">
          <span>LUMIX S5M2 · 原厂 Q 菜单 / 照片格调注入预览</span>
          <span class="mono">PS_MGR 单写者托管</span>
        </div>
        <div class="lcd-screen">
          <div class="cam-stock-screen">
            <div class="cam-stock-head">
              <span class="cam-stock-pill">LUMIX</span>
              <span>照片格调（原厂菜单 / Q 菜单）</span>
            </div>
            <div class="cam-ps-strip" style="grid-template-columns:repeat(${tiles.length}, 1fr);">
              ${tiles.map(it => `
                <div class="cam-ps-tile ${it.selected ? 'is-sel' : ''}">
                  <div class="cam-ps-code">${esc(it.code)}</div>
                  <div class="cam-ps-name">${esc(it.name)}</div>
                  ${it.injected ? '<span class="cam-ps-tag">Lumen</span>' : ''}
                </div>
              `).join('')}
            </div>
            <div class="cam-stock-foot">${esc(footNote)}</div>
          </div>
        </div>
      </div>
    `;
  }

  // Combined Stock Rec Quality Menu reflecting LITE60 / PRORES / REC_MGR in the batch
  if (previewSurface === 'stock_rec') {
    const recRows = [];
    if (enabledSet.has('PRORES')) {
      recRows.push({ badge: '5.8K | 29.97p', title: 'Apple ProRes 422 HQ (USB-SSD)', sub: '5760×3040 · 42 档编码 · PRORES.LMD', injected: true, sel: highlightPluginId === 'PRORES' });
      recRows.push({ badge: 'FHD | 59.94p',  title: 'Apple ProRes 422 (SD / USB-SSD)', sub: '1920×1080 · 介质自动门控', injected: true, sel: false });
    }
    if (enabledSet.has('REC_MGR')) {
      recRows.push({ badge: '3K OG | 59.94p', title: 'MOV 全画幅 3K Open Gate 420/10-L', sub: '2880×1920 · drv 7 · REC_MGR.LMD', injected: true, sel: highlightPluginId === 'REC_MGR' || !enabledSet.has('PRORES') });
      recRows.push({ badge: 'CS6K | 23.98p',  title: 'MOV 2.37:1 宽银幕 15ms 快读 (400M)', sub: '5952×2512 · 高码率上限提速', injected: true, sel: false });
    }
    if (enabledSet.has('LITE60')) {
      recRows.push({ badge: '4K | 59.94p', title: 'MP4 (Lite) 4K 59.94p 50Mbps', sub: '3840×2160 · H.265 10-bit · LITE60.LMD', injected: true, sel: highlightPluginId === 'LITE60' });
    }
    if (recRows.length === 0) {
      recRows.push({ badge: '3.8K | 29.97p', title: '原厂 MP4 (Lite) 3.8K 50Mbps', sub: '未勾选 LITE60 / REC_MGR / PRORES，显示原厂默认', injected: false, sel: true });
    }

    return `
      <div class="lcd-bezel is-full">
        <div class="lcd-brand-strip">
          <span>LUMIX S5M2 · 原厂录制质量列表注入预览</span>
          <span class="mono">共注入 ${recRows.filter(x => x.injected).length} 组代表档位</span>
        </div>
        <div class="lcd-screen">
          <div class="cam-stock-screen">
            <div class="cam-stock-head">
              <span class="cam-stock-pill">REC</span>
              <span>视频 → 录制文件格式 / 录制质量</span>
            </div>
            <div class="cam-rec-list">
              ${recRows.slice(0, 5).map(it => `
                <div class="cam-rec-row ${it.sel ? 'is-sel' : ''}">
                  <span class="cam-rec-tile">${esc(it.badge)}</span>
                  <div class="cam-rec-meta">
                    <div>${esc(it.title)} ${it.injected ? '<span class="cam-ps-tag">Lumen</span>' : ''}</div>
                    <div class="cam-rec-sub">${esc(it.sub)}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const sub = activeSubKey ? subpages[activeSubKey] : null;
  const rowsRaw = sub ? sub.rows : (byCat[activeCat] || []);
  const rows = rowsRaw.map((r, i) => {
    const key = `${activeSubKey || activeCat}:${i}`;
    let out = r;
    if (key in toggleOverrides) {
      if (r.type === 'toggle') out = { ...r, on: toggleOverrides[key] };
      else if (r.type === 'segments') out = { ...r, value: toggleOverrides[key] };
      else if (r.type === 'preset') out = { ...r, value: toggleOverrides[key] };
    }
    if (r._coreBuiltin === 'theme') out = { ...out, value: theme.nameZh };
    // Mark any plugin in the preview batch that isn't currently enabled on SD card as "新"
    const isNewEntry = Boolean(r._plugin && !installedSet.has(r._plugin));
    return { ...out, _isNew: isNewEntry };
  });

  const catLabel = CAMERA_CATEGORIES.find(c => c.id === activeCat)?.label || '拍摄';
  const heading = sub ? sub.title : `Lumen · ${catLabel}`;

  return `
    <div class="lcd-bezel is-full">
      <div class="lcd-brand-strip">
        <span>LUMIX S5M2 · 3.0" 3:2 Touch LCD (960×640)</span>
        <span class="mono">主题：${esc(theme.nameZh)} · ${enabledIds.length} 插件组合生效</span>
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
                  <span>${esc(c.label)}</span>
                  <span class="cam-rail-cnt">${count}</span>
                </button>
              `;
            }).join('')}
          </div>

          <div class="cam-main">
            <div class="cam-head">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                ${sub ? `<button class="cam-back-btn" data-cam-back="1" type="button">‹ 返回</button>` : ''}
                <span class="cam-head-title">${esc(heading)}</span>
              </div>
              <span class="cam-head-tag">${sub ? esc(sub.pluginId) : 'ABI v15'}</span>
            </div>

            <div class="cam-rows">
              ${rows.length === 0 ? `
                <div class="cam-empty">该分类下暂无已选插件。点击右侧插件开关即可实时叠加到当前 3:2 相机屏幕中交互预览。</div>
              ` : rows.map((r, i) => renderCamRow(r, i, { interactive: true, highlight: Boolean(r._highlight || r._isNew) })).join('')}
            </div>

            ${drawerState ? `
              <div class="cam-drawer-scrim" data-cam-close-drawer="1"></div>
              <div class="cam-cascade-drawer">
                <div class="cam-drawer-head">
                  <span>${esc(drawerState.title)}</span>
                  <button class="cam-back-btn" data-cam-close-drawer="1" type="button">完成</button>
                </div>
                <div class="cam-drawer-list">
                  ${drawerState.options.map(opt => `
                    <button class="cam-drawer-opt ${opt === drawerState.current ? 'is-on' : ''}"
                            data-cam-pick-drawer="${drawerState.rowIdx}:${esc(opt)}" type="button">
                      <span>${esc(opt)}</span>
                      ${opt === drawerState.current ? '<span>✓</span>' : ''}
                    </button>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    </div>
  `;
}
