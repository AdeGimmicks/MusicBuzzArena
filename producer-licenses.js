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
  let wizardBeat = "";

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
    const record = data.records.find((item) => item.releaseId === release.value);
    form.hidden = !release.value;
    form.querySelector('button[type="submit"]').disabled = !release.value || !!record?.sold;
    if (!release.value) return;
    form.elements.bpm.value = record?.bpm || "";
    form.elements.musicalKey.value = record?.musicalKey || "";
    form.elements.bpm.disabled = form.elements.musicalKey.disabled = !!record?.sold;
    for (const [key, tier] of Object.entries(data.tiers)) {
      const group = document.createElement("fieldset");
      const title = document.createElement("legend");
      title.textContent = tier.name;
      group.append(title);
      const saved = record?.licenses?.[key];
      field(group, "Enable license", "checkbox", { name: key + "-enabled", checked: saved?.enabled ?? true });
      field(group, "Price (USD)", "number", { name: key + "-price", min: ".50", max: "99999.99", step: ".01", required: true, value: ((saved?.cents ?? tier.cents) / 100).toFixed(2) });
      field(group, "License terms", "textarea", { name: key + "-terms", maxLength: 2400, required: true, value: saved?.terms || tier.terms });
      group.disabled = !!record?.sold;
      fields.append(group);
    }
    for (const [kind, label, accept] of [
      ["preview", "Separate preview clip (MP3)", ".mp3"], ["mp3", "Original MP3", ".mp3"],
      ["wav", "Original WAV", ".wav"], ["stems", "Optional stems (ZIP)", ".zip"],
    ]) {
      const box = document.createElement("div");
      const caption = record?.files.includes(kind) ? label + " · uploaded" : label;
      const input = field(box, caption, "file", { accept, disabled: !!record?.sold });
      const button = document.createElement("button");
      button.textContent = "Upload file";
      button.type = "button";
      button.className = "secondary-button";
      button.disabled = !!record?.sold;
      button.onclick = async () => {
        const file = input.files[0];
        if (!file) { status.textContent = "Choose a file first."; return; }
        button.disabled = true;
        status.textContent = "Uploading " + label + "…";
        try {
          await request("upload", { release: release.value, kind }, { method: "POST", body: file });
          const inputs = [...form.querySelectorAll("input, textarea")].map((control) => ({
            name: control.name, value: control.value, checked: control.checked,
          }));
          await load();
          for (const item of inputs) {
            const control = form.elements[item.name];
            if (control) { control.value = item.value; control.checked = item.checked; }
          }
          status.textContent = label + " saved. Save the license settings when your files are ready.";
        } catch (error) { status.textContent = error.message; button.disabled = false; }
      };
      box.append(button);
      files.append(box);
    }
  }

  async function load() {
    const before = wizardBeat || release.value;
    data = await request("settings");
    release.replaceChildren(new Option("Choose a beat", ""), ...data.releases.map((item) => new Option(item.title, item.id)));
    if (before) release.value = before;
    release.disabled = Boolean(wizardBeat);
    render();
  }

  panel.addEventListener("toggle", () => {
    if (panel.open && !wizardBeat) void load().catch((error) => { status.textContent = error.message; });
  });
  release.onchange = () => { status.textContent = ""; render(); };
  async function save() {
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const licenses = Object.fromEntries(Object.keys(data.tiers).map((key) => [key, {
        enabled: form.elements[key + "-enabled"].checked,
        cents: Math.round(Number(form.elements[key + "-price"].value) * 100),
        terms: form.elements[key + "-terms"].value,
      }]));
      await request("settings", { release: release.value }, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bpm: form.elements.bpm.value, musicalKey: form.elements.musicalKey.value, licenses }) });
      await load();
      status.textContent = "Beat license settings saved.";
    } catch (error) { status.textContent = error.message; button.disabled = false; throw error; }
  }

  form.onsubmit = (event) => { event.preventDefault(); void save().catch(() => {}); };
  window.MBAProducerLicenses = {
    async editDuringUpload(id) {
      wizardBeat = id;
      document.getElementById("producerLicenseWizard").append(panel);
      panel.open = true;
      await load();
      panel.scrollIntoView({ block: "start" });
    },
    restore() {
      if (!wizardBeat) return;
      wizardBeat = "";
      panel.open = false;
      release.disabled = false;
      document.getElementById("producerLicenseHome").append(panel);
    },
    async preparePublish(id) {
      if (wizardBeat !== id || !data) await this.editDuringUpload(id);
      const record = data.records.find((item) => item.releaseId === id);
      if (record?.sold) return;
      if (!form.reportValidity()) throw new Error("Complete the beat license prices and terms.");
      const uploaded = record?.files || [];
      const usable = Object.entries(data.tiers).some(([key, tier]) =>
        form.elements[key + "-enabled"].checked && tier.required.every((kind) => uploaded.includes(kind)));
      if (!usable || !uploaded.includes("preview") || !["mp3", "wav"].some((kind) => uploaded.includes(kind))) {
        throw new Error("Upload a separate preview and the original files needed for at least one enabled license.");
      }
      await save();
    },
  };
})();
