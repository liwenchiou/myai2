import { Client, GatewayIntentBits } from 'discord.js';
import dotenv from 'dotenv';
dotenv.config();

const discordClient = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ]
});

discordClient.once('ready', async () => {
  const channel = await discordClient.channels.fetch(process.env.TODO_CHANNEL_ID);
  const messages = await channel.messages.fetch({ limit: 10 });
  for (const [id, msg] of messages) {
    if (msg.author.id === discordClient.user.id && (msg.content.includes('未完成待辦清單') || msg.content.includes('今日未完成待辦簡報'))) {
        console.log("-----------------------");
        console.log(`Found message with ID ${id}`);
        console.log(msg.content);
        console.log("-----------------------");
        const lines = msg.content.split('\n');
        for (const line of lines) {
            const match = line.match(/^\s*(\d+)\.\s*⬜\s*`([^`]+)`/);
            if (match) {
                console.log(`Matched: index ${match[1]}, content: ${match[2]}`);
            }
        }
    }
  }
  process.exit(0);
});

discordClient.login(process.env.DISCORD_TOKEN);
