import api from "./api-handler.js";

const userCache = new Map();
const CACHE_DURATION = 24 * 60 * 60 * 1000;

export async function getCachedUser(userId, username) {
  const cachedUser = userCache.get(userId);
  if (cachedUser && Date.now() - cachedUser.timestamp < CACHE_DURATION) {
    return cachedUser.data;
  }

  const userData = await api.getUser(userId, username);
  userCache.set(userId, { data: userData, timestamp: Date.now() });
  return userData;
}

export default getCachedUser;
