const { isIP } = require("node:net");
const { createHash } = require("node:crypto");

const reverseCache = new Map();
const ipCache = new Map();
let lastReverseRequest = 0;
let reverseQueue = Promise.resolve();

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const REVERSE_GEOCODER_URL = process.env.REVERSE_GEOCODER_URL || "https://nominatim.openstreetmap.org/reverse";
const REVERSE_GEOCODER_NAME = process.env.REVERSE_GEOCODER_NAME || "OpenStreetMap Nominatim";
const IP_GEOLOCATION_URL_TEMPLATE = process.env.IP_GEOLOCATION_URL_TEMPLATE || "https://ipapi.co/{ip}/json/";

function validCoordinates(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

function cacheGet(cache, key) {
  const value = cache.get(key);
  if (!value) return null;
  if (value.expiresAt <= Date.now()) { cache.delete(key); return null; }
  return value.data;
}

function cacheSet(cache, key, data) {
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

async function throttleReverseRequest() {
  const wait = Math.max(0, 1000 - (Date.now() - lastReverseRequest));
  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
  lastReverseRequest = Date.now();
}

async function reverseGeocode(lat, lon) {
  if (!validCoordinates(lat, lon)) throw new Error("Invalid latitude or longitude.");
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = cacheGet(reverseCache, key);
  if (cached) return { ...cached, cached: true };

  const request = reverseQueue.then(async () => {
    const secondCheck = cacheGet(reverseCache, key);
    if (secondCheck) return { ...secondCheck, cached: true };
    await throttleReverseRequest();
    const url = new URL(REVERSE_GEOCODER_URL);
    url.search = new URLSearchParams({ format: "jsonv2", addressdetails: "1", lat: String(lat), lon: String(lon), zoom: "18" });
    const response = await fetch(url, {
      headers: {
        "Accept-Language": "en",
        "User-Agent": process.env.GEOCODING_USER_AGENT || "FarmX market location feature"
      },
      signal: AbortSignal.timeout(10000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.address) throw new Error("Reverse geocoding is currently unavailable.");
    const a = data.address;
    const result = {
      state: a.state || "",
      district: a.state_district || a.county || a.region || "",
      city: a.city || a.town || a.village || a.municipality || a.city_district || "",
      taluk: a.subdistrict || a.taluk || a.tehsil || "",
      postcode: a.postcode || "",
      displayName: data.display_name || "",
      source: REVERSE_GEOCODER_NAME,
      precision: "GPS-derived; place labels are approximate"
    };
    cacheSet(reverseCache, key, result);
    return { ...result, cached: false };
  });
  reverseQueue = request.catch(() => {});
  return request;
}

function publicIp(value) {
  let ip = String(value || "").split(",")[0].trim().replace(/^::ffff:/i, "");
  if (!ip) return "";
  if (isIP(ip) === 6) {
    const normalized = ip.toLowerCase();
    return normalized === "::" || normalized === "::1" || /^(fc|fd|fe[89ab])/.test(normalized) ? "" : ip;
  }
  if (isIP(ip) !== 4) return "";
  const parts = ip.split(".").map(Number);
  if (parts.some(part => part > 255) || parts[0] === 10 || parts[0] === 127 || parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)) return "";
  return ip;
}

async function locateByIp(ipValue) {
  const ip = publicIp(ipValue);
  if (!ip) return { available: false, approximate: true, message: "IP location is unavailable for this connection." };
  const cacheKey = createHash("sha256").update(ip).digest("hex");
  const cached = cacheGet(ipCache, cacheKey);
  if (cached) return { ...cached, cached: true };
  const ipUrl = IP_GEOLOCATION_URL_TEMPLATE.replace("{ip}", encodeURIComponent(ip));
  const response = await fetch(ipUrl, { signal: AbortSignal.timeout(7000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error || data.country_code !== "IN" || !validCoordinates(Number(data.latitude), Number(data.longitude))) {
    return { available: false, approximate: true, message: "Approximate IP location is unavailable." };
  }
  const result = {
    available: true,
    approximate: true,
    latitude: Number(data.latitude),
    longitude: Number(data.longitude),
    state: data.region || "",
    district: "",
    city: data.city || "",
    postcode: data.postal || "",
    source: "ipapi.co"
  };
  cacheSet(ipCache, cacheKey, result);
  return { ...result, cached: false };
}

module.exports = { validCoordinates, reverseGeocode, locateByIp };
