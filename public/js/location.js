(function () {
  const topbarLocation = document.querySelector(".location");
  const formInputs = document.querySelectorAll(".js-location-input");

  function setLocationText(text) {
    if (topbarLocation) topbarLocation.textContent = "📍 " + text + " ▾";
    formInputs.forEach(i => { i.value = text; });
    fetch("/auth/location", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ location: text }),
    }).catch(() => {});
  }

  async function reverseGeocode(lat, lon) {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=jsonv2`,
      { headers: { "Accept-Language": "en" } }
    );
    const data = await res.json();
    const a = data.address || {};
    const city = a.city || a.town || a.village || a.county || a.state_district || "";
    const state = a.state || "";
    return [city, state].filter(Boolean).join(", ") || data.display_name || "Unknown";
  }

  // Fallback: IP-based — no permission popup, works over http/LAN too
  async function detectByIP() {
    try {
      const res = await fetch("https://ipapi.co/json/");
      const data = await res.json();
      const place = [data.city, data.region].filter(Boolean).join(", ");
      if (place) setLocationText(place);
      else if (topbarLocation) topbarLocation.textContent = "📍 Set location ▾";
    } catch {
      if (topbarLocation) topbarLocation.textContent = "📍 Set location ▾";
    }
  }

  function detect() {
    if (!navigator.geolocation) { detectByIP(); return; }

    if (topbarLocation) topbarLocation.textContent = "📍 Detecting...";

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const place = await reverseGeocode(pos.coords.latitude, pos.coords.longitude);
          setLocationText(place);
        } catch {
          detectByIP();
        }
      },
      () => detectByIP(), // denied / timeout / insecure origin -> IP fallback
      { timeout: 8000, maximumAge: 300000 }
    );
  }

  detect(); // run on every page load
})();