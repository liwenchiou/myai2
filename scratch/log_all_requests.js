import { chromium } from 'playwright';

async function run() {
  const browser = await chromium.launch({ headless: false, channel: "chrome" });
  const context = await browser.newContext({ locale: "zh-TW", timezoneId: "Asia/Taipei" });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  const page = await context.newPage();
  
  page.on('request', request => {
    if (request.url().includes('inline.app/api') || request.url().includes('booking')) {
      console.log(`>> Request: [${request.method()}] ${request.url()}`);
    }
  });

  page.on('response', async response => {
    if (response.url().includes('inline.app/api') || response.url().includes('booking')) {
      console.log(`<< Response: ${response.status()} - ${response.url()}`);
      try {
        const text = await response.text();
        if (text.substring(0, 1) === '{' || text.substring(0, 1) === '[') {
          console.log("JSON Body Sample:", text.substring(0, 500));
        }
      } catch (e) {}
    }
  });

  const companyId = "-M7q3CM0PAKAdJnHqyPe:inline-live-1";
  const branchId = "-NMxqI9HUfOxQ2qjb0iZ"; // 元化店
  const url = `https://inline.app/booking/${companyId}/${branchId}?groupSize=2`;
  
  await page.goto(url, { waitUntil: 'load', timeout: 15000 });
  
  // Wait 10 seconds for the user to manually click any date if they want, or just wait to see the initial requests
  await page.waitForTimeout(10000);
  await browser.close();
}

run();
