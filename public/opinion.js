/* The form of the public second opinion page (/opinion). The server checks everything again. */
(() => {
  const form = document.querySelector("form[data-settings]");
  if (!form) return;
  const settings = JSON.parse(form.dataset.settings);
  const { text } = settings;
  const at = (id) => document.getElementById(id);
  const fill = (words, values) =>
    words.replace(/\{(\w+)\}/g, (all, key) => (key in values ? values[key] : all));
  const newId = () => {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const hex = [...b].map((n) => n.toString(16).padStart(2, "0")).join("");
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  };
  const id = newId();
  let files = [];
  let token = "";
  let widget;

  const showError = (name, message) => {
    const line = at(`${name}-error`);
    line.textContent = message;
    line.hidden = !message;
    const input = at(name);
    if (input) input.setAttribute("aria-invalid", String(Boolean(message)));
  };

  /* ---------- the country code beside the number ---------- */
  const country = at("country");
  const showDial = () => {
    at("dial").textContent = `+${country.selectedOptions[0]?.dataset.dial ?? ""}`;
  };
  country.addEventListener("change", showDial);
  // The browser may have kept an earlier choice.
  showDial();

  /* ---------- the files ---------- */
  const showFiles = () => {
    at("file-list").replaceChildren(
      ...files.map((file) => {
        const line = document.createElement("li");
        const name = document.createElement("span");
        name.dir = "auto";
        name.textContent = file.name;
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", fill(text.remove, { file: file.name }));
        remove.addEventListener("click", () => {
          files = files.filter((f) => f !== file);
          showFiles();
          showError("files", "");
          at("files").focus();
        });
        line.append(name, remove);
        return line;
      }),
    );
  };
  at("files").addEventListener("change", (event) => {
    let problem = "";
    for (const file of event.target.files) {
      const isKnown = files.some((f) => f.name === file.name && f.size === file.size);
      if (isKnown) continue;
      if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) {
        problem = fill(text.type, { file: file.name });
      } else if (file.size > settings.maxBytes) {
        problem = fill(text.size, { file: file.name });
      } else if (files.length >= settings.maxFiles) problem = text.tooMany;
      else files.push(file);
    }
    event.target.value = "";
    showFiles();
    showError("files", problem);
  });

  /* ---------- Cloudflare Turnstile, loaded only when somebody comes to the form ---------- */
  const loadCheck = () => {
    if (widget !== undefined) return;
    widget = null;
    window.opinionCheckReady = () => {
      widget = window.turnstile.render("#check", {
        sitekey: settings.siteKey,
        action: "opinion",
        language: settings.language,
        size: "flexible",
        callback: (value) => {
          token = value;
          at("form-error").hidden = true;
        },
        "expired-callback": () => (token = ""),
        "error-callback": () => {
          token = "";
        },
      });
    };
    const script = document.createElement("script");
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=opinionCheckReady";
    // A weak connection: the next try loads it again.
    script.onerror = () => {
      widget = undefined;
    };
    document.head.append(script);
  };
  const seen = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      seen.disconnect();
      loadCheck();
    },
    { rootMargin: "300px" },
  );
  seen.observe(form);

  /* ---------- sending ---------- */
  const showProblem = (message) => {
    const line = at("form-error");
    line.textContent = message;
    line.hidden = !message;
  };
  const problems = () => {
    const digits = at("phone").value.replace(/[\s()+.-]/g, "");
    const found = {
      name: at("name").value.trim().length < 2 ? text.name : "",
      country: country.value ? "" : text.country,
      phone: digits.length < 7 ? text.phone : "",
      condition: at("condition").value.trim().length < 2 ? text.condition : "",
      consent: at("consent").checked ? "" : text.consent,
    };
    for (const [name, message] of Object.entries(found)) showError(name, message);
    return Object.keys(found).filter((name) => found[name]);
  };
  for (const name of ["name", "country", "phone", "condition", "consent"]) {
    at(name).addEventListener("input", () => showError(name, ""));
  }

  const sendFile = async (file, number, key) => {
    // Twice, because a phone's connection can drop for a moment.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch("/api/public/opinion/file", {
          method: "POST",
          headers: {
            "content-type": file.type,
            "x-file-key": key,
            "x-file-number": String(number),
            "x-file-name": encodeURIComponent(file.name.slice(0, 200)),
          },
          body: file,
        });
        if (response.ok) return true;
        if (response.status < 500) return false;
      } catch {
        // Tried once more.
      }
    }
    return false;
  };

  const send = async () => {
    const response = await fetch("/api/public/opinion/form", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id,
        language: settings.language,
        name: at("name").value,
        country: country.value,
        phone: at("phone").value,
        condition: at("condition").value,
        files: files.length,
        consent: true,
        consentKey: settings.consentKey,
        token,
        query: location.search.slice(1, 4000),
      }),
    });
    return response.json();
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    showProblem("");
    const [first] = problems();
    if (first) {
      at(first).focus();
      return;
    }
    if (!token) {
      loadCheck();
      showProblem(text.check);
      return;
    }
    const button = form.querySelector("button[type=submit]");
    const progress = at("progress");
    button.disabled = true;
    progress.textContent = text.sending;
    const sent = await send().catch(() => ({ ok: false, problem: "failed" }));
    // A token works once.
    token = "";
    if (!sent.ok) {
      button.disabled = false;
      progress.textContent = "";
      if (widget) window.turnstile.reset(widget);
      if (sent.problem === "phone") {
        showError("phone", text.phone);
        at("phone").focus();
      } else showProblem(text[sent.problem] ?? text.failed);
      return;
    }
    const lost = [];
    for (const [index, file] of files.entries()) {
      progress.textContent = fill(text.sendingFile, { n: index + 1, all: files.length });
      if (!(await sendFile(file, index + 1, sent.fileKey))) lost.push(file.name);
    }
    if (lost.length) {
      at("done-files").textContent = fill(text.filesFailed, { files: lost.join(", ") });
      at("done-files").hidden = false;
    }
    form.hidden = true;
    at("done").hidden = false;
    at("done").focus();
    at("done").scrollIntoView({ block: "center" });
  });
})();
