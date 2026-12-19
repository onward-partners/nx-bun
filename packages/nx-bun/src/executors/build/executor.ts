import type { ExecutorContext } from '@nx/devkit';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import {
  BUILD_CONFIG_ENV,
  BUILD_RESULT_ENV,
  BUILD_SCRIPT,
  type BunBuildApiConfig,
} from '../../utils/bun-build-api';
import {
  type BuildFormat,
  type BuildOutput,
  type BundleOptions,
  type BundleSetOptions,
  type CompileOptions,
  applyArgs,
  compileOptions,
  applyRename,
  externalPackageNames,
  needsBuildApi,
  outputTarget,
  parseBuildArgs,
  resolveBundles,
  rewriteBakedOutputs,
  resolveExternals,
  toApiConfig,
} from '../../utils/bundle';
import {
  collectNpmDependencies,
  filterDependencies,
} from '../../utils/dependencies';
import { resolveCwd, runBun, toFlags } from '../../utils/run-bun';

export interface BuildExecutorOptions extends BundleSetOptions {
  cwd?: string;
  /**
   * Bun plugins for `Bun.build()`: paths to modules (relative to the workspace
   * root or cwd) whose default export is a BunPlugin, an array of them, or a
   * function returning either. A function receives `{ workspaceRoot,
   * projectRoot, projectName, bundle }`. `bun build` has no plugin flag, so the
   * build then runs through the JavaScript API; raw `args` are translated.
   */
  plugins?: string[];
  /** Empty the output (`outputPath`, or the `outfile`) before building. */
  clean?: boolean;
  /** Write a package.json (without dev tooling) next to the output. */
  generatePackageJson?: boolean;
  /**
   * Emit .d.ts files next to the output with `bun build --dts`, which type
   * checks first: a type error fails the build. Applies to the target's own
   * output, or the first bundle's.
   */
  dts?: boolean;
  /** tsconfig used for `dts` (`--tsconfig-override`). Defaults to the nearest tsconfig.json of each file. */
  tsConfig?: string;
  /** Files or folders copied into the output, relative to the workspace root. */
  assets?: string[];
  env?: Record<string, string>;
  args?: string[];
}

const FLAGS = {
  outputPath: { flag: '--outdir', kind: 'value' },
  outfile: { flag: '--outfile', kind: 'value' },
  target: { flag: '--target', kind: 'value' },
  format: { flag: '--format', kind: 'value' },
  sourcemap: { flag: '--sourcemap', kind: 'value' },
  packages: { flag: '--packages', kind: 'value' },
  minify: { flag: '--minify', kind: 'bool' },
  splitting: { flag: '--splitting', kind: 'bool' },
  compile: { flag: '--compile', kind: 'bool' },
  development: { flag: '--development', kind: 'bool' },
  bytecode: { flag: '--bytecode', kind: 'bool' },
  external: { flag: '--external', kind: 'list' },
  define: { flag: '--define', kind: 'list' },
} as const;

export default async function buildExecutor(
  options: BuildExecutorOptions,
  context: ExecutorContext,
): Promise<{ success: boolean }> {
  const bundles = resolveBundles(options);
  for (const bundle of bundles) {
    if (!bundle.entryPoints?.length) {
      throw new Error('`entryPoints` is required (on the target or each bundle).');
    }
    if (!outputTarget(bundle)) {
      throw new Error('Either `outputPath` or `outfile` is required.');
    }
  }
  const cwd = resolveCwd(context, options.cwd, 'workspace');
  if (options.clean) {
    const targets = new Set(bundles.map(b => outputTarget(b) as string));
    for (const target of targets) clean(target, context.root);
  }

  // `bun build --dts` needs `--outdir`; Bun.build() writes an `outfile` into its folder.
  const dtsWithOutfile = Boolean(options.dts && bundles[0].outfile);
  const useApi =
    Boolean(options.plugins?.length) ||
    dtsWithOutfile ||
    bundles.some(needsBuildApi);
  let externals: string[];
  if (useApi) {
    const built = await buildWithApi(options, bundles, context, cwd);
    if (!built) return { success: false };
    externals = built;
  } else {
    // A single bundle: the top-level options, passed to `bun build` as flags.
    const [bundle] = bundles;
    externals = [...(bundle.external as string[] | undefined ?? []), ...(bundle.externalPatterns ?? [])];
    const { success } = await buildWithCli(options, bundle, externals, cwd);
    if (!success) return { success: false };
  }

  // Output next to which dts, package.json and assets go: the target's own, or the first bundle's.
  const source = outputTarget(options) ? options : bundles[0];
  const outDir = source.outfile
    ? dirname(abs(context.root, source.outfile))
    : abs(context.root, source.outputPath as string);

  if (options.generatePackageJson) {
    const all = bundles.some(b => b.packages === 'external');
    writePackageJson(context, outDir, all ? 'all' : externalPackageNames(externals));
  }
  if (options.assets?.length) copyAssets(options.assets, context.root, outDir);
  return { success: true };
}

const abs = (root: string, p: string) => (isAbsolute(p) ? p : join(root, p));

function clean(target: string, root: string): void {
  const path = abs(root, target);
  const rel = relative(root, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(
      `Refusing to clean ${path}: it must be inside the workspace and not its root.`,
    );
  }
  rmSync(path, { recursive: true, force: true });
}

function buildWithCli(
  options: BuildExecutorOptions,
  bundle: BundleOptions,
  externals: string[],
  cwd: string,
) {
  const args = [
    'build',
    ...(bundle.entryPoints as string[]),
    // `outfile` wins over `outputPath` so configurations can switch to a single file.
    ...toFlags(
      {
        ...bundle,
        compile: Boolean(bundle.compile),
        external: externals,
        outputPath: bundle.outfile ? undefined : bundle.outputPath,
      } as Record<string, unknown>,
      FLAGS,
    ),
    ...compileFlags(compileOptions(bundle.compile)),
    ...(options.dts ? dtsFlags(options, cwd) : []),
    ...(options.args ?? []),
  ];
  return runBun(args, { cwd, env: options.env });
}

/**
 * Build every bundle through `Bun.build()`. Returns the combined external
 * list (for `generatePackageJson`), or undefined when a bundle failed.
 */
async function buildWithApi(
  options: BuildExecutorOptions,
  bundles: BundleOptions[],
  context: ExecutorContext,
  cwd: string,
): Promise<string[] | undefined> {
  const parsed = parseBuildArgs(options.args);
  const externals = new Set<string>();
  const outDirs: string[] = [];
  const renames: (Record<string, string> | undefined)[] = [];
  const rewrites: (BuildFormat | undefined)[] = [];
  const builds = bundles.map((original, i) => {
    const bundle = applyArgs(original, parsed);
    const list = resolveExternals(bundle, context.root);
    for (const e of list) externals.add(e);
    const { config, outDir } = toApiConfig(bundle, parsed, list, cwd);
    if (options.dts && i === 0) {
      config.dts = true;
      if (options.tsConfig) config.tsconfig = abs(cwd, options.tsConfig);
    }
    outDirs.push(outDir);
    renames.push(bundle.rename);
    rewrites.push(bundle.rewriteDirname ? (bundle.format ?? "esm") : undefined);
    return config;
  });

  const projectRoot = projectRootOf(context);
  const payload: BunBuildApiConfig = {
    plugins: (options.plugins ?? []).map(p => abs(cwd, p)),
    context: {
      workspaceRoot: context.root,
      projectRoot,
      projectName: context.projectName,
    },
    builds,
  };
  console.log(
    `> bun build (Bun.build API, ${builds.length} bundle(s), ${payload.plugins.length} plugin(s))`,
  );
  // A temp file, not `bun -e`: the script spans lines, which a Windows shell
  // fallback would mangle.
  const dir = mkdtempSync(join(tmpdir(), 'nx-bun-build-'));
  const script = join(dir, 'build.mjs');
  const resultFile = join(dir, 'result.json');
  writeFileSync(script, BUILD_SCRIPT);
  try {
    const { success } = await runBun(['run', script], {
      cwd,
      env: {
        ...options.env,
        [BUILD_CONFIG_ENV]: JSON.stringify(payload),
        [BUILD_RESULT_ENV]: resultFile,
        NX_BUN_WORKSPACE_ROOT: context.root,
        NX_BUN_PROJECT_ROOT: projectRoot,
      },
    });
    if (!success) return undefined;
    const results: BuildOutput[][] = JSON.parse(readFileSync(resultFile, 'utf8'));
    results.forEach((outputs, i) => {
      const format = rewrites[i];
      if (format) rewriteBakedOutputs(outputs, format);
      const rename = renames[i];
      if (!rename || !Object.keys(rename).length) return;
      for (const line of applyRename(outputs, outDirs[i], rename)) {
        console.log(`> renamed ${line}`);
      }
    });
    return [...externals];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function projectRootOf(context: ExecutorContext): string {
  const root =
    context.projectsConfigurations?.projects[context.projectName ?? '']?.root;
  return root ? join(context.root, root) : context.root;
}

/** `bun build` flags for a `compile` object. */
function compileFlags(compile: CompileOptions | undefined): string[] {
  if (!compile) return [];
  const flags: string[] = [];
  if (compile.aot) flags.push('--aot');
  if (compile.trim) flags.push('--trim');
  for (const asset of compile.assets ?? []) flags.push(`--asset=${asset}`);
  if (compile.autoloadDotenv !== undefined)
    flags.push(`--${compile.autoloadDotenv ? '' : 'no-'}compile-autoload-dotenv`);
  if (compile.autoloadBunfig !== undefined)
    flags.push(`--${compile.autoloadBunfig ? '' : 'no-'}compile-autoload-bunfig`);
  return flags;
}

/** `bun build` flags for `dts`. */
function dtsFlags(options: BuildExecutorOptions, cwd: string): string[] {
  return [
    '--dts',
    ...(options.tsConfig
      ? [`--tsconfig-override=${abs(cwd, options.tsConfig)}`]
      : []),
  ];
}

function writePackageJson(
  context: ExecutorContext,
  outDir: string,
  mode: 'all' | string[],
): void {
  const project =
    context.projectsConfigurations?.projects[context.projectName ?? ''];
  const source = join(context.root, project?.root ?? '.', 'package.json');
  if (!existsSync(source)) {
    throw new Error(`generatePackageJson needs ${source}`);
  }
  const pkg = JSON.parse(readFileSync(source, 'utf8'));
  const { scripts, devDependencies, nx, ...rest } = pkg;

  const deps = filterDependencies(
    collectNpmDependencies(context.projectGraph, context.projectName as string),
    mode,
  );
  const out = {
    ...rest,
    private: undefined,
    dependencies: { ...rest.dependencies, ...deps },
  };
  if (!Object.keys(out.dependencies).length)
    delete (out as Record<string, unknown>).dependencies;

  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, 'package.json'),
    JSON.stringify(out, null, 2) + '\n',
  );
}

function copyAssets(assets: string[], root: string, outDir: string): void {
  for (const asset of assets) {
    const from = abs(root, asset);
    if (!existsSync(from)) throw new Error(`Asset not found: ${asset}`);
    cpSync(from, join(outDir, from.split(/[\\/]/).pop() as string), {
      recursive: true,
    });
  }
}
