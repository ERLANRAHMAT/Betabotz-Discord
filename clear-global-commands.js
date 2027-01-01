import { REST } from '@discordjs/rest';
import { Routes } from 'discord.js';
import config from './config.js';


// Pastikan DISCORD_BOT_TOKEN dan DISCORD_CLIENT_ID sudah diisi di .env.
const token = config.token;
const clientId = config.clientId; 

if (!token || !clientId) {
    console.error("Harap isi DISCORD_BOT_TOKEN dan DISCORD_CLIENT_ID di file .env.");
    process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(token);

(async () => {
    try {
        console.log(`Memulai proses pembersihan slash command global...`);

        await rest.put(
            Routes.applicationCommands(clientId),
            { body: [] },
        );

        console.log(`✅ Berhasil menghapus semua slash command global.`);
    } catch (error) {
        console.error("Gagal membersihkan command:", error);
    }
})();