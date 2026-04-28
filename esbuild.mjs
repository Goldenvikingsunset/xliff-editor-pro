import * as esbuild from 'esbuild';

const isProd = process.argv.includes('--prod');
const isWatch = process.argv.includes('--watch');

const baseConfig = {
  bundle: true,
  sourcemap: !isProd,
  minify: isProd,
};

// Extension host bundle — Node.js target, vscode external
const extensionConfig = {
  ...baseConfig,
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  external: ['vscode', 'keytar'],
  format: 'cjs',
  platform: 'node',
  define: {
    // In production, hard-code to "false" so the bypass is impossible.
    // In dev, omit the define so the actual shell env var is read at runtime
    // (set XLIFF_PRO_DEV=true in .env.local before F5 debugging).
    ...(isProd ? { 'process.env.XLIFF_PRO_DEV': '"false"' } : {}),
  },
};

// Webview JS bundle — browser target, no node APIs
const webviewJsConfig = {
  ...baseConfig,
  entryPoints: ['src/webview/grid.ts'],
  outfile: 'dist/grid.js',
  format: 'iife',
  platform: 'browser',
};

// Multi-culture webview JS bundle — browser target, no node APIs
const multiCultureJsConfig = {
  ...baseConfig,
  entryPoints: ['src/webview/multiCulture.ts'],
  outfile: 'dist/multiCulture.js',
  format: 'iife',
  platform: 'browser',
};

// Webview CSS — bundled separately so the extension can link to it via webviewUri
const webviewCssConfig = {
  entryPoints: ['src/webview/grid.css'],
  outfile: 'dist/grid.css',
  bundle: true,
  minify: isProd,
};

if (isWatch) {
  const [extCtx, webJsCtx, mcJsCtx, webCssCtx] = await Promise.all([
    esbuild.context(extensionConfig),
    esbuild.context(webviewJsConfig),
    esbuild.context(multiCultureJsConfig),
    esbuild.context(webviewCssConfig),
  ]);
  await Promise.all([extCtx.watch(), webJsCtx.watch(), mcJsCtx.watch(), webCssCtx.watch()]);
  console.log('Watching for changes...');
} else {
  await Promise.all([
    esbuild.build(extensionConfig),
    esbuild.build(webviewJsConfig),
    esbuild.build(multiCultureJsConfig),
    esbuild.build(webviewCssConfig),
  ]);
  console.log(`Build complete (${isProd ? 'production' : 'development'})`);
}
