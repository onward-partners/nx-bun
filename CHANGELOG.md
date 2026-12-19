# Changelog

All notable changes to `@onward-partners/nx-bun` are documented here.

## [Unreleased]

## [0.2.0] - 2026-12-19

### Changed

- Requires Bun 1.5. Generators add `@types/bun@^1.5.0`.
- `build` executor: `dts` now uses `bun build --dts` instead of `tsc`, so it no
  longer needs the `typescript` package, and the inferred `build` target no
  longer has `typescript` as an input. It type checks first and also writes an
  `.aot.ts` per entry. With `outfile`, the declaration is named after the output
  file. `tsConfig` is passed as `--tsconfig-override`.

### Added

- `build` executor: `development` (Bun 1.5 builds for production by default and
  inlines `NODE_ENV`), `bytecode`, and `compile` as an object with `aot`, `trim`,
  `assets`, `autoloadDotenv` and `autoloadBunfig`. Raw `args` in `Bun.build()`
  mode also accept `--development`, `--production`, `--bytecode`, `--aot`,
  `--trim`, `--asset`, `--keep-names`, `--allow-overwrite`, `--check`, `--dts`,
  `--input-sourcemaps`, `--preserve-symlinks`, `--react-fast-refresh`,
  `--drop-labels`, `--tsconfig-raw`, `--legal-comments`, `--line-limit` and
  `--abs-paths`.
- `test` executor: `parallel`, `isolate`, `shard`, `timings`, `updateTimings`,
  `environment`, `changed`, `filesFrom`, `check`, `reporterJunitSuites`.
- `check` executor: `incremental`, `force`, `noFollowImports`. The inferred
  `check` target caches `tsconfig.bun-check.tsbuildinfo`.
- `run` executor: `check` (`bun run --check`).
- `release-publish` executor: a prerelease without `tag` gets a dist-tag from its
  version (Bun 1.5 refuses to publish one without), and `--provenance` in `args`,
  which Bun 1.5 rejects, is dropped with a warning.

## [0.1.3] - 2026-12-15

### Fixed

- `build` executor: `exclude: "esm-only"` no longer bundles packages just because
  their `package.json` has `type: module`. A package counts as ESM-only only
  when `require()` cannot resolve its main entry (the `exports` offer it to
  `import` only), as `require.resolve` would report.
- `build` executor: `rewriteDirname` for `format: cjs` now also deletes the
  `var __dirname = "<source path>"` / `var __filename = ...` declarations Bun bakes
  into every module when `define` did not remove them, so the bundle's own
  `__dirname` / `__filename` apply.

## [0.1.2] - 2026-12-15

### Added

- `build` executor: `bundles` builds several bundles in one run, each
  inheriting the target-level options it does not set.
- `build` executor: `naming`, `banner`, `rename` (rename entry-point outputs
  by glob or regex) and `rewriteDirname` (point `__dirname` / `__filename` at
  the emitted file).
- `build` executor: `external: { fromPackageJson, exclude }` keeps the
  dependencies of a package.json external and can bundle ESM-only packages
  (`exclude: "esm-only"`); `externalPatterns` adds verbatim specifiers such as
  `foo/*`.
- Plugin functions receive `{ workspaceRoot, projectRoot, projectName, bundle }`;
  the same paths are set as `NX_BUN_WORKSPACE_ROOT` and `NX_BUN_PROJECT_ROOT`.

### Changed

- `plugins` can be combined with `args`: raw flags are translated to
  `Bun.build()` settings, and unsupported flags are an error.
- `entryPoints` is no longer required by the schema when every bundle sets its
  own. `run` and `prune-lockfile` use the first bundle to find the output.

## [0.1.1] - 2026-12-15

### Changed

- `@nx/devkit` is now a regular dependency (pinned to 24.0.6) instead of a
  peer dependency, as required for the Nx plugin registry.

## [0.1.0] - 2026-12-15

### Added

- `lint` executor: lints a project with `bun lint`. Options: `files`, `fix`,
  `staged`, `changed`, `rules`, `typeAware`, `quiet`, `maxWarnings`.
- Inferred `lint` target; rename or disable it with the `lintTargetName`
  plugin option.

### Changed

- **Breaking:** inferred targets now use plain names instead of the `bun-`
  prefix: `test`, `build`, `serve`, `start`, `check`, `lint`, `format`,
  `format-check` and `prune-lockfile` (was `bun-test`, `bun-build`, …,
  `bun-fmt`, `bun-fmt-check`). Set the matching `*TargetName` plugin option to
  keep the old names.
- **Breaking:** the plugin options `fmtTargetName` and `fmtCheckTargetName` are
  now `formatTargetName` and `formatCheckTargetName`.

## [0.0.5] - 2026-11-20

### Added

- `check` executor: type checks a project with `bun check`. Options: `files`,
  `project`, `build`, `pretty`, `all`, `threads`, `timing`.
- Inferred `bun-check` target for projects with a `tsconfig.json`; rename or
  disable it with the `checkTargetName` plugin option.

### Changed

- Releases are also published to npm, using trusted publishing (OIDC) with
  provenance. GitHub Packages keeps receiving every release.
- `publishConfig` no longer pins GitHub Packages; the release workflow picks
  the registry.

## [0.0.2] - 2026-11-20

### Added

- `release-publish` executor: runs `bun publish` for `nx release`. The inferred
  `nx-release-publish` target now uses it, because `@nx/js:release-publish`
  passes `--json`, which Bun rejects. Options: `packageRoot`, `registry`,
  `tag`, `access`, `otp`, `dryRun`, `tolerateRepublish` (default `true`).
- `build` executor: `plugins` (module paths with Bun plugins; runs the build
  through `Bun.build()`) and `clean` (empty the output before building).
- Plugin options to control inferred targets: every `*TargetName` accepts
  `false`, plus `include` / `exclude` globs on project roots and `rootProject`.
- `run` executor: `outputPath`, used as cache `outputs` for script targets.
- `init` generator adds `targetDefaults` for `@onward-partners/nx-bun:run`
  (Bun version and `NODE_ENV` as inputs, `{options.outputPath}` as outputs).
- GitHub Packages publishing setup.

### Changed

- A `bunfig.toml` in the workspace root no longer creates a root project. Set
  `rootProject: true` to keep the old behavior.
- `bun-start`, `bun-prune-lockfile` and the `nx-release-publish` build
  dependency are skipped when the build target is disabled.

### Fixed

- Expand Windows 8.3 short paths before spawning, so `import.meta.main` works
  when the working directory is a short path.

## [0.0.1]

- Initial release: generators, inferred targets and executors for `bun run`,
  `bun build`, `bun test` and `bun fmt`, plus `prune-lockfile`.
