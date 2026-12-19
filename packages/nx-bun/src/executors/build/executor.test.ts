import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import buildExecutor from './executor';

let ws: string;
const ctx = () => ({ root: ws }) as any;
beforeEach(() => {
  ws = mkdtempSync(join(tmpdir(), 'nx-bun-build-'));
});
afterEach(() => rmSync(ws, { recursive: true, force: true }));

function write(rel: string, content: string) {
  const file = join(ws, rel);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, content);
}

describe('build executor', () => {
  test('plugins stub a package through Bun.build()', async () => {
    write('src/main.ts', "import x from 'unused-pkg';\nconsole.log(x);\n");
    write(
      'plugins.ts',
      `export default {
        name: 'stub',
        setup(build) {
          build.onResolve({ filter: /^unused-pkg$/ }, () => ({ path: 'unused', namespace: 'stub' }));
          build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default "STUBBED"', loader: 'js' }));
        },
      };`,
    );
    const result = await buildExecutor(
      {
        entryPoints: ['src/main.ts'],
        outputPath: 'dist',
        target: 'bun',
        plugins: ['plugins.ts'],
      },
      ctx(),
    );
    expect(result).toEqual({ success: true });
    expect(readFileSync(join(ws, 'dist/main.js'), 'utf8')).toContain('STUBBED');
  });

  test('plugins work together with raw args', async () => {
    write('src/main.ts', 'export const a = 1;\n');
    write('p.ts', 'export default { name: "n", setup() {} };');
    const result = await buildExecutor(
      {
        entryPoints: ['src/main.ts'],
        outputPath: 'dist',
        plugins: ['p.ts'],
        args: ['--minify', '--banner=/*ARGS*/'],
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    expect(readFileSync(join(ws, 'dist/main.js'), 'utf8')).toContain('/*ARGS*/');
  });

  test('unsupported raw args fail loudly in API mode', async () => {
    write('src/main.ts', '');
    await expect(
      buildExecutor(
        {
          entryPoints: ['src/main.ts'],
          outputPath: 'dist',
          banner: 'x',
          args: ['--no-clear-screen'],
        },
        ctx(),
      ),
    ).rejects.toThrow('Unsupported flag');
  });

  test('plugin functions receive workspace and project root', async () => {
    write('src/main.ts', 'console.log(1);\n');
    write(
      'p.ts',
      `import { writeFileSync } from 'node:fs';
      export default (ctx) => {
        writeFileSync(ctx.workspaceRoot + '/ctx.json', JSON.stringify(ctx));
        return { name: 'ctx', setup() {} };
      };`,
    );
    const result = await buildExecutor(
      { entryPoints: ['src/main.ts'], outputPath: 'dist', plugins: ['p.ts'] },
      {
        root: ws,
        projectName: 'app',
        projectsConfigurations: { projects: { app: { root: 'apps/app' } } },
      } as any,
    );
    expect(result.success).toBe(true);
    expect(JSON.parse(readFileSync(join(ws, 'ctx.json'), 'utf8'))).toEqual({
      workspaceRoot: ws,
      projectRoot: join(ws, 'apps/app'),
      projectName: 'app',
      bundle: 0,
    });
  });

  test('bundles build several targets with naming, banner and rename', async () => {
    write('src/main.ts', 'console.log("main");\n');
    write('src/job.worker.ts', 'console.log("worker");\n');
    const result = await buildExecutor(
      {
        outputPath: 'dist',
        bundles: [
          { entryPoints: ['src/main.ts'], target: 'bun', banner: '/*APP*/' },
          {
            entryPoints: ['src/job.worker.ts'],
            target: 'node',
            format: 'cjs',
            naming: '[name].cjs',
            banner: '/*WORKFLOW*/',
            rename: { '*.worker.cjs': '*-worker.cjs' },
          },
        ],
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    expect(readFileSync(join(ws, 'dist/main.js'), 'utf8')).toContain('/*APP*/');
    expect(existsSync(join(ws, 'dist/job.worker.cjs'))).toBe(false);
    expect(readFileSync(join(ws, 'dist/job-worker.cjs'), 'utf8')).toContain(
      '/*WORKFLOW*/',
    );
  });

  test('rewriteDirname points __dirname at the emitted file', async () => {
    write('src/main.ts', 'console.log(__dirname + "|" + __filename);\n');
    const result = await buildExecutor(
      {
        entryPoints: ['src/main.ts'],
        outputPath: 'dist',
        target: 'node',
        rewriteDirname: true,
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    const run = Bun.spawnSync(['bun', join(ws, 'dist/main.js')]);
    const [dir, file] = run.stdout.toString().trim().split('|');
    // The runtime reports real paths (/private/var on macOS, long names on Windows).
    const real = realpathSync.native(join(ws, 'dist'));
    expect(dir).toBe(real);
    expect(file).toBe(join(real, 'main.js'));
  });

  test('rewriteDirname also works for cjs bundles with CJS dependencies', async () => {
    write('node_modules/dep/package.json', '{"name":"dep","main":"index.js"}');
    write('node_modules/dep/index.js', 'module.exports = __dirname;');
    write(
      'src/main.ts',
      'import dep from "dep";\nconsole.log(__dirname + "|" + __filename + "|" + dep);\n',
    );
    const result = await buildExecutor(
      {
        entryPoints: ['src/main.ts'],
        outputPath: 'dist',
        target: 'node',
        format: 'cjs',
        rewriteDirname: true,
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    const run = Bun.spawnSync(['bun', join(ws, 'dist/main.js')]);
    const real = realpathSync.native(join(ws, 'dist'));
    expect(run.stdout.toString().trim().split('|')).toEqual([
      real,
      join(real, 'main.js'),
      real,
    ]);
  });

  test('external.fromPackageJson keeps dependencies external and bundles ESM-only ones', async () => {
    write(
      'package.json',
      JSON.stringify({ dependencies: { cjs: '1', esm: '1', typed: '1' } }),
    );
    write('node_modules/cjs/package.json', '{"name":"cjs","main":"index.js"}');
    write('node_modules/cjs/index.js', 'module.exports = "CJS";');
    write(
      'node_modules/esm/package.json',
      '{"name":"esm","type":"module","exports":{".":{"import":"./index.js"}}}',
    );
    write('node_modules/esm/index.js', 'export default "ESM_BUNDLED";');
    // type: module with a default condition still resolves for require().
    write(
      'node_modules/typed/package.json',
      '{"name":"typed","type":"module","exports":{".":{"default":"./index.js"}}}',
    );
    write('node_modules/typed/index.js', 'export default "TYPED_BUNDLED";');
    write(
      'src/main.ts',
      'import a from "cjs";\nimport b from "esm";\nimport c from "typed";\nconsole.log(a, b, c);\n',
    );
    const result = await buildExecutor(
      {
        entryPoints: ['src/main.ts'],
        outputPath: 'dist',
        target: 'node',
        external: { fromPackageJson: true, exclude: 'esm-only' },
      },
      ctx(),
    );
    expect(result.success).toBe(true);
    const out = readFileSync(join(ws, 'dist/main.js'), 'utf8');
    expect(out).toContain('from "cjs"');
    expect(out).toContain('ESM_BUNDLED');
    expect(out).toContain('from "typed"');
    expect(out).not.toContain('TYPED_BUNDLED');
  });

  test('clean empties the output folder first', async () => {
    write('src/main.ts', 'console.log(1);\n');
    write('dist/stale.js', 'old');
    const result = await buildExecutor(
      { entryPoints: ['src/main.ts'], outputPath: 'dist', clean: true },
      ctx(),
    );
    expect(result.success).toBe(true);
    expect(existsSync(join(ws, 'dist/stale.js'))).toBe(false);
    expect(existsSync(join(ws, 'dist/main.js'))).toBe(true);
  });

  test('clean refuses paths outside the workspace or its root', async () => {
    for (const outputPath of ['.', '..', join(tmpdir(), 'elsewhere')]) {
      await expect(
        buildExecutor(
          { entryPoints: ['src/main.ts'], outputPath, clean: true },
          ctx(),
        ),
      ).rejects.toThrow('Refusing to clean');
    }
  });

  test('development keeps NODE_ENV out of production (bun build and Bun.build())', async () => {
    write('src/main.ts', 'console.log(process.env.NODE_ENV);\n');
    const prod = await buildExecutor(
      { entryPoints: ['src/main.ts'], outputPath: 'prod', target: 'bun' },
      ctx(),
    );
    expect(prod.success).toBe(true);
    expect(readFileSync(join(ws, 'prod/main.js'), 'utf8')).toContain('"production"');
    for (const [outputPath, banner] of [['cli', undefined], ['api', '/*b*/']]) {
      const dev = await buildExecutor(
        {
          entryPoints: ['src/main.ts'],
          outputPath,
          target: 'bun',
          development: true,
          banner,
        },
        ctx(),
      );
      expect(dev.success).toBe(true);
      expect(readFileSync(join(ws, outputPath, 'main.js'), 'utf8')).not.toContain(
        '"production"',
      );
    }
  });

  test('dts writes declarations with bun build --dts, also for an outfile', async () => {
    write(
      'tsconfig.json',
      JSON.stringify({ compilerOptions: { strict: true, types: [] } }),
    );
    write('src/index.ts', "export * from './lib/add';\n");
    write('src/lib/add.ts', 'export const add = (a: number, b: number): number => a + b;\n');
    const dir = await buildExecutor(
      { entryPoints: ['src/index.ts'], outputPath: 'dist', dts: true },
      ctx(),
    );
    expect(dir.success).toBe(true);
    expect(existsSync(join(ws, 'dist/index.d.ts'))).toBe(true);
    expect(readFileSync(join(ws, 'dist/lib/add.d.ts'), 'utf8')).toContain('number');

    const file = await buildExecutor(
      { entryPoints: ['src/index.ts'], outfile: 'out/lib.js', dts: true },
      ctx(),
    );
    expect(file.success).toBe(true);
    expect(existsSync(join(ws, 'out/lib.js'))).toBe(true);
    // The declaration is named after the output file.
    expect(existsSync(join(ws, 'out/lib.d.ts'))).toBe(true);
  });

  test('dts fails the build on a type error', async () => {
    write('tsconfig.json', JSON.stringify({ compilerOptions: { types: [] } }));
    write('src/index.ts', 'export const x: number = "nope";\n');
    const result = await buildExecutor(
      { entryPoints: ['src/index.ts'], outputPath: 'dist', dts: true },
      ctx(),
    );
    expect(result.success).toBe(false);
  });
});
