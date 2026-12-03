import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Security headers for every page, written as Cloudflare's `_headers` file at build time so the
 * Content Security Policy can name this deployment's Supabase origin (REST, Realtime, Storage).
 * Violations are reported to the Worker (POST /api/csp-report, worker/errors.ts). Exported for
 * scripts/headers.test.ts.
 */
export function securityHeaders(mode: string): Plugin {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const supabase = env.VITE_SUPABASE_URL ? new URL(env.VITE_SUPABASE_URL).origin : '';
  const realtime = supabase.replace(/^http/, 'ws');
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src 'self' data: blob: https: ${supabase}`,
    `connect-src 'self' ${supabase} ${realtime}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // report-uri for browsers without the Reporting API; report-to names Reporting-Endpoints below.
    'report-uri /api/csp-report',
    'report-to csp',
  ].join('; ');
  const headers = [
    '/*',
    `  Content-Security-Policy: ${csp}`,
    '  Reporting-Endpoints: csp="/api/csp-report"',
    // Two years, subdomains included. Only ever served over HTTPS (Cloudflare), so safe to send.
    '  Strict-Transport-Security: max-age=63072000; includeSubDomains',
    '  X-Content-Type-Options: nosniff',
    '  X-Frame-Options: DENY',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    '',
  ].join('\n');
  return {
    name: 'orbit-security-headers',
    apply: 'build',
    buildStart() {
      // `npm run deploy` sets ORBIT_DEPLOY: a deployed build must never talk to a local database.
      if (process.env.ORBIT_DEPLOY && (!supabase || /\/\/(127\.0\.0\.1|localhost)[:/]/.test(`${supabase}/`))) {
        throw new Error(`VITE_SUPABASE_URL for mode "${mode}" is ${supabase || 'unset'}. Put the deployed project's values in .env.${mode}.local (docs/OPERATIONS.md).`);
      }
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: headers });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    securityHeaders(mode),
    VitePWA({
      // The app asks before reloading into a new version (src/features/shell/AppStatus.tsx).
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Orbit',
        short_name: 'Orbit',
        description: 'Plan, track and ship work together: lists, boards, tables, calendars, Gantt and workload in one place.',
        theme_color: '#5b5bd6',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The API and Supabase are always live; only the app shell is cached.
        navigateFallbackDenylist: [/^\/api\//],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  // Pre-bundle everything lazily-loaded routes use, so Vite never re-optimises mid-session (which
  // can hand a late dependency its own copy of React).
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react-router-dom',
      '@supabase/supabase-js',
      '@tanstack/react-query',
      '@tanstack/react-virtual',
      'zustand',
      'radix-ui',
      'cmdk',
      'sonner',
      'lucide-react',
      'chrono-node',
      'fractional-indexing',
      '@date-fns/tz',
      'date-fns',
      'papaparse',
      'rrule',
      'tinykeys',
      '@atlaskit/pragmatic-drag-and-drop/element/adapter',
      '@atlaskit/pragmatic-drag-and-drop/combine',
      '@atlaskit/pragmatic-drag-and-drop-hitbox/list-item',
      '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge',
      '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element',
      '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview',
      '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview',
      '@atlaskit/pragmatic-drag-and-drop/element/disable-native-drag-preview',
      '@atlaskit/pragmatic-drag-and-drop/utils/preserve-offset-on-source',
      '@atlaskit/pragmatic-drag-and-drop/utils/set-custom-native-drag-preview',
      '@tiptap/react',
      '@tiptap/pm/state',
      '@tiptap/starter-kit',
      '@tiptap/extension-mention',
      '@tiptap/extension-placeholder',
      '@tiptap/extension-link',
      '@tiptap/extension-task-list',
      '@tiptap/extension-task-item',
      '@tiptap/suggestion',
    ],
  },
  server: {
    port: 5173,
    host: '127.0.0.1',
    // `npm run dev:worker` serves the API on 8787; the SPA calls /api/* on its own origin in every
    // environment, so local dev proxies it rather than teaching the client a second base URL.
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  build: {
    target: 'es2023',
    // Maps are written (keep them per release to read production stacks, docs/OPERATIONS.md) but
    // not linked from the bundles, and public/.assetsignore keeps them off the CDN.
    sourcemap: 'hidden',
    // The largest chunk is the task panel with its rich text editor (Tiptap/ProseMirror), loaded
    // only when a task is opened.
    chunkSizeWarningLimit: 600,
  },
}));
