(function () {
  const topbarLocation = document.querySelector(".location");
  const formInputs = document.querySelectorAll(".js-location-input");
  const DEFAULT_LOCATION = "Thiruvallur, Tamil Nadu";
  const LOCATION_KEY = "farmx-location-preference-v3";

  function setLocationText(value, save = true) {
    const text = String(value || DEFAULT_LOCATION).trim();
    if (topbarLocation) topbarLocation.textContent = `📍 ${text} ▾`;
    formInputs.forEach(input => { input.value = text; });
    if (save) localStorage.setItem(LOCATION_KEY, text);
  }

  const initial = localStorage.getItem(LOCATION_KEY);
  setLocationText(initial || DEFAULT_LOCATION, false);

  window.addEventListener("farmx:location-change", event => setLocationText(event.detail));
})();
