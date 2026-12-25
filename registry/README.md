# Lumen Plugin Registry (`registry/`)

Declarative plugin catalog for [Lumen Studio](https://wynnmod.github.io/lumen-studio/).

External and community plugin developers **never need to submit PRs to the `lumen` firmware repository**:

1. Scaffold a standalone plugin via `lumen-build init` using [`lumen/sdk`](https://github.com/wynnmod/lumen/tree/main/sdk) (`pip install "git+https://github.com/wynnmod/lumen.git#subdirectory=sdk"`) and build a relocatable `.LMD` with embedded `LMET` v1 metadata.
2. Publish your compiled `.LMD` as a GitHub Release asset in your own repository.
3. Submit a PR here adding a single file `registry/plugins/<PLUGIN_ID>.json`:

```json
{
  "plugin_id": "MYPLUGIN",
  "version": "1.0.0",
  "core_abi_min": 11,
  "verify_tier": "experimental",
  "category": "extensions",
  "asset_tier": "pure_source",
  "load_priority": 50,
  "default_off": false,
  "requires": [],
  "conflicts": [],
  "title_zh": "我的插件",
  "title_en": "My Plugin",
  "summary": "Short description of what the plugin does.",
  "menu_path": "Lumen → 扩展 → 我的插件",
  "repo": "https://github.com/you/my-lumen-plugin",
  "download_url": "https://github.com/you/my-lumen-plugin/releases/download/v1.0.0/MYPLUGIN.LMD",
  "sha256": "<64-hex-sha256>"
}
```

4. Regenerate the consolidated index and validate locally:

```sh
node scripts/validate_registry.mjs --write-index
node scripts/validate_registry.mjs --check-index --verify-downloads
```

CI automatically validates the JSON schema, verifies the `.LMD` SHA-256, checks LMOD/LMET integrity via `binary_inspect.js`, and runs `LumenCoreVM` to verify initialization and menu mounting.
