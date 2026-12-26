(() => {
  const get = (id) => document.getElementById(id);
  const login = get("traffic-login");
  const content = get("traffic-content");
  const filters = get("traffic-filters");
  const campaignForm = get("traffic-campaign-form");
  const status = get("traffic-status");
  const classifications = ["Likely Human", "Suspicious", "Likely Bot", "Unverified"];
  const paidSources = ["Facebook Ads", "Instagram Ads", "Google Ads", "Other paid traffic", "Meta Ads (placement unknown)"];
  const platformLabels = {
    spotify: "Spotify", appleMusic: "Apple Music", youtubeMusic: "YouTube Music", amazonMusic: "Amazon Music",
    audiomack: "Audiomack", tidal: "TIDAL", soundcloud: "SoundCloud", deezer: "Deezer", itunes: "iTunes", pandora: "Pandora", iHeartRadio: "iHeartRadio",
  };
  const day = (time) => new Date(time).toISOString().slice(0, 10);
  filters.elements.start.value = day(Date.now() - 29 * 86400000);
  filters.elements.end.value = day(Date.now());
  campaignForm.elements.date.value = day(Date.now());
  let loadSequence = 0;
  let currentView = "overview";
  let currentParams;
  const monthForm = get("traffic-month-form");
  const monthInput = get("traffic-month");
  monthInput.value = monthInput.max = day(Date.now()).slice(0, 7);

  function applyMonth() {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthInput.value);
    if (!match) {
      status.textContent = "Enter a month in YYYY-MM format.";
      return false;
    }
    const [, year, month] = match;
    const lastDay = new Date(`${year}-${month}-01T00:00:00Z`);
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
    filters.elements.start.value = `${year}-${month}-01`;
    filters.elements.end.value = day(lastDay);
    return true;
  }

  function options(input, pairs, all = true) {
    const selected = input.value;
    const values = all ? [["", "All"], ...pairs] : pairs;
    if (selected && !values.some(([value]) => value === selected)) values.push([selected, selected]);
    input.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
    if (selected) input.value = selected;
  }

  options(filters.elements.classification, classifications.map((name) => [name, name]));
  options(campaignForm.elements.source, paidSources.map((name) => [name, name]), false);

  async function api(path, body) {
    const response = await fetch(`/api/traffic/${path}`, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || "The analytics service could not load the report. Try again."), { status: response.status });
    return result;
  }

  function render(data) {
    for (const [key, values] of Object.entries(data.options || {})) {
      options(filters.elements[key], values.map(([value, label]) => [value, key === "platform" ? platformLabels[value] || label : label]));
    }
    get("analytics-scope").textContent = currentParams.get("dataset") === "historical"
      ? "Website activity includes page visits and actions such as link clicks. It shows the latest 7,500 stored events."
      : "Verification records cover opt-in activity. Visitor quality uses the latest matching page visit. Automatic request totals are shown separately.";
    get("analytics-scope").textContent += data.firstVisitDay
      ? ` Matching visits span ${data.firstVisitDay} to ${data.lastVisitDay} (UTC).`
      : " No page visits match this selection.";
    window.MBAAnalyticsWorkspace.render(data, currentView, currentParams, api);
    get("analytics-campaigns").hidden = currentView !== "campaigns";
    if (currentView === "campaigns") {
      void window.MBAAnalyticsWorkspace.campaigns(currentParams, api);
    }
  }

  async function load(quiet = false) {
    const id = ++loadSequence;
    if (!quiet) status.textContent = "Loading report…";
    if (get("traffic-period").value === "month" && !applyMonth()) return;
    const params = new URLSearchParams(new FormData(filters));
    if (get("traffic-period").value === "all") {
      params.set("range", "all");
      params.delete("start");
      params.delete("end");
    }
    if (currentView === "campaigns") params.set("dataset", "verification");
    const dashboardParams = new URLSearchParams(params);
    if (currentView === "visitors") dashboardParams.set("type", "visit");
    try {
      const data = await api(`admin/dashboard?${dashboardParams}`);
      if (id !== loadSequence) return;
      login.hidden = true;
      content.hidden = false;
      get("analytics-nav").hidden = false;
      currentParams = params;
      const exportParams = new URLSearchParams(params);
      if (currentView === "streaming") exportParams.set("stream", "true");
      if (currentView === "campaigns") exportParams.set("campaignReport", "true");
      const activityExport = get("traffic-export");
      activityExport.href = `/api/traffic/admin/dashboard-export?${exportParams}`;
      activityExport.textContent = currentView === "campaigns" ? "Download campaigns CSV" :
        currentView === "streaming" ? "Download streaming CSV" : "Download activity CSV";
      const visitsExport = get("traffic-export-visits");
      visitsExport.hidden = currentView === "campaigns";
      const visitParams = new URLSearchParams(params);
      visitParams.set("type", "visit");
      visitsExport.href = `/api/traffic/admin/dashboard-export?${visitParams}`;
      status.textContent = "";
      render(data);
    } catch (error) {
      if (id !== loadSequence) return;
      if (error.status === 401) {
        content.hidden = true;
        get("analytics-nav").hidden = true;
        login.hidden = false;
        status.textContent = quiet ? "" : "Sign in to view the report.";
      } else status.textContent = error.message;
    }
  }

  login.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = login.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = "Signing in…";
    try {
      await api("login", { password: login.elements.password.value });
      login.reset();
      await load();
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  });
  get("traffic-logout").addEventListener("click", async () => {
    try {
      await api("admin/logout", {});
      ++loadSequence;
      content.hidden = true;
      get("analytics-nav").hidden = true;
      login.hidden = false;
      status.textContent = "Signed out.";
    } catch (error) { status.textContent = error.message; }
  });
  filters.addEventListener("submit", (event) => { event.preventDefault(); void load(); });
  get("traffic-dataset").addEventListener("change", () => {
    for (const key of ["country", "source", "campaign", "artistId", "releaseId", "platform", "classification"]) filters.elements[key].value = "";
    void load();
  });
  get("traffic-period").addEventListener("change", (event) => {
    monthForm.hidden = event.target.value !== "month";
    if (event.target.value === "month") {
      monthInput.focus();
      void load();
      return;
    }
    if (event.target.value === "all") {
      void load();
      return;
    }
    if (event.target.value === "custom") {
      document.querySelector(".analytics-filters").open = true;
      filters.elements.start.focus();
      return;
    }
    filters.elements.start.value = day(Date.now() - (Number(event.target.value) - 1) * 86400000);
    filters.elements.end.value = day(Date.now());
    void load();
  });
  monthForm.addEventListener("submit", (event) => { event.preventDefault(); void load(); });
  for (const key of ["start", "end"]) filters.elements[key].addEventListener("change", () => {
    get("traffic-period").value = "custom";
    monthForm.hidden = true;
  });
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      currentView = button.dataset.view;
      document.querySelectorAll("[data-view]").forEach((item) => item.removeAttribute("aria-current"));
      button.setAttribute("aria-current", "page");
      if (!content.hidden) void load();
    });
  });

  async function save(rows) {
    const result = await api("admin/campaigns", { rows });
    await load();
    if (!status.textContent) status.textContent = `Saved ${result.saved} campaign row(s).`;
  }

  campaignForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const row = Object.fromEntries(new FormData(campaignForm));
    row.countries = row.countries.split(",").map((value) => value.trim()).filter(Boolean);
    for (const key of ["spend", "impressions", "reportedClicks", "reportedVisits"]) row[key] = Number(row[key]);
    try { await save([row]); } catch (error) { status.textContent = error.message; }
  });
  get("traffic-import").addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = event.currentTarget.elements.file.files[0];
    try {
      if (!file || file.size > 120000) throw new Error("Choose a JSON file under 120 KB.");
      const rows = JSON.parse(await file.text());
      await save(rows);
    } catch (error) { status.textContent = error.message; }
  });

  void load(true);
})();
