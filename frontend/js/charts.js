let stepsChartInstance = null;
let waterChartInstance = null;

async function loadCharts(days = 7) {
  const stepsCanvas = document.getElementById("stepsChart");
  const waterCanvas = document.getElementById("waterChart");
  if (!stepsCanvas || !waterCanvas || typeof Chart === "undefined") return;

  try {
    const summary = await apiFetch(`/api/wellness/summary?days=${days}`);
    const actRows = summary.activity_history || [];
    const healthRows = summary.health_history || [];

    // Build continuous 7-day date labels
    const labels = [];
    const stepMap = {};
    const waterMap = {};

    actRows.forEach((r) => {
      if (r.log_date) stepMap[String(r.log_date).slice(0, 10)] = Number(r.steps) || 0;
    });
    healthRows.forEach((r) => {
      if (r.log_date) waterMap[String(r.log_date).slice(0, 10)] = Number(r.water_ml) || 0;
    });

    const stepValues = [];
    const waterValues = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().slice(0, 10);
      labels.push(d.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
      stepValues.push(stepMap[iso] ?? 0);
      waterValues.push(waterMap[iso] ?? 0);
    }

    if (stepsChartInstance) stepsChartInstance.destroy();
    stepsChartInstance = new Chart(stepsCanvas, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Steps",
            data: stepValues,
            backgroundColor: "#20D6C7",
            borderRadius: 8,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, grid: { color: "#F3F7F8" } },
          x: { grid: { display: false } },
        },
      },
    });

    if (waterChartInstance) waterChartInstance.destroy();
    waterChartInstance = new Chart(waterCanvas, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Water (ml)",
            data: waterValues,
            backgroundColor: "#344E41",
            borderRadius: 8,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: { legend: { display: false } },
        scales: {
          y: { beginAtZero: true, grid: { color: "#F3F7F8" } },
          x: { grid: { display: false } },
        },
      },
    });
  } catch (err) {
    console.warn("Analytics chart load skipped:", err.message);
  }
}
window.loadCharts = loadCharts;