import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { defineToObject } from './bun-build-api';
import { toPosix } from './run-bun';

export type BuildTarget = 'browser' | 'bun' | 'node';
export type BuildFormat = 'esm' | 'cjs' | 'iife';

/** `external` computed from a package.json instead of a static list. */
export interface ExternalFromPackageJson {
  /** `true`: the workspace root package.json. A string: that file (relative to the workspace root). */
  fromPackageJson: boolean | string;
  /**
   * Dependencies to bundle instead. `"esm-only"` stands for every package
   * that cannot be `require()`d; other entries are package names or `*` globs.
   */
  exclude?: string | string[];
}

/** `compile` as an object: a standalone executable with Bun 1.5's compile settings. */
export interface CompileOptions {
  /** Compile to machine code ahead of time (`--aot`, experimental). Type errors fail the build. */
  aot?: boolean;
  /** Remove the Bun and Node.js APIs the code never calls (`--trim`, experimental). */
  trim?: boolean;
  /** Files or folders embedded into the executable (`--asset`), relative to the cwd. */
  assets?: string[];
  /** Whether the executable loads .env files (`--[no-]compile-autoload-dotenv`). Bun: true, false with aot. */
  autoloadDotenv?: boolean;
  /** Whether the executable loads bunfig.toml (`--[no-]compile-autoload-bunfig`). Bun: true, false with aot or trim. */
  autoloadBunfig?: boolean;
}

/** Everything that can differ between two bundles of one build target. */
export interface BundleOptions {
  entryPoints?: string[];
  outputPath?: string;
  outfile?: string;
  target?: BuildTarget;
  format?: BuildFormat;
  minify?: boolean;
  sourcemap?: 'none' | 'linked' | 'inline' | 'external';
  splitting?: boolean;
  /** A standalone executable: `true`, or an object with compile settings. */
  compile?: boolean | CompileOptions;
  /** Build for development (`--development`). Bun 1.5 builds for production by default and inlines NODE_ENV. */
  development?: boolean;
  /** Ship a bytecode cache (`--bytecode`), for faster startup. */
  bytecode?: boolean;
  packages?: 'bundle' | 'external';
  external?: string[] | ExternalFromPackageJson;
  /** Extra external specifiers, verbatim (Bun accepts `*`, e.g. `foo/*`). */
  externalPatterns?: string[];
  define?: string[];
  /** Output name pattern for entry points (`[name].js`, `[dir]/[name].[ext]`, ...). */
  naming?: string;
  /** Text put at the top of every emitted JavaScript file. */
  banner?: string;
  /**
   * Rename entry-point outputs after the build: `{ "*.worker.js": "*-worker.js" }`.
   * A key like `/^(.*)\.worker\.js$/` is a regex and its value may use `$1`.
   */
  rename?: Record<string, string>;
  /** Make `__dirname` / `__filename` point at the emitted file, not at the source. */
  rewriteDirname?: boolean;
}

/** Options that only exist per bundle; everything else is shared by all of them. */
export interface BundleSetOptions extends BundleOptions {
  /** Several bundles; every bundle inherits the top-level options it does not set. */
  bundles?: BundleOptions[];
}

/**
 * The bundles a build target produces: `bundles`, each on top of the shared
 * top-level options, or the top-level options as the only bundle.
 */
export function resolveBundles(options: BundleSetOptions): BundleOptions[] {
  const { bundles, ...shared } = options;
  if (!bundles?.length) return [shared];
  return bundles.map(bundle => {
    const merged: BundleOptions = { ...pickBundle(shared), ...bundle };
    // Either output option of a bundle replaces the inherited one, not adds to it.
    if (bundle.outputPath && !bundle.outfile) delete merged.outfile;
    if (bundle.outfile && !bundle.outputPath) delete merged.outputPath;
    return merged;
  });
}

const BUNDLE_KEYS: (keyof BundleOptions)[] = [
  'entryPoints',
  'outputPath',
  'outfile',
  'target',
  'format',
  'minify',
  'sourcemap',
  'splitting',
  'compile',
  'development',
  'bytecode',
  'packages',
  'external',
  'externalPatterns',
  'define',
  'naming',
  'banner',
  'rename',
  'rewriteDirname',
];

function pickBundle(options: BundleOptions): BundleOptions {
  const out: Record<string, unknown> = {};
  for (const key of BUNDLE_KEYS) {
    if (options[key] !== undefined) out[key] = options[key];
  }
  return out as BundleOptions;
}

/** The output file or folder a bundle writes to (`outfile` wins). */
export const outputTarget = (b: BundleOptions) => b.outfile ?? b.outputPath;

/** Whether a bundle needs `Bun.build()`: `bun build` cannot do these. */
export function needsBuildApi(bundle: BundleOptions): boolean {
  return Boolean(
    bundle.naming ||
    bundle.banner ||
    bundle.rewriteDirname ||
    (bundle.rename && Object.keys(bundle.rename).length) ||
    (bundle.external && !Array.isArray(bundle.external)),
  );
}

// ---------------------------------------------------------------------------
// Raw `bun build` flags for the Bun.build() API
// ---------------------------------------------------------------------------

export interface ParsedArgs {
  options: BundleOptions;
  /** Bun.build() settings that have no typed option. */
  extra: Record<string, unknown>;
  chunkNaming?: string;
  assetNaming?: string;
}

const SOURCEMAPS = ['none', 'linked', 'inline', 'external'];
const BOOLEAN_FLAGS = new Set([
  '--minify',
  '--minify-whitespace',
  '--minify-syntax',
  '--minify-identifiers',
  '--splitting',
  '--compile',
  '--development',
  '--production',
  '--bytecode',
  '--aot',
  '--trim',
  '--keep-names',
  '--allow-overwrite',
  '--check',
  '--dts',
  '--input-sourcemaps',
  '--preserve-symlinks',
  '--react-fast-refresh',
]);
const VALUE_FLAGS = new Set([
  '--target',
  '--format',
  '--packages',
  '--outdir',
  '--outfile',
  '--root',
  '--public-path',
  '--entry-naming',
  '--chunk-naming',
  '--asset-naming',
  '--banner',
  '--footer',
  '--env',
  '--external',
  '-e',
  '--define',
  '-d',
  '--loader',
  '--conditions',
  '--drop',
  '--drop-labels',
  '--asset',
  '--tsconfig-raw',
  '--legal-comments',
  '--line-limit',
  '--abs-paths',
]);

/**
 * Translate raw `bun build` flags (the executor's `args`) into `Bun.build()`
 * settings, so `args` also works when the build runs through the API. Flags
 * that have no API counterpart are an error rather than silently dropped.
 */
export function parseBuildArgs(args: string[] = []): ParsedArgs {
  const result: ParsedArgs = { options: {}, extra: {} };
  const o = result.options as Record<string, unknown>;
  const minify: Record<string, boolean> = {};
  const lists: Record<string, string[]> = {};
  const push = (key: string, ...values: string[]) =>
    (lists[key] ??= []).push(...values);
  const compile: Record<string, unknown> = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    let value = eq === -1 ? undefined : arg.slice(eq + 1);

    if (flag === '--sourcemap') {
      // Bare `--sourcemap` means `linked`; a following value is only taken if it is one.
      if (value === undefined && SOURCEMAPS.includes(args[i + 1] ?? '')) {
        value = args[++i];
      }
      o.sourcemap = value ?? 'linked';
      continue;
    }
    if (BOOLEAN_FLAGS.has(flag)) {
      if (value !== undefined) {
        throw new Error(`Flag ${flag} does not take a value (got "${arg}").`);
      }
      switch (flag) {
        case '--minify':
          o.minify = true;
          break;
        case '--production':
          // Production is Bun's default; the flag also minifies.
          o.development = false;
          o.minify = true;
          break;
        case '--aot':
        case '--trim':
          compile[flag.slice(2)] = true;
          break;
        case '--keep-names':
          minify.keepNames = true;
          break;
        case '--compile':
        case '--splitting':
        case '--development':
        case '--bytecode':
          o[flag.slice(2)] = true;
          break;
        default:
          if (flag.startsWith('--minify-')) minify[flag.slice(9)] = true;
          else result.extra[camel(flag.slice(2))] = true;
      }
      continue;
    }
    if (!VALUE_FLAGS.has(flag)) {
      throw new Error(
        `Unsupported flag "${arg}" in \`args\`: it has no Bun.build() equivalent, so it cannot be used with \`plugins\`, \`bundles\`, \`naming\`, \`banner\`, \`rename\`, \`rewriteDirname\` or a computed \`external\`. Use the typed options.`,
      );
    }
    if (value === undefined) {
      value = args[++i];
      if (value === undefined) throw new Error(`Flag ${flag} needs a value.`);
    }

    switch (flag) {
      case '--target':
      case '--format':
      case '--packages':
      case '--outfile':
      case '--banner':
        o[flag.slice(2)] = value;
        break;
      case '--outdir':
        o.outputPath = value;
        break;
      case '--entry-naming':
        o.naming = value;
        break;
      case '--chunk-naming':
        result.chunkNaming = value;
        break;
      case '--asset-naming':
        result.assetNaming = value;
        break;
      case '--root':
        result.extra.root = value;
        break;
      case '--public-path':
        result.extra.publicPath = value;
        break;
      case '--footer':
        result.extra.footer = value;
        break;
      case '--env':
        result.extra.env = value;
        break;
      case '--external':
      case '-e':
        push('externalPatterns', value);
        break;
      case '--define':
      case '-d':
        push('define', value);
        break;
      case '--loader':
        push('loader', value);
        break;
      case '--conditions':
        push('conditions', value);
        break;
      case '--drop':
        push('drop', value);
        break;
      case '--drop-labels':
        push('dropLabels', ...value.split(','));
        break;
      case '--abs-paths':
        push('absPaths', ...value.split(','));
        break;
      case '--asset':
        push('assets', value);
        break;
      case '--tsconfig-raw':
        result.extra.tsconfigRaw = value;
        break;
      case '--legal-comments':
        result.extra.legalComments = value;
        break;
      case '--line-limit':
        result.extra.lineLimit = Number(value);
        break;
    }
  }

  if (Object.keys(minify).length) {
    // `--minify` with `--keep-names` needs the object form too.
    const all = o.minify === true;
    result.extra.minify = {
      whitespace: all,
      syntax: all,
      identifiers: all,
      ...minify,
    };
    delete o.minify;
  }
  if (lists.assets) compile.assets = lists.assets;
  if (Object.keys(compile).length) o.compile = compile as CompileOptions;
  if (lists.dropLabels) result.extra.dropLabels = lists.dropLabels;
  if (lists.absPaths) result.extra.absPaths = lists.absPaths;
  if (lists.externalPatterns) o.externalPatterns = lists.externalPatterns;
  if (lists.define) o.define = lists.define;
  if (lists.conditions) result.extra.conditions = lists.conditions;
  if (lists.drop) result.extra.drop = lists.drop;
  if (lists.loader) {
    result.extra.loader = Object.fromEntries(
      lists.loader.map(item => {
        const i = item.indexOf(':');
        if (i < 1) throw new Error(`Invalid loader "${item}", expected .ext:loader.`);
        return [item.slice(0, i), item.slice(i + 1)];
      }),
    );
  }
  return result;
}

const camel = (flag: string) =>
  flag.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** `compile` settings of a bundle as an object, or undefined when it does not compile. */
export function compileOptions(
  compile: BundleOptions['compile'],
): CompileOptions | undefined {
  if (!compile) return undefined;
  return compile === true ? {} : compile;
}

/** Raw `args` win over the typed options, as they come last on the CLI. */
export function applyArgs(bundle: BundleOptions, parsed: ParsedArgs): BundleOptions {
  const merged: BundleOptions = { ...bundle, ...parsed.options };
  if (parsed.options.compile) {
    // `--aot` / `--asset` add to the typed compile settings instead of replacing them.
    const fromArgs = compileOptions(parsed.options.compile) as CompileOptions;
    const typed = compileOptions(bundle.compile) ?? {};
    merged.compile =
      parsed.options.compile === true && !bundle.compile
        ? true
        : {
            ...typed,
            ...fromArgs,
            assets:
              typed.assets || fromArgs.assets
                ? [...(typed.assets ?? []), ...(fromArgs.assets ?? [])]
                : undefined,
          };
  }
  if (parsed.options.outputPath && !parsed.options.outfile) delete merged.outfile;
  if (parsed.options.outfile && !parsed.options.outputPath) delete merged.outputPath;
  if (bundle.define || parsed.options.define) {
    merged.define = [...(bundle.define ?? []), ...(parsed.options.define ?? [])];
  }
  if (bundle.externalPatterns || parsed.options.externalPatterns) {
    merged.externalPatterns = [
      ...(bundle.externalPatterns ?? []),
      ...(parsed.options.externalPatterns ?? []),
    ];
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Externals
// ---------------------------------------------------------------------------

const globToRegExp = (glob: string) =>
  new RegExp(
    '^' +
      glob
        .split('*')
        .map(s => s.replace(/[.+?^${}()|[\]\\/]/g, '\\$&'))
        .join('.*') +
      '$',
  );

/** Conditions Node uses when a package is loaded with `require()`. */
const REQUIRE_CONDITIONS = new Set([
  'node',
  'require',
  'module-sync',
  'node-addons',
  'default',
]);

/** Node's package-exports target resolution; undefined when no condition matches. */
function resolveExportTarget(node: unknown): string | undefined {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = resolveExportTarget(item);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (!REQUIRE_CONDITIONS.has(key)) continue;
      const hit = resolveExportTarget(value);
      if (hit !== undefined) return hit;
    }
  }
  return undefined;
}

/**
 * Whether `require('<pkg>')` cannot resolve the package's main entry, which is
 * what `require.resolve` reports as ERR_PACKAGE_PATH_NOT_EXPORTED: its
 * `exports` offer the main entry only to `import`. `type: module` alone says
 * nothing (`@angular/core` has it but exports a `default` condition), and a
 * package without a main entry in `exports` (subpaths only) cannot be judged.
 */
export function isEsmOnlyManifest(pkg: Record<string, any>): boolean {
  const exports = pkg.exports;
  if (exports === undefined || exports === null) return false;
  const isMap =
    typeof exports === 'object' &&
    !Array.isArray(exports) &&
    Object.keys(exports).some(k => k.startsWith('.'));
  if (isMap) {
    if (!('.' in exports)) return false;
    return resolveExportTarget(exports['.']) === undefined;
  }
  return resolveExportTarget(exports) === undefined;
}

/** package.json of an installed package, looked up from each start directory upwards. */
function findManifest(name: string, startDirs: string[]) {
  for (const start of startDirs) {
    for (let dir = start; ; dir = dirname(dir)) {
      const file = join(dir, 'node_modules', name, 'package.json');
      if (existsSync(file)) {
        return JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
      }
      if (dirname(dir) === dir) break;
    }
  }
  return undefined;
}

/**
 * The `external` list of a bundle. With `fromPackageJson` every dependency of
 * that package.json stays external, minus the `exclude`d ones; a package that
 * is not installed cannot be judged and stays external.
 */
export function resolveExternals(
  bundle: BundleOptions,
  root: string,
): string[] {
  const out = new Set<string>();
  const ext = bundle.external;
  if (Array.isArray(ext)) {
    for (const item of ext) out.add(item);
  } else if (ext?.fromPackageJson) {
    const file =
      ext.fromPackageJson === true
        ? join(root, 'package.json')
        : isAbsolute(ext.fromPackageJson)
          ? ext.fromPackageJson
          : join(root, ext.fromPackageJson);
    if (!existsSync(file)) {
      throw new Error(`external.fromPackageJson: ${file} does not exist.`);
    }
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    const excludes = ([] as string[]).concat(ext.exclude ?? []);
    const bundleEsmOnly = excludes.includes('esm-only');
    const excluded = excludes
      .filter(e => e !== 'esm-only')
      .map(globToRegExp);
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      if (excluded.some(re => re.test(name))) continue;
      if (bundleEsmOnly) {
        const manifest = findManifest(name, [dirname(file), root]);
        if (manifest && isEsmOnlyManifest(manifest)) continue;
      }
      out.add(name);
    }
  }
  for (const pattern of bundle.externalPatterns ?? []) out.add(pattern);
  return [...out];
}

/** Package names behind an external list (`foo/*` -> `foo`), for `generatePackageJson`. */
export const externalPackageNames = (externals: string[]) =>
  externals.map(e => e.replace(/\/\*$/, ''));

// ---------------------------------------------------------------------------
// Bun.build() configuration
// ---------------------------------------------------------------------------

const ESM_DIRNAME_BANNER = [
  "import { fileURLToPath as __nxBunFileURLToPath } from 'node:url';",
  "import { dirname as __nxBunDirOf } from 'node:path';",
  'const __nxBunFilename = __nxBunFileURLToPath(import.meta.url);',
  'const __nxBunDirname = __nxBunDirOf(__nxBunFilename);',
].join('\n');
const CJS_DIRNAME_BANNER =
  'const __nxBunFilename = __filename;\nconst __nxBunDirname = __dirname;';

/**
 * Bun bakes the absolute *source* path into `__dirname` / `__filename` when
 * bundling. Mapping both to identifiers the banner defines from the emitted
 * file's own location makes them correct wherever the bundle runs.
 */
function dirnameRewrite(bundle: BundleOptions) {
  if (bundle.target === 'browser') {
    throw new Error('`rewriteDirname` is not supported for `target: browser`.');
  }
  if (bundle.format === 'iife') {
    throw new Error('`rewriteDirname` needs `format` esm or cjs, not iife.');
  }
  return {
    banner: bundle.format === 'cjs' ? CJS_DIRNAME_BANNER : ESM_DIRNAME_BANNER,
    define: { __dirname: '__nxBunDirname', __filename: '__nxBunFilename' },
  };
}

const abs = (base: string, p: string) => (isAbsolute(p) ? p : join(base, p));

/** The `Bun.build()` settings (without plugins) of one bundle, and where it writes. */
export function toApiConfig(
  bundle: BundleOptions,
  parsed: ParsedArgs,
  externals: string[],
  cwd: string,
): { config: Record<string, unknown>; outDir: string } {
  if (!bundle.entryPoints?.length) {
    throw new Error('Every bundle needs `entryPoints`.');
  }
  const rewrite = bundle.rewriteDirname ? dirnameRewrite(bundle) : undefined;
  const banner = [bundle.banner, rewrite?.banner].filter(Boolean).join('\n');
  const define = {
    ...rewrite?.define,
    ...(bundle.define ? defineToObject(bundle.define) : undefined),
  };

  // Flags only ever switch parts of minifying on, so they add to a typed `minify: true`.
  const partial = parsed.extra.minify as Record<string, boolean> | undefined;
  const minify =
    partial && bundle.minify === true
      ? { ...partial, whitespace: true, syntax: true, identifiers: true }
      : (partial ?? bundle.minify);

  const config: Record<string, unknown> = {
    entrypoints: bundle.entryPoints,
    target: bundle.target,
    format: bundle.format,
    sourcemap: bundle.sourcemap,
    splitting: bundle.splitting,
    packages: bundle.packages,
    external: externals.length ? externals : undefined,
    define: Object.keys(define).length ? define : undefined,
    banner: banner || undefined,
    development: bundle.development,
    bytecode: bundle.bytecode,
    ...parsed.extra,
    minify,
  };
  const compile = compileOptions(bundle.compile);
  if (compile) {
    const settings = Object.fromEntries(
      Object.entries({
        ...compile,
        assets: compile.assets?.map(a => abs(cwd, a)),
      }).filter(([, v]) => v !== undefined),
    );
    config.compile = Object.keys(settings).length ? settings : true;
  }

  let outDir: string;
  if (bundle.outfile) {
    if (bundle.naming) {
      throw new Error('`naming` cannot be combined with `outfile`.');
    }
    // Bun.build() has no `outfile`: write into its folder under that name.
    const file = abs(cwd, bundle.outfile);
    outDir = dirname(file);
    config.naming = basename(file);
  } else if (bundle.outputPath) {
    outDir = abs(cwd, bundle.outputPath);
    config.naming = bundle.naming;
  } else {
    throw new Error('Either `outputPath` or `outfile` is required.');
  }
  config.outdir = outDir;
  if (parsed.chunkNaming || parsed.assetNaming) {
    config.naming = {
      entry: config.naming,
      chunk: parsed.chunkNaming,
      asset: parsed.assetNaming,
    };
  }
  return { config, outDir };
}

const STRING_LITERAL = String.raw`(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')`;
const BAKED = String.raw`__(?:dirname|filename)\s*=\s*${STRING_LITERAL}`;
const BAKED_DECLARATION = new RegExp(
  String.raw`\bvar\s+${BAKED}(?:\s*,\s*${BAKED})*\s*;?`,
  'g',
);
const BAKED_FIRST_OF_MANY = new RegExp(String.raw`\bvar\s+${BAKED}\s*,\s*`, 'g');
const BAKED_LATER_OF_MANY = new RegExp(String.raw`\s*,\s*${BAKED}`, 'g');
const BAKED_ASSIGNMENT = new RegExp(
  String.raw`\b(__dirname|__filename)(\s*=\s*)${STRING_LITERAL}`,
  'g',
);

/**
 * Bun bakes the absolute *source* path into `var __dirname = "..."` /
 * `var __filename = "..."`, once per module. `define` normally removes those
 * declarations; where it does not (reported for compiled CJS modules), this
 * fixes the emitted code itself:
 *
 * - CJS: the declarations are deleted. The bundle's own `__dirname` /
 *   `__filename` (Node's and Bun's module wrapper provide them) are then the
 *   ones every module sees. Reassigning would not work, a nested module
 *   function would read its own hoisted, undefined `var`.
 * - ESM has no such globals; the baked values are pointed at the identifiers
 *   the banner defines, and only when the banner is there.
 */
export function rewriteBakedPaths(
  code: string,
  format: BuildFormat = 'esm',
): string {
  if (format === 'cjs') {
    return code
      .replace(BAKED_FIRST_OF_MANY, 'var ')
      .replace(BAKED_DECLARATION, '')
      .replace(BAKED_LATER_OF_MANY, '');
  }
  if (!code.includes('const __nxBunFilename')) return code;
  return code.replace(
    BAKED_ASSIGNMENT,
    (_, name: string, eq: string) =>
      `${name}${eq}${name === '__dirname' ? '__nxBunDirname' : '__nxBunFilename'}`,
  );
}

/** Apply `rewriteBakedPaths` to the emitted JavaScript files of a build. */
export function rewriteBakedOutputs(
  outputs: BuildOutput[],
  format: BuildFormat = 'esm',
): void {
  for (const { path, kind } of outputs) {
    if (kind !== 'entry-point' && kind !== 'chunk') continue;
    if (!/\.[cm]?js$/.test(path)) continue;
    const code = readFileSync(path, 'utf8');
    const next = rewriteBakedPaths(code, format);
    if (next !== code) writeFileSync(path, next);
  }
}

// ---------------------------------------------------------------------------
// Renaming entry-point outputs
// ---------------------------------------------------------------------------

/** Build a rename function: output path (relative, posix) -> new path, or undefined. */
export function compileRename(
  rename: Record<string, string>,
): (relPath: string) => string | undefined {
  const rules = Object.entries(rename).map(([pattern, replacement]) => {
    const regex = /^\/(.+)\/([a-z]*)$/.exec(pattern);
    if (regex) {
      const re = new RegExp(regex[1], regex[2]);
      return (rel: string) => (re.test(rel) ? rel.replace(re, replacement) : undefined);
    }
    // Glob: `*` matches anything and is repeated in the replacement, in order.
    // Without a slash the pattern only looks at the file name.
    const re = new RegExp(
      '^' +
        pattern
          .split('*')
          .map(s => s.replace(/[.+?^${}()|[\]\\/]/g, '\\$&'))
          .join('(.*)') +
        '$',
    );
    const nameOnly = !pattern.includes('/');
    return (rel: string) => {
      const dir = nameOnly ? dirname(rel) : '.';
      const subject = nameOnly ? basename(rel) : rel;
      const m = re.exec(subject);
      if (!m) return undefined;
      let n = 1;
      const renamed = replacement.replace(/\*/g, () => m[n++] ?? '');
      return nameOnly && dir !== '.' ? `${dir}/${renamed}` : renamed;
    };
  });
  return rel => {
    for (const rule of rules) {
      const renamed = rule(rel);
      if (renamed !== undefined) return renamed;
    }
    return undefined;
  };
}

export interface BuildOutput {
  path: string;
  kind: string;
}

/**
 * Rename the entry-point outputs of a finished build (and their linked
 * source maps). Chunks and assets keep their names.
 */
export function applyRename(
  outputs: BuildOutput[],
  outDir: string,
  rename: Record<string, string>,
): string[] {
  const rule = compileRename(rename);
  const renamed: string[] = [];
  for (const output of outputs) {
    if (output.kind !== 'entry-point') continue;
    const rel = toPosix(relative(outDir, output.path));
    const next = rule(rel);
    if (!next || next === rel) continue;
    const to = join(outDir, next);
    if (existsSync(to)) {
      throw new Error(`Cannot rename ${rel} to ${next}: the target exists.`);
    }
    mkdirSync(dirname(to), { recursive: true });
    renameSync(output.path, to);
    const map = `${output.path}.map`;
    if (existsSync(map)) {
      renameSync(map, `${to}.map`);
      const text = readFileSync(to, 'utf8');
      writeFileSync(
        to,
        text.split(`${basename(output.path)}.map`).join(`${basename(to)}.map`),
      );
    }
    renamed.push(`${rel} -> ${next}`);
  }
  return renamed;
}
