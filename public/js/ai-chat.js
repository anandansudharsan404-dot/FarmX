
(function () {
  const fab = document.getElementById("ai-fab");
  const panel = document.getElementById("ai-panel");
  const closeBtn = document.getElementById("ai-close");
  const messages = document.getElementById("ai-messages");
  const form = document.getElementById("ai-form");
  const input = document.getElementById("ai-input");
  const status = document.getElementById("ai-status");
  let history = [];

  // Quick-reply chips send directly
  document.querySelectorAll(".ai-suggestions button").forEach(btn => {
    btn.addEventListener("click", () => {
      input.value = btn.dataset.q;
      form.requestSubmit();
    });
  });

  fab.addEventListener("click", () => {
    panel.classList.toggle("open");
    fab.classList.toggle("hidden");
    if (panel.classList.contains("open") && !messages.children.length) {
      addMsg("bot", "👋 Vanakkam! I'm your AI farming assistant. Ask me about crops, fertilizers, pests, or equipment rentals!");
    }
    input.focus();
  });

  closeBtn.addEventListener("click", () => {
    panel.classList.remove("open");
    fab.classList.remove("hidden");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    addMsg("user", text);
    setTyping(true);

    try {
      const res = await fetch("/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, history }),
      });
      const data = await res.json();
      addMsg("bot", data.reply || data.error || "Something went wrong.");
      history.push({ role: "user", content: text });
      history.push({ role: "assistant", content: data.reply });
    } catch {
      addMsg("bot", "⚠️ Can't reach the AI service. Check your connection or API key.");
    }
    setTyping(false);
  });

  function addMsg(who, text) {
    const div = document.createElement("div");
    div.className = "ai-msg " + who;
    div.textContent = text;
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
  }

  function setTyping(on) {
    status.textContent = on ? "Typing..." : "Online · Farming expert";
    let t = document.getElementById("ai-typing");
    if (on && !t) {
      t = document.createElement("div");
      t.id = "ai-typing";
      t.className = "ai-msg bot typing";
      t.innerHTML = "<span></span><span></span><span></span>";
      messages.appendChild(t);
      messages.scrollTop = messages.scrollHeight;
    } else if (!on && t) t.remove();
  }
})();
