(function () {
  const dashboard = document.getElementById("schemes-page");
  const details = document.getElementById("scheme-detail");
  const savedPage = document.getElementById("saved-schemes-page");
  const isSignedIn = dashboard?.dataset.authenticated === "true" || details?.dataset.authenticated === "true";

  function statusLabel(status) {
    return ({ accepting: "Accepting applications", window_varies: "Window varies", ongoing: "Ongoing service", upcoming: "Upcoming", closed: "Closed", verification_required: "Verification required" })[status] || "Verification required";
  }
  function makeButton(label, className, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `schemes-button ${className}`;
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }
  function makeCard(scheme) {
    const card = document.createElement("article");
    card.className = "scheme-card";
    const top = document.createElement("div");
    top.className = "scheme-card-top";
    const level = document.createElement("span");
    level.className = "scheme-level";
    level.textContent = scheme.government_level === "central" ? "Central Government" : "Tamil Nadu Government";
    const state = document.createElement("span");
    state.className = `scheme-status status-${scheme.application_status}`;
    state.textContent = statusLabel(scheme.application_status);
    top.append(level, state);
    const title = document.createElement("h3");
    title.textContent = scheme.scheme_name;
    const department = document.createElement("p");
    department.className = "scheme-department";
    department.textContent = scheme.department;
    const description = document.createElement("p");
    description.className = "scheme-card-description";
    description.textContent = scheme.short_description;
    const benefit = document.createElement("p");
    benefit.className = "scheme-benefit";
    benefit.textContent = `Benefits: ${scheme.benefits}`;
    const eligibility = document.createElement("p");
    eligibility.className = "scheme-beneficiary";
    eligibility.textContent = `Potential beneficiaries: ${scheme.beneficiaries}`;
    const actions = document.createElement("div");
    actions.className = "scheme-card-actions";
    const detail = document.createElement("a");
    detail.className = "schemes-button schemes-button-secondary";
    detail.href = `/government-schemes/${scheme.id}`;
    detail.textContent = "View details";
    const apply = document.createElement("a");
    apply.className = "schemes-button schemes-button-primary";
    apply.href = scheme.official_url;
    apply.target = "_blank";
    apply.rel = "noopener noreferrer";
    apply.textContent = scheme.application_status === "accepting" ? "Apply now" : "Check official status";
    actions.append(detail, apply);
    if (isSignedIn) {
      actions.appendChild(makeButton(scheme.saved ? "Remove saved" : "Save scheme", "schemes-button-secondary", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const response = await fetch(`/government-schemes/api/saved/${scheme.id}`, { method: scheme.saved ? "DELETE" : "POST" });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Could not update saved schemes.");
          scheme.saved = !scheme.saved;
          button.textContent = scheme.saved ? "Remove saved" : "Save scheme";
        } catch (error) { window.alert(error.message); }
        finally { button.disabled = false; }
      }));
    } else {
      const signIn = document.createElement("a");
      signIn.className = "schemes-button schemes-button-secondary";
      signIn.href = "/auth/login";
      signIn.textContent = "Sign in to save";
      actions.appendChild(signIn);
    }
    const verified = document.createElement("p");
    verified.className = "scheme-verified";
    verified.textContent = `Source checked: ${formatDate(scheme.last_verified_at)} · ${scheme.verification_note}`;
    const source = document.createElement("a");
    source.href = scheme.source_url;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = "Official source";
    verified.append(document.createTextNode(" "), source);
    card.append(top, title, department, description, benefit, eligibility, actions, verified);
    return card;
  }
  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString();
  }
  function renderCards(target, schemes, emptyText) {
    target.replaceChildren();
    if (!schemes.length) {
      const empty = document.createElement("p");
      empty.className = "schemes-empty";
      empty.textContent = emptyText;
      target.appendChild(empty);
      return;
    }
    schemes.forEach(scheme => target.appendChild(makeCard(scheme)));
  }

  async function loadSummary() {
    try {
      const response = await fetch("/government-schemes/api/summary");
      if (!response.ok) throw new Error();
      const summary = await response.json();
      setText("stat-total", summary.total);
      setText("stat-central", summary.central_count);
      setText("stat-tn", summary.tn_count);
      setText("stat-recent", summary.recent_count);
      setText("stat-open", summary.accepting_count);
    } catch { ["stat-total", "stat-central", "stat-tn", "stat-recent", "stat-open"].forEach(id => setText(id, "—")); }
  }
  function setText(id, value) { const node = document.getElementById(id); if (node) node.textContent = value ?? "0"; }

  if (dashboard) {
    const target = document.getElementById("schemes-grid");
    const filters = ["scheme-search", "scheme-government", "scheme-category", "scheme-eligibility", "scheme-status"];
    let timer;
    const load = async () => {
      const params = new URLSearchParams({
        search: document.getElementById("scheme-search").value,
        government: document.getElementById("scheme-government").value,
        category: document.getElementById("scheme-category").value,
        eligibility: document.getElementById("scheme-eligibility").value,
        status: document.getElementById("scheme-status").value
      });
      target.innerHTML = "";
      const loading = document.createElement("p");
      loading.className = "schemes-loading";
      loading.textContent = "Loading schemes...";
      target.appendChild(loading);
      try {
        const response = await fetch(`/government-schemes/api/schemes?${params}`);
        if (!response.ok) throw new Error("Could not load scheme information.");
        const data = await response.json();
        renderCards(target, data.schemes, "No schemes match these filters. Try clearing a filter or check the official department portal.");
        setText("scheme-count", `${data.schemes.length} scheme${data.schemes.length === 1 ? "" : "s"}`);
      } catch (error) {
        target.replaceChildren();
        const message = document.createElement("p");
        message.className = "schemes-empty";
        message.textContent = error.message;
        target.appendChild(message);
      }
    };
    filters.forEach(id => document.getElementById(id).addEventListener(id.includes("search") || id.includes("eligibility") ? "input" : "change", () => {
      clearTimeout(timer);
      timer = setTimeout(load, 180);
    }));
    load();
    loadSummary();

    document.getElementById("eligibility-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      button.textContent = "Checking public scheme information...";
      const results = document.getElementById("eligibility-results");
      results.hidden = false;
      results.replaceChildren();
      try {
        const values = Object.fromEntries(new FormData(form).entries());
        const response = await fetch("/government-schemes/api/eligibility", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not check schemes.");
        renderCards(results, data.schemes, "No matching schemes were found. Ask the local department to check current programmes.");
        document.getElementById("eligibility-disclaimer").textContent = data.disclaimer;
      } catch (error) {
        results.replaceChildren();
        const message = document.createElement("p");
        message.className = "schemes-empty";
        message.textContent = error.message;
        results.appendChild(message);
      } finally { button.disabled = false; button.textContent = "Show potentially relevant schemes"; }
    });
  }

  if (details) {
    const button = details.querySelector(".scheme-save-button");
    button?.addEventListener("click", async () => {
      if (!isSignedIn) { window.location.href = "/auth/login"; return; }
      button.disabled = true;
      try {
        const response = await fetch(`/government-schemes/api/saved/${details.dataset.schemeId}`, { method: "POST" });
        if (!response.ok) throw new Error("Could not save this scheme.");
        button.textContent = "Saved to My Schemes";
      } catch (error) { window.alert(error.message); }
      finally { button.disabled = false; }
    });
  }

  if (savedPage) loadSavedSchemes();
  async function loadSavedSchemes() {
    const list = document.getElementById("saved-schemes-list");
    const empty = document.getElementById("saved-schemes-empty");
    const status = document.getElementById("saved-schemes-status");
    try {
      const response = await fetch("/government-schemes/api/saved");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load saved schemes.");
      list.replaceChildren();
      status.hidden = true;
      if (!data.schemes.length) { empty.hidden = false; return; }
      empty.hidden = true;
      data.schemes.forEach(scheme => list.appendChild(makeSavedCard(scheme)));
    } catch (error) { status.textContent = error.message; }
  }
  function makeSavedCard(scheme) {
    const card = document.createElement("article");
    card.className = "saved-scheme-card";
    const head = document.createElement("div");
    head.className = "saved-scheme-head";
    const info = document.createElement("div");
    const level = document.createElement("span");
    level.className = "scheme-level";
    level.textContent = scheme.government_level === "central" ? "Central Government" : "Tamil Nadu Government";
    const title = document.createElement("h2");
    title.textContent = scheme.scheme_name;
    const desc = document.createElement("p");
    desc.className = "schemes-muted";
    desc.textContent = scheme.short_description;
    info.append(level, title, desc);
    const apply = document.createElement("a");
    apply.href = `/government-schemes/${scheme.id}`;
    apply.className = "schemes-button schemes-button-secondary";
    apply.textContent = "View details";
    head.append(info, apply);
    const edit = document.createElement("div");
    edit.className = "saved-scheme-edit";
    const statusLabel = document.createElement("label");
    statusLabel.append(document.createTextNode("My application tracking"));
    const select = document.createElement("select");
    [["saved", "Saved"], ["planning", "Planning to apply"], ["applied", "Applied"], ["approved", "Approved"], ["not_approved", "Not approved"]].forEach(([value, label]) => {
      const option = document.createElement("option"); option.value = value; option.textContent = label; select.appendChild(option);
    });
    select.value = scheme.tracking_status;
    statusLabel.appendChild(select);
    const noteLabel = document.createElement("label");
    noteLabel.append(document.createTextNode("Private notes (up to 2,000 characters)"));
    const note = document.createElement("textarea");
    note.maxLength = 2000;
    note.value = scheme.notes || "";
    note.placeholder = "Add your own reminder or application note";
    noteLabel.appendChild(note);
    const actions = document.createElement("div");
    actions.className = "saved-scheme-actions";
    actions.appendChild(makeButton("Save notes", "schemes-button-primary", async buttonEvent => {
      const button = buttonEvent.currentTarget; button.disabled = true;
      try {
        const response = await fetch(`/government-schemes/api/saved/${scheme.id}`, {
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ trackingStatus: select.value, notes: note.value })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not update notes.");
        button.textContent = "Saved";
        setTimeout(() => { button.textContent = "Save notes"; }, 1200);
      } catch (error) { window.alert(error.message); }
      finally { button.disabled = false; }
    }));
    actions.appendChild(makeButton("Remove", "schemes-button-secondary", async buttonEvent => {
      const button = buttonEvent.currentTarget; button.disabled = true;
      try {
        const response = await fetch(`/government-schemes/api/saved/${scheme.id}`, { method: "DELETE" });
        if (!response.ok) throw new Error("Could not remove this scheme.");
        card.remove();
        if (!document.querySelector(".saved-scheme-card")) document.getElementById("saved-schemes-empty").hidden = false;
      } catch (error) { window.alert(error.message); button.disabled = false; }
    }));
    edit.append(statusLabel, noteLabel, actions);
    card.append(head, edit);
    return card;
  }
})();
