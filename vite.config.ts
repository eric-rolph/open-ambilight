import { defineConfig } from 'vite';
import { notices, noticesFile } from './scripts/thirdPartyNotices.mjs';
import { writePrecache } from './scripts/studioPrecache.mjs';

export default defineConfig({
  base: './',
  build: { rollupOptions: { input: ['index.html', 'classic.html', 'follow.html', 'walls.html'] } },
  plugins: [
    {
      name: 'local-software-notices',
      apply: 'serve',
      configureServer(server) {
        server.middlewares.use('/' + noticesFile, (_request, response) => {
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(notices(server.config.root));
        });
      },
    },
    {
      name: 'studio-precache',
      apply: 'build',
      enforce: 'post',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: noticesFile, source: notices(process.cwd()) });
      },
      writeBundle(options, bundle) {
        writePrecache(options.dir!, Object.keys(bundle));
      },
    },
  ],
  server: {
    host: '0.0.0.0', // Allow local network / Android phone access
    port: 3000,
  },
});
