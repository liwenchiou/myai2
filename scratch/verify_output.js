import { checkInmitTeppanyaki } from '../bookingMonitor.js';
import dotenv from 'dotenv';
dotenv.config();

async function run() {
  const res = await checkInmitTeppanyaki();
  console.log("Filtered results count:", res.length);
  res.slice(0, 10).forEach(item => {
    console.log(`Date: ${item.date} (${item.branchName}) -> Times:`, item.times);
  });
}

run();
