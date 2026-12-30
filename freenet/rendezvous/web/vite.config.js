import { defineConfig } from 'vite';

// `base: './'` is required inside a Freenet web container: an absolute path
// resolves against the node's root rather than the contract's, so `/assets/x`
// is a 404 while `./assets/x` is the file (docs/FREENET.md §5).
export default defineConfig({
  base: './',
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
