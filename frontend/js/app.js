let userProfile = null;

// Navigation switching
document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(`.nav-btn[data-tab="${target}"]`).forEach((b) => b.classList.add("active"));
    document.querySelectorAll(".tab-section").forEach((sec) => sec.classList.remove("active"));
    document.getElementById(`tab-${target}`).classList.add("active");
    if (target === "progress") loadCharts(7);
  });
});

// Logout
const logout = () => {
  localStorage.removeItem("gff_token");
  window.location.href = "index.html";
};
document.getElementById("logoutBtnDesktop").onclick = logout;
document.getElementById("logoutBtnMobile").onclick = logout;

async function refreshAll() {
  userProfile = await apiFetch("/api/users/me");
  const todayAct = await apiFetch("/api/activity/today");
  const summary = await apiFetch("/api/wellness/summary?days=7");
  const habitsData = await apiFetch("/api/wellness/habits");

  // Profile & Dashboard Header
  document.getElementById("userName").textContent = userProfile.full_name;
  document.getElementById("bmiBadge").textContent = userProfile.bmi;
  document.getElementById("goalBadge").textContent = userProfile.fitness_goal.replace("_", " ");

  // KPIs
  currentSteps = todayAct.activity.steps;
  const waterMl = summary.today_health.water_ml;
  const calIn = todayAct.activity.calories_consumed;
  const calBurn = todayAct.activity.calories_burned;

  document.getElementById("dashSteps").textContent = currentSteps;
  document.getElementById("actSteps").textContent = currentSteps;
  document.getElementById("dashStepTarget").textContent = userProfile.daily_step_target;
  document.getElementById("stepBar").style.width = `${Math.min(100, (currentSteps / userProfile.daily_step_target) * 100)}%`;

  document.getElementById("dashWater").textContent = waterMl;
  document.getElementById("healthWater").textContent = waterMl;
  document.getElementById("dashWaterTarget").textContent = userProfile.daily_water_target_ml;
  document.getElementById("waterBar").style.width = `${Math.min(100, (waterMl / userProfile.daily_water_target_ml) * 100)}%`;

  document.getElementById("dashCalIn").textContent = calIn;
  document.getElementById("dashCalBurn").textContent = calBurn;
  document.getElementById("calBar").style.width = `${Math.min(100, (calIn / userProfile.daily_calorie_target) * 100)}%`;

  document.getElementById("healthSleep").textContent = summary.today_health.sleep_hours;

  // Badges
  if (summary.badges.length > 0) {
    document.getElementById("badgesList").innerHTML = summary.badges
      .map((b) => `<span class="px-3 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">${b.badge_code.replace(/_/g, " ")}</span>`)
      .join("");
  }

  // Workouts List
  document.getElementById("workoutList").innerHTML = todayAct.workouts.length
    ? todayAct.workouts.map((w) => `<li class="flex justify-between p-3 rounded-xl bg-slate-50"><span><strong>${w.workout_name}</strong> (${w.duration_mins} mins)</span><span class="text-amber-600 font-semibold">-${w.calories_burned} kcal</span></li>`).join("")
    : `<li class="text-slate-400">No workouts logged today.</li>`;

  // Habits List
  document.getElementById("habitList").innerHTML = habitsData.habits
    .map((h) => `
      <li class="py-3 flex items-center justify-between">
        <label class="flex items-center gap-3 cursor-pointer">
          <input type="checkbox" ${h.completed ? "checked" : ""} onchange="toggleHabit(${h.id}, this.checked)" class="w-4 h-4 accent-emerald-500" />
          <span class="text-sm ${h.completed ? "line-through text-slate-400" : "text-slate-700"}">${h.title}</span>
        </label>
      </li>`)
    .join("");

  // Populate Profile Form
  document.getElementById("profHeight").value = userProfile.height_cm;
  document.getElementById("profWeight").value = userProfile.weight_kg;
  document.getElementById("profGoal").value = userProfile.fitness_goal;
  document.getElementById("profSteps").value = userProfile.daily_step_target;
  document.getElementById("profWater").value = userProfile.daily_water_target_ml;
  document.getElementById("profCalories").value = userProfile.daily_calorie_target;
}

// Actions
document.getElementById("startSensorBtn").onclick = () => {
  initStepSensor(async (steps) => {
    document.getElementById("actSteps").textContent = steps;
    document.getElementById("dashSteps").textContent = steps;
    if (steps % 10 === 0) await apiFetch("/api/activity/steps", "POST", { steps });
  });
  alert("Step motion sensor enabled!");
};

document.getElementById("add500StepsBtn").onclick = async () => {
  currentSteps += 500;
  await apiFetch("/api/activity/steps", "POST", { steps: currentSteps });
  refreshAll();
};

document.getElementById("workoutForm").onsubmit = async (e) => {
  e.preventDefault();
  await apiFetch("/api/activity/workouts", "POST", {
    workout_name: document.getElementById("wName").value,
    duration_mins: parseInt(document.getElementById("wDuration").value),
    calories_burned: parseInt(document.getElementById("wCalories").value)
  });
  e.target.reset();
  refreshAll();
};

document.getElementById("calorieForm").onsubmit = async (e) => {
  e.preventDefault();
  await apiFetch("/api/activity/calories", "POST", {
    calories_consumed: parseInt(document.getElementById("calInput").value)
  });
  e.target.reset();
  refreshAll();
};

async function logWater(amount_ml) {
  await apiFetch("/api/wellness/water", "POST", { amount_ml });
  refreshAll();
}

document.getElementById("waterReminderBtn").onclick = enableWaterReminders;

document.getElementById("sleepForm").onsubmit = async (e) => {
  e.preventDefault();
  await apiFetch("/api/wellness/sleep", "POST", {
    sleep_hours: parseFloat(document.getElementById("sleepInput").value)
  });
  e.target.reset();
  refreshAll();
};

document.getElementById("habitForm").onsubmit = async (e) => {
  e.preventDefault();
  await apiFetch("/api/wellness/habits", "POST", { title: document.getElementById("habitTitle").value });
  e.target.reset();
  refreshAll();
};

async function toggleHabit(id, completed) {
  await apiFetch(`/api/wellness/habits/${id}/toggle`, "POST", { completed });
  refreshAll();
}

document.getElementById("profileForm").onsubmit = async (e) => {
  e.preventDefault();
  await apiFetch("/api/users/me", "PUT", {
    height_cm: parseFloat(document.getElementById("profHeight").value),
    weight_kg: parseFloat(document.getElementById("profWeight").value),
    fitness_goal: document.getElementById("profGoal").value,
    daily_step_target: parseInt(document.getElementById("profSteps").value),
    daily_water_target_ml: parseInt(document.getElementById("profWater").value),
    daily_calorie_target: parseInt(document.getElementById("profCalories").value)
  });
  alert("Goals saved!");
  refreshAll();
};

document.getElementById("generateAiBtn").onclick = async () => {
  const box = document.getElementById("aiPlanBox");
  box.innerHTML = "Generating your personalized plan with Gemini AI...";
  try {
    const plan = await apiFetch("/api/ai/recommend", "POST");
    box.innerHTML = `
      <div class="space-y-2">
        <div class="flex justify-between items-center">
          <h3 class="font-bold text-slate-800">${plan.workout_title} (${plan.total_duration_mins} mins • ~${plan.estimated_calories} kcal)</h3>
        </div>
        <ul class="list-disc pl-5 space-y-1 text-xs text-slate-700">
          ${plan.exercises.map((ex) => `<li><strong>${ex.name}:</strong> ${ex.sets_reps}</li>`).join("")}
        </ul>
        <p class="text-xs text-teal-700 pt-1"><strong>Hydration:</strong> ${plan.hydration_tip}</p>
        <p class="text-xs text-emerald-700"><strong>Habit Focus:</strong> ${plan.habit_focus}</p>
      </div>`;
  } catch (err) {
    box.innerHTML = `<span class="text-amber-700">${err.message}</span>`;
  }
};

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
refreshAll();