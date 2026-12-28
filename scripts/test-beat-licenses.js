const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { test } = require("node:test");
const { Readable, PassThrough } = require("node:stream");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { createBeatLicenses, offers, settings, TIERS } = require("../beat-licenses");

function collection() {
  const rows = new Map();
  const matches = (row, query) => row && Object.entries(query).every(([key, expected]) => {
    const value = key.split(".").reduce((item, field) => item?.[field], row);
    if (expected && typeof expected === "object") {
      if ("$exists" in expected) return (value !== undefined) === expected.$exists;
      if ("$ne" in expected) return value !== expected.$ne;
      if ("$in" in expected) return expected.$in.includes(value);
      if ("$gt" in expected) return value > expected.$gt;
      if ("$lte" in expected) return value <= expected.$lte;
    }
    return value === expected;
  });
  function update(query, changes) {
    const row = rows.get(query._id);
    if (!matches(row, query)) return null;
    for (const [path, value] of Object.entries(changes.$set || {})) {
      const fields = path.split(".");
      const field = fields.pop();
      const target = fields.reduce((object, key) => object[key] ??= {}, row);
      target[field] = value;
    }
    for (const key of Object.keys(changes.$unset || {})) delete row[key];
    return structuredClone(row);
  }
  return {
    rows,
    findOne: async (query) => structuredClone([...rows.values()].find((row) => matches(row, query))),
    find: (query) => {
      const results = () => structuredClone([...rows.values()].filter((row) => matches(row, query)));
      return {
        toArray: async () => results(),
        async *[Symbol.asyncIterator]() { yield* results(); },
      };
    },
    insertOne: async (row) => rows.set(row._id, structuredClone(row)),
    updateOne: async (query, changes, options) => {
      if (options?.upsert && !rows.has(query._id)) {
        rows.set(query._id, { _id: query._id, ...structuredClone(changes.$setOnInsert || changes.$set) });
        return { upsertedCount: 1 };
      }
      return { modifiedCount: update(query, changes) ? 1 : 0, upsertedCount: 0 };
    },
    findOneAndUpdate: async (query, changes) => update(query, changes),
  };
}

test("Beat No 1 offers use producer prices and only promise available formats", () => {
  const config = { files: { preview: {}, mp3: {}, wav: {} }, ...settings({
    bpm: 100, musicalKey: "A minor",
    licenses: Object.fromEntries(Object.keys(TIERS).map((key) => [key, { enabled: true }])),
  }) };
  assert.deepEqual(offers(config).map(({ cents }) => cents), [499, 999, 29999]);
  assert.deepEqual(offers(config).find((offer) => offer.key === "exclusive").kinds, ["mp3", "wav"]);
  const legacyConfig = { files: config.files, licenses: { unlimited: { enabled: true, cents: 7999, terms: "Legacy terms" } } };
  assert.deepEqual(offers(legacyConfig)[0].kinds, ["mp3", "wav"]);
  config.files.stems = {};
  assert.deepEqual(offers(config).map(({ cents }) => cents), [499, 999, 2499, 29999]);
  for (const key of ["unlimited", "exclusive"]) {
    assert.deepEqual(offers(config).find((offer) => offer.key === key).kinds, ["mp3", "wav", "stems"]);
  }
  delete config.files.wav;
  config.licenses.basic.enabled = false;
  assert.deepEqual(offers(config).map(({ key, kinds }) => ({ key, kinds })), [
    { key: "exclusive", kinds: ["mp3", "stems"] },
  ]);
  delete config.files.stems;
  assert.deepEqual(offers(config)[0].kinds, ["mp3"]);
  delete config.files.mp3;
  assert.deepEqual(offers(config), []);
  assert.deepEqual(offers({ ...config, sold: true }), []);
  assert.throws(() => settings({ bpm: 900 }), /BPM/);
  assert.throws(() => settings({ licenses: { basic: { cents: 1 } } }), /prices/);
});

test("Beat No 1 checkout uses saved prices, serializes sales, and honors older receipts after exclusive", async () => {
  const previousSecret = process.env.STRIPE_BEAT_WEBHOOK_SECRET;
  delete process.env.STRIPE_BEAT_WEBHOOK_SECRET;
  const privateDir = await mkdtemp(path.join(tmpdir(), "mba-beat-test-"));
  try {
    const beats = collection();
    const orders = collection();
    const sessionById = new Map();
    const sales = new Set();
    const release = { id: "beat-no-1", title: "Beat No 1", releaseType: "Beat / Instrumental", status: "approved", artistId: "producer-a" };
    const originalId = "12345678-1234-1234-1234-123456789abc";
    const frame = Buffer.alloc(417);
    frame.writeUInt32BE(0xfffb9000);
    const original = Buffer.concat(Array(1600).fill(frame));
    await writeFile(path.join(privateDir, originalId + ".mp3"), original);
    beats.rows.set(release.id, {
      _id: release.id, artistId: release.artistId, revision: "r1",
      files: { mp3: { id: originalId }, wav: { id: "wav" } },
      licenses: { basic: { enabled: true, cents: 1999, terms: "Test basic terms" }, exclusive: { enabled: true, cents: 29999, terms: "Test exclusive terms" } },
    });
    const site = "https://musicbusinessarena.com";
    const service = createBeatLicenses({
      database: async () => ({ collection: (name) => name === "beatLicenseSettings" ? beats : orders }),
      readStore: async () => ({ releases: [release], artists: [{ id: release.artistId, name: "CrownBeatz" }],
        artistAccounts: [{ id: "verified", emailVerified: true }] }),
      artistSession: (request) => request.headers.owner ? { session: { artistId: release.artistId, accountId: "verified" } } : null,
      origin: () => site, privateDir, payout: () => ({}),
      recordSale: async (_, session) => { sales.add(session.id); },
      sendJson: (response, status, body) => Object.assign(response, { status, body }),
      stripe: { checkout: { sessions: {
        create: async (params) => {
          const id = "test_" + (sessionById.size + 1);
          sessionById.set(id, { id, metadata: params.metadata, amount_total: params.line_items[0].price_data.unit_amount,
            currency: "usd", status: "open", payment_status: "unpaid", success: new URL(params.success_url) });
          return { id, url: "https://checkout.stripe.com/" + id };
        },
        retrieve: async (id) => ({...sessionById.get(id)}),
      } } },
    });
    const call = async (route, body, headers = {}) => {
      const raw = Buffer.isBuffer(body);
      const req = Readable.from(body ? [raw ? body : JSON.stringify(body)] : []);
      Object.assign(req, { headers: raw ? { ...headers, "content-length": body.length } : headers,
        method: body ? "POST" : "GET" });
      const res = {
        writeHead(status, headers) { Object.assign(this, { status, headers }); },
        end(body) { this.body = body; },
      };
      await service.handle(req, res, new URL("/api/beats/" + route, site));
      return res;
    };
    const stemsZip = Buffer.from("UEsDBBQAAAAAAAk4kF1JL6ubDQAAAA0AAAAJAAAAc3RlbXMudHh0Rml4dHVyZSBzdGVtc1BLAQIUAxQAAAAAAAk4kF1JL6ubDQAAAA0AAAAJAAAAAAAAAAAAAACAAQAAAABzdGVtcy50eHRQSwUGAAAAAAEAAQA3AAAANAAAAAAA", "base64");
    const uploadRoute = "upload?release=" + release.id + "&kind=stems";
    assert.equal((await call(uploadRoute, stemsZip)).status, 403);
    assert.equal((await call(uploadRoute, stemsZip, { owner: true })).status, 200);
    const stemPart = `stem-part?release=${release.id}&token=${originalId}&offset=0&total=${stemsZip.length}&name=original-stems.zip`;
    assert.equal((await call(stemPart, stemsZip, { owner: true })).status, 200);

    const config = beats.rows.get(release.id);
    const savedFiles = { ...config.files };
    const sourceWav = Buffer.alloc(44 + 44100 * 2);
    sourceWav.write("RIFF", 0);
    sourceWav.writeUInt32LE(sourceWav.length - 8, 4);
    sourceWav.write("WAVEfmt ", 8);
    sourceWav.writeUInt32LE(16, 16);
    sourceWav.writeUInt16LE(1, 20);
    sourceWav.writeUInt16LE(1, 22);
    sourceWav.writeUInt32LE(44100, 24);
    sourceWav.writeUInt32LE(88200, 28);
    sourceWav.writeUInt16LE(2, 32);
    sourceWav.writeUInt16LE(16, 34);
    sourceWav.write("data", 36);
    sourceWav.writeUInt32LE(sourceWav.length - 44, 40);
    delete config.files.mp3;
    const wavUpload = await call("upload?release=" + release.id + "&kind=wav", sourceWav, { owner: true });
    assert.equal(wavUpload.status, 200);
    const converted = await call("generate-mp3?release=" + release.id, Buffer.alloc(0), { owner: true });
    assert.equal(converted.status, 200, converted.body?.error);
    assert.ok(config.files.mp3.id);
    assert.notEqual(config.files.wav.id, savedFiles.wav.id);
    config.files = savedFiles;

    const ownerSettings = await call("settings", undefined, { owner: true });
    assert.ok(ownerSettings.body.records[0].files.includes("stems"));
    assert.equal(ownerSettings.body.records[0].fileNames.stems, "original-stems.zip");
    assert.equal((await call("saved-preview?release=" + release.id)).status, 403);

    const saved = await call("settings?release=" + release.id, { bpm: 92, musicalKey: "A minor", licenses: {
      basic: { enabled: true, cents: 2400, terms: "Producer-supplied terms" },
      premium: { enabled: true, cents: 4500, terms: TIERS.premium.terms },
      unlimited: { enabled: true, cents: 8400, terms: TIERS.unlimited.terms },
      exclusive: { enabled: true, cents: 33000, terms: "Test exclusive terms" },
    } }, { owner: true });
    assert.equal(saved.status, 200);
    assert.equal(await service.canPublish(release.id), true);
    const beatConfig = beats.rows.get(release.id);
    // An older custom preview must not override the beginning of the original MP3.
    beatConfig.files.preview = { id: "unused-custom-preview" };
    const preview = await call("preview?release=" + release.id);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers["Content-Type"], "audio/mpeg");
    const framesInThirtySeconds = Math.floor(44100 * 30 / 1152);
    assert.deepEqual(preview.body, original.subarray(0, framesInThirtySeconds * frame.length));
    delete beatConfig.files.preview;
    const wav = beatConfig.files.wav;
    delete beatConfig.files.wav;
    const mp3Only = (await call("catalog")).body.beats[0];
    assert.deepEqual(mp3Only.licenseOptions.map(({ key }) => key), ["basic", "premium", "unlimited", "exclusive"]);
    assert.deepEqual(mp3Only.offers.map(({ key }) => key), ["basic", "exclusive"]);
    assert.match(mp3Only.licenseOptions[1].unavailable, /WAV not available/);
    assert.match(mp3Only.licenseOptions[2].unavailable, /WAV.*not available/);
    assert.equal((await call("checkout", {
      releaseId: release.id, revision: mp3Only.revision, license: "premium", buyer: "Fixture Buyer", accepted: true,
    })).status, 409);
    beatConfig.files.wav = wav;
    const catalog = (await call("catalog")).body.beats[0];
    assert.equal(catalog.bpm, 92);
    assert.equal(catalog.key, "A minor");
    assert.deepEqual(catalog.offers.map(({ cents }) => cents), [2400, 4500, 8400, 33000]);
    assert.deepEqual(catalog.offers[2].kinds, ["mp3", "wav", "stems"]);
    assert.equal(catalog.offers[0].terms, "Producer-supplied terms");
    const checkout = (license, pricing = catalog.offers.find((offer) => offer.key === license)?.pricing) =>
      call("checkout", { releaseId: release.id, revision: catalog.revision, license, buyer: "Fixture Buyer", accepted: true, pricing, cents: 1 });
    const receipt = (id, access) => {
      const session = sessionById.get(id);
      return call("receipt?" + new URLSearchParams({ order: session.metadata.orderId, access: access || session.success.hash.slice(1), session_id: id }));
    };
    const complete = (session) => Object.assign(session, { status: "complete", payment_status: "paid", customer_details: { email: "buyer@example.com" } });
    assert.equal((await call("settings")).status, 403);
    assert.equal((await checkout("basic", { ...catalog.offers[0].pricing, advertisedTotal: 1 })).status, 409);
    assert.equal((await checkout("basic")).status, 200);
    assert.equal(sessionById.get("test_1").amount_total, 2503);
    assert.equal((await checkout("exclusive")).status, 409);
    assert.equal((await receipt("test_1")).status, 403);
    assert.equal((await receipt("test_1", "f".repeat(64))).status, 404);
    complete(sessionById.get("test_1"));
    const basicReceipt = (await receipt("test_1")).body;
    assert.deepEqual(basicReceipt.kinds, ["mp3"]);
    assert.equal(basicReceipt.pricing.paymentProcessingFee, 103);
    assert.equal(basicReceipt.pricing.totalAmountDue, 2503);
    const repriced = await call("settings?release=" + release.id, {
      bpm: 92, musicalKey: "A minor",
      licenses: { ...saved.body.licenses, basic: { ...saved.body.licenses.basic, cents: 299 } },
    }, { owner: true });
    assert.equal(repriced.status, 200);
    assert.equal(repriced.body.startingPrice, 339);
    assert.equal(repriced.body.licenses.basic.pricing.paymentProcessingFee, 40);
    const freshCatalog = (await call("catalog?release=" + release.id)).body.beats[0];
    assert.equal(freshCatalog.offers[0].pricing.advertisedTotal, 339);
    assert.equal((await call("catalog?release=another-beat")).body.beats.length, 0);
    assert.equal((await checkout("basic")).status, 409);
    assert.equal((await receipt("test_1")).body.pricing.totalAmountDue, 2503);
    catalog.revision = freshCatalog.revision;
    beats.rows.get(release.id).licenses.premium.cents = 3999;
    const patch = await call("update-legacy-prices", {}, { owner: true });
    assert.deepEqual(patch.body, { updated: 1, skipped: 0 });
    const afterPatch = (await call("catalog?release=" + release.id)).body.beats[0];
    assert.deepEqual(afterPatch.offers.map(({ cents }) => cents), [299, 999, 8400, 33000]);
    assert.equal(afterPatch.offers[1].terms, TIERS.premium.terms);
    assert.deepEqual((await call("update-legacy-prices", {}, { owner: true })).body, { updated: 0, skipped: 0 });
    const supportBody = { releaseId: release.id, license: "support", buyer: "Fixture Buyer", accepted: true };
    assert.equal((await call("checkout", supportBody)).status, 409);
    assert.equal((await call("support-quote", { supportCents: 0 })).status, 400);
    assert.equal((await call("support-quote", { supportCents: 99 })).status, 400);
    const savedMp3Config = beats.rows.get(release.id);
    const crownBeats = { ...savedMp3Config, artistId: "artist-crownbeats-my32slvz", supportEnabled: undefined };
    assert.deepEqual(offers(crownBeats).find(({ key }) => key === "support").kinds, ["mp3"]);
    assert.ok(!offers({ ...crownBeats, supportEnabled: false }).some(({ key }) => key === "support"));
    savedMp3Config.supportEnabled = true;
    const existingOffer = (await call("catalog")).body.beats[0].offers.find(({ key }) => key === "support");
    assert.deepEqual(existingOffer.kinds, ["mp3"]);
    assert.equal((await call("checkout", {
      ...supportBody, revision: savedMp3Config.revision, supportCents: 100, pricing: existingOffer.pricing,
    })).status, 200);
    const supportPayment = sessionById.get("test_2");
    const orderAccess = new URLSearchParams({ order: supportPayment.metadata.orderId,
      access: supportPayment.success.hash.slice(1) });
    for (const kind of ["mp3", "pdf"]) assert.equal((await call("file?" + orderAccess + "&kind=" + kind)).status, 403);
    complete(supportPayment);
    supportPayment.amount_total--;
    assert.equal((await receipt("test_2")).status, 403);
    assert.equal((await call("file?" + orderAccess + "&kind=mp3")).status, 403);
    supportPayment.amount_total++;
    assert.equal((await receipt("test_2")).body.licenseKey, "support");
    assert.deepEqual(await download("mp3", sessionById.get("test_2")), original);
    const taggedId = "12345678-1234-1234-1234-123456789aaa";
    const tagged = Buffer.from(original);
    tagged[tagged.length - 1] = 1;
    await writeFile(path.join(privateDir, taggedId + ".mp3"), tagged);
    const configWithSupport = beats.rows.get(release.id);
    configWithSupport.files.tagged = { id: taggedId };
    configWithSupport.supportEnabled = true;
    const supportCatalog = (await call("catalog")).body.beats[0];
    const support = supportCatalog.licenseOptions.find(({ key }) => key === "support");
    assert.deepEqual(support.kinds, ["tagged"]);
    const quote = (await call("support-quote", { supportCents: 275 })).body;
    assert.equal(quote.productSubtotal, 275);
    const beginSupport = (supportCents, pricing) => call("checkout", {
      ...supportBody, revision: supportCatalog.revision, supportCents, pricing,
    });
    assert.equal((await beginSupport(0, quote)).status, 400);
    assert.equal((await beginSupport(100, quote)).status, 409);
    assert.equal((await beginSupport(275, quote)).status, 200);
    assert.equal(sessionById.get("test_3").amount_total, quote.advertisedTotal);
    assert.equal((await receipt("test_3")).status, 403);
    complete(sessionById.get("test_3"));
    assert.deepEqual((await receipt("test_3")).body.kinds, ["tagged"]);
    const supportSession = sessionById.get("test_3");
    const restricted = new URLSearchParams({ order: supportSession.metadata.orderId,
      access: supportSession.success.hash.slice(1), kind: "mp3" });
    assert.equal((await call("file?" + restricted)).status, 404);
    assert.deepEqual(await download("tagged", supportSession), tagged);
    assert.equal((await download("pdf", supportSession)).subarray(0, 5).toString(), "%PDF-");

    catalog.revision = afterPatch.revision;
    const attempts = await Promise.all([checkout("exclusive"), checkout("exclusive")]);
    assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 409]);
    assert.equal(sessionById.get("test_4").amount_total, 34016);
    complete(sessionById.get("test_4"));
    await service.reconcilePending();
    assert.equal(beats.rows.get(release.id).sold, true);
    assert.equal((await checkout("basic")).status, 409);
    assert.deepEqual((await receipt("test_4")).body.kinds, ["mp3", "wav", "stems"]);
    assert.deepEqual((await receipt("test_1")).body.kinds, ["mp3"]);
    async function download(kind, session = sessionById.get("test_1")) {
      const request = Object.assign(Readable.from([]), { headers: {}, method: "GET" });
      const output = new PassThrough();
      output.writeHead = (status) => { output.status = status; output.headersSent = true; };
      const bytes = [];
      output.on("data", (chunk) => bytes.push(chunk));
      const finished = new Promise((resolve) => output.on("end", resolve));
      const query = new URLSearchParams({ order: session.metadata.orderId, access: session.success.hash.slice(1), kind });
      await service.handle(request, output, new URL("/api/beats/file?" + query, site));
      await finished;
      assert.equal(output.status, 200);
      return Buffer.concat(bytes);
    }
    assert.deepEqual(await download("mp3"), original);
    assert.equal((await download("pdf")).subarray(0, 5).toString(), "%PDF-");
    assert.deepEqual(await download("stems", sessionById.get("test_4")), stemsZip);
    assert.equal(sales.size, 4);
  } finally {
    await rm(privateDir, { recursive: true, force: true });
    if (previousSecret === undefined) delete process.env.STRIPE_BEAT_WEBHOOK_SECRET;
    else process.env.STRIPE_BEAT_WEBHOOK_SECRET = previousSecret;
  }
});

test("an opted-in beat grants a single private full listen per browser and prefers its custom preview", async () => {
  const privateDir = await mkdtemp(path.join(tmpdir(), "mba-beat-listen-"));
  try {
    const beats = collection();
    const listens = collection();
    const artist = { id: "producer-a" };
    const beat = { id: "beat", releaseType: "Beat / Instrumental", artistId: artist.id, status: "approved" };
    const mp3 = "00000000-0000-4000-8000-000000000001";
    const custom = "00000000-0000-4000-8000-000000000002";
    const browser = "00000000-0000-4000-8000-000000000003";
    const frame = Buffer.alloc(417);
    frame.writeUInt32BE(0xfffb9000);
    const encoder = process.env.FFMPEG_PATH || require("ffmpeg-static");
    const original = execFileSync(encoder, [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
      "-t", "1", "-c:a", "libmp3lame", "-b:a", "192k", "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3", "pipe:1",
    ]);
    const preview = Buffer.concat(Array(50).fill(frame));
    await writeFile(path.join(privateDir, mp3 + ".mp3"), original);
    await writeFile(path.join(privateDir, custom + ".mp3"), preview);
    beats.rows.set(beat.id, { _id: beat.id, activatedAt: true, files: { mp3: { id: mp3 }, preview: { id: custom } } });
    const origin = "https://musicbusinessarena.com";
    const service = createBeatLicenses({
      database: async () => ({ collection: (name) => name === "beatLicenseSettings" ? beats : listens }),
      privateDir,
      readStore: async () => ({ releases: [beat], artists: [artist] }),
      origin: () => origin,
      sendJson: (response, status, body) => { response.status = status; response.end(JSON.stringify(body)); },
    });
    async function call(route, body) {
      const request = Readable.from(body ? [JSON.stringify(body)] : []);
      Object.assign(request, { headers: {}, method: body ? "POST" : "GET" });
      const response = new PassThrough();
      const parts = [];
      response.on("data", (part) => parts.push(part));
      response.writeHead = (status, headers) => Object.assign(response, { status, headers });
      await service.handle(request, response, new URL("/api/beats/" + route, origin));
      const data = Buffer.concat(parts);
      return { ...response, data, json: () => JSON.parse(data) };
    }
    const route = "full-listen?release=beat";
    assert.deepEqual((await call(route, { browser })).json(), { available: false });
    assert.equal((await call("catalog")).json().beats[0].allowComplimentaryFullListen, false);
    beat.allowComplimentaryFullListen = true;
    assert.equal((await call("catalog")).json().beats[0].allowComplimentaryFullListen, true);
    const claims = await Promise.all([call(route, { browser }), call(route, { browser })]);
    const available = claims.map((claim) => claim.json()).filter((claim) => claim.available);
    assert.equal(available.length, 1);
    const url = route + "&browser=" + browser + "&token=" + available[0].token;
    const full = await call(url);
    assert.equal(full.status, 200);
    assert.equal(full.headers["Cache-Control"], "private, no-store");
    assert.equal(full.headers["Content-Disposition"], undefined);
    assert.notDeepEqual(full.data, original);
    assert.ok(full.data.length > 0);
    assert.equal(full.headers["Accept-Ranges"], "none");
    assert.equal((await call(url)).status, 404);
    assert.deepEqual((await call(route, { browser })).json(), { available: false });
    assert.deepEqual((await call("preview?release=beat")).data, preview);
    delete beats.rows.get(beat.id).files.preview;
    const fallback = await call("preview?release=beat");
    assert.equal(fallback.status, 200);
    assert.ok(fallback.data.length > 0 && fallback.data.length < original.length);
    const freshBrowser = await call(route, { browser: "00000000-0000-4000-8000-000000000004" });
    assert.equal(freshBrowser.json().available, true);
    beat.allowComplimentaryFullListen = false;
    assert.equal((await call(route + "&browser=00000000-0000-4000-8000-000000000004&token=" + freshBrowser.json().token)).status, 404);
  } finally {
    await rm(privateDir, { recursive: true, force: true });
  }
});
