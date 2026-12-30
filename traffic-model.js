const net = require("node:net");
const { BlockList } = net;

const domains = Object.freeze({
  spotify: ["open.spotify.com", "play.spotify.com", "spotify.link"],
  appleMusic: ["music.apple.com", "itunes.apple.com"],
  youtubeMusic: ["www.youtube.com", "youtube.com", "music.youtube.com", "m.youtube.com", "youtu.be"],
  amazonMusic: ["music.amazon.com", "music.amazon.co.uk", "music.amazon.ca", "music.amazon.de", "music.amazon.fr", "music.amazon.it", "music.amazon.es", "music.amazon.co.jp", "amzn.to"],
  audiomack: ["audiomack.com"],
  tidal: ["tidal.com"],
  soundcloud: ["soundcloud.com", "snd.sc"],
  deezer: ["deezer.com", "deezer.page.link"],
  itunes: ["music.apple.com", "itunes.apple.com"],
  pandora: ["pandora.com"],
  iHeartRadio: ["iheart.com", "iheart.radio"],
});

function destination(platform, input) {
  if (!Object.hasOwn(domains, platform)) return null;
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
    if (/^\/(?:redirect|out|url|linkout|away)(?:\/|$)/i.test(url.pathname)) return null;
    return domains[platform].some((host) => url.hostname === host || url.hostname === `www.${host}`) ? url.href : null;
  } catch {
    return null;
  }
}

function clean(value, max = 120) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function normalizeIp(value) {
  const ip = clean(value, 100).replace(/^::ffff:(?=\d)/i, "");
  if (net.isIP(ip) === 4) return ip;
  if (net.isIP(ip) !== 6 || ip.includes("%")) return "";
  const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const high = Number.parseInt(mapped[1], 16);
  const low = Number.parseInt(mapped[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

function proxyList(entries) {
  const list = new BlockList();
  for (const entry of entries.split(",").map((value) => value.trim()).filter(Boolean)) {
    const [address, prefix, extra] = entry.split("/");
    const version = net.isIP(address);
    if (!version || extra !== undefined || (prefix !== undefined && !/^\d+$/.test(prefix))) throw new Error("Invalid trusted proxy CIDR");
    const family = version === 4 ? "ipv4" : "ipv6";
    if (prefix === undefined) list.addAddress(address, family);
    else {
      if (Number(prefix) === 0) throw new Error("A trusted proxy CIDR cannot cover all addresses");
      list.addSubnet(address, Number(prefix), family);
    }
  }
  return (ip) => Boolean(ip && list.check(ip, net.isIP(ip) === 4 ? "ipv4" : "ipv6"));
}

const nonPublic = proxyList("0.0.0.0/8,10.0.0.0/8,100.64.0.0/10,127.0.0.0/8,169.254.0.0/16,172.16.0.0/12,192.168.0.0/16,192.0.0.0/24,192.0.2.0/24,198.18.0.0/15,198.51.100.0/24,203.0.113.0/24,224.0.0.0/3,::,::1,fc00::/7,fe80::/10,ff00::/8,2001:db8::/32");

function visitorIp(request, trusted) {
  const address = normalizeIp(request.socket.remoteAddress);
  if (!trusted(address)) return address;
  const forwarded = forwardingChain(request);
  for (let index = forwarded.length - 1; index >= 0; index--) {
    const hop = normalizeIp(forwarded[index]);
    if (!hop) return "";
    if (!trusted(hop)) return hop;
  }
  return "";
}

function forwardingChain(request) {
  const value = request.headers["x-forwarded-for"];
  return typeof value === "string" && value.length <= 2048 ? value.split(",") : [];
}

// Cloudflare's published proxy ranges. These are checked only for the
// rightmost forwarded hop, after the TCP peer has matched Render's allowlist.
const cloudflare = proxyList([
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
  "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
  "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
  "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
  "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
].join(","));

function createVisitorNetwork(env = process.env) {
  const renderMode = env.RENDER === "true" && env.RENDER_SERVICE_NAME === "musicbusinessarena";
  let trusted = () => false;
  try {
    trusted = proxyList(env.TRAFFIC_TRUSTED_PROXY_CIDRS ?? (renderMode ? "10.24.0.0/13" : ""));
  } catch {
    console.warn("Invalid TRAFFIC_TRUSTED_PROXY_CIDRS. Forwarded addresses will be ignored.");
  }
  return (request) => {
    const peer = normalizeIp(request.socket.remoteAddress);
    if (!renderMode) {
      const ip = visitorIp(request, trusted);
      return { ip: ip && !nonPublic(ip) ? ip : "", country: "" };
    }
    if (!trusted(peer) || !/^([a-f0-9]{16})-[A-Z]{3}$/i.test(request.headers["cf-ray"] || "")) {
      return { ip: "", country: "" };
    }
    const chain = forwardingChain(request);
    const edge = normalizeIp(request.headers["cf-connecting-ip"]);
    if (!edge || nonPublic(edge) || !cloudflare(normalizeIp(chain.at(-1))) ||
        normalizeIp(chain.at(-2)) !== edge) return { ip: "", country: "" };
    const country = request.headers["cf-ipcountry"];
    return { ip: edge, country: typeof country === "string" && /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : "" };
  };
}

// Reserved analytics tags used by the production smoke tests.
function isAnalyticsTest(source, campaign) {
  return source === "mba-qa" || ["geo-live-verification", "mba-report-verification", "mba-recovery-check"].includes(campaign);
}

function matchesAnalyticsAudience(audience, internal, classification) {
  if (audience === "all") return true;
  if (audience === "internal") return Boolean(internal);
  if (audience === "bots") return !internal && classification === "Likely Bot";
  return !internal && classification !== "Likely Bot";
}

function reportTrafficType(source, recorded) {
  return isPaidTraffic(source) ? "Paid" : recorded || "Unknown";
}

function isPaidTraffic(source) {
  return / Ads(?: \(placement unknown\))?$/.test(source || "") || source === "Other paid traffic";
}

const UTM_KEYS = ["source", "medium", "campaign", "id", "content", "term", "source_platform", "creative_format", "marketing_tactic"];
const CLICK_KEYS = ["fbclid", "gclid", "gbraid", "wbraid", "dclid", "ttclid", "msclkid", "twclid", "li_fat_id", "sccid", "epik", "rdt_cid"];

function attribution(url, referer, digest) {
  let referrer = "";
  try {
    const parsed = new URL(referer);
    if (["http:", "https:"].includes(parsed.protocol) && parsed.hostname.replace(/^www\./, "") !== url.hostname.replace(/^www\./, "") &&
        !["checkout.stripe.com", "billing.stripe.com"].includes(parsed.hostname)) referrer = parsed.origin;
  } catch {}
  const tags = {};
  for (const name of UTM_KEYS) {
    const value = clean(url.searchParams.get(`utm_${name}`));
    if (value) tags[name] = value;
  }
  const clickIds = {};
  for (const key of CLICK_KEYS) {
    const value = clean(url.searchParams.get(key), 512);
    if (value) clickIds[key] = digest(`ad-click:${key}:${value}`);
  }
  const host = referrer ? new URL(referrer).hostname : "";
  const own = (domain) => host === domain || host.endsWith(`.${domain}`);
  const sourceTag = (tags.source || "").toLowerCase();
  const paid = /^(cpc|ppc|paid(?:[-_ ]?(?:social|search|video))?|social[-_ ]?paid|ads|display|cpm|cpa|cpv|retargeting)$/i.test(tags.medium || "");
  const tiktok = ["tiktok", "tik_tok", "tiktok_ads"].includes(sourceTag) || (!sourceTag && own("tiktok.com"));
  const microsoft = ["bing", "microsoft", "microsoft_ads"].includes(sourceTag) || (!sourceTag && own("bing.com"));
  const platforms = [
    ["YouTube Music", ["youtube_music", "youtubemusic"], ["music.youtube.com"]],
    ["YouTube", ["youtube", "youtu.be", "youtube_ads"], ["youtube.com", "youtu.be"]],
    ["Spotify", ["spotify"], ["spotify.com", "spotify.link"]],
    ["Apple Music", ["apple_music", "applemusic", "apple"], ["music.apple.com"]],
    ["Audiomack", ["audiomack"], ["audiomack.com"]],
    ["SoundCloud", ["soundcloud"], ["soundcloud.com"]],
    ["TIDAL", ["tidal"], ["tidal.com"]],
    ["Deezer", ["deezer"], ["deezer.com"]],
    ["Amazon Music", ["amazon_music", "amazonmusic"], ["music.amazon.com"]],
    ["Pandora", ["pandora"], ["pandora.com"]], ["iHeartRadio", ["iheartradio"], ["iheart.com"]],
    ["LinkedIn", ["linkedin"], ["linkedin.com"]], ["Snapchat", ["snapchat", "snap"], ["snapchat.com"]],
    ["Pinterest", ["pinterest"], ["pinterest.com"]], ["Reddit", ["reddit"], ["reddit.com"]],
    ["X", ["x", "twitter", "x_ads", "twitter_ads"], ["x.com", "twitter.com", "t.co"]],
    ["WhatsApp", ["whatsapp"], ["whatsapp.com", "wa.me"]],
  ];
  const platform = platforms.find(([, aliases]) => aliases.includes(sourceTag)) ||
    (!sourceTag && platforms.find(([, , domains]) => domains.some(own)));
  const instagram = ["ig", "instagram", "instagram_ads"].includes(sourceTag) || (!sourceTag && own("instagram.com"));
  const facebook = ["fb", "facebook", "facebook_ads"].includes(sourceTag) || (!sourceTag && (own("facebook.com") || own("fb.com") || own("fb.me")));
  const google = ["google", "google_ads", "adwords"].includes(sourceTag) || (!sourceTag && /^([\w-]+\.)*google\.(com|[a-z]{2}|(?:co|com)\.[a-z]{2})$/.test(host));
  let source = "Direct";
  if (paid && platform && sourceTag && /^YouTube/.test(platform[0])) source = platform[0] + " Ads";
  else if (clickIds.gclid || clickIds.gbraid || clickIds.wbraid || clickIds.dclid || (google && paid)) source = "Google Ads";
  else if (clickIds.ttclid || (tiktok && paid)) source = "TikTok Ads";
  else if (clickIds.msclkid || (microsoft && paid)) source = "Microsoft Ads";
  else if (clickIds.twclid) source = "X Ads";
  else if (clickIds.li_fat_id) source = "LinkedIn Ads";
  else if (clickIds.sccid) source = "Snapchat Ads";
  else if (clickIds.epik) source = "Pinterest Ads";
  else if (clickIds.rdt_cid) source = "Reddit Ads";
  else if (tiktok) source = "TikTok";
  else if (instagram) source = paid ? "Instagram Ads" : "Instagram";
  else if (facebook) source = paid ? "Facebook Ads" : "Facebook";
  else if (clickIds.fbclid || sourceTag === "meta") source = paid ? "Meta Ads (placement unknown)" : "Meta (placement unknown)";
  else if (platform) source = platform[0] + (paid ? " Ads" : "");
  else if (paid) source = "Other paid traffic";
  else if (google) source = "Google";
  else if (microsoft) source = "Bing";
  else if (own("duckduckgo.com")) source = "DuckDuckGo";
  else if (host) source = host.replace(/^www\./, "");
  else if (sourceTag) source = tags.source;
  else if (tags.medium === "organic") source = "Organic";
  const medium = (tags.medium || "").toLowerCase();
  const trafficType = isPaidTraffic(source) ? "Paid" :
    (/^organic(?:[-_ ]?(?:search|social|video))?$/.test(medium) || (!medium && ["Google", "Bing", "DuckDuckGo"].includes(source))) ? "Organic" :
    (sourceTag === "direct" || medium === "direct" || medium === "(none)" && sourceTag === "(direct)") && !referrer ? "Direct" :
    referrer || medium === "referral" ? "Referral" : "Unknown";
  const acquired = Boolean(referrer || Object.keys(clickIds).length || tags.source || tags.medium || tags.campaign || tags.id);
  if (trafficType === "Direct") source = "Direct";
  return { source, referrer, tags, clickIds, trafficType, acquired, campaign: tags.id || tags.campaign || "" };
}

function boundedInt(value, fallback, min, max) {
  if (value === undefined || value === "") return fallback;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : fallback;
}

function classify({ server = {}, behavior = {}, network = {}, verification = {} }, thresholds) {
  const reasons = [];
  let score = 0;
  let groups = 0;
  const signal = (weight, reason) => {
    score += weight;
    reasons.push(reason);
  };
  if (server.automation || server.prefetch || server.burst) {
    groups++;
    if (server.automation) signal(52, "Automation or crawler user agent");
    if (server.prefetch) signal(22, "Prefetch or preview request");
    if (server.burst) signal(30, "Rapid repeated server requests from this session");
  }
  if (network.type === "Hosting / data center" || network.vpn || network.proxy || network.tor || network.suspicious) {
    groups++;
    if (network.type === "Hosting / data center") signal(20, "Hosting or data center network");
    if (network.vpn || network.proxy || network.tor || network.suspicious) signal(10, "VPN, proxy, Tor, or anonymous network signal");
  }
  if (behavior.webdriver || behavior.rapid) {
    groups++;
    if (behavior.webdriver) signal(35, "Browser reports WebDriver");
    if (behavior.rapid) signal(15, "Unusually fast repeated browser interactions");
  }
  if (verification.status === "failed") signal(10, "Turnstile verification failed");
  if (verification.status === "passed") signal(-25, "Turnstile verified");
  const engaged = behavior.activeSeconds >= 5 && [behavior.moves, behavior.touches, behavior.scrolls, behavior.links].filter(Boolean).length >= 2;
  if (engaged) signal(-12, "Multiple engagement signals during visible time");
  score = Math.max(0, Math.min(100, score));
  let classification = "Unverified";
  if (score >= thresholds.bot && groups >= 2 && (server.automation || server.burst || behavior.webdriver)) classification = "Likely Bot";
  else if (score >= thresholds.suspicious) classification = "Suspicious";
  else if (verification.status === "passed") classification = "Likely Human";
  if (!reasons.length) reasons.push("Insufficient verification evidence");
  return { score, classification, reasons };
}

function csv(rows) {
  return rows.map((row) => row.map((value) => {
    let cell = String(value ?? "");
    if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(cell)) cell = `'${cell}`;
    return `"${cell.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
}

module.exports = { destination, clean, proxyList, visitorIp, createVisitorNetwork, nonPublic, attribution, boundedInt, classify, csv, isPaidTraffic, reportTrafficType, isAnalyticsTest, matchesAnalyticsAudience, UTM_KEYS };
