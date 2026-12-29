(() => {
  const $ = (id) => document.getElementById(id);
  const app = $("weather-app"); if (!app) return;
  let divisions = null, selected = null;
  const locationStorageKey = "farmx-weather-location-v3";
  const defaultLocation = { lat: 13.1231, lon: 79.912, name: "Thiruvallur, Thiruvallur district, Tamil Nadu" };
  const message = (text, error = false) => { $("weather-message").hidden = !text; $("weather-message").textContent = text || ""; $("weather-message").classList.toggle("error", error); };
  const compass = (degrees) => ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"][Math.round(degrees / 22.5) % 16];
  const icon = (code, day = true) => code === 0 ? (day ? "sun" : "moon") : [1,2].includes(code) ? "cloud-sun" : code === 3 ? "cloud" : [45,48].includes(code) ? "cloud-fog" : code >= 95 ? "cloud-lightning" : [51,53,55,56,57].includes(code) ? "cloud-drizzle" : code >= 61 ? "cloud-rain" : code >= 71 ? "cloud-snow" : "cloud";
  const time = (value, weekday = false) => new Date(value).toLocaleString(undefined, weekday ? { weekday:"short", month:"short", day:"numeric" } : { hour:"numeric", minute:"2-digit" });
  async function loadWeather(place, quiet = false, fresh = false) {
    selected = place;
    localStorage.setItem(locationStorageKey, JSON.stringify(place));
    window.dispatchEvent(new CustomEvent("farmx:location-change", { detail: place.name }));
    fetch("/auth/location", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ location: place.name, lat: place.lat, lng: place.lon }) }).catch(() => {});
    $("weather-location").textContent = place.name;
    $("weather-data").hidden = true;
    if (!quiet) message("Loading current conditions and forecast…");
    $("weather-refresh").disabled = true;
    try {
      const response = await fetch(`/weather/api/current?lat=${encodeURIComponent(place.lat)}&lon=${encodeURIComponent(place.lon)}${fresh ? "&fresh=1" : ""}`);
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Weather could not be loaded.");
      const c = data.current, d = data.daily[0];
      $("weather-temp").textContent = Math.round(c.temperature); $("weather-feels").textContent = Math.round(c.feelsLike); $("weather-condition").textContent = c.condition; $("weather-icon").innerHTML = `<i data-lucide="${icon(c.code, !!c.isDay)}"></i>`;
      $("weather-humidity").textContent = `${c.humidity}%`; $("weather-wind").textContent = `${Math.round(c.windSpeed)} km/h`; $("weather-wind-dir").textContent = `${compass(c.windDirection)} · gusts ${Math.round(c.gusts)} km/h`; $("weather-rain").textContent = `${Math.max(...data.hourly.slice(0,24).map(h => h.rainChance ?? 0))}%`; $("weather-uv").textContent = Number.isFinite(d.uv) ? d.uv.toFixed(1) : "—";
      $("weather-sunrise").textContent = time(d.sunrise); $("weather-sunset").textContent = time(d.sunset); $("weather-updated").textContent = `Data time ${time(data.observedAt)} · source: ${data.source}${data.cached ? " · cached" : ""}`;
      $("weather-hourly").innerHTML = data.hourly.slice(0,24).map(h => `<div class="hourly-item"><span>${time(h.time)}</span><b><i data-lucide="${icon(h.code)}"></i></b><strong>${Math.round(h.temperature)}°</strong><small>☂ ${h.rainChance ?? 0}%</small></div>`).join("");
      $("weather-daily").innerHTML = data.daily.map(day => `<div class="daily-item"><strong>${time(day.date, true)}</strong><span class="daily-icon"><i data-lucide="${icon(day.code)}"></i></span><span>${day.condition}</span><span class="daily-temp"><b>${Math.round(day.max)}°</b> / ${Math.round(day.min)}°</span><span class="daily-rain">☂ ${day.rainChance ?? 0}%</span></div>`).join("");
      $("weather-chart").innerHTML = data.daily.map(day => `<div class="rain-bar-wrap"><span>${day.rainChance ?? 0}%</span><div class="rain-bar-track"><i style="height:${Math.max(3,day.rainChance ?? 0)}%"></i></div><small>${time(day.date,true).split(",")[0]}</small></div>`).join("");
      if (window.lucide) window.lucide.createIcons();
      renderAdvisory(data); $("weather-data").hidden = false; message("");
    } catch (error) { message(`${error.message} Check your connection or try refreshing.`, true); }
    finally { $("weather-refresh").disabled = false; }
  }
  function renderAdvisory(data) {
    const days = data.daily, c = data.current, highRain = Math.max(...days.slice(0,3).map(x=>x.rainChance ?? 0)), maxWind = Math.max(c.windSpeed, ...data.hourly.slice(0,24).map(x=>x.windSpeed || 0)), maxTemp = Math.max(...days.slice(0,3).map(x=>x.max)), minTemp = Math.min(...days.slice(0,3).map(x=>x.min));
    const notes = [];
    if (highRain >= 70) notes.push(["Rain expected", `Forecast rain probability reaches ${highRain}% within three days. Check drainage and avoid irrigation if rainfall meets crop needs.`]);
    else if (highRain <= 20) notes.push(["Low rain probability", "Little rain is forecast over the next three days. Check soil moisture and crop stage before scheduling irrigation."]);
    if (maxWind >= 35) notes.push(["Strong wind", `Wind may reach ${Math.round(maxWind)} km/h. Secure young plants and postpone spraying in windy conditions.`]);
    if (maxTemp >= 38 || minTemp <= 5) notes.push(["Temperature alert", `Forecast temperatures range from ${Math.round(minTemp)}°C to ${Math.round(maxTemp)}°C over three days. Consider heat or cold protection for sensitive crops.`]);
    const rainSoon = days.slice(0,2).some(x=>(x.rainChance ?? 0) >= 40 || x.rainfall >= 5);
    if (rainSoon) notes.push(["Input application timing", "Rain is possible soon. Check the product label and local advice; rain can reduce fertilizer or pesticide effectiveness."]);
    else if (maxWind < 20 && highRain < 30) notes.push(["Spraying conditions", "The short-term forecast shows lower wind and rain risk. Check the product label, crop condition and local guidance before spraying."]);
    if (maxTemp >= 10 && maxTemp <= 32 && highRain < 50) notes.push(["Fertilizer planning", "No high rainfall signal is present in the near forecast. Check soil moisture, crop stage and product guidance before applying fertilizer."]);
    if (!notes.length) notes.push(["Conditions to monitor", "No major weather trigger detected in the current three-day forecast. Recheck conditions before irrigation or applying farm inputs."]);
    $("weather-advisory").innerHTML = notes.map(([title, body]) => `<article class="advisory-item"><strong>${title}</strong><p>${body}</p></article>`).join("");
  }
  async function geolocate() {
    if (!navigator.geolocation) return message("Location detection is not supported by this browser. Select a location manually.", true);
    message("Requesting location permission…");
    navigator.geolocation.getCurrentPosition(async pos => {
      const { latitude:lat, longitude:lon } = pos.coords;
      try { const r=await fetch(`/weather/api/reverse?lat=${lat}&lon=${lon}`), p=await r.json(); if(!r.ok) throw Error(p.error); const parts=[p.city,p.district,p.state].filter((v,i,a)=>v && a.indexOf(v)===i); await loadWeather({lat,lon,name:parts.join(", ") || "Detected location"}); }
      catch { await loadWeather({lat,lon,name:`Detected location (${lat.toFixed(2)}, ${lon.toFixed(2)})`}); message("Place name lookup is unavailable; showing weather for your coordinates."); }
    }, err => { const text=err.code===1 ? "Location permission was denied. Select an Indian location manually." : "Could not detect your location. Select a location manually."; message(text,true); }, { timeout:12000, maximumAge:300000 });
  }
  async function initPicker() {
    try { const r=await fetch("/weather/api/locations"); divisions=await r.json(); $("weather-state").innerHTML='<option value="">Select state</option>'+divisions.states.map(s=>`<option>${s}</option>`).join(""); }
    catch { message("Indian location list could not be loaded. Try again shortly.", true); }
  }
  $("weather-manual").onclick=()=>{ $("weather-picker").hidden=!$("weather-picker").hidden; if(!divisions) initPicker(); };
  $("weather-state").onchange=()=>{ const state=$("weather-state").value, districts=(divisions?.districts||[]).filter(d=>d.state===state).map(d=>d.district).sort(); $("weather-district").innerHTML='<option value="">Select district</option>'+districts.map(d=>`<option>${d}</option>`).join(""); $("weather-district").disabled=!districts.length; $("weather-city").innerHTML='<option value="">Select city or town</option>'; $("weather-city").disabled=true; $("weather-apply").disabled=true; };
  $("weather-district").onchange=async()=>{ const state=$("weather-state").value, district=$("weather-district").value; $("weather-city").disabled=true; $("weather-city").innerHTML='<option value="">Loading cities…</option>'; $("weather-apply").disabled=true; try { const query=`${district}, ${state}, India`, r=await fetch(`/weather/api/search?name=${encodeURIComponent(query)}`), rows=await r.json(), cities=rows.filter(x=>x.district===district && x.state===state); $("weather-city").innerHTML='<option value="">Select city or town</option>'+cities.map(c=>`<option value="${c.name}">${c.name}</option>`).join(""); $("weather-city").disabled=!cities.length; } catch { $("weather-city").innerHTML='<option value="">Location search unavailable</option>'; } };
  $("weather-city").onchange=async()=>{ const state=$("weather-state").value, district=$("weather-district").value, city=$("weather-city").value; if(!city) return; try { const query=`${city}, ${district}, ${state}, India`, r=await fetch(`/weather/api/search?name=${encodeURIComponent(query)}`), rows=await r.json(), match=rows.find(x=>x.name.toLowerCase()===city.toLowerCase() && x.state===state && x.district===district); if(!match) throw Error(); $("weather-apply").disabled=false; $("weather-apply").onclick=()=>{ $("weather-picker").hidden=true; loadWeather({lat:match.latitude,lon:match.longitude,name:[city,district,state].join(", ")}); }; } catch { message(`Could not find coordinates for ${city}, ${district}, ${state}. Try location detection.`,true); } };
  $("weather-refresh").onclick=()=>selected&&loadWeather(selected, false, true); $("weather-detect").onclick=geolocate;
  const saved=localStorage.getItem(locationStorageKey); if(saved){try{const place=JSON.parse(saved); if(Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lon)) && place.name) loadWeather(place); else loadWeather(defaultLocation);}catch{loadWeather(defaultLocation);}} else loadWeather(defaultLocation);
})();
