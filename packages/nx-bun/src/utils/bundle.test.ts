import { describe, expect, test } from 'bun:test';
import {
  applyArgs,
  compileRename,
  isEsmOnlyManifest,
  parseBuildArgs,
  resolveBundles,
  rewriteBakedPaths,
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
    // main entry offered to import only: require() cannot resolve it
    [{ type: 'module', exports: { '.': { import: './i.js' } } }, true],
    [{ exports: { '.': { import: './i.mjs', types: './i.d.ts' } } }, true],
    [{ exports: { import: './i.mjs' } }, true],
    // a default (or require/node) condition resolves, whatever "type" says
    [{ type: 'module', exports: './i.js' }, false],
    [{ type: 'module', exports: { '.': { types: './i.d.ts', default: './i.mjs' } } }, false],
    [{ type: 'module', exports: { '.': { import: './i.js', require: './i.cjs' } } }, false],
    [{ exports: { '.': { node: './n.js', import: './i.mjs' } } }, false],
    // nothing to judge: no exports, or subpath exports only
    [{ type: 'module', main: 'index.js' }, false],
    [{ main: 'index.js' }, false],
    [{ exports: { './sub': { import: './s.mjs' } } }, false],
  ])('%j -> %p', (pkg, expected) => {
    expect(isEsmOnlyManifest(pkg as any)).toBe(expected);
  });
});

describe('rewriteBakedPaths', () => {
  const BAKED =
    'var __dirname = "/repo/tmp/src/app", __filename = "/repo/tmp/src/app/app.module.js";';

  test('cjs: deletes the baked declarations so the bundle globals apply', () => {
    const code = `var x = 1;\n${BAKED}\nuse(__dirname, __filename);`;
    expect(rewriteBakedPaths(code, 'cjs')).toBe(
      'var x = 1;\n\nuse(__dirname, __filename);',
    );
  });

  test('cjs: handles single, quoted-with-escapes and mixed declarations', () => {
    expect(
      rewriteBakedPaths('var __filename = "C:\\\\src\\\\a.js";\nuse();', 'cjs'),
    ).toBe('\nuse();');
    expect(
      rewriteBakedPaths("var a = 1, __filename = '/x/a.js', b = 2;", 'cjs'),
    ).toBe('var a = 1, b = 2;');
    expect(rewriteBakedPaths('var __dirname = "/x", b = 2;', 'cjs')).toBe(
      'var b = 2;',
    );
  });

  test('esm: points baked paths at the banner identifiers, only if the banner is there', () => {
    const banner = 'const __nxBunFilename = f(import.meta.url);\n';
    expect(rewriteBakedPaths(banner + BAKED, 'esm')).toBe(
      banner +
        'var __dirname = __nxBunDirname, __filename = __nxBunFilename;',
    );
    expect(rewriteBakedPaths(BAKED, 'esm')).toBe(BAKED);
  });

  test('leaves other code alone', () => {
    const code = 'var a = "x"; use(__dirname);';
    expect(rewriteBakedPaths(code, 'cjs')).toBe(code);
    expect(rewriteBakedPaths(code)).toBe(code);
  });
});
