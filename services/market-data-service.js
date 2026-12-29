const db = require("../config/db");

const API_URL = "https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070";
const SOURCE = "AGMARKNET / data.gov.in";
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

function field(record, ...names) {
  for (const name of names) {
    if (record[name] != null && String(record[name]).trim()) return String(record[name]).trim();
  }
  return "";
}
function number(value) {
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
function sqlDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value);
    return `${parts.find(part => part.type === "year").value}-${parts.find(part => part.type === "month").value}-${parts.find(part => part.type === "day").value}`;
  }
  const raw = String(value || "").trim();
  let match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  match = raw.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (!match) match = raw.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if (match) {
    const month = new Date(`${match[2]} 1, 2000`).getMonth() + 1;
    return `${match[3]}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  }
  match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}
function normalize(row, source, fallbackState = "") {
  const crop = field(row, "commodity", "Commodity");
  const market = field(row, "market", "Market");
  const priceDate = sqlDate(field(row, "arrival_date", "Arrival_Date", "price_date", "Price_Date"));
  const modal = number(field(row, "modal_price", "Modal_Price", "modal price"));
  if (!crop || !market || !priceDate || modal == null || modal <= 0) return null;
  const dateParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const today = `${dateParts.find(part => part.type === "year").value}-${dateParts.find(part => part.type === "month").value}-${dateParts.find(part => part.type === "day").value}`;
  if (priceDate > today) return null;
  return {
    crop_name: crop.slice(0, 120),
    variety: (field(row, "variety", "Variety") || "Unspecified").slice(0, 160),
    grade: (field(row, "grade", "Grade") || "Unspecified").slice(0, 120),
    market_name: market.slice(0, 180),
    district: (field(row, "district", "District") || "Unknown").slice(0, 120),
    state: (field(row, "state", "State") || fallbackState || "Unknown").slice(0, 120),
    min_price: number(field(row, "min_price", "Min_Price", "Min Price")),
    max_price: number(field(row, "max_price", "Max_Price", "Max Price")),
    modal_price: modal,
    unit: (field(row, "unit", "price_unit", "Price_Unit") || "quintal").slice(0, 30),
    source,
    price_date: priceDate,
    fetched_at: new Date()
  };
}

async function fetchAgmarknetRows() {
  const apiKey = process.env.DATA_GOV_IN_API_KEY;
  if (!apiKey) return { success: false, skipped: true, error: "DATA_GOV_IN_API_KEY is not configured." };
  const state = (process.env.MARKET_SYNC_STATE || "Tamil Nadu").trim();
  const records = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({ "api-key": apiKey, format: "json", limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    if (state.toLowerCase() !== "all") params.set("filters[state.keyword]", state);
    const response = await fetch(`${API_URL}?${params}`, { signal: AbortSignal.timeout(30000) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !Array.isArray(body.records)) {
      throw new Error(body.message || body.error || `data.gov.in returned HTTP ${response.status}`);
    }
    records.push(...body.records.map(row => normalize(row, SOURCE, state === "all" ? "" : state)).filter(Boolean));
    if (body.records.length < PAGE_SIZE || records.length >= Number(body.total || Infinity)) break;
  }
  return { success: true, records };
}

async function insertHistory(records) {
  let saved = 0;
  const chunkSize = 250;
  const fields = ["crop_name", "variety", "grade", "market_name", "district", "state", "min_price", "max_price", "modal_price", "unit", "source", "price_date", "fetched_at"];
  for (let offset = 0; offset < records.length; offset += chunkSize) {
    const chunk = records.slice(offset, offset + chunkSize);
    const values = chunk.map(record => fields.map(name => record[name]));
    const placeholders = chunk.map(() => `(${fields.map(() => "?").join(",")})`).join(",");
    const flatValues = values.flat();
    const [result] = await db.query(
      `INSERT INTO market_price_history (${fields.join(",")}) VALUES ${placeholders}
       ON CONFLICT (crop_name, variety, grade, market_name, source, price_date) DO NOTHING`,
      flatValues
    );
    saved += result.affectedRows;
  }
  await db.query(`INSERT INTO market_mandis (state, district, mandi_name)
    SELECT DISTINCT state, district, market_name FROM market_price_history
    WHERE state <> 'Unknown' AND district <> 'Unknown' AND market_name <> ''
    ON CONFLICT (state, district, mandi_name) DO NOTHING`);
  return saved;
}

async function refreshOfficialMarketPrices() {
  try {
    const result = await fetchAgmarknetRows();
    if (!result.success) return result;
    if (!result.records.length) return { success: false, error: "AGMARKNET returned no valid price records." };
    const saved = await insertHistory(result.records);
    console.log(`[AGMARKNET] Retrieved ${result.records.length}; inserted ${saved} new daily records.`);
    return { success: true, fetched: result.records.length, saved, source: SOURCE };
  } catch (error) {
    console.error("[AGMARKNET] Update failed:", error.message);
    return { success: false, error: error.message };
  }
}

async function recordAcropSnapshot(records) {
  const normalized = records.map(record => normalize({
    commodity: record.crop, variety: "Unspecified", grade: "Unspecified", market: record.market,
    district: "Tiruvallur", state: "Tamil Nadu", min_price: record.min_price,
    max_price: record.max_price, modal_price: record.price, arrival_date: record.price_date,
    unit: record.price_unit || "quintal"
  }, "ACROP")).filter(Boolean);
  if (!normalized.length) return 0;
  return insertHistory(normalized);
}

module.exports = { refreshOfficialMarketPrices, recordAcropSnapshot, sqlDate };
