# @onward-partners/nx-bun

<div align="center">

[![License](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A524-339933.svg?style=flat-square)](<>)
[![Bun](https://img.shields.io/badge/bun-%E2%89%A51.5-f9a03c.svg?style=flat-square)](<>)

</div>

Nx plugin that treats [Bun](https://bun.sh) as a first-class toolchain for JS/TS apps and libraries: generators, inferred targets, and executors for `bun run`, `bun build`, `bun test`, `bun fmt` and `bun lint`, plus a Bun-aware `prune-lockfile`.

- Requires **Nx 24.x**, **Node 24+** and **Bun 1.5+**.
- Nx itself keeps running on Node; the plugin runs your projects with Bun.
- Tested on Windows and Linux. macOS is covered by the CI matrix.

## Getting started

The package is published on [npm](https://www.npmjs.com/package/@onward-partners/nx-bun) and mirrored to GitHub Packages. Projects whose `@onward-partners` scope points at GitHub Packages (see [Installing from GitHub Packages](#installing-from-github-packages)) get it from there.

```shell
bun add -D @onward-partners/nx-bun
nx g @onward-partners/nx-bun:init
nx g @onward-partners/nx-bun:application apps/api
nx g @onward-partners/nx-bun:library libs/util --importPath=@acme/util

nx run api:test
nx run api:serve      # run the TypeScript source with bun --watch
nx run api:start      # build, then run the compiled output
```

## Generators

| Generator                   | Purpose                                                                                                                       |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `init`                      | Registers the plugin in `nx.json`, adds `@types/bun`. `--setPackageManager` sets `cli.packageManager: bun`.                   |
| `application` (`app`)       | `apps/<name>` with `package.json`, `bunfig.toml`, `tsconfig.json`, `src/main.ts` and a `bun:test` spec.                       |
| `library` (`lib`)           | `libs/<name>`, source-linked via a `tsconfig.base.json` path. `--publishable` makes `package.json` point at the build output. |
| `project` (`configuration`) | Adds `bunfig.toml` to an existing project so the targets below are inferred.                                                  |

## Inferred targets

A project is a Bun project when `bunfig.toml` sits next to a `package.json` or `project.json`. A `bunfig.toml` in the workspace root is ignored (it usually only holds install settings such as the registry scope); set `rootProject: true` if the root really is a Bun project.

| Target                   | Created when                                   | What it does                                                                                  |
| ------------------------ | ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `test`                   | test files exist                               | `bun test`                                                                                    |
| `format`, `format-check` | always                                         | `bun fmt`, `bun fmt --check`                                                                  |
| `check`                  | `tsconfig.json` exists                         | `bun check` (type check)                                                                      |
| `lint`                   | always                                         | `bun lint`                                                                                    |
| `build`                  | entry found (`src/index.ts`, `src/main.ts`, …) | `bun build`; publishable projects also get `dts`, `generatePackageJson`, `packages: external` |
| `serve`                  | entry found                                    | runs the **source** with `bun --watch` (continuous)                                           |
| `start`                  | entry found                                    | builds, then runs the **compiled output**                                                     |
| `prune-lockfile`         | private project with entry                     | `package.json` + `bun.lock` with only the needed packages                                     |
| `nx-release-publish`     | non-private project with entry                 | `bun publish` on `dist/<root>` via this plugin's `release-publish` executor                   |

Plugin options:

| Option                                                                                                                                                                                 | Effect                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `buildTargetName`, `testTargetName`, `serveTargetName`, `startTargetName`, `formatTargetName`, `formatCheckTargetName`, `checkTargetName`, `lintTargetName`, `pruneLockfileTargetName` | Rename a target, or set it to `false` to not infer it (for example `formatTargetName: false` if you use Prettier).         |
| `releasePublish: false`                                                                                                                                                                | Do not infer `nx-release-publish`.                                                                                         |
| `include`, `exclude`                                                                                                                                                                   | Globs (`*`, `**`, `?`) on project roots. Only matching projects (`include`) / never matching ones (`exclude`) get targets. |
| `rootProject`                                                                                                                                                                          | Also infer targets for a `bunfig.toml` in the workspace root. Default `false`.                                             |

`start` and `prune-lockfile` need the build target, so they are skipped when `buildTargetName` is `false`. A project that already defines its own `build` can set `buildTargetName: false` (and the other names) or be listed in `exclude`.

```jsonc
// nx.json
{
  "plugins": [
    {
      "plugin": "@onward-partners/nx-bun",
      "options": { "buildTargetName": "build" },
    },
  ],
}
```

## Executors

- **`run`** – `main` runs TypeScript/JavaScript source directly; `buildTarget` runs the compiled output of a build target (`runtime: bun | node`; `--compile` binaries start directly). Also `watch`, `hot`, `check` (type check the source first, `bun run --check`), `args`, `env`.
- **`build`** – `entryPoints`, `outputPath` / `outfile` (`outfile` wins), `target`, `format`, `minify`, `sourcemap`, `splitting`, `compile`, `packages`, `external`, `externalPatterns`, `define`, `naming`, `banner`, `rename`, `rewriteDirname`, `bundles`, `development`, `bytecode`, `dts`, `tsConfig`, `generatePackageJson`, `assets`, `clean` (empty the output first) and `plugins` (see below).
  - Bun 1.5 builds for **production** by default, even for server targets: `process.env.NODE_ENV` is inlined as `"production"`. Set `development: true` (`--development`) for a development build.
  - `dts` writes `.d.ts` files with `bun build --dts` (no `typescript` package needed). It type checks first, so a type error fails the build, and it also writes an `.aot.ts` per entry. With `outfile`, the declaration is named after it (`lib.js` → `lib.d.ts`). `tsConfig` overrides the tsconfig it uses.
  - `compile` is `true` or an object: `aot` (machine code ahead of time, experimental), `trim` (drop unused Bun/Node APIs, experimental), `assets` (files embedded into the executable), `autoloadDotenv`, `autoloadBunfig`. With `aot` or `trim` the executable no longer reads `.env` / `bunfig.toml` unless you turn that back on.
- **`test`** – `testFiles`, `timeout`, `bail`, `coverage`, `coverageReporter`, `updateSnapshots`, `watch`, `testNamePattern`, `reporter`, `passWithNoTests`, `concurrent`, `randomize`, `only`, `parallel`, `isolate`, `shard`, `timings`, `updateTimings`, `environment` (`jsdom` / `happy-dom`), `changed`, `filesFrom`, `check`, `reporterJunitSuites`.
- **`fmt`** – `files`, `check`, `printWidth`, `useTabs`, `noSemi`, `singleQuote`, `changed`.
- **`check`** – `files`, `project`, `build`, `pretty`, `all`, `threads`, `timing`, `noScript`, `incremental`, `force`, `noFollowImports`. The inferred `check` target caches `tsconfig.bun-check.tsbuildinfo`.
- **`lint`** – `files`, `fix`, `staged`, `changed`, `rules`, `typeAware`, `quiet`, `maxWarnings`.
- **`release-publish`** – `bun publish` for `nx release`. `@nx/js:release-publish` passes `--json`, which Bun rejects, so the inferred `nx-release-publish` target uses this executor. Options: `packageRoot`, `registry`, `tag`, `access`, `otp`, `dryRun`, `tolerateRepublish` (default `true`). Bun asks for credentials even with `dryRun`. Bun 1.5 refuses to publish a prerelease without a dist-tag, so without `tag` a prerelease gets one from its version (`1.2.0-beta.1` → `beta`, otherwise `next`). `--provenance` in `args`, which Bun rejects, is dropped with a warning.
- **`prune-lockfile`** – Bun replacement for `@nx/js:prune-lockfile`, which does not support Bun. Pins dependencies to the versions Nx read from the workspace `bun.lock`, then runs `bun install --lockfile-only`. Useful for Docker builds.

### Bun plugins

`bun build` has no plugin flag, so `plugins` runs the build through `Bun.build()`. List module paths whose default export is a `BunPlugin`, an array of them, or a function returning either. A function receives `{ workspaceRoot, projectRoot, projectName, bundle }` (absolute paths; also set as `NX_BUN_WORKSPACE_ROOT` / `NX_BUN_PROJECT_ROOT` for plain plugin objects):

```jsonc
"build": {
  "executor": "@onward-partners/nx-bun:build",
  "options": { "entryPoints": ["apps/cli/src/main.ts"], "outputPath": "dist/apps/cli", "clean": true, "plugins": ["apps/cli/stub-plugin.ts"] }
}
```

Raw `args` work together with `plugins`: they are translated to `Bun.build()` settings (`--minify*`, `--sourcemap`, `--splitting`, `--target`, `--format`, `--packages`, `--outdir`, `--outfile`, `--root`, `--public-path`, `--entry-naming`, `--chunk-naming`, `--asset-naming`, `--banner`, `--footer`, `--env`, `--external`, `--define`, `--loader`, `--conditions`, `--drop`, `--compile`, `--development`, `--production`, `--bytecode`, `--aot`, `--trim`, `--asset`, `--keep-names`, `--allow-overwrite`, `--check`, `--dts`, `--input-sourcemaps`, `--preserve-symlinks`, `--react-fast-refresh`, `--drop-labels`, `--tsconfig-raw`, `--legal-comments`, `--line-limit`, `--abs-paths`) and win over the typed options. Any other flag is an error, not silently ignored.

### Several bundles, naming, banner

`bundles` builds several bundles in one run. Each bundle inherits the target-level options it does not set (`outputPath`, `minify`, ...):

```jsonc
"build": {
  "executor": "@onward-partners/nx-bun:build",
  "options": {
    "outputPath": "dist/apps/api",
    "bundles": [
      { "entryPoints": ["apps/api/src/main.ts"], "target": "bun" },
      {
        "entryPoints": ["apps/api/src/workflows/index.ts"],
        "target": "node",
        "format": "esm",
        "naming": "[name].mjs",
        "banner": "// generated",
        "rewriteDirname": true,
        "external": { "fromPackageJson": true, "exclude": "esm-only" }
      }
    ]
  }
}
```

- **`naming`** – output name pattern for entry points (`[name].js`, `[dir]/[name].[ext]`, ...). Not with `outfile`.
- **`rename`** – renames entry-point outputs after the build: `{ "*.worker.js": "*-worker.js" }`. A pattern without `/` matches the file name only; `*` captures and is repeated in the replacement in order. A key like `/^(.*).worker.js$/` is a regex whose value may use `$1`. Linked source maps follow the rename; chunks and assets keep their names.
- **`banner`** – text at the top of every emitted JavaScript file.
- **`rewriteDirname`** – Bun bakes the absolute *source* path into `__dirname` / `__filename`. This maps both to the emitted file's own location (via `import.meta.url` for ESM) and adds the needed lines to the banner. If Bun still bakes a source path into the emitted code (reported for compiled CJS modules), the build removes those declarations from CJS output, so the bundle's own `__dirname` / `__filename` apply. Needs `format` esm or cjs and a non-browser target.
- **`external`** – a list, or `{ "fromPackageJson": true, "exclude": "esm-only" }`: every dependency of the workspace root `package.json` (or the file named by `fromPackageJson`) stays external, except those in `exclude` (names, `*` globs, and `"esm-only"` for packages whose `exports` offer the main entry to `import` only, i.e. where `require.resolve` fails; `type: module` alone does not count). Uninstalled packages stay external.
- **`externalPatterns`** – extra external specifiers, verbatim, e.g. `["foo/*"]`.

`naming`, `banner`, `rename`, `rewriteDirname`, `bundles`, a computed `external` and `dts` with an `outfile` run the build through `Bun.build()`. `dts`, `generatePackageJson` and `assets` use the target's own `outputPath`/`outfile`, or the first bundle's if only bundles set one; `run` and `prune-lockfile` also look at the first bundle.

### Caching script targets

A `run` target with `main` (a build script) has no inferred cache config. `nx g @onward-partners/nx-bun:init` adds a `targetDefaults` entry for `@onward-partners/nx-bun:run` with the Bun version and `NODE_ENV` as inputs and `{options.outputPath}` as outputs. Set `cache: true` and `outputPath` on the target:

```jsonc
"build-script": {
  "executor": "@onward-partners/nx-bun:run",
  "cache": true,
  "options": { "main": "apps/cli/build.ts", "outputPath": "dist/apps/cli" }
}
```

Every executor accepts `env` and `args` (raw flags). Set `BUN_BIN` to use a specific Bun binary.

## Development

```shell
bun install
bun run typecheck
bun run build      # compiles packages/nx-bun into packages/nx-bun/dist
bun run test       # unit tests (bun test)
bun run e2e        # fresh Nx workspace with the built plugin and real bun
```

The repository is a Bun workspace; the plugin lives in [`packages/nx-bun`](packages/nx-bun).

## Publishing

Every release goes to [npm](https://www.npmjs.com/package/@onward-partners/nx-bun) and to [GitHub Packages](https://github.com/orgs/onward-partners/packages). The publishable package is the build output (`packages/nx-bun/dist`), not the source folder.

**Release (recommended):** bump `version` in `packages/nx-bun/package.json`, commit, then push a matching tag. The `Release` workflow checks the tag against the version, runs typecheck, build, tests and e2e, then publishes to both registries:

- **npm** via [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC, no token, with provenance).
- **GitHub Packages** with the built-in `GITHUB_TOKEN`.

```shell
git tag v0.1.0
git push origin v0.1.0
```

**One-time npm setup:**

1. Create the `onward-partners` organization on npmjs.com.
2. Publish the first version manually (trusted publishing can only be configured for an existing package): `bun run prepublish:check && bun run build`, then `cd packages/nx-bun/dist && npm login && npm publish --access public`.
3. On npmjs.com open the package → _Settings_ → _Trusted Publisher_ → GitHub Actions: organization `onward-partners`, repository `nx-bun`, workflow `release.yml`. Optionally set the package to _Require two-factor authentication and disallow tokens_.

`bun run pack` writes a tarball to `tmp/` so you can inspect the contents first.

### Installing from GitHub Packages

Only needed if you want the GitHub Packages copy instead of npm. GitHub Packages needs authentication even for reading; use a token with `read:packages`.

With Bun, add the scope to `bunfig.toml` (the token is read from the environment):

```toml
[install.scopes]
"@onward-partners" = { url = "https://npm.pkg.github.com", token = "$GITHUB_TOKEN" }
```

With npm, pnpm or yarn, use an `.npmrc`:

```ini
@onward-partners:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

Never commit a literal token.

## License

[MIT](LICENSE)
