
const express = require("express");
const router = express.Router();
const db = require("../config/db");
const { requireAuth, refreshCart } = require("../middleware/auth");

router.use(requireAuth);

// Checkout page
router.get("/checkout", async (req, res, next) => {
  try {
    const [items] = await db.query(
      `SELECT ci.qty, p.id AS product_id, p.name, p.price, p.unit
       FROM cart_items ci JOIN products p ON p.id = ci.product_id WHERE ci.user_id = ?`,
      [req.session.user.id]
    );
    if (!items.length) return res.redirect("/cart");
    const total = items.reduce((s, i) => s + i.qty * i.price, 0);
    res.render("checkout", { title: "Checkout", items, total, error: null });
  } catch (e) { next(e); }
});

// Place order (transaction: order + items + stock update)
router.post("/checkout", async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const userId = req.session.user.id;
    await conn.beginTransaction();

    const [items] = await conn.query(
      `SELECT ci.qty, p.id AS product_id, p.price, p.stock, p.is_rental
       FROM cart_items ci JOIN products p ON p.id = ci.product_id WHERE ci.user_id = ? FOR UPDATE`,
      [userId]
    );
    if (!items.length) throw new Error("Your cart is empty.");

    let total = 0;
    for (const it of items) {
      if (!it.is_rental && it.qty > it.stock) throw new Error(`Insufficient stock for product #${it.product_id}`);
      total += it.qty * it.price;
    }

    const [order] = await conn.query("INSERT INTO orders (user_id, total) VALUES (?,?)", [userId, total]);
    const orderId = order.insertId;

    for (const it of items) {
      await conn.query("INSERT INTO order_items (order_id, product_id, qty, price) VALUES (?,?,?,?)",
        [orderId, it.product_id, it.qty, it.price]);
      if (!it.is_rental) {
        await conn.query("UPDATE products SET stock = stock - ? WHERE id = ?", [it.qty, it.product_id]);
      }
    }

    await conn.query("DELETE FROM cart_items WHERE user_id = ?", [userId]);
    await conn.commit();

    req.session.cartCount = 0;
    res.redirect("/orders/" + orderId + "/success");
  } catch (e) {
    await conn.rollback();
    const [items] = await db.query(
      `SELECT ci.qty, p.id AS product_id, p.name, p.price, p.unit
       FROM cart_items ci JOIN products p ON p.id = ci.product_id WHERE ci.user_id = ?`,
      [req.session.user.id]
    );
    const total = items.reduce((s, i) => s + i.qty * i.price, 0);
    res.render("checkout", { title: "Checkout", items, total, error: e.message });
  } finally {
    conn.release();
  }
});

// Order success
router.get("/:id/success", async (req, res, next) => {
  const [orders] = await db.query(
    "SELECT * FROM orders WHERE id = ? AND user_id = ?", [req.params.id, req.session.user.id]);
  if (!orders.length) return res.redirect("/orders");
  const [items] = await db.query(
    `SELECT oi.*, p.name, p.unit FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`,
    [req.params.id]);
  res.render("order-success", { title: "Order Placed", order: orders[0], items });
});

// My orders
router.get("/", async (req, res, next) => {
  const [orders] = await db.query(
    "SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC", [req.session.user.id]);
  res.render("orders", { title: "My Orders", orders });
});

module.exports = router;
