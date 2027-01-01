export function pickRandom(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return items[Math.floor(Math.random() * items.length)];
}

/**
 * Menentukan target serangan kawanan Werewolf berdasarkan suara terbanyak.
 * Jika seri, dipilih secara acak di antara target dengan suara tertinggi.
 */
export function resolveWolfTarget(wolfVotesMap, playersMap) {
  const tally = new Map();

  for (const [actorId, targetId] of wolfVotesMap.entries()) {
    const actor = playersMap.get(actorId);
    const target = playersMap.get(targetId);
    if (!actor?.isAlive || !target?.isAlive) continue;
    tally.set(targetId, (tally.get(targetId) || 0) + 1);
  }

  if (tally.size === 0) {
    return { targetId: null, tied: false, voteCounts: {} };
  }

  let maxVotes = 0;
  let candidates = [];
  const voteCounts = {};

  for (const [targetId, count] of tally.entries()) {
    voteCounts[targetId] = count;
    if (count > maxVotes) {
      maxVotes = count;
      candidates = [targetId];
    } else if (count === maxVotes) {
      candidates.push(targetId);
    }
  }

  const chosen = pickRandom(candidates);
  return {
    targetId: chosen,
    tied: candidates.length > 1,
    voteCounts
  };
}

/**
 * Urutan resolusi malam deterministik:
 * 1. Shield Guardian (melindungi dari serangan Werewolf & Shooter)
 * 2. Serangan Werewolf (dapat digagalkan Guardian atau Witch Heal)
 * 3. Tembakan Shooter (dapat digagalkan Guardian)
 * 4. Racun Witch (MENEMBUS perisai Guardian)
 *
 * Hasil kematian dideduplikasi per playerId agar 1 pemain tidak muncul dua kali.
 */
export function resolveNightActions({ playersMap, nightActions }) {
  const protectedIds = new Set();
  for (const [guardianId, targetId] of nightActions.protects.entries()) {
    const guardian = playersMap.get(guardianId);
    const target = playersMap.get(targetId);
    if (guardian?.isAlive && target?.isAlive) {
      protectedIds.add(targetId);
    }
  }

  const deathReasons = new Map();
  const addDeath = (playerId, cause) => {
    const player = playersMap.get(playerId);
    if (!player?.isAlive) return;
    if (!deathReasons.has(playerId)) deathReasons.set(playerId, []);
    deathReasons.get(playerId).push(cause);
  };

  let wolfSavedBy = null;
  const wolfTargetId = nightActions.wolfTargetId || null;

  if (wolfTargetId && playersMap.get(wolfTargetId)?.isAlive) {
    const healedByWitch = Boolean(
      nightActions.witchAction?.type === 'heal' &&
      nightActions.witchAction?.targetId === wolfTargetId
    );
    const savedByGuardian = protectedIds.has(wolfTargetId);

    if (healedByWitch && savedByGuardian) {
      wolfSavedBy = 'both';
    } else if (healedByWitch) {
      wolfSavedBy = 'witch';
    } else if (savedByGuardian) {
      wolfSavedBy = 'guardian';
    } else {
      addDeath(wolfTargetId, 'wolf');
    }
  }

  const shooterBlockedIds = [];
  for (const [shooterId, targetId] of nightActions.shots.entries()) {
    const shooter = playersMap.get(shooterId);
    const target = playersMap.get(targetId);
    if (!shooter?.isAlive || !target?.isAlive) continue;

    if (protectedIds.has(targetId)) {
      shooterBlockedIds.push(targetId);
    } else {
      addDeath(targetId, 'shooter');
    }
  }

  let witchPoisonTargetId = null;
  if (
    nightActions.witchAction?.type === 'poison' &&
    nightActions.witchAction?.targetId &&
    playersMap.get(nightActions.witchAction.targetId)?.isAlive
  ) {
    witchPoisonTargetId = nightActions.witchAction.targetId;
    // Racun Witch selalu menembus perlindungan Guardian
    addDeath(witchPoisonTargetId, 'poison');
  }

  const deaths = Array.from(deathReasons.entries()).map(([playerId, causes]) => ({
    playerId,
    causes
  }));

  return {
    deaths,
    wolfTargetId,
    wolfSavedBy,
    protectedIds: Array.from(protectedIds),
    shooterBlockedIds,
    witchPoisonTargetId
  };
}
