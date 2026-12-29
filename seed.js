/* Seed FarmX catalogue and sample market data.
   Run with: npm run seed
   Existing user accounts and orders are never modified. */
require("dotenv").config();
const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    ca: fs.readFileSync(path.join(__dirname, "certs", "prod-ca-2021.crt"), "utf8"),
    rejectUnauthorized: true
  },
  max: 2
});

const categories = [
  ["Buy Crops", "crops", "Paddy, vegetables, fruits & more", "🌾"],
  ["Fertilizers", "fertilizers", "Organic & chemical fertilizers", "🧪"],
  ["Farm Equipment", "equipment", "Tools, machines & accessories", "🚜"],
  ["Rent Equipment", "rental", "Tractors, harvesters & more", "🛠️"],
  ["Agri Essentials", "essentials", "Seeds, pesticides, irrigation & more", "🌱"]
];

const products = [
  ["crops","Paddy (Rice)","Premium quality paddy, high yield variety.",2200,"quintal",500,4.8,124,"🌾",false],
  ["crops","Tomato","Fresh hybrid tomato seeds/plants, disease resistant.",1800,"quintal",300,4.6,98,"🍅",false],
  ["crops","Chilli","G4 chilli, high pungency, great market value.",6000,"quintal",200,4.7,76,"🌶️",false],
  ["crops","Sugarcane","CO-86032 sugarcane, high sugar content.",320,"quintal",400,4.7,62,"🎋",false],
  ["crops","Cotton","BT cotton, pest resistant certified seeds.",4500,"quintal",150,4.5,88,"☁️",false],
  ["fertilizers","Urea Fertilizer","46% nitrogen for rapid vegetative growth.",410,"50 kg bag",800,4.7,210,"🧪",false],
  ["fertilizers","DAP","Diammonium phosphate 18-46-0 base fertilizer.",1250,"50 kg bag",600,4.6,178,"🧪",false],
  ["fertilizers","Organic Compost","Fully decomposed farmyard compost.",350,"25 kg bag",700,4.8,142,"🍂",false],
  ["fertilizers","NPK 19-19-19","Balanced water-soluble fertilizer for all crops.",1600,"50 kg bag",350,4.5,96,"🧪",false],
  ["fertilizers","Potash (MOP)","Muriate of potash for grain filling stage.",900,"50 kg bag",420,4.6,133,"🧪",false],
  ["equipment","Tractor","55 HP 4WD tractor, low fuel consumption.",0,"hour",10,4.7,320,"🚜",false],
  ["equipment","Rotavator","Heavy duty rotavator, 6 feet working width.",15000,"unit",25,4.5,210,"⚙️",false],
  ["equipment","Harvester","Multi-crop combine harvester.",850000,"unit",5,4.8,156,"🌾",false],
  ["equipment","Sprayer","Battery operated knapsack sprayer 16L.",2500,"unit",120,4.8,98,"🧴",false],
  ["equipment","Power Tiller","8 HP power tiller with trailer option.",65000,"unit",18,4.4,76,"🛞",false],
  ["rental","Tractor (Rental)","55 HP tractor with driver, hourly rent.",1200,"hour",8,4.7,320,"🚜",true],
  ["rental","Rotavator (Rental)","Rotavator with operator, per day rent.",800,"day",10,4.5,210,"⚙️",true],
  ["rental","Harvester (Rental)","Combine harvester, per day rent.",2500,"day",4,4.8,156,"🌾",true],
  ["rental","Sprayer (Rental)","Knapsack sprayer, per day rent.",600,"day",30,4.8,98,"🧴",true],
  ["rental","Power Tiller (Rental)","Power tiller, per day rent.",700,"day",6,4.4,76,"🛞",true],
  ["essentials","Hybrid Tomato Seeds","High germination, wilt resistant.",650,"1 kg pack",900,4.7,245,"🍅",false],
  ["essentials","Paddy Seeds","Certified seeds 98% germination.",1100,"10 kg",750,4.8,311,"🌾",false],
  ["essentials","Neem Pesticide","Organic neem oil concentrate.",450,"1 L",600,4.6,187,"🌿",false],
  ["essentials","Drip Irrigation Kit","500 sqm complete drip kit.",3200,"kit",200,4.5,142,"💧",false]
];

const marketPrices = [
  ["Paddy (Rice)","Tirunelveli",2200,1.2],
  ["Tomato","Madurai",1800,-2.4],
  ["Chilli","Theni",6000,3.8],
  ["Sugarcane","Tirunelveli",320,0.5],
  ["Cotton","Coimbatore",4500,-1.1],
  ["Banana","Tiruchi",1400,2.0],
  ["Groundnut","Virudhunagar",5300,0.8]
];

async function run() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    for (const [name, slug, description, emoji] of categories) {
      await client.query(
        `INSERT INTO public.categories (name, slug, description, emoji)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (slug) DO UPDATE
         SET name=EXCLUDED.name, description=EXCLUDED.description, emoji=EXCLUDED.emoji`,
        [name, slug, description, emoji]
      );
    }

    for (const p of products) {
      const [slug,name,description,price,unit,stock,rating,ratingCount,emoji,isRental] = p;
      await client.query(
        `INSERT INTO public.products
          (category_id,name,description,price,unit,stock,rating,rating_count,emoji,is_rental)
         SELECT id,$2,$3,$4,$5,$6,$7,$8,$9,$10
         FROM public.categories WHERE slug=$1
         ON CONFLICT (category_id,name) DO UPDATE SET
          description=EXCLUDED.description, price=EXCLUDED.price, unit=EXCLUDED.unit,
          stock=EXCLUDED.stock, rating=EXCLUDED.rating, rating_count=EXCLUDED.rating_count,
          emoji=EXCLUDED.emoji, is_rental=EXCLUDED.is_rental`,
        [slug,name,description,price,unit,stock,rating,ratingCount,emoji,isRental]
      );
    }

    for (const [crop,market,price,changePct] of marketPrices) {
      await client.query(
        `INSERT INTO public.market_prices (crop,market,price,change_pct)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (crop,market) DO UPDATE
         SET price=EXCLUDED.price, change_pct=EXCLUDED.change_pct, updated_at=NOW()`,
        [crop,market,price,changePct]
      );
    }

    await client.query("COMMIT");
    console.log("FarmX categories, products and sample market prices seeded.");
    console.log("No demo accounts or passwords were created.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch(async (error) => {
  console.error("[Seed] Failed:", error.message);
  await pool.end();
  process.exitCode = 1;
});
