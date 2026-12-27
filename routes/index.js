
const express = require("express");
const router = express.Router();
const db = require("../config/db");

// Home page - dashboard like the design
router.get("/", async (req, res, next) => {
  try {
    const [categories] = await db.query("SELECT * FROM categories");
    const [crops] = await db.query("SELECT * FROM products WHERE category_id = 1 LIMIT 4");
    const [fertilizers] = await db.query("SELECT * FROM products WHERE category_id = 2 LIMIT 4");
    const [rentals] = await db.query("SELECT * FROM products WHERE is_rental IS TRUE LIMIT 5");
    const [essentials] = await db.query("SELECT * FROM products WHERE category_id = 5 LIMIT 4");
    res.render("index", {
      title: "FreshGuard AI — Better Farms, Brighter Future",
      categories, crops, fertilizers, rentals, essentials,
    });
  } catch (error) {
    next(error);
  }
});

router.get("/support", (req, res) => res.render("support", { title: "Support" }));

module.exports = router;
