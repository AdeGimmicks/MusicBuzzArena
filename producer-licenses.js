(() => {
  const panel = document.getElementById("producerLicenses");
  const release = panel.querySelector("select");
  const form = panel.querySelector("form");
  const status = panel.querySelector('[role="status"]');
  const fields = panel.querySelector("[data-license-fields]");
  const files = panel.querySelector("[data-license-files]");
  const artist = new URLSearchParams(location.search).get("artist");
  const headers = artist ? { "X-MBA-Artist-Id": artist } : {};
  let data;
  let uploadContext = null;
  let loading;
  let busy = false;
  const uploaders = new WeakMap();
  let generateFromWav;
  const releasePicker = document.getElementById("producerLicenseRelease");
  const formatNames = { tagged: "Tagged MP3", mp3: "MP3", wav: "WAV", stems: "Stems" };

  const selectedId = () => uploadContext ? uploadContext.getId() : release.value;

  function ensureRelease() {
    if (!uploadContext) return Promise.resolve(release.value);
    return uploadContext.ensureDraft();
  }

  function selectedRecord() {
    return data.records.find((item) => item.releaseId === selectedId());
  }

  function requiredFormats(key, tier, record = selectedRecord()) {
    const saved = record?.licenses?.[key];
    return key === "unlimited" && saved && !saved.requiresStems ? ["mp3", "wav"] : tier.required;
  }

  function getOrCreateRecord(id) {
    let record = data.records.find((item) => item.releaseId === id);
    if (!record) {
      record = { releaseId: id, files: [] };
      data.records.push(record);
    }
    return record;
  }

  async function withEditorAction(action) {
    if (busy) throw new Error("Wait for the current beat file or settings to finish saving.");
    busy = true;
    try {
      return await action();
    } finally {
      busy = false;
    }
  }

  async function request(route, query, options = {}) {
    const response = await fetch("/api/beats/" + route + (query ? "?" + new URLSearchParams(query) : ""), {
      cache: "no-store", ...options, headers: { ...headers, ...options.headers },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "The request could not be completed.");
    return payload;
  }

  function field(parent, caption, type, settings = {}) {
    const label = document.createElement("label");
    label.textContent = caption;
    const input = document.createElement(type === "textarea" ? "textarea" : "input");
    if (type !== "textarea") input.type = type;
    Object.assign(input, settings);
    label.append(input);
    parent.append(label);
    return input;
  }

  function buyerPriceText(pricing) {
    return `Saved buyer price $${(pricing.advertisedTotal / 100).toFixed(2)} before tax.`;
  }

  function render() {
    fields.replaceChildren();
    files.replaceChildren();
    generateFromWav = null;
    const record = selectedRecord();
    const showFields = Boolean(uploadContext || release.value);
    form.hidden = !showFields;
    form.querySelector('button[type="submit"]').disabled = !showFields || !!record?.sold;
    if (!showFields) return;
    form.elements.bpm.value = record?.bpm || "";
    form.elements.musicalKey.value = record?.musicalKey || "";
    form.elements.bpm.disabled = form.elements.musicalKey.disabled = !!record?.sold;
    for (const [key, tier] of Object.entries(data.tiers)) {
      const group = document.createElement("fieldset");
      const title = document.createElement("legend");
      title.textContent = tier.name;
      group.append(title);
      const formats = document.createElement("p");
      const formatsLabel = requiredFormats(key, tier, record).map((kind) => formatNames[kind]).join(" + ");
      formats.textContent = key === "exclusive" ? "All available files" :
        key === "unlimited" && !requiredFormats(key, tier, record).includes("stems") ? formatsLabel + " + available stems" : formatsLabel;
      group.append(formats);
      const availability = document.createElement("p");
      availability.dataset.licenseAvailability = key;
      availability.className = "field-note";
      group.append(availability);
      const saved = record?.licenses?.[key];
      const enabled = field(group, "Enable license", "checkbox", { name: key + "-enabled", checked: saved?.enabled ?? true });
      enabled.addEventListener("change", updateAvailability);
      const price = field(group, "Base price (USD)", "number", { name: key + "-price", min: ".50", max: "99999.99", step: ".01", required: true, value: ((saved?.cents ?? tier.cents) / 100).toFixed(2) });
      if (saved?.pricing) {
        const total = document.createElement("p");
        total.dataset.savedLicensePrice = "";
        total.className = "field-note";
        total.textContent = buyerPriceText(saved.pricing);
        group.append(total);
      }
      price.addEventListener("input", () => {
        const total = group.querySelector("[data-saved-license-price]");
        if (total) total.textContent = "Save Beat Licenses to update the buyer price.";
      });
      field(group, "License terms", "textarea", { name: key + "-terms", maxLength: 2400, required: true, value: saved?.terms || tier.terms });
      group.disabled = !!record?.sold;
      fields.append(group);
    }
    const support = document.createElement("fieldset");
    const supportTitle = document.createElement("legend");
    supportTitle.textContent = "Support to Download";
    support.append(supportTitle);
    field(support, "Offer a non-commercial download with support from $1", "checkbox", {
      name: "supportEnabled", checked: record?.supportEnabled ?? data.supportDefault, disabled: !!record?.sold,
    });
    const supportNote = document.createElement("p");
    supportNote.className = "field-note";
    supportNote.textContent = "Uses your saved MP3. Upload a tagged MP3 to offer that version instead.";
    support.append(supportNote);
    fields.append(support);
    for (const [kind, label, accept] of [
      ["preview", "Custom preview (MP3)", ".mp3"], ["mp3", "Original MP3", ".mp3"],
      ["tagged", "Optional tagged MP3 for Support to Download", ".mp3"], ["wav", "Original WAV", ".wav"], ["stems", "Stems (ZIP)", ".zip"],
    ]) {
      const box = document.createElement("div");
      const attachment = document.createElement("p");
      const fileStatus = document.createElement("strong");
      fileStatus.dataset.savedBeatFile = kind;
      attachment.append(fileStatus);
      box.append(attachment);
      if (kind === "preview") {
        const player = document.createElement("audio");
        player.controls = true;
        player.preload = "none";
        player.setAttribute("aria-label", "Listen to saved custom preview");
        player.hidden = true;
        attachment.append(player);
      }
      const input = field(box, label, "file", { accept, disabled: !!record?.sold });
      input.dataset.beatFile = kind;
      const button = document.createElement("button");
      const showAttachment = (saved) => {
        const attached = saved?.files.includes(kind);
        const filename = saved?.fileNames?.[kind];
        fileStatus.textContent = attached ? `${label} · attached${filename ? " · " + filename : ""}` : label;
        if (attached) {
          input.parentElement.firstChild.textContent = "Choose replacement";
          const player = attachment.querySelector("audio");
          if (player) {
            player.src = "/api/beats/saved-preview?" + new URLSearchParams({ release: saved.releaseId, ...(artist ? { artist } : {}) });
            player.hidden = false;
          }
        }
        button.textContent = attached ? "Replace " + (kind === "stems" ? "stems ZIP" : "file")
          : kind === "stems" ? "Upload stems ZIP" : "Upload file";
      };
      showAttachment(record);
      button.type = "button";
      button.className = "secondary-button";
      button.disabled = !!record?.sold;
      input.addEventListener("change", () => {
        updateAvailability();
        if (kind === "stems" && input.files[0]?.size > data.stemLimit) {
          input.value = "";
          status.textContent = "This stems ZIP exceeds 500 MB. Export a smaller ZIP, for example with lossless FLAC stems, or continue with the original audio files.";
        }
      });
      const upload = async () => {
        const file = input.files[0];
        if (!file) { status.textContent = "Choose a file first."; return; }
        button.disabled = true;
        status.textContent = "Uploading " + label + "…";
        try {
          await withEditorAction(async () => {
            const id = await ensureRelease();
            await uploadFile(id, kind, file, data, (ratio) => {
              if (kind === "stems") status.textContent = `Uploading stems ZIP… ${Math.floor(100 * ratio)}%`;
            });
            const saved = getOrCreateRecord(id);
            if (!saved.files.includes(kind)) saved.files.push(kind);
            (saved.fileNames ??= {})[kind] = file.name;
            showAttachment(saved);
            input.value = "";
            if (selectedId() === id) updateAvailability();
            status.textContent = label + " saved.";
            if (kind === "wav" && shouldGenerateMp3()) await generateMp3(id);
          });
        } catch (error) {
          status.textContent = error.message;
          throw error;
        } finally {
          button.disabled = false;
        }
      };
      uploaders.set(input, upload);
      button.onclick = () => void upload().catch(() => {});
      box.append(button);
      if (kind === "wav" && !record?.sold) {
        const conversion = document.createElement("div");
        conversion.dataset.beatConversion = "";
        conversion.hidden = Boolean(record?.files.includes("mp3"));
        generateFromWav = field(conversion, "Generate MP3 from WAV", "checkbox");
        generateFromWav.addEventListener("change", updateAvailability);
        const convert = document.createElement("button");
        convert.type = "button";
        convert.className = "secondary-button";
        convert.textContent = "Generate from saved WAV";
        convert.hidden = !record?.files.includes("wav");
        convert.onclick = () => void withEditorAction(async () => {
          await generateMp3(await ensureRelease());
        }).catch((error) => { status.textContent = error.message; });
        conversion.append(convert);
        box.append(conversion);
      }
      files.append(box);
    }
    updateAvailability();
  }

  function uploadWithProgress(route, query, file, progress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/beats/" + route + "?" + new URLSearchParams(query));
      Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
      xhr.responseType = "json";
      xhr.upload.onprogress = ({ loaded, total, lengthComputable }) => {
        if (lengthComputable) progress(loaded / total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.ok) resolve();
        else reject(new Error(xhr.response?.error || "The file could not be uploaded. Try again."));
      };
      xhr.onerror = () => reject(new Error("The upload connection was interrupted. Try again."));
      xhr.onabort = xhr.onerror;
      xhr.send(file);
    });
  }

  async function uploadFile(id, kind, file, limits, progress = () => {}, liveProgress = false) {
    const upload = liveProgress ? uploadWithProgress
      : (route, query, body) => request(route, query, { method: "POST", body });
    const releaseFile = { release: id, kind, name: file.name };
    if (kind !== "stems" || !limits.stemChunkSize || file.size <= limits.stemChunkSize) {
      await upload("upload", releaseFile, file, progress);
      progress(1);
      return;
    }
    if (file.size > limits.stemLimit) throw new Error("Choose a stems ZIP up to 500 MB.");
    const token = crypto.randomUUID();
    for (let offset = 0; offset < file.size; offset += limits.stemChunkSize) {
      const end = Math.min(offset + limits.stemChunkSize, file.size);
      await upload("stem-part", { ...releaseFile, token, offset, total: file.size }, file.slice(offset, end),
        (ratio) => progress((offset + ratio * (end - offset)) / file.size));
      progress(end / file.size);
    }
  }

  function saveSettings(id, values) {
    return request("settings", { release: id }, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values) });
  }

  function shouldGenerateMp3() {
    return generateFromWav?.checked && !selectedRecord()?.files.includes("mp3") &&
      !files.querySelector('[data-beat-file="mp3"]')?.files.length;
  }

  async function generateMp3(id) {
    status.textContent = "Generating MP3 from the saved WAV…";
    await request("generate-mp3", { release: id }, { method: "POST" });
    const saved = getOrCreateRecord(id);
    if (!saved.files.includes("mp3")) saved.files.push("mp3");
    (saved.fileNames ??= {}).mp3 = "Generated from WAV.mp3";
    const mp3Input = files.querySelector('[data-beat-file="mp3"]');
    mp3Input.parentElement.firstChild.textContent = "Choose replacement";
    mp3Input.parentElement.nextElementSibling.textContent = "Replace file";
    files.querySelector('[data-saved-beat-file="mp3"]').textContent = "Original MP3 · attached · Generated from WAV.mp3";
    files.querySelector("[data-beat-conversion]").hidden = true;
    updateAvailability();
    status.textContent = "MP3 generated from your WAV and saved.";
  }

  function availableFiles() {
    const uploaded = new Set([...(selectedRecord()?.files || []), ...selectedFiles().map((input) => input.dataset.beatFile)]);
    if (uploaded.has("wav") && shouldGenerateMp3()) uploaded.add("mp3");
    return uploaded;
  }

  function selectedFiles() {
    return [...files.querySelectorAll("[data-beat-file]")].filter((input) => input.files.length);
  }

  function updateAvailability() {
    const uploaded = availableFiles();
    const convert = files.querySelector("[data-beat-conversion] button");
    if (convert) convert.hidden = !selectedRecord()?.files.includes("wav");
    for (const [key, tier] of Object.entries(data.tiers)) {
      const note = fields.querySelector(`[data-license-availability="${key}"]`);
      const missing = requiredFormats(key, tier).filter((kind) => !uploaded.has(kind));
      if (key === "exclusive" && !uploaded.has("mp3") && !uploaded.has("preview")) missing.push("preview");
      if (key === "exclusive" && !uploaded.has("mp3") && !uploaded.has("wav")) {
        missing.push("original MP3 or WAV");
      }
      const enabled = form.elements[key + "-enabled"].checked;
      note.textContent = enabled && missing.length
        ? "Needed before this tier can be sold: " + missing.map((kind) => kind === "preview" ? "original MP3 or custom preview" : formatNames[kind] || kind).join(", ")
        : "";
    }
  }

  function load() {
    loading ??= request("settings").then((result) => {
      const before = release.value;
      data = result;
      window.dispatchEvent(new CustomEvent("mba:beat-prices-loaded", { detail: data.records }));
      release.replaceChildren(new Option("Choose a beat", ""), ...data.releases.map((item) => new Option(item.title || "Untitled beat", item.id)));
      if (before) release.value = before;
      return result;
    }).finally(() => { loading = null; });
    return loading;
  }

  async function loadAndRender() {
    status.textContent = "Getting beat licenses…";
    try {
      await load();
      render();
      status.textContent = "";
    } catch (error) { status.textContent = error.message; }
  }

  panel.addEventListener("toggle", () => {
    if (panel.open && (!uploadContext || (form.hidden && !loading))) void loadAndRender();
  });
  release.onchange = () => { status.textContent = ""; render(); };

  async function save() {
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await withEditorAction(async () => {
        const licenses = Object.fromEntries(Object.keys(data.tiers).map((key) => [key, {
          enabled: form.elements[key + "-enabled"].checked,
          cents: Math.round(Number(form.elements[key + "-price"].value) * 100),
          terms: form.elements[key + "-terms"].value,
        }]));
        const bpm = form.elements.bpm.value;
        const musicalKey = form.elements.musicalKey.value;
        const id = await ensureRelease();
        const { licenses: savedLicenses, startingPrice, supportEnabled } = await saveSettings(id, {
          bpm, musicalKey, licenses, supportEnabled: form.elements.supportEnabled.checked,
        });
        const record = getOrCreateRecord(id);
        Object.assign(record, { bpm, musicalKey, licenses: savedLicenses, startingPrice, supportEnabled });
        window.dispatchEvent(new CustomEvent("mba:beat-prices-loaded", { detail: [record] }));
        for (const [key, license] of Object.entries(savedLicenses)) {
          const group = form.elements[key + "-price"].closest("fieldset");
          const total = group.querySelector("[data-saved-license-price]") || document.createElement("p");
          total.dataset.savedLicensePrice = "";
          total.className = "field-note";
          total.textContent = buyerPriceText(license.pricing);
          if (!total.isConnected) group.append(total);
        }
        status.textContent = startingPrice === null ? "Beat licenses saved."
          : `Beat licenses saved. Buyer prices start at $${(startingPrice / 100).toFixed(2)} before tax.`;
      });
    } catch (error) {
      status.textContent = error.message;
      throw error;
    } finally {
      button.disabled = false;
    }
  }

  const updateDefaults = panel.querySelector("[data-update-legacy-prices]");
  updateDefaults.onclick = async () => {
    updateDefaults.disabled = true;
    status.textContent = "Updating saved legacy prices…";
    try {
      await withEditorAction(async () => {
        const result = await request("update-legacy-prices", null, { method: "POST" });
        await load();
        render();
        status.textContent = `Updated ${result.updated} published beats.` +
          (result.skipped ? ` ${result.skipped} could not be updated. Try again after any open checkouts finish.` : "");
      });
    } catch (error) {
      status.textContent = error.message;
    } finally {
      updateDefaults.disabled = false;
    }
  };
  form.onsubmit = (event) => { event.preventDefault(); void save().catch(() => {}); };
  window.MBAProducerLicenses = {
    loadPrices: async () => (await load()).records,
    async openFor(id) {
      panel.open = true;
      await load();
      release.value = id;
      render();
      status.textContent = "";
      panel.scrollIntoView({ block: "start" });
      form.elements["basic-price"]?.focus({ preventScroll: true });
    },
    loadBulkSettings: () => request("settings", { bulk: "1" }),
    uploadFile: (id, kind, file, limits, progress) => uploadFile(id, kind, file, limits, progress, true),
    saveSettings,
    generateBulkMp3: (id) => request("generate-mp3", { release: id }, { method: "POST" }),
    showInUpload(context) {
      if (uploadContext) return;
      uploadContext = context;
      document.getElementById("producerLicenseWizard").append(panel);
      releasePicker.hidden = true;
      form.hidden = true;
      files.replaceChildren();
      panel.open = true;
      void loadAndRender();
    },
    restore() {
      if (!uploadContext) return;
      uploadContext = null;
      panel.open = false;
      releasePicker.hidden = false;
      document.getElementById("producerLicenseHome").append(panel);
    },
    async preparePublish({ published = false } = {}) {
      if (!uploadContext) throw new Error("Open the beat upload to set up its licenses.");
      if (busy) throw new Error("Wait for the current beat file or settings to finish saving.");
      if (loading) await loading;
      if (form.hidden) throw new Error("Beat licensing is unavailable. Reopen the beat and try again.");
      const record = selectedRecord();
      if (record?.sold) return;
      if (!form.reportValidity()) throw new Error("Complete the beat license prices and terms.");
      const pendingFiles = selectedFiles();
      const uploaded = availableFiles();
      const usable = Object.entries(data.tiers).some(([key, tier]) =>
        form.elements[key + "-enabled"].checked && requiredFormats(key, tier, record).every((kind) => uploaded.has(kind)));
      if (!published && !uploaded.has("mp3") && !(uploaded.has("wav") && uploaded.has("preview"))) {
        throw new Error("Add an original MP3, select Generate MP3 from WAV, or add a WAV and a custom MP3 preview.");
      }
      if (!published && !usable && !(form.elements.supportEnabled.checked && (uploaded.has("tagged") || uploaded.has("mp3")))) throw new Error("Enable at least one license that matches the files you added.");
      for (const input of pendingFiles) await uploaders.get(input)();
      if (shouldGenerateMp3() && selectedRecord()?.files.includes("wav")) {
        await withEditorAction(async () => generateMp3(await ensureRelease()));
      }
      await save();
    },
  };
})();
