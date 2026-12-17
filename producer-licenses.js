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
  const releasePicker = document.getElementById("producerLicenseRelease");
  const formatNames = { mp3: "MP3", wav: "WAV", stems: "Stems" };

  const selectedId = () => uploadContext ? uploadContext.getId() : release.value;

  function ensureRelease() {
    if (!uploadContext) return Promise.resolve(release.value);
    return uploadContext.ensureDraft();
  }

  function selectedRecord() {
    return data.records.find((item) => item.releaseId === selectedId());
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
      ...options, headers: { ...headers, ...options.headers },
    });
    const payload = await response.json();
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

  function render() {
    fields.replaceChildren();
    files.replaceChildren();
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
      const requiredFormats = tier.required.map((kind) => formatNames[kind]).join(" + ");
      formats.textContent = key === "exclusive" ? "All available files" :
        key === "unlimited" ? requiredFormats + " + available stems" : requiredFormats;
      group.append(formats);
      const availability = document.createElement("p");
      availability.dataset.licenseAvailability = key;
      availability.className = "field-note";
      group.append(availability);
      const saved = record?.licenses?.[key];
      const enabled = field(group, "Enable license", "checkbox", { name: key + "-enabled", checked: saved?.enabled ?? true });
      enabled.addEventListener("change", updateAvailability);
      field(group, "Price (USD)", "number", { name: key + "-price", min: ".50", max: "99999.99", step: ".01", required: true, value: ((saved?.cents ?? tier.cents) / 100).toFixed(2) });
      field(group, "License terms", "textarea", { name: key + "-terms", maxLength: 2400, required: true, value: saved?.terms || tier.terms });
      group.disabled = !!record?.sold;
      fields.append(group);
    }
    for (const [kind, label, accept] of [
      ["preview", "Custom preview (optional MP3)", ".mp3"], ["mp3", "Original MP3", ".mp3"],
      ["wav", "Original WAV", ".wav"], ["stems", "Optional stems (ZIP)", ".zip"],
    ]) {
      const box = document.createElement("div");
      const caption = record?.files.includes(kind) ? label + " · uploaded" : label;
      const input = field(box, caption, "file", { accept, disabled: !!record?.sold });
      input.dataset.beatFile = kind;
      const button = document.createElement("button");
      button.textContent = kind === "stems"
        ? record?.files.includes(kind) ? "Replace stems ZIP" : "Upload stems ZIP"
        : "Upload file";
      button.type = "button";
      button.className = "secondary-button";
      button.disabled = !!record?.sold;
      input.addEventListener("change", updateAvailability);
      const upload = async () => {
        const file = input.files[0];
        if (!file) { status.textContent = "Choose a file first."; return; }
        button.disabled = true;
        status.textContent = "Uploading " + label + "…";
        try {
          await withEditorAction(async () => {
            const id = await ensureRelease();
            await request("upload", { release: id, kind }, { method: "POST", body: file });
            const saved = getOrCreateRecord(id);
            if (!saved.files.includes(kind)) saved.files.push(kind);
            input.parentElement.firstChild.textContent = label + " · uploaded";
            input.value = "";
            if (kind === "stems") button.textContent = "Replace stems ZIP";
            if (selectedId() === id) updateAvailability();
            status.textContent = label + " saved.";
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
      files.append(box);
    }
    updateAvailability();
  }

  function selectedFiles() {
    return [...files.querySelectorAll("[data-beat-file]")].filter((input) => input.files.length);
  }

  function updateAvailability() {
    const uploaded = [...(selectedRecord()?.files || []), ...selectedFiles().map((input) => input.dataset.beatFile)];
    for (const [key, tier] of Object.entries(data.tiers)) {
      const note = fields.querySelector(`[data-license-availability="${key}"]`);
      const missing = tier.required.filter((kind) => !uploaded.includes(kind));
      if (key === "exclusive" && !uploaded.includes("mp3") && !uploaded.includes("preview")) missing.push("preview");
      if (key === "exclusive" && !uploaded.includes("mp3") && !uploaded.includes("wav")) {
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
      release.replaceChildren(new Option("Choose a beat", ""), ...data.releases.map((item) => new Option(item.title || "Untitled beat", item.id)));
      if (before) release.value = before;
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
        await request("settings", { release: id }, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bpm, musicalKey, licenses }) });
        Object.assign(getOrCreateRecord(id), { bpm, musicalKey, licenses });
        status.textContent = "Beat license settings saved.";
      });
    } catch (error) {
      status.textContent = error.message;
      throw error;
    } finally {
      button.disabled = false;
    }
  }

  form.onsubmit = (event) => { event.preventDefault(); void save().catch(() => {}); };
  window.MBAProducerLicenses = {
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
      const uploaded = [...(record?.files || []), ...pendingFiles.map((input) => input.dataset.beatFile)];
      const usable = Object.entries(data.tiers).some(([key, tier]) =>
        form.elements[key + "-enabled"].checked && tier.required.every((kind) => uploaded.includes(kind)));
      if (!published && !uploaded.includes("mp3") && !(uploaded.includes("wav") && uploaded.includes("preview"))) {
        throw new Error("Add an original MP3, or add an original WAV and a custom MP3 preview.");
      }
      if (!published && !usable) throw new Error("Enable at least one license that matches the files you added.");
      for (const input of pendingFiles) await uploaders.get(input)();
      await save();
    },
  };
})();
