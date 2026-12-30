(() => {
  const get = (id) => document.getElementById(id);
  const fmt = (number) => number == null ? "N/A" : Number(number).toLocaleString();
  const quality = ["Likely Human", "Suspicious", "Likely Bot", "Unverified"];
  const colors = ["#238150", "#a56609", "#b03349", "#70717b"];
  const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
  let scope;
  let fetchReport;
  let detail;
  let detailStack = [];
  let requestNumber = 0;
  let showInactive = false;
  const collapsedPanels = new Set();
  let platformSort = { key: "external", descending: true };

  function node(tag, value, parent) {
    const el = document.createElement(tag);
    if (value != null) el.textContent = value;
    if (parent) parent.append(el);
    return el;
  }

  function action(label, callback, parent, className = "analytics-link") {
    const button = node("button", label, parent);
    button.type = "button";
    button.className = className;
    button.addEventListener("click", callback);
    return button;
  }

  function table(parent, columns, records, detailFields = [], mobileCards = false) {
    const frame = node("div", null, parent);
    const recordTable = mobileCards || columns.some(({ key }) => key === "at");
    frame.className = recordTable ? "traffic-table traffic-record-table" : "traffic-table";
    if (!records.length) {
      node("p", "No matching records.", frame).className = "analytics-muted";
      return;
    }
    const grid = node("table", null, frame);
    const header = grid.createTHead().insertRow();
    for (const column of columns) {
      const th = node("th", null, header);
      th.scope = "col";
      if (column.sort) action(column.label, column.sort, th);
      else th.textContent = column.label;
    }
    const body = grid.createTBody();
    for (const row of records) {
      const tr = body.insertRow();
      for (const column of columns) {
        const cell = tr.insertCell();
        cell.className = column.key ? `traffic-cell-${column.key}` : "";
        if (recordTable) node("span", column.label, cell).className = "traffic-mobile-label";
        const value = column.format ? column.format(row) : row[column.key];
        if (value != null && value !== "" && column.click) action(value, () => column.click(row), cell);
        else {
          const display = node("span", value == null || value === "" ? "—" : String(value), cell);
          if (column.key === "country" && row.city) node("small", row.city, display).className = "traffic-visit-city";
        }
      }
      if (detailFields.length) {
        const cell = tr.insertCell();
        const details = node("details", null, cell);
        details.className = "traffic-record-details";
        node("summary", "Details", details);
        const fields = node("dl", null, details);
        for (const [label, key] of detailFields) {
          const value = row[key];
          if (value == null || value === "") continue;
          const item = node("div", null, fields);
          node("dt", label, item);
          node("dd", String(value), item);
        }
      }
    }
    if (detailFields.length) node("th", "Record details", header).scope = "col";
  }

  function panel(parent, title, note) {
    const box = node("details", null, parent);
    box.className = "analytics-panel analytics-disclosure";
    box.open = !collapsedPanels.has(title);
    const heading = node("summary", null, box);
    node("h2", title, heading);
    box.addEventListener("toggle", () => {
      if (box.open) collapsedPanels.delete(title);
      else collapsedPanels.add(title);
    });
    const body = node("div", null, box);
    if (note) node("p", note, body).className = "analytics-muted";
    return body;
  }

  function open(title, criteria = {}, options = {}) {
    const dialog = get("analytics-detail");
    if (!dialog.open) detailStack = [];
    else if (detail) detailStack.push(detail);
    const params = new URLSearchParams(scope);
    if (options.history) {
      const dataset = (dialog.open && detail?.params.get("dataset")) || params.get("dataset");
      for (const key of [...params.keys()]) params.delete(key);
      params.set("dataset", dataset);
      params.set("history", "true");
    }
    for (const [key, value] of Object.entries(criteria)) params.set(key, value);
    params.set("records", "true");
    detail = { title, params };
    if (!dialog.open) dialog.showModal();
    void refreshDetail();
  }

  const visibleFields = [
    ["Time (UTC)", "at"], ["Activity", "activity"], ["Visitor ID", "visitorId"], ["Session ID", "sessionId"],
    ["IP (masked)", "maskedIp"], ["Country", "country"], ["Region", "region"], ["City", "city"], ["ISP / network operator", "provider"], ["Network reference", "networkRef"],
    ["ASN", "asn"], ["Network", "network"], ["Device", "device"], ["Browser", "browser"], ["Traffic source", "source"],
    ["Campaign", "campaign"], ["Artist", "artist"], ["Song", "song"], ["Platform", "platform"], ["Page", "pathname"],
    ["Operating system", "operatingSystem"], ["Visitor status", "visitorType"], ["Traffic type", "trafficType"],
    ["Referrer domain", "referrer"], ["Originally recorded source", "recordedSource"], ["Visitor evidence", "visitorEvidence"], ["Visitor name", "visitorName"], ["Device family", "deviceFamily"], ["First-touch source", "firstTouchSource"], ["First-touch campaign", "firstTouchCampaign"],
    ["Landing page", "landingPage"], ["Last page seen", "exitPage"], ["Store Manager activity", "internal"],
    ...["source", "medium", "campaign", "id", "content", "term", "source_platform", "creative_format", "marketing_tactic"]
      .map((key) => [`UTM ${key.replaceAll("_", " ")}`, `utm_${key}`]),
    ["Ad click signals", "clickSignals"], ["Session span (s)", "sessionSeconds"], ["Measured page activity (s)", "activeSeconds"], ["Listened (s)", "listeningSeconds"],
    ["Verification", "verification"], ["Verification detail", "verificationReason"], ["Risk", "score"],
    ["Visitor quality", "classification"], ["Reasons", "reasons"],
  ];

  const summaryKeys = ["at", "activity", "artist", "country", "source", "visitorEvidence", "pathname"];
  const summaryFields = summaryKeys.map((key) => visibleFields.find((field) => field[1] === key));
  const extraFields = visibleFields.filter(([, key]) => !summaryKeys.includes(key));

  const countryNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });
  const activityFields = [...summaryFields, ["Visitor ID", "visitorId"]];
  const visitDetails = visibleFields.filter(([, key]) => ["region", "city", "provider", "deviceFamily", "trafficType", "campaign", "referrer", "recordedSource"].includes(key));

  function columns(fields, sortable = false) {
    return fields.map(([label, key]) => ({
      label, key,
      format: key === "at" ? (row) => row.at.replace("T", " ").slice(0, 19) :
        key === "country" ? (row) => /^[A-Z]{2}$/.test(row.country || "") ? countryNames.of(row.country) : row.country : undefined,
      click: key === "visitorId" ? (row) => open(`Visitor ${row.visitorId}`, { visitorId: row.visitorId }, { history: true }) : undefined,
      sort: sortable ? () => {
        const ascending = detail.params.get("sort") === key && detail.params.get("direction") !== "asc";
        sortDetail(key, ascending ? "asc" : "desc");
      } : undefined,
    }));
  }

  const sortField = get("detail-sort");
  const sortDirection = get("detail-direction");
  sortField.replaceChildren(...visibleFields.map(([label, key]) => new Option(label, key)));
  function sortDetail(key, direction) {
    detail.params.set("sort", key);
    detail.params.set("direction", direction);
    detail.params.set("page", "1");
    void refreshDetail();
  }
  for (const input of [sortField, sortDirection]) {
    input.addEventListener("change", () => sortDetail(sortField.value, sortDirection.value));
  }

  async function refreshDetail() {
    const version = ++requestNumber;
    const { title, params } = detail;
    get("detail-title").textContent = title;
    get("detail-context").textContent = params.get("history") === "true" ? "All retained activity for this visitor in the selected dataset." :
      params.get("range") === "all" ? "All retained dates · UTC" :
        [params.get("start"), params.get("end")].filter(Boolean).join(" through ") + " · UTC";
    if (params.get("month")) get("detail-context").textContent += ` · ${monthLabel.format(new Date(params.get("month") + "-01"))}`;
    get("detail-back").hidden = detailStack.length === 0;
    sortField.value = params.get("sort") || "at";
    sortDirection.value = params.get("direction") || "desc";
    get("detail-filters").elements.q.value = params.get("q") || "";
    get("detail-export").href = `/api/traffic/admin/dashboard-export?${params}`;
    get("detail-status").textContent = "Loading records…";
    get("detail-page").textContent = "";
    get("detail-prev").disabled = get("detail-next").disabled = true;
    get("detail-table").replaceChildren();
    try {
      const data = await fetchReport(`admin/dashboard?${params}`);
      if (version !== requestNumber) return;
      get("detail-status").textContent = `${fmt(data.total)} matching records`;
      get("detail-page").textContent = `Page ${data.page} of ${data.pages}`;
      get("detail-prev").disabled = data.page <= 1;
      get("detail-next").disabled = data.page >= data.pages;
      detail.params.set("page", data.page);
      const fields = params.has("visitorId") ? summaryFields : [...summaryFields, ["Visitor ID", "visitorId"]];
      const historical = params.get("dataset") === "historical";
      table(get("detail-table"), columns(fields.filter(([, key]) => !historical || key !== "classification"), true), data.rows,
        extraFields.filter(([, key]) => params.has("visitorId") || key !== "visitorId"));
    } catch (error) {
      if (version === requestNumber) get("detail-status").textContent = error.message;
    }
  }

  get("detail-filters").addEventListener("submit", (event) => {
    event.preventDefault();
    detail.params.set("q", event.currentTarget.elements.q.value);
    detail.params.set("page", "1");
    void refreshDetail();
  });
  get("detail-back").addEventListener("click", () => { detail = detailStack.pop(); void refreshDetail(); });
  for (const [id, offset] of [["detail-prev", -1], ["detail-next", 1]]) get(id).addEventListener("click", () => {
    detail.params.set("page", Number(detail.params.get("page")) + offset);
    void refreshDetail();
  });
  get("analytics-detail").addEventListener("close", () => { requestNumber++; detailStack = []; });

  function svg(tag, props, parent) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(props)) element.setAttribute(key, value);
    parent.append(element);
    return element;
  }

  function svgAction(element, label, fn) {
    element.setAttribute("role", "button");
    element.setAttribute("tabindex", "0");
    element.setAttribute("aria-label", label);
    element.addEventListener("click", fn);
    element.addEventListener("keydown", (event) => {
      if (["Enter", " "].includes(event.key)) { event.preventDefault(); fn(); }
    });
  }

  function donut(parent, data) {
    const box = panel(parent, "Visitor Quality");
    const qualityChart = node("div", null, box);
    qualityChart.className = "quality-chart";
    const art = svg("svg", { viewBox: "0 0 160 160", role: "group", "aria-label": "Visitor quality breakdown" }, qualityChart);
    const radius = 57;
    const circumference = 2 * Math.PI * radius;
    svg("circle", { cx: 80, cy: 80, r: radius, fill: "none", stroke: "#e7dfce", "stroke-width": 25 }, art);
    const middle = svg("text", { x: 80, y: 85, "text-anchor": "middle", fill: "#17171a", "font-size": 20 }, art);
    const classified = scope.get("dataset") !== "historical";
    middle.textContent = classified && data.visitors ? `${Math.round(100 * data.levels[quality[0]] / data.visitors)}%` : "N/A";
    svg("text", { x: 80, y: 103, "text-anchor": "middle", fill: "#59554d", "font-size": 11 }, art).textContent = "Likely human";
    const legend = node("div", null, qualityChart);
    let offset = 0;
    quality.forEach((level, index) => {
      const count = data.levels[level];
      const length = data.visitors ? count / data.visitors * circumference : 0;
      const drill = () => open(level, { detail: "quality", quality: level });
      if (length) svgAction(svg("circle", { cx: 80, cy: 80, r: radius, fill: "none", stroke: colors[index], "stroke-width": 25,
        "stroke-dasharray": `${length} ${circumference - length}`, "stroke-dashoffset": -offset,
        transform: "rotate(-90 80 80)", "pointer-events": "visiblePainted" }, art), `${level}, ${fmt(count)}`, drill);
      offset += length;
      if (!classified && level !== "Unverified") node("p", `●  ${level}   N/A`, legend).className = "analytics-muted";
      else {
        const line = action(`●  ${level}   ${fmt(count)}`, drill, legend, `analytics-link quality-${index}`);
        line.setAttribute("aria-label", `${fmt(count)} ${level} visitor records`);
      }
    });
  }

  function trend(parent, data, acquisition = false) {
    const box = panel(parent, "Visits Over Time");
    if (!data.length) { node("p", "No matching page visits.", box); return; }
    const days = [...data].sort((a, b) => a.value.localeCompare(b.value));
    const art = svg("svg", { viewBox: "0 0 640 196", class: "trend-svg", role: "group", "aria-label": "Daily page visits" }, box);
    const max = Math.max(...days.map((day) => day.count), 1);
    const firstDay = Date.parse(days[0].value);
    const span = Math.max(Date.parse(days.at(-1).value) - firstDay, 1);
    const x = (i) => 45 + (Date.parse(days[i].value) - firstDay) * 565 / span;
    const y = (n) => 165 - n * 142 / max;
    for (const f of [0, .25, .5, .75, 1]) {
      svg("line", { x1: 45, x2: 610, y1: y(max * f), y2: y(max * f), stroke: "#e4ddd0" }, art);
      svg("text", { x: 39, y: y(max * f) + 3, "text-anchor": "end", fill: "#59554d", "font-size": 10 }, art).textContent = Math.round(max * f);
    }
    const series = [["count", "#8a5b00"]];
    if (acquisition) series.push(["paid", "#7245ba"], ["organic", "#238150"]);
    else if (scope.get("dataset") !== "historical") series.push(["humans", "#238150"]);
    const seriesLabels = { count: "All visits", paid: "Paid visits", organic: "Organic visits", humans: "Likely human visits" };
    for (const [key, color] of series) {
      const points = days.map((day, index) => `${x(index)},${y(day[key])}`);
      if (key === "count" && days.length > 1) svg("polygon", { points: `45,165 ${points.join(" ")} 610,165`, fill: "#e8b315", opacity: ".26" }, art);
      svg("polyline", { points: points.join(" "), fill: "none", stroke: color, "stroke-width": 2.5 }, art);
      days.forEach((day, index) => {
        const description = seriesLabels[key];
        const dot = svg("circle", { cx: x(index), cy: y(day[key]), r: 4, fill: color }, art);
        svg("title", {}, dot).textContent = `${day.value} · ${fmt(day[key])} ${description}`;
        svgAction(dot, `${day.value}, ${day[key]} ${description}`, () => open(`${day.value} · ${description}`, {
          type: "visit", day: day.value, ...(key === "humans" ? { classification: "Likely Human" } : {}),
          ...(key === "paid" || key === "organic" ? { trafficType: key === "paid" ? "Paid" : "Organic" } : {}),
        }));
      });
    }
    const notes = node("div", null, box);
    notes.className = "chart-notes";
    node("span", `${days[0].value} – ${days.at(-1).value} UTC`, notes);
    for (const [key, color] of series) {
      const label = node("span", null, notes);
      node("span", "● ", label).style.color = color;
      label.append(seriesLabels[key]);
    }
  }

  function breakdown(parent, label, key, records) {
    const box = panel(parent, label);
    const drill = (row) => open(`${row.value} visits`, { [key]: row.value, type: "visit" });
    table(box, [
      { label: { source: "Source", country: "Country", region: "Region", city: "City", trafficType: "Traffic type" }[key], key: "value",
        format: key === "country" ? (row) => /^[A-Z]{2}$/.test(row.value) ? countryNames.of(row.value) : row.value : undefined, click: drill },
      { label: "Visits", format: (row) => fmt(row.count), click: drill },
      { label: "Likely human", format: (row) => scope.get("dataset") === "historical" ? null : fmt(row.humans), click: (row) => open(`${row.value} likely human visits`, { [key]: row.value, type: "visit", classification: "Likely Human" }) },
    ], records);
  }

  function streaming(parent, report, compact = false) {
    const box = panel(parent, compact ? "Streaming Link Activity" : "Streaming Platform Activity",
      compact ? undefined : "External clicks and on-site playback are counted from captured events. Third-party playback may be unmeasured.");
    const label = node("label", null, box);
    label.className = "analytics-toggle";
    const input = node("input", null, label);
    input.type = "checkbox";
    input.checked = showInactive;
    label.append(" Show inactive platforms");
    const host = node("div", null, box);
    const draw = () => {
      host.replaceChildren();
      const list = report.platforms.filter((row) => showInactive || row.activity > 0);
      list.sort((a, b) => {
        const key = platformSort.key;
        const compare = key === "name" ? a.name.localeCompare(b.name) : a[key] - b[key];
        return compare * (platformSort.descending ? -1 : 1) || a.name.localeCompare(b.name);
      });
      const sort = (key) => () => {
        platformSort = { key, descending: key === platformSort.key ? !platformSort.descending : key !== "name" };
        draw();
      };
      const definitions = [["external", "External"], ["unique", "Unique clickers"], ["embed", "Embed opens"], ["play", "Starts"],
        ["complete", "Completions"], ["pause", "Pauses"], ["resume", "Resumes"], ["progress", "Progress records"], ["legacy-link", "Earlier links"]];
      table(host, [
        { label: "Platform", key: "name", sort: sort("name"), click: (row) => open(row.name, { platform: row.platform, stream: "true" }) },
        ...definitions.filter(([key]) => !compact || ["external", "unique", "play"].includes(key)).map(([key, title]) => ({
          label: title, sort: sort(key), format: (row) => fmt(row[key]),
          click: (row) => open(`${row.name} · ${title}`, { platform: row.platform,
            ...(key === "unique" ? { detail: "platformVisitors", type: "external" } : { type: key }) }),
        })),
      ], list);
    };
    input.addEventListener("change", () => { showInactive = input.checked; draw(); });
    draw();
  }

  function funnel(parent, data) {
    const box = panel(parent, "Listening Page Conversion", "Sessions with a listening-page visit in this date range. A platform filter limits the actions counted.");
    const total = data.listen;
    for (const [key, label] of [["listen", "Visited listening page"], ["external", "Then clicked a platform"], ["noExternal", "No external platform click"], ["play", "Then started embedded playback"]]) {
      const count = data[key];
      const percentage = total > 0 ? Math.round(100 * count / total) : null;
      const item = node("div", null, box);
      const measured = key !== "play" || count > 0;
      if (!measured) node("p", `${label} · N/A`, item);
      else action(`${label} · ${fmt(count)}${percentage == null ? "" : ` (${percentage}%)`}`, () => open(label, { funnel: key }), item);
      if (measured) {
        const meter = node("meter", null, item);
        meter.max = total || 1;
        meter.value = count;
        meter.setAttribute("aria-label", label);
      }
    }
  }

  function recent(parent, report, standalone = false) {
    const title = "Recent visitor activity";
    const box = standalone ? node("section", null, parent) : panel(parent, title);
    if (standalone) {
      box.className = "analytics-panel";
      node("h2", title, box);
    }
    action("Browse all records", () => open("Visitor activity"), box, "analytics-button");
    table(box, columns(activityFields),
      report.rows.slice(0, standalone ? 20 : 8), visitDetails);
  }

  function visitHistory(parent, report) {
    const summaries = node("div", null, parent);
    summaries.className = "analytics-layout lower";
    const verification = scope.get("dataset") === "verification";
    if (verification) {
      const qualityPanel = panel(summaries, "Visitor quality", "Unverified means there was insufficient evidence to assess the visit. Store Manager activity and automated visits can be viewed under the Audience filter.");
      table(qualityPanel, [
        { label: "Quality", key: "label", click: (row) => open(row.label + " visits", { type: "visit", classification: row.label }) },
        { label: "Visits", format: (row) => fmt(row.count) },
      ], Object.entries(report.visitQuality || {}).map(([label, count]) => ({ label, count })));
    } else {
      const sourcePanel = panel(summaries, "Where visitors came from", "Source unavailable means the visit had no identifiable referrer or campaign tag.");
      table(sourcePanel, [
        { label: "Traffic source", key: "value",
          click: (row) => open("Page visits by source", { type: "visit", source: row.value }) },
        { label: "Visits", format: (row) => fmt(row.count) },
      ], report.sources || []);
    }

    const ads = panel(summaries, "Visits from ads", "Based on ad click IDs or campaign tags. Ad links without these signals may appear under another source.");
    const sources = report.paidSources || [];
    if (sources.length) action("Browse all ad visits", () => open("Visits from ads", { type: "visit", paid: "true" }), ads, "analytics-button");
    table(ads, [
      { label: "Ad platform", key: "value", click: (row) => open(row.value + " visits", { type: "visit", source: row.value, paid: "true" }) },
      { label: "Visits", format: (row) => fmt(row.count) },
    ], sources);
    const list = panel(parent, "Page visits", "A visit is a recorded page view. Choose a visitor ID to see that browser’s recorded activity.");
    action(`Browse all ${fmt(report.summary.visits)} matching visits`, () => open("Page visits", { type: "visit" }), list, "analytics-button");
    table(list, columns(activityFields), report.rows.slice(0, 12), visitDetails);

    const months = panel(parent, "Visits by month", "Choose a month to browse or download its matching visits.");
    table(months, [
      { label: "Month (UTC)", format: (row) => monthLabel.format(new Date(row.value + "-01")),
        click: (row) => open("Page visits", { type: "visit", month: row.value }) },
      { label: "Visits", format: (row) => fmt(row.count) },
    ], report.months || []);
  }

  function activitySummary(parent, counts) {
    const box = panel(parent, "Recorded Activity", "Choose an activity to see the matching records.");
    const actions = [
      ["visit", "Page visits"], ["external", "External link clicks"], ["embed", "Embedded player opens"],
      ["download_delivered", "Download deliveries"], ["download_click", "Download button clicks"],
      ["play", "Playback starts"], ["pause", "Playback pauses"], ["resume", "Playback resumes"],
      ["progress", "Playback progress records"], ["complete", "Playback completions"], ["legacy-link", "Earlier link records"],
    ];
    const labels = new Map(actions);
    const recorded = Object.entries(counts || {}).map(([type, count]) => ({
      type, label: labels.get(type) || type.replaceAll("_", " "), count,
    }));
    table(box, [
      { label: "Activity", key: "label", click: (row) => open(row.label, { type: row.type }) },
      { label: "Events", format: (row) => fmt(row.count), click: (row) => open(row.label, { type: row.type }) },
    ], recorded);
  }

  function requestTotals(parent, params, api) {
    const box = panel(parent, "Automatic Page Requests",
      "Request counts are diagnostic totals and may include automated requests. They can overlap with recorded visits.");
    const status = node("p", "Loading request totals…", box);
    const query = new URLSearchParams(params);
    for (const key of [...query.keys()]) {
      if (!["start", "end", "range", "source", "country"].includes(key)) query.delete(key);
    }
    query.set("dataset", "verification");
    query.set("coverage", "true");
    api(`admin/dashboard?${query}`).then(({ available, coverage: records }) => {
      if (!status.isConnected) return;
      if (!available || !records.length) {
        status.textContent = available ? "No matching automatic requests." : "Automatic request reporting is disabled.";
        return;
      }
      status.textContent = `${fmt(records.reduce((total, row) => total + row.requests, 0))} requests · ${records.at(-1).day} through ${records[0].day} (UTC)`;
      node("a", "↓ Export daily request counts", box).href = `/api/traffic/admin/dashboard-export?${query}`;
    }).catch(() => { if (status.isConnected) status.textContent = "Automatic request totals are temporarily unavailable."; });
  }

  function coverage(parent, records) {
    const box = panel(parent, "Automatic Page Requests", "Daily aggregates include requests without opt-in. Each row is a stored counter, with no individual visitor history.");
    const columns = ["day", "source", "country", "requests", "optedIn", "automationUa"].map((key) => ({ key,
      label: { day: "UTC day", source: "Source", country: "Country", requests: "Requests", optedIn: "Opted in", automationUa: "Automation-like UA" }[key] }));
    table(box, columns, records);
    const exportParams = new URLSearchParams(scope);
    exportParams.set("coverage", "true");
    const download = node("a", "↓ Export request counters", box);
    download.href = `/api/traffic/admin/dashboard-export?${exportParams}`;
  }

  function performance(parent, params, api, initialGroup) {
    const historical = params.get("dataset") === "historical";
    const box = panel(parent, "Traffic and conversion performance", historical
      ? "Earlier records show recorded visits and unique browsers. Purchase and delivery attribution is unavailable for this dataset."
      : "Visits count page views. Unique visitors count browsers within each row. Download deliveries are server-recorded files or download handoffs. Purchases are confirmed payments. Gross revenue is shown before refunds and payouts, by currency.");
    if (!historical) node("p", "Traffic requires analytics consent. Purchases without attribution can appear under Source unavailable. This summary covers all outcome types.", box).className = "analytics-muted";
    const controls = node("div", null, box);
    controls.className = "chart-notes";
    const select = node("select", null, node("label", "Group by ", controls));
    select.append(new Option("Channel", "channel"), new Option("Source", "source"),
      new Option("Country", "country"), new Option("Campaign and country", "campaign"));
    select.value = initialGroup;
    const exportLink = node("a", "Download performance CSV", controls);
    exportLink.className = "analytics-link";
    const output = node("div", null, box);
    const count = node("p", null, box);
    count.className = "analytics-muted";
    count.setAttribute("role", "status");
    const pager = node("div", null, box);
    pager.className = "detail-pages";
    const labels = { trafficType: "Channel", source: "Source / platform", country: "Country", campaign: "Campaign" };
    let sequence = 0;

    async function load() {
      const id = ++sequence;
      const query = new URLSearchParams(params);
      query.delete("type");
      query.delete("platform");
      query.set("performance", "true");
      query.set("group", select.value);
      exportLink.href = `/api/traffic/admin/dashboard-export?${query}`;
      count.textContent = "Loading performance…";
      output.replaceChildren();
      pager.replaceChildren();
      try {
        const { keys, rows } = await api(`admin/dashboard?${query}`);
        if (id !== sequence || !output.isConnected) return;
        const pageSize = 20;
        function show(page) {
          output.replaceChildren();
          pager.replaceChildren();
          const pages = Math.max(1, Math.ceil(rows.length / pageSize));
          table(output, [
            ...columns(keys.map((key) => [labels[key], key])),
            { label: "Visits", format: (row) => fmt(row.visits) },
            { label: "Unique visitors", format: (row) => fmt(row.visitors) },
            ...(!historical ? [
              { label: "Download deliveries", format: (row) => fmt(row.downloads) },
              { label: "Purchases", format: (row) => fmt(row.purchases) },
              { label: "Gross revenue", format: (row) => row.revenue.map(({ currency, amount }) =>
                new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount) + " " + currency
              ).join(" · ") },
            ] : []),
          ], rows.slice((page - 1) * pageSize, page * pageSize), [], true);
          count.textContent = `${fmt(rows.length)} groups`;
          if (pages < 2) return;
          action("Previous", () => show(page - 1), pager, "analytics-button").disabled = page === 1;
          node("span", `Page ${page} of ${pages}`, pager);
          action("Next", () => show(page + 1), pager, "analytics-button").disabled = page === pages;
        }
        show(1);
      } catch (error) {
        if (id === sequence) count.textContent = error.message;
      }
    }

    select.addEventListener("change", load);
    void load();
  }

  function datasetShortcut(parent) {
    const historical = scope.get("dataset") === "historical";
    const box = node("p", historical ? "Earlier tracking recorded location and referral data where available. Visitor verification was not collected. " :
      "Current visits show country when recorded. Open Details in Visit history or Recent visitor activity for region, city, and network operator. ", parent);
    box.className = "analytics-muted";
    action(historical ? "Open current website activity" : "Open earlier website activity", () => {
      const select = get("traffic-dataset");
      select.value = historical ? "verification" : "historical";
      select.dispatchEvent(new Event("change"));
    }, box);
  }

  function geolocationCredit(parent) {
    const credit = node("p", "Approximate IP location and network data from ", parent);
    credit.className = "analytics-muted";
    const link = node("a", "DB-IP", credit);
    link.href = "https://db-ip.com/";
    link.className = "analytics-link";
    credit.append(".");
  }

  function render(report, view, params, api) {
    scope = params;
    fetchReport = api;
    const root = get("analytics-workspace");
    root.replaceChildren();
    if (["overview", "recent", "visitors"].includes(view)) datasetShortcut(root);
    const s = report.summary;
    if (view === "overview" || view === "bots") {
      const kpis = node("div", null, root);
      kpis.className = scope.get("dataset") === "historical" ? "analytics-kpis recorded-kpis" : "analytics-kpis";
      const cards = [["Total Visits", s.visits, { type: "visit" }], ["Unique Visitors", s.visitors, { detail: "people" }],
        ...(scope.get("dataset") === "historical" ? [] : quality).map((level) => [level, s.levels[level], { detail: "quality", quality: level }])];
      cards.forEach(([label, value, filter]) => {
        const card = action(null, () => open(label, filter), kpis);
        card.className = "analytics-kpi";
        const body = node("div", null, card);
        node("small", label, body);
        node("strong", fmt(value), body);
      });
      const charts = node("div", null, root);
      charts.className = "analytics-layout charts";
      if (scope.get("dataset") === "verification") donut(charts, s);
      else charts.classList.add("single-chart");
      trend(charts, report.trend, view === "overview");
    }
    if (["overview", "recent", "visitors", "reports"].includes(view) && scope.get("dataset") !== "historical") geolocationCredit(root);
    if (view === "overview") {
      performance(root, params, api, "source");
      const row = node("div", null, root);
      row.className = "analytics-layout lower";
      breakdown(row, "Traffic sources", "source", report.sources);
      breakdown(row, "Countries", "country", report.countries);
      const sessionBox = panel(root, "Visitors and sessions",
        "A visitor represents a browser. Returning status uses the history retained for that browser.");
      table(sessionBox, [{ key: "label", label: "Metric" }, { key: "count", label: "Count", format: (item) => fmt(item.count) }],
        [["Sessions", s.sessions], ["New visitors", s.newVisitors], ["Returning visitors", s.returningVisitors],
          ["Visitor status unavailable", s.unknownVisitorStatus]].map(([label, count]) => ({ label, count })));
      const geography = node("div", null, root);
      geography.className = "analytics-layout lower";
      breakdown(geography, "Regions", "region", report.regions);
      breakdown(geography, "Cities", "city", report.cities);
      breakdown(geography, "Traffic types", "trafficType", report.trafficTypes);
      recent(root, report);
    } else if (view === "recent") {
      recent(root, report, true);
    } else if (view === "visitors") {
      visitHistory(root, report);
    }
    else if (view === "streaming") {
      streaming(root, report);
      funnel(root, report.funnel);
      if (scope.get("dataset") === "verification") {
        const box = panel(root, "Outbound Verification");
        action(`Verified redirects · ${fmt(s.verifiedRedirects)}`, () => open("Verified redirects", { verifiedRedirect: "true" }), box);
        node("br", null, box);
        const seconds = s.averageActiveSeconds;
        if (seconds == null) node("p", "Average measured activity per session · N/A", box);
        else action(`Average measured activity per session · ${seconds.toFixed(1)} s`,
          () => open("Measured page activity", { measured: "true", type: "visit" }), box);
      }
    }
    else if (view === "bots") {
      if (scope.get("dataset") === "historical") {
        const box = panel(root, "Visitor Verification", "Select Verification records to view classification and risk signals.");
        action("Open current website activity", () => {
          const select = get("traffic-dataset");
          select.value = "verification";
          select.dispatchEvent(new Event("change"));
        }, box, "analytics-button");
        return;
      }
      const box = panel(root, "Classification Reasons", "Each count represents distinct visitors in the selected dataset.");
      table(box, [
        { label: "Reason", key: "value", click: (row) => open(row.value, { detail: "qualityReason", qualityReason: row.value }) },
        { label: "Visitors", key: "count", click: (row) => open(row.value, { detail: "qualityReason", qualityReason: row.value }) },
      ], report.reasons);
    } else if (view === "campaigns") {
      performance(root, params, api, "campaign");
    } else if (view === "reports") {
      activitySummary(root, s.typeCounts);
      requestTotals(root, params, api);
      const box = panel(root, "Analytics Reports", "Open the filtered event list to sort, search or export all matching rows.");
      action("Open filtered records", () => open("Analytics records"), box, "analytics-button");
      if (report.coverage) coverage(root, report.coverage);
      else node("p", "Automatic request counters are in the Traffic Verification dataset.", box);
    }
  }

  function investigation(parent, api, requiresOwnerVerification) {
    const panel = node("details", null, parent);
    node("summary", "Restricted IP investigation", panel);
    node("p", "Use an approved security case reference and a network reference from the log. Each disclosure is audited.", panel);
    if (requiresOwnerVerification) {
      node("p", "Confirm the named owner’s password for each view or export. Your Store Manager session stays signed in.", panel);
    }
    const form = node("form", null, panel);
    const inputs = [
      ["caseId", "Case reference", "text", "[A-Za-z0-9][A-Za-z0-9._-]{2,63}"],
      ["day", "Date (UTC)", "date"],
      ["networkRef", "Network reference", "text", "[a-f0-9]{20}"],
      ["password", requiresOwnerVerification ? "Confirm owner account password" : "Confirm Store Manager password", "password"],
    ];
    for (const [name, label, type, pattern] of inputs) {
      const input = node("input", null, node("label", label, form));
      input.name = name;
      input.type = type;
      input.required = true;
      if (pattern) input.pattern = pattern;
      if (name === "password") input.autocomplete = "current-password";
    }
    for (const [mode, label] of [["view", "View full IP evidence"], ["export", "Export full IP evidence"]]) {
      const button = node("button", label, form);
      button.name = "mode";
      button.value = mode;
    }
    const status = node("p", null, panel);
    status.setAttribute("role", "status");
    const results = node("div", null, panel);
    let pending = false;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (pending) return;
      pending = true;
      const mode = event.submitter?.value || "view";
      const payload = { ...Object.fromEntries(new FormData(form)), mode };
      form.elements.password.value = "";
      results.replaceChildren();
      status.textContent = "Requesting restricted evidence…";
      try {
        const data = await api("admin/security-evidence", payload);
        if (!panel.open || !panel.isConnected) return;
        if (mode === "view") {
          status.textContent = `${data.rows.length} matching retained records.`;
          table(results, [["Time (UTC)", "at"], ["Evidence reference", "reference"], ["Event", "kind"],
            ["Route", "route"], ["Public IP", "ip"]].map(([label, key]) => ({ label, key })), data.rows);
        } else {
          const url = URL.createObjectURL(new Blob([data.csv], { type: "text/csv;charset=utf-8" }));
          const link = node("a", null, panel);
          link.href = url;
          link.download = "mba-restricted-ip-evidence.csv";
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          status.textContent = "Restricted export downloaded.";
        }
      } catch (error) {
        status.textContent = error.message;
      } finally {
        pending = false;
      }
    });
    panel.addEventListener("toggle", () => {
      if (!panel.open) {
        form.elements.password.value = "";
        results.replaceChildren();
        status.textContent = "";
      }
    });
  }

  function extra(name, baseParams, api, initial) {
    const root = get("analytics-workspace");
    root.replaceChildren();
    const box = node("section", null, root);
    box.className = "analytics-panel";
    const security = name === "security";
    node("h2", security ? "Security & audit logs" : "Conversions & revenue", box);
    node("p", security ? `Public page requests and security events. IP addresses are masked. A network reference groups requests from the same IP on the same UTC day. Logs expire after ${initial.retention} days.` :
      "Confirmed Stripe payments. Purchases and voluntary support are totaled separately by currency. Gross amounts precede refunds and payouts.", box)
      .className = "analytics-muted";
    if (security) geolocationCredit(box);
    const form = node("form", null, box);
    const select = node("select", null, node("label", security ? "Event type " : "Payment type ", form));
    select.name = security ? "kind" : "type";
    select.append(new Option("All", ""));
    for (const value of security ?
      ["Page request", "Alert", "Authentication", "Access denied", "Rate limit", "Download request", "Account or admin action"] : ["Purchase", "Support"]) {
      select.append(new Option(value, value));
    }
    const search = node("input", null, node("label", "Search records ", form));
    search.name = "q";
    search.type = "search";
    search.maxLength = 100;
    if (!security) {
      for (const [key, label] of [["source", "Traffic source"], ["campaign", "Campaign"], ["trafficType", "Channel"], ["country", "Country code"], ["region", "Region"], ["city", "City"], ["device", "Device"], ["artist", "Artist name"]]) {
        const input = node("input", null, node("label", label + " ", form));
        input.name = key;
        input.maxLength = 120;
      }
    }
    if (!security) {
      const audience = node("select", null, node("label", "Audience ", form));
      audience.name = "audience";
      audience.append(new Option("Customer traffic", "customers"), new Option("All traffic", "all"));
    }
    node("button", "Apply filters", form).type = "submit";
    const download = node("a", "Download CSV", box);
    download.className = "analytics-link";
    const status = node("p", null, box);
    status.setAttribute("role", "status");
    const result = node("div", null, box);
    const pager = node("nav", null, box);
    pager.className = "detail-pages";
    const previous = action("Previous", () => load(data.page - 1), pager, "analytics-button");
    const pageLabel = node("span", null, pager);
    const next = action("Next", () => load(data.page + 1), pager, "analytics-button");
    let data = initial;
    let sequence = 0;
    let active = new URLSearchParams(baseParams);

    function show(report) {
      data = report;
      result.replaceChildren();
      download.href = `/api/traffic/admin/${name}-export?${active}`;
      status.textContent = `${fmt(data.total)} matching records`;
      const fields = security ? [["Time (UTC)", "at"], ["Event", "kind"], ["Method", "method"],
        ["Route", "route"], ["Status", "status"], ["IP (masked)", "ip"], ["Country", "country"], ["Network reference", "networkRef"], ["Actor", "actor"], ["Alert", "action"]] :
        [["Time (UTC)", "at"], ["Payment", "type"], ["Artist", "artist"], ["Release", "song"],
          ["License", "license"], ["Source", "source"], ["Channel", "trafficType"], ["Campaign", "campaign"], ["Country", "country"], ["Amount", "amount"]];
      if (!security && data.totals.length) {
        const totalList = node("ul", null, result);
        for (const total of data.totals) node("li",
          `${total.currency} ${total.purchases.toFixed(2)} in ${fmt(total.purchaseCount)} purchases · ${total.support.toFixed(2)} from ${fmt(total.supportCount)} support payments`, totalList);
      }
      if (!security && data.paidCampaigns?.length) {
        const campaignTotals = panel(result, "Confirmed purchases by paid campaign",
          "Up to 50 campaigns with the most matching purchases. The CSV lists individual purchases.");
        table(campaignTotals, [
          { key: "source", label: "Source" }, { key: "campaign", label: "Campaign" },
          { key: "purchases", label: "Purchases" },
          { label: "Gross revenue", format: (row) => `${row.currency} ${row.grossRevenue.toFixed(2)}` },
        ], data.paidCampaigns);
      }
      table(result, columns(fields).map((column) => column.key === "amount" ?
        { ...column, format: (row) => `${row.currency} ${row.amount.toFixed(2)}` } : column), data.rows,
        security ? [["Region", "region"], ["City", "city"], ["ISP / network operator", "provider"], ["ASN", "asn"]] : []);
      previous.disabled = data.page <= 1;
      next.disabled = data.page >= data.pages;
      pageLabel.textContent = `Page ${data.page} of ${data.pages}`;
    }

    async function load(page) {
      const id = ++sequence;
      status.textContent = "Loading records…";
      const params = new URLSearchParams(active);
      params.set("page", page);
      try {
        const report = await api(`admin/${name}?${params}`);
        if (id === sequence) show(report);
      } catch (error) {
        if (id === sequence) status.textContent = error.message;
      }
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      active = new URLSearchParams(baseParams);
      for (const [key, value] of new FormData(form)) if (value.trim()) active.set(key, value.trim());
      void load(1);
    });
    if (security && initial.canInvestigate) investigation(box, api, initial.requiresOwnerVerification);
    show(initial);
  }

  function campaignTable(host, rows, sort) {
    const money = (key) => (row) => row[key] == null ? null : `${row.currency} ${row[key].toFixed(2)}`;
    const criteria = (row) => ({ dataset: "verification", source: row.source, campaign: row.campaign,
      day: row.date, type: "visit", landing: "true", q: "", platform: "" });
    const drill = (row) => open(`${row.campaign} · recorded landings`, criteria(row));
    table(host, [
      { label: "UTC date", key: "date" }, { label: "Campaign", key: "campaign", click: drill },
      { label: "Source", key: "source", click: drill }, { label: "Spend", format: money("spend") },
      { label: "Reported clicks", key: "reportedClicks" }, { label: "Landing visits", key: "visits", click: drill },
      { label: "Discrepancy", key: "difference", click: drill },
      { label: "Likely humans", key: "humans", click: (row) => open(`${row.campaign} · likely human visitors`, { ...criteria(row), detail: "quality", quality: "Likely Human" }) },
      { label: "Cost / likely human", format: money("costPerHuman"), click: (row) => open(`${row.campaign} · likely human visitors`, { ...criteria(row), detail: "quality", quality: "Likely Human" }) },
    ].map((column, index) => ({ ...column, sort: sort?.(["date", "campaign", "source", "spend", "reportedClicks", "visits", "difference", "humans", "costPerHuman"][index]) })), rows);
  }

  async function campaigns(params, api) {
    const host = get("traffic-campaigns-table");
    host.replaceChildren();
    const query = new URLSearchParams(params);
    query.set("dataset", "verification");
    query.set("campaignReport", "true");
    const search = node("form", null, host);
    const label = node("label", "Search campaigns", search);
    const input = node("input", null, label);
    input.type = "search";
    node("button", "Search", search);
    const output = node("div", null, host);
    const refresh = async () => {
      const requested = query.toString();
      output.replaceChildren();
      node("p", "Loading campaigns…", output).setAttribute("role", "status");
      try {
        const data = await api(`admin/dashboard?${requested}`);
        if (!output.isConnected || requested !== query.toString()) return;
        output.replaceChildren();
        const sort = (key) => () => {
          const ascending = query.get("sort") === key && query.get("direction") !== "asc";
          query.set("sort", key);
          query.set("direction", ascending ? "asc" : "desc");
          query.set("page", "1");
          void refresh();
        };
        campaignTable(output, data.campaigns, sort);
        node("p", `${fmt(data.total)} campaign days · Page ${data.page} of ${data.pages}`, output);
        const pager = node("div", null, output);
        pager.className = "detail-pages";
        for (const [label, offset] of [["Previous", -1], ["Next", 1]]) {
          const next = data.page + offset;
          action(label, () => { query.set("page", next); void refresh(); }, pager, "analytics-button").disabled = next < 1 || next > data.pages;
        }
        const link = node("a", "↓ Export campaign CSV", pager);
        link.href = `/api/traffic/admin/dashboard-export?${query}`;
        if (data.campaignsTruncated) node("p", "Showing up to 500 daily reports. Narrow the dates or campaign filter for further results.", output);
      } catch (error) {
        output.textContent = error.message;
      }
    };
    search.addEventListener("submit", (event) => {
      event.preventDefault();
      query.set("campaignSearch", input.value);
      query.set("page", "1");
      void refresh();
    });
    await refresh();
  }

  window.MBAAnalyticsWorkspace = { render, campaigns, extra };
})();
