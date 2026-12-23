import { setOptions, importLibrary } from '@googlemaps/js-api-loader'

setOptions({
  key: import.meta.env.VITE_GOOGLE_MAPS_API_KEY,
  v: 'weekly',
})

let initPromise = null

export async function initGoogleMaps() {
  if (initPromise) return initPromise
  initPromise = Promise.all([
    importLibrary('maps'),
    importLibrary('places'),
    importLibrary('routes'),
    importLibrary('geocoding'),
    importLibrary('marker'),
    importLibrary('geometry'),
  ])
  return initPromise
}
