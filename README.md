
# FreshGuard AI — Farm E-commerce (Express + EJS + MySQL)

A farm marketplace like the dashboard design: buy crops & fertilizers, rent equipment, cart, checkout, orders, market prices.

## Setup

```bash
# 1. Create DB + tables + demo data
cp .env.example .env        # fill in your MySQL password
npm install
npm run seed                # creates tables + demo products/users/market prices

# 2. Run
npm start                   # http://localhost:3000
```

## Demo logins
| Role   | Email                | Password      |
|--------|----------------------|---------------|
| Farmer | ramesh@farm.com      | password123   |
| Admin  | admin@freshguard.com | password123   |

## Structure
```
app.js              entry point
config/db.js        mysql2 pool
middleware/auth.js  session guard + cart badge
routes/             index, auth, products, cart, orders, market
views/              EJS (layout + pages + partials)
public/             css, js
seed.js             create tables + demo data
database.sql        schema
```

## Features
- Register / login (bcrypt hashed passwords, sessions)
- Category browsing (crops, fertilizers, equipment, rental, essentials) + search
- Product detail with quantity
- Cart (add / update qty / remove) with live badge
- Checkout → order placed inside a MySQL transaction (stock decremented)
- My Orders + order success page
- Market prices table
- Responsive green dashboard theme matching the design

## AI Assistant (right-side chat panel)
- Add your key to `.env`: `AI_API_KEY`, `AI_MODEL`, optional `AI_API_BASE` for any OpenAI-compatible API (Groq, OpenRouter, Ollama).
- Click the floating \U0001f916 button (bottom-right) to open the panel.
- Backend endpoint: `POST /ai/chat` (key stays server-side).
