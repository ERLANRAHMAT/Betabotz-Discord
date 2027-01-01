import { randomBytes } from 'crypto';
import { ButtonStyle, MessageFlags } from 'discord.js';
import { TEAMS, getAuraBadge, getTeamLabel } from './roles.js';
import { MIN_PLAYERS, MAX_PLAYERS, assignScaledRoles } from './roleScaler.js';
import { resolveNightActions, resolveWolfTarget } from './nightResolver.js';
import { calculateRewards, distributeRewards } from './rewardManager.js';
import {
  escapeMd,
  buildLobbyEmbed,
  buildLobbyButtons,
  buildRolePreviewEmbed,
  buildGameStartEmbed,
  buildNightEmbed,
  buildWitchPhaseEmbed,
  buildAngelPhaseEmbed,
  buildHunterPhaseEmbed,
  buildDayEmbed,
  buildDayButtons,
  buildVotingEmbed,
  buildVotingComponents,
  buildPanelButtonRow,
  buildPlayerPanel,
  buildWitchActionPanel,
  buildAngelActionPanel,
  buildHunterActionPanel,
  buildEndGameEmbed
} from './ui.js';

export const PHASE_TIMINGS = {
  LOBBY_IDLE: 10 * 60 * 1000,
  START_INTRO: 4000,
  NIGHT: 45 * 1000,
  WITCH: 25 * 1000,
  REVIVE: 25 * 1000,
  HUNTER: 20 * 1000,
  DAY: 60 * 1000,
  VOTING: 45 * 1000,
  VOTING_RESULT: 4000
};

const DEATH_CAUSE_TEXT = {
  wolf: 'dimangsa Werewolf',
  shooter: 'tertembak di kegelapan',
  poison: 'diracuni secara misterius',
  lynch: 'digantung oleh warga',
  lover: 'tewas patah hati menyusul pasangannya',
  hunter: 'terkena tembakan terakhir Hunter'
};

export class WerewolfGame {
  constructor({ client, channel, initiator, onCleanup, canJoinPlayer }) {
    this.id = randomBytes(4).toString('hex');
    this.prefix = `ww:${this.id}:`;
    this.client = client;
    this.channel = channel;
    this.initiatorId = initiator.id;
    this.initiatorName = initiator.user?.username || initiator.username || 'Host';
    this.onCleanup = onCleanup;
    this.canJoinPlayer = canJoinPlayer || (() => ({ ok: true }));

    this.players = new Map();
    this.state = 'LOBBY'; // LOBBY | STARTING | NIGHT | WITCH | REVIVE | HUNTER | DAY | VOTING | VOTING_RESULT | ENDED
    this.day = 0;
    this.completedCycles = 0;
    this.initialPlayerCount = 0;

    this.settings = {
      revealRoleOnDeath: true
    };

    this.lobbyMessage = null;
    this.lobbyExpiresAt = Date.now() + PHASE_TIMINGS.LOBBY_IDLE;
    this.phaseMessage = null;
    this.phaseEndsAt = 0;
    this.phaseTimer = null;
    this.phaseToken = 0;
    this.isTransitioning = false;
    this.destroyed = false;

    this.nightActions = null;
    this.pendingStage1Actors = new Set();
    this.votes = new Map();
    this.skipDayVotes = new Set();
    this.lastVoteEditAt = 0;
    this.voteEditTimer = null;

    this.lovers = [];
    this.firstBloodId = null;
    this.winningJesterId = null;

    // Resolver untuk sub-fase interaktif (Witch, Angel, Hunter)
    this.activeSubResolver = null;
    this.activeAngelContext = null;
    this.activeHunterId = null;

    // Satu listener interaksi scoped untuk menangkap tombol publik & komponen Ephemeral secara universal di Discord.js v14
    this._onInteraction = (interaction) => {
      this.handleInteraction(interaction).catch((err) => {
        console.error('[WW INTERACTION ERROR]', err?.message || err);
      });
    };
    this.client.on('interactionCreate', this._onInteraction);
  }

  getAlivePlayers() {
    return Array.from(this.players.values()).filter((p) => p.isAlive);
  }

  getRoleSummaryText(player) {
    if (!this.settings.revealRoleOnDeath) return '*Peran disembunyikan*';
    return `**${player.role.emoji} ${player.role.name}**`;
  }

  newPhaseToken() {
    this.phaseToken++;
    clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
    return this.phaseToken;
  }

  schedulePhase(ms, fn) {
    const token = this.phaseToken;
    this.phaseEndsAt = Date.now() + ms;
    clearTimeout(this.phaseTimer);
    this.phaseTimer = setTimeout(() => {
      if (this.destroyed || this.state === 'ENDED' || token !== this.phaseToken) return;
      Promise.resolve(fn()).catch((err) => console.error('[WW PHASE ERROR]', err?.message || err));
    }, ms);
  }

  async safeSend(payload) {
    return await this.channel.send(payload).catch((err) => {
      console.warn('[WW SEND ERROR]', err?.message || err);
      return null;
    });
  }

  async safeEdit(msg, payload) {
    if (!msg) return null;
    return await msg.edit(payload).catch(() => null);
  }

  async safeReplyEphemeral(interaction, payload) {
    const body = typeof payload === 'string'
      ? { content: payload, flags: MessageFlags.Ephemeral }
      : { ...payload, flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) {
      return await interaction.followUp(body).catch(() => null);
    }
    return await interaction.reply(body).catch(() => null);
  }

  addPlayer(member) {
    if (this.state !== 'LOBBY') return { success: false, message: 'Permainan sudah berjalan.' };
    if (this.players.size >= MAX_PLAYERS) return { success: false, message: `Lobi penuh (maks ${MAX_PLAYERS} pemain).` };
    if (this.players.has(member.id)) return { success: false, message: 'Kamu sudah berada di lobi ini.' };

    this.players.set(member.id, {
      id: member.id,
      username: member.user?.username || member.username || 'Player',
      role: null,
      isAlive: true,
      extras: {},
      investigationLog: [],
      nightSubmitted: false,
      hasVoted: false,
      afkStrikes: 0,
      isAfkKicked: false
    });
    return { success: true };
  }

  removePlayer(userId) {
    if (this.state !== 'LOBBY') return { success: false, message: 'Tidak bisa keluar saat permainan berjalan.' };
    if (!this.players.has(userId)) return { success: false, message: 'Kamu tidak ada di lobi ini.' };
    if (userId === this.initiatorId) return { success: false, message: 'Host tidak bisa keluar — gunakan `!ww end` untuk membatalkan lobi.' };
    this.players.delete(userId);
    return { success: true };
  }

  async openLobby() {
    this.newPhaseToken();
    this.lobbyExpiresAt = Date.now() + PHASE_TIMINGS.LOBBY_IDLE;
    this.lobbyMessage = await this.safeSend({
      embeds: [buildLobbyEmbed(this)],
      components: buildLobbyButtons(this, false)
    });
    this.schedulePhase(PHASE_TIMINGS.LOBBY_IDLE, async () => {
      if (this.state !== 'LOBBY') return;
      await this.cancel('⏳ Lobi otomatis dibatalkan karena tidak dimulai dalam 10 menit.');
    });
    return this.lobbyMessage;
  }

  async refreshLobbyMessage() {
    if (!this.lobbyMessage || this.state !== 'LOBBY') return;
    await this.safeEdit(this.lobbyMessage, {
      embeds: [buildLobbyEmbed(this)],
      components: buildLobbyButtons(this, false)
    });
  }

  canPlayerActStage1(player) {
    if (!player?.isAlive || !player.role || player.nightSubmitted) return false;
    switch (player.role.id) {
      case 'werewolf':
      case 'alpha_wolf':
      case 'sorcerer':
      case 'seer':
      case 'guardian':
        return true;
      case 'shooter':
        return (player.extras.bullets || 0) > 0;
      case 'cupid':
        return this.day === 1 && !player.extras.cupidUsed;
      default:
        return false;
    }
  }

  async start() {
    if (this.state !== 'LOBBY') return { success: false, message: 'Permainan sudah dimulai.' };
    if (this.players.size < MIN_PLAYERS) {
      return { success: false, message: `Butuh minimal ${MIN_PLAYERS} pemain (saat ini ${this.players.size}).` };
    }

    this.state = 'STARTING';
    this.initialPlayerCount = this.players.size;
    assignScaledRoles(this.players);

    this.newPhaseToken();
    this.phaseEndsAt = Date.now() + PHASE_TIMINGS.START_INTRO;

    if (this.lobbyMessage) {
      await this.safeEdit(this.lobbyMessage, {
        embeds: [buildGameStartEmbed(this)],
        components: buildPanelButtonRow(this, 'Lihat Peranmu', 'open_panel', '🎭')
      });
    } else {
      await this.safeSend({
        embeds: [buildGameStartEmbed(this)],
        components: buildPanelButtonRow(this, 'Lihat Peranmu', 'open_panel', '🎭')
      });
    }

    this.schedulePhase(PHASE_TIMINGS.START_INTRO, () => this.startNight());
    return { success: true };
  }

  async startNight() {
    if (this.destroyed || this.state === 'ENDED') return;

    this.day++;
    this.state = 'NIGHT';
    this.isTransitioning = false;
    this.nightActions = {
      wolfVotes: new Map(),
      protects: new Map(),
      shots: new Map(),
      seerChecks: [],
      sorcererChecks: [],
      wolfTargetId: null,
      witchAction: null,
      cupidPair: null
    };

    this.pendingStage1Actors.clear();
    for (const p of this.players.values()) {
      p.nightSubmitted = false;
      if (this.canPlayerActStage1(p)) {
        this.pendingStage1Actors.add(p.id);
      }
    }

    this.newPhaseToken();
    const endsAt = Date.now() + PHASE_TIMINGS.NIGHT;
    this.phaseEndsAt = endsAt;

    this.phaseMessage = await this.safeSend({
      embeds: [buildNightEmbed(this, endsAt, this.pendingStage1Actors.size)],
      components: buildPanelButtonRow(this, 'Peran & Aksi Malam', 'open_panel', '🎭')
    });

    if (this.pendingStage1Actors.size === 0) {
      this.schedulePhase(3000, () => this.finishNightStage1());
    } else {
      this.schedulePhase(PHASE_TIMINGS.NIGHT, () => this.finishNightStage1());
    }
  }

  async finishNightStage1() {
    if (this.destroyed || this.state !== 'NIGHT' || this.isTransitioning) return;
    this.isTransitioning = true;
    this.newPhaseToken();

    // Nonaktifkan tombol fase malam lama
    await this.safeEdit(this.phaseMessage, {
      components: buildPanelButtonRow(this, 'Peran & Catatan', 'open_panel', '🎭', ButtonStyle.Secondary, false)
    });

    // Catat AFK strike bagi role wajib yang melewatkan malam
    const afkKicked = [];
    for (const actorId of this.pendingStage1Actors) {
      const p = this.players.get(actorId);
      if (!p?.isAlive || p.nightSubmitted) continue;
      if (p.role.mandatoryNight) {
        p.afkStrikes++;
        if (p.afkStrikes >= 2) {
          p.isAlive = false;
          p.isAfkKicked = true;
          afkKicked.push(p);
        }
      }
    }

    const wolfRes = resolveWolfTarget(this.nightActions.wolfVotes, this.players);
    this.nightActions.wolfTargetId = wolfRes.targetId;

    // Jalankan Night Stage 2 (Witch) jika masih hidup & punya ramuan
    const witch = this.getAlivePlayers().find(
      (p) => p.role.id === 'witch' && ((p.extras.heals || 0) > 0 || (p.extras.poisons || 0) > 0)
    );
    if (witch) {
      await this.runWitchStage(witch);
    }

    if (this.destroyed || this.state === 'ENDED') return;
    await this.resolveDawn(afkKicked);
  }

  async runWitchStage(witch) {
    this.state = 'WITCH';
    this.newPhaseToken();
    const endsAt = Date.now() + PHASE_TIMINGS.WITCH;
    this.phaseEndsAt = endsAt;

    this.phaseMessage = await this.safeSend({
      embeds: [buildWitchPhaseEmbed(this, endsAt)],
      components: buildPanelButtonRow(this, 'Buka Ramuan Witch', 'open_witch', '🧪', ButtonStyle.Primary)
    });

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.activeSubResolver = null;
        clearTimeout(this.phaseTimer);
        this.phaseTimer = null;
        resolve();
      };
      this.activeSubResolver = { type: 'witch', playerId: witch.id, finish };
      this.schedulePhase(PHASE_TIMINGS.WITCH, finish);
    });

    await this.safeEdit(this.phaseMessage, {
      components: buildPanelButtonRow(this, 'Selesai', 'open_witch', '🧪', ButtonStyle.Secondary, true)
    });
  }

  async resolveDawn(afkKicked = []) {
    const nightResult = resolveNightActions({
      playersMap: this.players,
      nightActions: this.nightActions
    });

    const storyLines = [];
    if (this.day === 1 && this.nightActions.cupidPair) {
      storyLines.push('💘 *Cupid telah memanah dua hati di malam pertama...*');
    }

    if (afkKicked.length > 0) {
      for (const p of afkKicked) {
        storyLines.push(`💤 **${escapeMd(p.username)}** keluar dari permainan karena AFK 2× (${this.getRoleSummaryText(p)}).`);
      }
    }

    const primaryDeaths = nightResult.deaths
      .map((d) => ({ player: this.players.get(d.playerId), cause: d.causes[0] }))
      .filter((item) => item.player?.isAlive);

    // Tahan role & beri kesempatan Angel (2x revive) sebelum kematian dikonfirmasi
    let revivedSet = new Set();
    if (primaryDeaths.length > 0) {
      revivedSet = await this.runAngelRevivePhase(primaryDeaths.map((d) => d.player), `Malam Ke-${this.day}`);
    }
    if (this.destroyed || this.state === 'ENDED') return;

    const confirmedDeaths = [];
    for (const item of primaryDeaths) {
      if (revivedSet.has(item.player.id)) {
        storyLines.push(`✨ Sebuah keajaiban! **${escapeMd(item.player.username)}** berhasil diselamatkan oleh **Angel**!`);
        continue;
      }
      item.player.isAlive = false;
      this.markFirstBlood(item.player.id);
      confirmedDeaths.push(item.player);
      const causeText = DEATH_CAUSE_TEXT[item.cause] || 'tewas malam ini';
      storyLines.push(`💀 **${escapeMd(item.player.username)}** ditemukan ${causeText}. (${this.getRoleSummaryText(item.player)})`);
    }

    if (primaryDeaths.length === 0) {
      if (nightResult.wolfSavedBy === 'guardian' || nightResult.wolfSavedBy === 'witch' || nightResult.wolfSavedBy === 'both') {
        storyLines.push('🛡️ Serangan malam berhasil digagalkan! Tidak ada warga yang tewas.');
      } else {
        storyLines.push('🕊️ Malam berlalu dengan damai. Tidak ada korban jiwa.');
      }
    }

    // Efek berantai: Lovers patah hati & Hunter tembakan terakhir
    const cascadeLines = await this.processDeathCascade(confirmedDeaths);
    if (this.destroyed || this.state === 'ENDED') return;
    storyLines.push(...cascadeLines);

    // Cek kemenangan setelah seluruh efek malam selesai
    const winner = this.checkWinCondition();
    if (winner) {
      await this.safeSend({ content: storyLines.join('\n') });
      await this.endGame(winner);
      return;
    }

    await this.startDay(storyLines);
  }

  markFirstBlood(playerId) {
    if (!this.firstBloodId) this.firstBloodId = playerId;
  }

  async runAngelRevivePhase(victims, contextLabel) {
    const revivedSet = new Set();
    const angel = this.getAlivePlayers().find(
      (p) => p.role.id === 'angel' && (p.extras.revives || 0) > 0
    );
    if (!angel || victims.length === 0) return revivedSet;

    // Jika Angel sendiri termasuk daftar korban, ia tidak bisa menghidupkan dirinya sendiri
    const revivable = victims.filter((v) => v.id !== angel.id);
    if (revivable.length === 0) return revivedSet;

    const prevState = this.state;
    this.state = 'REVIVE';
    this.newPhaseToken();
    const endsAt = Date.now() + PHASE_TIMINGS.REVIVE;
    this.phaseEndsAt = endsAt;

    this.phaseMessage = await this.safeSend({
      embeds: [buildAngelPhaseEmbed(this, revivable.length, contextLabel, endsAt)],
      components: buildPanelButtonRow(this, 'Keputusan Angel', 'open_angel', '🕊️', ButtonStyle.Success)
    });

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        this.activeSubResolver = null;
        this.activeAngelContext = null;
        clearTimeout(this.phaseTimer);
        this.phaseTimer = null;
        resolve();
      };
      this.activeAngelContext = { remainingVictims: [...revivable], revivedSet };
      this.activeSubResolver = { type: 'angel', playerId: angel.id, finish };
      this.schedulePhase(PHASE_TIMINGS.REVIVE, finish);
    });

    await this.safeEdit(this.phaseMessage, {
      components: buildPanelButtonRow(this, 'Selesai', 'open_angel', '🕊️', ButtonStyle.Secondary, true)
    });

    // Pastikan state selalu dipulihkan agar tidak pernah soft-lock
    this.state = prevState;
    return revivedSet;
  }

  async processDeathCascade(initialDeadPlayers) {
    const lines = [];
    const queue = [...initialDeadPlayers];
    const processed = new Set(queue.map((p) => p.id));

    while (queue.length > 0 && !this.destroyed && this.state !== 'ENDED') {
      const deadPlayer = queue.shift();

      // 1. Cek patah hati Lover
      const partnerId = deadPlayer.extras?.loverId;
      if (partnerId) {
        const partner = this.players.get(partnerId);
        if (partner?.isAlive) {
          partner.isAlive = false;
          this.markFirstBlood(partner.id);
          lines.push(`💔 **${escapeMd(partner.username)}** ${DEATH_CAUSE_TEXT.lover}! (${this.getRoleSummaryText(partner)})`);
          if (!processed.has(partner.id)) {
            processed.add(partner.id);
            queue.push(partner);
          }
        }
      }

      // 2. Cek tembakan terakhir Hunter
      if (deadPlayer.role.id === 'hunter' && !deadPlayer.extras.shotFired) {
        const aliveTargets = this.getAlivePlayers().filter((p) => p.id !== deadPlayer.id);
        if (aliveTargets.length > 0) {
          deadPlayer.extras.shotFired = true;
          const shotTargetId = await this.runHunterPhase(deadPlayer);
          if (shotTargetId) {
            const target = this.players.get(shotTargetId);
            if (target?.isAlive) {
              target.isAlive = false;
              this.markFirstBlood(target.id);
              lines.push(`🎯 **${escapeMd(deadPlayer.username)}** menembak **${escapeMd(target.username)}**! (${this.getRoleSummaryText(target)})`);
              if (!processed.has(target.id)) {
                processed.add(target.id);
                queue.push(target);
              }
            }
          } else {
            lines.push(`🎯 Tembakan terakhir **${escapeMd(deadPlayer.username)}** tidak mengenai siapa pun.`);
          }
        }
      }
    }

    return lines;
  }

  async runHunterPhase(hunter) {
    const prevState = this.state;
    this.state = 'HUNTER';
    this.activeHunterId = hunter.id;
    this.newPhaseToken();
    const endsAt = Date.now() + PHASE_TIMINGS.HUNTER;
    this.phaseEndsAt = endsAt;

    this.phaseMessage = await this.safeSend({
      embeds: [buildHunterPhaseEmbed(this, hunter.username, endsAt)],
      components: buildPanelButtonRow(this, 'Tembakan Terakhir Hunter', 'open_hunter', '🎯', ButtonStyle.Danger)
    });

    const chosenTargetId = await new Promise((resolve) => {
      let done = false;
      const finish = (targetId = null) => {
        if (done) return;
        done = true;
        this.activeSubResolver = null;
        this.activeHunterId = null;
        clearTimeout(this.phaseTimer);
        this.phaseTimer = null;
        resolve(targetId);
      };
      this.activeSubResolver = { type: 'hunter', playerId: hunter.id, finish };
      this.schedulePhase(PHASE_TIMINGS.HUNTER, () => finish(null));
    });

    await this.safeEdit(this.phaseMessage, {
      components: buildPanelButtonRow(this, 'Selesai', 'open_hunter', '🎯', ButtonStyle.Secondary, true)
    });

    this.state = prevState;
    return chosenTargetId;
  }

  async startDay(storyLines) {
    this.state = 'DAY';
    this.isTransitioning = false;
    this.skipDayVotes.clear();
    this.newPhaseToken();

    const endsAt = Date.now() + PHASE_TIMINGS.DAY;
    this.phaseEndsAt = endsAt;
    const needed = Math.floor(this.getAlivePlayers().length / 2) + 1;

    this.phaseMessage = await this.safeSend({
      embeds: [buildDayEmbed(this, storyLines, endsAt, 0, needed)],
      components: buildDayButtons(this, false)
    });

    this._lastDayStory = storyLines;
    this.schedulePhase(PHASE_TIMINGS.DAY, () => this.startVoting());
  }

  async startVoting() {
    if (this.destroyed || this.state === 'ENDED' || this.isTransitioning) return;
    this.isTransitioning = true;
    this.newPhaseToken();

    if (this.phaseMessage && this.state === 'DAY') {
      await this.safeEdit(this.phaseMessage, { components: buildDayButtons(this, true) });
    }

    this.state = 'VOTING';
    this.isTransitioning = false;
    this.votes.clear();
    const alive = this.getAlivePlayers();
    this.players.forEach((p) => { p.hasVoted = false; });

    if (alive.length <= 1) {
      const winner = this.checkWinCondition();
      if (winner) return this.endGame(winner);
      return this.startNight();
    }

    const endsAt = Date.now() + PHASE_TIMINGS.VOTING;
    this.phaseEndsAt = endsAt;

    this.phaseMessage = await this.safeSend({
      embeds: [buildVotingEmbed(this, endsAt, 0, alive.length)],
      components: buildVotingComponents(this, alive, false)
    });

    this.schedulePhase(PHASE_TIMINGS.VOTING, () => this.endVoting());
  }

  scheduleVoteCounterUpdate() {
    const now = Date.now();
    const delay = Math.max(0, 1500 - (now - this.lastVoteEditAt));
    if (this.voteEditTimer) return;
    this.voteEditTimer = setTimeout(() => {
      this.voteEditTimer = null;
      if (this.state !== 'VOTING' || this.destroyed) return;
      this.lastVoteEditAt = Date.now();
      const alive = this.getAlivePlayers();
      const votedCount = alive.filter((p) => p.hasVoted).length;
      this.safeEdit(this.phaseMessage, {
        embeds: [buildVotingEmbed(this, this.phaseEndsAt, votedCount, alive.length)]
      });
    }, delay);
  }

  async endVoting() {
    if (this.destroyed || this.state !== 'VOTING' || this.isTransitioning) return;
    this.isTransitioning = true;
    this.state = 'VOTING_RESULT';
    this.newPhaseToken();
    clearTimeout(this.voteEditTimer);
    this.voteEditTimer = null;

    const alive = this.getAlivePlayers();
    await this.safeEdit(this.phaseMessage, {
      components: buildVotingComponents(this, alive, true)
    });

    // Catat AFK strike bagi pemain hidup yang tidak ikut voting
    const afkKicked = [];
    for (const p of alive) {
      if (p.hasVoted) continue;
      p.afkStrikes++;
      if (p.afkStrikes >= 2) {
        p.isAlive = false;
        p.isAfkKicked = true;
        afkKicked.push(p);
      }
    }

    // Hitung bobot suara (Mayor bernilai 2x)
    const counts = new Map();
    for (const [voterId, targetId] of this.votes.entries()) {
      const voter = this.players.get(voterId);
      if (!voter?.isAlive) continue;
      const weight = voter.role.id === 'mayor' ? 2 : 1;
      counts.set(targetId, (counts.get(targetId) || 0) + weight);
    }

    let maxVotes = 0;
    let topTargets = [];
    const summaryLines = [];

    for (const [targetId, total] of counts.entries()) {
      const label = targetId === 'abstain' ? '⏭️ Abstain' : escapeMd(this.players.get(targetId)?.username || 'Unknown');
      summaryLines.push(`• ${label}: **${total}** suara`);
      if (total > maxVotes) {
        maxVotes = total;
        topTargets = [targetId];
      } else if (total === maxVotes) {
        topTargets.push(targetId);
      }
    }

    const resultLines = [];
    if (afkKicked.length > 0) {
      for (const p of afkKicked) {
        resultLines.push(`💤 **${escapeMd(p.username)}** keluar dari permainan karena AFK 2× (${this.getRoleSummaryText(p)}).`);
      }
    }

    const isTie = topTargets.length !== 1;
    const winnerId = isTie ? null : topTargets[0];
    let lynchedPlayer = null;

    if (!winnerId || winnerId === 'abstain') {
      resultLines.push(winnerId === 'abstain'
        ? '🤷 Mayoritas memilih **Abstain** — tidak ada yang digantung hari ini.'
        : '⚖️ Voting berakhir **seri** (atau belum ada suara) — tidak ada yang digantung hari ini.');
    } else {
      lynchedPlayer = this.players.get(winnerId);
      if (lynchedPlayer?.isAlive) {
        // Joker menang solo langsung saat digantung — tidak dibatalkan Angel
        if (lynchedPlayer.role.id === 'joker') {
          lynchedPlayer.isAlive = false;
          this.markFirstBlood(lynchedPlayer.id);
          this.winningJesterId = lynchedPlayer.id;
          await this.safeSend({
            content:
              `🃏 **${escapeMd(lynchedPlayer.username)}** digantung oleh warga...\n` +
              `Tertawa terbahak-bahak, ternyata dia adalah **Joker**! Permainan langsung dimenangkan **Joker**!\n\n` +
              (summaryLines.length ? `**Rekap Suara:**\n${summaryLines.join('\n')}` : '')
          });
          await this.endGame('Jester');
          return;
        }
      }
    }

    if (summaryLines.length > 0) {
      resultLines.push('', '**Rekap Suara:**', ...summaryLines);
    }

    // Jika ada korban gantung (bukan Joker), berikan kesempatan Angel revive terlebih dahulu
    if (lynchedPlayer?.isAlive) {
      const revivedSet = await this.runAngelRevivePhase([lynchedPlayer], `Voting Hari Ke-${this.day}`);
      if (this.destroyed || this.state === 'ENDED') return;

      if (revivedSet.has(lynchedPlayer.id)) {
        resultLines.unshift(`✨ **${escapeMd(lynchedPlayer.username)}** hampir digantung, namun diselamatkan oleh **Angel**!`);
      } else {
        lynchedPlayer.isAlive = false;
        this.markFirstBlood(lynchedPlayer.id);
        resultLines.unshift(
          `⚖️ Warga memutuskan menggantung **${escapeMd(lynchedPlayer.username)}**. (${this.getRoleSummaryText(lynchedPlayer)})`
        );

        const cascadeLines = await this.processDeathCascade([lynchedPlayer]);
        if (this.destroyed || this.state === 'ENDED') return;
        resultLines.push(...cascadeLines);
      }
    }

    this.completedCycles++;
    await this.safeSend({ content: resultLines.join('\n') });

    const winner = this.checkWinCondition();
    if (winner) {
      await this.endGame(winner);
      return;
    }

    this.schedulePhase(PHASE_TIMINGS.VOTING_RESULT, () => this.startNight());
  }

  checkWinCondition() {
    const alive = this.getAlivePlayers();
    const aliveKillWolves = alive.filter((p) => p.role?.countsAsWolf).length;
    const aliveVillagers = alive.filter((p) => p.role?.team === TEAMS.VILLAGER).length;

    // Bonus kemenangan Lovers lintas tim jika tersisa tepat berdua
    if (alive.length === 2 && this.lovers.length === 2) {
      const [a, b] = alive;
      if (this.lovers.includes(a.id) && this.lovers.includes(b.id) && a.role.team !== b.role.team) {
        return TEAMS.LOVERS;
      }
    }

    if (aliveKillWolves === 0 && aliveVillagers === 0) return 'Draw';
    if (aliveKillWolves === 0 && aliveVillagers > 0) return TEAMS.VILLAGER;
    if (aliveKillWolves >= aliveVillagers && aliveKillWolves > 0) return TEAMS.WEREWOLF;
    return null;
  }

  async endGame(winner) {
    if (this.destroyed || this.state === 'ENDED') return;
    this.state = 'ENDED';
    this.newPhaseToken();
    clearTimeout(this.voteEditTimer);
    this.voteEditTimer = null;

    const allPlayers = Array.from(this.players.values());
    const rewardCalc = calculateRewards({
      players: allPlayers,
      winner,
      firstBloodId: this.firstBloodId,
      winningJesterId: this.winningJesterId,
      lovers: this.lovers,
      completedCycles: this.completedCycles,
      initialPlayerCount: this.initialPlayerCount || allPlayers.length
    });

    const payoutSummary = await distributeRewards(allPlayers, rewardCalc);

    await this.safeSend({
      embeds: [
        buildEndGameEmbed({
          winner,
          players: allPlayers,
          rewardCalc,
          payoutSummary,
          lovers: this.lovers,
          firstBloodId: this.firstBloodId,
          winningJesterId: this.winningJesterId
        })
      ]
    });

    this.destroy();
  }

  async cancel(reason = '❌ Permainan Werewolf dibatalkan.') {
    if (this.destroyed || this.state === 'ENDED') return;
    this.state = 'ENDED';
    this.newPhaseToken();
    clearTimeout(this.voteEditTimer);
    this.voteEditTimer = null;

    if (this.activeSubResolver) {
      try { this.activeSubResolver.finish(null); } catch {}
    }

    if (this.phaseMessage) {
      await this.safeEdit(this.phaseMessage, { components: [] });
    }
    if (this.lobbyMessage && this.day === 0) {
      await this.safeEdit(this.lobbyMessage, {
        content: reason,
        embeds: [],
        components: []
      });
    } else {
      if (this.lobbyMessage) {
        await this.safeEdit(this.lobbyMessage, { components: [] });
      }
      await this.safeSend({ content: reason });
    }

    this.destroy();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.phaseTimer);
    clearTimeout(this.voteEditTimer);
    this.client.off('interactionCreate', this._onInteraction);
    if (typeof this.onCleanup === 'function') {
      this.onCleanup(this);
    }
  }

  // ==================== INTERACTION ROUTER ====================
  async handleInteraction(interaction) {
    if (this.destroyed || this.state === 'ENDED') return;
    if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;
    if (!interaction.customId.startsWith(this.prefix)) return;

    const action = interaction.customId.slice(this.prefix.length);
    const userId = interaction.user.id;

    // 1. Aksi lobi
    if (this.state === 'LOBBY') {
      if (action === 'role_preview') {
        return this.safeReplyEphemeral(interaction, {
          embeds: [buildRolePreviewEmbed(this.players.size)]
        });
      }

      if (action === 'join') {
        const guard = this.canJoinPlayer(userId);
        if (!guard.ok) {
          return this.safeReplyEphemeral(interaction, `❗ Kamu masih terdaftar di game Werewolf lain (<#${guard.channelId}>).`);
        }
        const res = this.addPlayer(interaction.member || interaction.user);
        if (!res.success) return this.safeReplyEphemeral(interaction, `❗ ${res.message}`);
        this.onPlayerJoined?.(userId);
        await interaction.update({
          embeds: [buildLobbyEmbed(this)],
          components: buildLobbyButtons(this, false)
        }).catch(() => {});
        return;
      }

      if (action === 'leave') {
        const res = this.removePlayer(userId);
        if (!res.success) return this.safeReplyEphemeral(interaction, `❗ ${res.message}`);
        this.onPlayerLeft?.(userId);
        await interaction.update({
          embeds: [buildLobbyEmbed(this)],
          components: buildLobbyButtons(this, false)
        }).catch(() => {});
        return;
      }

      if (action === 'toggle_reveal') {
        if (userId !== this.initiatorId) {
          return this.safeReplyEphemeral(interaction, '❌ Hanya Host yang bisa mengubah pengaturan lobi.');
        }
        this.settings.revealRoleOnDeath = !this.settings.revealRoleOnDeath;
        await interaction.update({
          embeds: [buildLobbyEmbed(this)],
          components: buildLobbyButtons(this, false)
        }).catch(() => {});
        return;
      }

      if (action === 'play') {
        if (userId !== this.initiatorId) {
          return this.safeReplyEphemeral(interaction, '❌ Hanya Host yang bisa memulai permainan.');
        }
        if (this.players.size < MIN_PLAYERS) {
          return this.safeReplyEphemeral(interaction, `❌ Butuh minimal ${MIN_PLAYERS} pemain.`);
        }
        await interaction.deferUpdate().catch(() => {});
        await this.start();
        return;
      }

      if (action === 'cancel') {
        const isAdmin = interaction.memberPermissions?.has?.('ManageGuild');
        if (userId !== this.initiatorId && !isAdmin) {
          return this.safeReplyEphemeral(interaction, '❌ Hanya Host atau Admin yang bisa membatalkan lobi.');
        }
        await interaction.deferUpdate().catch(() => {});
        await this.cancel(`❌ Lobi dibatalkan oleh **${escapeMd(interaction.user.username)}**.`);
        return;
      }
      return;
    }

    // 2. Validasi peserta untuk aksi selama game
    const player = this.players.get(userId);
    if (!player) {
      return this.safeReplyEphemeral(interaction, 'Kamu tidak terdaftar sebagai pemain di ronde Werewolf ini.');
    }

    // 3. Tombol "Peran & Aksi" (bisa dibuka kapan saja secara ephemeral)
    if (action === 'open_panel') {
      return this.safeReplyEphemeral(interaction, buildPlayerPanel(this, player));
    }

    // 4. Tombol Skip Diskusi Siang
    if (action === 'skip_day' && this.state === 'DAY') {
      if (!player.isAlive) return this.safeReplyEphemeral(interaction, 'Pemain yang gugur tidak bisa skip diskusi.');
      if (this.skipDayVotes.has(userId)) {
        return this.safeReplyEphemeral(interaction, '✅ Kamu sudah memilih langsung voting.');
      }
      this.skipDayVotes.add(userId);
      const aliveCount = this.getAlivePlayers().length;
      const needed = Math.floor(aliveCount / 2) + 1;

      if (this.skipDayVotes.size >= needed) {
        await interaction.deferUpdate().catch(() => {});
        await this.startVoting();
      } else {
        await interaction.update({
          embeds: [buildDayEmbed(this, this._lastDayStory || [], this.phaseEndsAt, this.skipDayVotes.size, needed)],
          components: buildDayButtons(this, false)
        }).catch(() => {});
      }
      return;
    }

    // 5. Voting Siang
    if (action === 'vote_select' && interaction.isStringSelectMenu() && this.state === 'VOTING') {
      if (!player.isAlive) return this.safeReplyEphemeral(interaction, 'Kamu sudah gugur dan tidak bisa voting.');
      if (player.hasVoted) return this.safeReplyEphemeral(interaction, 'Kamu sudah memberikan suara di ronde ini.');

      const targetId = interaction.values[0];
      if (targetId !== 'abstain' && !this.players.get(targetId)?.isAlive) {
        return this.safeReplyEphemeral(interaction, 'Target tidak valid atau sudah gugur.');
      }

      player.hasVoted = true;
      player.afkStrikes = 0;
      this.votes.set(userId, targetId);

      const confirmText = targetId === 'abstain'
        ? '⏭️ Kamu memilih **Abstain**.'
        : `✅ Suaramu untuk **${escapeMd(this.players.get(targetId).username)}** tercatat!${player.role.id === 'mayor' ? ' *(dihitung 2× sebagai Mayor)*' : ''}`;
      await this.safeReplyEphemeral(interaction, confirmText);

      const alive = this.getAlivePlayers();
      if (alive.every((p) => p.hasVoted)) {
        await this.endVoting();
      } else {
        this.scheduleVoteCounterUpdate();
      }
      return;
    }

    // 6. Aksi Malam Stage 1 (di dalam panel ephemeral)
    if (action === 'night_act' && interaction.isStringSelectMenu()) {
      if (this.state !== 'NIGHT') {
        return interaction.update({ content: '⌛ Waktu malam sudah berakhir.', embeds: [], components: [] }).catch(() => {});
      }
      if (!this.canPlayerActStage1(player)) {
        return interaction.update({ content: '✅ Aksi malammu sudah digunakan.', embeds: [], components: [] }).catch(() => {});
      }

      const targetId = interaction.values[0];
      const roleId = player.role.id;
      let replyText = '✅ Pilihan malammu tercatat.';

      if (targetId === 'skip') {
        replyText = roleId === 'shooter'
          ? '⏭️ Kamu menyimpan peluru malam ini.'
          : roleId === 'guardian'
            ? '⏭️ Kamu memilih tidak melindungi siapa pun malam ini.'
            : '⏭️ Kamu melewatkan pilihan malam ini.';
      } else {
        const target = this.players.get(targetId);
        if (!target?.isAlive) {
          return interaction.update({ content: '❌ Target sudah tidak valid.', embeds: [], components: [] }).catch(() => {});
        }

        if (roleId === 'werewolf' || roleId === 'alpha_wolf') {
          if (target.role.team === TEAMS.WEREWOLF) {
            return this.safeReplyEphemeral(interaction, '❌ Tidak bisa memangsa sesama tim Werewolf!');
          }
          this.nightActions.wolfVotes.set(userId, targetId);
          replyText = `🐺 Kamu memilih memangsa **${escapeMd(target.username)}**.`;
        } else if (roleId === 'seer') {
          const auraBadge = getAuraBadge(target.role.aura);
          player.investigationLog.push({ day: this.day, name: target.username, result: auraBadge });
          replyText = `👳 Hasil terawangan aura **${escapeMd(target.username)}**: **${auraBadge}**`;
        } else if (roleId === 'sorcerer') {
          const roleReveal = `${target.role.emoji} ${target.role.name} (${getTeamLabel(target.role.team)})`;
          player.investigationLog.push({ day: this.day, name: target.username, result: roleReveal });
          replyText = `🔮 Hasil terawangan **${escapeMd(target.username)}**: **${roleReveal}**`;
        } else if (roleId === 'guardian') {
          if (targetId === userId) {
            if (player.extras.selfProtectUsed) {
              return this.safeReplyEphemeral(interaction, '❌ Kamu sudah pernah melindungi diri sendiri di game ini!');
            }
            player.extras.selfProtectUsed = true;
          }
          this.nightActions.protects.set(userId, targetId);
          replyText = targetId === userId
            ? '👼 Kamu melindungi **dirimu sendiri** malam ini *(kuota self-protect 1x terpakai)*.'
            : `👼 Kamu melindungi **${escapeMd(target.username)}** malam ini.`;
        } else if (roleId === 'shooter') {
          if ((player.extras.bullets || 0) <= 0) {
            return interaction.update({ content: 'Pelurumu sudah habis.', embeds: [], components: [] }).catch(() => {});
          }
          player.extras.bullets--;
          this.nightActions.shots.set(userId, targetId);
          replyText = `🔫 Kamu menembak **${escapeMd(target.username)}**! Peluru tersisa: **${player.extras.bullets}**.`;
        }
      }

      player.nightSubmitted = true;
      player.afkStrikes = 0;
      await interaction.update({ content: replyText, embeds: [], components: [] }).catch(() => {});

      // Early end jika semua role malam aktif sudah memilih
      const allDone = Array.from(this.pendingStage1Actors).every((id) => {
        const p = this.players.get(id);
        return !p?.isAlive || p.nightSubmitted;
      });
      if (allDone) {
        await this.finishNightStage1();
      }
      return;
    }

    // 7. Aksi Cupid (Malam ke-1, pilih tepat 2 pemain)
    if (action === 'cupid_act' && interaction.isStringSelectMenu()) {
      if (this.state !== 'NIGHT' || this.day !== 1 || player.role.id !== 'cupid' || player.extras.cupidUsed) {
        return interaction.update({ content: '⌛ Aksi Cupid sudah tidak tersedia.', embeds: [], components: [] }).catch(() => {});
      }

      const [idA, idB] = interaction.values;
      const pA = this.players.get(idA);
      const pB = this.players.get(idB);
      if (!pA?.isAlive || !pB?.isAlive || idA === idB) {
        return this.safeReplyEphemeral(interaction, '❌ Pilih 2 pemain hidup yang berbeda.');
      }

      player.extras.cupidUsed = true;
      player.nightSubmitted = true;
      player.afkStrikes = 0;
      pA.extras.loverId = idB;
      pB.extras.loverId = idA;
      this.lovers = [idA, idB];
      this.nightActions.cupidPair = [idA, idB];

      await interaction.update({
        content: `💘 Berhasil! **${escapeMd(pA.username)}** dan **${escapeMd(pB.username)}** kini terikat sebagai **Lovers**.`,
        embeds: [],
        components: []
      }).catch(() => {});

      const allDone = Array.from(this.pendingStage1Actors).every((id) => {
        const p = this.players.get(id);
        return !p?.isAlive || p.nightSubmitted;
      });
      if (allDone) await this.finishNightStage1();
      return;
    }

    // 8. Aksi Witch (Night Stage 2)
    if (action === 'open_witch') {
      if (this.state !== 'WITCH' || this.activeSubResolver?.type !== 'witch' || userId !== this.activeSubResolver.playerId) {
        return this.safeReplyEphemeral(interaction, 'Hanya **Witch** yang masih hidup yang dapat membuka panel ini.');
      }
      const wolfTarget = this.nightActions.wolfTargetId ? this.players.get(this.nightActions.wolfTargetId) : null;
      return this.safeReplyEphemeral(interaction, buildWitchActionPanel(this, player, wolfTarget));
    }

    if (action === 'witch_heal' || action === 'witch_skip' || action === 'witch_poison') {
      if (this.state !== 'WITCH' || this.activeSubResolver?.type !== 'witch' || userId !== this.activeSubResolver.playerId) {
        return interaction.update({ content: '⌛ Giliran Witch sudah berakhir.', embeds: [], components: [] }).catch(() => {});
      }

      let msg = '⏭️ Kamu menyimpan ramuan malam ini.';
      if (action === 'witch_heal' && player.extras.heals > 0 && this.nightActions.wolfTargetId) {
        player.extras.heals--;
        this.nightActions.witchAction = { type: 'heal', targetId: this.nightActions.wolfTargetId };
        const t = this.players.get(this.nightActions.wolfTargetId);
        msg = `🧪 Kamu menyelamatkan **${escapeMd(t?.username || 'korban')}**! (Heal tersisa: **${player.extras.heals}**)`;
      } else if (action === 'witch_poison' && interaction.isStringSelectMenu() && player.extras.poisons > 0) {
        const targetId = interaction.values[0];
        const t = this.players.get(targetId);
        if (t?.isAlive) {
          player.extras.poisons--;
          this.nightActions.witchAction = { type: 'poison', targetId };
          msg = `☠️ Kamu meracuni **${escapeMd(t.username)}**! (Poison tersisa: **${player.extras.poisons}**)`;
        }
      }

      await interaction.update({ content: msg, embeds: [], components: [] }).catch(() => {});
      this.activeSubResolver.finish();
      return;
    }

    // 9. Aksi Angel (2x Revive)
    if (action === 'open_angel') {
      if (this.state !== 'REVIVE' || this.activeSubResolver?.type !== 'angel' || userId !== this.activeSubResolver.playerId) {
        return this.safeReplyEphemeral(interaction, 'Hanya **Angel** yang aktif yang dapat membuka panel keputusan ini.');
      }
      const victims = this.activeAngelContext?.remainingVictims || [];
      return this.safeReplyEphemeral(interaction, buildAngelActionPanel(this, player, victims));
    }

    if (action.startsWith('angel_revive:') || action === 'angel_select' || action === 'angel_skip') {
      if (this.state !== 'REVIVE' || this.activeSubResolver?.type !== 'angel' || userId !== this.activeSubResolver.playerId) {
        return interaction.update({ content: '⌛ Waktu keputusan Angel sudah habis.', embeds: [], components: [] }).catch(() => {});
      }

      if (action === 'angel_skip') {
        await interaction.update({ content: '⏭️ Kamu memilih tidak menggunakan kesempatan revive saat ini.', embeds: [], components: [] }).catch(() => {});
        this.activeSubResolver.finish();
        return;
      }

      const victimId = action === 'angel_select' ? interaction.values[0] : action.split(':')[1];
      const ctx = this.activeAngelContext;
      const target = ctx?.remainingVictims?.find((v) => v.id === victimId);

      if (!target || player.extras.revives <= 0) {
        await interaction.update({ content: '❌ Tidak bisa menghidupkan target ini.', embeds: [], components: [] }).catch(() => {});
        this.activeSubResolver.finish();
        return;
      }

      player.extras.revives--;
      ctx.revivedSet.add(victimId);
      ctx.remainingVictims = ctx.remainingVictims.filter((v) => v.id !== victimId);

      if (player.extras.revives > 0 && ctx.remainingVictims.length > 0) {
        const nextPanel = buildAngelActionPanel(this, player, ctx.remainingVictims);
        await interaction.update({
          content: `✨ **${escapeMd(target.username)}** berhasil kamu hidupkan! Sisa revive: **${player.extras.revives}**.`,
          embeds: nextPanel.embeds,
          components: nextPanel.components
        }).catch(() => {});
      } else {
        await interaction.update({
          content: `✨ **${escapeMd(target.username)}** berhasil kamu hidupkan! Sisa revive: **${player.extras.revives}**.`,
          embeds: [],
          components: []
        }).catch(() => {});
        this.activeSubResolver.finish();
      }
      return;
    }

    // 10. Aksi Hunter (Tembakan Terakhir)
    if (action === 'open_hunter') {
      if (this.state !== 'HUNTER' || this.activeSubResolver?.type !== 'hunter' || userId !== this.activeSubResolver.playerId) {
        return this.safeReplyEphemeral(interaction, 'Hanya **Hunter** yang baru gugur yang bisa menarik pelatuk ini.');
      }
      return this.safeReplyEphemeral(interaction, buildHunterActionPanel(this, player));
    }

    if (action === 'hunter_shot' || action === 'hunter_skip') {
      if (this.state !== 'HUNTER' || this.activeSubResolver?.type !== 'hunter' || userId !== this.activeSubResolver.playerId) {
        return interaction.update({ content: '⌛ Waktu tembakan terakhir sudah habis.', embeds: [], components: [] }).catch(() => {});
      }

      if (action === 'hunter_skip') {
        await interaction.update({ content: '⏭️ Kamu memilih tidak menembak siapa pun.', embeds: [], components: [] }).catch(() => {});
        this.activeSubResolver.finish(null);
        return;
      }

      const targetId = interaction.values[0];
      const target = this.players.get(targetId);
      if (!target?.isAlive || targetId === userId) {
        return this.safeReplyEphemeral(interaction, '❌ Target tidak valid.');
      }

      await interaction.update({
        content: `🎯 Kamu menembak **${escapeMd(target.username)}**!`,
        embeds: [],
        components: []
      }).catch(() => {});
      this.activeSubResolver.finish(targetId);
    }
  }
}
