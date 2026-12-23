// Google Maps style arrays for ShieldWalk's day and night themes.
// Day mode hides POI labels (the rest of the map keeps Google's defaults).
// Night mode is a deep-navy palette tuned to match the app's night surfaces.

export const DAY_MAP_STYLE = [
  {
    featureType: 'poi',
    elementType: 'labels',
    stylers: [{ visibility: 'off' }],
  },
]

export const NIGHT_MAP_STYLE = [
  // Base geometry matches --sw-app-surface so the map blends with the
  // night UI surfaces and there's no jarring contrast at the panel edge.
  { elementType: 'geometry', stylers: [{ color: '#1A1A3F' }] },
  // Pearl-white labels with a deep navy halo for readability
  { elementType: 'labels.text.fill', stylers: [{ color: '#ECEAF7' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0F0E26' }, { weight: 3 }] },
  {
    featureType: 'administrative.locality',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#FFFFFF' }],
  },
  {
    featureType: 'administrative.neighborhood',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#F2EEFF' }],
  },
  {
    featureType: 'poi',
    elementType: 'labels',
    stylers: [{ visibility: 'off' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#202C42' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry.fill',
    stylers: [{ color: '#2C2C56' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#232348' }],
  },
  {
    featureType: 'road',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#D6D3EE' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry.fill',
    stylers: [{ color: '#363672' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#FFFFFF' }],
  },
  {
    featureType: 'transit',
    elementType: 'geometry',
    stylers: [{ color: '#1F1F3D' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#0F0E26' }],
  },
  {
    featureType: 'water',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#9690D6' }],
  },
]

export function getMapStyleForTheme(resolvedMode) {
  return resolvedMode === 'night' ? NIGHT_MAP_STYLE : DAY_MAP_STYLE
}
