      const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
      const currentWeekday = weekdays[new Date().getDay()];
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
          await channel.send(`⚠️ **【島語訂位監控警告】**\n背景自動巡邏目前被島語的防爬蟲機制 (WAF) 暫時擋住了！\n我會繼續在背景不斷嘗試，但如果您很急，可以先手動點擊這裡查看：\nhttps://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3/-OfXjSw3386qiY1yTpOZ`);
        }
      } else {
        if (isIslandBlocked) {
          isIslandBlocked = false;
          await channel.send(`✅ **【島語訂位監控恢復】**\n防爬蟲機制已解除或代理生效，自動巡邏已恢復正常運作！`);
        }
        
        const availableDates = results.filter((res) => res.hasSeats);
        if (availableDates.length > 0) {
          let msg = `🔥 **【島語訂位驚喜發現！】** 🔥\n\n親愛的主人，為您偵測到 **桃園台茂店 (6人 / 每週五中午時段)** 以下日期有空位：\n\n`;
          availableDates.forEach((res) => {
            const sourceTag = res.source ? \`[${res.source}] \` : "";
            msg += `📅 **${res.date}: ✅ ${sourceTag}有位子！** 時段: ${res.times.join(", ")}\n`;
          });
          // 依來源分別列出訂位連結
          const inlineDates = availableDates.filter(r => r.source && r.source.includes('inline'));
          const eztableDates = availableDates.filter(r => r.source === 'EZTABLE');
          msg += '\n🚀 **手刀搶位連結**:\n';
          if (inlineDates.length > 0) {
            msg += `📌 inline: https://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3/-OfXjSw3386qiY1yTpOZ?groupSize=6\n`;
          }
          if (eztableDates.length > 0) {
            msg += `📌 EZTABLE: ${eztableDates[0].link}\n`;
          }
          msg += '\n*(本通知由系統自動監控發出)*';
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

discordClient.once('ready', () => {
  console.log(`\x1b[32m[上線] 機器人登入成功！登入帳號：${discordClient.user.tag}\x1b[0m`);
  console.log(`請在指定的 Discord 文字頻道中發送訊息，ID 為：${process.env.TODO_CHANNEL_ID}`);
  // 上線時主動初始化試算表
  ensureTodoSheet();

  // 啟動每日簡報排程
  initializeDailyBriefing();

  // 啟動島語訂位每小時掃描監控
  initializeBookingMonitor();
});

/**
 * 處理來自 To-Do 對話頻道的自然語言請求
 */
async function handleTodoMessage(message) {
  const userRawText = message.content.trim();
  if (!userRawText) return;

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
    const currentWeekday = weekdays[new Date().getDay()];
    const timePromptReference = `SYSTEM_CURRENT_TIME: ${taipeiCurrentTime} 星期${currentWeekday}`;

    // 使用 Gemini 進行意圖抽取
    const geminiResponse = await generateContentWithRetry({
      model: 'gemini-2.5-flash',
      contents: \`請根據下方的系統時間基準值，解析使用者的輸入意圖。
 
【時間基準】
${timePromptReference}
 
【使用者輸入文字】
${userRawText}\`,
      config: {
        systemInstruction: '你是一個精準的中文待辦事項語意解析模組。你的職責是解構使用者的自然語言，轉換成標準的 JSON 格式。請勿在 JSON 以外加上任何解釋字眼。',
        responseMimeType: 'application/json',
        responseSchema: intentSchema
      }
    });
