@echo off
title Discord Gemini To-Do Bot
chcp 65001 > nul
cls

echo ======================================================
echo       Discord Gemini To-Do Bot 啟動器
echo ======================================================

:: 檢查 .env 檔案是否存在
if not exist .env (
    echo [錯誤] 找不到 .env 檔案！
    echo 請複製 .env.example 並命名為 .env，然後填入您的金鑰。
    echo.
    pause
    exit /b
)

:: 檢查 google-credentials.json 檔案是否存在
if not exist google-credentials.json (
    echo [警告] 找不到 google-credentials.json 服務帳戶金鑰檔！
    echo 請前往 Google Cloud Console 下載服務帳戶的 JSON 金鑰，
    echo 並將其放到專案根目錄下，命名為 google-credentials.json。
    echo.
    pause
)

:start
echo.
echo [%date% %time%] 🚀 正在啟動 Node.js 機器人...
node index.js
echo.
echo [%date% %time%] ⚠️ 機器人已意外停止運行！
echo 將在 5 秒後自動重啟...
timeout /t 5 > nul
goto start
