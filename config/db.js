require("dotenv").config();
const { Pool } = require("pg");
const fs = require("fs");
const path = require("path");

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required. Set the Supabase PostgreSQL connection string.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    ca: fs.readFileSync(path.join(__dirname, "..", "certs", "prod-ca-2021.crt"), "utf8"),
    rejectUnauthorized: true
  },
  max: Number(process.env.DB_POOL_MAX || 5),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on("error", (error) => {
  console.error("[PostgreSQL] Idle client error:", error.message);
});

function toPostgres(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function runQuery(client, sql, params = []) {
  const isInsert = /^\s*INSERT\s+INTO\b/i.test(sql);
  let statement = toPostgres(sql);
  if (isInsert && !/\bRETURNING\b/i.test(statement)) statement += " RETURNING id";
  const result = await client.query(statement, params);
  if (isInsert) return [{ insertId: result.rows[0]?.id ?? null, affectedRows: result.rowCount }];
  result.rows.affectedRows = result.rowCount;
  return [result.rows];
}

module.exports = {
  pool,
  query(sql, params = []) {
    return runQuery(pool, sql, params);
  },
  async getConnection() {
    const client = await pool.connect();
    return {
      query(sql, params = []) { return runQuery(client, sql, params); },
      beginTransaction() { return client.query("BEGIN"); },
      commit() { return client.query("COMMIT"); },
      rollback() { return client.query("ROLLBACK"); },
      release() { client.release(); }
    };
  },
  end() { return pool.end(); }
};
