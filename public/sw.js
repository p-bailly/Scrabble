// Service worker : l'app et le dictionnaire s'ouvrent hors ligne (le dictionnaire anglais, une fois ouvert une première fois).
// Les données des parties à deux (Firestore, Firebase) ne passent jamais par ce cache.
// Incrémenter VERSION quand l'icône, la coque de l'app ou le dictionnaire change.
const VERSION = 'v3'
const COQUE = `coque-${VERSION}`
const DICO = `dico-${VERSION}`

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(COQUE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg', './icon-192.png'])),
      caches.open(DICO).then((c) => c.add('./dico/mots.dawg')),
    ]),
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cles) => Promise.all(cles.filter((k) => k !== COQUE && k !== DICO).map((k) => caches.delete(k)))),
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // Firebase, Google, polices… : on laisse passer sans rien mettre en cache.
  if (url.origin !== self.location.origin) return

  // Page : réseau d'abord, cache en secours (hors ligne).
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copie = res.clone()
          caches.open(COQUE).then((c) => c.put('./index.html', copie))
          return res
        })
        .catch(() => caches.match('./index.html')),
    )
    return
  }

  // Dictionnaires : cache d'abord (ils ne changent qu'avec VERSION).
  if (/\/dico\/[a-z]+\.dawg$/.test(url.pathname)) {
    event.respondWith(
      caches.open(DICO).then(async (cache) => {
        const enCache = await cache.match(req, { ignoreSearch: true })
        if (enCache) return enCache
        const res = await fetch(req)
        if (res.ok) cache.put(req, res.clone())
        return res
      }),
    )
    return
  }

  // Fichiers de l'app (noms hashés par Vite) : cache puis mise à jour en arrière-plan.
  event.respondWith(
    caches.open(COQUE).then(async (cache) => {
      const enCache = await cache.match(req)
      const reseau = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone())
          return res
        })
        .catch(() => enCache)
      return enCache || reseau
    }),
  )
})

// Notification envoyée par le serveur (Firebase Cloud Messaging) quand l'appli est fermée : elle porte un titre, un texte et
// le lien de la partie. Même `tag` que les notifications locales de l'appli : l'une remplace l'autre, pas de doublon.
self.addEventListener('push', (event) => {
  let charge = {}
  try {
    charge = event.data ? event.data.json() : {}
  } catch {
    /* charge illisible : on affiche tout de même une notification (obligatoire sur iPhone) */
  }
  const n = charge.notification || {}
  const d = charge.data || {}
  event.waitUntil(
    self.registration.showNotification(n.title || d.titre || 'Scrabble', {
      body: n.body || d.texte || '',
      tag: d.tag || undefined,
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { url: d.hash || '#/parties' },
    }),
  )
})

// Toucher une notification « À toi de jouer » : ramène l'app au premier plan sur la partie.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const hash = (event.notification.data && event.notification.data.url) || '#/parties'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((fenetres) => {
      const f = fenetres.find((w) => 'focus' in w)
      if (f) {
        f.postMessage({ type: 'ouvrir', hash })
        return f.focus()
      }
      return self.clients.openWindow(self.registration.scope + hash)
    }),
  )
})
