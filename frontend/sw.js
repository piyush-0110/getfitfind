const CACHE_NAME = "getfitfind-v2";
const ASSETS = ["/", "/index.html", "/app.html", "/privacy.html", "/css/styles.css", "/js/api.js", "/js/sensors.js", "/js/app.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// Handle Notification Action Buttons (+250ml, +400ml, +500ml, Skip)
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const action = event.action;
  const data = event.notification.data || {};

  if (action === "skip") return;

  const mlMap = { water_250: 250, water_400: 400, water_500: 500 };
  const amount = mlMap[action];

  if (amount && data.token && data.apiBase) {
    event.waitUntil(
      fetch(`${data.apiBase}/api/wellness/water`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.token}`,
        },
        body: JSON.stringify({ water_ml: amount, amount_ml: amount }),
      }).then(() => {
        return self.clients.matchAll({ type: "window" }).then((clients) => {
          clients.forEach((client) => client.postMessage({ type: "WATER_LOGGED", amount }));
        });
      })
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((clients) => {
      if (clients.length > 0) return clients[0].focus();
      return self.clients.openWindow("/app.html");
    })
  );
});