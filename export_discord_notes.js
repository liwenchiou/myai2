import dotenv from 'dotenv';
import { Client, GatewayIntentBits } from 'discord.js';
import fs from 'fs';

dotenv.config();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
});

client.once('ready', async () => {
  try {
    const channel = await client.channels.fetch('1508108621760827523');
    if (channel) {
      console.log(`✅ 成功找到頻道！頻道名稱: ${channel.name} (ID: ${channel.id})`);
      
      let allMessages = [];
      let lastMessageId = null;
      let hasMore = true;

      console.log('🔄 開始抓取所有歷史訊息...');
      while (hasMore) {
        const options = { limit: 100 };
        if (lastMessageId) {
          options.before = lastMessageId;
        }

        const messages = await channel.messages.fetch(options);
        if (messages.size === 0) {
          hasMore = false;
        } else {
          allMessages.push(...messages.values());
          lastMessageId = messages.last().id;
          console.log(`已累計抓取 ${allMessages.length} 則訊息...`);
        }
      }

      // 依時間排序 (由舊到新)
      allMessages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);

      let markdownContent = `# 2026東京隨手記 (頻道 ID: 1508108621760827523)\n\n`;
      let currentDay = '';

      allMessages.forEach(msg => {
        const dateObj = new Date(msg.createdTimestamp);
        const dayStr = dateObj.toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });
        const timeStr = dateObj.toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false, hour: '2-digit', minute: '2-digit' });

        // 每天換一個新的 H2 標題
        if (dayStr !== currentDay) {
          markdownContent += `\n## 📅 ${dayStr}\n\n`;
          currentDay = dayStr;
        }

        // 處理附件 (圖片/檔案等)
        let attachmentStr = '';
        if (msg.attachments.size > 0) {
          msg.attachments.forEach(att => {
            // 若有圖片則自動轉換為 Markdown 圖片語法
            if (att.contentType && att.contentType.startsWith('image/')) {
               attachmentStr += `\n  <br><img src="${att.url}" alt="${att.name}" width="300" />`;
            } else {
               attachmentStr += `\n  <br>📎 [附件: ${att.name}](${att.url})`;
            }
          });
        }

        // 把換行處理成 Markdown 的 `<br>` 以防排版亂掉
        const safeContent = (msg.content || '').replace(/\n/g, '<br>');
        
        markdownContent += `- **[${timeStr}] ${msg.author.username}**: ${safeContent || '*(圖片或無文字內容)*'}${attachmentStr}\n`;
      });

      const outputPath = 'Tokyo_Travel_Notes_2026.md';
      fs.writeFileSync(outputPath, markdownContent, 'utf8');
      console.log(`✅ 已成功將 ${allMessages.length} 則訊息儲存為 ${outputPath}`);
    } else {
      console.log('❌ 找不到頻道');
    }
  } catch (err) {
    console.error('❌ 發生錯誤:', err);
  }
  process.exit();
});

client.login(process.env.DISCORD_TOKEN);
