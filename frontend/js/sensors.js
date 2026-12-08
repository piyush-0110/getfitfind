let currentSteps = 0;
let lastPeakTime = 0;
let sensorActive = false;
let stepSyncTimer = null;
let wakeLock = null;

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

async function requestScreenWakeLock() {
  try {
    if ("wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    }
  } catch (_) {}
}

// Automatically start step sensor on page load without manual toggle
function startAlwaysOnStepSensor(onStepUpdate) {
  if (sensorActive) return;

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
    // iOS requires a single tap anywhere on screen if permission hasn't been granted yet
    const iosTapUnlock = () => {
      DeviceMotionEvent.requestPermission().then((state) => {
        if (state === "granted") {
          window.addEventListener("devicemotion", handleMotion);
          sensorActive = true;
          requestScreenWakeLock();
        }
      }).catch(() => {});
      document.removeEventListener("touchstart", iosTapUnlock);
    };
    document.addEventListener("touchstart", iosTapUnlock, { once: true });
  } else if (typeof DeviceMotionEvent !== "undefined") {
    window.addEventListener("devicemotion", handleMotion);
    sensorActive = true;
    requestScreenWakeLock();
  }
}

// Automatic Sleep Detection via Longest Screen-Off Duration
function initAutoSleepTracker(onAutoSleepDetected) {
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) {
      localStorage.setItem("gff_screen_off_at", Date.now().toString());
    } else {
      const offAt = parseInt(localStorage.getItem("gff_screen_off_at") || "0");
      localStorage.removeItem("gff_screen_off_at");
      if (offAt > 0) {
        const hoursOff = (Date.now() - offAt) / (1000 * 60 * 60);
        // Count screen-off stretches >= 3.5 hours as overnight sleep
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
      requestScreenWakeLock();
    }
  });
}

// Water Notifications every 2 hours from 6:00 AM to 10:00 PM + Sleep/Wake Schedule
function initSmartNotifications(bedtime = "22:30", wakeTime = "06:30") {
  if ("Notification" in window && Notification.permission === "default") {
    Notification.requestPermission();
  }

  const checkSchedules = () => {
    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();
    const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    const dateStr = now.toISOString().slice(0, 10);

    // 1. Water Intake Reminder every 2 hours between 06:00 and 22:00 (6 AM, 8 AM, ..., 10 PM)
    if (hour >= 6 && hour <= 22 && hour % 2 === 0) {
      const slotKey = `gff_water_notified_${dateStr}_${hour}`;
      if (!localStorage.getItem(slotKey)) {
        localStorage.setItem(slotKey, "1");
        triggerWaterPrompt(hour);
      }
    }

    // 2. Bedtime Reminder
    if (hhmm === bedtime) {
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

    // 3. Wake-Up Reminder
    if (hhmm === wakeTime) {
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
  setInterval(checkSchedules, 30000);
}

function triggerWaterPrompt(hour) {
  // Show interactive on-screen banner with +250, +400, +500ml, Skip
  const banner = document.getElementById("waterReminderBanner");
  if (banner) banner.classList.remove("hidden");

  // Also trigger OS-level Service Worker notification with action buttons
  if ("serviceWorker" in navigator && "Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker.ready.then((reg) => {
      reg.showNotification("💧 Hydration Check (Every 2 Hours)", {
        body: `Time to hydrate (${hour > 12 ? hour - 12 + " PM" : hour + " AM"}). Choose how much water you drank:`,
        tag: "gff-water-reminder",
        renotify: true,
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
    }).catch(() => {});
  }
}

function sendSystemOrBannerNotification(title, body, tag) {
  if (typeof showToast === "function") showToast(`${title}: ${body}`, true);
  if ("serviceWorker" in navigator && "Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker.ready.then((reg) => {
      reg.showNotification(title, { body, tag });
    }).catch(() => {});
  }
}