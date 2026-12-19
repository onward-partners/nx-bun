import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  applyArgs,
  compileRename,
  toApiConfig,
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

describe('Bun 1.5 build flags', () => {
  test('development, bytecode and production are typed options', () => {
    expect(parseBuildArgs(['--development', '--bytecode']).options).toEqual({
      development: true,
      bytecode: true,
    });
    expect(parseBuildArgs(['--production']).options).toEqual({
      development: false,
      minify: true,
    });
  });

  test('--aot, --trim and --asset add to the typed compile settings', () => {
    const parsed = parseBuildArgs(['--compile', '--aot', '--asset', 'a.txt']);
    expect(parsed.options.compile).toEqual({ aot: true, assets: ['a.txt'] });
    const merged = applyArgs(
      { compile: { trim: true, assets: ['b.txt'] } },
      parsed,
    );
    expect(merged.compile).toEqual({
      trim: true,
      aot: true,
      assets: ['b.txt', 'a.txt'],
    });
    expect(applyArgs({}, parseBuildArgs(['--compile'])).compile).toBe(true);
  });

  test('other new flags become Bun.build() settings', () => {
    const { extra } = parseBuildArgs([
      '--keep-names',
      '--allow-overwrite',
      '--check',
      '--drop-labels=DEV,TEST',
      '--legal-comments',
      'eof',
      '--line-limit=120',
      '--tsconfig-raw={}',
    ]);
    expect(extra).toEqual({
      minify: {
        whitespace: false,
        syntax: false,
        identifiers: false,
        keepNames: true,
      },
      allowOverwrite: true,
      check: true,
      dropLabels: ['DEV', 'TEST'],
      legalComments: 'eof',
      lineLimit: 120,
      tsconfigRaw: '{}',
    });
  });

  test('--keep-names keeps a typed minify: true', () => {
    const parsed = parseBuildArgs(['--keep-names']);
    const { config } = toApiConfig(
      { entryPoints: ['a.ts'], outputPath: 'dist', minify: true },
      parsed,
      [],
      '/ws',
    );
    expect(config.minify).toEqual({
      whitespace: true,
      syntax: true,
      identifiers: true,
      keepNames: true,
    });
  });

  test('compile settings reach Bun.build() with absolute asset paths', () => {
    const { config } = toApiConfig(
      {
        entryPoints: ['a.ts'],
        outfile: 'dist/app',
        development: true,
        compile: { aot: true, assets: ['public'], autoloadDotenv: true },
      },
      parseBuildArgs([]),
      [],
      '/ws',
    );
    expect(config.development).toBe(true);
    expect(config.compile).toEqual({
      aot: true,
      assets: [join('/ws', 'public')],
      autoloadDotenv: true,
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
