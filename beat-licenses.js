const crypto = require("node:crypto");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const fs = require("node:fs");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { makeBeatPreview } = require("./beat-preview");

const { quotePurchase, matchesQuote, paidPricing, taxCheckoutOptions, checkoutTaxBehavior,
  checkoutPriceDescription } = require("./purchase-pricing");

const TIERS = {
  basic: { name: "Basic License", cents: 499, required: ["mp3"], terms: "Non-exclusive license for one original song. Commercial release and monetized streams are allowed up to 50,000 total streams. Credit the producer as “Produced by [producer name]” wherever credits are supported. Resale or redistribution of the standalone beat or source files is prohibited." },
  premium: { name: "Premium License", cents: 999, required: ["mp3", "wav"], terms: "Non-exclusive license for one original song. Commercial release and monetized streams are allowed up to 250,000 total streams. Credit the producer as “Produced by [producer name]” wherever credits are supported. Resale or redistribution of the standalone beat or source files is prohibited." },
  unlimited: { name: "Unlimited License", cents: 2499, required: ["mp3", "wav", "stems"], terms: "Non-exclusive license for one original song. Commercial release and monetized streams are allowed with no stream cap. Credit the producer as “Produced by [producer name]” wherever credits are supported. Resale or redistribution of the standalone beat, stems or other source files is prohibited." },
  exclusive: { name: "Exclusive License", cents: 29999, required: [], terms: "Exclusive licensing for future sales. Previously granted licenses remain valid." },
};
const SUPPORT_OFFER = {
  key: "support", name: "Pay What You Want License", cents: 100,
  terms: "Non-exclusive license for personal listening and private practice. Public releases, commercial use, monetization, and redistribution are prohibited. The producer retains ownership of the beat.",
};
const CROWNBEATS_ARTIST_ID = "artist-crownbeats-my32slvz";

function supportEnabled(config) {
  return config?.supportEnabled ?? (config?.artistId === CROWNBEATS_ARTIST_ID);
}

const LEGACY_PRICES = { basic: 1999, premium: 3999, unlimited: 7999 };
const runEncoder = promisify(execFile);
const MiB = 1024 ** 2;
const STEM_LIMIT = 500 * MiB;
const STEM_CHUNK = 25 * MiB;
const EXTENSIONS = { preview: "mp3", mp3: "mp3", tagged: "mp3", wav: "wav", stems: "zip" };
const OVERALL_TERMS = "The producer retains ownership of the instrumental. The buyer may use the files within the selected license terms and may not resell or redistribute the instrumental or source files on their own.";

function fail(status, message) {
  throw Object.assign(new Error(message), { beatStatus: status });
}

function text(value, length) {
  return typeof value === "string" ? value.trim().slice(0, length) : "";
}

function supportAmount(cents) {
  if (!Number.isSafeInteger(cents) || cents < SUPPORT_OFFER.cents || cents > 9999999) {
    fail(400, "Enter a support amount from $1.00 to $99,999.99.");
  }
  return cents;
}

function hasPreview(files) {
  return Boolean(files?.preview || files?.mp3);
}

function requiredFiles(key, setting) {
  return key === "unlimited" && setting && !setting.requiresStems ? ["mp3", "wav"] : TIERS[key].required;
}

function offers(config) {
  const files = config?.files || {};
  if (config?.sold || !hasPreview(files)) return [];
  const paid = Object.entries(TIERS).flatMap(([key, tier]) => {
    const setting = config.licenses?.[key];
    const required = requiredFiles(key, setting);
    if (!setting?.enabled || !required.every((kind) => files[kind])) return [];
    const kinds = key === "exclusive" ? ["mp3", "wav", "stems"].filter((kind) => files[kind])
      : [...required, ...(key === "unlimited" && !setting.requiresStems && files.stems ? ["stems"] : [])];
    if (!kinds.some((kind) => kind === "mp3" || kind === "wav")) return [];
    return [{ key, name: tier.name, cents: setting.cents, terms: setting.terms, kinds }];
  });
  const supportFile = files.tagged ? "tagged" : files.mp3 ? "mp3" : null;
  if (supportEnabled(config) && supportFile) paid.push({ ...SUPPORT_OFFER, kinds: [supportFile] });
  return paid;
}

function licenseOptions(config) {
  const available = new Map(offers(config).map((offer) => [offer.key, offer]));
  const options = Object.entries(TIERS).map(([key, tier]) => {
    const offer = available.get(key);
    if (offer) return { ...offer, waiting: key === "exclusive" && config.legacyCheckoutUntil > new Date() };

    const saved = config.licenses?.[key];
    const required = requiredFiles(key, saved);
    const missing = required.filter((kind) => !config.files?.[kind]);
    const missingFormats = missing.map((kind) => kind === "stems" ? "Stems ZIP" : kind.toUpperCase()).join(" + ");
    const unavailable = !saved?.enabled ? "This license is not offered for this beat."
      : missingFormats ? `${missingFormats} not available for this beat yet.`
      : "This license is currently unavailable.";
    return {
      key, name: tier.name, cents: saved?.cents ?? tier.cents, terms: saved?.terms || tier.terms,
      kinds: required, unavailable,
    };
  });
  if (available.has("support")) options.push(available.get("support"));
  return options;
}

function pricedSettings(licenses = {}) {
  return Object.fromEntries(Object.entries(licenses).map(([key, license]) =>
    [key, { ...license, pricing: quotePurchase(license.cents, "usd") }]));
}

function startingPrice(config) {
  const prices = offers(config)
    .filter((offer) => offer.key !== "support" && (offer.key !== "exclusive" || !(config.legacyCheckoutUntil > new Date())))
    .map((offer) => quotePurchase(offer.cents, "usd").advertisedTotal);
  return prices.length ? Math.min(...prices) : null;
}

function settings(body, saved) {
  const bpm = Number(body.bpm);
  if (body.bpm && (!Number.isInteger(bpm) || bpm < 1 || bpm > 400)) fail(400, "BPM must be a whole number between 1 and 400.");
  return {
    bpm: bpm || null, musicalKey: text(body.musicalKey, 24),
    licenses: Object.fromEntries(Object.entries(TIERS).map(([key, tier]) => {
      const input = body.licenses?.[key];
      const cents = input?.cents === undefined ? tier.cents : Number(input.cents);
      if (!Number.isSafeInteger(cents) || cents < 50 || cents > 9999999) fail(400, "Enter valid license prices in USD.");
      return [key, { enabled: input?.enabled === true, cents, terms: text(input?.terms, 2400) || tier.terms,
        ...(key === "unlimited" && (!saved?.unlimited || saved.unlimited.requiresStems) ? { requiresStems: true } : {}),
      }];
    })),
  };
}

const usd = (minor) => `USD ${(minor / 100).toFixed(2)}`;

function licensePdf(order, response) {
  const PDFDocument = require("pdfkit");
  const doc = new PDFDocument({ margin: 56, info: { Title: "MBA Music Hub Beat License", Author: "MusicBusiness Arena" } });
  doc.pipe(response);
  doc.font("Helvetica-Bold").fontSize(24).fillColor("#18191e").text("Beat License Agreement");
  doc.moveDown(.35).font("Helvetica").fontSize(12).fillColor("#5a4a25").text("MBA Music Hub");
  doc.moveDown(1.25).fillColor("#18191e");
  const details = [
    ["Agreement", order._id], ["Beat", order.title], ["Producer", order.producer],
    ["Licensed to", order.buyer], ["Email", order.email], ["License", order.offer.name],
    ...(order.pricing ? [
      ["Product subtotal", usd(order.pricing.productSubtotal)],
      ["Stripe processing fee (included in total)", usd(order.pricing.paymentProcessingFee)],
      ["Taxes", usd(order.pricing.taxAmount)],
    ] : []),
    ["Paid", usd(order.pricing?.totalAmountDue ?? order.offer.cents)], ["Date", order.paidAt.toISOString().slice(0, 10)],
    ["Files", order.offer.kinds.map((kind) => kind.toUpperCase()).join(", ")],
  ];
  for (const [label, value] of details) doc.font("Helvetica-Bold").text(label + ": ", { continued: true }).font("Helvetica").text(value || "");
  doc.moveDown().font("Helvetica-Bold").text("License terms");
  doc.moveDown(.35).font("Helvetica").text(order.offer.terms).moveDown().text(order.generalTerms || OVERALL_TERMS);
  if (order.offer.key === "exclusive" && order.offer.terms !== TIERS.exclusive.terms) doc.moveDown().text(TIERS.exclusive.terms);
  doc.end();
}

function createBeatLicenses({ database, readStore, artistSession, adminSession, stripe, origin, privateDir, uploadDir, payout, recordSale, recordDownload, recordSupport, checkoutMetadata, recordActivity, sendJson }) {
  const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
  const storage = async () => {
    const db = await database();
    if (!db) fail(503, "Beat licensing requires persistent catalog storage.");
    return { beats: db.collection("beatLicenseSettings"), orders: db.collection("beatLicenseOrders") };
  };
  const json = async (request) => {
    let body = "";
    for await (const chunk of request) {
      body += chunk;
      if (Buffer.byteLength(body) > 24000) fail(413, "Request is too large.");
    }
    try { return JSON.parse(body); } catch { fail(400, "Invalid request."); }
  };
  const findBeat = (store, id) => (store.releases || []).find((release) => release.id === id && release.releaseType === "Beat / Instrumental");
  const publicBeat = (store, id) => {
    const release = findBeat(store, id);
    const artist = (store.artists || []).find((item) => item.id === release?.artistId);
    if (release?.status !== "approved" || !artist || (artist.status || "approved") !== "approved") fail(404, "Beat not found.");
    return { release, artist };
  };
  const filename = (id, kind) => path.join(privateDir, id + "." + EXTENSIONS[kind]);

  async function finish(session, { beats, orders }) {
    if (session.metadata?.checkoutType !== "beat_license" || session.payment_status !== "paid" || session.status !== "complete") fail(403, "Payment is not confirmed.");
    const id = session.metadata.orderId;
    const order = await orders.findOne({ _id: id });
    const pricing = order?.pricing && paidPricing(order.pricing, session);
    if (!order || order.releaseId !== session.metadata.releaseId ||
        (session.metadata.artistId && order.artistId !== session.metadata.artistId) || session.currency !== "usd" ||
        (order.pricing ? !pricing : order.offer.cents !== session.amount_total)) fail(403, "Payment does not match the order.");
    if (order.sessionId && order.sessionId !== session.id) fail(403, "Payment session does not match the order.");
    const paid = {
      sessionId: session.id, paidAt: order.paidAt || new Date(),
      email: text(session.customer_details?.email, 254),
      ...(pricing ? { pricing } : {}),
    };
    const saved = await orders.findOneAndUpdate({ _id: id, paidAt: { $exists: false } }, { $set: paid }, { returnDocument: "after" })
      || await orders.findOne({ _id: id });
    const update = { $unset: { pending: "" } };
    if (order.offer.key === "exclusive") update.$set = { sold: true };
    await recordSale(saved, session);
    await beats.updateOne({ _id: order.releaseId, "pending.id": id }, update);
    return saved;
  }

  async function settlePending(config, collections) {
    if (!config?.pending) return;
    const { id, expiresAt } = config.pending;
    const { beats, orders } = collections;
    const order = await orders.findOne({ _id: id });
    if (order?.sessionId) {
      const session = await stripe.checkout.sessions.retrieve(order.sessionId);
      if (session.payment_status === "paid") return finish(session, collections);
      if (session.status !== "expired") return;
    } else if (order || Date.now() < expiresAt * 1000) return;
    await beats.updateOne({ _id: config._id, "pending.id": id }, { $unset: { pending: "" } });
  }

  async function reconcilePending() {
    if (!stripe) return;
    const collections = await storage();
    const pending = collections.beats.find({ pending: { $exists: true } });
    for await (const config of pending) {
      try {
        await settlePending(config, collections);
      } catch (error) {
        console.error("Could not reconcile beat checkout:", error.name);
      }
    }
  }

  async function checkout(request, response, collections, store, internal) {
    if (!stripe) fail(503, "Beat checkout is not configured.");
    const body = await json(request);
    const { release, artist } = publicBeat(store, body.releaseId);
    const buyer = text(body.buyer, 120);
    if (!buyer || body.accepted !== true) fail(400, "Enter your name and accept the license terms.");
    const { beats, orders } = collections;
    await settlePending(await beats.findOne({ _id: release.id }), collections);
    const config = await beats.findOne({ _id: release.id });
    const offer = offers(config).find((item) => item.key === body.license);
    if (!offer) fail(409, "This license is unavailable.");
    if (config.revision !== body.revision) fail(409, "License details have changed. Reopen the license list and review the current offer.");
    if (offer.key === "exclusive" && config.legacyCheckoutUntil > new Date()) {
      fail(409, "Exclusive checkout will be available once earlier checkout links have expired.");
    }
    const cents = offer.key === "support" ? supportAmount(body.supportCents) : offer.cents;
    const orderOffer = { ...offer, cents };
    const pricing = quotePurchase(cents, "usd");
    if (pricing.advertisedTotal > 99999999) fail(400, "This price is outside the supported payment range.");
    if (!matchesQuote(body.pricing, pricing)) fail(409, "Price changed. Reopen the license list and review the current total.");
    const transfer = await payout(artist, pricing);
    const id = crypto.randomUUID();
    const access = crypto.randomBytes(32).toString("hex");
    const expiresAt = Math.floor(Date.now() / 1000) + 31 * 60;
    const lock = await beats.updateOne({ _id: release.id, artistId: artist.id, revision: config.revision, sold: { $ne: true }, pending: { $exists: false } },
      { $set: { pending: { id, expiresAt } } });
    if (!lock.modifiedCount) fail(409, "Another checkout is in progress or availability has changed.");
    const metadata = { ...checkoutMetadata?.(request, internal), checkoutType: "beat_license", orderId: id, releaseId: release.id, artistId: artist.id,
      stripeTransferDestination: transfer.transfer_data?.destination || "" };
    const files = Object.fromEntries(offer.kinds.map((key) => [key, config.files[key]]));
    try {
      await orders.insertOne({ _id: id, accessHash: hash(access), releaseId: release.id, artistId: artist.id,
        title: release.title, producer: artist.name || release.artistName || "Independent producer", buyer, offer: orderOffer, files, pricing, generalTerms: OVERALL_TERMS });
    } catch (error) {
      await beats.updateOne({ _id: release.id, "pending.id": id }, { $unset: { pending: "" } });
      throw error;
    }
    const site = origin(request);
    const session = await stripe.checkout.sessions.create({
      mode: "payment", payment_method_types: ["card"], expires_at: expiresAt, metadata,
      adaptive_pricing: { enabled: false }, ...taxCheckoutOptions(),
      payment_intent_data: { metadata, ...transfer },
      line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: pricing.advertisedTotal, ...checkoutTaxBehavior(),
        product_data: { name: `${release.title} - ${offer.name}`, description: checkoutPriceDescription(pricing, usd, "Beat license price") } } }],
      success_url: `${site}/marketplace/beats?purchase=${id}&session_id={CHECKOUT_SESSION_ID}#${access}`,
      cancel_url: `${site}/marketplace/beats?cancelled=${id}#${access}`,
    }, { idempotencyKey: id }).catch(async (error) => {
      if (error.type === "StripeInvalidRequestError") {
        await beats.updateOne({ _id: release.id, "pending.id": id }, { $unset: { pending: "" } });
      }
      throw error;
    });
    await orders.updateOne({ _id: id }, { $set: { sessionId: session.id } });
    recordActivity?.(request, {
      type: "checkout_started", activity: "Started beat license checkout", pathname: "/marketplace/beats",
      artistId: artist.id, artist: artist.name, releaseId: release.id, song: release.title, dedupeId: session.id,
    }, internal);
    sendJson(response, 200, { url: session.url });
  }

  async function buyerOrder(url, collections) {
    const id = url.searchParams.get("order");
    const key = url.searchParams.get("access") || "";
    if (!/^[a-f0-9-]{36}$/.test(id || "") || !/^[a-f0-9]{64}$/.test(key)) fail(404, "Purchase not found.");
    const order = await collections.orders.findOne({ _id: id, accessHash: hash(key) });
    if (!order) fail(404, "Purchase not found.");
    return order;
  }

  async function upload(source, response, collection, config, release, kind, size, originalName) {
    if (!Object.hasOwn(EXTENSIONS, kind)) fail(400, "Unknown file format.");
    const limit = kind === "preview" ? 10 * MiB : kind === "stems" ? STEM_LIMIT : 250 * MiB;
    if (!Number.isSafeInteger(size) || size < 4 || size > limit) {
      fail(413, `Choose a file under ${limit / MiB} MB.`);
    }
    const id = crypto.randomUUID();
    await fs.promises.mkdir(privateDir, { recursive: true, mode: 0o700 });
    const destination = filename(id, kind);
    try {
      let bytes = 0;
      let header = Buffer.alloc(0);
      await pipeline(source, async function* (source) {
        for await (const chunk of source) {
          bytes += chunk.length;
          if (bytes > limit || bytes > size) fail(413, "File exceeds the upload limit.");
          if (header.length < 12) header = Buffer.concat([header, chunk.subarray(0, 12 - header.length)]);
          yield chunk;
        }
      }, fs.createWriteStream(destination, { flags: "wx", mode: 0o600 }));
      const valid = kind === "stems" ? header.subarray(0, 4).equals(Buffer.from([80,75,3,4]))
        : kind === "wav" ? header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WAVE"
        : header.toString("ascii", 0, 3) === "ID3" || (header[0] === 255 && (header[1] & 224) === 224);
      if (!valid || bytes !== size) fail(400, "The file does not match the required format.");
      if (["mp3", "tagged"].includes(kind) && !await makeBeatPreview(destination)) {
        fail(400, "The original MP3 could not be read. Export it again as an MP3 and retry.");
      }
      const digest = await fileHash(destination);
      if (kind !== "preview" && kind !== "tagged" && config.files?.preview?.digest === digest) fail(400, "Upload a different file for the original audio.");
      if (uploadDir && ["mp3", "wav"].includes(kind)) {
        const publicFile = String(release.audioUrl || "").match(/^\/?uploads\/audio\/([\w.-]+)$/)?.[1];
        if (publicFile && publicFile !== "." && publicFile !== "..") {
          const legacyDigest = await fileHash(path.join(uploadDir, "audio", publicFile)).catch((error) => {
            if (error.code !== "ENOENT") throw error;
            return "";
          });
          if (legacyDigest === digest) fail(400, "This file is already public. Upload an original that is separate from the existing public audio.");
        }
      }
      if ((kind === "tagged" && config.files?.mp3?.digest === digest) ||
          (kind === "mp3" && config.files?.tagged?.digest === digest)) fail(400, "Upload a separate MP3 with your producer tag.");
      if (kind === "preview" && ["mp3", "wav"].some((key) => config.files?.[key]?.digest === digest)) fail(400, "Upload a separate preview file.");
      await saveFile(collection, config, kind, { id, digest, name: text(originalName, 200) });
    } catch (error) {
      await fs.promises.rm(destination, { force: true });
      throw error;
    }
    sendJson(response, 200, { ok: true });
  }

  async function saveFile(collection, config, kind, file) {
    const result = await collection.updateOne({
      _id: config._id, revision: config.revision, sold: { $ne: true }, pending: { $exists: false },
    }, { $set: { ["files." + kind]: file, revision: crypto.randomUUID() } });
    if (!result.modifiedCount) fail(409, "Settings changed or a checkout is in progress. Try again.");
  }

  const activeStemParts = new Set();
  async function uploadStemPart(request, response, collection, config, release, query) {
    const total = Number(query.get("total"));
    const offset = Number(query.get("offset"));
    const size = Number(request.headers["content-length"]);
    const token = query.get("token") || "";
    if (!Number.isSafeInteger(total) || total < 4 || total > STEM_LIMIT) fail(413, "Choose a stems ZIP up to 500 MB.");
    if (!/^[a-f0-9-]{36}$/.test(token) || !Number.isSafeInteger(offset) || offset < 0 || offset >= total ||
        offset % STEM_CHUNK || size !== Math.min(STEM_CHUNK, total - offset)) fail(400, "Invalid stems upload part.");

    const target = path.join(privateDir, `stems-${hash(config._id)}.part`);
    const metadata = target + ".json";
    if (activeStemParts.has(target)) fail(409, "A stems upload is already in progress. Try again.");
    activeStemParts.add(target);
    let accepted = false;
    try {
      if (offset === 0) {
        await fs.promises.mkdir(privateDir, { recursive: true, mode: 0o700 });
        await fs.promises.writeFile(metadata, JSON.stringify({ token, total }), { mode: 0o600 });
      } else {
        const prior = await fs.promises.readFile(metadata, "utf8").then(JSON.parse).catch(() => null);
        const stat = await fs.promises.stat(target).catch(() => null);
        if (prior?.token !== token || prior.total !== total || stat?.size !== offset) {
          fail(409, "The stems upload was interrupted. Select Upload stems ZIP to retry.");
        }
      }
      accepted = true;
      let received = 0;
      await pipeline(request, async function* (parts) {
        for await (const part of parts) {
          received += part.length;
          if (received > size) fail(413, "Stems upload part is too large.");
          yield part;
        }
      }, fs.createWriteStream(target, { flags: offset === 0 ? "w" : "a", mode: 0o600 }));
      if (received !== size) fail(400, "The stems upload part is incomplete.");
      if (offset + size === total) {
        await upload(fs.createReadStream(target), response, collection, config, release, "stems", total, query.get("name"));
        await fs.promises.rm(target, { force: true });
        await fs.promises.rm(metadata, { force: true });
      } else {
        sendJson(response, 200, { ok: true });
      }
    } catch (error) {
      if (accepted) {
        await fs.promises.rm(target, { force: true });
        await fs.promises.rm(metadata, { force: true });
      }
      throw error;
    } finally {
      activeStemParts.delete(target);
    }
  }

  let conversions = 0;
  async function generateMp3(response, collection, config) {
    if (config.files?.mp3) return sendJson(response, 200, { ok: true });
    const wav = config.files?.wav;
    if (!/^[a-f0-9-]{36}$/.test(wav?.id || "")) fail(400, "Upload the original WAV first.");
    if (conversions >= 2) fail(503, "Other MP3 conversions are in progress. Try again shortly.");
    const id = crypto.randomUUID();
    const destination = filename(id, "mp3");
    conversions += 1;
    try {
      const encoder = process.env.FFMPEG_PATH || require("ffmpeg-static");
      await runEncoder(encoder, [
        "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
        "-f", "wav", "-i", filename(wav.id, "wav"), "-map", "0:a:0",
        "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "320k", "-ac", "2",
        "-threads", "1", "-fs", String(250 * MiB), "-f", "mp3", "-n", destination,
      ], { timeout: 90000, maxBuffer: 64 * 1024 });
      await fs.promises.chmod(destination, 0o600);
      const stat = await fs.promises.stat(destination);
      if (stat.size >= 250 * MiB || !await makeBeatPreview(destination)) fail(422, "The WAV could not be converted to a usable MP3.");
      await saveFile(collection, config, "mp3", { id, digest: await fileHash(destination), name: "Generated from WAV.mp3" });
    } catch (error) {
      await fs.promises.rm(destination, { force: true });
      if (error.beatStatus) throw error;
      console.error("Beat MP3 conversion error:", error.code || error.name);
      fail(422, "The WAV is saved, but MP3 conversion failed. Try again or upload an MP3.");
    } finally {
      conversions -= 1;
    }
    sendJson(response, 200, { ok: true });
  }

  async function fileHash(file) {
    const digest = crypto.createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
    return digest.digest("hex");
  }

  async function originalPreview(files) {
    if (!/^[a-f0-9-]{36}$/.test(files?.mp3?.id || "")) return null;
    return makeBeatPreview(filename(files.mp3.id, "mp3")).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
  }

  async function streamFile(response, file, kind, name, privatePreview = false) {
    if (!file || !/^[a-f0-9-]{36}$/.test(file.id)) fail(404, "File not found.");
    const target = filename(file.id, kind);
    const stat = await fs.promises.stat(target).catch(() => null);
    if (!stat?.isFile()) fail(404, "File not found.");
    response.writeHead(200, { "Content-Type": { preview: "audio/mpeg", mp3: "audio/mpeg", tagged: "audio/mpeg", wav: "audio/wav", stems: "application/zip" }[kind],
      "Content-Length": stat.size, "X-Content-Type-Options": "nosniff", "Cache-Control": kind === "preview" && !privatePreview ? "no-cache" : "private, no-store",
      ...(name ? { "Content-Disposition": `attachment; filename="${name}.${EXTENSIONS[kind]}"` } : {}) });
    await pipeline(fs.createReadStream(target), response);
  }

  let playbackStreams = 0;
  async function streamFullListen(response, file, kind) {
    const source = filename(file.id, kind);
    const stat = await fs.promises.stat(source).catch(() => null);
    if (!stat?.isFile()) fail(404, "Listen unavailable.");
    if (playbackStreams >= 8) fail(503, "Playback is busy. Try the short preview or try again shortly.");

    const executable = process.env.FFMPEG_PATH || require("ffmpeg-static");
    if (!executable) fail(503, "Full playback is temporarily unavailable.");
    const encoder = spawn(executable, [
      "-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file",
      "-i", source, "-map", "0:a:0", "-map_metadata", "-1", "-vn",
      "-c:a", "libmp3lame", "-b:a", "64k", "-ac", "2", "-threads", "1", "-f", "mp3", "pipe:1",
    ], { stdio: ["ignore", "pipe", "ignore"], timeout: 45_000 });
    playbackStreams += 1;
    encoder.once("close", () => { playbackStreams -= 1; });
    encoder.once("error", (error) => encoder.stdout.destroy(error));

    try {
      const stream = encoder.stdout[Symbol.asyncIterator]();
      const first = await stream.next();
      if (first.done) fail(503, "Full playback is temporarily unavailable.");
      response.writeHead(200, {
        "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        "Accept-Ranges": "none",
      });
      await pipeline((async function* () {
        yield first.value;
        yield* stream;
      })(), response);
    } finally {
      encoder.kill();
    }
  }

  let stemJob;
  async function manageStems(request, response, url, beats) {
    if (!(await adminSession?.(request))) fail(403, "Store Manager login required.");
    const release = findBeat(await readStore(), url.searchParams.get("release"));
    if (!release) fail(404, "Beat not found.");
    const config = await beats.findOne({ _id: release.id, artistId: release.artistId });
    const action = url.pathname.split("/").pop();
    const name = String(release.title || "").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80) || "beat";
    if (request.method === "GET") {
      if (action === "wav") return streamFile(response, config?.files?.wav, "wav", name);
      if (action === "zip") return streamFile(response, config?.files?.stems, "stems", name + "-stems");
      if (action !== "stems") fail(404, "Unknown stems action.");
      return sendJson(response, 200, {
        wav: Boolean(config?.files?.wav), stems: Boolean(config?.files?.stems),
        sold: Boolean(config?.sold), limit: STEM_LIMIT, chunkSize: STEM_CHUNK, available: Boolean(process.env.STEM_PYTHON),
        job: stemJob?.releaseId === release.id ? stemJob.state : null,
      });
    }
    if (request.method !== "POST" || !["stems", "attach"].includes(action)) fail(405, "Method unavailable.");
    if (!config?.files?.wav) fail(400, "This beat has no saved original WAV.");
    if (config.files.stems) fail(409, "This beat already has a stems ZIP.");
    if (config.sold || config.pending) fail(409, "This beat is sold or has an active checkout.");
    if (action === "attach") {
      return uploadStemPart(request, response, beats, config, release, url.searchParams);
    }
    if (!process.env.STEM_PYTHON) fail(503, "Server separation is unavailable. Download the WAV and attach a generated ZIP.");
    if (stemJob?.state === "running") fail(409, "A stems job is already running.");
    const job = stemJob = { releaseId: release.id, state: "running" };
    void (async () => {
      const id = crypto.randomUUID();
      const destination = filename(id, "stems");
      try {
        await runEncoder(process.env.STEM_PYTHON, [
          path.join(__dirname, "scripts", "generate-beat-stems.py"), filename(config.files.wav.id, "wav"), destination,
        ], { timeout: 20 * 60 * 1000, maxBuffer: MiB });
        const { size } = await fs.promises.stat(destination);
        if (size < 4 || size > STEM_LIMIT) throw new Error("Generated ZIP exceeds the upload limit.");
        await fs.promises.chmod(destination, 0o600);
        const current = await beats.findOne({ _id: config._id, artistId: config.artistId });
        if (!current || current.files?.wav?.id !== config.files.wav.id || current.files.stems) {
          throw new Error("The source or stems changed during generation.");
        }
        await saveFile(beats, current, "stems", { id, digest: await fileHash(destination), name: name + "-generated-stems.zip" });
        job.state = "ready";
      } catch (error) {
        job.state = "failed";
        await fs.promises.rm(destination, { force: true }).catch(() => {});
        console.error("Store Manager stem generation failed:", error.code || error.name);
      }
    })();
    return sendJson(response, 202, { ok: true });
  }

  async function route(request, response, url, context) {
    const route = url.pathname.slice("/api/beats/".length);
    const method = request.method;
    if (method === "POST" && request.headers.origin) {
      const site = new URL(origin(request));
      const allowed = [site.origin];
      if (site.hostname === "musicbusinessarena.com") allowed.push("https://www.musicbusinessarena.com");
      if (!allowed.includes(request.headers.origin)) fail(403, "Open this page on MBA Music Hub.");
    }
    if (route === "support-quote" && method === "POST") {
      const { supportCents } = await json(request);
      return sendJson(response, 200, quotePurchase(supportAmount(supportCents), "usd"));
    }
    if (route === "webhook" && method === "POST") {
      const secret = process.env.STRIPE_BEAT_WEBHOOK_SECRET;
      if (!secret || !stripe) fail(503, "Stripe webhook is not configured.");
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) fail(413, "Webhook is too large.");
        chunks.push(chunk);
      }
      let event;
      try { event = stripe.webhooks.constructEvent(Buffer.concat(chunks), request.headers["stripe-signature"], secret); }
      catch { fail(400, "Invalid Stripe signature."); }
      const session = event.data.object;
      const paymentConfirmed = session.payment_status === "paid" &&
        ["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type);
      if (session.metadata?.checkoutType === "download" && recordDownload && paymentConfirmed) {
        const result = await recordDownload(session);
        if (result.status !== 200) fail(503, "Download purchase could not be recorded.");
      }
      if (session.metadata?.checkoutType === "support" && recordSupport && paymentConfirmed) {
        const result = await recordSupport(session);
        if (result.status !== 200) fail(503, "Artist support payment could not be recorded.");
      }
      if (session.metadata?.checkoutType === "beat_license") {
        const collections = await storage();
        const { beats } = collections;
        if (paymentConfirmed) await finish(session, collections);
        if (event.type === "checkout.session.expired") {
          await beats.updateOne({ _id: session.metadata.releaseId, "pending.id": session.metadata.orderId },
            { $unset: { pending: "" } });
        }
      }
      return sendJson(response, 200, { ok: true });
    }
    const collections = await storage();
    const { beats, orders } = collections;
    if (["manager/stems", "manager/attach", "manager/wav", "manager/zip"].includes(route)) return manageStems(request, response, url, beats);
    if (["receipt", "file", "cancel"].includes(route)) {
      if (method !== (route === "cancel" ? "POST" : "GET")) fail(405, "Method unavailable.");
      const order = await buyerOrder(url, collections);
      if (route === "cancel") {
        if (order.sessionId && !order.paidAt) {
          const session = await stripe.checkout.sessions.retrieve(order.sessionId);
          if (session.status === "open") await stripe.checkout.sessions.expire(session.id);
          await settlePending(await beats.findOne({ _id: order.releaseId }), collections);
        }
        return sendJson(response, 200, { ok: true });
      }
      if (route === "receipt") {
        const sessionId = url.searchParams.get("session_id");
        if (!sessionId || (order.sessionId && order.sessionId !== sessionId)) fail(403, "Purchase session does not match.");
        let paid = order;
        if (!order.paidAt) {
          if (!stripe) fail(503, "Payment verification is unavailable.");
          const session = await stripe.checkout.sessions.retrieve(sessionId);
          if (session.metadata?.orderId !== order._id) fail(403, "Purchase session does not match.");
          paid = await finish(session, collections);
        }
        return sendJson(response, 200, { title: paid.title, license: paid.offer.name, licenseKey: paid.offer.key, kinds: paid.offer.kinds, pricing: paid.pricing || { currency: "usd", totalAmountDue: paid.offer.cents } });
      }
      if (!order.paidAt) fail(403, "Payment is not confirmed.");
      const kind = url.searchParams.get("kind");
      if (kind === "pdf") {
        response.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "private, no-store",
          "Content-Disposition": 'attachment; filename="MBA-beat-license.pdf"' });
        return licensePdf(order, response);
      }
      if (!order.offer.kinds.includes(kind)) fail(404, "This file is unavailable for your license.");
      if (recordActivity && response.once) response.once("finish", () => {
        if ([200, 206].includes(response.statusCode)) recordActivity(request, {
          type: "download_delivered", activity: "Delivered beat license audio", pathname: "/api/beats/file",
          artistId: order.artistId, artist: order.producer, releaseId: order.releaseId, song: order.title,
          dedupeId: order._id + ":" + kind,
        }, context.internal === true);
      });
      return streamFile(response, order.files[kind], kind, (order.title || "beat").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80));
    }

    const store = await readStore();
    if (route === "checkout" && method === "POST") return checkout(request, response, collections, store, context.internal === true);
    if (route === "catalog" && method === "GET") {
      const releaseId = url.searchParams.get("release");
      const suspendedArtists = new Set((store.artists || []).filter((artist) => artist.status === "suspended").map((artist) => artist.id));
      const releases = new Map((store.releases || [])
        .filter((release) => release.status === "approved" && release.releaseType === "Beat / Instrumental" &&
          !suspendedArtists.has(release.artistId) && (!releaseId || release.id === releaseId))
        .map((release) => [release.id, release]));
      const ids = [...releases.keys()];
      const records = await beats.find({ _id: { $in: ids }, activatedAt: { $exists: true } }).toArray();
      return sendJson(response, 200, { beats: records.map((config) => ({
        releaseId: config._id, bpm: config.bpm, key: config.musicalKey, sold: !!config.sold,
        preview: hasPreview(config.files),
        allowComplimentaryFullListen: releases.get(config._id)?.allowComplimentaryFullListen === true &&
          Boolean(config.files?.mp3?.id || config.files?.wav?.id),
        licenseOptions: config.sold ? [] : licenseOptions(config).map((offer) => ({ ...offer, pricing: quotePurchase(offer.cents, "usd") })),
        offers: offers(config).map((offer) => ({
          ...offer, pricing: quotePurchase(offer.cents, "usd"), waiting: offer.key === "exclusive" && config.legacyCheckoutUntil > new Date(),
        })), revision: config.revision,
      })) });
    }
    const id = url.searchParams.get("release");
    if (route === "full-listen" && ["POST", "GET"].includes(method)) {
      const { release } = publicBeat(store, id);
      const files = (await activeSettings(id))?.files;
      const kind = files?.mp3 ? "mp3" : "wav";
      const original = files?.[kind];
      if (release.allowComplimentaryFullListen !== true || !/^[a-f0-9-]{36}$/.test(original?.id || "")) {
        if (method === "GET") fail(404, "Listen unavailable.");
        return sendJson(response, 200, { available: false });
      }
      const listens = (await database()).collection("beatFullListens");
      if (method === "POST") {
        const { browser } = await json(request);
        if (typeof browser !== "string" || !/^[a-f0-9-]{36}$/.test(browser)) fail(400, "Invalid browser identifier.");
        const source = await fs.promises.stat(filename(original.id, kind)).catch(() => null);
        if (!source?.isFile()) return sendJson(response, 200, { available: false });
        const token = crypto.randomUUID();
        const expiry = new Date(Date.now() + 120000);
        const result = await listens.updateOne({
          _id: hash(JSON.stringify([id, browser])),
          expiry: { $lte: new Date() },
        }, { $set: { token: hash(token), expiry } }, { upsert: true }).catch((error) => {
          if (error.code !== 11000) throw error;
          return {};
        });
        return sendJson(response, 200, (result.upsertedCount || result.modifiedCount) ? { available: true, token } : { available: false });
      }
      const token = url.searchParams.get("token");
      const browser = url.searchParams.get("browser");
      if (!/^[a-f0-9-]{36}$/.test(token || "") || !/^[a-f0-9-]{36}$/.test(browser || "")) fail(404, "Listen unavailable.");
      const claim = await listens.updateOne({ _id: hash(JSON.stringify([id, browser])), token: hash(token), expiry: { $gt: new Date() } },
        { $unset: { token: "", expiry: "" } });
      if (!claim.modifiedCount) fail(404, "Listen unavailable.");
      return streamFullListen(response, original, kind);
    }
    if (route === "preview" && method === "GET") {
      publicBeat(store, id);
      const files = (await activeSettings(id))?.files;
      const custom = /^[a-f0-9-]{36}$/.test(files?.preview?.id || "") &&
        await makeBeatPreview(filename(files.preview.id, "preview"), { custom: true }).catch((error) => {
          if (error.code !== "ENOENT") throw error;
          return null;
        });
      const clip = custom || await originalPreview(files);
      if (!clip) fail(404, "Preview not found.");
      response.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": clip.length,
        "X-Content-Type-Options": "nosniff", "Cache-Control": "no-cache" });
      return response.end(clip);
    }
    if (!["settings", "update-legacy-prices", "upload", "stem-part", "generate-mp3", "saved-preview"].includes(route)) fail(404, "Beat endpoint not found.");
    const session = artistSession(request)?.session;
    if (!session || !store.artistAccounts?.some((account) => account.id === session.accountId && account.emailVerified)) fail(403, "Sign in with a verified artist account.");
    if (route === "settings" && method === "GET") {
      const releases = (store.releases || []).filter((release) => release.artistId === session.artistId && release.releaseType === "Beat / Instrumental");
      const records = await beats.find({ artistId: session.artistId }).toArray();
      return sendJson(response, 200, { tiers: TIERS, supportDefault: supportEnabled({ artistId: session.artistId }), stemLimit: STEM_LIMIT, stemChunkSize: STEM_CHUNK, releases: releases.map(({ id, title }) => ({ id, title })),
        records: records.map((record) => ({ releaseId: record._id, bpm: record.bpm, musicalKey: record.musicalKey,
          sold: !!record.sold, supportEnabled: supportEnabled(record), licenses: pricedSettings(record.licenses),
          startingPrice: startingPrice(record),
          files: Object.keys(record.files || {}),
          ...(url.searchParams.get("bulk") === "1" ? {
            audioDigests: Object.fromEntries(["mp3", "wav"].filter((kind) => record.files?.[kind]?.digest)
              .map((kind) => [kind, record.files[kind].digest])),
          } : {}),
          fileNames: Object.fromEntries(Object.entries(record.files || {}).map(([kind, file]) => [kind, file.name || ""])) })) });
    }
    if (route === "update-legacy-prices") {
      if (method !== "POST") fail(405, "Method unavailable.");
      const ids = (store.releases || [])
        .filter((release) => release.artistId === session.artistId && release.status === "approved" &&
          release.releaseType === "Beat / Instrumental").map((release) => release.id);
      const records = await beats.find({ _id: { $in: ids }, artistId: session.artistId,
        activatedAt: { $exists: true }, sold: { $ne: true } }).toArray();
      const results = { updated: 0, skipped: 0 };
      for (let record of records) {
        if (record.pending && stripe) {
          await settlePending(record, collections);
          record = await beats.findOne({ _id: record._id, artistId: session.artistId });
        }
        if (!record || record.sold) continue;
        const changes = Object.entries(LEGACY_PRICES)
          .filter(([key, cents]) => record.licenses?.[key]?.cents === cents);
        if (!changes.length) continue;
        // Change only saved prices. An existing Stripe session keeps its order snapshot.
        const saved = await beats.updateOne({
          _id: record._id, artistId: session.artistId, revision: record.revision, sold: { $ne: true },
          ...Object.fromEntries(changes.map(([key, cents]) => [`licenses.${key}.cents`, cents])),
          pending: { $exists: false },
        }, { $set: {
          ...Object.fromEntries(changes.map(([key]) => [`licenses.${key}.cents`, TIERS[key].cents])),
          revision: crypto.randomUUID(),
        } });
        results[saved.modifiedCount ? "updated" : "skipped"]++;
      }
      return sendJson(response, 200, results);
    }
    const release = findBeat(store, id);
    if (!release || release.artistId !== session.artistId) fail(404, "Beat not found.");
    if (route === "saved-preview" && method === "GET") {
      const config = await beats.findOne({ _id: id, artistId: session.artistId });
      return streamFile(response, config?.files?.preview, "preview", undefined, true);
    }
    if (method !== "POST") fail(405, "Method unavailable.");
    await beats.updateOne({ _id: id }, { $setOnInsert: { artistId: session.artistId, revision: crypto.randomUUID() } }, { upsert: true });
    let config = await beats.findOne({ _id: id, artistId: session.artistId });
    if (config?.pending && stripe) {
      await settlePending(config, collections);
      config = await beats.findOne({ _id: id, artistId: session.artistId });
    }
    if (!config || config.sold) fail(409, "This beat is unavailable for editing or its exclusive license was sold.");
    if (config.pending) fail(409, "This beat has an open checkout. Try saving again once it completes or expires.");
    if (route === "upload") return upload(request, response, beats, config, release, url.searchParams.get("kind"), Number(request.headers["content-length"]), url.searchParams.get("name"));
    if (route === "stem-part") return uploadStemPart(request, response, beats, config, release, url.searchParams);
    if (route === "generate-mp3") return generateMp3(response, beats, config);
    const body = await json(request);
    const next = { ...settings(body, config.licenses), supportEnabled: (body.supportEnabled ?? supportEnabled(config)) === true };
    if (!config.activatedAt && offers({ ...config, ...next }).length) {
      if (!config.files?.preview && !await originalPreview(config.files)) {
        fail(400, "The original MP3 could not be used for a preview. Re-upload it or add a custom MP3 preview.");
      }
      next.activatedAt = new Date();
      if (release.audioUrl && !String(release.audioUrl).startsWith("/api/beats/preview?")) {
        next.legacyCheckoutUntil = new Date(Date.now() + 24 * 3600000);
      }
    }
    const saved = await beats.updateOne({ _id: id, revision: config.revision, pending: { $exists: false }, sold: { $ne: true } },
      { $set: { ...next, revision: crypto.randomUUID() } });
    if (!saved.modifiedCount) fail(409, "Settings changed. Reload and try again.");
    return sendJson(response, 200, { ok: true, supportEnabled: next.supportEnabled, licenses: pricedSettings(next.licenses),
      startingPrice: startingPrice({ ...config, ...next }),
    });
  }

  const handle = async (request, response, url, context = {}) => {
    try { await route(request, response, url, context); }
    catch (error) {
      if (response.headersSent) return response.destroy();
      if (!error.beatStatus) console.error("Beat licensing error:", error.name);
      sendJson(response, error.beatStatus || 503, { error: error.beatStatus ? error.message : "Beat licensing is temporarily unavailable." });
    }
  };
  async function activeSettings(id) {
    const db = await database();
    return db && db.collection("beatLicenseSettings").findOne({ _id: id, activatedAt: { $exists: true } });
  }

  return {
    handle,
    reconcilePending,
    usesLicenses: async (id) => Boolean(await activeSettings(id)),
    canPublish: async (id) => {
      const config = await activeSettings(id);
      return Boolean(config?.sold || offers(config).length);
    },
  };
}

module.exports = { createBeatLicenses, offers, settings, licensePdf, TIERS, OVERALL_TERMS };
