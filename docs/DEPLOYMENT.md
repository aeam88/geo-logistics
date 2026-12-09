# Guía de Deployment — GeoLogistics (Vercel)

## Requisitos Previos

- Node.js 20+
- Cuenta en [Turso](https://turso.tech/) con database creada
- Cuenta en [Vercel](https://vercel.com/)
- VAPID keys para push notifications

## 1. Preparar Variables de Entorno

Las variables se configuran en el dashboard de Vercel (Settings → Environment Variables):

```bash
# Base de datos Turso Cloud
DATABASE_URL=libsql://tu-base.turso.io
DATABASE_AUTH_TOKEN=tu_token_de_turso

# Better Auth
BETTER_AUTH_URL=https://tu-app.vercel.app
BETTER_AUTH_SECRET=string_largo_y_aleatorio_minimo_32_caracteres

# Push Notifications
VAPID_PUBLIC_KEY=tu_public_key
VAPID_PRIVATE_KEY=tu_private_key

# Redis (Upstash) — tiempo real entre instancias
# Sin estas dos, el SSE solo ve los GPS de la misma instancia (dev local).
UPSTASH_REDIS_REST_URL=https://tu-db.upstash.io
UPSTASH_REDIS_REST_TOKEN=tu_token_rest

# CORS (F9): sin esta variable no hay CORS (mismo origen, por defecto seguro).
# Origen exacto del frontend, varios separados por coma, o `*` = reflejar
# cualquiera (nunca se envía `*` junto a `Allow-Credentials`).
ALLOWED_ORIGIN=https://tu-app.vercel.app

# Mapa (opcional — default OpenStreetMap, sin key)
# CARTO: key gratis en https://carto.com/basemaps/apikey (1M req/mes uso comercial)
# NUXT_PUBLIC_MAP_TILE_URL=https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=TU_KEY
# NUXT_PUBLIC_MAP_ATTRIBUTION=© OpenStreetMap contributors, © CARTO
```

**Secrets de GitHub Actions** (Settings → Secrets and variables → Actions):

```bash
# Obligatorios: el job `migrate` del CI aplica las migraciones a Turso
TURSO_DATABASE_URL=libsql://tu-base.turso.io
TURSO_DATABASE_AUTH_TOKEN=tu_token_de_turso

# Opcionales: si existen, la suite E2E corre contra Redis real;
# si faltan, se usa el bus local y los tests pasan igual
UPSTASH_REDIS_REST_URL=https://tu-db.upstash.io
UPSTASH_REDIS_REST_TOKEN=tu_token_rest
```

**Generar VAPID keys:**
```bash
npx web-push generate-vapid-keys
```

## 2. Aplicar Migraciones a Turso Cloud

**Opción recomendada: dejarlo en CI.** El workflow `.github/workflows/ci.yml`
tiene un job `migrate` que corre en cada push a `main` — y solo si los jobs
`quality` (lint, typecheck, tests, build) y `e2e` pasaron — aplicando las
migraciones pendientes con `npm run db:migrate:apply`.

Secrets a configurar en GitHub (Settings → Secrets and variables → Actions):

```bash
TURSO_DATABASE_URL=libsql://tu-base.turso.io
TURSO_DATABASE_AUTH_TOKEN=tu_token_de_turso
```

**Opción manual (local):**

```bash
# 1. Generar la migración si cambió server/db/schema.ts
npm run db:generate

# 2. Ver qué falta por aplicar (exit 2 si hay pendientes)
npm run db:migrate:apply -- --dry-run

# 3. Aplicar
DATABASE_URL=libsql://tu-base.turso.io DATABASE_AUTH_TOKEN=tu_token npm run db:migrate:apply
```

El script es idempotente: registra cada migración aplicada en
`__drizzle_migrations` (mismo hash sha256 que usa drizzle-kit), así que se puede
correr en cada deploy sin repetir trabajo ni romper la base.

> ⚠️ `POST /api/seed` solo funciona con `NODE_ENV=development`: en producción
> devuelve 403. Es una utilidad de desarrollo, no un paso de deploy.

## 3. Deploy a Vercel

### Opción A: Vercel CLI
```bash
# Instalar Vercel CLI
npm i -g vercel

# Login
vercel login

# Deploy
vercel --prod
```

### Opción B: Git Integration (recomendado)
1. Sube el código a GitHub/GitLab
2. Conecta el repo en [vercel.com/new](https://vercel.com/new)
3. Vercel detecta automáticamente Nuxt 4
4. Configura las variables de entorno en el dashboard
5. Cada push a `main` hace deploy automático

## 4. Configurar en Vercel Dashboard

### Build Settings
| Setting | Valor |
|---|---|
| Framework | Nuxt.js |
| Build Command | `npx nuxt build` |
| Output Directory | `.output` |
| Install Command | `npm install` |

### Node.js Version
- **20.x** (recomendado)

### Environment Variables
Configurar todas las variables en **Production**, **Preview**, y **Development** según el entorno.

## 5. Verificar Deployment

```bash
# Verificar que la app responde
curl https://tu-app.vercel.app/

# Verificar API
curl https://tu-app.vercel.app/api/dashboard

# Verificar auth
curl https://tu-app.vercel.app/api/auth/session
```

## 6. Configuración Post-Deploy

### Dominio Personalizado
1. Vercel Dashboard → Settings → Domains
2. Agrega tu dominio
3. Configura DNS (CNAME o A Record)

### HTTPS
Vercel maneja SSL automáticamente para todos los dominios.

### Logs
Vercel Dashboard → Logs para ver errores en tiempo real.

## Variables de Entorno Resumen

| Variable | Obligatoria | Descripción |
|---|---|---|
| `DATABASE_URL` | Sí | URL de Turso Cloud |
| `DATABASE_AUTH_TOKEN` | Sí | Token de Turso |
| `BETTER_AUTH_URL` | Sí | URL de la app en Vercel |
| `BETTER_AUTH_SECRET` | Sí | Secret de Better Auth |
| `VAPID_PUBLIC_KEY` | Sí | Para push notifications |
| `VAPID_PRIVATE_KEY` | Sí | Para push notifications |
| `UPSTASH_REDIS_REST_URL` | Sí (prod) | Redis para tiempo real entre instancias |
| `UPSTASH_REDIS_REST_TOKEN` | Sí (prod) | Token REST de Upstash |
| `TELEMETRY_PUBLISH_INTERVAL_MS` | No | Publish de GPS a Redis por conductor (default 30000 = 30s) |
| `NUXT_PUBLIC_MAP_TILE_URL` | No | Tiles del mapa (default: OpenStreetMap) |
| `NUXT_PUBLIC_MAP_ATTRIBUTION` | No | Atribución del mapa (obligatoria si cambias de proveedor) |
| `AUTH_RATE_LIMIT_MAX` | No | Intentos de sign-in/sign-up por IP (default 30) |
| `AUTH_RATE_LIMIT_WINDOW_MS` | No | Ventana del rate limit de auth (default 600000 = 10 min) |
| `ALLOWED_ORIGIN` | No | Origen permitido por CORS (vacío = sin CORS / solo mismo origen; `*` refleja cualquier origen) |

---

Volver al [README](../README.md)
