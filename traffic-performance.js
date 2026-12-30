const { csv, reportTrafficType } = require("./traffic-model");

const dimensions = {
  channel: ["trafficType"],
  source: ["trafficType", "source"],
  country: ["country", "trafficType"],
  campaign: ["trafficType", "source", "campaign", "country"],
};

function performanceReport(activity, sales, params, exportMode) {
  const historical = params.get("dataset") === "historical";
  const group = params.get("group");
  const keys = Object.hasOwn(dimensions, group) ? dimensions[group] : dimensions.source;
  const groups = new Map();

  function get(row) {
    const country = row.country || "Unknown";
    const fields = {
      trafficType: reportTrafficType(row.source, row.trafficType),
      source: row.source || "Source unavailable",
      campaign: row.campaign || "No campaign recorded",
      country: /^[a-z]{2}$/i.test(country) ? country.toUpperCase() : country,
    };
    const key = JSON.stringify(keys.map((name) => fields[name]));
    if (!groups.has(key)) groups.set(key, {
      ...Object.fromEntries(keys.map((name) => [name, fields[name]])), visits: 0, visitors: new Set(),
      downloads: 0, purchases: 0, revenue: new Map(),
    });
    return groups.get(key);
  }

  for (const event of activity) {
    if (!["visit", "download_delivered"].includes(event.type)) continue;
    const row = get(event);
    if (event.type === "visit") {
      row.visits++;
      if (event.visitorId) row.visitors.add(event.visitorId);
    } else row.downloads++;
  }

  for (const sale of sales) {
    if (sale.type !== "Purchase") continue;
    const row = get(sale);
    row.purchases++;
    row.revenue.set(sale.currency, (row.revenue.get(sale.currency) || 0) + sale.amount);
  }

  const rows = [...groups.values()].map(({ visitors, revenue, ...row }) => ({
    ...row, visitors: visitors.size,
    revenue: [...revenue].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({ currency, amount })),
  })).sort((a, b) => b.purchases - a.purchases || b.downloads - a.downloads || b.visits - a.visits ||
    keys.map((key) => a[key].localeCompare(b[key])).find(Boolean) || 0);

  if (!exportMode) return { keys, rows };
  const fields = [...keys, "visits", "uniqueVisitors", ...(historical ? [] : ["downloadDeliveries", "confirmedPurchases", "grossRevenueByCurrency"])];
  return csv([fields, ...rows.map((row) => [...keys.map((key) => row[key]), row.visits, row.visitors,
    ...(historical ? [] : [row.downloads, row.purchases, row.revenue.map(({ currency, amount }) => `${currency} ${amount.toFixed(2)}`).join(" | ")])])]);
}

module.exports = { performanceReport };
