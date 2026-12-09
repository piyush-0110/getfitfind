if (!localStorage.getItem("gff_token")) window.location.href = "index.html";

let latestAiPlan = null;

const GOAL_DISPLAY_NAMES = {
  general_fitness: "General Fitness",
  weight_loss: "Weight & Fat Loss",
  muscle_gain: "Muscle Gain",
  endurance: "Cardio Endurance",
  flexibility_mobility: "Flexibility & Mobility",
  athletic_performance: "Athletic Performance",
  posture_core: "Core & Posture",
  stress_relief: "Stress Relief",
};

const AI_PLAN_CACHE_KEY = () => `gff_ai_plan_${new Date().toISOString().slice(0, 10)}`;
const BOOTSTRAP_CACHE_KEY = "gff_bootstrap_cache_v1";

document.getElementById("todayDateLabel").textContent = new Date().toLocaleDateString("en-US", {
  weekday: "long",
  month: "short",
  day: "numeric",
});

// Register Service Worker for Interactive Notifications & Offline Support
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "WATER_LOGGED") {
      showToast(`+${event.data.amount} ml logged from notification!`, true);
      loadDashboard();
    }
  });
}

function showToast(message, isSuccess = true) {
  const toast = document.getElementById("toastPopup");
  if (!toast) return;
  toast.textContent = message;
  toast.className = `fixed top-5 right-5 z-50 max-w-sm px-4 py-3 rounded-2xl shadow-xl text-white text-sm font-semibold ${
    isSuccess ? "bg-[#344E41]" : "bg-red-600"
  }`;
  toast.classList.remove("hidden");
  setTimeout(() => toast.classList.add("hidden"), 3500);
}

function switchTab(target) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll(`.nav-btn[data-tab="${target}"]`).forEach((b) => b.classList.add("active"));
  document.querySelectorAll(".tab-section").forEach((sec) => sec.classList.remove("active"));
  document.getElementById(`tab-${target}`).classList.add("active");
  if (target === "rank" && typeof loadCharts === "function") loadCharts(7);
}
window.switchTab = switchTab;

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.onclick = () => switchTab(btn.dataset.tab);
});

// Sign Out (Red Buttons)
function logout() {
  localStorage.removeItem("gff_token");
  localStorage.removeItem(BOOTSTRAP_CACHE_KEY);
  window.location.href = "index.html";
}
document.getElementById("logoutBtnDesktop").onclick = logout;
document.getElementById("logoutBtnTopMobile").onclick = logout;
document.getElementById("logoutBtnMobile").onclick = logout;

// Paint Dashboard UI Instantly from Bootstrap Payload
function applyDashboardData(data) {
  if (!data || !data.profile) return;
  const { profile, today_activity, workouts, today_health, habits, my_rank, leaderboard, saved_ai_plan } = data;

  document.getElementById("userName").textContent = profile.full_name;
  document.getElementById("bmiBadge").textContent = profile.bmi;
  document.getElementById("goalBadge").textContent =
    GOAL_DISPLAY_NAMES[profile.fitness_goal] || profile.fitness_goal;

  const streak = profile.current_streak || 0;
  document.getElementById("dashStreak").textContent = streak;
  document.getElementById("profileStreakCount").textContent = streak;

  const rankNum = my_rank ? my_rank.rank : "--";
  document.getElementById("dashRank").textContent = rankNum;
  document.getElementById("boardMyRank").textContent = rankNum;
  document.getElementById("profileRankCount").textContent = rankNum;

  document.getElementById("dashStepTarget").textContent = profile.daily_step_target;
  document.getElementById("dashWaterTarget").textContent = profile.daily_water_target_ml;

  // Populate Profile Form
  document.getElementById("profGender").value = profile.gender || "prefer_not_to_say";
  document.getElementById("profHeight").value = profile.height_cm;
  document.getElementById("profWeight").value = profile.weight_kg;
  document.getElementById("profGoal").value = profile.fitness_goal;
  document.getElementById("profSteps").value = profile.daily_step_target;
  document.getElementById("profWater").value = profile.daily_water_target_ml;
  document.getElementById("profCalories").value = profile.daily_calorie_target;
  document.getElementById("profBedtime").value = profile.bedtime_goal || "22:30";
  document.getElementById("profWaketime").value = profile.wake_time_goal || "06:30";

  // Start Smart Water & Sleep/Wake Schedule
  initSmartNotifications(profile.bedtime_goal || "22:30", profile.wake_time_goal || "06:30");

  // Extract Today's Metrics & Preserve Persistent Steps
  const steps = setInitialSteps(today_activity?.steps || 0);
  if (steps > (today_activity?.steps || 0)) {
    syncStepsToServer(steps);
  }

  const calIn = today_activity?.calories_consumed || 0;
  const calBurn = today_activity?.calories_burned || 0;
  const water = today_health?.water_ml || 0;
  const sleep = today_health?.sleep_hours || 0;

  document.getElementById("dashSteps").textContent = steps;
  document.getElementById("actSteps").textContent = steps;
  document.getElementById("dashWater").textContent = water;
  document.getElementById("healthWater").textContent = water;
  document.getElementById("dashCalIn").textContent = calIn;
  document.getElementById("dashCalBurn").textContent = calBurn;
  document.getElementById("healthSleep").textContent = sleep;

  document.getElementById("stepBar").style.width = `${Math.min(100, (steps / profile.daily_step_target) * 100)}%`;
  document.getElementById("waterBar").style.width = `${Math.min(100, (water / profile.daily_water_target_ml) * 100)}%`;
  document.getElementById("calBar").style.width = `${Math.min(100, (calIn / profile.daily_calorie_target) * 100)}%`;

  // Render Today's Workouts
  document.getElementById("workoutList").innerHTML = (workouts || []).length
    ? workouts
        .map(
          (w) =>
            `<li class="flex justify-between items-center p-3.5 rounded-2xl bg-[#F8F7F0] border border-[#E8E4D5]">
              <span class="font-bold text-[#101C2C]">${w.workout_name}</span>
              <span class="text-xs font-semibold text-[#344E41]">${w.duration_mins} mins • ${w.calories_burned} kcal</span>
            </li>`
        )
        .join("")
    : `<li class="text-xs text-[#697653]">No workouts logged yet today.</li>`;

  // Render Habits
  document.getElementById("habitList").innerHTML = (habits || []).length
    ? habits
        .map(
          (h) =>
            `<li class="py-3 flex items-center justify-between">
              <label class="flex items-center gap-3 cursor-pointer">
                <input type="checkbox" ${h.completed ? "checked" : ""} onchange="toggleHabit(${h.id})" class="w-4 h-4 accent-[#101C2C] rounded" />
                <span class="text-sm font-medium ${h.completed ? "line-through text-[#697653]" : "text-[#101C2C]"}">${h.title}</span>
              </label>
            </li>`
        )
        .join("")
    : `<li class="py-2 text-xs text-[#697653]">No habits added yet. Add one above or adopt an AI habit!</li>`;

  // Render Leaderboard Table
  document.getElementById("leaderboardBody").innerHTML = (leaderboard || [])
    .map(
      (u) => `
      <tr class="${u.is_me ? "bg-[#D7F36B]/30 font-bold" : ""}">
        <td class="py-3 px-2">#${u.rank}</td>
        <td class="py-3 px-2">${u.full_name} ${u.is_me ? "<span class='text-[10px] px-1.5 py-0.5 rounded bg-[#101C2C] text-[#20D6C7]'>YOU</span>" : ""}</td>
        <td class="py-3 px-2">${u.today_steps.toLocaleString()}</td>
        <td class="py-3 px-2">${u.today_burned} kcal</td>
        <td class="py-3 px-2">🔥 ${u.streak}d</td>
        <td class="py-3 px-2 text-right font-extrabold text-[#101C2C]">${u.score}</td>
      </tr>`
    )
    .join("");

  if (saved_ai_plan) renderAiPlan(saved_ai_plan);
}

// Ultra-Fast Load: Instant Local Cache (<50ms) + Single Consolidated /bootstrap Sync
async function loadDashboard() {
  const cachedRaw = localStorage.getItem(BOOTSTRAP_CACHE_KEY);
  if (cachedRaw) {
    try {
      applyDashboardData(JSON.parse(cachedRaw));
    } catch (_) {}
  }

  try {
    const freshData = await apiFetch("/api/users/bootstrap");
    localStorage.setItem(BOOTSTRAP_CACHE_KEY, JSON.stringify(freshData));
    applyDashboardData(freshData);
  } catch (err) {
    if (!cachedRaw) showToast(err.message || "Failed to load dashboard", false);
  }
}

// Render & Cache Today's Saved AI Plan
function renderAiPlan(plan) {
  if (!plan) return;
  latestAiPlan = plan;
  localStorage.setItem(AI_PLAN_CACHE_KEY(), JSON.stringify(plan));

  const btn = document.getElementById("generateAiBtn");
  if (btn) {
    btn.textContent = "↻ Regenerate Plan";
    btn.classList.remove("bg-[#101C2C]", "text-[#D7F36B]");
    btn.classList.add("bg-[#344E41]", "text-white");
  }

  const box = document.getElementById("aiPlanBox");
  const exercisesHtml = (plan.exercises || [])
    .map(
      (ex) => `
      <div class="flex items-center gap-3 p-2.5 rounded-2xl bg-white border border-[#E8E4D5]">
        <img src="${ex.gif_url}" alt="${ex.name}" class="w-16 h-16 rounded-xl object-cover bg-[#F3F7F8] border border-[#E8E4D5] shrink-0" />
        <div class="flex-1 min-w-0">
          <p class="font-bold text-[#101C2C] text-xs md:text-sm truncate">${ex.name}</p>
          <p class="text-xs text-[#344E41] font-semibold">${ex.sets_reps}</p>
          <span class="inline-block mt-1 px-2 py-0.5 rounded-md bg-[#20D6C7]/20 text-[#101C2C] text-[10px] font-bold">⏱ ${ex.duration_mins || 5} mins</span>
        </div>
      </div>`
    )
    .join("");

  const meals = plan.diet_plan?.meals || [];
  const totalDietCal = plan.diet_plan?.total_calories || 2000;
  const dietHtml = meals
    .map(
      (m) => `
      <div class="flex items-center justify-between gap-2 py-2 border-b border-[#E8E4D5] last:border-none text-xs">
        <div>
          <span class="font-bold text-[#101C2C]">${m.meal}:</span>
          <span class="text-[#343D2D]">${m.items}</span>
        </div>
        <button type="button" onclick="addDietMealCalories(${m.calories}, '${m.meal}')" class="px-2.5 py-1 rounded-lg bg-[#D7F36B] text-[#101C2C] font-bold whitespace-nowrap">
          +${m.calories} kcal
        </button>
      </div>`
    )
    .join("");

  const habitsHtml = (plan.suggested_habits || [])
    .map(
      (h) => `
      <div class="flex items-center justify-between gap-2 py-1.5 text-xs">
        <span class="text-[#343D2D]">• ${h}</span>
        <button type="button" onclick="adoptAiHabit('${h.replace(/'/g, "\\'")}')" class="px-2.5 py-1 rounded-lg bg-[#101C2C] text-[#20D6C7] font-bold whitespace-nowrap">
          + Add Habit
        </button>
      </div>`
    )
    .join("");

  box.innerHTML = `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E8E4D5]">
        <div>
          <div class="flex items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-full bg-[#101C2C] text-[#D7F36B] text-[10px] font-bold uppercase">${plan.day_name || "Today"}'s Saved Plan</span>
            <span class="text-[11px] text-[#697653] font-semibold">Saved for whole day</span>
          </div>
          <h3 class="font-extrabold text-[#101C2C] text-base mt-1">${plan.workout_title}</h3>
          <p class="text-xs text-[#697653]">${plan.total_duration_mins} mins total • ~${plan.estimated_calories} kcal burn</p>
        </div>
        <button type="button" onclick="logAiWorkout()" class="px-4 py-2 rounded-xl bg-[#20D6C7] text-[#101C2C] text-xs font-extrabold hover:opacity-90 transition">
          ✓ Complete & Log Workout
        </button>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${exercisesHtml}</div>

      <div class="p-4 rounded-2xl bg-[#F6F4EA] border border-[#E8E4D5]">
        <div class="flex items-center justify-between mb-2">
          <h4 class="text-xs font-extrabold text-[#343D2D] uppercase">🥗 Recommended Daily Diet (${totalDietCal} kcal)</h4>
          <button type="button" onclick="addDietMealCalories(${totalDietCal}, 'Full Day Diet')" class="px-3 py-1 rounded-lg bg-[#344E41] text-white text-[11px] font-bold">
            Auto-Log Full Diet
          </button>
        </div>
        ${dietHtml}
      </div>

      <div class="p-4 rounded-2xl bg-white border border-[#E8E4D5]">
        <h4 class="text-xs font-extrabold text-[#101C2C] uppercase mb-1.5">✨ AI Suggested Daily Habits</h4>
        ${habitsHtml}
      </div>
    </div>
  `;
}

// Generate or Regenerate Day-Wise AI Workout (with GIFs), Diet Plan & Habits
document.getElementById("generateAiBtn").onclick = async () => {
  const btn = document.getElementById("generateAiBtn");
  const box = document.getElementById("aiPlanBox");
  const isRegenerating = Boolean(latestAiPlan);
  btn.disabled = true;
  btn.textContent = isRegenerating ? "Regenerating..." : "Generating...";
  box.innerHTML = `<p class="text-xs text-[#697653]">${
    isRegenerating
      ? "Creating a fresh alternative workout, diet & habit variation for today..."
      : "Creating and saving today's workout, diet, and habit plan..."
  }</p>`;

  try {
    const plan = await apiFetch(`/api/ai/recommend?force_regenerate=${isRegenerating}`, "POST");
    renderAiPlan(plan);
    showToast(
      isRegenerating ? "Today's plan regenerated & saved!" : "Today's plan generated & saved for the whole day!",
      true
    );
  } catch (err) {
    box.innerHTML = `<p class="text-xs text-red-600">${err.message}</p>`;
    showToast(err.message, false);
    btn.textContent = isRegenerating ? "↻ Regenerate Plan" : "Generate Today's Plan";
  } finally {
    btn.disabled = false;
  }
};

async function logAiWorkout() {
  if (!latestAiPlan) return;
  try {
    await apiFetch("/api/activity/workouts", "POST", {
      workout_name: latestAiPlan.workout_title,
      duration_mins: parseInt(latestAiPlan.total_duration_mins) || 30,
      calories_burned: parseInt(latestAiPlan.estimated_calories) || 220,
    });
    showToast(`Workout logged & streak updated!`, true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
}

async function addDietMealCalories(kcal, label) {
  try {
    await apiFetch("/api/activity/calories", "POST", {
      calories_consumed: parseInt(kcal),
      add_mode: true,
    });
    showToast(`+${kcal} kcal (${label}) added to intake!`, true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
}

async function adoptAiHabit(title) {
  try {
    await apiFetch("/api/wellness/habits", "POST", { title });
    showToast("Added to your Daily Healthy Habits!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
}

// Interactive Water Banner Action
async function dismissWaterBanner(amountMl) {
  document.getElementById("waterReminderBanner").classList.add("hidden");
  if (amountMl > 0) await logWater(amountMl);
}
window.dismissWaterBanner = dismissWaterBanner;

// Manual Forms
document.getElementById("workoutForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/activity/workouts", "POST", {
      workout_name: document.getElementById("wName").value,
      duration_mins: parseInt(document.getElementById("wDuration").value),
      calories_burned: parseInt(document.getElementById("wCalories").value),
    });
    e.target.reset();
    showToast("Workout saved & streak updated!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

document.getElementById("calorieForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/activity/calories", "POST", {
      calories_consumed: parseInt(document.getElementById("calInput").value),
      add_mode: false,
    });
    e.target.reset();
    showToast("Daily calorie intake updated!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

async function logWater(amountMl) {
  const val = parseInt(amountMl);
  if (!val || val <= 0) return;
  try {
    const res = await apiFetch("/api/wellness/water", "POST", { water_ml: val, amount_ml: val });
    const updatedTotal = res.water_ml ?? val;
    document.getElementById("dashWater").textContent = updatedTotal;
    document.getElementById("healthWater").textContent = updatedTotal;
    const target = parseInt(document.getElementById("dashWaterTarget").textContent) || 2500;
    document.getElementById("waterBar").style.width = `${Math.min(100, (updatedTotal / target) * 100)}%`;
    showToast(`+${val} ml logged (Total: ${updatedTotal} ml)!`, true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
}
window.logWater = logWater;

document.getElementById("waterForm").onsubmit = async (e) => {
  e.preventDefault();
  const input = document.getElementById("customWaterInput");
  await logWater(input.value);
  input.value = "";
};

document.getElementById("sleepForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/wellness/sleep", "POST", {
      sleep_hours: parseFloat(document.getElementById("sleepInput").value),
    });
    e.target.reset();
    showToast("Sleep duration saved!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

document.getElementById("habitForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/wellness/habits", "POST", {
      title: document.getElementById("habitTitle").value,
    });
    e.target.reset();
    showToast("Daily habit added!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

async function toggleHabit(habitId) {
  try {
    await apiFetch(`/api/wellness/habits/${habitId}/toggle`, "POST");
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
}

document.getElementById("profileForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/users/me", "PUT", {
      gender: document.getElementById("profGender").value,
      height_cm: parseFloat(document.getElementById("profHeight").value),
      weight_kg: parseFloat(document.getElementById("profWeight").value),
      fitness_goal: document.getElementById("profGoal").value,
      daily_step_target: parseInt(document.getElementById("profSteps").value),
      daily_water_target_ml: parseInt(document.getElementById("profWater").value),
      daily_calorie_target: parseInt(document.getElementById("profCalories").value),
      bedtime_goal: document.getElementById("profBedtime").value,
      wake_time_goal: document.getElementById("profWaketime").value,
    });
    showToast("Profile, sleep schedule & goals saved!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

// First-Run Permission Banner for Lock-Screen Notifications & System Health Sync
if (("Notification" in window && Notification.permission === "default") || !localStorage.getItem("gff_health_perm_granted")) {
  const permBanner = document.getElementById("permissionSetupBanner");
  if (permBanner) {
    permBanner.classList.remove("hidden");
    document.getElementById("grantAllPermissionsBtn").onclick = async () => {
      if ("Notification" in window) {
        const perm = await Notification.requestPermission();
        if (perm === "granted") await subscribeToLockScreenPush();
      }
      await connectSystemHealthAndSteps((liveSteps) => {
        document.getElementById("actSteps").textContent = liveSteps;
        document.getElementById("dashSteps").textContent = liveSteps;
        const target = parseInt(document.getElementById("dashStepTarget").textContent) || 8000;
        document.getElementById("stepBar").style.width = `${Math.min(100, (liveSteps / target) * 100)}%`;
      });
      localStorage.setItem("gff_health_perm_granted", "1");
      permBanner.classList.add("hidden");
      showToast("System health sensor & lock-screen notifications connected!", true);
    };
  }
}

// Handle Quick Water Log from Lock-Screen Notification Tap
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.get("quick_water")) {
  const ml = parseInt(urlParams.get("quick_water"));
  window.history.replaceState({}, "", "app.html");
  if (ml > 0) logWater(ml);
}

// Connect System Health / Health Connect OR Internal Step Sensor
connectSystemHealthAndSteps((liveSteps) => {
  document.getElementById("actSteps").textContent = liveSteps;
  document.getElementById("dashSteps").textContent = liveSteps;
  const target = parseInt(document.getElementById("dashStepTarget").textContent) || 8000;
  document.getElementById("stepBar").style.width = `${Math.min(100, (liveSteps / target) * 100)}%`;
});

// Automatic Screen-Off Sleep Detector
initAutoSleepTracker(async (autoHours) => {
  try {
    await apiFetch("/api/wellness/sleep", "POST", { sleep_hours: autoHours });
    showToast(`Auto-logged ${autoHours} hrs sleep from screen-off time!`, true);
    loadDashboard();
  } catch (_) {}
});

// Show cached AI plan immediately if present before network finishes
const cachedPlanRaw = localStorage.getItem(AI_PLAN_CACHE_KEY());
if (cachedPlanRaw) {
  try {
    renderAiPlan(JSON.parse(cachedPlanRaw));
  } catch (_) {}
}

loadDashboard();

// Native PWA Install Prompt Handler
let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  ["installPwaBtnMobile", "installPwaBtnDesktop"].forEach((btnId) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.classList.remove("hidden");
    btn.onclick = async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === "accepted") {
        document.getElementById("installPwaBtnMobile")?.classList.add("hidden");
        document.getElementById("installPwaBtnDesktop")?.classList.add("hidden");
      }
      deferredInstallPrompt = null;
    };
  });
});