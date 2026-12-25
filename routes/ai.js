const express = require("express");
const router = express.Router();

// System prompt: makes the AI a farming expert for your store
const SYSTEM_PROMPT = `You are "Farmx AI Assistant", an expert Indian farming advisor embedded in the Farmer one farm marketplace.
Help farmers with: crop selection, fertilizer advice (urea, DAP, NPK usage), pest control, irrigation, equipment rental guidance, and market price questions.
Keep answers short (under 120 words), friendly, practical, and use simple English. If asked about orders/cart, tell them to check the Orders or Cart page.`;

const GROQ_API_URL =
  process.env.AI_URL || "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

router.post("/chat", async (req, res) => {
  const { message, history = [] } = req.body;
  if (!message) return res.status(400).json({ error: "Empty message" });

  if (!process.env.GROQ_API_KEY) {
    return res.status(503).json({ error: "AI assistant is not configured yet." });
  }

  try {
    const response = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...history.slice(-6), 
          { role: "user", content: message },
        ],
        max_tokens: 250,
        temperature: 0.7,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      console.error("Groq API error:", data);
      return res.status(502).json({ error: "AI service error" });
    }

    const reply =
      data.choices?.[0]?.message?.content ||
      "Sorry, I'm having trouble right now. Please try again.";
    res.json({ reply });
  } catch (e) {
    console.error("AI error:", e);
    res.status(500).json({ error: "AI service unavailable" });
  }
});

module.exports = router;
