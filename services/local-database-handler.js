import { Database } from "bun:sqlite";
import fs from "node:fs";
import path from "node:path";
import config from "../config.js";

const databasePath = path.resolve(config.localDatabasePath);
fs.mkdirSync(path.dirname(databasePath), { recursive: true, mode: 0o700 });

const previousUmask = process.umask(0o077);
let database;
try {
  database = new Database(databasePath, { create: true });
} finally {
  process.umask(previousUmask);
}
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA secure_delete = ON;
  PRAGMA temp_store = MEMORY;
  PRAGMA wal_autocheckpoint = 1000;
`);

const CURRENT_SCHEMA_VERSION = 1;
const { user_version: schemaVersion } = database
  .query("PRAGMA user_version")
  .get();
if (schemaVersion > CURRENT_SCHEMA_VERSION) {
  database.close();
  throw new Error(
    `Local database schema version ${schemaVersion} is newer than supported version ${CURRENT_SCHEMA_VERSION}.`,
  );
}

database.exec(`
  CREATE TABLE IF NOT EXISTS users (
    discord_id TEXT PRIMARY KEY NOT NULL,
    username TEXT NOT NULL,
    data_json TEXT NOT NULL CHECK (json_valid(data_json)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS weather_reminders (
    channel_id TEXT PRIMARY KEY NOT NULL,
    reminder_time TEXT NOT NULL,
    city TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS quake_reminders (
    channel_id TEXT PRIMARY KEY NOT NULL
  );

  CREATE TABLE IF NOT EXISTS prayer_reminders (
    channel_id TEXT PRIMARY KEY NOT NULL,
    city TEXT NOT NULL
  );
`);

if (schemaVersion < CURRENT_SCHEMA_VERSION) {
  database.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION}`);
}

try {
  fs.chmodSync(databasePath, 0o600);
} catch (error) {
  database.close();
  throw new Error("Failed to secure local SQLite database file permissions.", {
    cause: error,
  });
}

const selectUser = database.query(
  "SELECT data_json FROM users WHERE discord_id = ?",
);
const insertUserIfMissing = database.query(`
  INSERT INTO users (discord_id, username, data_json, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(discord_id) DO NOTHING
`);
const replaceUser = database.query(`
  INSERT INTO users (discord_id, username, data_json, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(discord_id) DO UPDATE SET
    username = excluded.username,
    data_json = excluded.data_json,
    updated_at = excluded.updated_at
`);
function assertId(id, label) {
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError(`${label} must be a non-empty string.`);
  }
  return id.trim();
}

function decodeUser(row, userId) {
  if (!row) throw new Error(`Local user ${userId} was not created.`);
  let user;
  try {
    user = JSON.parse(row.data_json);
  } catch (error) {
    throw new Error(`Local user ${userId} has invalid JSON data.`, {
      cause: error,
    });
  }
  if (!user || typeof user !== "object" || Array.isArray(user)) {
    throw new TypeError(`Local user ${userId} must be a JSON object.`);
  }
  return user;
}

function createDefaultUser(userId, username) {
  return {
    id: userId,
    username,
    money: 0,
    limit: 10,
    role: "Newbie",
    stamina: 100,
    afk: -1,
    afkReason: "",
    jail: { status: false, reason: null, until: 0 },
    banned: { status: false, reason: null },
    rpg: { level: 1, exp: 0, health: 100, mana: 50 },
  };
}

function getUser(userId, username = userId) {
  const id = assertId(userId, "User ID");
  const safeUsername =
    typeof username === "string" && username.trim() ? username.trim() : id;
  const now = Date.now();
  insertUserIfMissing.run(
    id,
    safeUsername,
    JSON.stringify(createDefaultUser(id, safeUsername)),
    now,
    now,
  );

  const user = decodeUser(selectUser.get(id), id);
  if (user.username !== safeUsername) {
    user.username = safeUsername;
    replaceUser.run(id, safeUsername, JSON.stringify(user), now, now);
  }
  return user;
}

function updateUser(userId, userData) {
  const id = assertId(userId, "User ID");
  if (!userData || typeof userData !== "object" || Array.isArray(userData)) {
    throw new TypeError("User data must be a JSON object.");
  }

  const username =
    typeof userData.username === "string" && userData.username.trim()
      ? userData.username.trim()
      : id;
  const data = { ...userData, id, username };
  let serialized;
  try {
    serialized = JSON.stringify(data);
  } catch (error) {
    throw new TypeError("User data must be JSON serializable.", {
      cause: error,
    });
  }
  if (serialized === undefined) {
    throw new TypeError("User data must be JSON serializable.");
  }

  const now = Date.now();
  replaceUser.run(id, username, serialized, now, now);
  return { status: true, data };
}

function getAllUsers() {
  const users = {};
  for (const row of database
    .query("SELECT discord_id, data_json FROM users ORDER BY discord_id")
    .all()) {
    users[row.discord_id] = decodeUser(row, row.discord_id);
  }
  return users;
}

function getAfkUsers() {
  return Object.fromEntries(
    Object.entries(getAllUsers()).filter(([, user]) => Number(user.afk) > -1),
  );
}

function getWeatherReminders() {
  return database
    .query(
      `SELECT channel_id AS Ch, reminder_time AS waktu, city AS kota
       FROM weather_reminders ORDER BY channel_id`,
    )
    .all();
}

function addWeatherReminder(channelId, time, city) {
  const result = database
    .query(`
      INSERT INTO weather_reminders (channel_id, reminder_time, city)
      VALUES (?, ?, ?)
      ON CONFLICT(channel_id) DO UPDATE SET
        reminder_time = excluded.reminder_time,
        city = excluded.city
    `)
    .run(assertId(channelId, "Channel ID"), String(time), String(city));
  return { status: true, changes: result.changes };
}

function updateWeatherReminder(channelId, time, city) {
  const result = database
    .query(
      "UPDATE weather_reminders SET reminder_time = ?, city = ? WHERE channel_id = ?",
    )
    .run(String(time), String(city), assertId(channelId, "Channel ID"));
  return { status: true, changes: result.changes };
}

function deleteWeatherReminder(channelId) {
  const result = database
    .query("DELETE FROM weather_reminders WHERE channel_id = ?")
    .run(assertId(channelId, "Channel ID"));
  return { status: true, changes: result.changes };
}

function getQuakeReminders() {
  return database
    .query("SELECT channel_id AS Ch FROM quake_reminders ORDER BY channel_id")
    .all();
}

function addQuakeReminder(channelId) {
  const result = database
    .query("INSERT OR IGNORE INTO quake_reminders (channel_id) VALUES (?)")
    .run(assertId(channelId, "Channel ID"));
  return { status: true, changes: result.changes };
}

function deleteQuakeReminder(channelId) {
  const result = database
    .query("DELETE FROM quake_reminders WHERE channel_id = ?")
    .run(assertId(channelId, "Channel ID"));
  return { status: true, changes: result.changes };
}

function getPrayerReminders() {
  return database
    .query(
      "SELECT channel_id AS Ch, city AS kota FROM prayer_reminders ORDER BY channel_id",
    )
    .all();
}

function setPrayerReminder(channelId, city) {
  const result = database
    .query(`
      INSERT INTO prayer_reminders (channel_id, city)
      VALUES (?, ?)
      ON CONFLICT(channel_id) DO UPDATE SET city = excluded.city
    `)
    .run(assertId(channelId, "Channel ID"), String(city));
  return { status: true, changes: result.changes };
}

function deletePrayerReminder(channelId) {
  const result = database
    .query("DELETE FROM prayer_reminders WHERE channel_id = ?")
    .run(assertId(channelId, "Channel ID"));
  return { status: true, changes: result.changes };
}

console.log(
  `[DATABASE] SQLite local aktif (${databasePath}); journal_mode=WAL, schema=${CURRENT_SCHEMA_VERSION}.`,
);

export default {
  getUser,
  updateUser,
  getAllUsers,
  getAfkUsers,
  getWeatherReminders,
  addWeatherReminder,
  updateWeatherReminder,
  deleteWeatherReminder,
  getQuakeReminders,
  addQuakeReminder,
  deleteQuakeReminder,
  getPrayerReminders,
  setPrayerReminder,
  deletePrayerReminder,
};
