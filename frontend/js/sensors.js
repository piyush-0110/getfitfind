let currentSteps = 0;
let lastPeakTime = 0;

function initStepSensor(onStepUpdate) {
  const handleMotion = (event) => {
    const acc = event.accelerationIncludingGravity;
    if (!acc) return;
    const magnitude = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
    const now = Date.now();
    if (magnitude > 13.5 && now - lastPeakTime > 350) {
      lastPeakTime = now;
      currentSteps += 1;
      onStepUpdate(currentSteps);
    }
  };

  if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
    DeviceMotionEvent.requestPermission().then((state) => {
      if (state === "granted") window.addEventListener("devicemotion", handleMotion);
    });
  } else {
    window.addEventListener("devicemotion", handleMotion);
  }
}

function enableWaterReminders() {
  if (!("Notification" in window)) {
    alert("Browser notifications are not supported on this device.");
    return;
  }
  Notification.requestPermission().then((perm) => {
    if (perm === "granted") {
      new Notification("GetFitFind Hydration Active", { body: "We will remind you every hour to drink 250ml of water!" });
      setInterval(() => {
        new Notification("Time to Hydrate!", { body: "Drink a 250ml glass of water and log it in GetFitFind." });
      }, 3600000);
    }
  });
}