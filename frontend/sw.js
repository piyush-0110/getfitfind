const CACHE_NAME = "getfitfind-v4";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/app.html",
  "/privacy.html",
  "/manifest.json",
  "/icons/logo.png",
  "/css/styles.css",
  "/js/api.js",
  "/js/sensors.js",
  "/js/charts.js",
  "/js/app.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.pathname.startsWith("/api/")) return;

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          return res;
        })
        .catch(() => caches.match(event.request).then((c) => c || caches.match("/index.html")))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});

// Receive Real Lock-Screen Web Push Notifications
self.addEventListener("push", (event) => {
  let data = { title: "💧 GetFitFind Reminder", body: "Time to check your hydration & wellness goals!", type: "water" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch (_) {}

  const options = {
    body: data.body,
    icon: "/icons/logo.png",
    badge: "/icons/logo.png",
    tag: data.tag || "gff-reminder",
    renotify: true,
    requireInteraction: true,
    data: { url: "/app.html" },
    actions:
      data.type === "water"
        ? [
            { action: "water_250", title: "+250 ml" },
            { action: "water_400", title: "+400 ml" },
            { action: "water_500", title: "+500 ml" },
            { action: "skip", title: "Skip" },
          ]
        : [{ action: "open", title: "Open GetFitFind" }],
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

// Handle Notification Button Taps (+250ml, +400ml, +500ml, Skip)
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const action = event.action;
  if (action === "skip") return;

  const mlMap = { water_250: 250, water_400: 400, water_500: 500 };
  const amount = mlMap[action];
  const data = event.notification.data || {};

  if (amount && data.token && data.apiBase) {
    event.waitUntil(
      fetch(`${data.apiBase}/api/wellness/water`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.token}` },
        body: JSON.stringify({ water_ml: amount, amount_ml: amount }),
      }).then(() =>
        self.clients.matchAll({ type: "window" }).then((clients) => {
          clients.forEach((c) => c.postMessage({ type: "WATER_LOGGED", amount }));
        })
      )
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((clients) => {
      if (clients.length > 0) return clients[0].focus();
      return self.clients.openWindow(amount ? `/app.html?quick_water=${amount}` : "/app.html");
    })
  );
});