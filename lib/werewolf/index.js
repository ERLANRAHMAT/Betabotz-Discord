import { WerewolfGame } from './werewolfGame.js';

export const gameInstances = new Map(); // channelId -> WerewolfGame
export const playerGameMap = new Map(); // userId -> channelId

export const werewolfManager = {
  games: gameInstances,
  playerMap: playerGameMap
};

export function getGameByChannel(channelId) {
  return gameInstances.get(channelId) || null;
}

export function getGameByPlayer(userId) {
  const channelId = playerGameMap.get(userId);
  if (!channelId) return null;
  const game = gameInstances.get(channelId);
  if (!game) {
    playerGameMap.delete(userId);
    return null;
  }
  return game;
}

export function createGame({ client, channel, initiator }) {
  const game = new WerewolfGame({
    client,
    channel,
    initiator,
    canJoinPlayer: (userId) => {
      const existingChannelId = playerGameMap.get(userId);
      if (!existingChannelId || existingChannelId === channel.id) return { ok: true };
      const existingGame = gameInstances.get(existingChannelId);
      if (!existingGame) {
        playerGameMap.delete(userId);
        return { ok: true };
      }
      return { ok: false, channelId: existingChannelId };
    },
    onCleanup: (finishedGame) => {
      gameInstances.delete(finishedGame.channel.id);
      for (const p of finishedGame.players.values()) {
        if (playerGameMap.get(p.id) === finishedGame.channel.id) {
          playerGameMap.delete(p.id);
        }
      }
    }
  });

  game.onPlayerJoined = (userId) => playerGameMap.set(userId, channel.id);
  game.onPlayerLeft = (userId) => {
    if (playerGameMap.get(userId) === channel.id) playerGameMap.delete(userId);
  };

  gameInstances.set(channel.id, game);
  return game;
}

export function registerPlayer(userId, channelId) {
  playerGameMap.set(userId, channelId);
}

export function unregisterPlayer(userId, channelId) {
  if (!channelId || playerGameMap.get(userId) === channelId) {
    playerGameMap.delete(userId);
  }
}

export { WerewolfGame };
