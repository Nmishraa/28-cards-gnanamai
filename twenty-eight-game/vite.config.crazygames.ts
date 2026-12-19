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

function crazyGamesHtmlAdapter() {
  const outDir = path.resolve(__dirname, '../dist-crazygames');
  return {
    name: 'crazygames-html-adapter',
    transformIndexHtml(html: string) {
      let adapted = html;
      // Strip Google Analytics / canonical / external verification / outbound nav / crawlable footer
      adapted = adapted.replace(/<!-- Google tag \(gtag\.js\)[\s\S]*?<\/script>\s*<script>[\s\S]*?<\/script>/i, '');
      adapted = adapted.replace(/<link\s+rel="canonical"[^>]*>/i, '');
      adapted = adapted.replace(/<meta\s+name="google-site-verification"[^>]*>\s*/i, '');
      adapted = adapted.replace(/<meta\s+name="msvalidate\.01"[^>]*>\s*/i, '');
      adapted = adapted.replace(/<nav class="subpage-nav-links"[\s\S]*?<\/nav>/i, '');
      adapted = adapted.replace(/<!-- Crawlable SEO & Editorial Section[\s\S]*?(?=<div id="modal-mount">)/i, '');
      // Convert root-relative paths to flat ./ paths
      adapted = adapted.replace(/(href|src|content)="\/(favicon\.png|favicon\.ico|apple-touch-icon\.png|logo\.png|manifest\.json)"/gi, '$1="./$2"');
      adapted = adapted.replace(/href="\/"(\s+class="brand-wrapper")/gi, 'href="#top"$1');
      // Inject CrazyGames SDK v2 right inside <head>
      adapted = adapted.replace(
        '<head>',
        '<head>\n    <script src="https://sdk.crazygames.com/crazygames-sdk-v2.js"></script>'
      );
      return adapted;
    },
    closeBundle() {
      // Flatten videos/ directory and remove non-game SEO metadata files so there are ZERO subfolders
      const videosDir = path.join(outDir, 'videos');
      if (fs.existsSync(videosDir)) {
        for (const f of fs.readdirSync(videosDir)) {
          if (f === '.DS_Store') continue;
          const src = path.join(videosDir, f);
          const dst = path.join(outDir, f);
          if (fs.statSync(src).isFile()) {
            fs.renameSync(src, dst);
          }
        }
        fs.rmSync(videosDir, { recursive: true, force: true });
      }
      for (const extra of ['sitemap.xml', 'robots.txt', 'google47c7fc12c5c2ee52.html', '.DS_Store']) {
        const p = path.join(outDir, extra);
        if (fs.existsSync(p)) fs.rmSync(p, { force: true });
      }
    }
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'client'),
  base: './',
  define: {
    'import.meta.env.VITE_CRAZYGAMES': JSON.stringify('true')
  },
  plugins: [resolveTsExtension(), crazyGamesHtmlAdapter()],
  build: {
    outDir: path.resolve(__dirname, '../dist-crazygames'),
    emptyOutDir: true,
    assetsDir: '',
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'client/index.html')
      },
      output: {
        entryFileNames: '[name]-[hash].js',
        chunkFileNames: '[name]-[hash].js',
        assetFileNames: '[name]-[hash][extname]'
      }
    }
  }
});
