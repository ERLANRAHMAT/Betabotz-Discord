import api from '../../services/api-handler';

export const REWARD_CONFIG = {
  MIN_PLAYERS_FOR_REWARD: 5,
  MAX_WIN_REWARD: 3_000_000,       // Full team hidup semua / Joker menang / Lovers menang
  MIN_WIN_ALIVE_FLOOR: 1_000_000,  // Batas bawah pemenang yang tetap hidup saat sebagian tim gugur
  MIN_WIN_DEAD_REWARD: 500_000,    // Gacha pemenang yang sudah gugur
  MAX_WIN_DEAD_REWARD: 1_000_000,
  MIN_LOSE_REWARD: 50_000,         // Gacha kalah (hiburan)
  MAX_LOSE_REWARD: 200_000,
  MIN_FIRST_BLOOD_REWARD: 10_000,  // Gacha mati pertama (kalah)
  MAX_FIRST_BLOOD_REWARD: 100_000,
  MIN_DRAW_ALIVE_REWARD: 250_000,
  MAX_DRAW_ALIVE_REWARD: 500_000,
  MIN_DRAW_DEAD_REWARD: 100_000,
  MAX_DRAW_DEAD_REWARD: 250_000
};

function randomStepInt(min, max, step = 10_000) {
  if (max <= min) return min;
  const steps = Math.floor((max - min) / step);
  return min + Math.floor(Math.random() * (steps + 1)) * step;
}

export function formatMoney(amount) {
  return `Rp ${Math.floor(Math.max(0, Number(amount) || 0)).toLocaleString('id-ID')}`;
}

/**
 * Menghitung reward money untuk setiap pemain berdasarkan aturan:
 * - Menang full team (semua hidup): Rp 3.000.000 rata per anggota.
 * - Menang sebagian hidup: proporsional Rp 3.000.000 × (hidup / total), minimal Rp 1.000.000.
 * - Menang tapi gugur: gacha Rp 500.000 – Rp 1.000.000.
 * - Joker / Lovers menang: Rp 3.000.000 per pemenang.
 * - Kalah: gacha Rp 50.000 – Rp 200.000.
 * - Mati duluan (First Blood, kalah): gacha Rp 10.000 – Rp 100.000.
 * - AFK-kicked: Rp 0.
 */
export function calculateRewards({
  players,
  winner,
  firstBloodId = null,
  winningJesterId = null,
  lovers = [],
  completedCycles = 0,
  initialPlayerCount = players.length
}) {
  const results = new Map();

  const eligibleGame =
    initialPlayerCount >= REWARD_CONFIG.MIN_PLAYERS_FOR_REWARD &&
    (completedCycles >= 1 || winner === 'Jester');

  if (!eligibleGame) {
    for (const p of players) {
      results.set(p.id, { amount: 0, label: 'Game terlalu singkat', skipped: true });
    }
    return { eligible: false, reason: 'Game berakhir sebelum 1 siklus penuh (Malam + Voting).', results };
  }

  const teamMembers = (winner === 'Werewolf' || winner === 'Villager')
    ? players.filter((p) => p.role?.team === winner)
    : [];
  const totalTeam = teamMembers.length;
  const aliveTeam = teamMembers.filter((p) => p.isAlive).length;
  const isFullTeamAlive = totalTeam > 0 && aliveTeam === totalTeam;

  for (const p of players) {
    if (p.isAfkKicked) {
      results.set(p.id, { amount: 0, label: 'AFK (tanpa reward)', skipped: true });
      continue;
    }

    const isFirstBlood = Boolean(firstBloodId && p.id === firstBloodId);

    if (winner === 'Jester') {
      if (p.id === winningJesterId) {
        results.set(p.id, { amount: REWARD_CONFIG.MAX_WIN_REWARD, label: 'Joker Menang Solo' });
      } else if (isFirstBlood) {
        results.set(p.id, {
          amount: randomStepInt(REWARD_CONFIG.MIN_FIRST_BLOOD_REWARD, REWARD_CONFIG.MAX_FIRST_BLOOD_REWARD, 10_000),
          label: 'Mati Duluan'
        });
      } else {
        results.set(p.id, {
          amount: randomStepInt(REWARD_CONFIG.MIN_LOSE_REWARD, REWARD_CONFIG.MAX_LOSE_REWARD, 10_000),
          label: 'Hiburan'
        });
      }
      continue;
    }

    if (winner === 'Lovers') {
      if (lovers.includes(p.id) && p.isAlive) {
        results.set(p.id, { amount: REWARD_CONFIG.MAX_WIN_REWARD, label: 'Lovers Menang' });
      } else if (isFirstBlood) {
        results.set(p.id, {
          amount: randomStepInt(REWARD_CONFIG.MIN_FIRST_BLOOD_REWARD, REWARD_CONFIG.MAX_FIRST_BLOOD_REWARD, 10_000),
          label: 'Mati Duluan'
        });
      } else {
        results.set(p.id, {
          amount: randomStepInt(REWARD_CONFIG.MIN_LOSE_REWARD, REWARD_CONFIG.MAX_LOSE_REWARD, 10_000),
          label: 'Hiburan'
        });
      }
      continue;
    }

    if (winner === 'Draw') {
      const amount = p.isAlive
        ? randomStepInt(REWARD_CONFIG.MIN_DRAW_ALIVE_REWARD, REWARD_CONFIG.MAX_DRAW_ALIVE_REWARD, 10_000)
        : randomStepInt(REWARD_CONFIG.MIN_DRAW_DEAD_REWARD, REWARD_CONFIG.MAX_DRAW_DEAD_REWARD, 10_000);
      results.set(p.id, { amount, label: 'Seri' });
      continue;
    }

    // Menang Werewolf / Villager
    const onWinningTeam = p.role?.team === winner;
    if (onWinningTeam) {
      if (isFullTeamAlive) {
        results.set(p.id, {
          amount: REWARD_CONFIG.MAX_WIN_REWARD,
          label: 'Menang Full Team'
        });
      } else if (p.isAlive) {
        const scaled = Math.round((REWARD_CONFIG.MAX_WIN_REWARD * (aliveTeam / totalTeam)) / 10_000) * 10_000;
        const amount = Math.min(
          REWARD_CONFIG.MAX_WIN_REWARD,
          Math.max(REWARD_CONFIG.MIN_WIN_ALIVE_FLOOR, scaled)
        );
        results.set(p.id, {
          amount,
          label: `Menang (${aliveTeam}/${totalTeam} hidup)`
        });
      } else {
        results.set(p.id, {
          amount: randomStepInt(REWARD_CONFIG.MIN_WIN_DEAD_REWARD, REWARD_CONFIG.MAX_WIN_DEAD_REWARD, 10_000),
          label: isFirstBlood ? 'Menang (Mati Duluan)' : 'Menang (Gugur)'
        });
      }
    } else if (isFirstBlood) {
      results.set(p.id, {
        amount: randomStepInt(REWARD_CONFIG.MIN_FIRST_BLOOD_REWARD, REWARD_CONFIG.MAX_FIRST_BLOOD_REWARD, 10_000),
        label: 'Mati Duluan'
      });
    } else {
      results.set(p.id, {
        amount: randomStepInt(REWARD_CONFIG.MIN_LOSE_REWARD, REWARD_CONFIG.MAX_LOSE_REWARD, 10_000),
        label: 'Hiburan'
      });
    }
  }

  return { eligible: true, reason: null, results };
}

async function grantMoneySingle(player, amount) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const userData = await api.getUser(player.id, player.username);
      if (!userData || typeof userData !== 'object') {
        throw new Error('Data pengguna tidak valid');
      }
      const currentMoney = Number(userData.money);
      const safeMoney = Number.isFinite(currentMoney) && currentMoney > 0 ? Math.floor(currentMoney) : 0;
      userData.money = safeMoney + Math.floor(amount);
      await api.updateUser(player.id, userData);
      return { ok: true };
    } catch (err) {
      lastErr = err;
      if (attempt === 1) await new Promise((r) => setTimeout(r, 700));
    }
  }
  return { ok: false, error: lastErr?.message || 'Gagal update saldo' };
}

/**
 * Mengirim reward secara bertahap (maks 3 paralel) agar tidak membebani backend API.
 */
export async function distributeRewards(players, rewardCalc) {
  const summary = {
    paidCount: 0,
    failedIds: [],
    totalPaid: 0
  };

  if (!rewardCalc?.eligible) return summary;

  const payable = players.filter((p) => {
    const entry = rewardCalc.results.get(p.id);
    return entry && entry.amount > 0 && !entry.skipped;
  });

  const chunkSize = 3;
  for (let i = 0; i < payable.length; i += chunkSize) {
    const chunk = payable.slice(i, i + chunkSize);
    const outcomes = await Promise.all(
      chunk.map(async (p) => {
        const entry = rewardCalc.results.get(p.id);
        const res = await grantMoneySingle(p, entry.amount);
        return { p, entry, res };
      })
    );

    for (const { p, entry, res } of outcomes) {
      if (res.ok) {
        summary.paidCount++;
        summary.totalPaid += entry.amount;
      } else {
        summary.failedIds.push(p.id);
        console.warn(`[WW REWARD] Gagal bayar ${p.id}:`, res.error);
      }
    }
  }

  return summary;
}
