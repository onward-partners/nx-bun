import { ExecutorContext } from '@nx/devkit';
import { resolveCwd, runBun, toFlags } from '../../utils/run-bun';

export interface LintExecutorOptions {
  files?: string[];
  cwd?: string;
  fix?: boolean;
  staged?: boolean;
  changed?: string | boolean;
  rules?: string[];
  typeAware?: boolean;
  quiet?: boolean;
  maxWarnings?: number;
  noScript?: boolean;
  env?: Record<string, string>;
  args?: string[];
}

const FLAGS = {
  fix: { flag: '--fix', kind: 'bool' },
  staged: { flag: '--staged', kind: 'bool' },
  rules: { flag: '--rule', kind: 'list' },
  typeAware: { flag: '--type-aware', kind: 'bool' },
  quiet: { flag: '--quiet', kind: 'bool' },
  maxWarnings: { flag: '--max-warnings', kind: 'value' },
  noScript: { flag: '--no-script', kind: 'bool' },
} as const;

export default async function lintExecutor(
  options: LintExecutorOptions,
  context: ExecutorContext,
): Promise<{ success: boolean }> {
  const args = [
    'lint',
    ...toFlags(options as unknown as Record<string, unknown>, FLAGS),
  ];
  if (options.changed === true) args.push('--changed');
  else if (typeof options.changed === 'string') {
    args.push(`--changed=${options.changed}`);
  }
  args.push(
    ...(options.args ?? []),
    ...(options.files?.length ? options.files : ['.']),
  );

  const { success } = await runBun(args, {
    cwd: resolveCwd(context, options.cwd, 'project'),
    env: options.env,
  });
  return { success };
}
