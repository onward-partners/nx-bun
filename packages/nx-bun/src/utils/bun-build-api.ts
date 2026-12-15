/**
 * `bun build` (CLI) has no plugin support and cannot set a banner, change the
 * naming of several bundles or compute externals, so those builds run this
 * script, which calls `Bun.build()`. The options come from the
 * `NX_BUN_BUILD_CONFIG` environment variable (JSON), which avoids any shell
 * quoting. The emitted files are written as JSON to the file named by
 * `NX_BUN_BUILD_RESULT`, so the executor can post-process them.
 */
export const BUILD_CONFIG_ENV = 'NX_BUN_BUILD_CONFIG';
export const BUILD_RESULT_ENV = 'NX_BUN_BUILD_RESULT';

/** What plugin modules (functions) get as their argument. */
export interface PluginContext {
  /** Absolute path of the Nx workspace root. */
  workspaceRoot: string;
  /** Absolute path of the project being built (the workspace root if unknown). */
  projectRoot: string;
  projectName?: string;
  /** Index of the bundle being built. */
  bundle: number;
}

export interface BunBuildApiConfig {
  /** Absolute module paths exporting a BunPlugin, an array of them, or a function returning either. */
  plugins: string[];
  context: Omit<PluginContext, 'bundle'>;
  /** One `Bun.build()` configuration (without plugins) per bundle, built in order. */
  builds: Record<string, unknown>[];
}

export const BUILD_SCRIPT = `
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
const { plugins: modules, context, builds } = JSON.parse(process.env.${BUILD_CONFIG_ENV});
const results = [];
let failed = false;
for (const [bundle, config] of builds.entries()) {
  const plugins = [];
  for (const file of modules) {
    const mod = await import(pathToFileURL(file).href);
    let exported = mod.default ?? mod.plugins ?? mod.plugin;
    if (typeof exported === 'function') exported = await exported({ ...context, bundle });
    if (!exported) throw new Error('Plugin module ' + file + ' has no default, "plugins" or "plugin" export.');
    plugins.push(...[].concat(exported));
  }
  const result = await Bun.build({ ...config, plugins });
  for (const log of result.logs) console[log.level === 'error' ? 'error' : 'log'](String(log));
  if (!result.success) { failed = true; break; }
  for (const out of result.outputs) console.log(out.path);
  results.push(result.outputs.map(out => ({ path: out.path, kind: out.kind })));
}
if (process.env.${BUILD_RESULT_ENV}) writeFileSync(process.env.${BUILD_RESULT_ENV}, JSON.stringify(results));
if (failed) process.exit(1);
`;

/** Translate `KEY=VALUE` strings (the CLI `--define` form) to an object. */
export function defineToObject(define: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of define) {
    const i = item.indexOf('=');
    if (i < 1) throw new Error(`Invalid define "${item}", expected KEY=VALUE.`);
    out[item.slice(0, i)] = item.slice(i + 1);
  }
  return out;
}
