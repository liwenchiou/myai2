FROM node:20-bookworm-slim

# 設定工作目錄
WORKDIR /app

# 複製 package.json 和 package-lock.json
COPY package*.json ./

# 安裝生產環境套件
RUN npm ci --only=production

# 安裝 Playwright Chromium、Chrome 及其系統依賴 (安裝 Chrome 以提供更真實的瀏覽器指紋偽裝)
RUN npx playwright install --with-deps chromium chrome

# 複製專案程式碼
COPY . .

# 設定時區為台北
ENV TZ=Asia/Taipei

# 啟動 Bot
CMD ["npm", "start"]
