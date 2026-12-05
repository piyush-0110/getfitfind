const API_BASE_URL = "https://getfitfind.onrender.com";

async function apiFetch(endpoint, method = "GET", body = null, auth = true) {
  const headers = { "Content-Type": "application/json" };
  if (auth) {
    const token = localStorage.getItem("gff_token");
    if (!token) {
      window.location.href = "index.html";
      return;
    }
    headers["Authorization"] = `Bearer ${token}`;
  }

  const options = { method, headers };
  if (body) options.body = JSON.stringify(body);

  const response = await fetch(`${API_BASE_URL}${endpoint}`, options);
  const data = await response.json();

  if (!response.ok) {
    if (response.status === 401 && auth) {
      localStorage.removeItem("gff_token");
      window.location.href = "index.html";
    }
    throw new Error(data.detail || "Request failed");
  }
  return data;
}