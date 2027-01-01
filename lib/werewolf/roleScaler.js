import { ROLES, ROLE_ORDER, initRoleExtras } from './roles.js';

export const MIN_PLAYERS = 5;
export const MAX_PLAYERS = 15;

/**
 * Komposisi seimbang untuk 5–15 pemain.
 * Sorcerer memiliki countsAsWolf: false (pendukung tim Werewolf),
 * sehingga tidak memicu auto-win Werewolf di Hari ke-1.
 */
const ROLE_PRESETS = {
  5:  { werewolf: 1, seer: 1, guardian: 1, villager: 2 },
  6:  { werewolf: 1, sorcerer: 1, seer: 1, guardian: 1, villager: 2 },
  7:  { werewolf: 2, seer: 1, guardian: 1, joker: 1, villager: 2 },
  8:  { werewolf: 2, sorcerer: 1, seer: 1, guardian: 1, joker: 1, villager: 2 },
  9:  { werewolf: 2, sorcerer: 1, seer: 1, guardian: 1, witch: 1, joker: 1, villager: 2 },
  10: { werewolf: 1, alpha_wolf: 1, sorcerer: 1, seer: 1, guardian: 1, witch: 1, shooter: 1, joker: 1, villager: 2 },
  11: { werewolf: 2, alpha_wolf: 1, sorcerer: 1, seer: 1, guardian: 1, witch: 1, angel: 1, joker: 1, villager: 2 },
  12: { werewolf: 2, alpha_wolf: 1, sorcerer: 1, seer: 1, guardian: 1, witch: 1, shooter: 1, angel: 1, joker: 1, villager: 2 },
  13: { werewolf: 2, alpha_wolf: 1, sorcerer: 1, seer: 1, guardian: 1, witch: 1, shooter: 1, hunter: 1, angel: 1, joker: 1, villager: 2 },
  14: { werewolf: 3, alpha_wolf: 1, sorcerer: 1, seer: 1, guardian: 1, witch: 1, shooter: 1, hunter: 1, angel: 1, cupid: 1, joker: 1, villager: 1 },
  15: { werewolf: 3, alpha_wolf: 1, sorcerer: 1, seer: 1, guardian: 1, witch: 1, shooter: 1, hunter: 1, angel: 1, cupid: 1, mayor: 1, joker: 1, villager: 1 }
};

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function getRolePlan(playerCount) {
  const clamped = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, Math.floor(Number(playerCount) || MIN_PLAYERS)));
  const preset = { ...(ROLE_PRESETS[clamped] || ROLE_PRESETS[MIN_PLAYERS]) };

  const totalAssigned = Object.values(preset).reduce((sum, n) => sum + n, 0);
  if (totalAssigned < clamped) {
    preset.villager = (preset.villager || 0) + (clamped - totalAssigned);
  }
  return preset;
}

export function expandRolePlan(playerCount) {
  const plan = getRolePlan(playerCount);
  const roleList = [];
  for (const roleId of ROLE_ORDER) {
    const count = plan[roleId] || 0;
    const role = ROLES[roleId];
    if (!role) continue;
    for (let i = 0; i < count; i++) {
      roleList.push(role);
    }
  }
  return roleList;
}

export function assignScaledRoles(playersMap) {
  const players = Array.from(playersMap.values());
  const rolePool = shuffle(expandRolePlan(players.length));

  while (rolePool.length < players.length) {
    rolePool.push(ROLES.villager);
  }

  players.forEach((player, idx) => {
    const assigned = rolePool[idx];
    player.role = assigned;
    player.extras = initRoleExtras(assigned);
    player.investigationLog = [];
    player.nightSubmitted = false;
    player.hasVoted = false;
    player.afkStrikes = 0;
    player.isAfkKicked = false;
  });
}

export function summarizeRolePlan(playerCount) {
  const plan = getRolePlan(playerCount);
  const lines = [];
  for (const roleId of ROLE_ORDER) {
    const count = plan[roleId] || 0;
    if (count <= 0) continue;
    const role = ROLES[roleId];
    lines.push(`${role.emoji} **${role.name}** ×${count} — *${role.shortDesc}*`);
  }
  return lines;
}

export { ROLE_PRESETS };
