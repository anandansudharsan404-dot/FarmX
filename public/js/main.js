
// Toast helper
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2200);
}

// Quantity buttons on product detail page
document.querySelectorAll(".qty-btn[data-delta]").forEach(btn => {
  btn.addEventListener("click", () => {
    const input = btn.parentElement.querySelector("input");
    input.value = Math.max(1, parseInt(input.value || 1) + parseInt(btn.dataset.delta));
  });
});

// AJAX "Buy Now / Rent Now" buttons -> add to cart
document.querySelectorAll("form.add-cart").forEach(form => {
  form.addEventListener("submit", async e => {
    if (form.querySelector("[data-requires-login]")) return; // let it redirect naturally
    e.preventDefault();
    const res = await fetch(form.action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product_id: form.querySelector("[name=product_id]").value,
        qty: (form.querySelector("[name=qty]") || {}).value || 1,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const badge = document.querySelector(".side-nav .badge");
      if (badge) badge.textContent = data.cartCount;
      else {
        const cartLink = document.querySelector('.side-nav a[href="/cart"]');
        cartLink.insertAdjacentHTML("beforeend", `<span class="badge">${data.cartCount}</span>`);
      }
      toast("✔ Added to cart");
    }
  });
});
