import axios from 'axios';
import config from '../config.js';


const API_BASE = config.api.baseUrl;
const API_KEY = config.api.apiKey;

const api = axios.create({
    baseURL: API_BASE,
    headers: { 'Content-Type': 'application/json' },
    params: {
        apikey: API_KEY 
    }
});

/**
 * Mengambil data user dari API.
 * @param {string} userId - ID pengguna Discord.
 * @param {string} username - Username pengguna.
 * @returns {Promise<Object>} - Data pengguna dari database.
 */
async function getUser(userId, username) {
    try {
        const response = await api.get(`/features/rpg/user/${userId}`, {
            params: { username } 
        });
        return response.data.data; 
    } catch (error) {
        console.error(`[API Handler] Gagal GET user ${userId}:`, error.response?.data || error.message);
        throw new Error("Gagal terhubung ke server database.", { cause: error });
    }
}

async function getAllUsers() {
    try {
        const response = await api.get(`/features/rpg/users`);
        if (response.data && response.data.status) {
            return response.data.data.users; 
        }
        throw new Error("API tidak mengirimkan data pengguna yang valid.");
    } catch (error) {
        console.error(`[API Handler] Gagal GET all users:`, error.response?.data || error.message);
        throw new Error("Gagal mengambil daftar pengguna dari server database.", {
            cause: error,
        });
    }
}

async function getAfkUsers() {
    const users = await getAllUsers();
    return Object.fromEntries(
        Object.entries(users || {}).filter(([, user]) => Number(user?.afk) > -1),
    );
}

// Reminder cuaca ==================

async function getWeatherReminders() {
    try {
        const response = await api.get('/features/reminders/weather');
        return response.data.data || [];
    } catch (error) {
        console.error(`[API Handler] Gagal GET weather reminders:`, error.response?.data || error.message);
        return []; 
    }
}

async function addWeatherReminder(channelId, time, city) {
    const url = `/features/reminders/weather?Ch=${channelId}&waktu=${time}&kota=${encodeURIComponent(city)}`;
    const response = await api.post(url);
    return response.data;
}

async function updateWeatherReminder(channelId, time, city) {
    const url = `/features/reminders/weather/${channelId}?waktu=${time}&kota=${encodeURIComponent(city)}`;
    const response = await api.put(url);
    return response.data;
}

async function deleteWeatherReminder(channelId) {
    const response = await api.delete(`/features/reminders/weather/${channelId}`);
    return response.data;
}


//gempa =================

async function getQuakeReminders() {
    try {
        const response = await api.get('/features/reminders/quake');
        return response.data.data || [];
    } catch (error) {
        console.error(`[API Handler] Gagal GET quake reminders:`, error.response?.data || error.message);
        return [];
    }
}


async function addQuakeReminder(channelId) {
    const response = await api.post(`/features/reminders/quake?Ch=${channelId}`);
    return response.data;
}

async function deleteQuakeReminder(channelId) {
    const response = await api.delete(`/features/reminders/quake/${channelId}`);
    return response.data;
}

async function getPrayerReminders() {
    try {
        const response = await api.get('/features/reminders/sholat');
        return response.data.data || [];
    } catch (error) {
        console.error(`[API Handler] Gagal GET sholat reminders:`, error.response?.data?.message);
        return [];
    }
}

async function setPrayerReminder(channelId, city) {
    const reminders = await getPrayerReminders();
    const existing = reminders.find(r => r.Ch === channelId);
    if (existing) { 
        const response = await api.put(`/features/reminders/sholat/${channelId}?kota=${encodeURIComponent(city)}`);
        return response.data;
    } else { 
        const response = await api.post(`/features/reminders/sholat?Ch=${channelId}&kota=${encodeURIComponent(city)}`);
        return response.data;
    }
}

async function deletePrayerReminder(channelId) {
    const response = await api.delete(`/features/reminders/sholat/${channelId}`);
    return response.data;
}

/**
 * Memperbarui data user di API.
 * @param {string} userId - ID pengguna Discord.
 * @param {Object} userData - Objek data pengguna yang sudah diperbarui.
 * @returns {Promise<Object>} - Respons dari API.
 */
async function updateUser(userId, userData) {
    try {
        const response = await api.post(`/features/rpg/user/${userId}`, userData);
        return response.data;
    } catch (error) {
        console.error(`[API Handler] Gagal POST user ${userId}:`, error.response?.data || error.message);
        throw new Error("Gagal menyimpan data ke server database.", { cause: error });
    }
}

export default { getUser, updateUser, getAllUsers, getAfkUsers, getWeatherReminders, addWeatherReminder, updateWeatherReminder, deleteWeatherReminder, getQuakeReminders, addQuakeReminder, deleteQuakeReminder, getPrayerReminders, setPrayerReminder, deletePrayerReminder };