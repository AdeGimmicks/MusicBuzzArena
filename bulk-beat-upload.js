(() => {
  "use strict";

  const releaseType = "Beat / Instrumental";
  const formats = { mp3: "MP3", wav: "WAV", stems: "Stems", cover: "Artwork", preview: "Preview" };
  const extensions = { mp3: "mp3", wav: "wav", zip: "stems", jpg: "cover", jpeg: "cover", png: "cover", webp: "cover", gif: "cover" };
  const stemAudio = /\.(wav|aif|aiff|flac|mp3|m4a)$/i;
  const genreRules = [
    [/afro\s*(pop)/i, "Pop Beats", "Afropop"], [/afro\s*(house)/i, "Electronic", "Afro-Fusion"],
    [/afro\s*(soul)/i, "Soul", "Afro-Fusion"], [/afro\s*(fusion)/i, "Afrobeats Instrumental", "Afro-Fusion"],
    [/afro\s*(trap)/i, "Trap Beats", "Afrobeats"], [/amapiano/i, "Amapiano Beats", "Afrobeats"],
    [/afro.*hip.?hop/i, "Hip Hop Beats", "Afrobeats"], [/afrosounds?|afro\s*beats?/i, "Afrobeats Instrumental", "Afrosounds"],
    [/melodic\s+trap/i, "Trap Beats", "Melodic Trap Beats"], [/boom\s*bap/i, "Hip Hop Beats", "Boom Bap Beats"],
    [/west\s*coast/i, "Hip Hop Beats", "West Coast Beats"], [/\buk\s+drill/i, "Drill Beats", "UK Drill Beats"],
    [/drill/i, "Hip Hop Beats", "Drill Beats"], [/trap/i, "Hip Hop Beats", "Trap Beats"],
    [/dance\s*hall/i, "Dancehall Beats", "Reggae"], [/r\s*(?:&|n)\s*b/i, "R&B Beats", "R&B"],
    [/hip.?hop|old\s*sch(?:oo|o)l|\brap\b/i, "Hip Hop Beats", ""], [/\bpop\b/i, "Pop Beats", ""],
    [/electronic|\bedm\b/i, "Electronic", "EDM Beats"], [/\breggae\b/i, "Reggae", ""],
  ];

  function node(tag, content, attrs = {}) {
    const element = document.createElement(tag);
    element.textContent = content ?? "";
    Object.assign(element, attrs);
    return element;
  }

  function fileKind(name) {
    if (/\bpreview\.mp3$/i.test(name.replaceAll("_", " "))) return "preview";
    return extensions[name.split(".").pop().toLowerCase()];
  }

  function baseName(name) {
    return name.replace(/\.[^.]+$/, "").replace(/[_–—]/g, " ")
      .replace(/(?:[\s-]+(?:original\s*(?:mp3|wav)|master|mp3|wav|track\s*outs?|stems?|artwork|cover(?:\s*art)?|preview))+$/i, "")
      .replace(/\s+/g, " ").trim();
  }

  function key(name) {
    return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, "");
  }

  function inferGenre(title) {
    return genreRules.find(([pattern]) => pattern.test(title))?.slice(1) || ["", ""];
  }

  function shuffleCatalog(items, random = Math.random) {
    const groupCounts = new Map();
    const genreCounts = new Map();
    const increment = (counts, name, amount) => counts.set(name, (counts.get(name) || 0) + amount);
    const remaining = items.map((item) => {
      const title = item.title || "";
      const group = key(title.replace(/(?:[\s_-]+(?:v(?:er(?:sion)?)?\.?\s*)?\d+(?:[.\d]*)?)+\s*$/i, ""));
      const genre = key(item.genre || item.secondaryGenre || inferGenre(title)[0]);
      increment(groupCounts, group, 1);
      increment(genreCounts, genre, 1);
      return { item, group, genre, tie: random() };
    });
    const result = [];
    const recent = [];
    while (remaining.length) {
      const score = (entry) => [
        Number(Boolean(entry.group) && recent[0]?.group === entry.group),
        Number(Boolean(entry.genre) && recent[0]?.genre === entry.genre),
        Number(Boolean(entry.group) && recent[1]?.group === entry.group),
        -groupCounts.get(entry.group),
        -genreCounts.get(entry.genre),
        entry.tie,
      ];
      let best = 0;
      let bestScore = score(remaining[0]);
      for (let index = 1; index < remaining.length; index++) {
        const candidate = score(remaining[index]);
        const difference = candidate.findIndex((value, position) => value !== bestScore[position]);
        if (difference < 0 || candidate[difference] > bestScore[difference]) continue;
        best = index;
        bestScore = candidate;
      }
      const [entry] = remaining.splice(best, 1);
      result.push(entry.item);
      increment(groupCounts, entry.group, -1);
      increment(genreCounts, entry.genre, -1);
      recent.unshift(entry);
      recent.length = Math.min(recent.length, 2);
    }
    return result;
  }

  function suggestedDescription({ title, genre, secondaryGenre }) {
    const cleanGenre = (value) => value.replace(/(?:\s+instrumental|\s+beats)$/i, "").trim();
    const genres = [...new Set([genre, secondaryGenre].filter(Boolean).map(cleanGenre))];
    const style = genres.length ? genres.join(" and ") : "";
    const name = title.trim().slice(0, 120);
    if (/\bdance\b/i.test(title)) {
      return `“${name}” is a dance-focused instrumental${style ? " blending " + style : ""}, suited to dance videos and vocal performances.`;
    }
    return `“${name}” is an instrumental${style ? " with " + style + " influences" : ""} for vocal recording and music projects.`;
  }

  function matchFiles(files, expected = "", { zipStemsOnly = false } = {}) {
    const groups = new Map();
    const stemFolders = new Map();
    const unmatched = [];
    let ignored = 0;

    function add(title, kind, value) {
      const id = key(title);
      if (!id) {
        unmatched.push({ kind, value, title, path: value.webkitRelativePath });
        return;
      }
      if (!groups.has(id)) groups.set(id, { title, files: {} });
      const beat = groups.get(id);
      if (beat.files[kind]) unmatched.push({ kind, value, title, path: value.webkitRelativePath });
      else beat.files[kind] = value;
    }

    for (const file of files) {
      const path = (file.webkitRelativePath || file.name).split("/");
      if (path.some((part) => part.startsWith(".") || part === "__MACOSX")) continue;
      const parents = path.slice(1, -1);
      const stemDir = parents.findIndex((part) => /(?:^|[\s_-])(?:stems?|track[\s_-]*outs?)(?:$|[\s_-])/i.test(part));
      if ((!expected || expected === "stems") && stemAudio.test(file.name) &&
          (stemDir >= 0 || (expected === "stems" && path.length > 1))) {
        if (zipStemsOnly) {
          ignored++;
          continue;
        }
        const dir = stemDir >= 0 ? parents[stemDir] : path.at(-2);
        const named = dir.replace(/^[\s_-]*(?:stems?|track[\s_-]*outs?)[\s_-]+|[\s_-]+(?:stems?|track[\s_-]*outs?)$/gi, "");
        const generic = /^(?:stems?|track[\s_-]*outs?)$/i.test(dir);
        const title = generic ? (stemDir >= 0 ? path[stemDir] : path.at(-3)) || "" : named;
        const folder = path.slice(0, stemDir >= 0 ? stemDir + 2 : -1).join("/");
        if (!stemFolders.has(folder)) stemFolders.set(folder, { title, files: [] });
        stemFolders.get(folder).files.push(file);
        continue;
      }

      const kind = fileKind(file.name);
      if (!kind || (expected && kind !== expected && !(expected === "mp3" && kind === "preview"))) {
        ignored++;
        continue;
      }
      const parent = path.length > 1 ? path.at(-2) : "";
      const title = baseName(file.name);
      const generic = /^(?:audio|track|beat|instrumental|original|master|cover(?: art)?|artwork|image|preview|stems?|track[ -]*outs?)$/i.test(title);
      add(generic && parent ? parent : generic ? "" : title, kind, file);
    }

    for (const { title, files: tracks } of stemFolders.values()) {
      add(title, "stems", { name: (title || "Selected stems") + " - Stems.zip", tracks });
    }

    const beats = [];
    for (const beat of groups.values()) {
      if (beat.files.mp3 || beat.files.wav) beats.push(beat);
      else for (const [kind, value] of Object.entries(beat.files)) unmatched.push({ kind, value, title: beat.title, path: value.webkitRelativePath });
    }
    return { beats, unmatched, ignored };
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value;
  });

  // Package loose stems without transcoding. The existing private ZIP uploader receives the result.
  async function makeStemZip(bundle, limit, progress = () => {}) {
    const encoder = new TextEncoder();
    const parts = [];
    const directory = [];
    const names = new Set();
    const total = bundle.tracks.reduce((sum, track) => sum + track.size, 0);
    if (!total || total > limit || bundle.tracks.length > 65535) throw new Error("Select a stems folder under the ZIP upload limit.");
    let offset = 0;
    let bytesRead = 0;
    for (const track of bundle.tracks) {
      let name = track.name.replace(/[\\/]/g, "_");
      while (names.has(name.toLowerCase())) name = "_" + name;
      names.add(name.toLowerCase());
      const nameBytes = encoder.encode(name);
      const reader = track.stream().getReader();
      let crc = 0xffffffff;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const byte of value) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
        bytesRead += value.length;
        progress(bytesRead / total);
      }
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x800, true);
      local.setUint16(12, 33, true);
      local.setUint32(14, (crc ^ 0xffffffff) >>> 0, true);
      local.setUint32(18, track.size, true);
      local.setUint32(22, track.size, true);
      local.setUint16(26, nameBytes.length, true);
      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      new Uint8Array(central.buffer, 6, 24).set(new Uint8Array(local.buffer, 4, 24));
      central.setUint32(42, offset, true);
      directory.push(central.buffer, nameBytes);
      parts.push(local.buffer, nameBytes, track);
      offset += local.byteLength + nameBytes.length + track.size;
    }
    const end = new DataView(new ArrayBuffer(22));
    const directoryBytes = directory.reduce((sum, part) => sum + part.byteLength, 0);
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, bundle.tracks.length, true);
    end.setUint16(10, bundle.tracks.length, true);
    end.setUint32(12, directoryBytes, true);
    end.setUint32(16, offset, true);
    if (offset + directoryBytes + end.byteLength > limit) throw new Error("The packaged stems ZIP exceeds the upload limit.");
    return new File([...parts, ...directory, end.buffer], bundle.name, { type: "application/zip" });
  }

  const hashes = new WeakMap();
  async function audioDigests(file) {
    if (!hashes.has(file)) {
      const data = await file.arrayBuffer();
      const bytes = new Uint8Array(data);
      const hexDigest = async (buffer) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)),
        (byte) => byte.toString(16).padStart(2, "0")).join("");
      const digests = [await hexDigest(bytes)];
      if (fileKind(file.name) === "mp3" && bytes.length >= 10 && bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) {
        const tags = bytes.subarray(6, 10);
        if (tags.every((byte) => byte < 128)) {
          const start = 10 + tags.reduce((size, byte) => size * 128 + byte, 0) + (bytes[5] & 16 ? 10 : 0);
          const tail = bytes.length - 128;
          const end = tail > start && bytes[tail] === 84 && bytes[tail + 1] === 65 && bytes[tail + 2] === 71 ? tail : bytes.length;
          if (start < end) digests.push(await hexDigest(bytes.subarray(start, end)));
        }
      }
      hashes.set(file, digests);
    }
    return hashes.get(file);
  }

  function field(parent, caption, type, settings = {}) {
    const label = node("label", caption);
    const input = node(type === "textarea" || type === "select" ? type : "input");
    if (input.tagName === "INPUT") input.type = type;
    if (settings.options) input.append(...settings.options.map((option) => option.cloneNode(true)));
    const { options, ...attrs } = settings;
    Object.assign(input, attrs);
    label.append(input);
    parent.append(label);
    return input;
  }

  function fieldRow(parent) {
    const row = node("div", "", { className: "form-row" });
    parent.append(row);
    return row;
  }

  async function processBeatQueue(beats, processBeat) {
    let next = 0;
    async function worker() {
      while (next < beats.length) {
        await processBeat(beats[next++]);
      }
    }
    // The server can run two MP3 conversions at a time.
    await Promise.all([worker(), worker()]);
  }

  function openBatchStorage() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("mba-bulk-upload", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("batches");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function init({ panel, releaseForm, artist, getReleases, refreshReleases, saveRelease, uploadArtwork, beatFiles, streamingLinks, renderLinkInputs, formLinks }) {
    const form = panel.querySelector("[data-bulk-review]");
    const filesPanel = panel.querySelector("#bulkBeatUpload");
    const filesHeading = panel.querySelector("#bulkBeatHeading");
    const reviewPanel = panel.querySelector("#bulkBeatReview");
    const reviewHeading = panel.querySelector("#bulkBeatReviewHeading");
    const defaultsForm = panel.querySelector("[data-bulk-defaults]");
    const common = panel.querySelector("[data-bulk-common]");
    const batchTools = panel.querySelector("[data-bulk-tools]");
    const batchStatus = panel.querySelector("[data-bulk-tools-status]");
    const convertAll = panel.querySelector("[data-bulk-convert-all]");
    const rowsElement = panel.querySelector("[data-bulk-rows]");
    const status = panel.querySelector("[data-bulk-status]");
    const progress = panel.querySelector("progress");
    const folderPicker = panel.querySelector("#bulkBeatFolder");
    const folderSupported = "webkitdirectory" in folderPicker;
    const pickers = [...panel.querySelectorAll("[data-bulk-files]")];
    const dropzones = panel.querySelectorAll("[data-bulk-zone]");
    const selectionCounts = panel.querySelectorAll("[data-bulk-count]");
    const buttons = Object.fromEntries([...panel.querySelectorAll("[data-bulk-action]")].map((button) => [button.dataset.bulkAction, button]));
    let rows = [];
    let unmatched = [];
    let catalog;
    let batchOrderRequested = false;
    let busy = false;
    let showFiles = true;
    let review = false;
    let retryAction = "";
    const objectUrls = new Set();

    const batchKey = history.state?.mbaBatch?.artist === artist.id
      ? history.state.mbaBatch.key : crypto.randomUUID();
    history.replaceState({ ...history.state, mbaBatch: { artist: artist.id, key: batchKey } }, "");
    const resumeStatus = panel.querySelector("[data-bulk-resume-status]");
    const storage = openBatchStorage().catch(() => null);
    let restoring = true;
    let persistTimer;
    let restoreFailed = false;
    let hasBatchSnapshot = false;
    const savingBeatIds = new Set();
    const pendingDeletes = new Set();
    window.MBABulkBeatUpload.pauseRelease = (id) => pendingDeletes.add(id);
    window.MBABulkBeatUpload.unpauseRelease = (id) => pendingDeletes.delete(id);

    async function persistBatch() {
      if (restoring || restoreFailed) return;
      if (!hasBatchSnapshot && !rows.length && !unmatched.length && showFiles) return;
      const db = await storage;
      if (!db) {
        resumeStatus.textContent = "Browser storage is unavailable. Save drafts before refreshing.";
        return;
      }
      hasBatchSnapshot = true;
      const snapshot = rows.map(({ id, createdAt, values, sourceTitle, files, uploaded, licensing,
        selected, state, note, fullListen, convert, streaming, streamingEmbeds, coverUrl,
        generatedMp3, savedToCatalog }) => ({ id, createdAt, values, sourceTitle, files, uploaded,
        licensing, selected, state, note, fullListen, convert, streaming, streamingEmbeds, coverUrl,
        generatedMp3, savedToCatalog }));
      const transaction = db.transaction("batches", "readwrite", { durability: "strict" });
      transaction.objectStore("batches").put({ rows: snapshot, unmatched, showFiles, review, retryAction, batchOrderRequested }, batchKey);
      transaction.onabort = () => {
        resumeStatus.textContent = "This batch could not be stored in your browser. Save drafts before refreshing.";
      };
    }

    function queueBatchSave() {
      clearTimeout(persistTimer);
      persistTimer = setTimeout(() => {
        if (!busy) capture();
        void persistBatch();
      }, 200);
    }

    async function restoreBatch() {
      try {
        const db = await storage;
        if (!db) return;
        const saved = await new Promise((resolve, reject) => {
          const request = db.transaction("batches").objectStore("batches").get(batchKey);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        if (!saved) return;
        hasBatchSnapshot = true;
        if (saved.rows.length || saved.unmatched.length) {
          catalog = await beatFiles.loadBulkSettings();
          buildDefaults();
        }
        const releases = new Map(getReleases().map((release) => [release.id, release]));
        const savedLicenses = new Map((catalog?.records || []).map((record) => [record.releaseId, record]));
        rows = saved.rows.filter((row) => !row.savedToCatalog || releases.has(row.id));
        for (const row of rows) {
          if (releases.get(row.id)?.status === "approved") {
            row.state = "published";
            row.note = "Published";
            const current = savedLicenses.get(row.id);
            if (current?.licenses) row.licensing = {
              ...row.licensing, licenses: current.licenses, startingPrice: current.startingPrice,
            };
          }
        }
        unmatched = saved.unmatched;
        batchOrderRequested = saved.batchOrderRequested === true;
        ({ showFiles, review, retryAction } = saved);
        if (rows.length || unmatched.length) {
          resumeStatus.textContent = "Batch restored from this browser. Use Save Drafts to continue any unfinished uploads.";
        }
      } catch {
        restoreFailed = true;
        resumeStatus.textContent = "The saved batch could not be reopened. Refresh to try again.";
      } finally {
        restoring = false;
        render();
      }
    }

    window.MBABulkBeatUpload.isSavingRelease = (id) => savingBeatIds.has(id);
    window.MBABulkBeatUpload.forgetRelease = (id) => {
      if (!rows.some((row) => row.id === id)) return;
      if (!busy) capture();
      rows = rows.filter((row) => row.id !== id);
      if (!busy) render();
      else void persistBatch();
    };

    function releaseFields(parent, values) {
      const fields = {};
      const identity = fieldRow(parent);
      for (const [name, label, type] of [
        ["title", "Beat title", "text"], ["artistName", "Artist display name", "text"],
        ["genre", "Genre", "select"], ["secondaryGenre", "Second genre", "select"],
        ["producer", "Producer", "text"], ["writer", "Writer", "text"],
        ["releaseDate", "Release date", "date"], ["cityState", "City / state (optional)", "text"],
        ["country", "Country (optional)", "select"], ["moodPrimary", "Mood 1", "select"], ["moodSecondary", "Mood 2", "select"],
      ]) {
        if (name === "title" && parent === defaultsForm) continue;
        fields[name] = field(identity, label, type, {
          ...(type === "select" ? { options: [...releaseForm.elements[name].options] } : {}),
          value: values[name] ?? "",
        });
      }
      fields.songBio = field(parent, "Short description (optional)", "textarea", { maxLength: 280, rows: 2, value: values.songBio || "" });
      return fields;
    }

    function licenseFields(parent, values) {
      const metadata = fieldRow(parent);
      const bpm = field(metadata, "BPM", "number", { min: 1, max: 400, step: 1, value: values.bpm || "" });
      const musicalKey = field(metadata, "Musical key", "text", { maxLength: 24, value: values.musicalKey || "" });
      const licenses = {};
      const grid = node("div", "", { className: "bulk-beat-licenses" });
      parent.append(grid);
      for (const [key, tier] of Object.entries(catalog.tiers)) {
        const group = node("fieldset");
        group.append(node("legend", tier.name));
        const saved = values.licenses?.[key];
        licenses[key] = {
          enabled: field(group, "Enable license", "checkbox", { checked: saved?.enabled ?? true }),
          price: field(group, "Base price (USD)", "number", { min: ".50", max: "99999.99", step: ".01", required: true, value: ((saved?.cents ?? tier.cents) / 100).toFixed(2) }),
          terms: field(group, "License terms", "textarea", { maxLength: 2400, required: true, rows: 2, value: saved?.terms || tier.terms }),
        };
        grid.append(group);
      }
      return { bpm, musicalKey, licenses };
    }

    function valueOf(fields) {
      return Object.fromEntries(Object.entries(fields).map(([name, input]) => [name, input.value.trim()]));
    }

    function licensingOf({ bpm, musicalKey, licenses }) {
      return { bpm: bpm.value, musicalKey: musicalKey.value.trim(),
        licenses: Object.fromEntries(Object.entries(licenses).map(([key, fields]) => [key, {
          enabled: fields.enabled.checked, cents: Math.round(Number(fields.price.value) * 100), terms: fields.terms.value.trim(),
        }])) };
    }

    function buildDefaults() {
      const details = releaseFields(defaultsForm, { artistName: artist.name, producer: artist.name, price: ".99" });
      const licenses = licenseFields(defaultsForm, {});
      const button = node("button", "Apply to all editable beats", { type: "button", className: "secondary-button" });
      defaultsForm.append(button);
      defaultsForm.addEventListener("submit", (event) => event.preventDefault());
      button.onclick = () => {
        if (busy || review || !defaultsForm.reportValidity()) return;
        capture();
        const shared = Object.fromEntries(Object.entries(valueOf(details)).filter(([, value]) => value !== ""));
        const sharedLicenses = licensingOf(licenses);
        for (const row of rows.filter(editable)) {
          Object.assign(row.values, shared);
          row.licensing = { ...sharedLicenses, bpm: sharedLicenses.bpm || row.licensing.bpm, musicalKey: sharedLicenses.musicalKey || row.licensing.musicalKey };
        }
        render();
      };
    }

    function editable(row) { return row.state !== "published" && row.state !== "duplicate"; }

    function capture() {
      for (const row of rows.filter(editable)) {
        if (!row.inputs) continue;
        Object.assign(row.values, valueOf(row.inputs));
        row.licensing = licensingOf(row.licenseInputs);
        row.fullListen = row.fullListenInput.checked;
        if (row.convertInput) row.convert = row.convertInput.checked;
        row.streaming = formLinks(row.links, streamingLinks);
        row.streamingEmbeds = formLinks(row.embeds, streamingLinks, "embed_");
      }
    }

    function addBeat(title, files) {
      const [genre, secondaryGenre] = inferGenre(title);
      rows.push({
        id: "release-" + crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        values: { title, artistName: artist.name, producer: artist.name, genre, secondaryGenre, price: ".99" },
        sourceTitle: title, files, uploaded: {}, licensing: {}, fullListen: true, selected: true, state: "", note: "",
      });
    }

    function urlFor(file) {
      const url = URL.createObjectURL(file);
      objectUrls.add(url);
      return url;
    }

    function mediaEditors(parent, row, changed) {
      const media = fieldRow(parent);
      for (const [kind, label] of Object.entries(formats)) {
        const input = field(media, label, "file", { accept: { mp3: ".mp3", wav: ".wav", stems: ".zip", cover: "image/*", preview: ".mp3" }[kind] });
        input.onchange = () => {
          if (!input.files[0]) return;
          capture();
          row.files[kind] = input.files[0];
          row.state = "";
          row.note = "";
          render(row.id);
        };
      }
      for (const kind of ["preview", "mp3", "wav"]) {
        const file = row.files[kind];
        if (!file) continue;
        const preview = node("audio", "", { controls: true, preload: "none" });
        preview.setAttribute("aria-label", formats[kind] + " preview");
        preview.addEventListener("play", () => {
          if (preview.currentTime >= 30) preview.currentTime = 0;
        });
        preview.addEventListener("timeupdate", () => { if (preview.currentTime >= 30) preview.pause(); });
        preview.src = urlFor(file);
        parent.append(preview);
        break;
      }
      parent.addEventListener("input", changed);
    }

    function renderRow(table, row, openId) {
      const tr = table.insertRow();
      const columns = ["Beat title", "MP3", "WAV", "Stems ZIP", "Artwork", "Status", "Edit"];
      const [identity, mp3, wav, stems, artwork, progressCell, actions] = columns.map((label) => {
        const cell = tr.insertCell();
        cell.dataset.column = label;
        return cell;
      });
      identity.className = "bulk-beat-identity";
      const include = field(identity, "", "checkbox", { checked: row.selected, disabled: busy || review || !editable(row) });
      include.setAttribute("aria-label", "Include " + row.values.title);
      include.onchange = () => {
        row.selected = include.checked;
        updateSaveActions();
      };
      if (row.files.cover) identity.append(node("img", "", { src: urlFor(row.files.cover), alt: "", width: 36, height: 36 }));
      const title = node("strong", row.values.title);
      const metadata = node("small");
      const description = node("small", "", { className: "bulk-beat-description" });
      const prices = node("small");
      const titleBlock = node("div", "", { className: "bulk-beat-name" });
      titleBlock.append(title, metadata, description);
      if (review) titleBlock.append(prices);
      identity.append(titleBlock);
      function fileStatus(cell, kind, text) {
        const file = row.files[kind];
        const badge = node("span", file ? "✓ Added" : text, { className: file ? "bulk-file-status is-present" : "bulk-file-status" });
        if (file) badge.title = file.name;
        cell.append(badge);
        return badge;
      }
      const mp3Status = fileStatus(mp3, "mp3", "— Missing");
      fileStatus(wav, "wav", "— Missing");
      fileStatus(stems, "stems", "— Optional");
      fileStatus(artwork, "cover", "— Optional");
      row.convertInput = null;
      if (!row.files.mp3 && row.files.wav && !row.generatedMp3 && !review && !busy && editable(row)) {
        row.convertInput = field(mp3, "Generate MP3 from WAV", "checkbox", { checked: Boolean(row.convert) });
      }
      row.status = node("small", "", { className: "bulk-beat-row-status" });
      const issueNote = node("small", "", { className: "bulk-beat-issue" });
      progressCell.append(row.status, issueNote);
      const detail = table.insertRow().insertCell();
      detail.colSpan = tr.cells.length;
      detail.parentElement.id = "edit-" + row.id;
      const edit = node("button", "Edit", { type: "button", className: "secondary-button bulk-beat-edit" });
      edit.hidden = busy || review || !editable(row);
      edit.setAttribute("aria-controls", detail.parentElement.id);
      function toggleEditor(open) {
        detail.parentElement.hidden = !open;
        edit.setAttribute("aria-expanded", String(open));
        edit.setAttribute("aria-label", (open ? "Close editor for " : "Edit ") + title.textContent);
        edit.textContent = open ? "Done" : "Edit";
      }
      edit.onclick = () => {
        toggleEditor(detail.parentElement.hidden);
        if (!detail.parentElement.hidden) row.inputs.title.focus();
      };
      actions.append(edit);
      toggleEditor(!edit.hidden && openId === row.id);
      const body = node("div", "", { className: "bulk-beat-editor" });
      detail.append(body);
      row.inputs = releaseFields(body, row.values);
      row.licenseInputs = licenseFields(body, row.licensing);
      row.fullListenInput = field(body, "Allow one free full listen", "checkbox", { checked: row.fullListen !== false });
      function updateSummary() {
        title.textContent = row.inputs.title.value.trim() || "Untitled beat";
        include.setAttribute("aria-label", "Include " + title.textContent);
        const { bpm, musicalKey } = row.licenseInputs;
        description.textContent = row.inputs.songBio.value.trim();
        metadata.textContent = [row.inputs.genre.value, row.inputs.secondaryGenre.value,
          bpm.value && bpm.value + " BPM", musicalKey.value].filter(Boolean).join(" · ");
        const convert = row.convertInput?.checked ?? row.convert;
        if (!row.files.mp3 && (row.generatedMp3 || convert)) {
          mp3Status.textContent = row.generatedMp3 ? "✓ Generated" : "Will generate";
          mp3Status.classList.toggle("is-present", row.generatedMp3 === true);
        } else if (!row.files.mp3) {
          mp3Status.textContent = row.files.preview ? "Preview only" : "— Missing";
        }

        const licensing = licensingOf(row.licenseInputs);
        if (row.state === "published") {
          const current = row.licensing.startingPrice;
          prices.textContent = current == null ? "" : `From $${(current / 100).toFixed(2)}`;
        } else {
          const basePrices = Object.entries(licensing.licenses).filter(([, tier]) => tier.enabled)
            .map(([key, tier]) => catalog.tiers[key].name.replace(/ License$/, "") + " $" + (tier.cents / 100).toFixed(2));
          prices.textContent = basePrices.length ? "Base prices · " + basePrices.join(" · ") : "";
        }
        const issue = validate({ ...row, convert, values: valueOf(row.inputs), licensing }, true);
        row.status.dataset.state = row.state === "failed" || row.state === "duplicate" ? row.state
          : row.state === "published" || !issue ? "ready" : "draft";
        row.status.textContent = row.state === "draft" && issue ? "Draft saved"
          : row.note && row.state !== "draft" ? row.note : issue ? "Needs attention" : "Ready to publish";
        row.status.title = issue;
        issueNote.textContent = editable(row) && !busy ? issue : "";

      }
      mediaEditors(body, row, updateSummary);
      row.convertInput?.addEventListener("change", () => {
        updateSummary();
        updateSaveActions();
      });
      row.inputs.title.addEventListener("input", updateSaveActions);
      row.inputs.songBio.addEventListener("input", updateSaveActions);
      const links = node("details");
      links.append(node("summary", "Streaming links and embeds"));
      row.links = node("div", "", { className: "form-row" });
      row.embeds = node("div", "", { className: "form-row" });
      renderLinkInputs(row.links, streamingLinks, row.streaming);
      renderLinkInputs(row.embeds, streamingLinks, row.streamingEmbeds, { namePrefix: "embed_" });
      links.append(row.links, row.embeds);
      body.append(links);
      updateSummary();
    }

    function renderUnmatched() {
      if (!unmatched.length || review || busy) return;
      const section = node("details", "", { open: true });
      section.append(node("summary", `Files to match manually (${unmatched.length})`));
      for (const entry of unmatched) {
        const line = fieldRow(section);
        line.append(node("p", formats[entry.kind] + " · " + (entry.path || entry.value.name)));
        const choice = field(line, "Assign to beat", "select");
        choice.append(new Option("Choose a beat", ""), ...rows.filter(editable).map((row) => new Option(row.values.title, row.id)));
        const assign = node("button", "Assign file", { type: "button", className: "secondary-button" });
        assign.onclick = () => {
          if (!choice.value) return;
          capture();
          const row = rows.find((row) => row.id === choice.value);
          if (row.files[entry.kind]) unmatched.push({ kind: entry.kind, value: row.files[entry.kind] });
          row.files[entry.kind] = entry.value;
          unmatched = unmatched.filter((item) => item !== entry);
          render(row.id);
        };
        const ignore = node("button", "Skip file", { type: "button", className: "secondary-button" });
        ignore.onclick = () => { capture(); unmatched = unmatched.filter((item) => item !== entry); render(); };
        line.append(assign);
        if (entry.kind === "mp3" || entry.kind === "wav") {
          const create = node("button", "Create separate beat", { type: "button", className: "secondary-button" });
          create.onclick = () => {
            capture();
            addBeat(baseName(entry.value.name), { [entry.kind]: entry.value });
            unmatched = unmatched.filter((item) => item !== entry);
            render(rows.at(-1).id);
          };
          line.append(create);
        }
        line.append(ignore);
      }
      rowsElement.append(section);
    }

    function refreshVisibility(inBulk) {
      filesPanel.hidden = !inBulk || !showFiles;
      reviewPanel.hidden = !inBulk || showFiles;
    }
    window.MBABulkBeatUpload.refreshVisibility = refreshVisibility;

    function updateSaveActions() {
      const selected = rows.filter((row) => row.selected && editable(row));
      const eligible = selected.filter((row) => row.convertInput);
      const enabled = eligible.filter((row) => row.convertInput.checked).length;
      buttons.draft.disabled = buttons.publish.disabled = busy || !selected.length;
      batchTools.hidden = busy || review || !rows.some(editable);
      batchStatus.hidden = batchTools.hidden || !batchStatus.textContent;
      convertAll.disabled = !eligible.length;
      convertAll.checked = eligible.length > 0 && enabled === eligible.length;
      convertAll.indeterminate = enabled > 0 && enabled < eligible.length;
      buttons.shuffle.disabled = rows.filter((row) => row.selected && editable(row)).length < 2;
      buttons.describe.disabled = !selected.some((row) =>
        row.inputs?.title.value.trim() && !row.inputs.songBio.value.trim());
    }

    function render(openId) {
      for (const url of objectUrls) URL.revokeObjectURL(url);
      objectUrls.clear();
      rowsElement.replaceChildren();
      reviewHeading.textContent = review ? "Review & publish" : "Review beats";
      refreshVisibility(panel.dataset.uploadMode === "bulk");
      common.hidden = busy || review || !rows.some(editable);
      renderUnmatched();
      const wrapper = node("div", "", { className: "bulk-beat-table" });
      const table = node("table");
      const heading = table.createTHead().insertRow();
      for (const label of ["Beat title", "MP3", "WAV", "Stems ZIP", "Artwork", "Status", "Edit"]) {
        heading.append(node("th", label, { scope: "col" }));
      }
      for (const row of rows) {
        const body = table.createTBody();
        if (review && !row.selected && row.state !== "duplicate" && row.state !== "published") body.hidden = true;
        renderRow(body, row, openId);
      }
      if (!rows.length) {
        const empty = table.createTBody().insertRow().insertCell();
        empty.colSpan = heading.cells.length;
        empty.textContent = "No beats added yet. Go back to Files to add an MP3 or WAV.";
      }
      wrapper.append(table);
      rowsElement.append(wrapper);
      buttons.draft.hidden = buttons.review.hidden = review;
      buttons.edit.hidden = buttons.publish.hidden = !review;
      buttons.retry.hidden = !rows.some((row) => row.state === "failed") || !retryAction;
      for (const button of Object.values(buttons)) button.disabled = busy;
      updateSaveActions();
      for (const picker of pickers) picker.disabled = restoring || restoreFailed || busy || review;
      buttons.continue.disabled = restoring || busy;
      buttons.folder.disabled = folderPicker.disabled || !folderSupported;
      if (!folderSupported) {
        panel.querySelector("#bulkBeatFolderHelp").textContent = "Folder selection is unavailable in this browser. Use the file cards above.";
      }
      void persistBatch();
      for (const count of selectionCounts) {
        const kind = count.dataset.bulkCount;
        const matched = rows.filter((row) => row.files[kind]).length;
        const unassigned = unmatched.filter((entry) => entry.kind === kind).length;
        count.textContent = matched || unassigned
          ? `${matched} matched${unassigned ? ` · ${unassigned} to match` : ""}`
          : `No ${{ mp3: "MP3s", wav: "WAVs", stems: "stems", cover: "artwork" }[kind]} selected`;
      }
      if (openId) rowsElement.querySelector('[aria-expanded="true"].bulk-beat-edit')?.focus();
    }

    async function addSelection(files, expected, fromFolder = false) {
      if (restoring || restoreFailed || busy || review || !files.length) return;
      capture();
      busy = true;
      status.textContent = `Matching ${files.length} ${files.length === 1 ? "file" : "files"}…`;
      render();
      try {
        if (!catalog) {
          catalog = await beatFiles.loadBulkSettings();
          buildDefaults();
        }
        const matched = matchFiles(files, expected, { zipStemsOnly: fromFolder });
        for (const beat of matched.beats) {
          const existing = rows.find((row) => editable(row) && key(row.sourceTitle) === key(beat.title));
          if (existing) {
            for (const [kind, value] of Object.entries(beat.files)) {
              if (!existing.files[kind]) existing.files[kind] = value;
              else unmatched.push({ kind, value, title: beat.title, path: value.webkitRelativePath });
            }
          } else {
            addBeat(beat.title, beat.files);
          }
        }
        unmatched.push(...matched.unmatched);
        unmatched = unmatched.filter((entry) => {
          const candidates = rows.filter((row) => editable(row) && !row.files[entry.kind] &&
            key(row.sourceTitle) === key(entry.title || ""));
          if (candidates.length !== 1) return true;
          candidates[0].files[entry.kind] = entry.value;
          return false;
        });
        const notice = matched.ignored ? ` Skipped ${matched.ignored} unsupported files.` : "";
        status.textContent = `${rows.length} beats detected. ${unmatched.length} files need review.${notice}`;
        resumeStatus.textContent = "";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        busy = false;
        render();
      }
    }

    function entryFiles(entry) {
      if (entry.isFile) return new Promise((resolve, reject) => {
        entry.file((file) => { Object.defineProperty(file, "webkitRelativePath", { value: entry.fullPath.replace(/^\//, "") }); resolve([file]); }, reject);
      });
      const reader = entry.createReader();
      return (async () => {
        const files = [];
        for (;;) {
          const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
          if (!batch.length) return files;
          for (const child of batch) files.push(...await entryFiles(child));
        }
      })();
    }

    for (const picker of pickers) picker.onchange = () => {
      const files = [...picker.files];
      picker.value = "";
      void addSelection(files, picker.dataset.bulkFiles, picker === folderPicker);
    };
    for (const dropzone of dropzones) {
      dropzone.addEventListener("dragover", (event) => {
        event.preventDefault();
        if (!busy && !review) dropzone.classList.add("is-dragging");
      });
      dropzone.addEventListener("dragleave", (event) => {
        if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove("is-dragging");
      });
      dropzone.addEventListener("drop", async (event) => {
        event.preventDefault();
        dropzone.classList.remove("is-dragging");
        if (busy || review) return;
        const transfer = event.dataTransfer;
        const entries = Array.from(transfer.items, (item) => item.webkitGetAsEntry?.()).filter(Boolean);
        try {
          const files = entries.length ? (await Promise.all(entries.map(entryFiles))).flat() : [...transfer.files];
          await addSelection(files, dropzone.dataset.bulkZone);
        } catch (error) {
          status.textContent = `Could not read the dropped files. ${error.message}`;
        }
      });
    }

    function validate(row, publishing) {
      if (!row.values.title || !row.values.artistName) return "Enter the beat title and artist name.";
      if (!row.files.mp3 && !row.files.wav) return "Choose an original MP3 or WAV.";
      if (Object.values(row.licensing.licenses).some((license) =>
        !Number.isSafeInteger(license.cents) || license.cents < 50 || license.cents > 9999999 || !license.terms)) {
        return "Enter valid license prices and terms.";
      }
      if (row.licensing.bpm && (!Number.isInteger(Number(row.licensing.bpm)) || Number(row.licensing.bpm) < 1 || Number(row.licensing.bpm) > 400)) {
        return "BPM must be a whole number from 1 to 400.";
      }
      if (!publishing) return "";
      const available = new Set(Object.keys(row.files));
      if ((row.convert || row.generatedMp3) && available.has("wav")) available.add("mp3");
      if (!available.has("mp3") && !available.has("preview")) return "Add an MP3 preview or enable WAV-to-MP3 conversion.";
      const enabled = Object.entries(row.licensing.licenses).some(([key, license]) =>
        license.enabled && catalog.tiers[key].required.every((kind) => available.has(kind)));
      return enabled ? "" : "Enable at least one license supported by the selected files.";
    }

    async function markDuplicates(selected) {
      const releases = await refreshReleases();
      const { records } = await beatFiles.loadBulkSettings();
      const seen = new Map();
      const trackTitle = new Map();
      const beatIds = new Map(releases.filter((release) => release.releaseType === releaseType).map((release) => [release.id, release]));
      for (const record of records) {
        if (!beatIds.has(record.releaseId)) continue;
        for (const hash of Object.values(record.audioDigests || {})) seen.set(hash, record.releaseId);
      }
      for (const release of beatIds.values()) {
        if (!release.title) continue;
        const title = key(release.title);
        if (!trackTitle.has(title)) trackTitle.set(title, new Set());
        trackTitle.get(title).add(release.id);
      }
      for (const row of selected) {
        try {
          const hashes = [];
          for (const kind of ["mp3", "wav"]) {
            if (row.files[kind]) hashes.push(...await audioDigests(row.files[kind]));
          }
          const title = key(row.values.title);
          const other = hashes.map((hash) => seen.get(hash)).find((id) => id && id !== row.id) ||
            [...(trackTitle.get(title) || [])].find((id) => id !== row.id);
          if (other) {
            row.state = "duplicate";
            row.note = `Skipped duplicate of ${beatIds.get(other)?.title || rows.find((item) => item.id === other)?.values.title || "an existing beat"}.`;
            row.selected = false;
            continue;
          }
          for (const hash of hashes) seen.set(hash, row.id);
          trackTitle.set(title, new Set([row.id]));
        } catch (error) {
          row.state = "failed";
          row.note = error.message;
        }
      }
    }

    async function saveBeat(row, publishing, report, catalogOrder) {
      const { title, artistName, songBio, producer, writer, genre, secondaryGenre, releaseDate, country, cityState, price, moodPrimary, moodSecondary } = row.values;
      const release = {
        id: row.id, artistId: artist.id, releaseType, downloadOnly: true,
        allowComplimentaryFullListen: row.fullListen !== false,
        title, artistName, songBio, producer, writer, genre, secondaryGenre, releaseDate, country, cityState,
        price: Number(price || 0), mood: [moodPrimary, moodSecondary].filter(Boolean),
        location: [cityState, country].filter(Boolean).join(", "), streaming: row.streaming || {}, streamingEmbeds: row.streamingEmbeds || {},
        status: "draft", createdAt: row.createdAt, updatedAt: new Date().toISOString(),
        ...(catalogOrder == null ? {} : { catalogOrder }),
      };
      if (row.coverUrl && row.uploaded.cover === row.files.cover) release.cover = row.coverUrl;
      if (getReleases().some((item) => item.id === row.id && item.status === "approved")) return "published";
      await saveRelease(release);
      row.savedToCatalog = true;
      void persistBatch();
      const entries = Object.entries(row.files).filter(([kind, file]) => row.uploaded[kind] !== file);
      for (const [index, [kind, selected]] of entries.entries()) {
        const update = (ratio) => report((index + ratio) / (entries.length + 1), `Uploading ${formats[kind]}…`);
        update(0);
        if (kind === "cover") row.coverUrl = release.cover = await uploadArtwork(selected);
        else {
          const file = selected.tracks
            ? await makeStemZip(selected, catalog.stemLimit, (ratio) => report(index / (entries.length + 1), `Packaging stems… ${Math.floor(100 * ratio)}%`))
            : selected;
          await beatFiles.uploadFile(row.id, kind, file, catalog, update);
        }
        row.uploaded[kind] = selected;
        if (kind === "cover") await saveRelease(release);
        void persistBatch();
      }
      if (row.convert && !row.files.mp3 && row.files.wav && !row.generatedMp3) {
        report(0.95, "Generating MP3 from WAV…");
        await beatFiles.generateBulkMp3(row.id);
        row.generatedMp3 = true;
      }
      const { startingPrice } = await beatFiles.saveSettings(row.id, row.licensing);
      row.licensing.startingPrice = startingPrice;
      if (publishing) await saveRelease({ ...release, status: "approved", updatedAt: new Date().toISOString() });
      return publishing ? "published" : "draft";
    }

    async function perform(action) {
      if (busy) return;
      capture();
      const purpose = action === "retry" ? retryAction : action;
      const publish = purpose === "publish";
      if (publish && !review) return;
      if (publish && unmatched.length) {
        status.textContent = "Assign or skip the unmatched files before publishing.";
        return;
      }
      const selected = rows.filter((row) => row.selected && editable(row) && (action !== "retry" || row.state === "failed"));
      if (!selected.length) { status.textContent = "Select at least one beat."; return; }
      const invalid = selected.find((row) => validate(row, purpose !== "draft"));
      if (invalid) { status.textContent = `${invalid.values.title}: ${validate(invalid, purpose !== "draft")}`; return; }
      busy = true;
      retryAction = purpose;
      progress.hidden = false;
      progress.max = selected.length;
      progress.value = 0;
      status.textContent = "Checking the artist catalog and selected files for duplicates…";
      render();
      try {
        for (const row of selected) { row.state = ""; row.note = ""; }
        await markDuplicates(selected);
        const ordered = new Map();
        if (batchOrderRequested) {
          const catalogOrder = Math.max(-1, ...getReleases().map((release) => Number(release.catalogOrder ?? -1)));
          selected.forEach((row, index) => ordered.set(row.id, catalogOrder + index + 1));
        }
        let finished = 0;
        const activeProgress = new Map();

        function updateProgress() {
          const running = activeProgress.size;
          progress.value = finished + [...activeProgress.values()].reduce((total, ratio) => total + ratio, 0);
          status.textContent = `${finished} of ${selected.length} processed · ${running} in progress`;
        }

        await processBeatQueue(selected, async (row) => {
          const canSave = row.state !== "duplicate" && row.state !== "failed" &&
            rows.includes(row) && !pendingDeletes.has(row.id);
          if (canSave) {
            savingBeatIds.add(row.id);
            activeProgress.set(row.id, 0);
            updateProgress();
            try {
              row.state = await saveBeat(row, publish, (ratio, detail) => {
                activeProgress.set(row.id, Math.max(activeProgress.get(row.id), ratio));
                row.status.textContent = detail;
                updateProgress();
              }, ordered.get(row.id));
              row.note = row.state === "published" ? "Published" : "Draft saved";
            } catch (error) {
              row.state = "failed";
              row.note = error.message;
            } finally {
              savingBeatIds.delete(row.id);
              activeProgress.delete(row.id);
            }
          }
          if (row.note) row.status.textContent = row.note;
          finished++;
          updateProgress();
          void persistBatch();
        });
        const count = (state) => selected.filter((row) => row.state === state).length;
        const saved = count(publish ? "published" : "draft");
        const duplicates = count("duplicate");
        status.textContent = `${saved} ${publish ? "published" : saved === 1 ? "draft saved" : "drafts saved"}, ${duplicates} ${duplicates === 1 ? "duplicate" : "duplicates"} skipped, ${count("failed")} failed.`;
        if (publish && !count("failed")) review = false;
      } catch (error) {
        selected.forEach((row) => { row.state = "failed"; row.note = error.message; });
        status.textContent = error.message;
      } finally {
        busy = false;
        render();
      }
    }
    function showStage(stage) {
      if (busy) return;
      capture();
      showFiles = stage === "files";
      review = stage === "publish";
      status.textContent = "";
      batchStatus.textContent = "";
      render();
      (showFiles ? filesHeading : reviewHeading).focus();
    }

    convertAll.onchange = () => {
      const checked = convertAll.checked;
      for (const row of rows.filter((row) => row.selected && row.convertInput)) {
        row.convertInput.checked = checked;
        row.convertInput.dispatchEvent(new Event("change"));
      }
    };

    function shuffleSelectedBeats() {
      if (busy || review) return;
      capture();
      const selected = rows.filter((row) => row.selected && editable(row));
      if (selected.length < 2) return;
      const shuffled = shuffleCatalog(selected.map((row) => ({ ...row.values, row })));
      const selection = new Set(selected);
      let index = 0;
      rows = rows.map((row) => selection.has(row) ? shuffled[index++].row : row);
      batchOrderRequested = true;
      batchStatus.textContent = "Selected beats mixed by title and genre. Publishing saves this order.";
      render();
    }

    function fillMissingDescriptions() {
      let count = 0;
      for (const row of rows.filter((row) => row.selected && editable(row))) {
        const values = valueOf(row.inputs);
        if (!values.title || values.songBio) continue;
        row.inputs.songBio.value = suggestedDescription(values);
        row.inputs.songBio.dispatchEvent(new Event("input", { bubbles: true }));
        count++;
      }
      batchStatus.textContent = `Added ${count} ${count === 1 ? "description" : "descriptions"}. Use Edit to make changes.`;
      capture();
      void persistBatch();
      updateSaveActions();
    }

    form.addEventListener("input", queueBatchSave);
    form.addEventListener("change", queueBatchSave);
    window.addEventListener("pagehide", () => {
      if (!busy && !restoring) capture();
      void persistBatch();
    });
    form.addEventListener("submit", (event) => event.preventDefault());
    for (const [action, button] of Object.entries(buttons)) button.onclick = () => {
      if (action === "folder") folderPicker.click();
      else if (action === "files") showStage("files");
      else if (action === "continue" || action === "edit") showStage("review");
      else if (action === "review") showStage("publish");
      else if (action === "describe") fillMissingDescriptions();
      else if (action === "shuffle") shuffleSelectedBeats();
      else void perform(action);
    };
    render();
    return restoreBatch();
  }

  const api = { init, matchFiles, inferGenre, makeStemZip, audioDigests, suggestedDescription, processBeatQueue, shuffleCatalog };
  if (typeof module === "object" && module.exports) module.exports = api;
  else window.MBABulkBeatUpload = api;
})();
