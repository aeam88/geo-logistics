# Geo-Logistics Optimizer (B2B Fleet Tracker) 🚚📍

Una plataforma SaaS de logística y optimización de rutas B2B diseñada para correr en el *Edge*. Permite a los despachadores monitorear flotas en tiempo real a través de mapas interactivos, mientras que los conductores transmiten su telemetría GPS desde una experiencia móvil PWA simplificada que funciona sin conexión a internet.

## 🚀 Stack Tecnológico

| Componente | Tecnología |
|---|---|
| **Framework** | [Nuxt 4](https://nuxt.com/) (SSR híbrido, estructura modular `app/`) |
| **Base de Datos** | [Turso](https://turso.tech/) (SQLite distribuida en el Edge) |
| **ORM** | [Drizzle ORM](https://orm.drizzle.team/) (Tipado estricto en TypeScript) |
| **Autenticación** | [Better Auth](https://www.better-auth.com/) (Plugin Admin, RBAC) |
| **Mapas** | [Leaflet](https://leafletjs.com/) + MarkerCluster + Drawing |
| **Tiempo Real** | Server-Sent Events (SSE) + Redis pub/sub (Upstash) entre instancias |
| **PWA** | Service Worker + IndexedDB + Background Sync |
| **Push Notifications** | Web Push API + VAPID keys |
| **UI** | Tailwind CSS v4 + @nuxt/ui (Toast, modals) |

---

## 🏗️ Arquitectura

### Multi-tenant
Cada empresa logística es un tenant aislado con `organizationId` en todas las tablas. Los usuarios tienen roles granulares (`admin`, `dispatcher`, `driver`, `fleet_manager`, `viewer`).

### Tiempo Real
SSE unidireccional para transmitir GPS de conductores a despachadores. Cada
actualización se publica en **dos** canales:

1. **Bus local del proceso** (síncrono): latencia ~0 para los conectados a la misma instancia.
2. **Redis pub/sub de Upstash** (`telemetry:org:<organizationId>`): necesario en
   producción serverless, donde el GPS de un conductor puede llegar a una
   instancia distinta de la que sirve el SSE.

El stream deduplica (el mismo update llega por ambos caminos), manda un evento
de bienvenida para que el navegador dispare `onopen` al instante, heartbeat cada
25s y reintenta la suscripción a Redis con backoff. Sin `UPSTASH_REDIS_REST_*`
configuradas queda el bus local, que es lo que usan los tests unitarios.

**Corte de comandos (plan free de Upstash: 500k comandos/mes):** el publish a
Redis se hace como máximo una vez por conductor cada
`TELEMETRY_PUBLISH_INTERVAL_MS` (default **30s**), salvo cambio de estado
(`idle → en_ruta → offline`), que siempre se publica. El **bus local no se
recorta** (cuesta cero comandos): la misma instancia sigue recibiendo las
posiciones cada 10s.

| Por conductor activo | Antes | Ahora |
|---|---|---|
| Publish GPS | 259.200/mes | **86.400/mes** |
| Rate limit `telemetry` | 259.200/mes | 0 (local) |
| Rate limit `history-batch` | 86.400/mes | 0 (local) |
| **Total** | **604.800/mes** ❌ | **86.400/mes** ✅ |

→ **~5.8 conductores** en el plan free. Sube el intervalo a `60000` si necesitas
más margen (duplica la capacidad).

> ⚠️ **Bug corregido en F8**: `toWebRequest(event)` construía el `Request` *con*
> body, lo que drenaba el stream en segundo plano. Cualquier endpoint
> autenticado que llamara `readBody()` después (GPS, historial, entregas) se
> colgaba para siempre. Ahora `sessionRequest()` arma un `Request` sin body
> (Better Auth solo necesita headers). Ver `server/utils/guards.ts`.

### Rate limiting
Ventana fija **compartida entre instancias** en Redis: `checkRateLimit` ejecuta
un único `EVAL` (INCR + PEXPIRE + PTTL) por request, así el límite real es el
configurado y no N× (una instancia por cada request serverless). Si Redis no
está configurado o falla, se degrada al contador local en memoria — nunca se
bloquea la app por un fallo de Redis.

| Endpoint | Compartido | Motivo |
|---|---|---|
| `auth` (sign-in/sign-up) | ✅ Redis | Fuerza bruta cruzando instancias; volumen bajísimo |
| `sse` | ✅ Redis | Conexiones esporádicas |
| `telemetry` / `history-batch` | ❌ local | Llegan cada 10-30s por conductor: 1 EVAL por request costaría ~259k comandos/mes por conductor. Es una red de seguridad por instancia, no un control de acceso |

Además, los endpoints de **credenciales** (`sign-in`, `sign-up`,
`forget-password`, `reset-password`, `change-password`) tienen límite propio
contra fuerza bruta: `AUTH_RATE_LIMIT_MAX` / `AUTH_RATE_LIMIT_WINDOW_MS`
(default 30 intentos cada 10 minutos por IP).

### GIS sin PostGIS
Polígonos de reparto serializados como GeoJSON en campos `text`. Fórmula de Haversine inyectada en Drizzle para búsquedas de proximidad.

### Mapas
Tiles configurables vía `runtimeConfig.public` (`NUXT_PUBLIC_MAP_TILE_URL`): por defecto
OpenStreetMap. **CARTO exige `?key=` desde sep-2026** y sin él devuelve tiles con la marca
de agua "API KEY REQUIRED" — si quieres ese estilo, pide la key gratis en
[carto.com/basemaps/apikey](https://carto.com/basemaps/apikey) y ajusta también
`NUXT_PUBLIC_MAP_ATTRIBUTION` (la atribución es obligatoria).

### PWA Offline-First
Service Worker con cache strategies (network-first para API, cache-first para assets). IndexedDB para almacenar ruta del día y paradas. Cola de sincronización automática para GPS y entregas offline con flush al reconectar.

---

## 🛠️ Estructura del Proyecto

```text
├── .github/workflows/ci.yml          # CI/CD: lint → typecheck → tests → build → E2E → migraciones
├── eslint.config.mjs                 # ESLint flat config (vue + ts, mínimo)
├── playwright.config.ts              # Config de Playwright (suite E2E)
├── app/
│   ├── components/
│   │   ├── MapCore.client.vue           # Mapa Leaflet con clustering y lazy load
│   │   ├── ZoneEditor.client.vue        # Editor de zonas con dibujo de polígonos
│   │   ├── ZoneMapPreview.client.vue    # Preview de zonas en tarjetas
│   │   └── SignaturePad.client.vue      # Canvas de firma digital
│   ├── composables/
│   │   ├── useGpsTracker.ts            # GPS con throttling (50m / 10s)
│   │   ├── useGpsBatcher.ts            # Batch de historial GPS cada 30s
│   │   ├── usePushNotifications.ts     # Suscripción a push notifications
│   │   ├── useConfirm.ts               # Modal de confirmación reutilizable
│   │   ├── usePersistedRef.ts          # Ref sincronizado con localStorage
│   │   └── useClickGuard.ts            # Anti double-click en botones de acción
│   ├── middleware/
│   │   └── auth.global.ts              # RBAC: cookie check + redirect por rol
│   ├── plugins/
│   │   └── session-refresh.client.ts   # Polling de sesión cada 5 min
│   ├── pages/
│   │   ├── login.vue / register.vue    # Autenticación con Better Auth
│   │   ├── dashboard/
│   │   │   ├── index.vue               # Panel principal (mapa + conductores)
│   │   │   ├── routes/index.vue        # Gestión de rutas con drag & drop
│   │   │   ├── zones/index.vue         # Gestión de zonas con Leaflet Draw
│   │   │   ├── admin/index.vue         # Panel admin (usuarios, organizaciones)
│   │   │   └── analytics/index.vue     # Métricas y reportes
│   │   └── chofer/index.vue            # App del conductor (PWA offline, ssr: false)
│   └── utils/
│       ├── offlineStorage.ts           # IndexedDB para modo offline
│       ├── sessionRefresh.ts           # Refresh de sesión + fetchWithRetry
│       └── auth.ts                     # Cliente Better Auth
├── server/
│   ├── api/
│   │   ├── auth/[...all].ts            # Better Auth catch-all
│   │   ├── dashboard/
│   │   │   ├── index.get.ts            # Datos del dashboard (zonas, paradas, conductores)
│   │   │   └── analytics.get.ts        # Métricas de flota
│   │   ├── drivers/
│   │   │   ├── update.post.ts          # Real-time: actualiza posición
│   │   │   ├── stream.get.ts           # SSE: transmite GPS a despachadores
│   │   │   ├── my-route.get.ts         # Ruta del día del conductor
│   │   │   ├── history/batch.post.ts   # Batch insert de historial GPS
│   │   │   ├── paginated.get.ts        # Conductores paginados
│   │   │   └── register.post.ts        # Registro de conductor con patente
│   │   ├── routes/
│   │   │   ├── index.get.ts / .post.ts # CRUD de rutas
│   │   │   ├── [id].get.ts / .put.ts   # Detalle y actualización
│   │   │   ├── [id]/stops.get.ts / .post.ts  # Paradas de una ruta
│   │   │   ├── [id]/reorder.put.ts     # Reordenar paradas
│   │   │   └── [id]/stops.post.ts      # Agregar parada a ruta
│   │   ├── stops/
│   │   │   ├── viewport.get.ts         # Paradas visibles en el mapa (lazy load)
│   │   │   ├── [id]/deliver.post.ts    # Marcar entrega + evidencia
│   │   │   ├── [id]/fail.post.ts       # Marcar falla
│   │   │   └── [id]/evidence.get.ts    # Obtener evidencia de una parada
│   │   ├── zones/                      # CRUD de zonas GeoJSON
│   │   ├── orders/                     # CRUD de órdenes de pedido
│   │   ├── clients/                    # CRUD de clientes B2B
│   │   ├── vehicles/                   # CRUD de vehículos
│   │   ├── push/                       # Push notifications (subscribe, vapid-key)
│   │   ├── invitations/               # Aceptar invitación a organización
│   │   ├── webhooks/turso.post.ts      # Webhook de Turso Cloud
│   │   ├── admin/
│   │   │   ├── organizations/          # CRUD de organizaciones
│   │   │   ├── invitations/            # Crear invitaciones
│   │   │   ├── assign-user.post.ts     # Asignar usuario a organización
│   │   │   ├── users.get.ts            # Listar usuarios
│   │   │   └── archive-gps.post.ts     # Archivar historial GPS antiguo
│   │   └── seed.post.ts               # Seed de datos de desarrollo
│   ├── db/
│   │   ├── schema.ts                   # 16 tablas Drizzle
│   │   └── migrations/                 # Migraciones SQL generadas
│   ├── tasks/
│   │   └── archive-gps.ts             # Cron job diario de archivado
│   └── utils/
│       ├── auth.ts                     # Better Auth config
│       ├── guards.ts                   # Auth con timeout de 2s
│       ├── tenant.ts                   # Contexto multi-tenant
│       ├── telemetry.ts               # Bus de eventos SSE
│       ├── rateLimit.ts               # Rate limiting distribuido (Redis) + fallback local
│       ├── zonesCache.ts              # Cache de zonas con TTL 1h
│       ├── gpsArchive.ts             # Archivado de GPS antiguo
│       ├── pushNotifications.ts       # Envío de push notifications
│       ├── seed.ts                    # Seed de desarrollo
│       └── db.ts                      # Cliente libSQL
├── public/
│   ├── sw.js                          # Service Worker (offline + cache + push)
│   ├── manifest.json                  # PWA manifest (theme: indigo)
│   └── icon*.svg                      # Favicon e iconos PWA (SVG, indigo accent)
├── tests/
│   ├── e2e/smoke.spec.ts             # E2E: auth, roles y acceso (Playwright)
│   └── *.test.ts                     # Tests unitarios (Vitest)
└── scripts/
    ├── apply-migrations.ts           # Migraciones idempotentes (lee el journal de drizzle)
    └── check-db.ts                   # Verificar conexión a DB
```

---

## 📊 Modelo de Datos (16 tablas)

### Auth & Organización
- `user` — Usuarios con `organizationId` y `role`
- `session`, `account`, `verification` — Better Auth
- `organizations` — Empresas/tenants
- `invitations` — Invitaciones con token

### Logística
- `drivers` — Conductores con vehículo y posición actual
- `vehicles` — Vehículos separados del conductor
- `routes` — Rutas diarias con estado
- `deliveryStops` — Paradas de entrega ordenadas
- `orders` — Órdenes de pedido B2B
- `clients` — Clientes de la empresa
- `dispatchZones` — Polígonos GeoJSON de zonas

### Telemetría & Evidencia
- `locationHistory` — Historial GPS (archivado cada 90 días)
- `deliveryEvidences` — Foto + firma digital + notas
- `pushSubscriptions` — Suscripciones push por usuario

---

## 🚀 Comandos

```bash
# Instalar dependencias
npm install

# Turso local
npm run dev:db

# Desarrollo
npm run dev

# Generar migraciones
npm run db:generate

# Aplicar migraciones
npm run db:migrate

# Seed de desarrollo (POST /api/seed)
npm run db:seed

# Tests unitarios
npm test

# Lint (ESLint)
npm run lint

# Typecheck (vue-tsc)
npm run typecheck

# Tests E2E (Playwright, usa e2e.db y el puerto 3100)
npm run test:e2e

# Aplicar migraciones pendientes a la DB de DATABASE_URL
npm run db:migrate:apply
# ... solo mostrar qué falta (exit 2 si hay pendientes)
npm run db:migrate:apply -- --dry-run

# Build producción
npm run build

# Deploy a Vercel
npx vercel --prod
```

---

## ⚙️ CI/CD (GitHub Actions)

Workflow: `.github/workflows/ci.yml` — corre en cada PR y en cada push a `main`.

| Job | Qué valida | Comando |
|---|---|---|
| **quality** | Lint, tipos, tests unitarios, *drift* de migraciones y build | `npm run lint` · `npm run typecheck` · `npm test` · `npm run build` |
| **e2e** | Suite Playwright (auth + roles) contra una DB SQLite propia | `npm run test:e2e` |
| **migrate** | Aplica migraciones pendientes a Turso — solo en `main` y solo si `quality` y `e2e` pasaron | `npm run db:migrate:apply` |

**Secrets necesarios** (Settings → Secrets and variables → Actions):

```bash
TURSO_DATABASE_URL=libsql://tu-base.turso.io
TURSO_DATABASE_AUTH_TOKEN=tu_token
```

> El job **migrate** corre *antes* del deploy manual (`npx vercel --prod`), de modo que
> el esquema queda siempre actualizado antes de publicar. El *drift check* hace que
> un PR que cambie `server/db/schema.ts` sin generar la migración falle en CI.

**Local:** `npm run lint`, `npm run typecheck`, `npm test` y `npm run test:e2e`
(necesitas una sola vez: `npx playwright install chromium`).

---

## 🔄 Variables de Entorno (.env)

```bash
# Base de datos
NODE_ENV=development
DATABASE_URL=http://127.0.0.1:8080
DATABASE_AUTH_TOKEN=

# Better Auth
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=tu_secret_aqui

# Push Notifications (VAPID)
VAPID_PUBLIC_KEY=tu_public_key
VAPID_PRIVATE_KEY=tu_private_key
```

---

## 📱 Funcionalidades

### Panel del Despachador (`/dashboard`)
- Mapa interactivo con clustering de marcadores
- Lazy load de paradas por viewport
- Gestión de rutas con drag & drop y validación client-side
- Creación de zonas con Leaflet Draw
- Panel de admin multi-tenant
- Analytics y exportación CSV
- Toast notifications (Nuxt UI) en lugar de alert() nativos
- Modales de confirmación custom para acciones destructivas
- Filtros persistentes en localStorage (estado, fecha, búsqueda)
- Skeleton loaders para carga de datos
- Refresh automático de sesión (polling cada 5 min + retry en 401)
- Evidence viewer con lazy loading de fotos de entrega

### App del Conductor (`/chofer`)
- PWA instalable (funciona sin internet)
- Ruta del día con lista de paradas
- Captura de evidencia: foto + firma digital
- GPS con throttling (50m / 10s)
- Batch de historial GPS cada 30s
- Modo offline con sincronización automática
- Cache de paradas en IndexedDB con indicador visual
- Flush de cola offline al reconectar
- Push notifications
- Layout reordenado: Nav → Barra progreso → Paradas

### Multi-tenant
- Organizaciones aisladas
- Invitaciones con token
- Roles: admin, dispatcher, driver, fleet_manager, viewer

### UX
- Toast notifications no intrusivas (error, success, info)
- Confirmación custom para eliminar/despachar
- Skeleton loaders para tablas
- Anti double-click en botones de acción
- Filtros persistentes entre navegaciones
- Indicador offline/online con badge animado

---
## 🎬 Video

https://github.com/user-attachments/assets/eedf1c53-d2c0-4861-a513-68a80f6f180c

---


## 🏁 Fases de Desarrollo

| Fase | Estado | Descripción |
|---|---|---|
| **F1** | ✅ | Fundamentos: Auth, guards, schema, seed, tests, rate limit |
| **F2** | ✅ | Core: CRUD completo, rutas, paradas, zonas, firma digital |
| **F3** | ✅ | Performance: Throttling GPS, batching, clustering, cache, paginación |
| **F4** | ✅ | Multi-tenant: Organizaciones, invitaciones, admin panel |
| **F5** | ✅ | PWA: Offline, IndexedDB, background sync, push notifications |
| **F6** | ✅ | Analytics: Métricas de flota, exportación CSV |
| **F6.1** | ✅ | UX: Toast, confirm modal, validación, skeleton, filtros persistentes, evidence lazy load, session refresh, offline cache, click guard |
| **F7** | ✅ | DevOps: CI/CD (lint, typecheck, tests, build), E2E con Playwright, pipeline de migraciones. *Pendiente: Docker + entorno staging* |
| **F8** | ✅ | Tiempo real: SSE + Redis pub/sub (Upstash) entre instancias, heartbeat, dedupe, rate limit distribuido en Redis y rate limit en auth. *Fix del cuelgue en endpoints autenticados (`toWebRequest` + `readBody`)* |
