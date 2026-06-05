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

  // 0. 手動查詢島語訂位功能
  if (message.content.trim() === '查詢島語') {
    // 檢查頻道是否允許查詢，若要限制可在這裡判斷
    await message.channel.send('🔍 正在手動查詢島語訂位，請稍候...');
    try {
      const results = await checkIslandBuffet();
      let replyMsg = '';
      
      if (results.length === 1 && results[0].error === '403') {
        replyMsg = `⚠️ **被島語擋住了 (403 Forbidden)**\n請稍後再試，或點擊連結手動確認:\nhttps://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3/-OfXjSw3386qiY1yTpOZ`;
      } else {
        const availableDates = results.filter((res) => res.hasSeats);
        if (availableDates.length > 0) {
          replyMsg = `🔥 **【島語手動查詢結果】** 🔥\n\n為您偵測到 **桃園台茂店 (6人 / 每週五中午時段)** 以下日期有空位：\n\n`;
          availableDates.forEach((res) => {
            const sourceTag = res.source ? `[${res.source}] ` : "";
            replyMsg += `📅 **${res.date}: ✅ ${sourceTag}有位子！** 時段: ${res.times.join(", ")}\n`;
          });
          
          // 依來源分別列出訂位連結
          const inlineResults = results.filter(r => r.hasSeats && r.source && r.source.includes('inline'));
          const eztableResults = results.filter(r => r.hasSeats && r.source === 'EZTABLE');
          replyMsg += '\n🔥 **手刀搶位連結**:\n';
          if (inlineResults.length > 0) {
            replyMsg += `📌 inline: https://inline.app/booking/-NeqTSgDQOAYi30lg4a7:inline-live-3/-OfXjSw3386qiY1yTpOZ?groupSize=6\n`;
          }
          if (eztableResults.length > 0) {
            replyMsg += `📌 EZTABLE: ${eztableResults[0].link}\n`;
          }
        } else {
          replyMsg += '💡 目前查詢日期（每週五中午）均已全數額滿。';
        }
      }

      await message.channel.send(replyMsg);
    } catch (error) {
      console.error('島語手動查詢錯誤:', error);
      await message.channel.send(`❌ 島語查詢過程發生錯誤: ${error.message}`);
    }

    // 2. 查詢隱覓鐵板燒已取消，僅保留島語查詢。
    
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
