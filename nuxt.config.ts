// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from "@tailwindcss/vite";

import "./server/utils/env";

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  devServer: {
    port: 3000
  },
  modules: ['@nuxt/ui'],
  css: ['./app/assets/css/main.css'],

  /**
   * Tiles del mapa (Leaflet). CARTO exige `?key=` desde sep-2026, así que la
   * URL es configurable: por defecto OpenStreetMap (sin key) y en producción
   * se puede apuntar a CARTO con `NUXT_PUBLIC_MAP_TILE_URL`.
   * `NUXT_PUBLIC_*` se lee en runtime, no hace falta rebuild en Vercel.
   */
  runtimeConfig: {
    public: {
      mapTileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      mapAttribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    },
  },

  app: {
    head: {
      title: 'GeoLogistics',
      meta: [
        { name: 'theme-color', content: '#6366f1' },
        { name: 'apple-mobile-web-app-capable', content: 'yes' },
        { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' },
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/icon.svg' },
        { rel: 'apple-touch-icon', href: '/icon-192.svg' },
        { rel: 'manifest', href: '/manifest.json' },
      ],
    },
  },

  nitro: {
    serveStatic: true,
    routeRules: {
      '**': {
        headers: {
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'DENY',
          'X-XSS-Protection': '1; mode=block',
          'Referrer-Policy': 'strict-origin-when-cross-origin',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
        },
      },
      '/api/**': {
        // CORS (si procede) lo concede `server/middleware/security.ts` en
        // runtime: aquí no se puede saber el origen pedido, y fijarlo en
        // caliente chocaba con `Access-Control-Allow-Credentials`.
        headers: {
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-bypass-auth',
        },
      },
      '/_nuxt/**': {
        headers: {
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      },
      '/sw.js': {
        headers: {
          'Cache-Control': 'no-cache',
          'Service-Worker-Allowed': '/',
        },
      },
    },
  },

  vite: {
    server: {
      hmr: {
        host: '127.0.0.1',
      }
    },
    plugins: [
      tailwindcss(),
    ],
    optimizeDeps: {
      include: [
        '@vue/devtools-core',
        '@vue/devtools-kit',
        'better-auth/vue',
        'leaflet',
        'leaflet-draw',
        'leaflet.markercluster',
        'vue-virtual-scroller',
      ]
    }
  }
})
