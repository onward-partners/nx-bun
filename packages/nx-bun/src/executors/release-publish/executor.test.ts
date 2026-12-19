import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import releasePublish, { prereleaseTag, publishArgs } from './executor';

let ws: string;
beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'nx-bun-publish-'));
});
afterEach(() => rmSync(ws, { recursive: true, force: true }));

describe('release-publish', () => {
  test('requires a built package.json', async () => {
    await expect(
      releasePublish({ packageRoot: 'dist/x' }, { root: ws } as any),
    ).rejects.toThrow('No package.json');
  });

  test('builds bun publish flags and ignores nx-only options', () => {
    expect(
      publishArgs({
        dryRun: true,
        tag: 'next',
        registry: 'https://npm.pkg.github.com',
        firstRelease: true,
        packageRoot: 'dist/x',
      }),
    ).toEqual([
      'publish',
      '--registry=https://npm.pkg.github.com',
      '--tag=next',
      '--dry-run',
      '--tolerate-republish',
    ]);
  });

  test('tolerateRepublish can be turned off', () => {
    expect(publishArgs({ tolerateRepublish: false })).toEqual(['publish']);
  });

  test('prerelease versions get a dist-tag, as Bun 1.5 requires one', () => {
    expect(prereleaseTag('1.0.0')).toBeUndefined();
    expect(prereleaseTag('1.0.0-beta.1')).toBe('beta');
    expect(prereleaseTag('1.0.0-rc-2.0+build.5')).toBe('rc-2');
    expect(prereleaseTag('1.0.0-0')).toBe('next');
    expect(publishArgs({}, '2.0.0-alpha.3')).toContain('--tag=alpha');
    expect(publishArgs({ tag: 'canary' }, '2.0.0-alpha.3')).toContain(
      '--tag=canary',
    );
    expect(publishArgs({ args: ['--tag', 'x'] }, '2.0.0-alpha.3')).toEqual([
      'publish',
      '--tolerate-republish',
      '--tag',
      'x',
    ]);
    expect(publishArgs({}, '2.0.0').join(' ')).not.toContain('--tag');
  });

  test('--provenance is dropped, since Bun 1.5 rejects it', () => {
    expect(
      publishArgs({ args: ['--provenance', '--access', 'public'] }),
    ).toEqual(['publish', '--tolerate-republish', '--access', 'public']);
  });
});
