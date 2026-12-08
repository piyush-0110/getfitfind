let currentSteps = 0;
let lastPeakTime = 0;
let sensorActive = false;
let stepSyncTimer = null;

function setInitialSteps(savedSteps) {
  currentSteps = Math.max(currentSteps, parseInt(savedSteps) || 0);
}

async function syncStepsToServer(steps) {
  try {
    await apiFetch("/api/activity/steps", "POST", { steps });
  } catch (err) {
    console.error("Step sync error:", err);
  }
}

function initStepSensor(onStepUpdate) {
  if (sensorActive) {
    if (typeof showToast === "function") showToast("Motion sensor is already active!", true);
    return;
  }

  // Sync currentSteps with today's saved count on screen
  const displayed = parseInt(document.getElementById("actSteps")?.textContent) || 0;
  currentSteps = Math.max(currentSteps, displayed);

  const handleMotion = (event) => {
    const acc = event.accelerationIncludingGravity;
    if (!acc || acc.x === null) return;

    const magnitude = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
    const now = Date.now();

    if (magnitude > 13.5 && now - lastPeakTime > 350) {
      lastPeakTime = now;
      currentSteps += 1;
      onStepUpdate(currentSteps);

      // Sync immediately every 5 steps, plus 2s after walking pauses
      clearTimeout(stepSyncTimer);
      if (currentSteps % 5 === 0) {
        syncStepsToServer(currentSteps);
      } else {
        stepSyncTimer = setTimeout(() => syncStepsToServer(currentSteps), 2000);
      }
    }
  };

  const activateListener = () => {
    window.addEventListener("devicemotion", handleMotion);
    sensorActive = true;
    const btn = document.getElementById("startSensorBtn");
    if (btn) {
      btn.textContent = "Motion Sensor Active";
      btn.classList.remove("bg-emerald-500", "hover:bg-emerald-600");
      btn.classList.add("bg-teal-600");
    }
    if (typeof showToast === "function") {
      showToast("Step sensor active! Walk with your phone to count steps.", true);
    }
  };

  if (typeof DeviceMotionEvent === "undefined") {
    if (typeof showToast === "function") {
      showToast("Motion sensor is not supported on this browser/device.", false);
    }
    return;
  }

  if (typeof DeviceMotionEvent.requestPermission === "function") {
    DeviceMotionEvent.requestPermission()
      .then((state) => {
        if (state === "granted") {
          activateListener();
        } else if (typeof showToast === "function") {
          showToast("Motion sensor permission was denied.", false);
        }
      })
      .catch((err) => {
        if (typeof showToast === "function") showToast("Sensor error: " + err.message, false);
      });
  } else {
    activateListener();
  }
}

function enableWaterReminders() {
  if (!("Notification" in window)) {
    if (typeof showToast === "function") {
      showToast("Browser notifications are not supported on this device.", false);
    }
    return;
  }
  Notification.requestPermission().then((perm) => {
    if (perm === "granted") {
      if (typeof showToast === "function") {
        showToast("Hourly water reminders enabled!", true);
      }
      new Notification("GetFitFind Hydration Active", {
        body: "We will remind you every hour to drink 250ml of water!",
      });
      setInterval(() => {
        new Notification("Time to Hydrate!", {
          body: "Drink a 250ml glass of water and log it in GetFitFind.",
        });
      }, 3600000);
    } else if (typeof showToast === "function") {
      showToast("Notification permission denied.", false);
    }
  });
}