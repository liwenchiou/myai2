import { chromium } from 'playwright';

async function run() {
  const browser = await chromium.launch({ headless: false, channel: "chrome" });
  const context = await browser.newContext({ locale: "zh-TW", timezoneId: "Asia/Taipei" });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  const page = await context.newPage();
  
  page.on('response', async (response) => {
    if (response.url().includes('booking-capacitiesV3') && response.status() === 200) {
      console.log("Found capacities response!");
      const data = await response.json();
      const sampleDays = Object.keys(data.default).slice(0, 10);
      sampleDays.forEach(day => {
        console.log(`${day}:`, JSON.stringify(data.default[day]));
      });
    }
  });

  const companyId = "-NeqTSgDQOAYi30lg4a7:inline-live-3";
  const branchId = "-OfXjSw3386qiY1yTpOZ"; // 桃園台茂店
  const url = `https://inline.app/booking/${companyId}/${branchId}?groupSize=6`;
  
  await page.goto(url, { waitUntil: 'load', timeout: 15000 });
  await page.waitForTimeout(5000);
  await browser.close();
}

run();
