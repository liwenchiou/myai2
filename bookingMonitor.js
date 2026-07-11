import axios from 'axios';
import https from 'https';
import { chromium } from 'playwright';

// Playwright 實體 Chrome 直連免登入 WAF 繞過擷取函數
async function fetchCapacitiesViaPlaywright(companyId, branchId, groupSize = "2") {
  const launchOptions = {
    headless: true,
    args: [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox',
      '--disable-setuid-sandbox'
    ]
  };
  if (process.env.PLAYWRIGHT_CHANNEL) {
    launchOptions.channel = process.env.PLAYWRIGHT_CHANNEL;
  }
  const browser = await chromium.launch(launchOptions);
  
  const context = await browser.newContext({
    locale: "zh-TW",
    timezoneId: "Asia/Taipei",
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 800 }
  });
  
  // 注入隱身腳本，移除 automation 標記以完美偽裝為一般使用者瀏覽器
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', {
      get: () => undefined
    });
  });
  
  const page = await context.newPage();
  let capacities = {};

  try {
    const apiResponsePromise = page.waitForResponse(
      response => response.url().includes('booking-capacitiesV3') && response.status() === 200,
      { timeout: 15000 }
    ).catch(() => null);

    const targetUrl = `https://inline.app/booking/${companyId}/${branchId}?groupSize=${groupSize}`;
    await page.goto(targetUrl, {
      waitUntil: "load",
      timeout: 15000,
    }).catch(() => null);

    // 立即偵測是否被 WAF 阻擋並導向人機驗證頁面，若是則秒級退場避免瀏覽器卡死在桌面
    const title = await page.title().catch(() => "");
    if (
      title.includes("Access to this page") || 
      title.includes("Access denied") || 
      title.includes("verify you are a human") ||
      title.includes("Just a moment")
    ) {
      console.warn(`[Playwright] 偵測到 WAF 阻擋驗證頁面 (${title})，立即關閉並跳過。`);
      throw new Error("WAF Captcha Blocked");
    }

    const response = await apiResponsePromise;
    if (response) {
      const data = await response.json();
      capacities = data.default || {};
    }
  } catch (err) {
    console.error(`[Playwright] 擷取 ${branchId} 出錯:`, err.message);
  } finally {
    try {
      // 嘗試優雅關閉瀏覽器，設定 5 秒超時防止被 WAF 阻擋頁面的事件監聽卡死
      await Promise.race([
        browser.close(),
        new Promise(resolve => setTimeout(resolve, 5000))
      ]);
    } catch (e) {
      // 忽略
    }
    // 強制關閉殘留的瀏覽器 ChildProcess
    try {
      if (browser.process() && !browser.process().killed) {
        browser.process().kill('SIGKILL');
      }
    } catch (e) {
      // 忽略
    }
  }
  return capacities;
}


const httpsAgent = new https.Agent({
  ciphers: [
    "TLS_AES_128_GCM_SHA256",
    "TLS_AES_256_GCM_SHA384",
    "TLS_CHACHA20_POLY1305_SHA256",
    "ECDHE-ECDSA-AES128-GCM-SHA256",
    "ECDHE-RSA-AES128-GCM-SHA256",
    "ECDHE-ECDSA-AES256-GCM-SHA384",
    "ECDHE-RSA-AES256-GCM-SHA384",
    "ECDHE-ECDSA-CHACHA20-POLY1305",
    "ECDHE-RSA-CHACHA20-POLY1305",
  ].join(":"),
  minVersion: "TLSv1.2",
  maxVersion: "TLSv1.3",
  keepAlive: true,
});

const BUSINESS_ID = "-NeqTSgDQOAYi30lg4a7:inline-live-3";
const BRANCH_ID = "-OfXjSw3386qiY1yTpOZ"; // 桃園台茂店
const EZTABLE_ID = 17778;

function formatDateInTaipei(date) {
  const formatter = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find(p => p.type === 'year').value;
  const month = parts.find(p => p.type === 'month').value;
  const day = parts.find(p => p.type === 'day').value;
  return `${year}-${month}-${day}`;
}

function getTaipeiTodayStart() {
  const todayStr = formatDateInTaipei(new Date());
  return new Date(`${todayStr}T00:00:00+08:00`);
}

// 判斷是否為目標日期 (每週五)
function isTargetDay(dateStr) {
  const date = new Date(dateStr + 'T00:00:00+08:00');
  const dayName = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    weekday: 'short'
  }).format(date);
  return dayName === 'Fri';
}

// 篩選中午時段 (11:00 ~ 14:30)
function isLunchTime(timeStr) {
  const hour = parseInt(timeStr.split(':')[0], 10);
  return hour >= 11 && hour <= 14;
}

// EZTABLE 查詢函數
async function checkEztable() {
  const pid = process.pid;
  const EZTABLE_BOOKING_LINK = `https://tw.eztable.com/restaurant/${EZTABLE_ID}`;
  const url = `https://api-evo.eztable.com/v3/hotpot/quota?restaurant_id=${EZTABLE_ID}&people=6`;
  const headers = {
    "x-source": "WebDesktop",
    "x-source-client": "Web",
    "x-source-platform": "Web",
    "x-source-clientversion": "1.0.0",
    new_format: "new_format",
    locale: "zh_TW",
    origin: "https://tw.eztable.com",
    referer: "https://tw.eztable.com/",
  };

  try {
    const response = await axios.get(url, { headers, timeout: 10000 });
    const months = response.data.months || {};
    const results = [];

    Object.keys(months).forEach((monthKey) => {
      const availableDates = months[monthKey].available_dates || [];
      availableDates.forEach((day) => {
        const dateStr = `${monthKey}-${day.toString().padStart(2, "0")}`;
        if (isTargetDay(dateStr)) {
          results.push({
            date: dateStr,
            source: "EZTABLE",
            hasSeats: true,
            times: ["(請點連結至 EZTABLE 確認中午時段並預訂)"],
            link: EZTABLE_BOOKING_LINK,
          });
        }
      });
    });
    console.log(`[PID:${pid}] EZTABLE 查詢成功，找到 ${results.length} 個週五有開放訂位。`);
    return results;
  } catch (error) {
    console.error(`[PID:${pid}] EZTABLE 查詢失敗:`, error.message);
    return [];
  }
}

// 主島語訂位查詢函數
async function checkIslandBuffet() {
  const pid = process.pid;
  console.log(`[PID:${pid}] 開始查詢島語桃園台茂店 (每週五中午時段/6人/多平台掃描)...`);

  const resultsMap = {}; // 用日期當 key 來去重

  // 1. 嘗試查詢 inline.app (優先使用 Playwright 直連)
  let capacities = {};
  let successDirect = false;
  let usedSource = "inline";

  try {
    console.log(`[PID:${pid}] [島語] 嘗試使用 Playwright 擷取 inline.app API...`);
    capacities = await fetchCapacitiesViaPlaywright(BUSINESS_ID, BRANCH_ID, "6");
    if (Object.keys(capacities).length > 0) {
      successDirect = true;
      usedSource = "inline (Playwright)";
      console.log(`[PID:${pid}] [島語] Playwright 查詢成功，取得 ${Object.keys(capacities).length} 日期之資料。`);
    }
  } catch (error) {
    console.warn(`[PID:${pid}] [島語] Playwright 查詢失敗 (${error.message})，嘗試使用 Google Apps Script 代理...`);
  }

  // 如果 Playwright 直連未成功取得資料，且有設定代理，則使用代理
  if (!successDirect && process.env.BOOKING_PROXY_URL) {
    try {
      const url = `${process.env.BOOKING_PROXY_URL}?companyId=${encodeURIComponent(BUSINESS_ID)}&branchId=${BRANCH_ID}`;
      const response = await axios.get(url, { timeout: 15000 });
      capacities = response.data.default || {};
      usedSource = "inline (Proxy)";
      console.log(`[PID:${pid}] [島語] 代理查詢成功，取得 ${Object.keys(capacities).length} 日期之資料。`);
    } catch (proxyError) {
      console.error(`[PID:${pid}] [島語] 代理查詢亦出錯:`, proxyError.message);
    }
  }

  // 解析資料
  const today = getTaipeiTodayStart();
  const formatter = new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit'
  });
  const parts = formatter.formatToParts(new Date());
  const year = parseInt(parts.find(p => p.type === 'year').value, 10);
  const month = parseInt(parts.find(p => p.type === 'month').value, 10);
  
  let targetYear = year;
  let targetMonth = month + 3;
  if (targetMonth > 12) {
    targetMonth -= 12;
    targetYear += 1;
  }
  const nextMonthFirstDay = new Date(`${targetYear}-${String(targetMonth).padStart(2, '0')}-01T00:00:00+08:00`);
  const endAt = new Date(nextMonthFirstDay.getTime() - 1);
  
  let current = new Date(today);

  while (current <= endAt) {
    const dateStr = formatDateInTaipei(current);
    if (isTargetDay(dateStr)) {
      const info = capacities[dateStr];
      let times = [];
      let hasSeats = false;

      if (info && info.status !== "full" && info.status !== "closed" && info.times) {
        // 篩選出中午時段且真正有位子的訂位 (排除代表候補的虛擬桌型 ID 1)
        times = Object.keys(info.times)
          .filter((t) => {
            const caps = info.times[t];
            return Array.isArray(caps) && caps.filter(id => id !== 1).length > 0;
          })
          .map((t) => t.substring(0, 5))
          .filter(isLunchTime);
        
        if (times.length > 0) {
          hasSeats = true;
        }
      }

      resultsMap[dateStr] = {
        date: dateStr,
        hasSeats: hasSeats,
        source: usedSource,
        times: times,
      };
    }
    current = new Date(current.getTime() + 24 * 60 * 60 * 1000);
  }

  // 2. 嘗試查詢 EZTABLE
  // [2026-06-05 修正] 由於 EZTABLE 近期疑似有 Bug (前端網頁僅能選擇 1 人，但 API quota 卻會誤報 6 人有位子)，
  // 為了避免產生「假希望」的錯誤通知，暫時停用 EZTABLE 的資料來源，全權依賴 inline.app。
  /*
  const ezResults = await checkEztable();
  ezResults.forEach((res) => {
    // 如果 inline 沒查到或者沒位子，但 EZTABLE 有位子，則更新
    if (
      !resultsMap[res.date] ||
      (!resultsMap[res.date].hasSeats && res.hasSeats)
    ) {
      resultsMap[res.date] = res;
    }
  });
  */

  // 如果 inline 完全被擋住且查不到任何日期，且無代理，至少回報一個 403 讓 UI 顯示
  if (Object.keys(resultsMap).length === 0 && !process.env.BOOKING_PROXY_URL) {
    return [
      {
        error: "403",
        message:
          "inline 暫時被擋，且 EZTABLE 目前亦無符合條件的空位。可點此手動巡視：\nhttps://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3/-OfXjSw3386qiY1yTpOZ",
      },
    ];
  }

  return Object.values(resultsMap).sort((a, b) => a.date.localeCompare(b.date));
}

// 隱覓鐵板燒 (更新為最新的 inline-live-1 品牌 ID 及正確的分店 ID)
const INMIT_COMPANY_ID = "-M7q3CM0PAKAdJnHqyPe:inline-live-1";
const INMIT_BRANCHES = [
  { id: "-M7q3CQ84DLcq93tijAx", name: "中壢慈惠店" },
  { id: "-NMxqI9HUfOxQ2qjb0iZ", name: "中壢元化店" }
];

// 隱覓鐵板燒查詢函數 (全天候 / 2人)
async function checkInmitTeppanyaki() {
  const pid = process.pid;
  console.log(`[PID:${pid}] 開始查詢隱覓鐵板燒 (兩家分店/全天時段/2人/多平台掃描)...`);

  const results = [];
  const proxyUrl = process.env.BOOKING_PROXY_URL;

  const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  for (const branch of INMIT_BRANCHES) {
    // 兩家分店之間加入 10 秒延遲，模擬真人瀏覽防範 PerimeterX 防火牆頻率阻擋
    if (INMIT_BRANCHES.indexOf(branch) > 0) {
      console.log(`[PID:${pid}] [隱覓] 為避開防禦頻率偵測，延遲 10 秒後再查詢下一家分店...`);
      await sleep(10000);
    }

    let capacities = {};
    let success = false;
    let usedSource = "inline (Playwright)";

    try {
      console.log(`[PID:${pid}] [隱覓 - ${branch.name}] 嘗試使用 Playwright 擷取 API...`);
      capacities = await fetchCapacitiesViaPlaywright(INMIT_COMPANY_ID, branch.id, "2");
      if (Object.keys(capacities).length > 0) {
        success = true;
        console.log(`[PID:${pid}] [隱覓 - ${branch.name}] Playwright 查詢成功`);
      }
    } catch (err) {
      console.warn(`[PID:${pid}] [隱覓 - ${branch.name}] Playwright 查詢失敗:`, err.message);
    }

    // 如果直接連線均未成功取得有效資料，且有設定代理，嘗試代理作為備援
    if (!success && proxyUrl) {
      try {
        const url = `${proxyUrl}?companyId=${encodeURIComponent(INMIT_COMPANY_ID)}&branchId=${branch.id}`;
        const response = await axios.get(url, { timeout: 15000 });
        if (response.data && response.data.default) {
          capacities = response.data.default;
          success = true;
          usedSource = "inline (Proxy)";
          console.log(`[PID:${pid}] [隱覓 - ${branch.name}] 代理查詢成功`);
        }
      } catch (proxyError) {
        // 忽略代理錯誤，繼續執行
      }
    }

    // 解析資料
    const today = getTaipeiTodayStart();
    const formatter = new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit'
    });
    const parts = formatter.formatToParts(new Date());
    const year = parseInt(parts.find(p => p.type === 'year').value, 10);
    const month = parseInt(parts.find(p => p.type === 'month').value, 10);
    
    let targetYear = year;
    let targetMonth = month + 3;
    if (targetMonth > 12) {
      targetMonth -= 12;
      targetYear += 1;
    }
    const nextMonthFirstDay = new Date(`${targetYear}-${String(targetMonth).padStart(2, '0')}-01T00:00:00+08:00`);
    const endAt = new Date(nextMonthFirstDay.getTime() - 1);
    
    let current = new Date(today);

    while (current <= endAt) {
      const dateStr = formatDateInTaipei(current);
      const info = capacities[dateStr];
      let times = [];
      let hasSeats = false;

      if (info && info.status !== "full" && info.status !== "closed" && info.times) {
        // 篩選出真正有空位且非候補的時間點 (排除代表候補的虛擬桌型 ID 1)
        times = Object.keys(info.times)
          .filter((t) => {
            const caps = info.times[t];
            return Array.isArray(caps) && caps.filter(id => id !== 1).length > 0;
          })
          .map((t) => t.substring(0, 5));
        if (times.length > 0) {
          hasSeats = true;
        }
      }

      if (hasSeats) {
        results.push({
          date: dateStr,
          branchName: branch.name,
          hasSeats: true,
          times: times,
          source: usedSource,
          link: `https://inline.app/booking/${INMIT_COMPANY_ID}/${branch.id}?groupSize=2`
        });
      }
      current = new Date(current.getTime() + 24 * 60 * 60 * 1000);
    }
  }

  return results.sort((a, b) => a.date.localeCompare(b.date));
}

export { checkIslandBuffet, checkInmitTeppanyaki };
