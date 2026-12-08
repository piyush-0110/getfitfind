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

// Green / Red Floating Toast Notification
function showToast(message, isSuccess = true) {
  const toast = document.getElementById("toastPopup");
  if (!toast) return;
  toast.textContent = message;
  toast.className = `fixed top-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl shadow-lg text-white text-sm font-semibold ${
    isSuccess ? "bg-emerald-600" : "bg-red-600"
  }`;
  toast.classList.remove("hidden");
  setTimeout(() => toast.classList.add("hidden"), 3500);
}

// Tab Navigation (Desktop + Mobile)
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.onclick = () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(`.nav-btn[data-tab="${target}"]`).forEach((b) => b.classList.add("active"));
    document.querySelectorAll(".tab-section").forEach((sec) => sec.classList.remove("active"));
    document.getElementById(`tab-${target}`).classList.add("active");
    if (target === "progress" && typeof loadCharts === "function") loadCharts(7);
  };
});

// Sign Out
function logout() {
  localStorage.removeItem("gff_token");
  window.location.href = "index.html";
}
document.getElementById("logoutBtnDesktop").onclick = logout;
document.getElementById("logoutBtnMobile").onclick = logout;

// Load Profile, Activity, and Wellness Data
async function loadDashboard() {
  try {
    const [profile, activity, wellness, habits] = await Promise.all([
      apiFetch("/api/users/me"),
      apiFetch("/api/activity/today"),
      apiFetch("/api/wellness/summary?days=7"),
      apiFetch("/api/wellness/habits"),
    ]);

    document.getElementById("userName").textContent = profile.full_name;
    document.getElementById("bmiBadge").textContent = profile.bmi;
    document.getElementById("goalBadge").textContent =
      GOAL_DISPLAY_NAMES[profile.fitness_goal] || profile.fitness_goal.replace("_", " ");

    document.getElementById("dashStepTarget").textContent = profile.daily_step_target;
    document.getElementById("dashWaterTarget").textContent = profile.daily_water_target_ml;

    // Populate Profile Form
    document.getElementById("profHeight").value = profile.height_cm;
    document.getElementById("profWeight").value = profile.weight_kg;
    document.getElementById("profGoal").value = profile.fitness_goal;
    document.getElementById("profSteps").value = profile.daily_step_target;
    document.getElementById("profWater").value = profile.daily_water_target_ml;
    document.getElementById("profCalories").value = profile.daily_calorie_target;

    // Extract Today's Metrics
    const todayAct = activity.today || activity || {};
    const todayWell = wellness.today || wellness || {};

    const steps = todayAct.steps || 0;
    if (typeof setInitialSteps === "function") setInitialSteps(steps);
    const calIn = todayAct.calories_consumed || 0;
    const calBurn = todayAct.calories_burned || 0;
    const water = todayWell.water_ml || 0;
    const sleep = todayWell.sleep_hours || 0;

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
    const workouts = activity.workouts || [];
    const workoutList = document.getElementById("workoutList");
    workoutList.innerHTML = workouts.length
      ? workouts
          .map(
            (w) =>
              `<li class="flex justify-between items-center p-3 rounded-xl bg-slate-50 border border-slate-100">
                <span class="font-medium text-slate-700">${w.workout_name}</span>
                <span class="text-xs text-slate-500">${w.duration_mins} mins • ${w.calories_burned} kcal</span>
              </li>`
          )
          .join("")
      : `<li class="text-xs text-slate-400">No workouts logged yet today.</li>`;

    // Render Habits
    const habitItems = Array.isArray(habits) ? habits : habits.habits || [];
    const habitList = document.getElementById("habitList");
    habitList.innerHTML = habitItems.length
      ? habitItems
          .map(
            (h) =>
              `<li class="py-2.5 flex items-center justify-between">
                <label class="flex items-center gap-3 cursor-pointer">
                  <input type="checkbox" ${h.completed ? "checked" : ""} onchange="toggleHabit(${h.id})" class="w-4 h-4 accent-emerald-500 rounded" />
                  <span class="text-sm ${h.completed ? "line-through text-slate-400" : "text-slate-700"}">${h.title}</span>
                </label>
              </li>`
          )
          .join("")
      : `<li class="py-2 text-xs text-slate-400">No habits added yet. Add one above!</li>`;

    // Render Badges
    const badges = wellness.badges || [];
    if (badges.length) {
      document.getElementById("badgesList").innerHTML = badges
        .map(
          (b) =>
            `<span class="px-3 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">🏆 ${b.badge_code.replace("_", " ")}</span>`
        )
        .join("");
    }
  } catch (err) {
    showToast(err.message || "Failed to load dashboard", false);
  }
}

// Generate AI Coach Plan + One-Click Log Button
document.getElementById("generateAiBtn").onclick = async () => {
  const btn = document.getElementById("generateAiBtn");
  const box = document.getElementById("aiPlanBox");
  btn.disabled = true;
  btn.textContent = "Generating...";
  box.innerHTML = `<p class="text-xs text-slate-500">Building your goal-specific workout plan...</p>`;

  try {
    const plan = await apiFetch("/api/ai/recommend", "POST");
    latestAiPlan = plan;
    const exercisesHtml = (plan.exercises || [])
      .map(
        (ex) =>
          `<li class="flex justify-between py-1.5 border-b border-slate-200/70 last:border-none">
            <span class="font-medium text-slate-700">${ex.name}</span>
            <span class="text-xs font-semibold text-emerald-700">${ex.sets_reps}</span>
          </li>`
      )
      .join("");

    box.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 class="font-bold text-slate-800 text-base">${plan.workout_title}</h3>
          <p class="text-xs text-slate-500">${plan.total_duration_mins} mins • ~${plan.estimated_calories} kcal burn</p>
        </div>
        <button type="button" onclick="logAiWorkout()" class="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition">
          ✓ Log This Workout
        </button>
      </div>
      <ul class="mb-3 bg-white rounded-xl p-3 border border-slate-200">${exercisesHtml}</ul>
      <div class="space-y-1 text-xs text-slate-600">
        <p>💧 <strong>Hydration:</strong> ${plan.hydration_tip}</p>
        <p>🎯 <strong>Habit Focus:</strong> ${plan.habit_focus}</p>
      </div>
    `;
    showToast("Today's personalized plan is ready!", true);
  } catch (err) {
    box.innerHTML = `<p class="text-xs text-red-600">${err.message}</p>`;
    showToast(err.message, false);
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate Today's Plan";
  }
};

// One-Click Log AI Workout -> POST /api/activity/workouts
async function logAiWorkout() {
  if (!latestAiPlan) return;
  try {
    await apiFetch("/api/activity/workouts", "POST", {
      workout_name: latestAiPlan.workout_title,
      duration_mins: parseInt(latestAiPlan.total_duration_mins) || 30,
      calories_burned: parseInt(latestAiPlan.estimated_calories) || 200,
    });
    showToast(`Logged "${latestAiPlan.workout_title}" (+${latestAiPlan.estimated_calories} kcal)!`, true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
}

// Log Manual Workout -> POST /api/activity/workouts
document.getElementById("workoutForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/activity/workouts", "POST", {
      workout_name: document.getElementById("wName").value,
      duration_mins: parseInt(document.getElementById("wDuration").value),
      calories_burned: parseInt(document.getElementById("wCalories").value),
    });
    e.target.reset();
    showToast("Workout saved!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

// Log Calories -> POST /api/activity/calories
document.getElementById("calorieForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/activity/calories", "POST", {
      calories_consumed: parseInt(document.getElementById("calInput").value),
    });
    e.target.reset();
    showToast("Daily calories updated!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

// Log Water (Quick Buttons & Manual Form) -> POST /api/wellness/water
async function logWater(amountMl) {
  const val = parseInt(amountMl);
  if (!val || val <= 0) {
    showToast("Enter a valid water amount in ml", false);
    return;
  }
  try {
    await apiFetch("/api/wellness/water", "POST", { water_ml: val, amount_ml: val });
    showToast(`+${val} ml water logged!`, true);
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

// Log Sleep -> POST /api/wellness/sleep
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

// Add & Toggle Habits -> /api/wellness/habits
document.getElementById("habitForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/wellness/habits", "POST", {
      title: document.getElementById("habitTitle").value,
    });
    e.target.reset();
    showToast("New daily habit added!", true);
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

// Save Profile & Personal Goals -> PUT /api/users/me
document.getElementById("profileForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await apiFetch("/api/users/me", "PUT", {
      height_cm: parseFloat(document.getElementById("profHeight").value),
      weight_kg: parseFloat(document.getElementById("profWeight").value),
      fitness_goal: document.getElementById("profGoal").value,
      daily_step_target: parseInt(document.getElementById("profSteps").value),
      daily_water_target_ml: parseInt(document.getElementById("profWater").value),
      daily_calorie_target: parseInt(document.getElementById("profCalories").value),
    });
    showToast("Profile & primary goal updated!", true);
    loadDashboard();
  } catch (err) {
    showToast(err.message, false);
  }
};

// Wire up Device Motion Sensor & Hourly Water Reminder buttons
document.getElementById("startSensorBtn").onclick = () => {
  initStepSensor((liveSteps) => {
    document.getElementById("actSteps").textContent = liveSteps;
    document.getElementById("dashSteps").textContent = liveSteps;
    const target = parseInt(document.getElementById("dashStepTarget").textContent) || 8000;
    document.getElementById("stepBar").style.width = `${Math.min(100, (liveSteps / target) * 100)}%`;
  });
};

document.getElementById("waterReminderBtn").onclick = () => {
  enableWaterReminders();
};

loadDashboard();