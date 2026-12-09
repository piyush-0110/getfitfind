let currentSteps = 0;
let lastPeakTime = 0;
let sensorActive = false;
let stepSyncTimer = null;

// Replace with your generated VAPID Public Key from Render env to enable lock-screen push
const VAPID_PUBLIC_KEY = "BGqlZmdHgNompeOPA-Ma4czRHxtra_xMKiCYSrHx6YVQE3l3irsWWuQj1efW_Ix5GOczY0zDb2BbegP2lNzOB0o";

const TODAY_KEY = () => `gff_steps_${new Date().toISOString().slice(0, 10)}`;

function setInitialSteps(serverSteps) {
  const cached = parseInt(localStorage.getItem(TODAY_KEY())) || 0;
  currentSteps = Math.max(currentSteps, parseInt(serverSteps) || 0, cached);
  localStorage.setItem(TODAY_KEY(), currentSteps);
  return currentSteps;
}

async function syncStepsToServer(steps) {
  localStorage.setItem(TODAY_KEY(), steps);
  try {
    await apiFetch("/api/activity/steps", "POST", { steps });
  } catch (err) {
    console.error("Step sync error:", err);
  }
}

// 1. Connect Native System Health App (Android Health Connect / Digital Wellbeing / Apple HealthKit) OR Built-in Pedometer
async function connectSystemHealthAndSteps(onStepUpdate) {
  const statusBadge = document.getElementById("healthSourceBadge");

  // Case A: Native Capacitor App Bridge (Health Connect on Android / HealthKit on iOS)
  if (window.Capacitor && window.Capacitor.Plugins) {
    try {
      const HealthPlugin = window.Capacitor.Plugins.CapacitorHealth || window.Capacitor.Plugins.Health;
      if (HealthPlugin) {
        await HealthPlugin.requestAuthorization({ read: ["steps", "calories", "sleep"], write: ["steps"] });
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const res = await HealthPlugin.queryAggregated({
          startDate: startOfDay.toISOString(),
          endDate: new Date().toISOString(),
          dataType: "steps",
          bucket: "day",
        });
        const osSteps = res?.aggregatedData?.[0]?.value || 0;
        if (osSteps > currentSteps) {
          currentSteps = Math.round(osSteps);
          onStepUpdate(currentSteps);
          syncStepsToServer(currentSteps);
        }
        if (statusBadge) statusBadge.textContent = "● CONNECTED: SYSTEM HEALTH / HEALTH CONNECT";
        return;
      }
    } catch (e) {
      console.warn("Native Health Connect fallback to internal sensor:", e);
    }
  }

  // Case B: Built-in Device Internal Motion Pedometer (No external app required)
  if (sensorActive) return;
  if (statusBadge) statusBadge.textContent = "● SYSTEM INTERNAL STEP SENSOR ACTIVE";

  const handleMotion = (event) => {
    const acc = event.accelerationIncludingGravity;
    if (!acc || acc.x === null) return;
    const magnitude = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
    const now = Date.now();
    if (magnitude > 13.2 && now - lastPeakTime > 340) {
      lastPeakTime = now;
      currentSteps += 1;
      localStorage.setItem(TODAY_KEY(), currentSteps);
      onStepUpdate(currentSteps);

      clearTimeout(stepSyncTimer);
      if (currentSteps % 5 === 0) {
        syncStepsToServer(currentSteps);
      } else {
        stepSyncTimer = setTimeout(() => syncStepsToServer(currentSteps), 1500);
      }
    }
  };

  if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
    const unlock = () => {
      DeviceMotionEvent.requestPermission()
        .then((state) => {
          if (state === "granted") {
            window.addEventListener("devicemotion", handleMotion);
            sensorActive = true;
            localStorage.setItem("gff_health_perm_granted", "1");
          }
        })
        .catch(() => {});
    };
    document.addEventListener("touchstart", unlock, { once: true });
  } else if (typeof DeviceMotionEvent !== "undefined") {
    window.addEventListener("devicemotion", handleMotion);
    sensorActive = true;
    localStorage.setItem("gff_health_perm_granted", "1");
  }
}

// 2. Automatic Sleep Detection via Longest Screen-Off Duration
function initAutoSleepTracker(onAutoSleepDetected) {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      localStorage.setItem("gff_screen_off_at", Date.now().toString());
    } else {
      const offAt = parseInt(localStorage.getItem("gff_screen_off_at") || "0");
      localStorage.removeItem("gff_screen_off_at");
      if (offAt > 0) {
        const hoursOff = (Date.now() - offAt) / (1000 * 60 * 60);
        if (hoursOff >= 3.5 && hoursOff <= 14) {
          const rounded = Math.round(hoursOff * 2) / 2;
          const todayKey = `gff_autosleep_${new Date().toISOString().slice(0, 10)}`;
          const prevLongest = parseFloat(localStorage.getItem(todayKey) || "0");
          if (rounded > prevLongest) {
            localStorage.setItem(todayKey, rounded.toString());
            onAutoSleepDetected(rounded);
          }
        }
      }
    }
  });
}

// 3. Subscribe Device for Lock-Screen Web Push + Catch-Up Water & Sleep Schedule
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

async function subscribeToLockScreenPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !VAPID_PUBLIC_KEY) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    await apiFetch("/api/users/push-subscribe", "POST", sub.toJSON());
  } catch (e) {
    console.warn("Web Push subscription skipped:", e.message);
  }
}

function initSmartNotifications(bedtime = "22:30", wakeTime = "06:30") {
  if (localStorage.getItem("gff_notifications_disabled") === "1") return;

  if ("Notification" in window && Notification.permission === "granted") {
    subscribeToLockScreenPush();
  }

  const checkSchedules = () => {
    if (localStorage.getItem("gff_notifications_disabled") === "1") return;
    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();
    const nowMins = hour * 60 + minute;
    const dateStr = now.toISOString().slice(0, 10);

    // 1. Water Intake Reminder every 2 hours between 6:00 AM and 10:00 PM (with 25-min catch-up window if screen was locked)
    if (hour >= 6 && hour <= 22 && hour % 2 === 0 && minute <= 25) {
      const slotKey = `gff_water_notified_${dateStr}_${hour}`;
      if (!localStorage.getItem(slotKey)) {
        localStorage.setItem(slotKey, "1");
        triggerWaterPrompt(hour);
      }
    }

    // 2. Bedtime Reminder (with 20-min catch-up window)
    const [bH, bM] = bedtime.split(":").map(Number);
    if (!isNaN(bH) && Math.abs(nowMins - (bH * 60 + bM)) <= 20) {
      const bedKey = `gff_bed_notified_${dateStr}`;
      if (!localStorage.getItem(bedKey)) {
        localStorage.setItem(bedKey, "1");
        sendSystemOrBannerNotification(
          "🌙 Bedtime Reminder — GetFitFind",
          `It's ${bedtime}. Wind down now to hit your recovery sleep goal!`,
          "sleep"
        );
      }
    }

    // 3. Wake-Up Reminder (with 20-min catch-up window)
    const [wH, wM] = wakeTime.split(":").map(Number);
    if (!isNaN(wH) && Math.abs(nowMins - (wH * 60 + wM)) <= 20) {
      const wakeKey = `gff_wake_notified_${dateStr}`;
      if (!localStorage.getItem(wakeKey)) {
        localStorage.setItem(wakeKey, "1");
        sendSystemOrBannerNotification(
          "☀️ Good Morning! Wake-Up Time",
          `It's ${wakeTime}. Drink a glass of water and check today's workout plan!`,
          "wake"
        );
      }
    }
  };

  checkSchedules();
  setInterval(checkSchedules, 20000);
  // Immediately catch up any missed reminder the instant the phone screen unlocks
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkSchedules();
  });
}

function triggerWaterPrompt(hour) {
  const banner = document.getElementById("waterReminderBanner");
  if (banner) banner.classList.remove("hidden");

  if ("serviceWorker" in navigator && "Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker.ready
      .then((reg) => {
        reg.showNotification("💧 Hydration Check (Every 2 Hours)", {
          body: `Time to hydrate (${hour > 12 ? hour - 12 + " PM" : hour + " AM"}). Choose how much water you drank:`,
          icon: "/icons/logo.png",
          badge: "/icons/logo.png",
          tag: "gff-water-reminder",
          renotify: true,
          requireInteraction: true,
          data: {
            token: localStorage.getItem("gff_token"),
            apiBase: typeof API_BASE_URL !== "undefined" ? API_BASE_URL : "https://getfitfind.onrender.com",
          },
          actions: [
            { action: "water_250", title: "+250 ml" },
            { action: "water_400", title: "+400 ml" },
            { action: "water_500", title: "+500 ml" },
            { action: "skip", title: "Skip" },
          ],
        });
      })
      .catch(() => {});
  }
}

function sendSystemOrBannerNotification(title, body, tag) {
  if (typeof showToast === "function") showToast(`${title}: ${body}`, true);
  if ("serviceWorker" in navigator && "Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker.ready
      .then((reg) => {
        reg.showNotification(title, {
          body,
          icon: "/icons/logo.png",
          badge: "/icons/logo.png",
          tag,
          requireInteraction: true,
        });
      })
      .catch(() => {});
  }
}