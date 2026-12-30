const path = require("node:path");
const fs = require("node:fs/promises");
const { createWriteStream } = require("node:fs");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createGunzip } = require("node:zlib");
const { isIP } = require("node:net");
const { open } = require("maxmind");
const { clean, nonPublic } = require("./traffic-model");

const editions = { city: "DBIP-City-Lite", asn: "DBIP-ASN-Lite" };
const day = 86_400_000;

function createNetworkGeolocation({ directory, fetcher = fetch, reader = open }) {
  const databases = {};
  let timer;

  async function load(edition, month) {
    const name = `dbip-${edition}-lite-${month}.mmdb`;
    const file = path.join(directory, name);
    if (databases[edition]?.name === name) return;
    const openEdition = async (filename) => {
      const database = await reader(filename, { cache: { max: 2048 } });
      const type = database.metadata.databaseType.replace(/ \(compat=[^)]+\)$/, "");
      if (type !== editions[edition]) throw new Error("Unexpected IP database edition");
      return database;
    };
    let database;
    try {
      database = await openEdition(file);
    } catch {
      const temporary = file + ".partial";
      try {
        const signal = AbortSignal.timeout(180_000);
        const result = await fetcher(`https://download.db-ip.com/free/${name}.gz`, { signal, redirect: "error" });
        if (!result.ok || !result.body) throw new Error("IP database unavailable");
        await pipeline(Readable.fromWeb(result.body), createGunzip(), createWriteStream(temporary), { signal });
        database = await openEdition(temporary);
        await fs.rename(temporary, file);
      } finally {
        await fs.rm(temporary, { force: true });
      }
    }
    databases[edition] = { database, name };
    console.info(`DB-IP ${edition} database ready (${month})`);
    for (const old of await fs.readdir(directory)) {
      const pattern = new RegExp(`^dbip-${edition}-lite-[0-9]{4}-[0-9]{2}\\.mmdb$`);
      if (old !== name && pattern.test(old)) await fs.rm(path.join(directory, old), { force: true });
    }
  }

  async function refresh() {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const now = new Date();
    const current = now.toISOString().slice(0, 7);
    const previous = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
    for (const edition of Object.keys(editions)) {
      try {
        await load(edition, current);
      } catch {
        if (!databases[edition]) await load(edition, previous).catch(() => {});
        console.warn(`DB-IP ${edition} refresh unavailable`);
      }
    }
  }

  function start() {
    if (timer || !directory) return;
    const update = () => void refresh().catch(() => console.warn("DB-IP storage unavailable"));
    timer = setInterval(update, day).unref();
    update();
  }

  function lookup(ip, country = "") {
    if (!isIP(ip) || nonPublic(ip)) return {};
    const location = databases.city?.database.get(ip);
    const operator = databases.asn?.database.get(ip);
    const localCountry = clean(location?.country?.iso_code, 2);
    const compatible = !country || !localCountry || country === localCountry;
    const region = compatible && clean(location?.subdivisions?.[0]?.names?.en);
    const city = compatible && clean(location?.city?.names?.en);
    const provider = clean(operator?.autonomous_system_organization);
    const asn = operator?.autonomous_system_number;
    return {
      ...((country || localCountry) && { country: country || localCountry }),
      ...(region && { region }),
      ...(city && { city }),
      ...(provider && { provider }),
      ...(Number.isSafeInteger(asn) && asn > 0 && { asn: `AS${asn}` }),
    };
  }

  return { start, lookup, refresh };
}

module.exports = { createNetworkGeolocation };
