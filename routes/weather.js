const express = require("express");
const router = express.Router();
const { reverseGeocode, validCoordinates } = require("../services/location-service");
const india = require("../data/india-admin-divisions.json");

const cache = new Map();
const TTL = 10 * 60 * 1000;
const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY || "";
const googleComponent = (components, type) => components.find(component => component.types.includes(type))?.long_name || "";
const weatherCode = (code) => {
  if (code === 0) return "Clear sky";
  if ([1, 2, 3].includes(code)) return ["Mainly clear", "Partly cloudy", "Overcast"][code - 1];
  if ([45, 48].includes(code)) return "Fog";
  if ([51, 53, 55, 56, 57].includes(code)) return "Drizzle";
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return "Rain";
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "Snow";
  if ([95, 96, 99].includes(code)) return "Thunderstorm";
  return "Conditions unavailable";
};

router.get("/api/locations", (_req, res) => res.json(india));
router.get("/api/search", async (req, res) => {
  const name = String(req.query.name || "").trim();
  if (!name || name.length > 100) return res.status(400).json({ error: "A location name is required." });
  try {
    if (GOOGLE_MAPS_API_KEY) {
      const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      url.search = new URLSearchParams({ address: name, key: GOOGLE_MAPS_API_KEY, region: "in", language: "en" });
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const data = await response.json();
      if (!response.ok || data.status !== "OK") throw new Error(data.error_message || "Google Maps location search is unavailable.");
      const rows = data.results.map(result => {
        const parts = result.address_components || [];
        return {
          name: googleComponent(parts, "locality") || googleComponent(parts, "postal_town") || googleComponent(parts, "administrative_area_level_3") || result.formatted_address.split(",")[0],
          state: googleComponent(parts, "administrative_area_level_1"),
          district: googleComponent(parts, "administrative_area_level_2"),
          latitude: result.geometry.location.lat,
          longitude: result.geometry.location.lng
        };
      }).filter(row => row.state === "Tamil Nadu" || name.toLowerCase().includes(row.state.toLowerCase()));
      return res.json(rows);
    }
    const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
    url.search = new URLSearchParams({ name, count: "10", language: "en", format: "json" });
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("Location search is unavailable.");
    const data = await response.json();
    res.json((data.results || []).filter(x => x.country_code === "IN").map(x => ({ name: x.name, state: x.admin1 || "", district: x.admin2 || "", latitude: x.latitude, longitude: x.longitude })));
  } catch (error) { res.status(502).json({ error: error.message || "Location search is unavailable." }); }
});
router.get("/api/reverse", async (req, res) => {
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  if (!validCoordinates(lat, lon)) return res.status(400).json({ error: "Valid coordinates are required." });
  try {
    if (GOOGLE_MAPS_API_KEY) {
      const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
      url.search = new URLSearchParams({ latlng: `${lat},${lon}`, key: GOOGLE_MAPS_API_KEY, region: "in", language: "en" });
      const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const data = await response.json();
      if (!response.ok || data.status !== "OK" || !data.results?.length) throw new Error(data.error_message || "Google Maps reverse geocoding is unavailable.");
      const parts = data.results[0].address_components || [];
      return res.json({
        city: googleComponent(parts, "locality") || googleComponent(parts, "postal_town") || googleComponent(parts, "administrative_area_level_3"),
        district: googleComponent(parts, "administrative_area_level_2"),
        state: googleComponent(parts, "administrative_area_level_1"),
        displayName: data.results[0].formatted_address,
        source: "Google Maps Geocoding API",
        precision: "GPS-derived; place labels are approximate"
      });
    }
    res.json(await reverseGeocode(lat, lon));
  }
  catch (error) { res.status(502).json({ error: error.message || "Location lookup is unavailable." }); }
});
router.get("/api/current", async (req, res) => {
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  if (!validCoordinates(lat, lon)) return res.status(400).json({ error: "Choose a valid location." });
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const old = cache.get(key);
  if (req.query.fresh !== "1" && old && Date.now() - old.time < TTL) return res.json({ ...old.data, cached: true });
  try {
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({ latitude: lat, longitude: lon, current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m", hourly: "temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m", daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max", forecast_days: "7", timezone: "auto" });
    const response = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("Weather provider is temporarily unavailable.");
    const raw = await response.json();
    if (!raw.current || !raw.daily || !raw.hourly) throw new Error("Weather data is incomplete.");
    const hourly = raw.hourly.time.map((time, i) => ({ time, temperature: raw.hourly.temperature_2m[i], rainChance: raw.hourly.precipitation_probability[i], precipitation: raw.hourly.precipitation[i], code: raw.hourly.weather_code[i], windSpeed: raw.hourly.wind_speed_10m[i] })).filter(item => item.time >= raw.current.time).slice(0, 24);
    const data = { source: "Open-Meteo", observedAt: raw.current.time, timezone: raw.timezone, current: { temperature: raw.current.temperature_2m, feelsLike: raw.current.apparent_temperature, humidity: raw.current.relative_humidity_2m, precipitation: raw.current.precipitation, code: raw.current.weather_code, condition: weatherCode(raw.current.weather_code), windSpeed: raw.current.wind_speed_10m, windDirection: raw.current.wind_direction_10m, gusts: raw.current.wind_gusts_10m, isDay: raw.current.is_day }, hourly, daily: raw.daily.time.map((date, i) => ({ date, code: raw.daily.weather_code[i], condition: weatherCode(raw.daily.weather_code[i]), max: raw.daily.temperature_2m_max[i], min: raw.daily.temperature_2m_min[i], rainChance: raw.daily.precipitation_probability_max[i], rainfall: raw.daily.precipitation_sum[i], sunrise: raw.daily.sunrise[i], sunset: raw.daily.sunset[i], uv: raw.daily.uv_index_max[i] })) };
    cache.set(key, { time: Date.now(), data });
    res.json(data);
  } catch (error) { res.status(502).json({ error: error.message || "Could not load weather data." }); }
});
router.get("/", (_req, res) => res.render("weather", { title: "Weather Dashboard" }));
module.exports = router;
