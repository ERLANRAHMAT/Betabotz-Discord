import { PermissionsBitField, ThreadAutoArchiveDuration } from 'discord.js';
import {
  werewolfManager,
  getGameByChannel,
  getGameByPlayer,
  createGame,
  registerPlayer,
  unregisterPlayer
} from '../../lib/werewolf/index.js';
import { buildHelpEmbed, buildAllRolesEmbed, buildStatusEmbed, escapeMd } from '../../lib/werewolf/ui.js';

async function resolveGameChannel(message) {
  const current = message.channel;

  // Jika command dipanggil di dalam thread, gunakan langsung
  if (current.isThread?.()) {
    return { channel: current, createdThread: false };
  }

  const me = message.guild?.members?.me;
  const perms = me ? current.permissionsFor?.(me) : null;
  const canThread =
    Boolean(current.threads?.create) &&
    Boolean(perms?.has(PermissionsBitField.Flags.CreatePublicThreads)) &&
    Boolean(perms?.has(PermissionsBitField.Flags.SendMessagesInThreads));

  if (canThread) {
    try {
      const hostName = escapeMd(message.author.username, 25).replace(/\\/g, '');
      const thread = await current.threads.create({
        name: `🐺 Werewolf • ${hostName}`,
        autoArchiveDuration: ThreadAutoArchiveDuration.OneHour,
        reason: `Lobi Werewolf dibuat oleh ${message.author.tag}`
      });
      return { channel: thread, createdThread: true };
    } catch {
      // Fallback ke channel utama jika pembuatan thread gagal
    }
  }

  return { channel: current, createdThread: false };
}

export default {
  prefix: 'werewolf',
  category: 'game',
  aliases: ['ww'],
  description: 'Game Werewolf 5–15 pemain dengan 13 role, thread khusus, panel Ephemeral, dan reward money.',
  werewolfManager,

  /**
   * @param {import('discord.js').Message} message
   * @param {string[]} args
   * @param {import('discord.js').Client} client
   */
  async execute(message, args, client) {
    const subCommand = args[0]?.toLowerCase();
    const invoked = message.content.trim().split(/\s+/)[0] || '!ww';
    const member = message.member || message.author;
    const userId = message.author.id;
    const channelId = message.channel.id;

    if (!subCommand || !['start', 'join', 'play', 'end', 'leave', 'role', 'roles', 'status', 'help'].includes(subCommand)) {
      return message.reply({ embeds: [buildHelpEmbed(invoked)] });
    }

    if (subCommand === 'help') {
      return message.reply({ embeds: [buildHelpEmbed(invoked)] });
    }

    if (subCommand === 'role' || subCommand === 'roles') {
      return message.reply({ embeds: [buildAllRolesEmbed()] });
    }

    // === START ===
    if (subCommand === 'start') {
      const activeGame = getGameByPlayer(userId);
      if (activeGame) {
        return message.reply(`❗ Kamu masih terdaftar di game Werewolf lain (<#${activeGame.channel.id}>). Keluar atau selesaikan dulu!`);
      }
      if (getGameByChannel(channelId)) {
        return message.reply('❗ Sudah ada lobi/game Werewolf aktif di channel ini.');
      }

      const { channel: gameChannel, createdThread } = await resolveGameChannel(message);
      if (getGameByChannel(gameChannel.id)) {
        return message.reply('❗ Sudah ada lobi/game Werewolf aktif di thread ini.');
      }

      const game = createGame({
        client: message.client || client,
        channel: gameChannel,
        initiator: member
      });
      game.addPlayer(member);
      registerPlayer(userId, gameChannel.id);
      await game.openLobby();

      if (createdThread) {
        return message.reply(`🐺 Lobi Werewolf dibuka di thread <#${gameChannel.id}>! Klik **Gabung** di sana untuk ikut bermain.`);
      }
      return;
    }

    // === STATUS ===
    if (subCommand === 'status') {
      const game = getGameByChannel(channelId) || getGameByPlayer(userId);
      if (!game) return message.reply('❌ Tidak ada game Werewolf aktif.');
      return message.reply({ embeds: [buildStatusEmbed(game)] });
    }

    // === JOIN ===
    if (subCommand === 'join') {
      const game = getGameByChannel(channelId);
      if (!game || game.state !== 'LOBBY') {
        return message.reply('❌ Tidak ada lobi aktif di channel ini. Jika game berjalan di thread, bergabunglah langsung lewat tombol di thread tersebut!');
      }
      const existing = getGameByPlayer(userId);
      if (existing && existing.channel.id !== game.channel.id) {
        return message.reply(`❗ Kamu masih terdaftar di game lain (<#${existing.channel.id}>).`);
      }

      const res = game.addPlayer(member);
      if (!res.success) return message.reply(`❗ ${res.message}`);
      registerPlayer(userId, game.channel.id);
      await game.refreshLobbyMessage();
      return message.reply('✅ Berhasil bergabung ke lobi!');
    }

    // === LEAVE ===
    if (subCommand === 'leave') {
      const game = getGameByChannel(channelId) || getGameByPlayer(userId);
      if (!game) return message.reply('❌ Tidak ada lobi aktif.');
      const res = game.removePlayer(userId);
      if (!res.success) return message.reply(`❗ ${res.message}`);
      unregisterPlayer(userId, game.channel.id);
      await game.refreshLobbyMessage();
      return message.reply('✅ Kamu berhasil keluar dari lobi.');
    }

    // === PLAY ===
    if (subCommand === 'play') {
      const game = getGameByChannel(channelId) || getGameByPlayer(userId);
      if (!game) return message.reply('❌ Tidak ada lobi aktif.');
      if (game.initiatorId !== userId) return message.reply('❌ Hanya pembuat lobi (Host) yang bisa memulai game.');
      const res = await game.start();
      if (!res.success) return message.reply(`❌ ${res.message}`);
      return;
    }

    // === END ===
    if (subCommand === 'end') {
      const game = getGameByChannel(channelId) || getGameByPlayer(userId);
      if (!game) return message.reply('❌ Tidak ada lobi/game aktif.');

      const isAdmin =
        message.member?.permissions?.has(PermissionsBitField.Flags.ManageGuild) ||
        message.member?.permissions?.has(PermissionsBitField.Flags.ManageMessages) ||
        message.member?.permissions?.has(PermissionsBitField.Flags.Administrator);

      if (game.initiatorId !== userId && !isAdmin) {
        return message.reply('❌ Hanya pembuat lobi (Host) atau Admin/Moderator yang bisa menghentikan game.');
      }

      await game.cancel(`❌ Game Werewolf dihentikan oleh **${escapeMd(message.author.username)}**.`);
      return message.reply('✅ Game Werewolf berhasil dihentikan & dibersihkan.');
    }
  }
};
