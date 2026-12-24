require("dotenv").config();

const express = require("express");
const session = require("express-session");
const expressLayouts = require("express-ejs-layouts");
const path = require("path");
const cron = require("node-cron");
const axios = require("axios");
const cheerio = require("cheerio");

const db = require("./config/db");
const { attachUser, refreshCart } = require("./middleware/auth");

const app = express();
const PORT = process.env.PORT || 3001;
const IS_PROD = process.env.NODE_ENV === "production";

const ACROP_URL =
  "https://acrop.app/mandi/tamil-nadu/thiruvallur/tiruvallur-uzhavar-sandhai";
const MARKET_NAME = "Tiruvallur(Uzhavar Sandhai)";

// Groq's OpenAI-compatible endpoint. Override AI_URL / GROQ_MODEL in .env if needed.
const AI_URL =
  process.env.AI_URL || "https://api.groq.com/openai/v1/chat/completions";
const AI_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

/* =====================================================
   VIEW ENGINE
===================================================== */

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// Needed for secure cookies when running behind a proxy (Render, Nginx, etc.)
if (IS_PROD) app.set("trust proxy", 1);

app.use(expressLayouts);
app.set("layout", "layout");

/* =====================================================
   STATIC FILES, BODY PARSING, SESSION
===================================================== */

app.use(express.static(path.join(__dirname, "public")));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(
  session({
    secret: process.env.SESSION_SECRET || "dev-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: 1000 * 60 * 60 * 24 * 7,
      httpOnly: true,
      sameSite: "lax",
      secure: IS_PROD
    }
  })
);

/* =====================================================
   AUTHENTICATION, CART AND HEADERS
===================================================== */

app.use(attachUser);

app.use(async (req, res, next) => {
  try {
    if (req.session.user) {
      res.locals.cartCount = await refreshCart(req, db);
    }
    next();
  } catch (error) {
    next(error);
  }
});

app.use((req, res, next) => {
  res.setHeader("Permissions-Policy", "geolocation=(self)");
  next();
});

/* =====================================================
   SCRAPER HELPERS
===================================================== */

const CATEGORY_PATTERN =
  /(Vegetables|Fruits|Spices|Cereals|Grains|Flowers|Oilseeds|Fibre Crops|Plantation Crops|Others?)$/i;

const SKIP_SLUGS =
  /^(page|about|contact|privacy|terms|login|register|search|category|methodology|prices|mandi|crop|product|brands|company)$/i;

function normalize(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function extractPrice(text, label) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    escapedLabel + "\\s*:?\\s*₹?\\s*([\\d,]+(?:\\.\\d+)?)",
    "i"
  );

  const match = String(text || "").match(regex);
  if (!match) return null;

  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

function extractPriceDate(text) {
  const patterns = [
    /Price Date\s*:?\s*(\d{1,2}\s+[A-Za-z]+\s+\d{4})/i,
    /Price Date\s*:?\s*(\d{1,2}[-/]\d{1,2}[-/]\d{4})/i,
    /Price Date\s*:?\s*(\d{4}-\d{2}-\d{2})/i
  ];

  for (const pattern of patterns) {
    const match = String(text || "").match(pattern);
    if (match) return match[1];
  }

  return null;
}

function slugToCropName(slug) {
  return String(slug || "")
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function cleanCropName(raw) {
  const crop = normalize(raw)
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(CATEGORY_PATTERN, "")
    .trim();

  if (
    !crop ||
    crop.length > 100 ||
    /^(vegetables|fruits|spices|view more|read more|price history)$/i.test(crop)
  ) {
    return "";
  }

  return crop;
}

/* =====================================================
   FETCH ACROP PAGE
===================================================== */

async function fetchAcropPage(url) {
  const response = await axios.get(url, {
    timeout: 30000,
    maxRedirects: 5,
    responseType: "text",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
        "AppleWebKit/537.36 (KHTML, like Gecko) " +
        "Chrome/131.0.0.0 Safari/537.36",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-IN,en;q=0.9",
      Referer: "https://acrop.app/"
    }
  });

  if (!response.data) {
    throw new Error(`ACROP returned an empty response (HTTP ${response.status})`);
  }

  return response;
}

/* =====================================================
   STRATEGY 1: EXTRACT FROM COMMODITY LINKS
===================================================== */

function extractFromLinks($, marketPath) {
  const records = [];
  const seen = new Set();

  $("a[href]").each((_, element) => {
    const link = $(element);
    const href = link.attr("href");
    if (!href) return;

    let url;
    try {
      url = new URL(href, ACROP_URL);
    } catch {
      return;
    }

    if (url.hostname !== "acrop.app") return;

    const pathname = url.pathname.replace(/\/+$/, "");
    if (!pathname.startsWith(marketPath + "/")) return;

    const slug = pathname.slice(marketPath.length + 1);
    if (!slug || slug.includes("/") || SKIP_SLUGS.test(slug)) return;

    // Walk up from the link to the smallest ancestor that holds the price card.
    let current = link;
    let cardText = "";

    for (let depth = 0; depth < 15 && current.length; depth++) {
      const text = normalize(current.text());

      if (/Modal Price/i.test(text)) {
        if (text.length > 4000) break;
        if (!cardText || text.length < cardText.length) cardText = text;
      }

      current = current.parent();
    }

    if (!cardText) return;
    if (!/Minimum Price/i.test(cardText) || !/Maximum Price/i.test(cardText)) {
      return;
    }

    const price = extractPrice(cardText, "Modal Price");
    if (price === null || price <= 0) return;

    const crop = cleanCropName(link.text()) || slugToCropName(slug);
    if (!crop) return;

    const key = crop.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    records.push({
      crop,
      market: MARKET_NAME,
      price,
      min_price: extractPrice(cardText, "Minimum Price"),
      max_price: extractPrice(cardText, "Maximum Price"),
      price_date: extractPriceDate(cardText),
      price_unit: "quintal",
      source: url.href
    });
  });

  return records;
}

/* =====================================================
   STRATEGY 2 (FALLBACK): EXTRACT FROM WHOLE PAGE TEXT
===================================================== */

function extractFromPageText(pageText) {
  const records = [];
  const seen = new Set();

  const cardRegex = new RegExp(
    "([A-Za-z][A-Za-z\\s\\-']*?)" +
      "(?:Vegetables|Fruits|Spices)" +
      "\\s*Modal Price\\s*:?\\s*₹?\\s*([\\d,]+(?:\\.\\d+)?)\\s*per\\s+quintal" +
      "[\\s\\S]{0,200}?" +
      "Price Date\\s*:?\\s*(\\d{1,2}\\s+[A-Za-z]+\\s+\\d{4})" +
      "[\\s\\S]{0,200}?" +
      "Minimum Price\\s*:?\\s*₹?\\s*([\\d,]+(?:\\.\\d+)?)\\s*/\\s*quintal" +
      "[\\s\\S]{0,200}?" +
      "Maximum Price\\s*:?\\s*₹?\\s*([\\d,]+(?:\\.\\d+)?)\\s*/\\s*quintal",
    "gi"
  );

  let match;

  while ((match = cardRegex.exec(pageText)) !== null) {
    const crop = cleanCropName(match[1]);
    const price = Number(match[2].replace(/,/g, ""));
    const minPrice = Number(match[4].replace(/,/g, ""));
    const maxPrice = Number(match[5].replace(/,/g, ""));

    if (!crop || !Number.isFinite(price) || price <= 0) continue;

    const key = crop.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    records.push({
      crop,
      market: MARKET_NAME,
      price,
      min_price: Number.isFinite(minPrice) ? minPrice : null,
      max_price: Number.isFinite(maxPrice) ? maxPrice : null,
      price_date: match[3],
      price_unit: "quintal",
      source: ACROP_URL
    });
  }

  return records;
}

/* =====================================================
   MAIN ACROP SCRAPER
===================================================== */

function mergeRecords(target, incoming) {
  const seen = new Set(target.map((record) => record.crop.toLowerCase()));

  for (const record of incoming) {
    const key = record.crop.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    target.push(record);
  }
}

async function fetchAcropPrices() {
  const marketPath = new URL(ACROP_URL).pathname.replace(/\/+$/, "");
  const allRecords = [];

  const pageUrls = [ACROP_URL];
  for (let page = 2; page <= 4; page++) {
    pageUrls.push(`${ACROP_URL}?page=${page}`);
  }

  for (const pageUrl of pageUrls) {
    let response;

    try {
      response = await fetchAcropPage(pageUrl);
    } catch (error) {
      if (pageUrl === ACROP_URL) throw error;
      console.warn("[ACROP] Pagination stopped:", error.message);
      break;
    }

    const $ = cheerio.load(String(response.data));
    const pageText = normalize($("body").text());

    if (!pageText) {
      if (pageUrl === ACROP_URL) throw new Error("ACROP returned an empty page.");
      break;
    }

    let records = extractFromLinks($, marketPath);
    if (!records.length) records = extractFromPageText(pageText);

    const previousCount = allRecords.length;
    mergeRecords(allRecords, records);

    // Stop when a page adds nothing new (first page empty, or end of pagination).
    if (allRecords.length === previousCount) break;
  }

  if (!allRecords.length) {
    throw new Error(
      "No crop prices extracted. ACROP may be serving JavaScript-rendered content, " +
        "blocking the request, or its page layout may have changed."
    );
  }

  console.log(`[ACROP] Extracted ${allRecords.length} crop prices.`);
  return allRecords;
}

/* =====================================================
   DATABASE SETUP
===================================================== */

async function ensureMarketTable() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS market_prices (
      id INT AUTO_INCREMENT PRIMARY KEY,
      crop VARCHAR(100) NOT NULL,
      market VARCHAR(150) NOT NULL,
      price DECIMAL(12,2) NOT NULL,
      min_price DECIMAL(12,2) NULL,
      max_price DECIMAL(12,2) NULL,
      arrival_date VARCHAR(30) NULL,
      price_unit VARCHAR(30) NOT NULL DEFAULT 'quintal',
      change_pct DECIMAL(8,2) NOT NULL DEFAULT 0,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_crop_market (crop, market)
    )
  `);
}

// MySQL has no "ADD COLUMN IF NOT EXISTS", so check information_schema first.
async function ensureColumn(table, column, definition) {
  const [rows] = await db.query(
    `SELECT COUNT(*) AS cnt
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );

  if (!rows[0].cnt) {
    await db.query(
      `ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`
    );
    console.log(`[Database] Added ${table}.${column}`);
  }
}

// routes/auth.js saves the user's location together with coordinates.
async function ensureUserColumns() {
  await ensureColumn("users", "location", "VARCHAR(150) NULL");
  await ensureColumn("users", "lat", "DECIMAL(10,7) NULL");
  await ensureColumn("users", "lng", "DECIMAL(10,7) NULL");
}

/* =====================================================
   AI MARKET INSIGHT
===================================================== */

async function callAI(body) {
  const response = await fetch(AI_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`
    },
    body: JSON.stringify({ model: AI_MODEL, ...body }),
    signal: AbortSignal.timeout(30000)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data?.error?.message || `AI request failed (HTTP ${response.status})`
    );
  }

  return data.choices?.[0]?.message?.content || null;
}

let insightCache = { text: null, generatedAt: 0 };
const INSIGHT_TTL = 6 * 60 * 60 * 1000; // 6 hours

async function generateMarketInsight(records) {
  const summary = records
    .map((r) => {
      const pct = Number(r.change_pct) || 0;
      return `${r.crop}: ₹${r.price}/${r.price_unit} (${pct >= 0 ? "+" : ""}${pct}%)`;
    })
    .join("\n");

  return callAI({
    messages: [
      {
        role: "system",
        content:
          "You are a Tamil Nadu mandi price analyst for farmers at " +
          MARKET_NAME +
          ". Given today's crop prices with % change, write 4-6 short practical tips in simple English: " +
          "which crops' prices are rising (sell now), which are falling (hold/wait), and one general advice. " +
          "Use short bullet points with emojis. Max 120 words."
      },
      { role: "user", content: "Today's prices:\n" + summary }
    ],
    max_tokens: 300
  });
}

/* =====================================================
   UPDATE MYSQL MARKET PRICES
===================================================== */

let refreshing = false;

async function updateMarketPrices() {
  if (refreshing) {
    return {
      success: false,
      busy: true,
      message: "A market price refresh is already running."
    };
  }

  refreshing = true;

  try {
    const records = await fetchAcropPrices();
    let saved = 0;

    for (const record of records) {
      const price = Number(record.price);
      if (!record.crop || !Number.isFinite(price) || price <= 0) continue;

      const [oldRows] = await db.query(
        `SELECT price, arrival_date, change_pct
         FROM market_prices
         WHERE crop = ? AND market = ?
         LIMIT 1`,
        [record.crop, record.market]
      );

      const old = oldRows[0] || null;
      const oldPrice = old ? Number(old.price) : null;

      let changePct = 0;

      if (old && old.arrival_date && old.arrival_date === record.price_date) {
        // Same price date as before: keep the existing daily change so a
        // second refresh on the same day doesn't reset it to 0%.
        changePct = Number(old.change_pct) || 0;
      } else if (oldPrice !== null && oldPrice > 0) {
        changePct = ((price - oldPrice) / oldPrice) * 100;
      }

      await db.query(
        `INSERT INTO market_prices (
          crop, market, price, min_price, max_price,
          arrival_date, price_unit, change_pct
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          price = VALUES(price),
          min_price = VALUES(min_price),
          max_price = VALUES(max_price),
          arrival_date = VALUES(arrival_date),
          price_unit = VALUES(price_unit),
          change_pct = VALUES(change_pct)`,
        [
          record.crop,
          record.market,
          price,
          record.min_price ?? null,
          record.max_price ?? null,
          record.price_date ?? null,
          record.price_unit || "quintal",
          changePct.toFixed(2)
        ]
      );

      saved++;
    }

    insightCache.generatedAt = 0; // regenerate AI insight with fresh prices
    console.log(`[ACROP] Saved ${saved} of ${records.length} crop prices.`);

    return { success: true, fetched: records.length, saved };
  } catch (error) {
    console.error("[ACROP] Update failed:", error.message);
    return { success: false, error: error.message };
  } finally {
    refreshing = false;
  }
}

/* =====================================================
   ACCESS GUARD
===================================================== */

// Allows a logged-in user, or a request carrying REFRESH_KEY in the
// "x-refresh-key" header (handy for cron jobs / curl).
function requireAccess(req, res, next) {
  const key = process.env.REFRESH_KEY;

  if (key && req.get("x-refresh-key") === key) return next();
  if (req.session.user) return next();

  res.status(403).json({ success: false, error: "Not allowed." });
}

/* =====================================================
   MARKET API
===================================================== */

// Live prices straight from ACROP (not saved).
app.get("/market/api/acrop", requireAccess, async (req, res) => {
  try {
    const records = await fetchAcropPrices();
    res.json({ success: true, source: ACROP_URL, count: records.length, records });
  } catch (error) {
    console.error("[ACROP] API error:", error.message);
    res.status(502).json({ success: false, error: error.message });
  }
});

// Saved prices from MySQL.
app.get("/market/api/prices", async (req, res) => {
  try {
    const [records] = await db.query(
      `SELECT crop, market, price, min_price, max_price,
              arrival_date, price_unit, change_pct, updated_at
       FROM market_prices
       WHERE market = ?
       ORDER BY crop ASC`,
      [MARKET_NAME]
    );

    res.json({ success: true, count: records.length, records });
  } catch (error) {
    console.error("[Market API] Database error:", error.message);
    res.status(500).json({ success: false, error: "Database query failed." });
  }
});

// AI advice based on saved prices (cached for 6 hours).
app.get("/market/api/insight", async (req, res) => {
  try {
    if (insightCache.text && Date.now() - insightCache.generatedAt < INSIGHT_TTL) {
      return res.json({ success: true, insight: insightCache.text, cached: true });
    }

    if (!process.env.GROQ_API_KEY) {
      return res.status(503).json({
        success: false,
        error: "AI unavailable. Set GROQ_API_KEY in .env"
      });
    }

    const [records] = await db.query(
      `SELECT crop, price, price_unit, change_pct
       FROM market_prices
       WHERE market = ?
       ORDER BY ABS(change_pct) DESC
       LIMIT 30`,
      [MARKET_NAME]
    );

    if (!records.length) {
      return res.status(404).json({
        success: false,
        error: "No price data yet. Run a refresh first."
      });
    }

    const text = await generateMarketInsight(records);

    if (!text) {
      return res
        .status(502)
        .json({ success: false, error: "AI returned an empty response." });
    }

    insightCache = { text, generatedAt: Date.now() };
    res.json({ success: true, insight: text, cached: false });
  } catch (error) {
    console.error("[AI Insight]", error.message);
    res.status(500).json({ success: false, error: "Failed to generate insight." });
  }
});

// Manual refresh.
app.post("/market/api/refresh", requireAccess, async (req, res) => {
  const result = await updateMarketPrices();

  if (!result.success) {
    return res.status(result.busy ? 409 : 502).json({
      success: false,
      error: result.error || result.message || "Refresh failed."
    });
  }

  res.json({
    success: true,
    message: "Market prices refreshed successfully.",
    fetched: result.fetched,
    saved: result.saved
  });
});

/* =====================================================
   APPLICATION ROUTES
===================================================== */

app.use("/", require("./routes/index"));
app.use("/auth", require("./routes/auth"));
app.use("/products", require("./routes/products"));
app.use("/cart", require("./routes/cart"));
app.use("/orders", require("./routes/orders"));
app.use("/market", require("./routes/market"));
app.use("/ai", require("./routes/ai"));

/* =====================================================
   404 AND ERROR HANDLERS
===================================================== */

app.use((req, res) => {
  res.status(404).render("error", {
    title: "Not found",
    message: "Page not found."
  });
});

app.use((err, req, res, next) => {
  console.error("[Server Error]", err);

  if (res.headersSent) return next(err);

  res.status(500).render("error", {
    title: "Error",
    message: "Something went wrong."
  });
});

/* =====================================================
   START SERVER
===================================================== */

async function startServer() {
  try {
    await ensureMarketTable();
    await ensureUserColumns();
    console.log("[Database] Tables are ready.");
  } catch (error) {
    console.error("[Database] Initialization failed:", error.message);
  }

  app.listen(PORT, () => {
    console.log(`Farmer One running at http://localhost:${PORT}`);

    // Initial price refresh.
    updateMarketPrices();

    // Refresh every day at 6:00 AM IST.
    cron.schedule(
      "0 6 * * *",
      async () => {
        const result = await updateMarketPrices();

        if (!result.success) {
          console.error(
            "[ACROP] Scheduled refresh failed:",
            result.error || result.message
          );
        }
      },
      { timezone: "Asia/Kolkata" }
    );

    console.log("[ACROP] Daily update scheduled for 6:00 AM IST.");
  });
}

startServer();