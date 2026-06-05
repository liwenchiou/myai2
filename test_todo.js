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
    console.log(`[${msg.author.username}] ${msg.content.substring(0, 100).replace(/\n/g, '\\n')}`);
  }
  process.exit(0);
});

discordClient.login(process.env.DISCORD_TOKEN);
