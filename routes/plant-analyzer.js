const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const db = require("../config/db");
const { requireAuth } = require("../middleware/auth");
const { analyze } = require("../services/disease-detection");

const router = express.Router();
const PRIVATE_UPLOAD_DIR = path.join(__dirname, "..", "private_uploads", "plant-disease");
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const LANGUAGES = new Set(["en", "ta", "hi", "te", "kn", "ml", "bn", "mr"]);
const MIME_EXTENSIONS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

router.use(requireAuth);

router.get("/", async (req, res, next) => {
  try {
    const [reports] = await db.query(
      "SELECT id, crop_name, disease_name, confidence_score, created_at FROM plant_disease_reports WHERE user_id = ? ORDER BY created_at DESC LIMIT 20",
      [req.session.user.id]
    );
    res.render("plant-analyzer", { title: "Plant Disease Analyzer", reports });
  } catch (error) { next(error); }
});

router.post("/analyze", async (req, res) => {
  let storedPath;
  try {
    const { image, language } = req.body || {};
    if (typeof image !== "string" || image.length > 6 * 1024 * 1024) {
      return res.status(400).json({ error: "Choose a JPG, PNG, or WEBP image up to 4 MB." });
    }
    const match = image.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match) return res.status(400).json({ error: "The image format is not supported. Choose JPG, PNG, or WEBP." });
    const mime = match[1];
    const bytes = Buffer.from(match[2], "base64");
    if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || bytes.toString("base64") !== match[2]) {
      return res.status(400).json({ error: "The image is empty, invalid, or larger than 4 MB." });
    }
    const validSignature = mime === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      : mime === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    if (!validSignature) return res.status(400).json({ error: "The file contents do not match the selected image format." });

    const lang = LANGUAGES.has(language) ? language : "en";
    const result = await analyze(image, lang);
    const fileName = `${crypto.randomUUID()}.${MIME_EXTENSIONS[mime]}`;
    await fs.promises.mkdir(PRIVATE_UPLOAD_DIR, { recursive: true });
    storedPath = path.join(PRIVATE_UPLOAD_DIR, fileName);
    await fs.promises.writeFile(storedPath, bytes, { flag: "wx", mode: 0o600 });
    const [insert] = await db.query(
      `INSERT INTO plant_disease_reports
       (user_id, crop_name, disease_name, disease_category, confidence_score, symptoms, possible_causes,
        favourable_conditions, severity, treatment, prevention, image_path, result_json, language_code)
       VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.session.user.id, result.crop_name, result.disease_name, result.category,
        JSON.stringify(result.symptoms), JSON.stringify(result.possible_causes), JSON.stringify(result.favourable_conditions),
        result.severity, JSON.stringify(result.treatment), JSON.stringify(result.prevention), fileName,
        JSON.stringify(result), lang]
    );
    res.json({ id: insert.insertId, imageUrl: `/plant-analyzer/api/reports/${insert.insertId}/image`, result });
  } catch (error) {
    if (storedPath) await fs.promises.unlink(storedPath).catch(() => {});
    console.error("Plant analysis failed:", error.message);
    res.status(503).json({ error: error.message || "Plant image analysis failed. Please try again." });
  }
});

router.get("/api/reports/:id", async (req, res) => {
  try {
    const [rows] = await db.query(
      "SELECT id, crop_name, disease_name, confidence_score, result_json FROM plant_disease_reports WHERE id = ? AND user_id = ?",
      [req.params.id, req.session.user.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Report not found." });
    const row = rows[0];
    const result = typeof row.result_json === "string" ? JSON.parse(row.result_json) : row.result_json;
    res.json({ id: row.id, imageUrl: `/plant-analyzer/api/reports/${row.id}/image`, result });
  } catch (error) {
    console.error("Plant report read failed:", error.message);
    res.status(500).json({ error: "Could not load this report." });
  }
});

router.get("/api/reports/:id/image", async (req, res) => {
  try {
    const [rows] = await db.query(
      "SELECT image_path FROM plant_disease_reports WHERE id = ? AND user_id = ?",
      [req.params.id, req.session.user.id]
    );
    if (!rows.length || !/^[0-9a-f-]{36}\.(jpg|png|webp)$/.test(rows[0].image_path)) return res.sendStatus(404);
    const imagePath = path.join(PRIVATE_UPLOAD_DIR, rows[0].image_path);
    const contentType = rows[0].image_path.endsWith(".png") ? "image/png" : rows[0].image_path.endsWith(".webp") ? "image/webp" : "image/jpeg";
    res.set({ "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    res.sendFile(imagePath, error => { if (error && !res.headersSent) res.sendStatus(404); });
  } catch (error) {
    console.error("Plant report image read failed:", error.message);
    res.sendStatus(500);
  }
});

module.exports = router;
