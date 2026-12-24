// Builds the package twice: for import (dist/esm) and for require (dist/cjs).
import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const tsc = fileURLToPath(
    new URL('./node_modules/typescript/bin/tsc', import.meta.url),
);

rmSync('dist', { recursive: true, force: true });

for (const [folder, module, type] of [
    ['esm', 'nodenext', 'module'],
    ['cjs', 'commonjs', 'commonjs'],
]) {
    const resolution = module === 'commonjs' ? 'node10' : module;

    execFileSync(
        process.execPath,
        [
            tsc,
            '--outDir',
            `dist/${folder}`,
            '--module',
            module,
            '--moduleResolution',
            resolution,
        ],
        { stdio: 'inherit' },
    );
    writeFileSync(`dist/${folder}/package.json`, JSON.stringify({ type }));
}
