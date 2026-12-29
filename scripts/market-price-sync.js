require("dotenv").config();
const db = require("../config/db");
const { refreshOfficialMarketPrices } = require("../services/market-data-service");

(async () => {
  try {
    const result = await refreshOfficialMarketPrices();
    console.log(JSON.stringify(result));
    if (!result.success) process.exitCode = 1;
  } catch (error) {
    console.error("Market sync job failed:", error.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();
