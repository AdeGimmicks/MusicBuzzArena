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
  filters.elements.start.value = day(Date.now() - 6 * 86400000);
  filters.elements.end.value = day(Date.now());
  campaignForm.elements.date.value = day(Date.now());
  let loadSequence = 0;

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
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
    return result;
  }

  function element(tag, text, parent) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (parent) parent.append(node);
    return node;
  }

  function table(container, columns, rows) {
    container.replaceChildren();
    if (!rows.length) return element("p", "No matching records.", container);
    const table = element("table", undefined, container);
    const header = table.createTHead().insertRow();
    columns.forEach(([label]) => { element("th", label, header).scope = "col"; });
    const body = table.createTBody();
    for (const record of rows) {
      const row = body.insertRow();
      for (const [, value] of columns) row.insertCell().textContent = (typeof value === "function" ? value(record) : record[value]) ?? "—";
    }
  }

  function chart(container, name, values) {
    const section = element("section", undefined, container);
    element("h3", name, section);
    if (!values.length) return element("p", "No matching activity.", section);
    const max = Math.max(...values.map(([, count]) => count), 1);
    for (const [label, count] of values.slice(0, name === "Activity by UTC day" ? 93 : 12)) {
      const row = element("div", undefined, section);
      const title = element("span", `${label} · ${count.toLocaleString()}`, row);
      const bar = element("meter", undefined, row);
      bar.min = 0;
      bar.max = max;
      bar.value = count;
      bar.setAttribute("aria-label", title.textContent);
    }
  }

  const number = (value) => value == null ? "—" : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const pct = (value) => value == null ? "—" : `${number(value)}%`;
  const money = (row, key) => row[key] == null ? "—" : `${row.currency} ${row[key].toFixed(2)}`;

  function render(data) {
    for (const [key, values] of Object.entries(data.options)) {
      options(filters.elements[key], values.map(([value, label]) => [value, key === "platform" ? platformLabels[value] || label : label]));
    }
    const s = data.summary;
    const summary = get("traffic-summary");
    summary.replaceChildren();
    const metrics = [
      ["Page visits", number(s.visits)], ["Unique visitors", number(s.uniqueVisitors)], ["Sessions", number(s.sessions)],
      ...classifications.map((name) => [name, number(s.classifications[name])]),
      ["Estimated likely-bot share", pct(s.botPercentage)], ["Outbound clicks observed", number(s.outboundClicks)],
      ["Server-issued redirects", number(s.redirects)], ["Verified outbound clicks", number(s.verifiedRedirects)],
      ["Suspicious or likely-bot outbound clicks", number(s.suspiciousRedirects)],
      ["Average measured active session time", s.averageActiveSeconds === null ? "—" : `${number(s.averageActiveSeconds)} s`],
    ];
    for (const [label, value] of metrics) {
      const card = element("div", undefined, summary);
      element("dt", label, card);
      element("dd", value, card);
    }
    const charts = get("traffic-charts");
    charts.replaceChildren();
    chart(charts, "Activity by UTC day", [...data.breakdowns.daily].sort((a, b) => a[0].localeCompare(b[0])));
    chart(charts, "Activity by country", data.breakdowns.countries);
    chart(charts, "Activity by traffic source", data.breakdowns.sources);
    chart(charts, "Activity by network", data.breakdowns.networks);
    chart(charts, "Outbound activity by streaming platform", data.breakdowns.platforms.map(([value, count]) => [platformLabels[value] || value, count]));
    chart(charts, "Classification reasons", data.breakdowns.reasons);
    get("traffic-coverage").hidden = !data.coverage;
    if (data.coverage) {
      const total = data.coverage.reduce((sum, row) => sum + row.requests, 0);
      get("traffic-coverage-total").textContent = `${number(total)} page requests`;
      table(get("traffic-coverage-table"), [
        ["Source", (row) => row._id.source], ["Country", (row) => row._id.country],
        ["Page requests", "requests"], ["Opted in at request", "optedIn"], ["Automation-like user agent", "automationUa"],
      ], data.coverage);
    }

    table(get("traffic-events"), [
      ["Date/time (UTC)", "at"], ["Activity", "kind"], ["Page", "pathname"], ["Source", "source"], ["Campaign", "campaign"],
      ["Country", "country"], ["Region", "region"], ["City", "city"], ["Network", "network"], ["Provider", "provider"],
      ["ASN", "asn"], ["Artist", "artist"], ["Song", "song"],
      ["Platform", (row) => platformLabels[row.platform] || row.platform], ["Time before click (s)", "secondsBeforeClick"],
      ["Turnstile", (row) => [row.verification, row.verificationReason].filter(Boolean).join(" · ")],
      ["Classification", "classification"], ["Risk", "score"], ["Reasons", "reasons"],
      ["Browser click", (row) => row.browserClick ? "Yes" : "—"], ["Server redirect", (row) => row.redirectIssued ? "Yes" : "—"],
      ["Repeat", (row) => row.repeat === undefined ? "—" : row.repeat ? "Yes" : "No"],
      ["Visitor", "visitorId"], ["Session", "sessionId"],
    ], data.rows);
    table(get("traffic-campaigns"), [
      ["Date", "date"], ["Source", "source"], ["Campaign", "campaign"], ["Spend", (row) => money(row, "spend")],
      ["Impressions", "impressions"], ["Reported clicks", "reportedClicks"], ["Reported landing visits", "reportedVisits"],
      ["Recorded landing visits", "visits"], ["Unique landing visitors", "visitors"], ["Likely human", "humans"], ["Verified outbound", "verified"],
      ["Cost / visitor", (row) => money(row, "costPerVisitor")], ["Cost / likely human", (row) => money(row, "costPerHuman")],
      ["Cost / verified outbound", (row) => money(row, "costPerVerified")], ["Suspicious share", (row) => pct(row.suspiciousPercentage)],
      ["Reported clicks minus recorded visits", "difference"], ["Outside target countries", "outside"], ["Unknown country", "unknownCountry"],
    ], data.campaigns);
    if (data.campaignsTruncated) status.textContent = "Campaign table shows 500 rows. Filter by campaign or choose a shorter range.";
  }

  async function load(quiet = false) {
    const id = ++loadSequence;
    if (!quiet) status.textContent = "Loading report…";
    const params = new URLSearchParams(new FormData(filters));
    try {
      const data = await api(`admin/report?${params}`);
      if (id !== loadSequence) return;
      login.hidden = true;
      content.hidden = false;
      get("traffic-export").href = `/api/traffic/admin/export?${params}`;
      status.textContent = "";
      render(data);
    } catch (error) {
      if (id !== loadSequence) return;
      if (error.status === 401) {
        content.hidden = true;
        login.hidden = false;
        status.textContent = quiet ? "" : "Sign in to view the report.";
      } else status.textContent = error.message;
    }
  }

  login.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("login", { password: login.elements.password.value });
      login.reset();
      await load();
    } catch (error) { status.textContent = error.message; }
  });
  get("traffic-logout").addEventListener("click", async () => {
    try {
      await api("admin/logout", {});
      ++loadSequence;
      content.hidden = true;
      login.hidden = false;
      status.textContent = "Signed out.";
    } catch (error) { status.textContent = error.message; }
  });
  filters.addEventListener("submit", (event) => { event.preventDefault(); void load(); });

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
