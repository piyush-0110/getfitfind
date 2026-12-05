let stepsChartInstance = null;
let waterChartInstance = null;

async function loadCharts(days = 7) {
  const summary = await apiFetch(`/api/wellness/summary?days=${days}`);
  const stepLabels = summary.activity_history.map((d) => d.log_date);
  const stepValues = summary.activity_history.map((d) => d.steps);

  const waterLabels = summary.health_history.map((d) => d.log_date);
  const waterValues = summary.health_history.map((d) => d.water_ml);

  if (stepsChartInstance) stepsChartInstance.destroy();
  stepsChartInstance = new Chart(document.getElementById("stepsChart"), {
    type: "bar",
    data: {
      labels: stepLabels,
      datasets: [{ label: "Steps", data: stepValues, backgroundColor: "#10B981", borderRadius: 6 }]
    }
  });

  if (waterChartInstance) waterChartInstance.destroy();
  waterChartInstance = new Chart(document.getElementById("waterChart"), {
    type: "line",
    data: {
      labels: waterLabels,
      datasets: [{ label: "Water (ml)", data: waterValues, borderColor: "#0D9488", backgroundColor: "rgba(13,148,136,0.1)", fill: true, tension: 0.3 }]
    }
  });
}