# FarmX

Farmer-focused agriculture marketplace and information website built with Node.js, Express, EJS and Supabase PostgreSQL.

## Stack
- Node.js + Express + EJS
- Supabase PostgreSQL (server-side `pg` driver)
- Express sessions and bcrypt password hashing
- ACROP market-price collection and optional Groq AI market insight

## Run locally
1. Install Node.js 22 or later.
2. Copy `.env.example` to `.env`.
3. Set `DATABASE_URL` to the Supabase PostgreSQL **Session pooler** connection string (IPv4-compatible).
4. Set a long random `SESSION_SECRET`.
5. Run `npm install`.
6. Run `npm run seed` to insert the catalogue and sample market prices.
7. Run `npm start` and open `http://localhost:3001`.

Never commit `.env`, database passwords, service-role keys, or AI API keys.

## Supabase database
The production schema is managed by the SQL migration under `supabase/migrations/`. Tables have Row Level Security enabled and are accessed by the Express server using the server-only PostgreSQL connection string. Do not put the database password or Supabase service-role key in browser JavaScript.

## Deploy on Render
This repository includes `render.yaml`. Connect the GitHub repository to Render and create the web service from the Blueprint. Add the private `DATABASE_URL` value from Supabase Connect → Session pooler. Render generates `SESSION_SECRET`; add optional `GROQ_API_KEY` and `REFRESH_KEY` only if you use those features. The service uses `/health` as its health check.

## Notes
- The seed script is repeatable and does not create demo users or passwords.
- Market data shown in the database seed is sample data; scheduled ACROP refresh updates the configured Tiruvallur market.
