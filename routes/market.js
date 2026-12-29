const express = require("express");
const db = require("../config/db");
const { sqlDate } = require("../services/market-data-service");
const adminDivisions = require("../data/india-admin-divisions.json");
const { reverseGeocode, locateByIp } = require("../services/location-service");

const router = express.Router();
const CATEGORIES = {
  "Rice / Paddy": ["Rice", "Paddy"], Wheat: ["Wheat"], Maize: ["Maize", "Corn"], Groundnut: ["Groundnut", "Peanut"],
  Cotton: ["Cotton"], Sugarcane: ["Sugarcane"], Tomato: ["Tomato"], Onion: ["Onion"], Potato: ["Potato"],
  Brinjal: ["Brinjal", "Eggplant"], "Green Chilli": ["Green Chilli", "Green Chilly"], Banana: ["Banana"],
  Coconut: ["Coconut"], Turmeric: ["Turmeric"], Pulses: ["Gram", "Lentil", "Beans", "Peas", "Pulses"],
  "Other vegetables and fruits": ["Vegetable", "Fruit", "Gourd", "Pumpkin", "Cucumber", "Mango", "Apple", "Orange", "Okra", "Beans", "Garlic", "Ginger"]
};
const LATEST_SQL = `SELECT h.id, h.crop_name, h.variety, h.grade, h.market_name, h.district, h.state,
  h.min_price, h.max_price, h.modal_price, h.unit, h.source, TO_CHAR(h.price_date, 'YYYY-MM-DD') AS price_date, h.fetched_at,
  previous.modal_price AS previous_modal_price
  FROM market_price_history h
  JOIN (SELECT crop_name, variety, grade, market_name, source, MAX(price_date) AS latest_date
    FROM market_price_history GROUP BY crop_name, variety, grade, market_name, source) latest
    ON latest.crop_name=h.crop_name AND latest.variety=h.variety AND latest.grade=h.grade
    AND latest.market_name=h.market_name AND latest.source=h.source AND latest.latest_date=h.price_date
  LEFT JOIN market_price_history previous ON previous.id=(
    SELECT p.id FROM market_price_history p WHERE p.crop_name=h.crop_name AND p.variety=h.variety
      AND p.grade=h.grade AND p.market_name=h.market_name AND p.source=h.source AND p.price_date<h.price_date
    ORDER BY p.price_date DESC LIMIT 1)`;

router.get("/", (req, res) => res.render("market", {
  title: "Market Prices",
  initialLocation: req.session.user?.location || "Tiruvallur, Tamil Nadu"
}));

const allowedRadii = new Set([10, 25, 50, 100, 200]);
const distanceSql = `(6371 * 2 * ASIN(SQRT(
  POWER(SIN(RADIANS(m.latitude - ?) / 2), 2) +
  COS(RADIANS(?)) * COS(RADIANS(m.latitude)) * POWER(SIN(RADIANS(m.longitude - ?) / 2), 2)
)))`;

function readCoordinate(value, min, max) {
  if (value == null || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

async function reverseLocation(req, res) {
  const input = req.method === "POST" ? req.body : req.query;
  const lat = readCoordinate(input.lat, -90, 90);
  const lon = readCoordinate(input.lon, -180, 180);
  if (lat == null || lon == null) return res.status(400).json({ success: false, error: "Valid latitude and longitude are required." });
  try {
    res.json({ success: true, location: await reverseGeocode(lat, lon) });
  } catch (error) {
    res.status(502).json({ success: false, error: error.message || "Location lookup failed." });
  }
}
router.route("/api/location/reverse-geocode").get(reverseLocation).post(reverseLocation);

router.get("/api/location/ip", async (req, res) => {
  try {
    const location = await locateByIp(req.ip);
    if (!location.available) return res.status(404).json({ success: false, ...location });
    res.json({ success: true, location });
  } catch {
    res.status(502).json({ success: false, approximate: true, error: "Approximate IP location is unavailable." });
  }
});

async function nearbyMandis(req, res, next) {
  try {
    const input = req.method === "POST" ? req.body : req.query;
    const lat = readCoordinate(input.lat, -90, 90);
    const lon = readCoordinate(input.lon, -180, 180);
    const radius = Number(input.radius || 25);
    if (lat == null || lon == null || !allowedRadii.has(radius)) return res.status(400).json({ success: false, error: "Valid coordinates and a supported radius are required." });
    const [rows] = await db.query(`SELECT m.id, m.state, m.district, m.mandi_name, m.coordinate_source,
      ROUND(${distanceSql}, 2) AS distance_km,
      EXISTS (SELECT 1 FROM market_price_history h WHERE h.state=m.state AND h.district=m.district AND h.market_name=m.mandi_name) AS has_prices,
      (SELECT TO_CHAR(MAX(h.price_date), 'YYYY-MM-DD') FROM market_price_history h
        WHERE h.state=m.state AND h.district=m.district AND h.market_name=m.mandi_name) AS latest_price_date
      FROM market_mandis m WHERE m.latitude IS NOT NULL AND m.longitude IS NOT NULL
      HAVING distance_km <= ? ORDER BY distance_km ASC LIMIT 100`, [lat, lat, lon, radius]);
    res.json({ success: true, radius_km: radius, count: rows.length, mandis: rows.map(row => ({
      ...row, distance_km: Number(row.distance_km), has_prices: Boolean(row.has_prices)
    })) });
  } catch (error) { next(error); }
}
router.route("/api/nearby-mandis").get(nearbyMandis).post(nearbyMandis);

async function nearbyPrices(req, res, next) {
  try {
    const input = req.method === "POST" ? req.body : req.query;
    const lat = readCoordinate(input.lat, -90, 90);
    const lon = readCoordinate(input.lon, -180, 180);
    const mandiId = Number.parseInt(input.mandi_id, 10);
    const radius = Number(input.radius || 25);
    if (lat == null || lon == null || !Number.isSafeInteger(mandiId) || mandiId < 1 || !allowedRadii.has(radius)) {
      return res.status(400).json({ success: false, error: "Valid coordinates, mandi, and radius are required." });
    }
    const [mandis] = await db.query(`SELECT m.id, m.state, m.district, m.mandi_name, ROUND(${distanceSql}, 2) AS distance_km
      FROM market_mandis m WHERE m.id=? AND m.latitude IS NOT NULL AND m.longitude IS NOT NULL
      HAVING distance_km <= ? LIMIT 1`, [lat, lat, lon, mandiId, radius]);
    if (!mandis.length) return res.status(404).json({ success: false, error: "This mandi is outside the selected radius or has no verified coordinates." });
    const mandi = mandis[0];
    const [records] = await db.query(`${LATEST_SQL} WHERE h.state=? AND h.district=? AND h.market_name=? ORDER BY h.price_date DESC, h.crop_name ASC LIMIT 50`,
      [mandi.state, mandi.district, mandi.mandi_name]);
    res.json({ success: true, mandi: { ...mandi, distance_km: Number(mandi.distance_km) }, records: records.map(row => ({
      ...row, min_price: row.min_price == null ? null : Number(row.min_price), max_price: row.max_price == null ? null : Number(row.max_price), modal_price: Number(row.modal_price)
    })) });
  } catch (error) { next(error); }
}
router.route("/api/nearby-prices").get(nearbyPrices).post(nearbyPrices);

function requireMarketAdmin(req, res, next) {
  if (req.session.user?.role === "admin") return next();
  res.status(403).json({ success: false, error: "Administrator access is required to update mandi coordinates." });
}

router.post("/api/mandis/coordinates", requireMarketAdmin, async (req, res, next) => {
  try {
    const state = typeof req.body.state === "string" ? req.body.state.trim().slice(0, 120) : "";
    const district = typeof req.body.district === "string" ? req.body.district.trim().slice(0, 120) : "";
    const mandi = typeof req.body.mandi === "string" ? req.body.mandi.trim().slice(0, 180) : "";
    const lat = readCoordinate(req.body.latitude, -90, 90);
    const lon = readCoordinate(req.body.longitude, -180, 180);
    const source = typeof req.body.coordinate_source === "string" ? req.body.coordinate_source.trim().slice(0, 180) : "";
    if (!state || !district || !mandi || lat == null || lon == null || !source) {
      return res.status(400).json({ success: false, error: "State, district, mandi, valid coordinates, and coordinate source are required." });
    }
    await db.query(`INSERT INTO market_mandis (state, district, mandi_name, latitude, longitude, coordinate_source)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (state, district, mandi_name) DO UPDATE SET latitude=EXCLUDED.latitude, longitude=EXCLUDED.longitude, coordinate_source=EXCLUDED.coordinate_source, updated_at=NOW()`,
      [state, district, mandi, lat, lon, source]);
    res.json({ success: true, message: "Verified mandi coordinates saved." });
  } catch (error) { next(error); }
});

router.get("/api/summary", async (req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT COUNT(*) AS records, TO_CHAR(MAX(price_date), 'YYYY-MM-DD') AS newest_date,
      COUNT(DISTINCT state) AS states, COUNT(DISTINCT district) AS districts, COUNT(DISTINCT market_name) AS markets
      FROM market_price_history`);
    const [fresh] = await db.query("SELECT COUNT(*) AS today_records FROM market_price_history WHERE price_date=CURRENT_DATE");
    res.json({ ...rows[0], today_records: fresh[0].today_records });
  } catch (error) { next(error); }
});

router.get(["/api/options", "/api/location-options"], async (req, res, next) => {
  try {
    const [states] = await db.query("SELECT DISTINCT state AS value FROM market_price_history ORDER BY state");
    const [districts] = await db.query("SELECT DISTINCT district AS value FROM market_price_history WHERE district <> 'Unknown' ORDER BY district");
    const [markets] = await db.query("SELECT DISTINCT market_name AS value FROM market_price_history ORDER BY market_name");
    const [crops] = await db.query("SELECT DISTINCT crop_name AS value FROM market_price_history ORDER BY crop_name");
    const [varieties] = await db.query("SELECT DISTINCT variety AS value FROM market_price_history ORDER BY variety");
    const [grades] = await db.query("SELECT DISTINCT grade AS value FROM market_price_history ORDER BY grade");
    const stateValues = [...new Set([...adminDivisions.states, ...states.map(row => row.value)])].sort((a, b) => a.localeCompare(b));
    const districtValues = [...new Set([...adminDivisions.districts.map(row => row.state === "Tamil Nadu" && row.district === "Thiruvallur" ? "Tiruvallur" : row.district), ...districts.map(row => row.value)])].sort((a, b) => a.localeCompare(b));
    const districtsByState = Object.fromEntries(adminDivisions.states.map(state => [state, adminDivisions.districts.filter(row => row.state === state).map(row => row.district === "Thiruvallur" ? "Tiruvallur" : row.district).sort((a, b) => a.localeCompare(b))]));
    res.json({ states: stateValues, districts: districtValues, districtsByState, markets: markets.map(row => row.value), crops: crops.map(row => row.value), varieties: varieties.map(row => row.value), grades: grades.map(row => row.value), categories: Object.keys(CATEGORIES) });
  } catch (error) { next(error); }
});

router.get("/api/prices", async (req, res, next) => {
  try {
    const clauses = [];
    const params = [];
    for (const field of ["state", "district", "market_name", "crop_name", "variety"]) {
      const inputName = ({ market_name: "market", crop_name: "crop" })[field] || field;
      const value = typeof req.query[inputName] === "string" ? req.query[inputName].trim().slice(0, 120) : "";
      if (value) { clauses.push(`h.${field} = ?`); params.push(value); }
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    if (search) {
      clauses.push("(h.crop_name LIKE ? OR h.market_name LIKE ? OR h.variety LIKE ? OR h.district LIKE ?)");
      params.push(...Array(4).fill(`%${search}%`));
    }
    const date = sqlDate(req.query.date);
    if (date) { clauses.push("h.price_date = ?"); params.push(date); }
    const category = Object.hasOwn(CATEGORIES, req.query.category) ? req.query.category : "";
    if (category) {
      const words = CATEGORIES[category];
      clauses.push(`(${words.map(() => "h.crop_name LIKE ?").join(" OR ")})`);
      params.push(...words.map(word => `%${word}%`));
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const sort = req.query.sort === "modal_asc" ? "h.modal_price ASC" : req.query.sort === "modal_desc" ? "h.modal_price DESC" : "h.price_date DESC, h.modal_price DESC";
    const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
    const limit = Math.max(1, Math.min(50, Number.parseInt(req.query.limit, 10) || 25));
    const base = `${LATEST_SQL} ${where}`;
    const [[countRows], [rows]] = await Promise.all([
      db.query(`SELECT COUNT(*) AS total FROM (${base}) records`, params),
      db.query(`${base} ORDER BY ${sort} LIMIT ? OFFSET ?`, [...params, limit, (page - 1) * limit])
    ]);
    const indiaParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const todayIndia = `${indiaParts.find(part => part.type === "year").value}-${indiaParts.find(part => part.type === "month").value}-${indiaParts.find(part => part.type === "day").value}`;
    const records = rows.map(row => {
      const previous = row.previous_modal_price == null ? null : Number(row.previous_modal_price);
      const modal = Number(row.modal_price);
      const difference = previous == null ? null : Number((modal - previous).toFixed(2));
      const reportedDate = sqlDate(row.price_date);
      return { ...row, previous_modal_price: previous, modal_price: modal, min_price: row.min_price == null ? null : Number(row.min_price), max_price: row.max_price == null ? null : Number(row.max_price), price_difference: difference, change_pct: previous == null || previous === 0 ? null : Number((difference / previous * 100).toFixed(2)), delayed: reportedDate < todayIndia };
    });
    res.json({ success: true, count: countRows[0].total, page, limit, pages: Math.ceil(countRows[0].total / limit), records });
  } catch (error) { next(error); }
});

router.get("/api/compare", async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === "string" ? req.query.crop.trim().slice(0, 120) : "";
    if (!crop) return res.status(400).json({ error: "Choose a crop to compare." });
    const [rows] = await db.query(`${LATEST_SQL} WHERE h.crop_name=? ORDER BY h.price_date DESC`, [crop]);
    const groups = new Map();
    rows.forEach(row => {
      const key = JSON.stringify([row.variety, row.grade, row.unit]);
      if (!groups.has(key)) groups.set(key, { variety: row.variety, grade: row.grade, unit: row.unit, rows: [] });
      groups.get(key).rows.push(row);
    });
    const allGroups = [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
    const variety = typeof req.query.variety === "string" ? req.query.variety : "";
    const grade = typeof req.query.grade === "string" ? req.query.grade : "";
    const candidates = allGroups.filter(group => (!variety || group.variety === variety) && (!grade || group.grade === grade));
    if (candidates.length !== 1) return res.json({ success: true, requiresSelection: allGroups.length > 1, groups: allGroups.map(({ variety, grade, unit }) => ({ variety, grade, unit })), records: [] });
    const group = candidates[0];
    const uniqueMarket = new Map();
    group.rows.forEach(row => {
      const current = uniqueMarket.get(row.market_name);
      if (!current || new Date(row.price_date) > new Date(current.price_date) || (row.source.includes("AGMARKNET") && !current.source.includes("AGMARKNET"))) uniqueMarket.set(row.market_name, row);
    });
    const records = [...uniqueMarket.values()].map(row => ({ ...row, modal_price: Number(row.modal_price), min_price: row.min_price == null ? null : Number(row.min_price), max_price: row.max_price == null ? null : Number(row.max_price) }));
    const prices = records.map(record => record.modal_price);
    res.json({ success: true, requiresSelection: false, group: { variety: group.variety, grade: group.grade, unit: group.unit }, records, highest: prices.length ? Math.max(...prices) : null, lowest: prices.length ? Math.min(...prices) : null });
  } catch (error) { next(error); }
});

router.get("/api/history", async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === "string" ? req.query.crop.trim().slice(0, 120) : "";
    const market = typeof req.query.market === "string" ? req.query.market.trim().slice(0, 180) : "";
    if (!crop || !market) return res.status(400).json({ error: "Choose a crop and market to view price history." });
    const periods = { "7d": 7, "30d": 30, "3m": 90, "6m": 180 };
    const days = periods[req.query.period] || 7;
    const clauses = ["crop_name=?", "market_name=?", `price_date >= CURRENT_DATE - INTERVAL '${days} days'`];
    const params = [crop, market];
    for (const field of ["variety", "grade", "unit", "source"]) {
      if (typeof req.query[field] === "string" && req.query[field]) { clauses.push(`${field}=?`); params.push(req.query[field]); }
    }
    if (!["variety", "grade", "unit", "source"].every(field => typeof req.query[field] === "string" && req.query[field])) {
      return res.status(400).json({ error: "Choose an exact variety, grade, unit and source before viewing the trend." });
    }
    const [rows] = await db.query(`SELECT crop_name, variety, grade, market_name, district, state, min_price, max_price, modal_price, unit, source, TO_CHAR(price_date, 'YYYY-MM-DD') AS price_date, fetched_at
      FROM market_price_history WHERE ${clauses.join(" AND ")} ORDER BY price_date ASC`, params);
    res.json({ success: true, period: req.query.period || "7d", available: rows.length > 0, records: rows.map(row => ({ ...row, min_price: row.min_price == null ? null : Number(row.min_price), max_price: row.max_price == null ? null : Number(row.max_price), modal_price: Number(row.modal_price) })) });
  } catch (error) { next(error); }
});

router.get("/api/history/options", async (req, res, next) => {
  try {
    const crop = typeof req.query.crop === "string" ? req.query.crop.trim().slice(0, 120) : "";
    const market = typeof req.query.market === "string" ? req.query.market.trim().slice(0, 180) : "";
    if (!crop || !market) return res.json({ groups: [] });
    const [groups] = await db.query(`SELECT DISTINCT variety, grade, unit, source FROM market_price_history
      WHERE crop_name=? AND market_name=? ORDER BY source, variety, grade, unit`, [crop, market]);
    res.json({ groups });
  } catch (error) { next(error); }
});

module.exports = router;
