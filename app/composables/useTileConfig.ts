/**
 * URL de los tiles del mapa + atribución, configurable por entorno.
 *
 * CARTO pasó a exigir `?key=` (términos v29-sep-2026): sin key, cada tile
 * vuelve una imagen con marca de agua "API KEY REQUIRED". Por eso la URL no
 * está cableada en los componentes sino en `runtimeConfig.public`:
 *
 *  - Default: OpenStreetMap (funciona sin key, requiere atribución).
 *  - Producción: `NUXT_PUBLIC_MAP_TILE_URL=https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=TU_KEY`
 *    (key gratis en carto.com/basemaps/apikey: 5M req/mes no comercial,
 *    1M req/mes comercial) + `NUXT_PUBLIC_MAP_ATTRIBUTION="© OpenStreetMap contributors, © CARTO"`.
 *
 * `NUXT_PUBLIC_*` se resuelve en runtime, así que cambiar la env en Vercel no
 * requiere volver a compilar.
 */
export function useTileConfig() {
  const config = useRuntimeConfig();

  return {
    url: String(config.public.mapTileUrl || ''),
    attribution: String(config.public.mapAttribution || ''),
  };
}
