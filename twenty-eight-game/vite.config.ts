import { defineConfig } from 'vite';
import path from 'path';
import fs from 'fs';

function resolveTsExtension() {
  return {
    name: 'resolve-ts-extension',
    resolveId(source: string, importer?: string) {
      if (source.endsWith('.js') && importer) {
        const directTs = path.resolve(path.dirname(importer), source.replace(/\.js$/, '.ts'));
        if (fs.existsSync(directTs)) {
          return directTs;
        }
      }
      return null;
    }
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'client'),
  plugins: [resolveTsExtension()],
  build: {
    outDir: path.resolve(__dirname, 'client/dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'client/index.html'),
        rules: path.resolve(__dirname, 'client/rules.html'),
        howToPlay: path.resolve(__dirname, 'client/how-to-play.html'),
        strategy: path.resolve(__dirname, 'client/strategy.html'),
        vs29: path.resolve(__dirname, 'client/28-vs-29-card-game.html'),
        biddingGuide: path.resolve(__dirname, 'client/bidding-guide.html'),
        calculator: path.resolve(__dirname, 'client/calculator.html'),
        faq: path.resolve(__dirname, 'client/faq.html'),
        multiplayer: path.resolve(__dirname, 'client/multiplayer.html'),
        about: path.resolve(__dirname, 'client/about.html'),
        privacy: path.resolve(__dirname, 'client/privacy.html'),
        terms: path.resolve(__dirname, 'client/terms.html'),
        notFound: path.resolve(__dirname, 'client/404.html')
      }
    }
  },
  server: {
    port: 3002,
    proxy: {
      '/api': 'http://localhost:3002',
      '/ws': {
        target: 'ws://localhost:3002',
        ws: true
      }
    }
  }
});
