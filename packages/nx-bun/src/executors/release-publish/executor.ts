import type { ExecutorContext } from '@nx/devkit';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { runBun, toFlags } from '../../utils/run-bun';

export interface ReleasePublishExecutorOptions {
  /** Directory holding the built package (with its package.json). */
  packageRoot?: string;
  registry?: string;
  tag?: string;
  access?: 'public' | 'restricted';
  otp?: string;
  dryRun?: boolean;
  /** Do not fail when this version is already published. Default true. */
  tolerateRepublish?: boolean;
  /** Passed by `nx release`; Bun needs no special handling for it. */
  firstRelease?: boolean;
  env?: Record<string, string>;
  args?: string[];
}

const FLAGS = {
  registry: { flag: '--registry', kind: 'value' },
  tag: { flag: '--tag', kind: 'value' },
  access: { flag: '--access', kind: 'value' },
  otp: { flag: '--otp', kind: 'value' },
  dryRun: { flag: '--dry-run', kind: 'bool' },
  tolerateRepublish: { flag: '--tolerate-republish', kind: 'bool' },
} as const;

/**
 * Publish with `bun publish`. `@nx/js:release-publish` adds `--json`, which
 * Bun does not know, so `nx release publish` needs this executor instead.
 */
export default async function releasePublishExecutor(
  options: ReleasePublishExecutorOptions,
  context: ExecutorContext,
): Promise<{ success: boolean }> {
  const project =
    context.projectsConfigurations?.projects[context.projectName ?? ''];
  const packageRoot = options.packageRoot ?? project?.root;
  if (!packageRoot) throw new Error('`packageRoot` is required.');
  const cwd = isAbsolute(packageRoot)
    ? packageRoot
    : join(context.root, packageRoot);
  if (!existsSync(join(cwd, 'package.json'))) {
    throw new Error(
      `No package.json in ${cwd}. Build the project first (add its build target to dependsOn).`,
    );
  }

  const { version } = JSON.parse(
    readFileSync(join(cwd, 'package.json'), 'utf8'),
  ) as { version?: string };
  const { success } = await runBun(publishArgs(options, version), {
    cwd,
    env: options.env,
  });
  return { success };
}

/**
 * The dist-tag for a prerelease version: its first identifier if that is a
 * name (`1.0.0-beta.1` gives `beta`), otherwise `next`. Undefined for a release.
 */
export function prereleaseTag(version: string | undefined): string | undefined {
  const pre = version?.split('+')[0].split('-').slice(1).join('-');
  if (!pre) return undefined;
  const id = pre.split('.')[0];
  return /^[a-z][\w-]*$/i.test(id) && id !== 'latest' ? id : 'next';
}

/**
 * The `bun publish` arguments. Never includes `--json`. Bun 1.5 refuses to
 * publish a prerelease without `--tag`, so one is derived from the version.
 * `--provenance`, which Bun ignored before and rejects since 1.5, is dropped.
 */
export function publishArgs(
  options: ReleasePublishExecutorOptions,
  version?: string,
): string[] {
  const args = (options.args ?? []).filter(arg => {
    if (arg !== '--provenance' && !arg.startsWith('--provenance=')) return true;
    console.warn(
      '`bun publish` does not support --provenance (Bun 1.5 rejects it); dropping it.',
    );
    return false;
  });
  const hasTag = args.some(a => a === '--tag' || a.startsWith('--tag='));
  const tag = options.tag ?? (hasTag ? undefined : prereleaseTag(version));
  return [
    'publish',
    ...toFlags(
      { tolerateRepublish: true, ...options, tag } as Record<string, unknown>,
      FLAGS,
    ),
    ...args,
  ];
}
