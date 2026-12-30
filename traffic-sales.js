const { clean, csv, boundedInt, reportTrafficType } = require("./traffic-model");

const FIELDS = ["at", "type", "artist", "song", "license", "source", "campaign", "trafficType",
  "country", "region", "city", "device", "currency", "amount"];
const FILTERS = ["type", "artist", "artistId", "releaseId", "source", "campaign", "trafficType", "country", "region", "city", "device", "classification"];

function salesRows(store, params) {
  const start = params.get("start");
  const end = params.get("end");
  for (const value of [start, end].filter(Boolean)) {
    const date = new Date(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
      throw Object.assign(new Error("Select valid UTC report dates."), { status: 400 });
    }
  }
  if (start && end && end < start) {
    throw Object.assign(new Error("The end date must be on or after the start date."), { status: 400 });
  }
  const filters = FILTERS.map((key) => [key, clean(params.get(key), 160)]).filter(([, value]) => value);
  const search = clean(params.get("q"), 120).toLowerCase();
  const artists = new Map((store.artists || []).map((artist) => [artist.id, artist.name]));
  const checkoutIds = new Set();
  const intentIds = new Set();
  const rows = [];
  for (const transaction of store.transactions || []) {
    const { checkoutSessionId, paymentIntentId, analytics, artistId, releaseId } = transaction;
    if (transaction.paymentStatus !== "paid" || !checkoutSessionId ||
      checkoutIds.has(checkoutSessionId) || (paymentIntentId && intentIds.has(paymentIntentId))) continue;
    checkoutIds.add(checkoutSessionId);
    if (paymentIntentId) intentIds.add(paymentIntentId);
    const timestamp = Date.parse(transaction.createdAt);
    const amount = Number(transaction.grossAmount ?? transaction.amount);
    if (!Number.isFinite(timestamp) || !Number.isFinite(amount) || amount < 0) continue;
    const at = new Date(timestamp).toISOString();
    const day = at.slice(0, 10);
    const audience = params.get("audience");
    if ((start && day < start) || (end && day > end) ||
      (audience === "internal" ? !analytics?.internal :
        audience === "bots" ? analytics?.internal || analytics?.classification !== "Likely Bot" :
        audience !== "all" && (analytics?.internal || analytics?.classification === "Likely Bot"))) continue;
    const row = {
      at, amount, artistId, releaseId, artist: artists.get(artistId), song: transaction.releaseTitle,
      type: transaction.type === "support" ? "Support" : "Purchase", license: transaction.license,
      currency: clean(transaction.currency, 3).toUpperCase() || "Unknown",
      source: analytics?.source && (!["Direct", "Unknown"].includes(analytics.source) || analytics.trafficType === "Direct")
        ? analytics.source : "Source unavailable",
      campaign: analytics?.campaign, trafficType: reportTrafficType(analytics?.source, analytics?.trafficType),
      classification: analytics?.classification || "Unverified",
      country: clean(analytics?.country || transaction.buyerCountry, 160) || "Unknown", region: analytics?.region, city: analytics?.city, device: analytics?.device,
    };
    if (/^[a-z]{2}$/i.test(row.country)) row.country = row.country.toUpperCase();
    if ((params.get("paid") === "true" && row.trafficType !== "Paid") || filters.some(([key, value]) => (key === "country" ? String(row[key]).toUpperCase() !== value.toUpperCase() : key === "trafficType" ? row[key].toLowerCase() !== value.toLowerCase() : row[key] !== value)) ||
      (search && !FIELDS.some((key) => String(row[key] ?? "").toLowerCase().includes(search)))) continue;
    rows.push(row);
  }
  return rows;
}

function salesReport(store, params, exportMode = false) {
  const rows = salesRows(store, params);
  rows.sort((left, right) => right.at.localeCompare(left.at));
  if (exportMode) return csv([FIELDS, ...rows.map((row) => FIELDS.map((key) => row[key]))]);
  const totals = new Map();
  const paidCampaigns = new Map();
  for (const { currency, type, amount, source, campaign, trafficType } of rows) {
    if (!totals.has(currency)) totals.set(currency, { currency, purchaseCount: 0, purchases: 0, supportCount: 0, support: 0 });
    const summary = totals.get(currency);
    if (type === "Purchase") {
      summary.purchases += amount;
      summary.purchaseCount++;
      if (trafficType === "Paid" && campaign) {
        const key = JSON.stringify([currency, source, campaign]);
        if (!paidCampaigns.has(key)) paidCampaigns.set(key, { currency, source, campaign, purchases: 0, grossRevenue: 0 });
        const totals = paidCampaigns.get(key);
        totals.purchases++;
        totals.grossRevenue += amount;
      }
    } else {
      summary.support += amount;
      summary.supportCount++;
    }
  }
  const pages = Math.max(1, Math.ceil(rows.length / 50));
  const page = Math.min(pages, boundedInt(params.get("page"), 1, 1, Number.MAX_SAFE_INTEGER));
  return { rows: rows.slice((page - 1) * 50, page * 50), totals: [...totals.values()], paidCampaigns: [...paidCampaigns.values()].sort((a, b) => b.purchases - a.purchases).slice(0, 50),
    total: rows.length, page, pages };
}

module.exports = { salesReport, salesRows };
