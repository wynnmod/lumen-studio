# Lumen Studio · 插件市场与 SD 固件管理网页原型

面向 Panasonic LUMIX S5M2 V3.7 / Lumen Core ABI 生态的浏览器端工作台原型，涵盖 **LumenCore 版本探测**、**按 ABI 自动匹配并通过网页/USB 写入插件**、**SD 卡插件与 `LIST.TXT` 管理**、**SD 卡固件版本核验与写卡**，以及 **`.LMD` 内嵌元数据规范（`LMET` v1）与实时二进制解析器**。

## 在线访问与本地预览

- **在线 GitHub Pages**：https://wynnmod.github.io/lumen-studio/（独立公开仓库 `wynnmod/lumen-studio`，HTTPS 原生支持 File System Access API 与 WebSerial）
- **本地预览**：在仓库根目录启动静态服务，打开 `http://127.0.0.1:4174/`：

```sh
python3 -m http.server 4174 --bind 127.0.0.1 --directory docs/01-specs/marketplace
```

页面自带 4 个即时交互演示场景（ABI v15 全功能 SD 卡、旧版 ABI v11 SD 卡、USB CDC `04DA:FFFE` 热推直连、空白卡装机），同时在 Chrome / Edge 桌面端支持**真实打开本地 SD 卡目录**（File System Access API）与**真实 WebSerial CDC-ACM 握手**，并支持拖入任意真实 `.LMD` / `.BIN` / `.upd` 文件执行离线二进制解析。

---

## 一、LumenCore 版本四级探测策略

为兼容尚未内嵌元数据的新旧 `LUMEN.LMD`（及早期 `S5M2DK.LMD`），网页按置信度由高到低依次执行四级探测：

| 优先级 | 探测渠道 | 读取目标与字段 | 说明 |
| :---: | --- | --- | --- |
| 1 | **USB 实时内存读取** | WebSerial `04DA:FFFE` (`dq`) 或 WebUSB `04DA:2370` 读取 `LYR5 @ 0x1035A0000` (`abi_ver`, `fw_ver`, `flags`) 与 `DKLG @ 0x102A40000` | 最准确，可同时获知当前 `active_drive`（SD1/SD2）及内存中已加载插件账本 |
| 2 | **二进制 `LMET` v1 内嵌块** | 扫描 `/LUMIX/LUMEN.LMD` `.rodata` 中 4B 对齐的 `"LMET"` 魔数与 `meta_crc32`，读取 `core_abi_provided` 与 `semver` | 脱机单文件自描述，无需开机日志即可判定精确版本 |
| 3 | **开机遥测日志** | 解析 `/LUMIX/CORE.LOG` 中的 `abi=<N>`、`seg2=<0|1>`、`lyre=<0|1>`、`loaded=` | 兼容全部既有未嵌 `LMET` 的历史 Core 构建 |
| 4 | **发布指纹回退** | 计算 `LUMEN.LMD` / `S5M2DK.LMD` 整文件 CRC32 / SHA-256 匹配已知发行表 | 应对尚未开机的新卡或被删日志的旧版 Core |

---

## 二、插件内嵌元数据规范（`LMET` v1）

### 为什么嵌入 `.rodata` 而非追加文件尾？

实证 `mods/sd_loader/loader.c` 与 `mods/sd_loader/core_main.c:3870` 均对文件长度执行严格相等校验：
- Stage-1 L1 校验 `LUMEN.LMD`：`file_len == 64 + code_size` 且 `reserved == 0`；
- Stage-2 Core 校验 LMOD v2 插件：`file_len == 64 + code_size + reloc_count * 4` 且 `reserved[63:32] == 0`。

因此，将 `struct lumen_mod_meta_v1` 通过 `tools/packaging/lmet.py` 与 `tools/packaging/build_lmod.py`（自动读取各模块目录下匹配的 `meta.json` 或 `--meta` 参数）在编译期放入 `.rodata.lmet` 段（受既有 LMOD 内层 CRC32 覆盖，同时自带独立 `meta_crc32` 防常量误匹配），具备三项工程优势：
1. **零 NAND 重刷**：不需要改动已刷入机身的 Stage-1 L1 `sd_loader`。
2. **向后兼容旧版 Core**：旧版 ABI v8–v15 `LUMEN.LMD` 直接把 `.rodata` 当作常规只读数据加载，无任何兼容性破坏。
3. **单文件自描述**：哪怕用户手工拷入单枚 `.LMD` 且无任何 JSON 伴生文件，网页市场与机内管理器都能在 `< 1 ms` 内解析其完整身份、版本、依赖与互斥信息。

### 核心字段一览（固定头 96 B + 相对偏移 UTF-8 字符串池）

| 偏移 | 类型 | 字段 | 用途 |
| --- | --- | --- | --- |
| `0x00` | `u32` | `magic` | `"LMET"` (`0x54454D4C`) |
| `0x04` | `u16` | `meta_ver` / `total_size` | 协议版本 (`1`) 与完整区块字节数（4B 对齐） |
| `0x08` | `u32` | `meta_crc32` | 覆盖 `[0x0C .. total_size)` 的 IEEE CRC32 |
| `0x0C` | `u8[4]` | `role`, `verify_tier`, `category`, `load_priority` | 角色（Core/Service/Plugin）、实证等级（`hw_verified`/`qemu_verified`/`experimental`）、机内分类、`LIST.TXT` 自动拓扑排序权重 |
| `0x10` | `u32` | `semver` | 语义化版本 `(major<<20)\|(minor<<10)\|patch` |
| `0x14` | `u16[4]` | `core_abi_min`, `core_abi_max`, `core_abi_provided`, `target_fw_ver` | Core ABI 兼容区间；`LUMEN.LMD` 在 `core_abi_provided` 声明自身 ABI |
| `0x1C` | `u32` | `target_models` | 机型位掩码：`S5M2` / `S5M2X` / `S9` / `S1M2E` |
| `0x20` | `u32` | `fw_req_flags` | 底层固件能力依赖：`FOCUSPLUS_8SLOT` / `USBSSD_NATIVE` / `WIFI_SHMBOOT` / `EXT_TIER2` |
| `0x24` | `u32` | `plugin_flags` | `GUARDED_SETTING` / `DEFAULT_OFF` / `LOCKED_IF_DEP` / `HOTPUSH_SAFE` |
| `0x28` | `char[16]` | `plugin_id` | 严格 8.3 大写文件主干（≤8 字符） |
| `0x38` | `char[8]` | `git_commit` | 构建源码短提交哈希 |
| `0x40` | `u32` | `build_timestamp` | UTC Unix 时间戳 |
| `0x44` | `u16[14]` | `str_offsets` | 相对偏移/长度表：`title_zh`, `title_en`, `summary`, `requires`, `conflicts`, `aux_files`, `menu_path` |

---

## 三、SD / Wi-Fi / USB 多通道写卡设计

| 通道 | 协议 / API | 能力边界 | 安全护栏与限制 |
| --- | --- | --- | --- |
| **SD 读卡器 / 相机 USB 存储模式** | File System Access API (`showDirectoryPicker`) | 读写 `/LUMIX/LUMEN.LMD`、`/LUMIX/MODS/*.LMD`、`LIST.TXT` 及根目录 **170.9 MB `.BIN` / `MC8223.upd` 完整固件** | 写入后强制逐字节回读并校验 IEEE CRC32；自动保留 `UD_A.BIN`/`UD_B.BIN`；硬拦截 129,024 B 含密钥 `SD.DAT` |
| **Wi-Fi 无线直连 (`WIFISRV.ELF`)** | HTTP/1.1 + Bearer PIN (`http://192.168.54.1:8765`, 已开 `CORS *` + `Private-Network`) | **与 USB / SD 卡全功能对等**：ABI v15 全量遥测（`/api/v1/info` + 64 槽 `/api/v1/ledger`）；SD 全量清点、目录列举、读取 `LIST.TXT`/`CORE.LOG` 与白名单删除（`/api/v1/sd/{info,list,get,delete}`）；`.LMD` 热推与持久化（`/api/v1/push`）；无线更新 `LUMEN.LMD`/`WIFISRV.ELF`（`/api/v1/update`）；**256 KiB 分块零堆流式推送 170.9 MB 根目录 `.BIN` / `MC8223.UPD` 固件**（`/api/v1/fw/{begin,chunk,commit,abort,status}`） | 首块即验 `UPD\0`、`"MC8223\0"` 与版本门槛（`.BIN >= 0x0380`、`MC8223.UPD == 0x0374`）；硬拦截 `SD.DAT` 与敏感文件（`WIFI.CFG` / `DCIM` / `LUMEN.LMD` / `UD_A/B`）；提交阶段强制 256 KiB 流式回读校验全文件与正文 CRC32，异常自动 `DFS_Delete` 清理 |
| **USB CDC-ACM (`04DA:FFFE`)** | WebSerial API（需启用 `USBCDC.LMD`） | 实时读取 `LYR5`/`DKLG` 探测 Core ABI；`WRITE_EN=1` 时支持 `LYRE_CMD_HOTLOAD` 免拔卡 RAM 热推 | 复用 `lyre_host.py` 严格白名单：仅允许 `version`/`dq`/`eq`，写地址硬锁定在 `0x1035A0000..0x103600000`，硬拦截 `write_rom`/`write_fix`/`write_ow`/`erase` |
| **USB 服务模式 (`04DA:2370`)** | WebUSB（`Playback + AF-ON` 开机） | 只读诊断 `LDST`/`DKLG`/`LYR5` 状态 | 严格只读，零写入风险 |

---

## 四、文件结构

- [index.html](index.html) — 3 栏原生桌面级 SPA 入口（探索插件 / 机内预览 / 已装与队列 / SD 固件刷写 / 二进制检测）
- [styles.css](styles.css) & [lumen_screen.css](lumen_screen.css) — 工作台样式 + 1:1 复刻自 `docs/01-specs/design/` 的实机 960×640 `cqw` 界面样式与 OpenVG 图标（配合 `assets/lettering.js` FDL 矢量字库）
- [lumen_vm.js](lumen_vm.js) — 浏览器端纯 JS AArch64 整数沙箱虚拟机（`LumenCoreVM`），直接运行真实 `.LMD` 机器码并拦截 `osd_register_page`、`osd_mount`、`osd_register_hud`、`osd_register_overlay`、`ps_mgr->register_style` 与实时 `get_item()`/`on_action()` 回调
- [extracted_hooks.js](extracted_hooks.js) — 由 `node tools/extract_lumen_hooks.mjs` 通过 `LumenCoreVM` 从 22 枚真实 `.LMD` 二进制自动提取的 Core ABI v15 菜单/钩子快照（零硬编码）
- [camera_preview.js](camera_preview.js) — 100% 钩子驱动的 S5M2 3:2 机内界面渲染器（复刻 `s5m2_ui_mount.h` 分类排序、子页、内联行、分段器、多行抽屉与中英切换，支持拖入任意新 `.LMD` 实时适配）
- [catalog.js](catalog.js) — 全部 22 枚 L3 插件元数据、多版本 Core 发布记录、固件目录与 `LMET` v1 规范定义
- [binary_inspect.js](binary_inspect.js) — 浏览器端真实 `LMOD v1/v2`、`LMET v1`、`UPD\0` 解析器及 SD / Wi-Fi / WebSerial 适配器
- [app.js](app.js) — 版本匹配引擎、依赖拓扑排序、互斥处理与多视图交互控制器
