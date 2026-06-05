import { checkIslandBuffet, checkInmitTeppanyaki } from './bookingMonitor.js';
import dotenv from 'dotenv';
dotenv.config();

async function run() {
  console.log("=== Testing checkIslandBuffet ===");
  try {
    const res = await checkIslandBuffet();
    console.log(`Island Buffet returned ${res.length} items.`);
    if (res.length > 0) {
      console.log("Sample:", res[0]);
    }
  } catch (err) {
    console.error("Island Buffet Error:", err);
  }

  console.log("\n=== Testing checkInmitTeppanyaki ===");
  try {
    const res = await checkInmitTeppanyaki();
    console.log(`Inmit Teppanyaki returned ${res.length} items.`);
    if (res.length > 0) {
      console.log("Sample:", res[0]);
    }
  } catch (err) {
    console.error("Inmit Teppanyaki Error:", err);
  }
}

run();
