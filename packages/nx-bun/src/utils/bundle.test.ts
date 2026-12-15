import { describe, expect, test } from 'bun:test';
import {
  applyArgs,
  compileRename,
  isEsmOnlyManifest,
  parseBuildArgs,
  resolveBundles,
} from './bundle';

describe('resolveBundles', () => {
  test('without bundles the options are the only bundle', () => {
    expect(resolveBundles({ entryPoints: ['a.ts'], outputPath: 'dist' })).toEqual([
      { entryPoints: ['a.ts'], outputPath: 'dist' },
    ]);
  });

  test('bundles inherit shared options and may replace the output kind', () => {
    const bundles = resolveBundles({
      outputPath: 'dist',
      minify: true,
      bundles: [{ entryPoints: ['a.ts'] }, { entryPoints: ['b.ts'], outfile: 'x/b.js' }],
    });
    expect(bundles[0]).toEqual({ entryPoints: ['a.ts'], outputPath: 'dist', minify: true });
    expect(bundles[1]).toEqual({ entryPoints: ['b.ts'], outfile: 'x/b.js', minify: true });
  });
});

describe('parseBuildArgs', () => {
  test('translates common flags', () => {
    const parsed = parseBuildArgs([
      '--minify-whitespace',
      '--sourcemap',
      '--external',
      'foo',
      '--define=A=1',
      '--loader=.txt:text',
      '--entry-naming',
      '[name].mjs',
    ]);
    expect(parsed.options).toMatchObject({
      sourcemap: 'linked',
      externalPatterns: ['foo'],
      define: ['A=1'],
      naming: '[name].mjs',
    });
    expect(parsed.extra.minify).toEqual({ whitespace: true, syntax: false, identifiers: false });
    expect(parsed.extra.loader).toEqual({ '.txt': 'text' });
  });

  test('rejects unknown flags and missing values', () => {
    expect(() => parseBuildArgs(['--nope'])).toThrow('Unsupported flag');
    expect(() => parseBuildArgs(['--target'])).toThrow('needs a value');
  });

  test('applyArgs lets args win and merges lists', () => {
    const merged = applyArgs(
      { target: 'bun', define: ['A=1'], outfile: 'x.js' },
      parseBuildArgs(['--target=node', '--define=B=2', '--outdir=out']),
    );
    expect(merged).toEqual({
      target: 'node',
      define: ['A=1', 'B=2'],
      outputPath: 'out',
    });
  });
});

describe('compileRename', () => {
  test('glob on the file name keeps the directory', () => {
    const rename = compileRename({ '*.worker.js': '*-worker.js' });
    expect(rename('a.worker.js')).toBe('a-worker.js');
    expect(rename('sub/a.worker.js')).toBe('sub/a-worker.js');
    expect(rename('a.js')).toBeUndefined();
  });

  test('regex keys use $1', () => {
    const rename = compileRename({ '/^(.*)\.worker\.js$/': '$1-worker.js' });
    expect(rename('a.worker.js')).toBe('a-worker.js');
  });
});

describe('isEsmOnlyManifest', () => {
  test.each([
    [{ type: 'module', exports: './i.js' }, true],
    [{ type: 'module', exports: { '.': { import: './i.js', default: './i.js' } } }, true],
    [{ exports: { '.': { import: './i.mjs' } } }, true],
    [{ type: 'module', exports: { '.': { import: './i.js', require: './i.cjs' } } }, false],
    [{ type: 'module', main: './i.cjs' }, false],
    [{ main: 'index.js' }, false],
    [{ type: 'module', main: 'index.js' }, true],
  ])('%j -> %p', (pkg, expected) => {
    expect(isEsmOnlyManifest(pkg as any)).toBe(expected);
  });
});
