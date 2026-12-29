import { defineConfig, type Plugin } from 'vite';

/**
 * @dimforge/rapier3d-compat inlines a 3.08 MB WASM binary as a 4.1 MB base64 JS string,
 * forcing synchronous main-thread JS parsing + base64 decoding. Since the package also ships
 * the identical raw `rapier_wasm3d_bg.wasm`, swap the base64 payload for an external `.wasm` URL
 * so browsers stream-compile WASM off the main thread and cut JS bundle size by ~4.1 MB.
 */
function externalizeRapierWasm(): Plugin {
  const b64Re = /[A-Za-z0-9_$]+\.toByteArray\("AGFzbQ[A-Za-z0-9+/=_-]+"\)\.buffer/;
  return {
    name: 'externalize-rapier-wasm',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('rapier3d-compat') || !id.includes('rapier.mjs')) return null;
      if (!b64Re.test(code)) return null;
      const wasmPath = id.replace(/rapier\.mjs.*$/, 'rapier_wasm3d_bg.wasm').replace(/\\/g, '/');
      return {
        code: `import __rapierWasmUrl from '${wasmPath}?url';\n` + code.replace(b64Re, '__rapierWasmUrl'),
        map: null,
      };
    },
  };
}

// Engine libraries (three, rapier, postprocessing) rarely change: keep them in their own long-cached chunks
// so a game-code update only re-downloads the small app chunk.
export default defineConfig({
  plugins: [externalizeRapierWasm()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'rapier', test: /node_modules[\\/]@dimforge/ },
            { name: 'three', test: /node_modules[\\/](three|postprocessing)/ },
          ],
        },
      },
    },
  },
});
