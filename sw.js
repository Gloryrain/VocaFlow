const CACHE_NAME = 'vocaflow-pwa-v2-1'
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './static/styles.css',
  './static/app.js',
  './static/voice.js',
  './static/cloud.js',
  './static/contacts.js',
  './static/icon.svg',
  './static/icon-192.png',
  './static/icon-512.png',
]

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(CORE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // Never intercept cross-origin API calls or local Python /api/ routes
  if (url.origin !== self.location.origin) return
  if (url.pathname.includes('/api/')) return

  // Network-First so new deployments appear immediately, with offline cache fallback
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone()
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {})
        }
        return res
      })
      .catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
  )
})
