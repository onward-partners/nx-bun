import { ExecutorContext } from '@nx/devkit';
import { resolveCwd, runBun, toFlags } from '../../utils/run-bun';

export interface TestExecutorOptions {
  testFiles?: string[];
  cwd?: string;
  timeout?: number;
  bail?: number | boolean;
  coverage?: boolean;
  coverageReporter?: string[];
  coverageDir?: string;
  updateSnapshots?: boolean;
  watch?: boolean;
  testNamePattern?: string;
  reporter?: 'junit' | 'dots';
  reporterOutfile?: string;
  passWithNoTests?: boolean;
  concurrent?: boolean;
  randomize?: boolean;
  only?: boolean;
  /** Run files in N worker processes (`--parallel`); true = one per CPU core. */
  parallel?: number | boolean;
  /** Fresh global object per file (`--isolate`), or only fresh modules (`"modules"`). */
  isolate?: boolean | 'modules';
  /** Run one part of the files, e.g. "1/3" (`--shard`). */
  shard?: string;
  /** JSON file(s) of per-file durations that balance shards and parallel workers (`--timings`). */
  timings?: string[];
  /** Write measured durations to the first `timings` file (`--update-timings`). */
  updateTimings?: boolean;
  /** DOM for the test files (`--environment`). */
  environment?: 'node' | 'jsdom' | 'happy-dom';
  /** Only test files affected by git changes (`--changed`); a string compares against that commit or branch. */
  changed?: boolean | string;
  /** Read test file paths from this file, one per line (`--files-from`). */
  filesFrom?: string;
  /** Type check before running (`--check`). */
  check?: boolean;
  /** How the junit reporter writes describe blocks (`--reporter-junit-suites`). */
  reporterJunitSuites?: 'nested' | 'flat';
  env?: Record<string, string>;
  args?: string[];
}

const FLAGS = {
  timeout: { flag: '--timeout', kind: 'value' },
  coverageDir: { flag: '--coverage-dir', kind: 'value' },
  testNamePattern: { flag: '--test-name-pattern', kind: 'value' },
  reporter: { flag: '--reporter', kind: 'value' },
  reporterOutfile: { flag: '--reporter-outfile', kind: 'value' },
  coverageReporter: { flag: '--coverage-reporter', kind: 'list' },
  coverage: { flag: '--coverage', kind: 'bool' },
  updateSnapshots: { flag: '--update-snapshots', kind: 'bool' },
  watch: { flag: '--watch', kind: 'bool' },
  passWithNoTests: { flag: '--pass-with-no-tests', kind: 'bool' },
  concurrent: { flag: '--concurrent', kind: 'bool' },
  randomize: { flag: '--randomize', kind: 'bool' },
  only: { flag: '--only', kind: 'bool' },
  shard: { flag: '--shard', kind: 'value' },
  environment: { flag: '--environment', kind: 'value' },
  filesFrom: { flag: '--files-from', kind: 'value' },
  reporterJunitSuites: { flag: '--reporter-junit-suites', kind: 'value' },
  updateTimings: { flag: '--update-timings', kind: 'bool' },
  check: { flag: '--check', kind: 'bool' },
} as const;

/** Options that are a bare flag when true and `--flag=value` otherwise. */
function flagOrValue(flag: string, value: unknown): string[] {
  if (value === undefined || value === false) return [];
  return value === true ? [flag] : [`${flag}=${value}`];
}

export default async function testExecutor(
  options: TestExecutorOptions,
  context: ExecutorContext,
): Promise<{ success: boolean }> {
  const args = [
    'test',
    ...toFlags(options as unknown as Record<string, unknown>, FLAGS),
  ];
  args.push(
    ...flagOrValue('--bail', options.bail),
    ...flagOrValue('--parallel', options.parallel),
    ...flagOrValue('--isolate', options.isolate),
    ...flagOrValue('--changed', options.changed),
  );
  if (options.timings?.length)
    args.push(`--timings=${options.timings.join(',')}`);
  args.push(...(options.args ?? []), ...(options.testFiles ?? []));

  const { success } = await runBun(args, {
    cwd: resolveCwd(context, options.cwd, 'project'),
    env: options.env,
  });
  return { success };
}
