
const express = require("express");
const router = express.Router();
const db = require("../config/db");

// Category listing: /products?category=crops&search=...
router.get("/", async (req, res, next) => {
  try {
    const { category, search } = req.query;

    let sql = `
      SELECT p.*, c.name AS category_name, c.slug
      FROM products p
      JOIN categories c ON c.id = p.category_id
      WHERE 1 = 1
    `;

    const params = [];

    if (category) {
      sql += " AND c.slug = ?";
      params.push(category);
    }

    if (search) {
      sql += " AND p.name LIKE ?";
      params.push(`%${search}%`);
    }

    sql += " ORDER BY p.id DESC";

    const [products] = await db.query(sql, params);

    const [categories] = await db.query(
      "SELECT * FROM categories"
    );

    res.render("products/index", {
      title: "Shop",
      products,
      categories,
      activeCategory: category || null,
      search: search || ""
    });

  } catch (error) {
    next(error);
  }
});

// Product detail: /products/:id
router.get("/:id", async (req, res, next) => {
  try {
    const productId = Number(req.params.id);

    if (!Number.isInteger(productId) || productId <= 0) {
      return res.status(400).render("error", {
        title: "Invalid Product",
        message: "Invalid product ID."
      });
    }

    const [rows] = await db.query(
      `SELECT p.*, c.name AS category_name
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.id = ?`,
      [productId]
    );

    if (rows.length === 0) {
      return res.status(404).render("error", {
        title: "Not found",
        message: "Product not found."
      });
    }

    const product = rows[0];

    const [related] = await db.query(
      `SELECT *
       FROM products
       WHERE category_id = ?
       AND id != ?
       LIMIT 4`,
      [product.category_id, product.id]
    );

    res.render("products/show", {
      title: product.name,
      product,
      related
    });

  } catch (error) {
    next(error);
  }
});

module.exports = router;
