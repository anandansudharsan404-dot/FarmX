(function () {
  const fileInput = document.getElementById("plant-file");
  if (!fileInput) return;
  const cameraInput = document.getElementById("plant-camera");
  const preview = document.getElementById("plant-preview");
  const previewWrap = document.getElementById("plant-preview-wrap");
  const fileName = document.getElementById("plant-file-name");
  const analyzeButton = document.getElementById("plant-analyze");
  const removeButton = document.getElementById("plant-remove");
  const progress = document.getElementById("plant-progress");
  const status = document.getElementById("plant-status");
  const errorBox = document.getElementById("plant-error");
  const resultPanel = document.getElementById("plant-result");
  const dropzone = document.getElementById("plant-dropzone");
  let file = null;
  let previewUrl = "";
  let currentReport = null;

  function setFile(candidate) {
    hideError();
    if (!candidate) return;
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(candidate.type)) return showError("Choose a JPG, PNG, or WEBP image.");
    if (candidate.size > 4 * 1024 * 1024) return showError("This image is larger than 4 MB. Choose a smaller image.");
    file = candidate;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
    fileName.textContent = `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`;
    previewWrap.hidden = false;
    analyzeButton.disabled = false;
    removeButton.disabled = false;
    resultPanel.hidden = true;
  }

  fileInput.addEventListener("change", () => setFile(fileInput.files[0]));
  cameraInput.addEventListener("change", () => setFile(cameraInput.files[0]));
  document.getElementById("plant-camera-button").addEventListener("click", () => cameraInput.click());
  removeButton.addEventListener("click", resetUpload);
  document.getElementById("plant-another").addEventListener("click", resetUpload);
  dropzone.addEventListener("dragover", event => { event.preventDefault(); dropzone.classList.add("is-dragging"); });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragging"));
  dropzone.addEventListener("drop", event => {
    event.preventDefault();
    dropzone.classList.remove("is-dragging");
    setFile(event.dataTransfer.files[0]);
  });

  analyzeButton.addEventListener("click", async () => {
    if (!file) return;
    analyzeButton.disabled = true;
    removeButton.disabled = true;
    progress.hidden = false;
    status.textContent = "Preparing image...";
    hideError();
    try {
      const image = await prepareImage(file);
      const language = document.getElementById("langSelect")?.value || "en";
      const response = await postAnalysis({ image, language });
      currentReport = response;
      renderResult(response);
      addHistoryItem(response);
    } catch (error) {
      showError(error.message || "Image analysis failed. Please try another photo.");
    } finally {
      progress.hidden = true;
      analyzeButton.disabled = !file;
      removeButton.disabled = !file;
    }
  });

  document.getElementById("plant-download").addEventListener("click", downloadReport);
  document.querySelectorAll(".plant-history-item").forEach(button => {
    button.addEventListener("click", () => loadReport(button.dataset.reportId));
  });

  function prepareImage(source) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      const url = URL.createObjectURL(source);
      image.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => {
          if (!blob) return reject(new Error("Could not prepare this image."));
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error("Could not read this image."));
          reader.readAsDataURL(blob);
        }, "image/jpeg", .88);
      };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This image could not be opened.")); };
      image.src = url;
    });
  }

  function postAnalysis(payload) {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("POST", "/plant-analyzer/analyze");
      request.setRequestHeader("Content-Type", "application/json");
      request.upload.onprogress = event => {
        if (event.lengthComputable) status.textContent = `Uploading image... ${Math.round(event.loaded / event.total * 100)}%`;
      };
      request.upload.onload = () => { status.textContent = "Image received. Checking visible symptoms..."; };
      request.onload = () => {
        let data;
        try { data = JSON.parse(request.responseText); }
        catch { return reject(new Error("The analyzer returned an unreadable response.")); }
        if (request.status < 200 || request.status >= 300) return reject(new Error(data.error || "Analysis failed."));
        resolve(data);
      };
      request.onerror = () => reject(new Error("Could not reach the plant analysis service."));
      request.send(JSON.stringify(payload));
    });
  }

  async function loadReport(id) {
    hideError();
    progress.hidden = false;
    status.textContent = "Loading your saved report...";
    try {
      const response = await fetch(`/plant-analyzer/api/reports/${encodeURIComponent(id)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load report.");
      currentReport = data;
      renderResult(data);
    } catch (error) { showError(error.message); }
    finally { progress.hidden = true; }
  }

  function renderResult(report) {
    const result = report.result;
    if (!result) return showError("This report does not contain a readable result.");
    text("result-disease", result.disease_name || "Needs clearer photo");
    text("result-certainty", ({ possible: "Possible match", uncertain: "Uncertain", healthy: "No visible disease signs", unknown: "Unknown" })[result.certainty] || "Uncertain");
    text("result-crop", result.crop_name || "Unknown");
    text("result-category", result.category || "Unknown");
    text("result-severity", result.severity || "Unknown");
    text("result-confidence", result.confidence_score == null ? "Unavailable" : `${result.confidence_score}%`);
    fillList("result-symptoms", result.symptoms);
    fillList("result-causes", result.possible_causes);
    fillList("result-conditions", result.favourable_conditions);
    fillList("result-treatment", result.treatment);
    fillList("result-prevention", result.prevention);
    const image = document.getElementById("result-image");
    image.src = report.imageUrl;
    image.onerror = () => { image.alt = "Saved image is unavailable"; };
    resultPanel.hidden = false;
    resultPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function addHistoryItem(report) {
    const list = document.querySelector(".plant-history-list");
    if (!list) return;
    document.getElementById("plant-empty-history")?.remove();
    const button = document.createElement("button");
    button.className = "plant-history-item";
    button.type = "button";
    button.dataset.reportId = report.id;
    const leaf = document.createElement("span");
    leaf.className = "plant-history-leaf";
    leaf.textContent = "🌱";
    const summary = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = `${report.result.crop_name} - ${report.result.disease_name}`;
    const date = document.createElement("small");
    date.textContent = new Date().toLocaleString();
    summary.append(title, date);
    const open = document.createElement("span");
    open.className = "plant-history-open";
    open.textContent = "View";
    button.append(leaf, summary, open);
    button.addEventListener("click", () => loadReport(report.id));
    list.prepend(button);
  }

  function downloadReport() {
    if (!currentReport?.result) return;
    const result = currentReport.result;
    const sections = [
      `FarmX Plant Disease Analyzer Report`,
      `Crop: ${result.crop_name || "Unknown"}`,
      `Possible disease: ${result.disease_name || "Unknown"}`,
      `Category: ${result.category || "Unknown"}`,
      `Severity: ${result.severity || "Unknown"}`,
      `Calibrated confidence: Unavailable`,
      `Certainty: ${result.certainty || "uncertain"}`,
      "", "Visible symptoms:", ...(result.symptoms || []).map(item => `- ${item}`),
      "", "Possible causes:", ...(result.possible_causes || []).map(item => `- ${item}`),
      "", "Treatment and care:", ...(result.treatment || []).map(item => `- ${item}`),
      "", "Prevention:", ...(result.prevention || []).map(item => `- ${item}`),
      "", "AI visual screening only. Confirm with a local KVK/agriculture officer before treatment decisions."
    ];
    const url = URL.createObjectURL(new Blob([sections.join("\n")], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `farmx-plant-report-${currentReport.id || "analysis"}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function fillList(id, items) {
    const target = document.getElementById(id);
    target.replaceChildren();
    const values = Array.isArray(items) ? items : [];
    if (!values.length) values.push("Not enough visible evidence to report this reliably.");
    values.forEach(value => {
      const item = document.createElement("li");
      item.textContent = value;
      target.appendChild(item);
    });
  }
  function text(id, value) { document.getElementById(id).textContent = value; }
  function showError(message) { errorBox.textContent = message; errorBox.hidden = false; }
  function hideError() { errorBox.hidden = true; errorBox.textContent = ""; }
  function resetUpload() {
    file = null;
    currentReport = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = "";
    preview.removeAttribute("src");
    fileInput.value = "";
    cameraInput.value = "";
    previewWrap.hidden = true;
    resultPanel.hidden = true;
    analyzeButton.disabled = true;
    removeButton.disabled = true;
    hideError();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
})();
