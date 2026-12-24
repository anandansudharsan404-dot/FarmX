
const express = require("express");
const bcrypt = require("bcryptjs");
const router = express.Router();
const db = require("../config/db");

router.get("/login", (req, res) => res.render("auth/login", { title: "Login", error: null }));

router.post("/login", async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const [rows] = await db.query("SELECT * FROM users WHERE email = ?", [email]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.render("auth/login", { title: "Login", error: "Invalid email or password." });
    }
    req.session.user = { id: user.id, name: user.name, email: user.email, role: user.role, location: user.location };
    const back = req.session.returnTo || "/";
    delete req.session.returnTo;
    res.redirect(back);
  } catch (e) { next(e); }
});

router.get("/register", (req, res) => res.render("auth/register", { title: "Register", error: null }));

router.post("/register", async (req, res, next) => {
  try {
    const { name, email, password, location } = req.body;
    const [existing] = await db.query("SELECT id FROM users WHERE email = ?", [email]);
    if (existing.length) {
      return res.render("auth/register", { title: "Register", error: "Email already registered." });
    }
    const hash = await bcrypt.hash(password, 10);
    const [r] = await db.query(
      "INSERT INTO users (name, email, password, location) VALUES (?,?,?,?)",
      [name, email, hash, location || "Tirunelveli, TN"]
    );
    req.session.user = { id: r.insertId, name, email, role: "farmer", location: location || "Tirunelveli, TN" };
    res.redirect("/");
  } catch (e) { next(e); }
});

// Save auto-detected location for logged-in user
router.post("/location", async (req, res) => {
  if (!req.session.user) return res.status(401).json({ ok: false });
  const { location, lat, lng } = req.body;
  if (location) {
    await db.query("UPDATE users SET location = ?, lat = ?, lng = ? WHERE id = ?",
      [location, lat || null, lng || null, req.session.user.id]);
    req.session.user.location = location;
  }
  res.json({ ok: true });
});

router.post("/logout", (req, res) => req.session.destroy(() => res.redirect("/")));

module.exports = router;
