const { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } = require("node:crypto");
const { isIP } = require("node:net");
const { boundedInt, csv, nonPublic } = require("./traffic-model");

const DAY = 86400000;
const EXPORT_LIMIT = 250;
const EVIDENCE = "securityIpEvidence";
const ACCESS = "securityIpAccessAudit";
const RETAINED_KINDS = new Set(["Page request", "Alert", "Authentication", "Access denied", "Rate limit", "Download request", "Account or admin action"]);

function evidenceError(status, message) {
  return Object.assign(new Error(message), { status });
}

function investigationAccount(sessionAccountId, accounts, canInvestigate) {
  if (!sessionAccountId) return null;
  const sharedSession = sessionAccountId === "legacy-admin";
  const account = accounts.find((item) => item.role === "store-manager" && (
    sharedSession ? item.ownerAccount === true && item.id === "store-manager-owner" : item.id === sessionAccountId
  ));
  return account && canInvestigate(account.id) ? account : null;
}

function createSecurityEvidence({ database, env = process.env }) {
  const keyId = env.SECURITY_EVIDENCE_KEY_ID || "v1";
  const keys = new Map();
  try {
    for (const [id, hex] of Object.entries(JSON.parse(env.SECURITY_EVIDENCE_KEYS || "{}"))) {
      if (/^[a-zA-Z0-9_-]{1,24}$/.test(id) && typeof hex === "string" && /^[a-f0-9]{64}$/i.test(hex)) {
        keys.set(id, Buffer.from(hex, "hex"));
      }
    }
  } catch {}
  const allowed = new Set((env.SECURITY_EVIDENCE_ADMIN_IDS || "").split(",").map((id) => id.trim()).filter(Boolean));
  const enabled = env.SECURITY_EVIDENCE_ENABLED === "true" && !!env.SECURITY_EVIDENCE_MONGODB_URI && keys.has(keyId);
  const retention = boundedInt(env.SECURITY_RETENTION_DAYS, 90, 7, 365);
  let pending;
  const verifiedStorage = { ready: false };

  function canInvestigate(accountId) {
    return enabled && Boolean(accountId) && accountId !== "legacy-admin" && allowed.has(accountId);
  }

  function collections() {
    if (!pending) pending = (async () => {
      const db = await database();
      const evidence = db.collection(EVIDENCE);
      const access = db.collection(ACCESS);
      await Promise.all([
        evidence.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
        evidence.createIndex({ networkRef: 1, at: -1 }),
        access.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      ]);
      verifiedStorage.ready = true;
      return { evidence, access };
    })().catch((error) => {
      pending = null;
      throw error;
    });
    return pending;
  }

  function associatedData(event) {
    return Buffer.from(JSON.stringify([
      EVIDENCE, event._id, event.at.toISOString(), event.expiresAt.toISOString(), event.kind,
      event.method, event.route, event.status, event.country || "", event.networkRef, event.keyId,
    ]));
  }

  async function retain(record, ip) {
    if (!enabled || !RETAINED_KINDS.has(record.kind) || !/^[a-f0-9]{20}$/.test(record.networkRef) ||
        !isIP(ip) || nonPublic(ip)) return;
    const { _id, at, expiresAt, kind, method, route, status, country, networkRef } = record;
    const saved = { _id, at, expiresAt, kind, method, route, status, country, networkRef, keyId };
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", keys.get(keyId), iv);
    cipher.setAAD(associatedData(saved));
    const encrypted = Buffer.concat([cipher.update(ip, "utf8"), cipher.final()]);
    const { evidence } = await collections();
    await evidence.insertOne({ ...saved, iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex"), encrypted: encrypted.toString("hex") },
      { writeConcern: { w: "majority" } });
  }

  function reveal(record) {
    const key = keys.get(record.keyId);
    if (!key) throw evidenceError(503, "An evidence decryption key is unavailable.");
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(record.iv, "hex"), { authTagLength: 16 });
    decipher.setAAD(associatedData(record));
    decipher.setAuthTag(Buffer.from(record.tag, "hex"));
    const ip = Buffer.concat([decipher.update(Buffer.from(record.encrypted, "hex")), decipher.final()]).toString("utf8");
    return { at: record.at.toISOString(), reference: record._id, kind: record.kind, method: record.method,
      route: record.route, status: record.status, country: record.country, ip };
  }

  async function investigate(accountId, input) {
    if (!canInvestigate(accountId)) throw evidenceError(403, "Investigator access is required.");
    const { networkRef, day, caseId, mode } = input || {};
    const start = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(day) : new Date(NaN);
    if (typeof day !== "string" || typeof networkRef !== "string" || !/^[a-f0-9]{20}$/.test(networkRef) ||
        !Number.isFinite(+start) || start.toISOString().slice(0, 10) !== day ||
        typeof caseId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(caseId) ||
        !["view", "export"].includes(mode)) {
      throw evidenceError(400, "Enter a valid case reference, UTC date and network reference.");
    }
    const { evidence, access } = await collections();
    const records = await evidence.find({
      networkRef, at: { $gte: start, $lt: new Date(+start + DAY) }, expiresAt: { $gt: new Date() },
    }, { maxTimeMS: 8000 }).sort({ at: -1, _id: -1 }).limit(EXPORT_LIMIT + 1).toArray();
    if (records.length > EXPORT_LIMIT) throw evidenceError(409, "This network has too many records for disclosure in this report.");
    const at = new Date();
    const entry = {
      _id: randomUUID(), at: at.toISOString(), actor: accountId, caseId, mode, day, networkRef,
      recordIds: records.map((record) => record._id), keyId,
      expiresAt: new Date(+at + retention * DAY).toISOString(),
    };
    const integrity = createHmac("sha256", keys.get(keyId)).update(ACCESS).update(JSON.stringify(entry)).digest("hex");
    // Fail closed. Await durable audit storage before attempting any decryption.
    await access.insertOne({ ...entry, expiresAt: new Date(entry.expiresAt), integrity }, { writeConcern: { w: "majority" } });
    const rows = records.map(reveal);
    if (mode === "view") return { rows };
    const fields = ["at", "reference", "kind", "method", "route", "status", "country", "ip"];
    return { csv: csv([fields, ...rows.map((row) => fields.map((field) => row[field]))]) };
  }

  async function initialize() {
    if (!enabled) return;
    await collections();
  }
  return { enabled, canInvestigate, retain, investigate, initialize, verifiedStorage };
}

module.exports = { createSecurityEvidence, investigationAccount };
