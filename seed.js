
/* Run once: node seed.js  (creates tables + demo data) */
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const mysql = require("mysql2/promise");
require("dotenv").config();

async function run() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    port: process.env.DB_PORT || 3306,
    multipleStatements: true,
  });

  const sql = fs.readFileSync(path.join(__dirname, "database.sql"), "utf8");
  await conn.query(sql);
  console.log("✔ Tables created");

  const db = process.env.DB_NAME || "freshguard";

  // Categories
  await conn.query(`INSERT INTO ${db}.categories (name, slug, description, emoji) VALUES
    ('Buy Crops','crops','Paddy, vegetables, fruits & more','🌾'),
    ('Fertilizers','fertilizers','Organic & chemical fertilizers','🧪'),
    ('Farm Equipment','equipment','Tools, machines & accessories','🚜'),
    ('Rent Equipment','rental','Tractors, harvesters & more','🛠️'),
    ('Agri Essentials','essentials','Seeds, pesticides, irrigation & more','🌱')
  ON DUPLICATE KEY UPDATE description=VALUES(description);`);
  console.log("✔ Categories seeded");

  // Products
  await conn.query(`INSERT INTO ${db}.products
    (category_id, name, description, price, unit, stock, rating, rating_count, emoji, is_rental) VALUES
    (1,'Paddy (Rice)','Premium quality paddy, high yield variety.',2200,'quintal',500,4.8,124,'🌾',0),
    (1,'Tomato','Fresh hybrid tomato seeds/plants, disease resistant.',1800,'quintal',300,4.6,98,'🍅',0),
    (1,'Chilli','G4 chilli, high pungency, great market value.',6000,'quintal',200,4.7,76,'🌶️',0),
    (1,'Sugarcane','CO-86032 sugarcane, high sugar content.',320,'quintal',400,4.7,62,'🎋',0),
    (1,'Cotton','BT cotton, pest resistant certified seeds.',4500,'quintal',150,4.5,88,'☁️',0),
    (2,'Urea Fertilizer','46% nitrogen for rapid vegetative growth.',410,'50 kg bag',800,4.7,210,'🧪',0),
    (2,'DAP','Diammonium phosphate 18-46-0 base fertilizer.',1250,'50 kg bag',600,4.6,178,'🧪',0),
    (2,'Organic Compost','Fully decomposed farmyard compost.',350,'25 kg bag',700,4.8,142,'🍂',0),
    (2,'NPK 19-19-19','Balanced water-soluble fertilizer for all crops.',1600,'50 kg bag',350,4.5,96,'🧪',0),
    (2,'Potash (MOP)','Muriate of potash for grain filling stage.',900,'50 kg bag',420,4.6,133,'🧪',0),
    (3,'Tractor','55 HP 4WD tractor, low fuel consumption.',0,'hour',10,4.7,320,'🚜',0),
    (3,'Rotavator','Heavy duty rotavator, 6 feet working width.',15000,'unit',25,4.5,210,'⚙️',0),
    (3,'Harvester','Multi-crop combine harvester.',850000,'unit',5,4.8,156,'🌾',0),
    (3,'Sprayer','Battery operated knapsack sprayer 16L.',2500,'unit',120,4.8,98,'🧴',0),
    (3,'Power Tiller','8 HP power tiller with trailer option.',65000,'unit',18,4.4,76,'🛞',0),
    (4,'Tractor (Rental)','55 HP tractor with driver, hourly rent.',1200,'hour',8,4.7,320,'🚜',1),
    (4,'Rotavator (Rental)','Rotavator with operator, per day rent.',800,'day',10,4.5,210,'⚙️',1),
    (4,'Harvester (Rental)','Combine harvester, per day rent.',2500,'day',4,4.8,156,'🌾',1),
    (4,'Sprayer (Rental)','Knapsack sprayer, per day rent.',600,'day',30,4.8,98,'🧴',1),
    (4,'Power Tiller (Rental)','Power tiller, per day rent.',700,'day',6,4.4,76,'🛞',1),
    (5,'Hybrid Tomato Seeds','High germination, wilt resistant.',650,'1 kg pack',900,4.7,245,'🍅',0),
    (5,'Paddy Seeds','Certified seeds 98% germination.',1100,'10 kg',750,4.8,311,'🌾',0),
    (5,'Neem Pesticide','Organic neem oil concentrate.',450,'1 L',600,4.6,187,'🌿',0),
    (5,'Drip Irrigation Kit','500 sqm complete drip kit.',3200,'kit',200,4.5,142,'💧',0)
  ;`);
  console.log("✔ Products seeded");

  // Market prices
  await conn.query(`INSERT INTO ${db}.market_prices (crop, market, price, change_pct) VALUES
    ('Paddy (Rice)','Tirunelveli',2200,1.2),
    ('Tomato','Madurai',1800,-2.4),
    ('Chilli','Theni',6000,3.8),
    ('Sugarcane','Tirunelveli',320,0.5),
    ('Cotton','Coimbatore',4500,-1.1),
    ('Banana','Tiruchi',1400,2.0),
    ('Groundnut','Virudhunagar',5300,0.8)
  ;`);
  console.log("✔ Market prices seeded");

  // Demo users
  const hash = await bcrypt.hash("password123", 10);
  await conn.query(
    `INSERT INTO ${db}.users (name, email, password, role, location) VALUES
     ('Ramesh Kumar','ramesh@farm.com',?,'farmer','Tirunelveli, TN'),
     ('Admin','admin@freshguard.com',?,'admin','Tirunelveli, TN')
     ON DUPLICATE KEY UPDATE email=email;`,
    [hash, hash]
  );
  console.log("✔ Demo users created (ramesh@farm.com / password123, admin@freshguard.com / password123)");

  await conn.end();
}

run().catch((e) => { console.error(e); process.exit(1); });
