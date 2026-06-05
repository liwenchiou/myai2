# Discord Gemini AI 個人助理 (To-Do & Calendar Bot)

這是一個以 Node.js 開發的 Discord 智慧型機器人，結合了 **Google Gemini AI** 的強大語意解析能力與 **Google Sheets** 的資料同步功能。使用者可以用最自然、口語化的繁體中文在 Discord 裡直接管理待辦事項與行事曆，無需記憶繁瑣的指令格式。

## ✨ 核心特色

- **🧠 聰明的 AI 語意解析 (Gemini AI)**
  - 支援「一語多意」：你可以說「完成2和3，然後幫我新增明天下午買咖啡」，機器人能自動拆解出多項指令並同時執行。
  - 支援多種意圖：新增 (Add)、修改 (Update)、完成 (Complete)、刪除 (Delete)、查詢 (Query)。
- **📊 Google Sheets 雲端同步**
  - 所有待辦事項與行事曆均自動同步至指定的 Google 試算表，方便您跨裝置檢視或備份資料。
- **⏰ 智慧定時推播與監控**
  - 每日早晨自動推播今日的待辦事項摘要。
  - **餐廳訂位監控模組**：每小時自動掃描特定餐廳（例如島語自助餐）的空位狀態，如果有位置會主動發送 Discord 通知並附上搶位連結。
- **💬 友善的互動體驗**
  - 使用精緻的對話排版，操作成功後會自動列出「當前未完成清單」，進度一目了然。

## 🛠️ 技術棧 (Technology Stack)

- **Node.js**
- **Discord.js** (Discord Bot API)
- **@google/genai** (Google Gemini SDK)
- **googleapis** (Google Sheets API)
- **node-cron** (排程自動化)
- **Playwright / Python** (網頁爬蟲模組)

## 🚀 快速開始 (Quick Start)

### 1. 安裝依賴
```bash
npm install
```

### 2. 環境變數設定
請複製專案中的 `.env.example`，將其重新命名為 `.env`，並填入以下資訊：
```env
# Discord 機器人憑證與頻道設定
DISCORD_TOKEN="YOUR_DISCORD_BOT_TOKEN"
TODO_CHANNEL_ID="YOUR_TODO_CHANNEL_ID"
CALENDAR_CHANNEL_ID="YOUR_CALENDAR_CHANNEL_ID"

# Google Gemini API Key
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"

# Google Sheets 設定
SPREADSHEET_ID="YOUR_SPREADSHEET_ID"
```

### 3. Google 服務帳號憑證
請至 Google Cloud Console 申請 Service Account，並將其 JSON 憑證檔案下載後命名為 `google-credentials.json`，放置於專案根目錄。

### 4. 啟動機器人
你可以透過內建的腳本啟動機器人（Windows 用戶可雙擊執行檔）：
```bash
# 開發環境下可直接執行
node index.js

# Windows 快捷啟動腳本
run_bot.bat
```

## 📝 指令指南 (How to use)

在設定好的 Discord 頻道中，您可以直接用語音或打字輸入任何口語化的指令：

- **新增待辦**：
  > 「明天 18:00 資訊會議」
  > 「幫我記下這週五下午兩點要回診」
- **查詢待辦**：
  > 「目前有什麼任務還沒做？」
  > 「我今天的待辦事項有哪些？」
- **完成待辦**：
  > 「1完成」
  > 「1和2完成」
- **修改待辦**：
  > 「2 修改成 開發會議」
- **刪除待辦**：
  > 「刪除 2」

*進階：一句話完成多項任務*
> 「2、3完成，另外新增明天下午三點與廠商開會」

## 📂 專案架構與重要檔案

- `index.js`: 機器人的核心主程式，負責 Discord 訊息路由與邏輯判斷。
- `bookingMonitor.js` / `fetch_inline.py`: 自動化監控餐廳訂位的模組腳本。
- `run_bot.bat`: Windows 用戶專用的啟動/重啟批次檔。
- `test_*.js`: 各式單元與整合測試腳本 (開發用)。
- `.env.example`: 環境變數範例檔。

---
*Created by [liwenchiou](https://github.com/liwenchiou) & AI Assistant.*
