const GROQ_URL = process.env.AI_URL || "https://api.groq.com/openai/v1/chat/completions";
const VISION_MODEL = process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b";
const TEXT_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

const CROPS = ["Rice / Paddy", "Tomato", "Potato", "Brinjal", "Chilli", "Cotton", "Wheat", "Maize", "Groundnut", "Banana", "Mango", "Sugarcane"];
const LANGUAGES = { en: "English", ta: "Tamil", hi: "Hindi", te: "Telugu", kn: "Kannada", ml: "Malayalam", bn: "Bengali", mr: "Marathi" };
const clip = (value, limit = 700) => typeof value === "string" ? value.trim().slice(0, limit) : "";
const list = value => Array.isArray(value) ? value.slice(0, 8).map(item => clip(item, 300)).filter(Boolean) : [];

async function groq(body) {
  if (!process.env.GROQ_API_KEY) throw new Error("Plant analysis is not configured. Set GROQ_API_KEY on the server.");
  const response = await fetch(GROQ_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("Plant analyzer Groq error:", response.status, data.error?.message || "request failed");
    throw new Error("Image analysis service is unavailable right now. Please try again later.");
  }
  return data.choices?.[0]?.message?.content;
}

function parseJson(value) {
  if (typeof value !== "string") throw new Error("The image model returned an empty result.");
  try { return JSON.parse(value); }
  catch { throw new Error("The image model returned an unreadable result. Please try another photo."); }
}

async function classifyImage(dataUrl, languageCode) {
  const language = LANGUAGES[languageCode] || "English";
  const prompt = `You are a cautious plant image triage classifier. Inspect only visible evidence in this leaf/plant photo. Do not infer a disease from location or crop popularity. If the image is not a clear plant/crop image, return crop_name "Unknown" and disease_name "Unknown / unclear". If evidence is insufficient, use certainty "uncertain" and disease_name "Needs clearer photo". If it looks healthy, use certainty "healthy" and disease_name "No visible disease symptoms". Otherwise use certainty "possible" and give only a possible disease. Crop names must be one of: ${CROPS.join(", ")}, or "Unknown". Return JSON only with keys crop_name, disease_name, category, symptoms (array), possible_causes (array), favourable_conditions (array), severity (low/moderate/high/unknown), certainty (possible/uncertain/healthy/unknown). Keep the canonical crop_name, severity, and certainty values in English; write the other descriptive values in ${language}. Severity must be unknown unless clearly supported by the visible area; do not estimate confidence or claim a confirmed diagnosis.`;
  const answer = await groq({
    model: VISION_MODEL,
    messages: [{ role: "user", content: [
      { type: "text", text: prompt },
      { type: "image_url", image_url: { url: dataUrl } }
    ] }],
    response_format: { type: "json_object" },
    temperature: 0.1,
    max_completion_tokens: 700
  });
  const raw = parseJson(answer);
  const crop = CROPS.find(item => item.toLowerCase() === clip(raw.crop_name, 60).toLowerCase()) || "Unknown";
  const certainty = ["possible", "uncertain", "healthy", "unknown"].includes(raw.certainty) ? raw.certainty : "uncertain";
  return {
    crop_name: crop,
    disease_name: clip(raw.disease_name, 120) || "Needs clearer photo",
    category: clip(raw.category, 100) || "Unknown",
    symptoms: list(raw.symptoms),
    possible_causes: list(raw.possible_causes),
    favourable_conditions: list(raw.favourable_conditions),
    severity: ["low", "moderate", "high", "unknown"].includes(raw.severity) ? raw.severity : "unknown",
    certainty,
    confidence_score: null
  };
}

async function recommend(classification, languageCode) {
  const language = LANGUAGES[languageCode] || "English";
  const cautious = classification.certainty !== "possible" || classification.crop_name === "Unknown";
  const prompt = `You are an agricultural extension writing assistant for Indian farmers. Write in ${language}. Return JSON only with string arrays "treatment" and "prevention" (each 2-5 items). Base suggestions on the supplied visual triage result, not new disease claims. ${cautious ? "The image result is uncertain: do not name a treatment for a disease; recommend a clearer photo and local expert confirmation, plus only general safe crop-care steps." : "Treat the disease name as a possibility only, not a confirmed diagnosis."} Give practical non-chemical integrated management and sensible irrigation/nutrition guidance. Do not invent pesticide names, chemical doses, application intervals, or cure guarantees. For any chemical control question, say to confirm diagnosis and follow a currently registered product label and local KVK/agriculture officer guidance. Keep each item concise.`;
  const answer = await groq({
    model: TEXT_MODEL,
    messages: [
      { role: "system", content: prompt },
      { role: "user", content: JSON.stringify({ crop: classification.crop_name, possible_disease: classification.disease_name, symptoms: classification.symptoms, causes: classification.possible_causes, conditions: classification.favourable_conditions, certainty: classification.certainty }) }
    ],
    response_format: { type: "json_object" },
    temperature: 0.2,
    max_completion_tokens: 500
  });
  const raw = parseJson(answer);
  return { treatment: list(raw.treatment), prevention: list(raw.prevention) };
}

async function analyze(dataUrl, languageCode) {
  const classification = await classifyImage(dataUrl, languageCode);
  const recommendations = await recommend(classification, languageCode);
  return { ...classification, ...recommendations, confidence_score: null };
}

module.exports = { analyze };
