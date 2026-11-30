import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import babel from '@rolldown/plugin-babel';
import { lingui, linguiTransformerBabelPreset } from '@lingui/vite-plugin';

export default defineConfig({
    plugins: [lingui(), babel({ presets: [linguiTransformerBabelPreset()] })],
    publicDir: false,
    resolve: { alias: { '~': resolve(import.meta.dirname, 'src') } },
    ssr: { noExternal: true },
    build: {
        ssr: 'src/entry-server.tsx',
        outDir: '../server/dist/ssr',
        emptyOutDir: true,
        target: 'node24',
        minify: false,
        rolldownOptions: {
            external: [/^react(?:-dom)?(?:\/.*)?$/],
            output: { entryFileNames: 'entry-server.js' }
        }
    }
});
