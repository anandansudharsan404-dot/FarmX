
const express = require("express");
const router = express.Router();

const db = require("../config/db");
const { requireAuth, refreshCart } = require("../middleware/auth");

router.use(requireAuth);

// View Cart
router.get("/", async (req, res, next) => {
  try {
    const userId = req.session.user.id;

    const [items] = await db.query(
      `SELECT
        ci.id AS cart_id,
        ci.qty,
        p.id AS product_id,
        p.name,
        p.price,
        p.unit,
        p.image_url,
        p.is_rental,
        p.stock
       FROM cart_items ci
       JOIN products p ON p.id = ci.product_id
       WHERE ci.user_id = ?
       ORDER BY ci.id DESC`,
      [userId]
    );

    const total = items.reduce(
      (sum, item) => sum + Number(item.qty) * Number(item.price),
      0
    );

    res.render("cart", {
      title: "Your Cart",
      items,
      total
    });
  } catch (error) {
    next(error);
  }
});

// Add to Cart
router.post("/add", async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const productId = Number(req.body.product_id);
    const qty = Number(req.body.qty || 1);

    if (
      !Number.isInteger(productId) ||
      productId <= 0 ||
      !Number.isInteger(qty) ||
      qty <= 0
    ) {
      return res.status(400).send("Invalid product or quantity");
    }

    const [products] = await db.query(
      "SELECT id, stock, is_rental FROM products WHERE id = ?",
      [productId]
    );

    if (!products.length) {
      return res.status(404).send("Product not found");
    }

    const product = products[0];

    if (!product.is_rental && product.stock < qty) {
      return res.status(400).send("Insufficient stock");
    }

    await db.query(
      `INSERT INTO cart_items (user_id, product_id, qty)
       VALUES (?, ?, ?)
       ON CONFLICT (user_id, product_id) DO UPDATE SET qty = cart_items.qty + EXCLUDED.qty`,
      [userId, productId, qty]
    );

    await refreshCart(req, db);

    if (req.xhr || req.headers.accept?.includes("application/json")) {
      return res.json({
        ok: true,
        cartCount: req.session.cartCount,
        message: "Product added to cart"
      });
    }

    return res.redirect("/cart");

  } catch (error) {
    next(error);
  }
});

// Update Quantity
router.post("/update", async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const productId = Number(req.body.product_id);
    const qty = Number(req.body.qty);

    if (
      !Number.isInteger(productId) ||
      productId <= 0 ||
      !Number.isInteger(qty)
    ) {
      return res.status(400).send("Invalid product or quantity");
    }

    if (qty <= 0) {
      await db.query(
        "DELETE FROM cart_items WHERE user_id = ? AND product_id = ?",
        [userId, productId]
      );
    } else {
      const [products] = await db.query(
        "SELECT stock, is_rental FROM products WHERE id = ?",
        [productId]
      );

      if (!products.length) {
        return res.status(404).send("Product not found");
      }

      if (!products[0].is_rental && qty > products[0].stock) {
        return res.status(400).send("Insufficient stock");
      }

      await db.query(
        "UPDATE cart_items SET qty = ? WHERE user_id = ? AND product_id = ?",
        [qty, userId, productId]
      );
    }

    await refreshCart(req, db);
    return res.redirect("/cart");

  } catch (error) {
    next(error);
  }
});

// Remove Product
router.post("/remove", async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const productId = Number(req.body.product_id);

    if (!Number.isInteger(productId) || productId <= 0) {
      return res.status(400).send("Invalid product ID");
    }

    await db.query(
      "DELETE FROM cart_items WHERE user_id = ? AND product_id = ?",
      [userId, productId]
    );

    await refreshCart(req, db);
    return res.redirect("/cart");

  } catch (error) {
    next(error);
  }
});

module.exports = router;
