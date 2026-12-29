(function () {
  const fab = document.getElementById("ai-fab");
  const panel = document.getElementById("ai-panel");
  const closeBtn = document.getElementById("ai-close");
  const messages = document.getElementById("ai-messages");
  const form = document.getElementById("ai-form");
  const input = document.getElementById("ai-input");
  const status = document.getElementById("ai-status");
  const languageSelect = document.getElementById("langSelect");
  let history = [];

  // Google Translate uses two-letter codes; Web Speech uses regional locales.
  const speechLocales = { en: "en-IN", ta: "ta-IN", hi: "hi-IN", te: "te-IN", kn: "kn-IN", ml: "ml-IN", bn: "bn-IN", mr: "mr-IN", gu: "gu-IN", pa: "pa-IN" };
  const languageByLocale = Object.fromEntries(Object.entries(speechLocales).map(([key, value]) => [value, key]));
  const selectedLocale = () => speechLocales[languageSelect?.value] || "en-IN";

  document.querySelectorAll(".ai-suggestions button").forEach(btn => btn.addEventListener("click", () => {
    input.value = btn.dataset.q;
    form.requestSubmit();
  }));

  fab.addEventListener("click", () => {
    panel.classList.toggle("open");
    fab.classList.toggle("hidden");
    if (panel.classList.contains("open") && !messages.children.length) {
      addMsg("bot", "Vanakkam! I'm your AI farming assistant. Ask me about crops, fertilizers, pests, or equipment rentals!");
    }
    input.focus();
  });
  closeBtn.addEventListener("click", () => {
    window.farmxVoiceInput?.cancel();
    panel.classList.remove("open");
    fab.classList.remove("hidden");
  });

  // Keep voice selection synchronized with the existing Google Translate dropdown.
  languageSelect?.addEventListener("change", () => window.farmxVoiceInput?.setLanguage(selectedLocale()));
  window.addEventListener("farmx:voice-language", event => {
    const code = languageByLocale[event.detail];
    if (code && languageSelect && languageSelect.value !== code) {
      languageSelect.value = code;
      languageSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  window.farmxVoiceInput = window.createFarmxVoiceInput({
    input,
    language: selectedLocale(),
    onLanguageChange: locale => window.dispatchEvent(new CustomEvent("farmx:voice-language", { detail: locale }))
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    window.farmxVoiceInput?.cancel();
    input.value = "";
    addMsg("user", text);
    setTyping(true);
    let reply;
    try {
      const response = await fetch("/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, history, language: document.getElementById("langSelect")?.value || "en" })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "AI service error");
      reply = data.reply || "Sorry, I'm having trouble right now. Please try again.";
      addMsg("bot", reply);
      history.push({ role: "user", content: text }, { role: "assistant", content: reply });
      history = history.slice(-12);
    } catch (error) {
      addMsg("bot", error.message || "Can't reach the AI service. Check your connection or API key.");
    } finally {
      setTyping(false);
    }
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
    let typing = document.getElementById("ai-typing");
    if (on && !typing) {
      typing = document.createElement("div");
      typing.id = "ai-typing";
      typing.className = "ai-msg bot typing";
      typing.innerHTML = "<span></span><span></span><span></span>";
      messages.appendChild(typing);
      messages.scrollTop = messages.scrollHeight;
    } else if (!on && typing) typing.remove();
  }
})();
