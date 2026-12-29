(function () {
  const page = document.getElementById("market-page");
  if (!page) return;
  const money = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
  const rupee = "\u20B9";
  const controls = {
    search: document.getElementById("market-search"), category: document.getElementById("market-category"),
    state: document.getElementById("market-state"), district: document.getElementById("market-district"),
    market: document.getElementById("market-market"), crop: document.getElementById("market-crop"),
    date: document.getElementById("market-date"), sort: document.getElementById("market-sort")
  };
  let currentPage = 1;
  let totalPages = 1;
  let filterTimer;
  let optionsData = null;
  let detectedCoordinates = null;

  function option(select, value, label = value) {
    const item = document.createElement("option");
    item.value = value;
    item.textContent = label;
    select.appendChild(item);
  }
  function fillSelect(select, values, firstLabel, selectedValue = "") {
    select.replaceChildren();
    option(select, "", firstLabel);
    values.forEach(value => option(select, value));
    if (values.includes(selectedValue)) select.value = selectedValue;
  }
  function fillDistricts(selectedValue = "") {
    const districts = controls.state.value && optionsData?.districtsByState?.[controls.state.value]
      ? optionsData.districtsByState[controls.state.value] : (optionsData?.districts || []);
    fillSelect(controls.district, districts, "All districts", selectedValue);
  }
  function formatDate(value) {
    if (!value) return "Date unavailable";
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("en-IN");
  }
  function price(value, unit) { return value == null ? "—" : `${rupee}${money.format(Number(value))}/${unit || "unit"}`; }
  function sourceUrl(source) {
    return String(source).includes("AGMARKNET")
      ? "https://data.gov.in/resource/current-daily-price-various-commodities-various-markets-mandi"
      : "https://acrop.app/mandi/tamil-nadu/thiruvallur/tiruvallur-uzhavar-sandhai";
  }
  function addCell(row, text, className = "") {
    const cell = document.createElement("td");
    cell.textContent = text;
    if (className) cell.className = className;
    row.appendChild(cell);
    return cell;
  }
  async function readJson(response) {
    const raw = await response.text();
    let data;
    try { data = JSON.parse(raw); }
    catch {
      let endpoint = "the market API";
      try { endpoint = new URL(response.url).pathname; } catch { /* keep the generic endpoint label */ }
      const detail = response.status === 404
        ? `No market API route matched ${endpoint}. Restart or redeploy the FarmX backend so it loads the new market routes.`
        : `The market API at ${endpoint} returned HTML instead of JSON. Check the server logs for a startup or routing error.`;
      throw new Error(`${detail} (HTTP ${response.status}).`);
    }
    if (!response.ok) throw new Error(data.error || `Market request failed (HTTP ${response.status}).`);
    return data;
  }

  async function loadOptions() {
    const response = await fetch("/market/api/options");
    const data = await readJson(response);
    data.categories.forEach(value => option(controls.category, value));
    optionsData = data;
    fillSelect(controls.state, data.states, "All states");
    fillDistricts();
    fillSelect(controls.market, data.markets, "All markets");
    fillSelect(controls.crop, data.crops, "All crops");
    fillSelect(document.getElementById("compare-crop"), data.crops, "Select a crop");
    fillSelect(document.getElementById("history-crop"), data.crops, "Select a crop");
    fillSelect(document.getElementById("history-market"), data.markets, "Select a market");
    applySavedLocation();
    restoreManualFilters();
    return data;
  }

  function normalizePlace(value) { return String(value || "").trim().toLocaleLowerCase().replace(/\s+/g, " "); }
  function matchingOption(select, value) {
    const wanted = normalizePlace(value);
    return [...select.options].find(item => item.value && normalizePlace(item.value) === wanted)?.value || "";
  }
  function setLocationFilters(location) {
    const state = matchingOption(controls.state, location.state);
    controls.state.value = state;
    fillDistricts();
    controls.district.value = matchingOption(controls.district, location.district);
    controls.market.value = "";
    currentPage = 1;
    loadPrices();
  }

  async function apiPost(path, body) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await readJson(response);
    if (data.success === false) throw new Error(data.error || "Location request failed.");
    return data;
  }

  function describeLocation(location, mode, accuracy) {
    const parts = [location.city, location.taluk, location.district, location.state].filter((part, index, all) => part && all.indexOf(part) === index);
    if (location.postcode) parts.push(`PIN ${location.postcode}`);
    const prefix = mode === "ip" ? "Approximate IP location" : "Detected by GPS";
    text("market-detected-place", `${prefix}: ${parts.join(", ") || "place details unavailable"}${mode === "gps" && Number.isFinite(accuracy) ? ` · GPS accuracy about ${Math.round(accuracy)} m` : ""}`);
    text("market-detection-status", mode === "ip"
      ? "GPS was unavailable. This approximate estimate uses your public IP address and can be inaccurate; choose your location manually if needed."
      : "Coordinates are sent to FarmX and its configured reverse-geocoding provider for location labels and distance search; they are not saved to your FarmX account.");
  }

  async function reverseLocation(lat, lon) {
    const data = await apiPost("/market/api/location/reverse-geocode", { lat, lon });
    return data.location;
  }

  async function useCoordinates(lat, lon, mode, accuracy, initialLocation = null) {
    detectedCoordinates = { lat, lon, mode };
    let location = initialLocation;
    try { location = { ...(location || {}), ...(await reverseLocation(lat, lon)) }; }
    catch { location ||= {}; }
    describeLocation(location, mode, accuracy);
    setLocationFilters(location);
    try { await loadNearbyMandis(); }
    catch (error) {
      const list = document.getElementById("market-nearby-list");
      list.textContent = `Nearby mandi search is unavailable: ${error.message}`;
    }
  }

  async function fallbackToIp(reason) {
    detectedCoordinates = null;
    text("market-detection-status", `${reason} Trying an approximate IP location...`);
    try {
      const data = await fetch("/market/api/location/ip").then(async response => {
        const body = await readJson(response);
        if (!body.success) throw new Error(body.error || body.message || "IP location unavailable.");
        return body.location;
      });
      await useCoordinates(data.latitude, data.longitude, "ip", null, data);
    } catch {
      text("market-detected-place", "Automatic location unavailable.");
      text("market-detection-status", "Location detection failed. Use the state, district, and mandi filters below.");
      document.getElementById("market-nearby-list").replaceChildren();
      const note = document.createElement("p"); note.className = "market-empty"; note.textContent = "No distance-based results without a location.";
      document.getElementById("market-nearby-list").appendChild(note);
    }
  }

  function detectLocation(force = false) {
    if (!force && localStorage.getItem("farmx-market-location-denied") === "1") {
      fallbackToIp("Location permission was previously denied in this tab.");
      return;
    }
    if (!navigator.geolocation) { fallbackToIp("This browser does not support GPS location."); return; }
    text("market-detection-status", "Requesting your location to find nearby mandis...");
    navigator.geolocation.getCurrentPosition(async position => {
      const { latitude, longitude, accuracy } = position.coords;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        fallbackToIp("The browser returned invalid coordinates."); return;
      }
      localStorage.removeItem("farmx-market-location-denied");
      await useCoordinates(latitude, longitude, "gps", accuracy);
    }, error => {
      if (error.code === 1) localStorage.setItem("farmx-market-location-denied", "1");
      const reason = error.code === 1 ? "Location permission was denied."
        : error.code === 3 ? "GPS location timed out." : "GPS location is unavailable.";
      fallbackToIp(reason);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 120000 });
  }

  async function loadNearbyMandis() {
    const list = document.getElementById("market-nearby-list");
    const priceOutput = document.getElementById("market-nearby-prices");
    list.replaceChildren();
    priceOutput.replaceChildren();
    if (!detectedCoordinates) {
      const note = document.createElement("p"); note.className = "market-empty"; note.textContent = "Detect your location to see distances to mandis with verified coordinates.";
      list.appendChild(note); return;
    }
    const radius = Number(document.getElementById("market-nearby-radius").value);
    const data = await apiPost("/market/api/nearby-mandis", { lat: detectedCoordinates.lat, lon: detectedCoordinates.lon, radius });
    if (!data.mandis.length) {
      const note = document.createElement("p"); note.className = "market-empty"; note.textContent = `No mandis with verified coordinates were found within ${radius} km. Increase the radius or use manual location filters.`;
      list.appendChild(note); return;
    }
    data.mandis.forEach(mandi => {
      const card = document.createElement("article"); card.className = "market-nearby-card";
      const title = document.createElement("strong"); title.textContent = mandi.mandi_name;
      const distanceLabel = detectedCoordinates.mode === "ip" ? `about ${mandi.distance_km} km from approximate IP location` : `${mandi.distance_km} km away`;
      const details = document.createElement("span"); details.textContent = `${mandi.district}, ${mandi.state} · ${distanceLabel}`;
      const freshness = document.createElement("span"); freshness.textContent = mandi.has_prices
        ? `Price reports available · latest ${formatDate(mandi.latest_price_date)}` : "Nearby mandi · no saved price reports";
      const coordinateSource = document.createElement("span"); coordinateSource.textContent = `Coordinates: ${mandi.coordinate_source || "source not recorded"}`;
      const button = document.createElement("button"); button.type = "button"; button.className = "market-button market-button-subtle";
      button.textContent = mandi.has_prices ? "View prices" : "No prices available"; button.disabled = !mandi.has_prices;
      if (mandi.has_prices) button.addEventListener("click", () => loadNearbyPrices(mandi));
      card.append(title, details, freshness, coordinateSource, button); list.appendChild(card);
    });
    const nearestReportingMandi = data.mandis.find(mandi => mandi.has_prices);
    if (nearestReportingMandi) await loadNearbyPrices(nearestReportingMandi);
    else priceOutput.textContent = "No mandi in this radius has saved price reports. Increase the radius or use the district filters below.";
  }

  async function loadNearbyPrices(mandi) {
    const output = document.getElementById("market-nearby-prices");
    output.textContent = "Loading saved price reports...";
    try {
      const data = await apiPost("/market/api/nearby-prices", { lat: detectedCoordinates.lat, lon: detectedCoordinates.lon,
        radius: Number(document.getElementById("market-nearby-radius").value), mandi_id: mandi.id });
      controls.state.value = matchingOption(controls.state, data.mandi.state) || "";
      fillDistricts(matchingOption(controls.district, data.mandi.district));
      controls.market.value = matchingOption(controls.market, data.mandi.mandi_name) || "";
      currentPage = 1; loadPrices();
      output.replaceChildren();
      const distanceLabel = detectedCoordinates.mode === "ip" ? `about ${data.mandi.distance_km} km (approximate IP location)` : `${data.mandi.distance_km} km`;
      const heading = document.createElement("h3"); heading.textContent = `${data.mandi.mandi_name} · ${distanceLabel}`;
      output.appendChild(heading);
      if (!data.records.length) { const empty = document.createElement("p"); empty.className = "market-empty"; empty.textContent = "Data currently unavailable for this mandi."; output.appendChild(empty); return; }
      const table = document.createElement("table"); table.className = "market-nearby-price-table";
      const head = document.createElement("tr"); ["Crop / variety", "Min", "Max", "Modal", "Reported", "Source"].forEach(label => { const th = document.createElement("th"); th.textContent = label; head.appendChild(th); });
      const thead = document.createElement("thead"); thead.appendChild(head); table.appendChild(thead);
      const tbody = document.createElement("tbody");
      data.records.forEach(record => { const row = document.createElement("tr");
        [`${record.crop_name} · ${record.variety} · ${record.grade}`, price(record.min_price, record.unit), price(record.max_price, record.unit), price(record.modal_price, record.unit), formatDate(record.price_date), record.source]
          .forEach(value => { const cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell); }); tbody.appendChild(row); });
      table.appendChild(tbody); output.appendChild(table);
    } catch (error) { output.textContent = error.message; }
  }

  function restoreManualFilters() {
    const remember = document.getElementById("market-remember-manual");
    let saved;
    try { saved = JSON.parse(localStorage.getItem("farmx-market-manual-location") || "null"); } catch { saved = null; }
    if (!saved) return;
    remember.checked = true;
    if (matchingOption(controls.state, saved.state)) controls.state.value = matchingOption(controls.state, saved.state);
    fillDistricts(matchingOption(controls.district, saved.district));
    if (matchingOption(controls.market, saved.market)) controls.market.value = matchingOption(controls.market, saved.market);
  }

  function rememberManualFilters() {
    const remember = document.getElementById("market-remember-manual");
    if (!remember.checked) return;
    localStorage.setItem("farmx-market-manual-location", JSON.stringify({ state: controls.state.value, district: controls.district.value, market: controls.market.value }));
  }

  function applySavedLocation() {
    const raw = page.dataset.initialLocation || "";
    const parts = raw.split(",").map(part => part.replace(/[^\p{L}\p{N}\s-]/gu, "").trim()).filter(Boolean);
    const district = parts[0] || "";
    const statePart = parts.slice(1).join(" ");
    const state = /\b(TN|Tamil Nadu)\b/i.test(statePart) ? "Tamil Nadu" : statePart;
    const districtMatch = [...controls.district.options].find(item => item.value.toLowerCase() === district.toLowerCase()) ||
      (/tiruvallur/i.test(district) ? [...controls.district.options].find(item => /tiruvallur/i.test(item.value)) : null);
    if (districtMatch) {
      controls.district.value = districtMatch.value;
    }
    if (state && [...controls.state.options].some(item => item.value.toLowerCase() === state.toLowerCase())) {
      controls.state.value = [...controls.state.options].find(item => item.value.toLowerCase() === state.toLowerCase()).value;
    }
    if (optionsData) fillDistricts(districtMatch?.value || district);
    document.getElementById("market-location-text").textContent = raw ? `Saved FarmX location: ${raw}. Adjust the state or district filters if needed.` : "Choose a state or district to narrow nearby markets.";
  }

  async function loadSummary() {
    try {
      const response = await fetch("/market/api/summary");
      const data = await readJson(response);
      text("market-today-count", data.today_records ?? 0);
      text("market-market-count", data.markets ?? 0);
      text("market-district-count", data.districts ?? 0);
      text("market-newest-date", formatDate(data.newest_date));
    } catch { text("market-data-note", "Price information currently unavailable. Please try again later."); }
  }

  async function loadPrices() {
    const params = new URLSearchParams({ page: String(currentPage), limit: "25", sort: controls.sort.value });
    const fields = { search: controls.search.value.trim(), category: controls.category.value, state: controls.state.value,
      district: controls.district.value, market: controls.market.value, crop: controls.crop.value, date: controls.date.value };
    Object.entries(fields).forEach(([key, value]) => { if (value) params.set(key, value); });
    const body = document.getElementById("market-results");
    body.replaceChildren();
    const loading = document.createElement("tr");
    addCell(loading, "Loading price records...", "market-loading");
    body.appendChild(loading);
    try {
      const response = await fetch(`/market/api/prices?${params}`);
      const data = await readJson(response);
      body.replaceChildren();
      totalPages = Math.max(1, data.pages || 1);
      text("market-results-count", `${data.count} reported records`);
      text("market-page-label", `Page ${data.page} of ${totalPages}`);
      document.getElementById("market-prev").disabled = data.page <= 1;
      document.getElementById("market-next").disabled = data.page >= totalPages;
      if (!data.records.length) {
        const empty = document.createElement("tr");
        addCell(empty, "Price information currently unavailable for these filters.");
        body.appendChild(empty);
        return;
      }
      data.records.forEach(record => {
        const row = document.createElement("tr");
        const cropCell = document.createElement("td");
        const crop = document.createElement("span"); crop.className = "market-crop-name"; crop.textContent = record.crop_name;
        const meta = document.createElement("span"); meta.className = "market-crop-meta"; meta.textContent = `${record.variety || "Unspecified variety"} · ${record.grade || "Unspecified grade"}`;
        cropCell.append(crop, meta); row.appendChild(cropCell);
        const where = document.createElement("td"); where.textContent = `${record.market_name}\n${record.district}, ${record.state}`; where.style.whiteSpace = "pre-line"; row.appendChild(where);
        addCell(row, price(record.min_price, record.unit));
        addCell(row, price(record.max_price, record.unit));
        addCell(row, price(record.modal_price, record.unit), "market-price-main");
        const diff = record.price_difference == null ? "No earlier record" : `${record.price_difference >= 0 ? "+" : ""}${price(record.price_difference, record.unit)} (${record.change_pct == null ? "—" : `${record.change_pct >= 0 ? "+" : ""}${record.change_pct}%`})`;
        addCell(row, `${record.previous_modal_price == null ? "Previous: —" : `Previous: ${price(record.previous_modal_price, record.unit)}`}\n${diff}`, record.price_difference == null ? "market-change-na" : record.price_difference >= 0 ? "market-change-up" : "market-change-down").style.whiteSpace = "pre-line";
        const reportCell = document.createElement("td");
        reportCell.appendChild(document.createTextNode(formatDate(record.price_date)));
        if (record.delayed) { const age = document.createElement("span"); age.className = "market-data-age"; age.textContent = "Delayed report"; reportCell.appendChild(age); }
        row.appendChild(reportCell);
        const sourceCell = document.createElement("td"); const link = document.createElement("a"); link.className = "market-source-link"; link.href = sourceUrl(record.source); link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = record.source; sourceCell.appendChild(link); row.appendChild(sourceCell);
        const trendCell = document.createElement("td");
        const trend = document.createElement("button"); trend.className = "market-trend-button"; trend.type = "button"; trend.textContent = "View trend";
        trend.addEventListener("click", () => {
          document.getElementById("history-crop").value = record.crop_name;
          document.getElementById("history-market").value = record.market_name;
          loadHistoryGroups({ crop: record.crop_name, market: record.market_name, variety: record.variety, grade: record.grade, unit: record.unit, source: record.source });
        });
        trendCell.appendChild(trend); row.appendChild(trendCell);
        body.appendChild(row);
      });
    } catch (error) {
      body.replaceChildren();
      const row = document.createElement("tr"); addCell(row, error.message); body.appendChild(row);
      text("market-results-count", "Market data unavailable");
    }
  }

  async function loadComparison() {
    const crop = document.getElementById("compare-crop").value;
    const variety = document.getElementById("compare-variety").value;
    const grade = document.getElementById("compare-grade").value;
    const target = document.getElementById("compare-results");
    if (!crop) { target.textContent = "Choose a crop first."; return; }
    target.textContent = "Loading comparable market reports...";
    const params = new URLSearchParams({ crop });
    if (variety) params.set("variety", variety);
    if (grade) params.set("grade", grade);
    try {
      const response = await fetch(`/market/api/compare?${params}`);
      const data = await readJson(response);
      if (data.requiresSelection) {
        fillSelect(document.getElementById("compare-variety"), [...new Set(data.groups.map(group => group.variety))], "Select variety", variety);
        fillSelect(document.getElementById("compare-grade"), [...new Set(data.groups.map(group => group.grade))], "Select grade", grade);
        target.textContent = "This crop has multiple varieties or grades. Choose the matching variety and grade before comparing.";
        return;
      }
      renderComparison(target, data);
    } catch (error) { target.textContent = error.message; }
  }
  function renderComparison(target, data) {
    if (!data.records.length) { target.textContent = "No comparable market reports are currently available."; return; }
    const note = document.getElementById("compare-note");
    note.textContent = `Comparing ${data.group.variety}, ${data.group.grade}, in ${data.group.unit}. Each market's report date and source are shown.`;
    const table = document.createElement("table"); table.className = "market-compare-table";
    const head = document.createElement("tr");
    ["Market / district", "Minimum", "Maximum", "Modal", "Reported", "Source"].forEach(label => { const th = document.createElement("th"); th.textContent = label; head.appendChild(th); });
    table.appendChild(head);
    data.records.forEach(record => {
      const row = document.createElement("tr");
      const name = document.createElement("td"); name.textContent = `${record.market_name} · ${record.district}, ${record.state}`; row.appendChild(name);
      addCell(row, price(record.min_price, record.unit)); addCell(row, price(record.max_price, record.unit));
      const modal = addCell(row, price(record.modal_price, record.unit));
      if (record.modal_price === data.highest || record.modal_price === data.lowest) {
        modal.classList.add("market-best");
        const label = document.createElement("span"); label.className = "market-high-low"; label.textContent = record.modal_price === data.highest ? "Highest" : "Lowest";
        modal.appendChild(label);
      }
      addCell(row, formatDate(record.price_date));
      const source = document.createElement("td"); const a = document.createElement("a"); a.href = sourceUrl(record.source); a.target = "_blank"; a.rel = "noopener noreferrer"; a.className = "market-source-link"; a.textContent = record.source; source.appendChild(a); row.appendChild(source);
      table.appendChild(row);
    });
    target.replaceChildren(table);
  }

  async function loadHistory(overrides = {}) {
    const crop = overrides.crop || document.getElementById("history-crop").value;
    const market = overrides.market || document.getElementById("history-market").value;
    const period = document.getElementById("history-period").value;
    let group = overrides;
    if (!overrides.variety && !overrides.grade && !overrides.unit && !overrides.source) {
      try { group = JSON.parse(document.getElementById("history-group").value || "{}"); } catch { group = {}; }
    }
    const note = document.getElementById("market-history-note");
    if (!crop || !market) { note.textContent = "Choose a crop and market to view saved daily history."; drawChart([]); return; }
    const params = new URLSearchParams({ crop, market, period });
    ["variety", "grade", "unit", "source"].forEach(key => { if (group[key]) params.set(key, group[key]); });
    note.textContent = "Loading saved daily records...";
    try {
      const response = await fetch(`/market/api/history?${params}`);
      const data = await readJson(response);
      if (!data.available) { drawChart([]); note.textContent = "Historical data unavailable for this crop and market in the selected period. Daily history starts with the saved records shown by the source."; return; }
      drawChart(data.records);
      note.textContent = `${data.records.length} saved daily record(s) for ${crop} at ${market}. Values use the source unit and show reported dates.`;
    } catch (error) { drawChart([]); note.textContent = error.message; }
  }
  async function loadHistoryGroups(preferred = {}) {
    const crop = document.getElementById("history-crop").value;
    const market = document.getElementById("history-market").value;
    const select = document.getElementById("history-group");
    select.replaceChildren();
    if (!crop || !market) { option(select, "", "Select crop and market first"); drawChart([]); return; }
    option(select, "", "Choose variety / grade / source");
    const response = await fetch(`/market/api/history/options?${new URLSearchParams({ crop, market })}`);
    const data = await readJson(response);
    const groups = data.groups || [];
    groups.forEach(group => {
      const value = JSON.stringify(group);
      const label = `${group.variety} · ${group.grade} · ${group.unit} · ${group.source}`;
      option(select, value, label);
    });
    const match = groups.find(group => ["variety", "grade", "unit", "source"].every(key => !preferred[key] || preferred[key] === group[key]));
    if (match) {
      select.value = JSON.stringify(match);
      await loadHistory(match);
    } else {
      document.getElementById("market-history-note").textContent = "No saved reports for this crop and market.";
      drawChart([]);
    }
  }
  function drawChart(records) {
    const canvas = document.getElementById("market-chart");
    const ctx = canvas.getContext("2d");
    const width = canvas.width; const height = canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height);
    if (!records.length) {
      ctx.fillStyle = "#738075"; ctx.font = "16px system-ui"; ctx.textAlign = "center";
      ctx.fillText("No historical price records available", width / 2, height / 2);
      return;
    }
    const values = records.flatMap(item => [item.min_price, item.max_price, item.modal_price]).filter(Number.isFinite);
    let min = Math.min(...values); let max = Math.max(...values);
    if (min === max) { min -= 1; max += 1; }
    const pad = { left: 70, right: 25, top: 25, bottom: 55 };
    const chartW = width - pad.left - pad.right; const chartH = height - pad.top - pad.bottom;
    const y = value => pad.top + (max - value) / (max - min) * chartH;
    ctx.strokeStyle = "#e3ebe4"; ctx.fillStyle = "#738075"; ctx.font = "12px system-ui";
    for (let i = 0; i <= 4; i++) {
      const value = min + (max - min) * i / 4; const py = y(value);
      ctx.beginPath(); ctx.moveTo(pad.left, py); ctx.lineTo(width - pad.right, py); ctx.stroke();
      ctx.textAlign = "right"; ctx.fillText(money.format(value), pad.left - 8, py + 4);
    }
    const x = index => pad.left + (records.length < 2 ? chartW / 2 : index / (records.length - 1) * chartW);
    const series = [["min_price", "#7da889", "Min"], ["modal_price", "#218348", "Modal"], ["max_price", "#d7a437", "Max"]];
    series.forEach(([field, color]) => {
      ctx.strokeStyle = color; ctx.lineWidth = field === "modal_price" ? 3 : 2; ctx.beginPath();
      let started = false;
      records.forEach((record, index) => {
        const value = Number(record[field]); if (!Number.isFinite(value)) return;
        if (!started) { ctx.moveTo(x(index), y(value)); started = true; } else ctx.lineTo(x(index), y(value));
      });
      if (started) ctx.stroke();
    });
    const step = Math.max(1, Math.ceil(records.length / 6));
    records.forEach((record, index) => {
      if (index % step !== 0 && index !== records.length - 1) return;
      ctx.fillStyle = "#738075"; ctx.textAlign = "center"; ctx.fillText(formatDate(record.price_date), x(index), height - 25);
    });
    ctx.textAlign = "left"; let legendX = pad.left;
    series.forEach(([, color, label]) => { ctx.fillStyle = color; ctx.fillRect(legendX, height - 13, 13, 3); ctx.fillStyle = "#52665a"; ctx.fillText(label, legendX + 18, height - 9); legendX += 82; });
  }

  function text(id, value) { const node = document.getElementById(id); if (node) node.textContent = value ?? "—"; }
  const inputs = Object.values(controls);
  inputs.forEach(control => control.addEventListener(control.type === "search" ? "input" : "change", () => {
    if (control === controls.state) fillDistricts(controls.district.value);
    rememberManualFilters();
    currentPage = 1;
    clearTimeout(filterTimer);
    filterTimer = setTimeout(loadPrices, control.type === "search" ? 180 : 0);
  }));
  document.getElementById("market-prev").addEventListener("click", () => { if (currentPage > 1) { currentPage--; loadPrices(); } });
  document.getElementById("market-next").addEventListener("click", () => { if (currentPage < totalPages) { currentPage++; loadPrices(); } });
  document.getElementById("market-use-location").addEventListener("click", () => { applySavedLocation(); rememberManualFilters(); loadPrices(); });
  document.getElementById("market-detect-location").addEventListener("click", () => detectLocation(true));
  document.getElementById("market-nearby-radius").addEventListener("change", () => loadNearbyMandis().catch(error => {
    text("market-nearby-list", error.message);
  }));
  document.getElementById("market-remember-manual").addEventListener("change", event => {
    if (event.currentTarget.checked) rememberManualFilters();
    else localStorage.removeItem("farmx-market-manual-location");
  });
  window.addEventListener("farmx:location-change", event => {
    if (typeof event.detail !== "string") return;
    page.dataset.initialLocation = event.detail;
    applySavedLocation();
    loadPrices();
  });
  document.getElementById("compare-crop").addEventListener("change", () => {
    document.getElementById("compare-variety").replaceChildren();
    document.getElementById("compare-grade").replaceChildren();
    option(document.getElementById("compare-variety"), "", "Choose comparison group");
    option(document.getElementById("compare-grade"), "", "Choose comparison group");
    loadComparison();
  });
  document.getElementById("compare-button").addEventListener("click", loadComparison);
  document.getElementById("history-crop").addEventListener("change", () => loadHistoryGroups());
  document.getElementById("history-market").addEventListener("change", () => loadHistoryGroups());
  document.getElementById("history-group").addEventListener("change", () => loadHistory());
  document.getElementById("history-load").addEventListener("click", () => loadHistory());
  document.getElementById("history-period").addEventListener("change", () => loadHistory());
  document.getElementById("ai-insight-btn").addEventListener("click", async event => {
    const button = event.currentTarget; const output = document.getElementById("ai-insight");
    button.disabled = true; output.textContent = "Reading saved market records...";
    try {
      const response = await fetch("/market/api/insight"); const data = await readJson(response);
      if (!data.success) throw new Error(data.error || "Market insight unavailable.");
      output.textContent = data.insight;
    } catch (error) { output.textContent = error.message; }
    finally { button.disabled = false; }
  });
  document.getElementById("market-refresh")?.addEventListener("click", async event => {
    const button = event.currentTarget; button.disabled = true; button.textContent = "Refreshing...";
    try {
      const response = await fetch("/market/api/refresh", { method: "POST" }); const data = await readJson(response);
      text("market-data-note", `Refresh complete. AGMARKNET: ${data.agmarknet?.saved ?? 0} new records. ACROP: ${data.acrop?.saved ?? 0} current rows updated.`);
      await loadOptions(); await loadSummary(); await loadPrices();
    } catch (error) { text("market-data-note", error.message); }
    finally { button.disabled = false; button.textContent = "Refresh market data"; }
  });

  document.getElementById("market-coordinate-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = document.getElementById("market-coordinate-status");
    const values = Object.fromEntries(new FormData(form).entries());
    values.latitude = Number(values.latitude); values.longitude = Number(values.longitude);
    status.textContent = "Saving coordinates...";
    try {
      const result = await apiPost("/market/api/mandis/coordinates", values);
      status.textContent = result.message;
      form.reset();
      await loadNearbyMandis();
    } catch (error) { status.textContent = error.message; }
  });

  loadSummary();
  loadOptions().then(() => { loadPrices(); detectLocation(); }).catch(error => { text("market-results-count", error.message); });
})();
