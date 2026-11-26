import { defineConfig } from 'vite';
// Engine libraries (three, rapier, postprocessing) rarely change: keep them in their own long-cached chunks
// so a game-code update only re-downloads the small app chunk.
export default defineConfig({
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2600, // rapier ships its wasm inlined (~2 MB); that is expected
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
