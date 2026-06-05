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
      console.log("Raw JSON:", JSON.stringify(data).substring(0, 3000));
    }
  });

  const companyId = "-M7q3CM0PAKAdJnHqyPe:inline-live-1";
  const branchId = "-NMxqI9HUfOxQ2qjb0iZ"; // 元化店
  const url = `https://inline.app/booking/${companyId}/${branchId}?groupSize=2`;
  
  await page.goto(url, { waitUntil: 'load', timeout: 15000 });
  await page.waitForTimeout(5000);
  await browser.close();
}

run();
