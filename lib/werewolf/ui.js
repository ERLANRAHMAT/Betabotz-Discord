import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder
} from 'discord.js';
import { getRolesByTeam, TEAM_META, TEAMS, getAuraBadge } from './roles.js';
import { MAX_PLAYERS, MIN_PLAYERS, summarizeRolePlan } from './roleScaler.js';
import { formatMoney } from './rewardManager.js';

export function escapeMd(raw, maxLen = 40) {
  const clean = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'Player';
  const truncated = clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
  return truncated.replace(/([\\*_`~|[\]()])/g, '\\$1');
}

export function safeLabel(raw, maxLen = 100) {
  const clean = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'Player';
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function tsRel(ms) {
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

export function buildHelpEmbed(prefix = '!ww') {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('🐺 Panduan Game Werewolf')
    .setDescription(
      'Permainan berjalan di **Thread khusus** dengan **panel tombol Ephemeral** — jadi aman meskipun DM kamu tertutup!'
    )
    .addFields(
      { name: `\`${prefix} start\``, value: 'Membuat lobi permainan baru (5–15 pemain).', inline: true },
      { name: `\`${prefix} join\``, value: 'Gabung ke lobi aktif (atau klik tombol).', inline: true },
      { name: `\`${prefix} leave\``, value: 'Keluar dari lobi sebelum mulai.', inline: true },
      { name: `\`${prefix} play\``, value: 'Mulai permainan (khusus Host).', inline: true },
      { name: `\`${prefix} end\``, value: 'Batalkan lobi/game (Host / Admin).', inline: true },
      { name: `\`${prefix} status\``, value: 'Cek fase & pemain yang masih hidup.', inline: true },
      { name: `\`${prefix} role\``, value: 'Lihat seluruh 13 role & mekanismenya.', inline: true }
    )
    .setFooter({ text: 'Reward: hingga Rp 3.000.000 (full team hidup) • Mati duluan gacha mulai Rp 10.000' });
}

export function buildAllRolesEmbed() {
  const formatTeam = (teamKey) =>
    getRolesByTeam(teamKey)
      .map((r) => `${r.emoji} **${r.name}** — ${r.shortDesc}`)
      .join('\n');

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('📜 Daftar 13 Peran Werewolf')
    .setDescription(
      'Komposisi role otomatis menyesuaikan jumlah pemain (5–15 orang).\n\n' +
      `**🐺 Tim Werewolf**\n${formatTeam(TEAMS.WEREWOLF)}\n\n` +
      `**🏡 Tim Villager**\n${formatTeam(TEAMS.VILLAGER)}\n\n` +
      `**🃏 Netral**\n${formatTeam(TEAMS.JESTER)}`
    )
    .setFooter({ text: 'Seer hanya melihat Aura Tim (Baik / Jahat / Tidak Jelas) • Guardian lindungi diri maks 1x • Angel revive 2x' });
}

export function buildLobbyEmbed(game) {
  const players = Array.from(game.players.values());
  const listText = players.length > 0
    ? players
        .map((p, idx) => `${idx + 1}. ${escapeMd(p.username)}${p.id === game.initiatorId ? ' *(Host)*' : ''}`)
        .join('\n')
    : '*Belum ada pemain.*';

  const revealText = game.settings.revealRoleOnDeath ? 'ON (role dibuka)' : 'OFF (tersembunyi)';
  const needed = Math.max(0, MIN_PLAYERS - players.length);
  const statusLine = needed > 0
    ? `⏳ Butuh **${needed}** pemain lagi untuk mulai.`
    : '✅ Siap dimulai oleh Host!';

  return new EmbedBuilder()
    .setColor(0xf1c40f)
    .setTitle('🐺 Lobi Werewolf Dibuka!')
    .setDescription(
      `Host: **${escapeMd(game.initiatorName)}**\n` +
      `${statusLine}\n` +
      `⚙️ **Reveal Role saat Mati:** \`${revealText}\`\n` +
      `🕒 Lobi otomatis ditutup ${tsRel(game.lobbyExpiresAt)} jika belum dimulai.`
    )
    .addFields({
      name: `👥 Pemain (${players.length}/${MAX_PLAYERS})`,
      value: listText.slice(0, 1024)
    })
    .setFooter({ text: 'Klik tombol di bawah (atau ketik !ww join) • Semua aksi rahasia via tombol Ephemeral.' });
}

export function buildLobbyButtons(game, disabled = false) {
  const isReady = game.players.size >= MIN_PLAYERS;
  const revealLabel = game.settings.revealRoleOnDeath ? 'Reveal: ON' : 'Reveal: OFF';

  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${game.prefix}join`)
      .setLabel('Gabung')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled || game.players.size >= MAX_PLAYERS),
    new ButtonBuilder()
      .setCustomId(`${game.prefix}leave`)
      .setLabel('Keluar')
      .setEmoji('🚪')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${game.prefix}play`)
      .setLabel('Mulai')
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled || !isReady),
    new ButtonBuilder()
      .setCustomId(`${game.prefix}role_preview`)
      .setLabel('Role Aktif')
      .setEmoji('📋')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled)
  );

  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${game.prefix}toggle_reveal`)
      .setLabel(revealLabel)
      .setEmoji('⚙️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${game.prefix}cancel`)
      .setLabel('Batalkan Lobi')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );

  return [row1, row2];
}

export function buildRolePreviewEmbed(playerCount) {
  const effective = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, playerCount));
  const lines = summarizeRolePlan(effective);
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`📋 Komposisi Role (${effective} Pemain)`)
    .setDescription(lines.join('\n'))
    .setFooter({
      text: playerCount < MIN_PLAYERS
        ? `Saat ini ${playerCount} pemain — contoh di atas untuk minimal ${MIN_PLAYERS} pemain.`
        : 'Peran akan diacak otomatis saat Host menekan Mulai.'
    });
}

export function buildGameStartEmbed(game) {
  const aliveList = Array.from(game.players.values())
    .map((p, i) => `${i + 1}. ${escapeMd(p.username)}`)
    .join('\n');

  const roleSummary = summarizeRolePlan(game.players.size)
    .map((line) => line.split(' — ')[0])
    .join('\n');

  return new EmbedBuilder()
    .setColor(0x34495e)
    .setTitle('🐺 Permainan Werewolf Dimulai!')
    .setDescription(
      `Sebanyak **${game.players.size}** pemain telah mendapatkan peran rahasia.\n` +
      `Klik tombol **🎭 Peran & Aksi** di pesan fase untuk melihat peranmu secara privat (tanpa perlu DM)!\n\n` +
      `Malam pertama dimulai ${tsRel(game.phaseEndsAt)}.`
    )
    .addFields(
      { name: '👥 Peserta', value: aliveList.slice(0, 1024), inline: true },
      { name: '📜 Role Aktif', value: roleSummary.slice(0, 1024), inline: true }
    )
    .setFooter({ text: `Reveal role saat mati: ${game.settings.revealRoleOnDeath ? 'ON' : 'OFF'}` });
}

export function buildPanelButtonRow(game, label = 'Peran & Aksi', customAction = 'open_panel', emoji = '🎭', style = ButtonStyle.Primary, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${game.prefix}${customAction}`)
        .setLabel(label)
        .setEmoji(emoji)
        .setStyle(style)
        .setDisabled(disabled)
    )
  ];
}

export function buildNightEmbed(game, endsAt, pendingCount) {
  const aliveCount = game.getAlivePlayers().length;
  return new EmbedBuilder()
    .setColor(0x2c3e50)
    .setTitle(`🌙 Malam Hari Ke-${game.day}`)
    .setDescription(
      `Desa terlelap. Semua pemain yang memiliki peran malam silakan klik **🎭 Peran & Aksi** di bawah.\n\n` +
      `⏳ Berakhir ${tsRel(endsAt)}\n` +
      `👥 Pemain hidup: **${aliveCount}** • Menunggu aksi: **${pendingCount}**\n` +
      `*(Malam berakhir lebih cepat jika semua peran aktif sudah memilih.)*`
    )
    .setFooter({ text: 'Semua pilihan bersifat rahasia (Ephemeral) dan tidak terlihat pemain lain.' });
}

export function buildWitchPhaseEmbed(game, endsAt) {
  return new EmbedBuilder()
    .setColor(0x8e44ad)
    .setTitle(`🧪 Giliran Witch (Malam Ke-${game.day})`)
    .setDescription(
      `Seseorang dengan jubah ungu masih terjaga di balik kegelapan...\n` +
      `Jika kamu **Witch**, klik tombol di bawah untuk mengambil keputusan.\n\n` +
      `⏳ Berakhir ${tsRel(endsAt)}`
    )
    .setFooter({ text: 'Bisa menggunakan 1 ramuan per malam: Heal atau Poison.' });
}

export function buildAngelPhaseEmbed(game, victimCount, contextLabel, endsAt) {
  return new EmbedBuilder()
    .setColor(0xecf0f1)
    .setTitle(`🕊️ Keputusan Angel (${contextLabel})`)
    .setDescription(
      `Terjadi **${victimCount} korban jiwa**! Peran korban **ditahan sementara** sampai Angel selesai memutuskan.\n` +
      `Jika kamu **Angel**, klik tombol di bawah.\n\n` +
      `⏳ Berakhir ${tsRel(endsAt)}`
    )
    .setFooter({ text: 'Pemain lain harap menunggu keputusan Angel.' });
}

export function buildHunterPhaseEmbed(game, hunterName, endsAt) {
  return new EmbedBuilder()
    .setColor(0xd35400)
    .setTitle('🎯 Tembakan Terakhir Hunter!')
    .setDescription(
      `**${escapeMd(hunterName)}** ternyata seorang **Hunter**! Sebelum mengembuskan napas terakhir, ia menarik pelatuk...\n\n` +
      `⏳ Menunggu pilihan target ${tsRel(endsAt)}`
    )
    .setFooter({ text: 'Jika tidak memilih tepat waktu, peluru akan hangus.' });
}

export function buildDayEmbed(game, storyLines, endsAt, skipCount, skipNeeded) {
  const aliveList = game.getAlivePlayers()
    .map((p) => escapeMd(p.username))
    .join(', ');

  return new EmbedBuilder()
    .setColor(0xf1c40f)
    .setTitle(`☀️ Pagi Hari Ke-${game.day}`)
    .setDescription(
      `${storyLines.join('\n')}\n\n` +
      `🗣️ **Diskusi dimulai!** Diskusikan siapa yang mencurigakan.\n` +
      `⏳ Sesi voting dimulai ${tsRel(endsAt)}\n` +
      `⏩ Vote langsung voting: **${skipCount}/${skipNeeded}**`
    )
    .addFields({
      name: `👥 Pemain Hidup (${game.getAlivePlayers().length})`,
      value: (aliveList || '*Tidak ada*').slice(0, 1024)
    })
    .setFooter({ text: 'Gunakan tombol "Peran & Aksi" kapan saja untuk melihat peran, tim, atau catatan terawangan.' });
}

export function buildDayButtons(game, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${game.prefix}skip_day`)
        .setLabel('Langsung Voting')
        .setEmoji('⚖️')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(disabled),
      new ButtonBuilder()
        .setCustomId(`${game.prefix}open_panel`)
        .setLabel('Peran & Aksi')
        .setEmoji('🎭')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

export function buildVotingEmbed(game, endsAt, votedCount, aliveCount) {
  return new EmbedBuilder()
    .setColor(0xe67e22)
    .setTitle(`⚖️ Voting Hari Ke-${game.day}`)
    .setDescription(
      `Pilih **1 pemain** untuk digantung, atau pilih **Abstain** jika belum yakin.\n\n` +
      `⏳ Berakhir ${tsRel(endsAt)}\n` +
      `📊 Sudah memilih: **${votedCount}/${aliveCount}** pemain hidup`
    )
    .setFooter({ text: 'Suara Mayor dihitung 2x secara rahasia • Voting otomatis selesai jika semua sudah memilih.' });
}

export function buildVotingComponents(game, alivePlayers, disabled = false) {
  const options = alivePlayers.slice(0, 24).map((p) => ({
    label: safeLabel(p.username),
    description: 'Vote untuk menggantung pemain ini',
    value: p.id
  }));
  options.push({
    label: 'Abstain (Tidak Memilih)',
    description: 'Lewati voting putaran ini',
    value: 'abstain',
    emoji: '⏭️'
  });

  return [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${game.prefix}vote_select`)
        .setPlaceholder('Pilih pemain untuk digantung...')
        .addOptions(options)
        .setDisabled(disabled)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${game.prefix}open_panel`)
        .setLabel('Peran & Aksi')
        .setEmoji('🎭')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disabled)
    )
  ];
}

export function buildStatusEmbed(game) {
  const alive = game.getAlivePlayers();
  const dead = Array.from(game.players.values()).filter((p) => !p.isAlive);

  return new EmbedBuilder()
    .setColor(0x3498db)
    .setTitle(`📊 Status Werewolf • Hari Ke-${game.day}`)
    .addFields(
      { name: 'Fase', value: `\`${game.state}\``, inline: true },
      { name: 'Pemain Hidup', value: `${alive.length}/${game.players.size}`, inline: true },
      { name: 'Reveal Role', value: game.settings.revealRoleOnDeath ? 'ON' : 'OFF', inline: true },
      {
        name: `🟢 Hidup (${alive.length})`,
        value: alive.map((p) => escapeMd(p.username)).join(', ').slice(0, 1024) || '-'
      },
      {
        name: `💀 Gugur (${dead.length})`,
        value: dead.map((p) => {
          const base = escapeMd(p.username);
          return game.settings.revealRoleOnDeath ? `${base} (${p.role.emoji} ${p.role.name})` : base;
        }).join(', ').slice(0, 1024) || '-'
      }
    );
}

/**
 * Membangun panel ephemeral privat untuk seorang pemain sesuai fase saat ini.
 */
export function buildPlayerPanel(game, player) {
  const role = player.role;
  const meta = TEAM_META[role.team] || { color: 0x5865f2, label: role.team, goal: '' };
  const lines = [
    `**Peranmu:** ${role.emoji} **${role.name}** *(${meta.label})*`,
    `**Status:** ${player.isAlive ? '🟢 Masih Hidup' : '💀 Gugur'}`,
    '',
    role.description
  ];

  // Rekan sesama tim Werewolf (Werewolf, Alpha Wolf, Sorcerer)
  if (role.seesWolfTeam) {
    const teammates = Array.from(game.players.values())
      .filter((p) => p.role?.team === TEAMS.WEREWOLF && p.id !== player.id)
      .map((p) => `${p.role.emoji} **${escapeMd(p.username)}** (${p.role.name}${p.isAlive ? '' : ' • mati'})`);
    lines.push('', teammates.length > 0
      ? `**🐺 Rekan Tim Werewolf:**\n${teammates.join('\n')}`
      : '**🐺 Rekan Tim Werewolf:** *Tidak ada (kamu sendiri).*');
  }

  // Info pasangan Cupid (Lovers)
  if (player.extras?.loverId) {
    const partner = game.players.get(player.extras.loverId);
    if (partner) {
      lines.push('', `**💘 Pasangan Lovers:** **${escapeMd(partner.username)}** *(${partner.isAlive ? 'hidup' : 'gugur'})*`);
    }
  }

  // Info sisa charge / kondisi peran
  const chargeNotes = [];
  if (role.id === 'shooter') chargeNotes.push(`Peluru tersisa: **${player.extras.bullets ?? 0}**`);
  if (role.id === 'witch') chargeNotes.push(`Heal: **${player.extras.heals ?? 0}** • Poison: **${player.extras.poisons ?? 0}**`);
  if (role.id === 'angel') chargeNotes.push(`Kesempatan Revive: **${player.extras.revives ?? 0}**`);
  if (role.id === 'guardian') chargeNotes.push(`Proteksi diri sendiri: **${player.extras.selfProtectUsed ? 'Sudah dipakai' : 'Tersedia (1x)'}**`);
  if (chargeNotes.length > 0) {
    lines.push('', `**📦 Status Kemampuan:** ${chargeNotes.join(' | ')}`);
  }

  // Riwayat terawangan Seer / Sorcerer
  if (Array.isArray(player.investigationLog) && player.investigationLog.length > 0) {
    lines.push('', '**📜 Catatan Terawangan:**');
    for (const entry of player.investigationLog.slice(-6)) {
      lines.push(`• Malam ${entry.day}: **${escapeMd(entry.name)}** → ${entry.result}`);
    }
  }

  const embed = new EmbedBuilder()
    .setColor(meta.color)
    .setTitle(`🎭 Kartu Peran: ${role.name} ${role.emoji}`)
    .setDescription(lines.join('\n'));

  const components = [];

  if (!player.isAlive) {
    embed.setFooter({ text: 'Kamu sudah gugur — kamu tetap bisa menonton jalannya permainan!' });
    return { embeds: [embed], components };
  }

  // Aksi Night Stage 1
  if (game.state === 'NIGHT' && game.canPlayerActStage1(player)) {
    const aliveOthers = game.getAlivePlayers().filter((p) => p.id !== player.id);

    if (role.id === 'werewolf' || role.id === 'alpha_wolf') {
      const targets = aliveOthers.filter((p) => p.role.team !== TEAMS.WEREWOLF);
      if (targets.length > 0) {
        const opts = targets.map((p) => ({ label: safeLabel(p.username), value: p.id }));
        opts.push({ label: 'Lewati / Ikut Suara Tim', value: 'skip', emoji: '⏭️' });
        components.push(
          new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(`${game.prefix}night_act`)
              .setPlaceholder('Pilih warga untuk dimangsa malam ini...')
              .addOptions(opts)
          )
        );
      }
    } else if (role.id === 'sorcerer') {
      const targets = aliveOthers.filter((p) => p.role.team !== TEAMS.WEREWOLF);
      if (targets.length > 0) {
        components.push(
          new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(`${game.prefix}night_act`)
              .setPlaceholder('Pilih pemain untuk diterawang role aslinya...')
              .addOptions(targets.map((p) => ({ label: safeLabel(p.username), value: p.id })))
          )
        );
      }
    } else if (role.id === 'seer') {
      if (aliveOthers.length > 0) {
        components.push(
          new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(`${game.prefix}night_act`)
              .setPlaceholder('Pilih pemain untuk diterawang auranya...')
              .addOptions(aliveOthers.map((p) => ({ label: safeLabel(p.username), value: p.id })))
          )
        );
      }
    } else if (role.id === 'guardian') {
      const candidates = player.extras.selfProtectUsed
        ? aliveOthers
        : game.getAlivePlayers();
      const opts = candidates.slice(0, 24).map((p) => ({
        label: safeLabel(p.id === player.id ? `${p.username} (Diri Sendiri — 1x)` : p.username),
        value: p.id
      }));
      opts.push({ label: 'Tidak Melindungi Malam Ini', value: 'skip', emoji: '⏭️' });
      components.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`${game.prefix}night_act`)
            .setPlaceholder('Pilih pemain untuk dilindungi...')
            .addOptions(opts)
        )
      );
    } else if (role.id === 'shooter') {
      const opts = aliveOthers.slice(0, 24).map((p) => ({ label: safeLabel(p.username), value: p.id }));
      opts.push({ label: 'Simpan Peluru (Lewati)', value: 'skip', emoji: '⏭️' });
      components.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`${game.prefix}night_act`)
            .setPlaceholder('Pilih target tembakan atau simpan peluru...')
            .addOptions(opts)
        )
      );
    } else if (role.id === 'cupid') {
      const allAlive = game.getAlivePlayers().slice(0, 25);
      if (allAlive.length >= 2) {
        components.push(
          new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(`${game.prefix}cupid_act`)
              .setPlaceholder('Pilih tepat 2 pemain untuk dijodohkan...')
              .setMinValues(2)
              .setMaxValues(2)
              .addOptions(allAlive.map((p) => ({
                label: safeLabel(p.id === player.id ? `${p.username} (Diri Sendiri)` : p.username),
                value: p.id
              })))
          )
        );
      }
    }
    embed.setFooter({ text: 'Pilih aksi malammu sebelum waktu habis!' });
  } else if (game.state === 'NIGHT' && player.nightSubmitted) {
    embed.setFooter({ text: '✅ Aksi malammu sudah tercatat. Tunggu fajar tiba.' });
  } else if (game.state === 'NIGHT' && role.id === 'witch') {
    embed.setFooter({ text: 'Giliran Witch dibuka sesaat setelah target Werewolf ditentukan.' });
  } else {
    embed.setFooter({ text: `Tujuan: ${meta.goal}` });
  }

  return { embeds: [embed], components };
}

export function buildWitchActionPanel(game, witch, wolfTargetPlayer) {
  const desc = [];
  if (witch.extras.heals > 0 && wolfTargetPlayer) {
    const isSelf = wolfTargetPlayer.id === witch.id;
    desc.push(
      isSelf
        ? '🚨 Malam ini Werewolf menyerang **DIRIMU SENDIRI**!'
        : `🩸 Malam ini Werewolf menyerang **${escapeMd(wolfTargetPlayer.username)}**!`
    );
  } else if (witch.extras.heals > 0) {
    desc.push('🌙 Malam ini tidak ada serangan Werewolf.');
  } else {
    desc.push('*(Ramuan Heal sudah habis digunakan.)*');
  }

  desc.push(
    '',
    `📦 Sisa ramuan: **Heal: ${witch.extras.heals}** • **Poison: ${witch.extras.poisons}**`,
    'Kamu hanya bisa memakai **maksimal 1 ramuan** malam ini.'
  );

  const embed = new EmbedBuilder()
    .setColor(0x8e44ad)
    .setTitle('🧪 Pilihan Ramuan Witch')
    .setDescription(desc.join('\n'));

  const components = [];
  const btnRow = new ActionRowBuilder();

  if (witch.extras.heals > 0 && wolfTargetPlayer) {
    btnRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`${game.prefix}witch_heal`)
        .setLabel(`Selamatkan ${safeLabel(wolfTargetPlayer.username, 25)}`)
        .setEmoji('🧪')
        .setStyle(ButtonStyle.Success)
    );
  }

  btnRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`${game.prefix}witch_skip`)
      .setLabel('Lewati Malam Ini')
      .setEmoji('⏭️')
      .setStyle(ButtonStyle.Secondary)
  );
  components.push(btnRow);

  if (witch.extras.poisons > 0) {
    const targets = game.getAlivePlayers().filter((p) => p.id !== witch.id).slice(0, 25);
    if (targets.length > 0) {
      components.push(
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`${game.prefix}witch_poison`)
            .setPlaceholder('☠️ Atau pilih 1 pemain untuk diracuni...')
            .addOptions(targets.map((p) => ({ label: safeLabel(p.username), value: p.id })))
        )
      );
    }
  }

  return { embeds: [embed], components };
}

export function buildAngelActionPanel(game, angel, pendingVictims) {
  const victimList = pendingVictims.map((v) => `• **${escapeMd(v.username)}**`).join('\n');
  const embed = new EmbedBuilder()
    .setColor(0xecf0f1)
    .setTitle('🕊️ Gunakan Kekuatan Angel?')
    .setDescription(
      `Korban yang baru saja tumbang *(peran masih rahasia)*:\n${victimList}\n\n` +
      `Sisa kesempatan revive: **${angel.extras.revives}**`
    );

  const components = [];
  if (pendingVictims.length === 1) {
    const v = pendingVictims[0];
    components.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${game.prefix}angel_revive:${v.id}`)
          .setLabel(`Hidupkan ${safeLabel(v.username, 30)}`)
          .setEmoji('✨')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`${game.prefix}angel_skip`)
          .setLabel('Jangan Gunakan')
          .setEmoji('⏭️')
          .setStyle(ButtonStyle.Secondary)
      )
    );
  } else {
    components.push(
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`${game.prefix}angel_select`)
          .setPlaceholder('Pilih 1 korban untuk dihidupkan kembali...')
          .addOptions(
            pendingVictims.slice(0, 24).map((v) => ({
              label: `Hidupkan ${safeLabel(v.username, 80)}`,
              value: v.id
            }))
          )
      ),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`${game.prefix}angel_skip`)
          .setLabel('Jangan Gunakan / Selesai')
          .setEmoji('⏭️')
          .setStyle(ButtonStyle.Secondary)
      )
    );
  }

  return { embeds: [embed], components };
}

export function buildHunterActionPanel(game, hunter) {
  const targets = game.getAlivePlayers().filter((p) => p.id !== hunter.id).slice(0, 25);
  const embed = new EmbedBuilder()
    .setColor(0xd35400)
    .setTitle('🎯 Tembakan Terakhir Hunter')
    .setDescription('Pilih 1 pemain hidup untuk ikut bersamamu!');

  const components = [
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${game.prefix}hunter_shot`)
        .setPlaceholder('Pilih target tembakan...')
        .addOptions(targets.map((p) => ({ label: safeLabel(p.username), value: p.id })))
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${game.prefix}hunter_skip`)
        .setLabel('Tidak Menembak')
        .setStyle(ButtonStyle.Secondary)
    )
  ];

  return { embeds: [embed], components };
}

export function buildEndGameEmbed({ winner, players, rewardCalc, payoutSummary, lovers, firstBloodId, winningJesterId }) {
  const meta = TEAM_META[winner] || { label: winner === 'Draw' ? 'Seri' : `Tim ${winner}`, emoji: '🏁', color: 0x95a5a6 };
  const title = winner === 'Draw'
    ? '🏁 Permainan Berakhir Seri!'
    : winner === 'Jester'
      ? '🃏 Joker Menang Sendirian!'
      : winner === 'Lovers'
        ? '💘 Pasangan Lovers Menang!'
        : `${meta.emoji} Permainan Selesai — ${meta.label} Menang!`;

  const lines = players.map((p) => {
    const statusIcon = p.isAfkKicked ? '💤' : (p.isAlive ? '🟢' : '💀');
    const tags = [];
    if (p.id === winningJesterId) tags.push('👑 Pemenang');
    if (p.id === firstBloodId) tags.push('🩸 First Blood');
    if (lovers.includes(p.id)) tags.push('💘 Lover');

    const rewardEntry = rewardCalc?.results?.get(p.id);
    const rewardText = rewardCalc?.eligible && rewardEntry
      ? (rewardEntry.amount > 0 ? ` — **+${formatMoney(rewardEntry.amount)}** *(${rewardEntry.label})*` : ` — *${rewardEntry.label}*`)
      : '';

    const tagText = tags.length > 0 ? ` [${tags.join(', ')}]` : '';
    return `${statusIcon} ${p.role.emoji} **${escapeMd(p.username)}** — ${p.role.name}${tagText}${rewardText}`;
  });

  const embed = new EmbedBuilder()
    .setColor(meta.color)
    .setTitle(title)
    .setDescription(`**Daftar Peran & Reward:**\n${lines.join('\n')}`.slice(0, 4096));

  if (!rewardCalc?.eligible && rewardCalc?.reason) {
    embed.addFields({ name: '💰 Reward Money', value: rewardCalc.reason });
  } else if (payoutSummary) {
    const note = payoutSummary.failedIds.length > 0
      ? `✅ ${payoutSummary.paidCount} pemain dibayar (${formatMoney(payoutSummary.totalPaid)}). ⚠️ ${payoutSummary.failedIds.length} gagal karena gangguan API.`
      : `✅ ${payoutSummary.paidCount} pemain menerima total **${formatMoney(payoutSummary.totalPaid)}**!`;
    embed.addFields({ name: '💰 Distribusi Reward Money', value: note });
  }

  embed.setFooter({ text: 'Ketik !ww start untuk main ronde berikutnya!' });
  return embed;
}

export { getAuraBadge };
