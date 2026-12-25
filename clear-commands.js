import { REST } from '@discordjs/rest';
import { Routes } from 'discord.js';
import config from './config.js';



// Pastikan DISCORD_BOT_TOKEN, DISCORD_CLIENT_ID, dan DISCORD_GUILD_ID sudah diisi di .env.
const token = config.token;
const clientId = config.clientId; 
const guildId = config.guildID;

if (!token || !clientId || !guildId) {
    console.error(
        "Harap isi DISCORD_BOT_TOKEN, DISCORD_CLIENT_ID, dan DISCORD_GUILD_ID di file .env.",
    );
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

(async () => {
    try {
        console.log(`Memulai proses pembersihan slash command untuk guild: ${guildId}`);
        await rest.put(
            Routes.applicationGuildCommands(clientId, guildId),
            { body: [] },
        );

        console.log(`✅ Berhasil menghapus semua slash command dari guild.`);
    } catch (error) {
        console.error("Gagal membersihkan command:", error);
    }
})();