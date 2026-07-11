import dotenv from 'dotenv';
import { Client, GatewayIntentBits } from 'discord.js';
import { GoogleGenAI } from '@google/genai';
import { google } from 'googleapis';
import fs from 'fs';
import cron from 'node-cron';
import ical from 'node-ical';
import http from 'http';
import { checkIslandBuffet } from './bookingMonitor.js';

// 載入環境變數
dotenv.config();

// 驗證必要的環境變數
const requiredEnv = [
  'DISCORD_TOKEN',
  'MY_DISCORD_ID',
  'TODO_CHANNEL_ID',
  'CALENDAR_CHANNEL_ID',
  'GEMINI_API_KEY',
  'SPREADSHEET_ID'
];

const missing = requiredEnv.filter(key => !process.env[key]);
if (missing.length > 0) {
  console.error(`x1b[31m[錯誤] 缺少必要的環境變數：${missing.join(', ')}x1b[0m`);
  console.error('請複製 .env.example 並重新命名為 .env，然後填入完整欄位後再次啟動！');
  process.exit(1);
}

// 驗證 Google GCP 金鑰檔案是否存在
const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || './google-credentials.json';
if (!fs.existsSync(credentialsPath) && process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
}
if (!fs.existsSync(credentialsPath)) {
  console.error(`x1b[33m[警告] 找不到服務帳戶憑證檔案：${credentialsPath}x1b[0m`);
  console.error('請將 Google Cloud Console 下載的 JSON 金鑰檔案放到專案目錄，並命名為 google-credentials.json');
}

// 初始化 Google APIs 授權 (優先使用環境變數 JSON，其次使用本地金鑰檔，最後自動使用 GCP 預設憑證)
const authOptions = {
  scopes: [
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/calendar'
  ],
};
if (process.env.GOOGLE_CREDENTIALS_JSON) {
  try {
    authOptions.credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS_JSON);
    console.log(`\x1b[32m[認證] 成功載入環境變數 GOOGLE_CREDENTIALS_JSON 憑證\x1b[0m`);
  } catch (error) {
    console.error(`\x1b[31m[認證錯誤] 解析 GOOGLE_CREDENTIALS_JSON 環境變數失敗：${error.message}\x1b[0m`);
  }
} else if (fs.existsSync(credentialsPath)) {
  authOptions.keyFile = credentialsPath;
} else {
  console.warn(`\x1b[33m[認證] 找不到本地金鑰檔，將使用 GCP 服務預設憑證 (Application Default Credentials)\x1b[0m`);
}
const googleAuth = new google.auth.GoogleAuth(authOptions);

const sheets = google.sheets({ version: 'v4', auth: googleAuth });
const calendar = google.calendar({ version: 'v3', auth: googleAuth });
const SPREADSHEET_ID = process.env.SPREADSHEET_ID;

// ==========================================
// 時區與時間處理輔助函數 (統一以 Asia/Taipei 為準)
// ==========================================

/**
 * 將時間字串解析為 Asia/Taipei 時區的 Date 物件，避免伺服器時區干擾
 */
function parseTaipeiDateTime(dtStr) {
  if (!dtStr) return new Date();
  if (dtStr.includes('T')) {
    const timePart = dtStr.split('T')[1];
    if (!timePart.includes('+') && !timePart.includes('-') && !timePart.endsWith('Z')) {
      return new Date(dtStr + '+08:00');
    }
  } else {
    if (!dtStr.includes('+') && !dtStr.endsWith('Z')) {
      return new Date(dtStr + 'T00:00:00+08:00');
    }
  }
  return new Date(dtStr);
}

/**
 * 將 Date 物件格式化為 Asia/Taipei 時區的 YYYY-MM-DD
 */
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

/**
 * 取得當前 Asia/Taipei 時區的今日起算時間 (00:00:00)
 */
function getTaipeiTodayStart() {
  const todayStr = formatDateInTaipei(new Date());
  return new Date(`${todayStr}T00:00:00+08:00`);
}

/**
 * 取得 Date 物件在 Asia/Taipei 時區的星期 (0-6，0 代表星期日)
 */
function getTaipeiDayOfWeek(date) {
  const dayName = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    weekday: 'short'
  }).format(date);
  const mapping = { 'Sun': 0, 'Mon': 1, 'Tue': 2, 'Wed': 3, 'Thu': 4, 'Fri': 5, 'Sat': 6 };
  return mapping[dayName];
}

// 初始化 Google Gemini API (使用最新 @google/genai SDK)
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

/**
 * 封裝 Gemini API 呼叫，加入針對 503 (High Demand) 錯誤的自動重試機制
 */
async function generateContentWithRetry(options, retries = 3) {
  const primaryModel = options.model || 'gemini-2.5-flash';
  // 建立備用模型順序列表，避免單一模型發生 503 或額度超限 (429)
  const modelsToTry = [primaryModel];
  const fallbackList = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-3.5-flash'];
  for (const m of fallbackList) {
    if (!modelsToTry.includes(m)) {
      modelsToTry.push(m);
    }
  }

  let lastError = null;

  for (const model of modelsToTry) {
    const currentOptions = { ...options, model };
    for (let i = 0; i < retries; i++) {
      try {
        return await ai.models.generateContent(currentOptions);
      } catch (error) {
        lastError = error;
        const status = error.status || error.code || error.error?.status || error.error?.code;
        const isTransient = status === 503 || 
                            status === 429 ||
                            status === 'UNAVAILABLE' || 
                            status === 'RESOURCE_EXHAUSTED' ||
                            String(error.message).includes('503') || 
                            String(error.message).includes('429') ||
                            String(error.message).includes('high demand') || 
                            String(error.message).includes('quota') ||
                            String(error.message).includes('UNAVAILABLE') ||
                            String(error.message).includes('RESOURCE_EXHAUSTED');
        
        if (isTransient) {
          if (i < retries - 1) {
            const delay = 2000 * (i + 1);
            console.warn(`[API] 遭遇暫時性錯誤 (狀態碼/代碼: ${status || '未知'}, 錯誤訊息: ${error.message})，使用模型: ${model}，等待 ${delay / 1000} 秒後進行第 ${i + 1} 次重試...`);
            await new Promise(resolve => setTimeout(resolve, delay));
          } else {
            console.warn(`[API] 模型 ${model} 已重試 ${retries} 次但仍遭遇暫時性錯誤。`);
          }
        } else {
          // 若為非暫時性錯誤（如 400 格式錯誤或模型不存在/已廢棄的 404），則不重試，直接切換到下一個模型
          console.warn(`[API] 模型 ${model} 遭遇非暫時性錯誤 (${status || error.message})，跳過重試，嘗試下一個備用模型...`);
          break; 
        }
      }
    }
  }

  // 若所有備用模型均宣告失敗，拋出最後一次的錯誤
  throw lastError;
}

// 定義 Gemini 意圖抽取的 JSON Schema (符合 OpenAPI 標準)
const intentSchema = {
  type: 'array',
  description: '請解析使用者的意圖，若一句話包含多個指令（如：完成並新增、修改），請拆分為多個物件放入陣列中。',
  items: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['ADD', 'QUERY', 'COMPLETE', 'DELETE', 'EDIT', 'HELP', 'UNKNOWN'],
        description: '分析使用者的操作意圖。ADD 代表新增待辦；QUERY 代表查詢；COMPLETE 代表完成；DELETE 代表刪除；EDIT 代表修改現有待辦內容；HELP 為尋求指令指南；UNKNOWN 為無法判定。'
      },
      contents: {
        type: 'array',
        items: { type: 'string' },
        description: '待辦事項描述內容。若為 EDIT，第一個元素請放原始目標(或編號如"2")，第二個元素放修改後的新內容。若為多項新增/完成/刪除，可放多個字串。若 action 為 QUERY 或 HELP，可為空陣列。'
      },
      date: {
        type: 'string',
        description: '任務對應的目標執行日期，格式必須為 YYYY-MM-DD。若無則為空字串 ""。'
      }
    },
    required: ['action', 'contents', 'date']
  }
};

// 定義 Gemini 針對行事曆頻道的語意抽離 JSON Schema
const calendarIntentSchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['QUERY', 'ADD'],
      description: '使用者的主要意圖。QUERY 代表查詢行程、日程問答或一般詢問；ADD 代表要求記下或新增一段新的行程。'
    },
    eventDetails: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '行程或活動的標題' },
        description: { type: 'string', description: '行程的詳細說明或備註，若無則為空' },
        location: { type: 'string', description: '行程的執行地點，若無則為空' },
        startDateTime: { type: 'string', description: '行程的開始時間，格式必須為 ISO 標準格式 (YYYY-MM-DDTHH:mm:ss)。如果為全天活動 (isAllDay 為 true)，時間部分請設為 00:00:00。如果不是全天活動，請設定為指定的時間。' },
        endDateTime: { type: 'string', description: '行程的結束時間，格式必須為 ISO 標準格式 (YYYY-MM-DDTHH:mm:ss)。如果為全天活動 (isAllDay 為 true)，日期必須是實際結束日期的「隔天」，且時間部分請設為 00:00:00（例如 6/9~6/10 的跨日全天活動，結束時間應設為 2026-06-11T00:00:00；若是單日活動如 6/9，則結束時間設為 2026-06-10T00:00:00）。如果不是全天活動，請設定為結束時間，若無預設為開始時間加 1 小時。' },
        isAllDay: { type: 'boolean', description: '是否為整天/全天活動。極重要核心規則：如果使用者只說了日期（例如：「6月18日去開會」）或節日（例如：「端午節餐會」）而「沒有明確指定具體的時間點/小時」（如未提到「中午12點」、「下午3點」、「18:00」等），請一律判定為全天活動（isAllDay 為 true）。只有在明確指定具體小時時間時才設為 false。' },
        targetCalendar: { type: 'string', description: '使用者要求加入的目標日曆類型，選值為: "安大", "貝貝", "AI專用" (若無指明，預設為 "AI專用")。' },
        recurrence: {
          type: 'array',
          items: { type: 'string' },
          description: '若為重複性/週期性行程，請提供符合 Google Calendar API 規範的 RFC 5545 RRULE 規則字串陣列。例如：每週四重複直到 2026/08/21 應為 ["RRULE:FREQ=WEEKLY;BYDAY=TH;UNTIL=20260821"]；每週一、三、五重複應為 ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR"]。若非重複性行程，請省略此欄位或設為空陣列。'
        }
      },
      required: ['summary', 'startDateTime', 'endDateTime', 'isAllDay']
    },
    queryRange: {
      type: 'object',
      properties: {
        startDateTime: { type: 'string', description: '當 action 為 QUERY 時，使用者詢問的行程起算時間，格式必須為 ISO 標準格式 (YYYY-MM-DDTHH:mm:ss)。若未指明時間，則預設推算為當天 00:00:00。' },
        endDateTime: { type: 'string', description: '當 action 為 QUERY 時，使用者詢問的行程截止時間，格式必須為 ISO 標準格式 (YYYY-MM-DDTHH:mm:ss)。若指明某一天 (如 6/15)，截止時間為該日 23:59:59；若為問這週、本週剩餘行程，截止時間應預設推算為本週日 (禮拜天) 的 23:59:59。' }
      },
      required: ['startDateTime', 'endDateTime']
    }
  },
  required: ['action']
};

// ==========================================
// Google Sheets 資料庫操作函數
// ==========================================

/**
 * 確保 Google 試算表中有 'To-Dos' 分頁，如果沒有則建立並寫入標頭
 */
async function ensureTodoSheet() {
  try {
    const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
    const sheetNames = meta.data.sheets.map(s => s.properties.title);
    
    if (!sheetNames.includes('To-Dos')) {
      console.log('正在為您在試算表建立 To-Dos 分頁...');
      // 1. 新增 Sheet
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: SPREADSHEET_ID,
        requestBody: {
          requests: [
            {
              addSheet: {
                properties: {
                  title: 'To-Dos'
                }
              }
            }
          ]
        }
      });

      // 2. 寫入標頭列 (Header Row)
      await sheets.spreadsheets.values.append({
        spreadsheetId: SPREADSHEET_ID,
        range: 'To-Dos!A1:G1',
        valueInputOption: 'USER_ENTERED',
        requestBody: {
          values: [
            ['ID', 'User ID', 'Content', 'Target Date', 'Is Done', 'Created At', 'Completed At']
          ]
        }
      });
      console.log('To-Dos 分頁建立並初始化成功！');
    }
  } catch (error) {
    console.error('檢查/建立試算表分頁時發生錯誤:', error.message);
  }
}

/**
 * 獲取 To-Dos 分頁的 sheetId（用於刪除行等進階 batchUpdate 操作）
 */
async function getTodoSheetId() {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const todoSheet = meta.data.sheets.find(s => s.properties.title === 'To-Dos');
  return todoSheet ? todoSheet.properties.sheetId : null;
}

/**
 * 新增一筆待辦事項到試算表
 */
async function appendTodo(userId, content, targetDate) {
  await ensureTodoSheet();
  const timestamp = new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
  const rowData = [
    Date.now().toString(), // ID
    userId,                // User ID
    content,               // Content
    targetDate,            // Target Date
    'FALSE',               // Is Done (在試算表會對應勾選框未勾選)
    timestamp,             // Created At
    ''                     // Completed At
  ];

  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: 'To-Dos!A:G',
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [rowData]
    }
  });
}

/**
 * 查詢指定日期未完成的待辦事項
 */
async function queryTodos(userId, targetDate) {
  await ensureTodoSheet();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: 'To-Dos!A:G'
  });

  const rows = response.data.values || [];
  if (rows.length <= 1) return [];

  // 過濾出符合 userId、日期相同，且尚未完成 (is_done !== 'TRUE') 的事項
  const todos = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowUserId = row[1];
    const rowContent = row[2];
    const rowTargetDate = row[3];
    const rowIsDone = row[4];

    if (rowUserId === userId && rowTargetDate === targetDate && rowIsDone !== 'TRUE') {
      todos.push({
        rowIndex: i + 1, // 1-based Row Index in Sheet
        id: row[0],
        content: rowContent,
        targetDate: rowTargetDate
      });
    }
  }
  return todos;
}

/**
 * 查詢所有未完成的待辦事項 (不限日期，包含過往的所有未完成事項)
 */
async function queryAllUncompletedTodos(userId) {
  await ensureTodoSheet();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: 'To-Dos!A:G'
  });

  const rows = response.data.values || [];
  if (rows.length <= 1) return [];

  const todos = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowUserId = row[1];
    const rowContent = row[2];
    const rowTargetDate = row[3];
    const rowIsDone = row[4];

    if (rowUserId === userId && rowIsDone !== 'TRUE') {
      todos.push({
        rowIndex: i + 1,
        id: row[0],
        content: rowContent,
        targetDate: rowTargetDate
      });
    }
  }
  return todos;
}

/**
 * 取得格式化後的未完成待辦清單字串，用於附加在回覆訊息後方
 */
async function getUncompletedTodosText(userId) {
  const list = await queryAllUncompletedTodos(userId);
  if (list.length === 0) {
    return `\n\n🎉 **目前已無任何未完成的待辦任務！** ✨`;
  } else {
    const listText = list.map((item, index) => {
      const dateBadge = item.targetDate ? ` *(預定: ${item.targetDate})*` : '';
      return `${index + 1}. ⬜ \`${item.content}\`${dateBadge}`;
    }).join('\n');
    return `\n\n📝 **當前未完成清單**：\n${listText}`;
  }
}

/**
 * 修改指定的待辦事項內容
 */
async function editTodo(userId, contentKeyword, newContent) {
  await ensureTodoSheet();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: 'To-Dos!A:G'
  });

  const rows = response.data.values || [];
  if (rows.length <= 1) return false;

  let foundRowIndex = -1;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowUserId = row[1];
    const rowContent = row[2] || '';
    const rowIsDone = row[4] || 'FALSE';

    if (rowUserId === userId && rowIsDone !== 'TRUE') {
      if (rowContent.includes(contentKeyword) || contentKeyword.includes(rowContent)) {
        foundRowIndex = i + 1; // Sheet Row Index
        break;
      }
    }
  }

  if (foundRowIndex === -1) return false;

  // 更新 C 欄為新內容
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `To-Dos!C${foundRowIndex}`,
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [[newContent]]
    }
  });

  return true;
}

/**
 * 將指定待辦事項標記為完成 (將 Is Done 設為 TRUE)
 */
async function completeTodo(userId, contentKeyword, targetDate) {
  await ensureTodoSheet();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: 'To-Dos!A:G'
  });

  const rows = response.data.values || [];
  if (rows.length <= 1) return false;

  let foundRowIndex = -1;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowUserId = row[1];
    const rowContent = row[2] || '';
    const rowTargetDate = row[3];
    const rowIsDone = row[4] || 'FALSE';

    if (rowUserId === userId && rowIsDone !== 'TRUE') {
      // 進行關鍵字匹配，支援模糊比對
      if (rowContent.includes(contentKeyword) || contentKeyword.includes(rowContent)) {
        // 如果有指定日期就多比對日期，沒有則直接匹配最前面的一筆
        if (!targetDate || rowTargetDate === targetDate) {
          foundRowIndex = i + 1; // Sheet Row Index
          break;
        }
      }
    }
  }

  if (foundRowIndex === -1) return false;

  const timestamp = new Date().toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
  
  // 更新 E 欄為 TRUE (打勾完成)
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `To-Dos!E${foundRowIndex}`,
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [['TRUE']]
    }
  });

  // 更新 G 欄為完成時間戳記
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range: `To-Dos!G${foundRowIndex}`,
    valueInputOption: 'USER_ENTERED',
    requestBody: {
      values: [[timestamp]]
    }
  });

  return true;
}

/**
 * 刪除指定的待辦事項 (從試算表直接整列移除)
 */
async function deleteTodo(userId, contentKeyword, targetDate) {
  await ensureTodoSheet();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: 'To-Dos!A:G'
  });

  const rows = response.data.values || [];
  if (rows.length <= 1) return false;

  let foundRowIndex = -1;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowUserId = row[1];
    const rowContent = row[2] || '';
    const rowTargetDate = row[3];

    if (rowUserId === userId) {
      if (rowContent.includes(contentKeyword) || contentKeyword.includes(rowContent)) {
        if (!targetDate || rowTargetDate === targetDate) {
          foundRowIndex = i + 1;
          break;
        }
      }
    }
  }

  if (foundRowIndex === -1) return false;

  const sheetId = await getTodoSheetId();
  if (sheetId === null) return false;

  // 使用 batchUpdate 刪除該行 (Row Index 是 0-based 在 JSON api)
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: {
      requests: [
        {
          deleteDimension: {
            range: {
              sheetId: sheetId,
              dimension: 'ROWS',
              startIndex: foundRowIndex - 1, // 包含
              endIndex: foundRowIndex        // 不包含
            }
          }
        }
      ]
    }
  });

  return true;
}

/**
 * 取得使用者有編輯權限的可寫入行事曆 ID (自動排除 read-only 的 import 網路日曆)
 */
function getWriteableCalendarId() {
  const calendarIdsStr = process.env.CALENDAR_IDS || 'primary';
  const calendarIds = calendarIdsStr.split(',').map(id => id.trim()).filter(id => id.length > 0);
  
  // 尋找非 import 的行事曆 (排除含有 @import.calendar.google.com 的項目，其為讀取專用)
  const writeable = calendarIds.find(id => !id.includes('@import.calendar.google.com') && !id.includes('請替換'));
  return writeable || 'primary';
}

/**
 * 新增行程到使用者的可寫入行事曆中 (支援動態分流至安大、貝貝、AI助理專用日曆)
 */
async function addCalendarEvent(summary, description, location, startDateTime, endDateTime, targetCalendar = 'AI專用', isAllDay = false, recurrence = null) {
  let calendarId = getWriteableCalendarId(); // 預設為主要 AI 助理日曆
  let isRedirected = false;

  // 判斷是否指定寫入安大或貝貝日曆，且該環境變數已設定
  if (targetCalendar === '安大') {
    if (process.env.CALENDAR_ID_ANDA) {
      calendarId = process.env.CALENDAR_ID_ANDA;
    } else {
      isRedirected = true;
    }
  } else if (targetCalendar === '貝貝') {
    if (process.env.CALENDAR_ID_BEIBEI) {
      calendarId = process.env.CALENDAR_ID_BEIBEI;
    } else {
      isRedirected = true;
    }
  }

  console.log(`[行事曆智慧寫入] 目標分流: ${targetCalendar}, 實際寫入日曆: ${calendarId}, 重定向回 AI 日曆: ${isRedirected}, 全天活動: ${isAllDay}, 重複規則: ${JSON.stringify(recurrence)}`);

  const start = isAllDay 
    ? { date: startDateTime.split('T')[0] } 
    : { dateTime: parseTaipeiDateTime(startDateTime).toISOString(), timeZone: 'Asia/Taipei' };

  const end = isAllDay 
    ? { date: endDateTime.split('T')[0] } 
    : { dateTime: parseTaipeiDateTime(endDateTime).toISOString(), timeZone: 'Asia/Taipei' };

  const response = await calendar.events.insert({
    calendarId: calendarId,
    requestBody: {
      summary: summary,
      description: description || '',
      location: location || '',
      start: start,
      end: end,
      recurrence: recurrence && recurrence.length > 0 ? recurrence : undefined
    }
  });

  return {
    eventData: response.data,
    targetCalendar: targetCalendar,
    actualCalendarId: calendarId,
    isRedirected: isRedirected
  };
}

/**
 * 從 Google Calendar API 與 iCloud 獲取行事曆行程 (自動聯邦合併，支援動態時間段)
 */
async function getCalendarEvents(customTimeMin = null, customTimeMax = null) {
  const now = new Date();
  
  // 計算今天的開始時間 00:00:00.000 (若無傳入則預設)
  const timeMin = customTimeMin 
    ? parseTaipeiDateTime(customTimeMin)
    : getTaipeiTodayStart();

  let timeMax;
  if (customTimeMax) {
    timeMax = parseTaipeiDateTime(customTimeMax);
  } else {
    // 計算距離當週日還剩幾天 (台灣習慣：週日為本週結束)
    const currentDay = getTaipeiDayOfWeek(now); // 0 是週日，1~6 是週一~週六
    const daysToSunday = currentDay === 0 ? 0 : 7 - currentDay;
    // 取得當週日的結束時間 23:59:59.999
    timeMax = new Date(timeMin.getTime() + (daysToSunday * 24 * 60 * 60 * 1000) + (24 * 60 * 60 * 1000) - 1);
  }

  console.log(`[日曆撈取範圍] 時間起點: ${timeMin.toISOString()} ~ 截止點: ${timeMax.toISOString()}`);

  let allEvents = [];

  // ==========================================
  // 1. 讀取 Google 行事曆 (主日曆 / AI助理日曆)
  // ==========================================
  const calendarIdsStr = process.env.CALENDAR_IDS || '';
  const calendarIds = calendarIdsStr.split(',').map(id => id.trim()).filter(id => id.length > 0);

  if (calendarIds.length > 0) {
    console.log('[Google日曆讀取] 正在讀取以下日曆來源:', calendarIds);
    const fetchPromises = calendarIds.map(async (calendarId) => {
      try {
        if (calendarId.includes('請替換') || calendarId.includes('import.calendar.google.com')) {
          return []; // 安全排除
        }
        const response = await calendar.events.list({
          calendarId: calendarId,
          timeMin: timeMin.toISOString(),
          timeMax: timeMax.toISOString(),
          singleEvents: true,
          orderBy: 'startTime',
        });
        const items = response.data.items || [];
        return items.map(item => ({
          ...item,
          calendarSource: calendarId
        }));
      } catch (err) {
        console.error(`x1b[33m[Google日曆讀取跳過] ID: ${calendarId} 讀取失敗: ${err.message}x1b[0m`);
        return [];
      }
    });

    const googleResults = await Promise.all(fetchPromises);
    allEvents = allEvents.concat(googleResults.flat());
  }

  // ==========================================
  // 2. 讀取安大 iCloud 行事曆
  // ==========================================
  if (process.env.ANDAL_ICLOUD_URL) {
    try {
      const url = process.env.ANDAL_ICLOUD_URL.replace('webcal://', 'https://');
      console.log('[iCloud日曆讀取] 正在撈取安大行事曆 ICS...');
      const events = await ical.async.fromURL(url);
      const list = filterICloudEvents(events, timeMin, timeMax, '768nrj_Andal_iCloud');
      allEvents = allEvents.concat(list);
      console.log(`[iCloud讀取成功] 安大行事曆匯入 ${list.length} 筆行程`);
    } catch (err) {
      console.error(`x1b[31m[iCloud日曆讀取失敗] 安大行事曆: ${err.message}x1b[0m`);
    }
  }

  // ==========================================
  // 3. 讀取貝貝 iCloud 行事曆
  // ==========================================
  if (process.env.BEIBEI_ICLOUD_URL) {
    try {
      const url = process.env.BEIBEI_ICLOUD_URL.replace('webcal://', 'https://');
      console.log('[iCloud日曆讀取] 正在撈取貝貝行事曆 ICS...');
      const events = await ical.async.fromURL(url);
      const list = filterICloudEvents(events, timeMin, timeMax, '82opnp_Beibei_iCloud');
      allEvents = allEvents.concat(list);
      console.log(`[iCloud讀取成功] 貝貝行事曆匯入 ${list.length} 筆行程`);
    } catch (err) {
      console.error(`x1b[31m[iCloud日曆讀取失敗] 貝貝行事曆: ${err.message}x1b[0m`);
    }
  }

  // 排序所有事件 (由近到遠)
  allEvents.sort((a, b) => {
    const aStart = a.start.dateTime || a.start.date;
    const bStart = b.start.dateTime || b.start.date;
    return new Date(aStart) - new Date(bStart);
  });

  return allEvents;
}

/**
 * 輔助函數：過濾並轉換 iCloud 事件在 7 天的時間軸範圍內
 */
function filterICloudEvents(icalData, timeMin, timeMax, sourceLabel) {
  const result = [];
  for (const event of Object.values(icalData)) {
    if (event.type !== 'VEVENT') continue;

    // 處理單次與重複事件時間
    const start = new Date(event.start);
    const end = new Date(event.end);

    // 判斷該行程時間是否落於 7 天範圍內
    if (end >= timeMin && start <= timeMax) {
      result.push({
        summary: event.summary || '未命名活動',
        start: { dateTime: start.toISOString() },
        end: { dateTime: end.toISOString() },
        location: event.location || '',
        description: event.description || '',
        calendarSource: sourceLabel
      });
    }
  }
  return result;
}

/**
 * 將 Google Calendar 的原始事件列表格式化成適合 AI 閱讀的文本，並標註日曆來源
 */
function formatEventsForAI(events) {
  if (events.length === 0) return '未來 7 天您的行事曆中沒有任何行程。';
  
  return events.map(e => {
    const start = e.start.dateTime || e.start.date;
    let end = e.end.dateTime || e.end.date;
    
    // 如果是全天活動 (只有 date 沒有 dateTime)，Google Calendar 的 end date 是 exclusive 的
    // 為了讓 AI 正確理解真正的活動結束日期，我們要把 end date 減去一天
    if (e.end.date && !e.end.dateTime) {
      const endDateObj = parseTaipeiDateTime(e.end.date);
      endDateObj.setDate(endDateObj.getDate() - 1);
      end = formatDateInTaipei(endDateObj);
    }

    const summary = e.summary || '未命名活動';
    const location = e.location ? `(地點: ${e.location})` : '';
    const desc = e.description ? `(說明: ${e.description})` : '';
    
    // 依據日曆 ID 來給予一個直觀的來源分類名稱
    let sourceLabel = 'AI專用日曆';
    if (e.calendarSource && e.calendarSource.includes('768nrj')) {
      sourceLabel = '安大行程';
    } else if (e.calendarSource && e.calendarSource.includes('82opnp')) {
      sourceLabel = '貝貝行程';
    } else if (e.calendarSource && !e.calendarSource.includes('@group.calendar.google.com')) {
      // 如果不是群組日曆，可能是個人主要 Gmail 日曆
      sourceLabel = '主要日曆';
    }
    
    return `- [${sourceLabel}] [${start} ~ ${end}] ${summary} ${location} ${desc}`;
  }).join('\n');
}

/**
 * 處理來自 Google 行事曆頻道的自然語言請求
 */
async function handleCalendarMessage(message) {
  const userRawText = message.content.trim();
  const hasAttachments = message.attachments && message.attachments.size > 0;
  if (!userRawText && !hasAttachments) return;

  // 顯示正在輸入中
  await message.channel.sendTyping();

  try {
    // 1. 獲取當前台灣時間基準，幫助 Gemini 推算
    const taipeiCurrentTime = new Date().toLocaleString('zh-TW', { 
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const currentWeekday = weekdays[getTaipeiDayOfWeek(new Date())];
    const timePromptReference = `SYSTEM_CURRENT_TIME: ${taipeiCurrentTime} 星期${currentWeekday}`;

    // 處理圖片附件
    const imageParts = [];
    if (hasAttachments) {
      for (const [_, attachment] of message.attachments) {
        const contentType = attachment.contentType || '';
        if (contentType.startsWith('image/')) {
          try {
            const res = await fetch(attachment.url);
            if (res.ok) {
              const arrayBuffer = await res.arrayBuffer();
              const base64Data = Buffer.from(arrayBuffer).toString('base64');
              imageParts.push({
                inlineData: {
                  data: base64Data,
                  mimeType: contentType
                }
              });
            }
          } catch (downloadErr) {
            console.error('[圖片下載失敗]', downloadErr);
          }
        }
      }
    }

    // 構建 Gemini contents
    const contents = [];
    let textPrompt = `請根據下方的系統時間基準值，解析使用者在行事曆專區發言的意圖與提取行程細節。`;
    if (imageParts.length > 0) {
      textPrompt += ` 使用者上傳了 ${imageParts.length} 張圖片（可能為活動海報、行程截圖等），請仔細分析圖片中的文字與時間資訊以提取行事曆行程。`;
    }
    textPrompt += `\n\n【時間基準】\n${timePromptReference}\n\n【使用者輸入文字】\n${userRawText || '(無文字內容，僅上傳圖片)'}`;
    
    contents.push(textPrompt);
    if (imageParts.length > 0) {
      contents.push(...imageParts);
    }

    // 2. 呼叫 Gemini 進行意圖分類 (QUERY 還是 ADD)
    const intentResponse = await generateContentWithRetry({
      model: 'gemini-2.5-flash',
      contents: contents,
      config: {
        systemInstruction: `你是一個精準的行事曆意圖與行程抽取模組。請解析使用者的意圖。如果使用者明確表示要「新增行程、記下安排、安排行程」等，請歸類為 ADD 並抽取詳細資訊（時間請務必轉化為 YYYY-MM-DDTHH:mm:ss 格式，以時間基準為推算起點）；如果是要查詢、問答或一般對話，請歸類為 QUERY。請直接輸出 JSON 格式，不要包裹在 markdown code block 中。

【特別時間計算規則】
1. 當使用者提到台灣/中華傳統農曆節日時，請務必精確將其轉換為 2026 年（系統時間基準所在的西元年份）的西元日期：
   - 2026 年除夕為 2026-02-16 (星期一)，春節/初一為 2026-02-17 (星期二)
   - 2026 年清明節為 2026-04-05 (星期日)
   - 2026 年端午節為 2026-06-19 (星期五)
   - 2026 年中秋節為 2026-09-25 (星期五)
2. 【全天活動判定金律】如果使用者沒有明確指定具體的時間點/小時（例如：未提到「中午12點」、「下午3點」、「18:00」等明確小時），請一律判定為「全天活動」（isAllDay 設為 true），並將開始時間設為該日 00:00:00，結束時間設為隔日 00:00:00！
   - 例如「端午節餐會」、「6月18日去開會」若沒有指定具體時間，一律設為 isAllDay = true，以全天行程呈現。
   - 只有在明確說明了時間時（例如：「端午節餐會 晚上六點」），才設為 isAllDay = false 並帶入具體時間。`,
        responseMimeType: 'application/json',
        responseSchema: calendarIntentSchema
      }
    });

    const parsedIntent = JSON.parse(intentResponse.text);
    console.log('行事曆意圖抽取結果:', parsedIntent);

    // 3. 根據意圖執行動作
    if (parsedIntent.action === 'ADD' && parsedIntent.eventDetails) {
      const { summary, description, location, startDateTime, endDateTime, isAllDay, targetCalendar, recurrence } = parsedIntent.eventDetails;
      
      const result = await addCalendarEvent(summary, description, location, startDateTime, endDateTime, targetCalendar, isAllDay, recurrence);
      
      // 格式化顯示時間
      let timeRangeStr = '';
      if (isAllDay) {
        const startDay = startDateTime.split('T')[0];
        
        // Google Calendar 的 all-day end date 是排他性的 (exclusive)，
        // 為了顯示給使用者看，我們要把 endDateTime 減去一天來得到「真正的活動最後一天」。
        const endDateObj = parseTaipeiDateTime(endDateTime);
        endDateObj.setDate(endDateObj.getDate() - 1);
        const endDay = formatDateInTaipei(endDateObj);
        
        if (startDay === endDay) {
          timeRangeStr = `整天 (\`${startDay}\`)`;
        } else {
          timeRangeStr = `跨日全天 (\`${startDay}\` ~ \`${endDay}\`)`;
        }
      } else {
        const startStr = parseTaipeiDateTime(startDateTime).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
        const endStr = parseTaipeiDateTime(endDateTime).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
        timeRangeStr = `\`${startStr}\` 至 \`${endStr}\``;
      }
      
      let replyMessage = `📅 **已成功為您新增行程！**\n📌 **活動名稱**：${summary}\n⏰ **時間**：${timeRangeStr}\n`;
      if (recurrence && recurrence.length > 0) {
        const rawRule = recurrence.join(', ');
        let friendlyRecurrence = rawRule;
        if (rawRule.includes('FREQ=WEEKLY')) {
          friendlyRecurrence = '每週重複';
          if (rawRule.includes('BYDAY=TH')) friendlyRecurrence = '每週四重複';
          const untilMatch = recurrence[0].match(/UNTIL=(\d{8})/);
          if (untilMatch) {
            const dateStr = untilMatch[1];
            friendlyRecurrence += ` (直到 ${dateStr.slice(0,4)}/${dateStr.slice(4,6)}/${dateStr.slice(6,8)})`;
          }
        }
        replyMessage += `🔁 **重複規則**：${friendlyRecurrence} (原始設定: \`${rawRule}\`)\n`;
      }
      replyMessage += `📍 **地點**：${location || '未設定'}\n📝 **說明**：${description || '無'}\n`;
      
      if (result.isRedirected) {
        replyMessage += `\n⚠️ **智慧提示**：由於 **${targetCalendar}** 目前的 iCloud 行事曆是**「唯讀訂閱」**類型，第三方系統無法直接寫入。我們已主動先為您新增到 **AI 助理專用日曆** 以免日程漏掉！\n💡 *如果您想啟用直接寫入，請在 Google Calendar 中為 ${targetCalendar} 建立一個專用日曆，並共用編輯權限給服務帳戶，最後告訴我即可！*`;
      } else {
        const destLabel = result.targetCalendar === '安大' ? '安大專屬日曆' : (result.targetCalendar === '貝貝' ? '貝貝專屬日曆' : 'AI 助理專用日曆');
        replyMessage += `*(資料已同步寫入 Google Calendar 端的 ${destLabel})*`;
      }
      
      await message.reply(replyMessage);
    } else {
      // 預設為 QUERY 查詢與問答流
      // 取得 Google Calendar 與 iCloud 事件 (支援動態查詢區間)
      let timeMin = null;
      let timeMax = null;
      if (parsedIntent.queryRange) {
        timeMin = parsedIntent.queryRange.startDateTime;
        timeMax = parsedIntent.queryRange.endDateTime;
        console.log(`[行事曆智慧查詢] AI 判定查詢區間: ${timeMin} ~ ${timeMax}`);
      }

      const events = await getCalendarEvents(timeMin, timeMax);
      const formattedEvents = formatEventsForAI(events);

      const actualStartStr = (timeMin ? parseTaipeiDateTime(timeMin) : getTaipeiTodayStart()).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });
      const actualEndStr = (timeMax ? parseTaipeiDateTime(timeMax) : new Date(getTaipeiTodayStart().getTime() + 5 * 24 * 60 * 60 * 1000)).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' });

      const prompt = `您是使用者的專業私人秘書。使用者在 Discord 的行事曆對話專區向您發送了訊息。
請根據下方的「時間基準」、「此次日曆數據查詢區間」以及「使用者在此區間內的 Google Calendar 合併行事曆事件（已包含安大、貝貝與專用日曆）」，針對使用者的輸入給予溫馨、精確、口語化且排版美觀的繁體中文回覆。

【時間基準】
${timePromptReference}

【此次日曆數據查詢區間】
${actualStartStr} 至 ${actualEndStr}

【查詢區間內的合併行事曆事件】
${formattedEvents}

【使用者輸入文字】
${userRawText}

【秘書回覆指南】
1. 請以親切溫暖的口吻稱呼使用者（主人、力文大哥，適度加入可愛的 Emoji 表情符號 🌟😊❤️）。
2. 如果使用者詢問特定日期或行程，請針對「查詢區間內的合併行事曆事件」內容，歸納整理回答。
3. 如果使用者詢問的行程有列出，請將時間、名稱、地點（如有）、來源（是安大、貝貝還是專用日曆）詳細列出。
4. 如果「查詢區間內的合併行事曆事件」是空白的，請親切提醒主人在這個時間區間內目前沒有安排行程。
5. 【極度重要】如果有「跨日/多天行程」（例如 6/9 ~ 6/11 的全天活動），請在整理「每日行程清單」時，務必將該行程「展開」並顯示在它涵蓋的每一天之下（也就是 6/9、6/10、6/11 的條目下都要出現該活動），讓主人每天的總覽都能看到。`;

      const geminiResponse = await generateContentWithRetry({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          systemInstruction: '你是一個極度貼心、聰明且專業的個人私人秘書，擅長將繁雜的 Google Calendar 行事曆整理成乾淨、溫馨、有條理的對話簡報。'
        }
      });

      await message.reply(geminiResponse.text);
    }

  } catch (error) {
    console.error('處理行事曆訊息時發生錯誤:', error);
    await message.reply(`❌ 抱歉，在處理您的行事曆請求時發生了錯誤！\n**詳細錯誤訊息**：\`${error.message}\`\n\n*提示：如果要新增行程，請確保語氣包含具體日期與時間。若為寫入錯誤，請確保您已在 Google 日曆中為服務帳戶共享寫入/編輯權限。*`);
  }
}

/**
 * 初始化每日晨間 08:00 的待辦事項排程推送
 */
function initializeDailyBriefing() {
  console.log('⏰ 每日晨間 08:00 排程簡報已啟動監聽 (時區: Asia/Taipei)');
  
  // 每天早上 08:00 觸發
  cron.schedule('0 8 * * *', async () => {
    console.log('[排程觸發] 早上 08:00，正在準備發送未完成待辦清單...');
    try {
      const channel = await discordClient.channels.fetch(process.env.TODO_CHANNEL_ID);
      if (!channel) {
        console.error('[排程錯誤] 找不到指定的 Discord 頻道，無法發送每日簡報！');
        return;
      }

      // 取得該使用者所有未完成的待辦事項
      const list = await queryAllUncompletedTodos(process.env.MY_DISCORD_ID);

      if (list.length === 0) {
        await channel.send(`☀️ **早上好！今日朝會簡報** ☀️\n\n親愛的 <@${process.env.MY_DISCORD_ID}>，目前您的雲端試算表中**沒有任何未完成的待辦事項**喔！✨\n祝您今天有個輕鬆愉快且效率滿滿的一天！💪`);
      } else {
        let text = `☀️ **早上好！今日未完成待辦簡報** ☀️\n`;
        text += `親愛的 <@${process.env.MY_DISCORD_ID}>，以下是目前為您彙整尚未完成的任務清單，加油！\n\n`;

        list.forEach((item, idx) => {
          // 若有指定目標日期，以括號小字補充在後方，不破壞扁平清單結構
          const dateSuffix = item.targetDate ? ` *(目標: ${item.targetDate})*` : '';
          text += `${idx + 1}. ⬜ \`${item.content}\`${dateSuffix}\n`;
        });

        text += `\n💡 *小提示：您可以直接在此頻道輸入「[任務名稱]完成」來打勾，試算表會即時勾選同步喔！*`;
        await channel.send(text);
      }
    } catch (error) {
      console.error('[排程錯誤] 自動推送每日簡報時發生錯誤:', error);
      try {
        const channel = await discordClient.channels.fetch(process.env.TODO_CHANNEL_ID);
        if (channel) {
          await channel.send(`❌ **[排程錯誤] 自動推送每日待辦簡報時發生錯誤**\n👤 提醒：<@${process.env.MY_DISCORD_ID}>\n📝 **錯誤原因**：\`${error.message || error}\``);
        }
      } catch (sendErr) {
        console.error('[排程錯誤] 無法將錯誤訊息傳送至 Discord:', sendErr);
      }
    }
  }, {
    scheduled: true,
    timezone: 'Asia/Taipei'
  });

  // 每天早上 08:05 自動發送行事曆早報 (錯開 08:00 的 API 高峰期)
  cron.schedule('5 8 * * *', async () => {
    console.log('[排程觸發] 早上 08:05，正在準備發送每日行事曆簡報...');
    try {
      const channel = await discordClient.channels.fetch(process.env.CALENDAR_CHANNEL_ID);
      if (!channel) {
        console.error('[排程錯誤] 找不到指定的行事曆 Discord 頻道，無法發送每日簡報！');
        return;
      }

      // 1. 取得未來 7 天的 Google Calendar 合併事件
      const events = await getCalendarEvents();
      const formattedEvents = formatEventsForAI(events);

      // 2. 獲取時間基準
      const taipeiCurrentTime = new Date().toLocaleString('zh-TW', { 
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      });
      const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
      const currentWeekday = weekdays[getTaipeiDayOfWeek(new Date())];
      const timePromptReference = `SYSTEM_CURRENT_TIME: ${taipeiCurrentTime} 星期${currentWeekday}`;

      // 3. 讓 Gemini 來幫忙整理成極度精美的「今日行程」與「本週行程」早報！
      const prompt = `您是使用者的專業私人秘書。現在是早上 08:00。
請根據下方的「時間基準」以及「使用者未來 7 天的 Google Calendar 合併行事曆事件（已包含：安大行程、貝貝行程、AI助理專用日曆等來源）」，為使用者整理出一份極致美觀、排版工整且溫馨的『每日晨間行程早報』。

【時間基準】
${timePromptReference}

【使用者未來 7 天的 Google Calendar 合併行事曆事件】
${formattedEvents}

【秘書晨報指南】
1. 請區分為兩個大區塊：
   - ☀️ **今日行程**：列出今天內的所有行程（請清楚標註每個行程的開始/結束時間與來源標籤，例如『安大行程』、『貝貝行程』、『AI專用日曆』等）。若今天沒有行程，請溫柔地說今天沒有排定計畫，祝使用者有輕鬆的一天！
   - 📅 **本週後續行程**：列出明天開始到未來 6 天內的所有行程（也需要標註時間與來源標籤，並用 Markdown 日期分組）。
2. 使用精美的 Markdown 與 Emoji 排版，讓日程一目了然、賞心悅目。
3. 輸出語言必須為「繁體中文（台灣）」，口吻要溫馨有禮。
4. 在晨報最開頭主動 Ping 使用者（格式為：親愛的 <@${process.env.MY_DISCORD_ID}> 早安！）。`;

      const geminiResponse = await generateContentWithRetry({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          systemInstruction: '你是一個精緻貼心、聰明且專業的個人私人秘書，擅長將 Google Calendar 行事曆整理成乾淨、溫馨、極具條理的每日晨間行程早報。'
        }
      });

      const replyText = geminiResponse.text;
      await channel.send(replyText);

    } catch (error) {
      console.error('[排程錯誤] 自動發送每日行事曆簡報時發生錯誤:', error);
      try {
        const channel = await discordClient.channels.fetch(process.env.CALENDAR_CHANNEL_ID);
        if (channel) {
          await channel.send(`❌ **[排程錯誤] 自動發送每日行事曆簡報時發生錯誤**\n👤 提醒：<@${process.env.MY_DISCORD_ID}>\n📝 **錯誤原因**：\`${error.message || error}\``);
        }
      } catch (sendErr) {
        console.error('[排程錯誤] 無法將錯誤訊息傳送至 Discord:', sendErr);
      }
    }
  }, {
    scheduled: true,
    timezone: 'Asia/Taipei'
  });
}

let isIslandBlocked = false;

/**
 * 處理並發送島語訂位通知的排程任務
 */
async function sendBookingNotification() {
  console.log('[島語/隱覓訂位排程] 正在執行定時掃描任務...');
  try {
    const bookingChannelId = process.env.BOOKING_CHANNEL_ID;
    if (!bookingChannelId) {
      console.warn('[排程警告] 未設定 BOOKING_CHANNEL_ID，跳過訂位檢查。');
      return;
    }

    const channel = await discordClient.channels.fetch(bookingChannelId);
    if (!channel) {
      console.error('[排程錯誤] 找不到指定的訂位通知 Discord 頻道！');
      return;
    }

    // 1. 掃描島語
    try {
      const results = await checkIslandBuffet();
      if (results.length === 1 && results[0].error === '403') {
        if (!isIslandBlocked) {
          isIslandBlocked = true;
          await channel.send(`⚠️ **【島語訂位監控警告】**n背景自動巡邏目前被島語的防爬蟲機制 (WAF) 暫時擋住了！n我會繼續在背景不斷嘗試，但如果您很急，可以先手動點擊這裡查看：nhttps://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3/-OfXjSw3386qiY1yTpOZ`);
        }
      } else {
        if (isIslandBlocked) {
          isIslandBlocked = false;
          await channel.send(`✅ **【島語訂位監控恢復】**n防爬蟲機制已解除或代理生效，自動巡邏已恢復正常運作！`);
        }
        
        const availableDates = results.filter((res) => res.hasSeats);
        if (availableDates.length > 0) {
          let msg = `🔥 **【島語訂位驚喜發現！】** 🔥\n\n親愛的主人，為您偵測到 **桃園台茂店 (6人 / 每週五中午時段)** 以下日期有空位：\n\n`;
          availableDates.forEach((res) => {
            const sourceTag = res.source ? `[${res.source}] ` : "";
            msg += `📅 **${res.date}: ✅ ${sourceTag}有位子！** 時段: ${res.times.join(", ")}\n`;
          });
          // 依來源分別列出訂位連結
          const inlineDates = availableDates.filter(r => r.source && r.source.includes('inline'));
          const eztableDates = availableDates.filter(r => r.source === 'EZTABLE');
          msg += 'n🚀 **手刀搶位連結**:n';
          if (inlineDates.length > 0) {
            msg += `📌 inline: https://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3/-OfXjSw3386qiY1yTpOZ?groupSize=6n`;
          }
          if (eztableDates.length > 0) {
            msg += `📌 EZTABLE: ${eztableDates[0].link}n`;
          }
          msg += 'n*(本通知由系統自動監控發出)*';
          await channel.send(msg);
        }
      }
    } catch (err) {
      console.error('[島語訂位排程] 掃描失敗:', err);
    }

  } catch (error) {
    console.error('[訂位排程] 自動輪詢掃描失敗:', error);
  }
}

/**
 * 初始化島語訂位每小時輪詢掃描
 */
function initializeBookingMonitor() {
  console.log('⏰ 島語訂位每小時自動掃描監控已啟動 (時區: Asia/Taipei)');
  
  // 每小時整點執行一次
  cron.schedule('0 * * * *', async () => {
    await sendBookingNotification();
  }, {
    scheduled: true,
    timezone: 'Asia/Taipei'
  });
}

// ==========================================
// Discord Bot 連線與訊息監聽
// ==========================================

const discordClient = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

discordClient.once('clientReady', () => {
  console.log(`x1b[32m[上線] 機器人登入成功！登入帳號：${discordClient.user.tag}x1b[0m`);
  console.log(`請在指定的 Discord 文字頻道中發送訊息，ID 為：${process.env.TODO_CHANNEL_ID}`);
  // 上線時主動初始化試算表
  ensureTodoSheet();

  // 啟動每日簡報排程
  initializeDailyBriefing();

  // 啟動島語訂位每小時掃描監控 (已暫停)
  // initializeBookingMonitor();
});

/**
 * 處理來自 To-Do 對話頻道的自然語言請求
 */
async function handleTodoMessage(message) {
  const userRawText = message.content.trim();
  const hasAttachments = message.attachments && message.attachments.size > 0;
  if (!userRawText && !hasAttachments) return;

  // 在 Discord 頻道顯示「機器人正在輸入中...」
  await message.channel.sendTyping();

  try {
    // 獲取當前台灣時間基準，幫助 Gemini 推算「今天、明天」
    const taipeiCurrentTime = new Date().toLocaleString('zh-TW', { 
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const currentWeekday = weekdays[getTaipeiDayOfWeek(new Date())];
    const timePromptReference = `SYSTEM_CURRENT_TIME: ${taipeiCurrentTime} 星期${currentWeekday}`;

    // 處理圖片附件
    const imageParts = [];
    if (hasAttachments) {
      for (const [_, attachment] of message.attachments) {
        const contentType = attachment.contentType || '';
        if (contentType.startsWith('image/')) {
          try {
            const res = await fetch(attachment.url);
            if (res.ok) {
              const arrayBuffer = await res.arrayBuffer();
              const base64Data = Buffer.from(arrayBuffer).toString('base64');
              imageParts.push({
                inlineData: {
                  data: base64Data,
                  mimeType: contentType
                }
              });
            }
          } catch (downloadErr) {
            console.error('[圖片下載失敗]', downloadErr);
          }
        }
      }
    }

    // 構建 Gemini contents
    const contents = [];
    let textPrompt = `請根據下方的系統時間基準值，解析使用者的輸入意圖。`;
    if (imageParts.length > 0) {
      textPrompt += ` 使用者上傳了 ${imageParts.length} 張圖片（可能為待辦清單截圖、手寫備忘錄等），請仔細分析圖片中的文字資訊以提取待辦項目。`;
    }
    textPrompt += `\n\n【時間基準】\n${timePromptReference}\n\n【使用者輸入文字】\n${userRawText || '(無文字內容，僅上傳圖片)'}`;
    
    contents.push(textPrompt);
    if (imageParts.length > 0) {
      contents.push(...imageParts);
    }

    // 使用 Gemini 進行意圖抽取
    const geminiResponse = await generateContentWithRetry({
      model: 'gemini-2.5-flash',
      contents: contents,
      config: {
        systemInstruction: '你是一個精準的中文待辦事項語意解析模組。你的職責是解構使用者的自然語言，轉換成標準的 JSON 格式。\n\n【重要指示】\n如果使用者在一句話中包含「多個不同的動作」（例如：「2完成 增加 ESG 21C 加入公里數總和」包含了「完成第2項」以及「新增一項 ESG 21C 加入公里數總和」），請務必將它們拆分成多個獨立的物件放入 JSON 陣列中！千萬不要把不同的操作混淆在同一個物件裡。\n請勿在 JSON 以外加上任何解釋字眼。',
        responseMimeType: 'application/json',
        responseSchema: intentSchema
      }
    });

    let parsedResults;
    try {
      let rawText = geminiResponse.text || '';
      // 嘗試找 Markdown 區塊
      const match = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
      if (match) {
        rawText = match[1];
      } else {
        // 如果沒有 Markdown 區塊，嘗試直接找第一個 [ 或 { 到最後一個 ] 或 }
        const arrayMatch = rawText.match(/\[[\s\S]*\]/);
        const objectMatch = rawText.match(/\{[\s\S]*\}/);
        if (arrayMatch && (!objectMatch || arrayMatch.index < objectMatch.index)) {
          rawText = arrayMatch[0];
        } else if (objectMatch) {
          rawText = objectMatch[0];
        }
      }
      parsedResults = JSON.parse(rawText.trim());
    } catch (e) {
      const dbg = { text: geminiResponse.text, error: e.toString() };
      fs.writeFileSync('d:/project/myai2/debug_gemini_parse.json', JSON.stringify(dbg, null, 2));
      console.error('解析 JSON 失敗:', geminiResponse.text, e);
      await message.reply('❌ 抱歉，我無法理解您的指令，請再試一次。');
      return;
    }
    
    console.log('Gemini 意圖抽離結果:', parsedResults);

    const intentArray = Array.isArray(parsedResults) ? parsedResults : [parsedResults];
    let finalReplyMsgs = [];
    let hasMutableAction = false;
    let shouldQuery = false;

    for (const parsedResult of intentArray) {
      const { action, contents, date } = parsedResult;
      const content = (contents && contents.length > 0) ? contents[0] : '';

      switch (action) {
        case 'ADD': {
          if (!contents || contents.length === 0) {
            finalReplyMsgs.push('❌ 偵測到新增待辦，但我無法正確提取內容。請嘗試使用如「明天 18:00 資訊會議」的格式。');
            continue;
          }
          
          for (const item of contents) {
            await appendTodo(message.author.id, item, date);
          }
          
          const dateDisplay = date ? `\n📅 **預定日期**：\`${date}\`` : '';
          
          if (contents.length === 1) {
            finalReplyMsgs.push(`✅ **成功新增待辦！**${dateDisplay}\n📝 **待辦內容**：${contents[0]}\n*(資料已同步寫入 Google 試算表)*`);
          } else {
            const listText = contents.map((c, i) => `${i + 1}. ${c}`).join('\n');
            finalReplyMsgs.push(`✅ **成功新增 ${contents.length} 筆待辦！**${dateDisplay}\n📝 **待辦內容**：\n${listText}\n*(資料已同步寫入 Google 試算表)*`);
          }
          hasMutableAction = true;
          break;
        }
        
        case 'QUERY': {
          shouldQuery = true;
          break;
        }

        case 'EDIT': {
          if (!contents || contents.length < 2) {
            finalReplyMsgs.push('❌ 偵測到修改待辦，但無法判定要修改的對象或新內容（格式：修改 [編號/原內容] 為 [新內容]）。');
            continue;
          }
          let targetContent = contents[0];
          let newContent = contents[1];
          let resolvedFromHistory = false;
          
          let indexNum = normalizeIndexNumber(targetContent);
          if (indexNum !== null) {
            const resolved = await resolveTodoIndexFromHistory(message.channel, indexNum);
            if (resolved) {
              targetContent = resolved;
              resolvedFromHistory = true;
            }
          }

          const isSuccess = await editTodo(message.author.id, targetContent, newContent);
          if (isSuccess) {
            const indexPrefix = resolvedFromHistory ? `第 ${indexNum} 項 **【${targetContent}】**` : `**${targetContent}**`;
            finalReplyMsgs.push(`✏️ **修改成功！**n已將 ${indexPrefix} 修改為 **【${newContent}】**。`);
          } else {
            finalReplyMsgs.push(`⚠️ 在試算表中找不到與 **${targetContent}** 匹配且未完成的任務，無法修改。`);
          }
          hasMutableAction = true;
          break;
        }

        case 'COMPLETE': {
          let itemsToProcess = [...(contents || [])];
          if (itemsToProcess.length === 0 || (itemsToProcess.length === 1 && !normalizeIndexNumber(itemsToProcess[0]))) {
            const strippedRaw = userRawText.replace(/完成|已完成|done|ok/gi, '').replace(/和|與|,|、/g, ' ').trim();
            const matches = strippedRaw.match(/d+/g);
            if (matches && matches.length > 0) {
              itemsToProcess = matches;
            } else if (itemsToProcess.length === 0 && strippedRaw) {
              itemsToProcess = [strippedRaw];
            }
          }

          if (itemsToProcess.length === 0) {
            finalReplyMsgs.push('❌ 請說明您想標記完成的項目？（例如：「1和2完成」）');
            continue;
          }

          let successMsgs = [];
          let failMsgs = [];

          for (const item of itemsToProcess) {
            let targetContent = item || '';
            let resolvedFromHistory = false;
            let indexNum = normalizeIndexNumber(targetContent);

            if (indexNum !== null) {
              const resolved = await resolveTodoIndexFromHistory(message.channel, indexNum);
              if (resolved) {
                targetContent = resolved;
                resolvedFromHistory = true;
              }
            }

            const isSuccess = await completeTodo(message.author.id, targetContent, null);
            if (isSuccess) {
              const indexPrefix = resolvedFromHistory ? `第 ${indexNum} 項 **【${targetContent}】**` : `**${targetContent}**`;
              successMsgs.push(indexPrefix);
            } else {
              failMsgs.push(`**${targetContent}**`);
            }
          }

          let replyMsg = '';
          if (successMsgs.length > 0) {
            replyMsg += `🎉 **完成挑戰！**\n已幫您將 ${successMsgs.join('、')} 標記為完成，並在雲端試算表中為您勾選！\n`;
          }
          if (failMsgs.length > 0) {
            replyMsg += `⚠️ 找不到與 ${failMsgs.join('、')} 匹配且未完成的待辦任務。\n`;
          }
          if (replyMsg) finalReplyMsgs.push(replyMsg.trim());
          hasMutableAction = true;
          break;
        }

        case 'DELETE': {
          let itemsToProcess = [...(contents || [])];
          if (itemsToProcess.length === 0 || (itemsToProcess.length === 1 && !normalizeIndexNumber(itemsToProcess[0]))) {
            const strippedRaw = userRawText.replace(/刪除|delete|remove/gi, '').replace(/和|與|,|、/g, ' ').trim();
            const matches = strippedRaw.match(/\d+/g);
            if (matches && matches.length > 0) {
              itemsToProcess = matches;
            } else if (itemsToProcess.length === 0 && strippedRaw) {
              itemsToProcess = [strippedRaw];
            }
          }

          if (itemsToProcess.length === 0) {
            finalReplyMsgs.push('❌ 請說明您想刪除的待辦事項？（例如：「刪除 1 2」）');
            continue;
          }

          let successMsgs = [];
          let failMsgs = [];

          for (const item of itemsToProcess) {
            let targetContent = item || '';
            let resolvedFromHistory = false;
            let indexNum = normalizeIndexNumber(targetContent);

            if (indexNum !== null) {
              const resolved = await resolveTodoIndexFromHistory(message.channel, indexNum);
              if (resolved) {
                targetContent = resolved;
                resolvedFromHistory = true;
              }
            }

            const isSuccess = await deleteTodo(message.author.id, targetContent, date);
            if (isSuccess) {
              const indexPrefix = resolvedFromHistory ? `第 ${indexNum} 項 **【${targetContent}】**` : `**${targetContent}**`;
              successMsgs.push(indexPrefix);
            } else {
              failMsgs.push(`**${targetContent}**`);
            }
          }

          let replyMsg = '';
          if (successMsgs.length > 0) {
            replyMsg += `🗑️ **已整列移除！**\n已為您從 Google 試算表中刪除待辦：${successMsgs.join('、')}。\n`;
          }
          if (failMsgs.length > 0) {
            replyMsg += `⚠️ 找不到與 ${failMsgs.join('、')} 匹配的任務，無法刪除。\n`;
          }
          if (replyMsg) finalReplyMsgs.push(replyMsg.trim());
          hasMutableAction = true;
          break;
        }

        case 'HELP': {
          finalReplyMsgs.push(`ℹ️ **個人助理待辦/行事曆指令指南**：\n您可以直接用任何口語化的繁體中文跟我說：\n👉 **新增待辦**：\n  * 「明天 18:00 資訊會議」\n  * 「幫我記下這週五下午兩點要回診」\n👉 **查詢待辦**：\n  * 「目前有什麼任務還沒做？」\n  * 「我今天的待辦事項有哪些？」\n👉 **完成待辦**：\n  * 「1完成」 (根據編號)\n  * 「資訊會議已完成」\n  * 「1和2完成」\n👉 **修改待辦**：\n  * 「2 修改成 開發會議」\n👉 **刪除待辦**：\n  * 「刪除 2」\n\n您也可以一句話包含多個指令，例如：「2完成 並且 新增 明天下午三點買咖啡」。\n\n💡 *如果您遇到任何問題，可以直接說「HELP」或「說明」來呼叫我！*`);
          break;
        }

        default:
          finalReplyMsgs.push('❓ 我無法完全判斷您的意圖，您可以說「說明」或「HELP」來獲取使用範例。');
          break;
      }
    }

    if (hasMutableAction || shouldQuery) {
      const uncompletedText = await getUncompletedTodosText(message.author.id);
      if (shouldQuery && finalReplyMsgs.length === 0) {
        finalReplyMsgs.push(uncompletedText.trim());
      } else if (hasMutableAction) {
        finalReplyMsgs.push(uncompletedText);
      }
    }

    if (finalReplyMsgs.length > 0) {
      const formattedReply = finalReplyMsgs.map(msg => msg.trim()).join('\n───────────────\n');
      await message.reply(formattedReply);
    }
  } catch (error) {
    console.error('處理待辦事項訊息時發生錯誤:', error);
    await message.reply(`❌ 處理您的待辦事項請求時發生錯誤。\n**詳細錯誤訊息**：\`${error.message || error}\``);
  }
}

/**
 * 規格化使用者輸入的索引數字 (支援阿拉伯數字、中文數字及序數，例如 1, 一, 第一項)
 */
function normalizeIndexNumber(text) {
  if (!text) return null;
  const cleaned = text.trim();
  if (/^\d+$/.test(cleaned)) {
    return parseInt(cleaned, 10);
  }
  const chineseMap = {
    '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10,
    '第一': 1, '第二': 2, '第三': 3, '第四': 4, '第五': 5, '第六': 6, '第七': 7, '第八': 8, '第九': 9, '第十': 10,
    '第一項': 1, '第二項': 2, '第三項': 3, '第四項': 4, '第五項': 5, '第六項': 6, '第七項': 7, '第八項': 8, '第九項': 9, '第十項': 10
  };
  return chineseMap[cleaned] || null;
}


/**
 * 從對話歷史記錄中解析出對應編號的待辦內容
 */
async function resolveTodoIndexFromHistory(channel, indexNum) {
  try {
    const messages = await channel.messages.fetch({ limit: 30 });
    for (const [_, msg] of messages) {
      // 尋找由本機器人發送的待辦事項清單
      if (
        msg.author.id === discordClient.user.id &&
        msg.content.includes('當前未完成清單')
      ) {
        const lines = msg.content.split('\n');
        for (const line of lines) {
          const match = line.match(/^(\d+)\.\s+⬜\s+`([^`]+)`/);
          if (match && parseInt(match[1], 10) === indexNum) {
            return match[2];
          }
        }
      }
    }
  } catch (error) {
    console.error('解析歷史訊息失敗:', error);
  }
  return null;
}

discordClient.on('messageCreate', async (message) => {
  // 避免回覆自己或其他的機器人
  if (message.author.bot) return;

  // 0. 手動查詢島語訂位功能 (已暫停)
  if (message.content.trim() === '查詢島語') {
    await message.channel.send('💡 島語手動與自動查詢功能目前已暫停使用。');
    return;
  }

  // 1. To-Do 待辦對話頻道路由
  if (message.channelId === process.env.TODO_CHANNEL_ID) {
    await handleTodoMessage(message);
  } 
  // 2. 行事曆對話頻道路由
  else if (message.channelId === process.env.CALENDAR_CHANNEL_ID) {
    await handleCalendarMessage(message);
  }
});

// 啟動登入 Discord 機器人
discordClient.login(process.env.DISCORD_TOKEN);

// ==========================================
// 建立 API 伺服器 (供外部系統呼叫以發送訊息)
// ==========================================
const apiPort = process.env.PORT || process.env.API_PORT || 3333;

const apiServer = http.createServer(async (req, res) => {
  // 設定 CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  if (req.url === '/api/send-message' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
    });

    req.on('end', async () => {
      try {
        const data = JSON.parse(body);
        const { channelId, message } = data;

        if (!channelId || !message) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'error', message: '請提供 channelId 與 message 欄位' }));
          return;
        }

        // 尋找指定的 Discord 頻道
        const channel = await discordClient.channels.fetch(channelId).catch(() => null);
        if (!channel) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'error', message: '找不到該頻道或機器人無權限' }));
          return;
        }

        // 發送訊息
        await channel.send(message);
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'success', message: '訊息發送成功' }));
      } catch (error) {
        console.error('API 發送訊息失敗:', error);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'error', message: error.message }));
      }
    });
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'error', message: '找不到此 API 路由' }));
  }
});

apiServer.listen(apiPort, () => {
  console.log(`[API Server] 外部推播接口已啟動於 Port ${apiPort}`);
  console.log(`[API Server] POST http://localhost:${apiPort}/api/send-message`);
});
