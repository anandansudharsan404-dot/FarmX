
module.exports = {
  // attach res.locals.user for every request
  attachUser(req, res, next) {
    res.locals.user = req.session.user || null;
    res.locals.cartCount = req.session.cartCount || 0;
    next();
  },

  requireAuth(req, res, next) {
    if (!req.session.user) {
      req.session.returnTo = req.originalUrl;
      return res.redirect("/auth/login");
    }
    next();
  },

  requireAdmin(req, res, next) {
    if (!req.session.user || req.session.user.role !== "admin") {
      return res.status(403).render("error", { title: "Access denied", message: "Admins only." });
    }
    next();
  },

  // refresh cart badge count
  async refreshCart(req, db) {
    if (!req.session.user) return 0;
    const [rows] = await db.query(
      "SELECT COALESCE(SUM(qty),0) AS c FROM cart_items WHERE user_id = ?",
      [req.session.user.id]
    );
    req.session.cartCount = rows[0].c;
    return rows[0].c;
  },
};
