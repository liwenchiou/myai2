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
      console.log("Root keys:", Object.keys(data));
      if (data.default) {
        console.log("Default keys:", Object.keys(data.default).slice(0, 5));
        const sampleDay = Object.keys(data.default)[0];
        console.log(`Sample day (${sampleDay}) details:`, JSON.stringify(data.default[sampleDay]));
      }
      // Check if there are other top level keys like waitlist or anything else
      for (const key of Object.keys(data)) {
        if (key !== 'default') {
          console.log(`Other key '${key}':`, JSON.stringify(data[key]).substring(0, 500));
        }
      }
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
