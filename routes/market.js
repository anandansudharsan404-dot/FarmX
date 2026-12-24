
const express = require("express");
const router = express.Router();
const db = require("../config/db");

router.get("/", async (req, res, next) => {
  const [prices] = await db.query("SELECT * FROM market_prices ORDER BY crop");
  res.render("market", { title: "Market Prices", prices });
});

module.exports = router;
