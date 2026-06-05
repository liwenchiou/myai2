import dotenv from 'dotenv';
import { Client, GatewayIntentBits } from 'discord.js';

dotenv.config();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
});

client.once('ready', async () => {
  try {
    const channel = await client.channels.fetch('1508108621760827523');
    if (channel) {
      console.log(`✅ 成功找到頻道！頻道名稱: ${channel.name} (ID: ${channel.id})`);
      console.log(`--- 最近 5 筆訊息 ---`);
      const messages = await channel.messages.fetch({ limit: 5 });
      if (messages.size === 0) {
         console.log('頻道內沒有訊息。');
      } else {
         messages.forEach(msg => {
           console.log(`[${msg.author.tag}]: ${msg.content.substring(0, 100)}`);
         });
      }
    } else {
      console.log('❌ 找不到頻道 (可能機器人不在該伺服器，或沒有讀取該頻道的權限)。');
    }
  } catch (err) {
    console.error('❌ 發生錯誤:', err.message);
  }
  process.exit();
});

client.login(process.env.DISCORD_TOKEN);
