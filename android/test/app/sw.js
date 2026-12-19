// Stands in for the web app's service worker: only whether it starts matters.
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
