# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Modular source layout: `src/core/` (domain, config, errors, service), `src/io/` (config loader, JSON file store), `src/cli/` (thin entry point, argument parser, handlers, rendering, help), `src/utils/` (validation, ids, dates, error helpers).
- Default configuration file `config/default.json` with validated storage, notes and output settings.
- Thin CLI entry point `src/cli/index.ts` (plus `src/cli/main.ts`) supporting `add`, `list`, `show`, `search`, `remove`, `config`, `help` and `version`, with `--json`, `--data-dir`, `--config`, `--help` and `--version` global options.
- Typed error hierarchy (`AppError`, `ValidationError`, `NotFoundError`, `StorageError`, `ConfigError`, `UsageError`) with stable codes and exit codes (`0` success, `2` usage, `1` other failures).
- Atomic JSON persistence (`FileNoteStore`) with format versioning, record validation, duplicate-id detection and corrupt-file protection.
- Configuration merging and validation (`validateConfig`, `mergeConfig`, `loadConfig`) that rejects unknown keys and unsafe storage paths.
- Unit and integration tests (`node:test`) covering utils, config, note model, file store, notes service, argument parsing and end-to-end CLI flows.
- Documentation: `README.md` (usage, layout, configuration, data format, exit codes) and `docs/architecture.md`.

### Changed

- Replaced the placeholder README with full project documentation.
- Replaced the ad-hoc activity notes in this changelog with a structured Keep a Changelog layout.
