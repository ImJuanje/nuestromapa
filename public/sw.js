// Service worker mínimo: permite instalar la app. Siempre pide a la red (los datos de la pareja no se cachean).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
