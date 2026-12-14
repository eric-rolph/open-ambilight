import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { rollupOptions: { input: ['index.html', 'classic.html', 'follow.html', 'walls.html'] } },
  plugins: [
    {
      name: 'studio-precache',
      apply: 'build',
      enforce: 'post',
      generateBundle(_, bundle) {
        const files = Object.keys(bundle)
          .filter((path) => /\.(?:css|js|woff2|mp3)$/.test(path))
          .sort();
        this.emitFile({
          type: 'asset',
          fileName: 'studio-precache.js',
          source: 'self.studioAssets = ' + JSON.stringify(files) + ';',
        });
      },
    },
  ],
  server: {
    host: '0.0.0.0', // Allow local network / Android phone access
    port: 3000,
  },
});
