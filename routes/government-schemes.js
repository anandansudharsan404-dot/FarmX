const express = require("express");
const db = require("../config/db");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();
const STATUSES = new Set(["accepting", "window_varies", "ongoing", "upcoming", "closed", "verification_required"]);
const TRACKING = new Set(["saved", "planning", "applied", "approved", "not_approved"]);
const CATEGORIES = new Set([
  "Farmer Financial Assistance", "Crop Insurance", "Agricultural Loans", "Subsidies for Seeds and Fertilizers",
  "Irrigation and Water Management", "Farm Equipment Subsidies", "Organic Farming", "Soil Health and Testing",
  "Horticulture Development", "Women Farmer Support", "Small and Marginal Farmer Support", "Farmer Training and Development"
]);
const PUBLIC_FIELDS = `s.id, s.scheme_code, s.scheme_name, s.government_level, s.department, s.category,
  s.short_description, s.description, s.objectives, s.beneficiaries, s.eligibility, s.benefits,
  s.required_documents, s.application_process, s.important_conditions, s.state_applicability,
  s.official_url, s.source_url, s.application_status, s.verification_note, s.last_verified_at, s.updated_at`;

router.get("/", (req, res) => res.render("government-schemes", { title: "Government Schemes" }));
router.get("/saved", requireAuth, (req, res) => res.render("saved-schemes", { title: "My Saved Schemes" }));

router.get("/api/summary", async (req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT COUNT(*) AS total,
      COUNT(*) FILTER (WHERE government_level = 'central') AS central_count,
      COUNT(*) FILTER (WHERE government_level = 'tamil_nadu') AS tn_count,
      COUNT(*) FILTER (WHERE application_status = 'accepting') AS accepting_count,
      COUNT(*) FILTER (WHERE last_verified_at >= CURRENT_DATE - INTERVAL '30 days') AS recent_count
      FROM government_schemes`);
    res.json(rows[0]);
  } catch (error) { next(error); }
});

router.get("/api/schemes", async (req, res, next) => {
  try {
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const government = ["central", "tamil_nadu"].includes(req.query.government) ? req.query.government : "";
    const category = CATEGORIES.has(req.query.category) ? req.query.category : "";
    const status = STATUSES.has(req.query.status) ? req.query.status : "";
    const eligibility = typeof req.query.eligibility === "string" ? req.query.eligibility.trim().slice(0, 100) : "";
    const clauses = [];
    const params = [];
    if (search) {
      clauses.push("(s.scheme_name LIKE ? OR s.short_description LIKE ? OR s.department LIKE ?)");
      params.push(...Array(3).fill(`%${search}%`));
    }
    if (government) { clauses.push("s.government_level = ?"); params.push(government); }
    if (category) { clauses.push("s.category = ?"); params.push(category); }
    if (status) { clauses.push("s.application_status = ?"); params.push(status); }
    if (eligibility) {
      clauses.push("(s.eligibility LIKE ? OR s.beneficiaries LIKE ? OR s.important_conditions LIKE ?)");
      params.push(...Array(3).fill(`%${eligibility}%`));
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    let sql = `SELECT ${PUBLIC_FIELDS}, EXISTS(SELECT 1 FROM saved_schemes f WHERE f.scheme_id=s.id AND f.user_id=?) AS saved
      FROM government_schemes s ${where} ORDER BY s.last_verified_at DESC, s.scheme_name ASC`;
    const [rows] = await db.query(sql, [req.session.user?.id || 0, ...params]);
    res.json({ schemes: rows });
  } catch (error) { next(error); }
});

router.post("/api/eligibility", async (req, res, next) => {
  try {
    const body = req.body || {};
    const fields = ["state", "district", "farmerCategory", "landholding", "crop", "activity"];
    const answers = Object.fromEntries(fields.map(field => [field, typeof body[field] === "string" ? body[field].trim().slice(0, 100) : ""]));
    const state = answers.state || "Tamil Nadu";
    const [rows] = await db.query(`SELECT ${PUBLIC_FIELDS} FROM government_schemes s
      WHERE s.state_applicability='All India' OR s.state_applicability=?
      ORDER BY s.last_verified_at DESC, s.scheme_name ASC`, [state]);
    const ranked = rows.map(scheme => {
      const searchable = [scheme.scheme_name, scheme.category, scheme.beneficiaries, scheme.eligibility,
        scheme.short_description, scheme.description, scheme.important_conditions].join(" ").toLowerCase();
      const hints = [answers.farmerCategory, answers.landholding, answers.crop, answers.activity].filter(Boolean);
      const matches = hints.filter(hint => searchable.includes(hint.toLowerCase())).length;
      return { scheme, matches };
    }).sort((a, b) => b.matches - a.matches || new Date(b.scheme.last_verified_at) - new Date(a.scheme.last_verified_at));
    res.json({ schemes: ranked.map(({ scheme }) => scheme), disclaimer: "Preliminary eligibility information only. Final eligibility is determined by the official government department." });
  } catch (error) { next(error); }
});

router.get("/api/schemes/:id", async (req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT ${PUBLIC_FIELDS} FROM government_schemes s WHERE s.id = ?`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: "Scheme not found." });
    res.json({ scheme: rows[0] });
  } catch (error) { next(error); }
});

router.get("/api/saved", requireAuth, async (req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT ${PUBLIC_FIELDS}, f.tracking_status, f.notes, f.saved_at, f.updated_at AS saved_updated_at
      FROM saved_schemes f JOIN government_schemes s ON s.id=f.scheme_id
      WHERE f.user_id=? ORDER BY f.updated_at DESC`, [req.session.user.id]);
    res.json({ schemes: rows });
  } catch (error) { next(error); }
});

router.post("/api/saved/:id", requireAuth, async (req, res, next) => {
  try {
    const [result] = await db.query(`INSERT INTO saved_schemes (user_id, scheme_id) VALUES (?, ?)
      ON CONFLICT (user_id, scheme_id) DO UPDATE SET saved_at=NOW()`, [req.session.user.id, req.params.id]);
    res.status(201).json({ saved: true, id: result.insertId || null });
  } catch (error) {
    if (error.code === "23503") return res.status(404).json({ error: "Scheme not found." });
    next(error);
  }
});

router.put("/api/saved/:id", requireAuth, async (req, res, next) => {
  try {
    const status = TRACKING.has(req.body?.trackingStatus) ? req.body.trackingStatus : "saved";
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim().slice(0, 2000) : "";
    const [result] = await db.query("UPDATE saved_schemes SET tracking_status=?, notes=?, updated_at=NOW() WHERE user_id=? AND scheme_id=?",
      [status, notes, req.session.user.id, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ error: "Saved scheme not found." });
    res.json({ updated: true });
  } catch (error) { next(error); }
});

router.delete("/api/saved/:id", requireAuth, async (req, res, next) => {
  try {
    await db.query("DELETE FROM saved_schemes WHERE user_id=? AND scheme_id=?", [req.session.user.id, req.params.id]);
    res.json({ saved: false });
  } catch (error) { next(error); }
});

router.get("/:id", async (req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT ${PUBLIC_FIELDS} FROM government_schemes s WHERE s.id=?`, [req.params.id]);
    if (!rows.length) return res.status(404).render("error", { title: "Not found", message: "Scheme not found." });
    res.render("scheme-details", { title: `Government Schemes - ${rows[0].scheme_name}`, scheme: rows[0] });
  } catch (error) { next(error); }
});

module.exports = router;
