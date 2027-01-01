import {
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder,
} from 'discord.js';
import api from '../../services/api-handler.js';
import config from '../../config.js';
import { shopItems } from './rpg-shop.js';

// ==================== PUSAT DATA RESEP MASAKAN ====================
// Untuk mengubah resep atau menambah masakan, cukup edit di sini!
const recipes = {
    ayambakar: { name: 'AyamBakar', displayName: 'Ayam Bakar', group: 'ayam', emoji: '🍖', ingredients: { ayam: 2, coal: 1 }, result: { ayambakar: 1 } },
    ayamgoreng: { name: 'AyamGoreng', displayName: 'Ayam Goreng', group: 'ayam', emoji: '🍗', ingredients: { ayam: 2, coal: 1 }, result: { ayamgoreng: 1 } },
    oporayam: { name: 'OporAyam', displayName: 'Opor Ayam', group: 'ayam', emoji: '🍜', ingredients: { ayam: 2, coal: 1 }, result: { oporayam: 1 } },
    gulaiayam: { name: 'GulaiAyam', displayName: 'Gulai Ayam', group: 'ayam', emoji: '🍲', ingredients: { ayam: 2, coal: 1 }, result: { gulai: 1 } },
    steak: { name: 'Steak', displayName: 'Steak', group: 'daging', emoji: '🥩', ingredients: { sapi: 2, coal: 1 }, result: { steak: 1 } },
    rendang: { name: 'Rendang', displayName: 'Rendang', group: 'daging', emoji: '🥘', ingredients: { sapi: 2, coal: 1 }, result: { rendang: 1 } },
    babipanggang: { name: 'BabiPanggang', displayName: 'Babi Panggang', group: 'daging', emoji: '🥠', ingredients: { babi: 2, coal: 1 }, result: { babipanggang: 1 } },
    ikanbakar: { name: 'IkanBakar', displayName: 'Ikan Bakar', group: 'laut', emoji: '🐟', ingredients: { ikan: 2, coal: 1 }, result: { ikanbakar: 1 } },
    lelebakar: { name: 'LeleBakar', displayName: 'Lele Bakar', group: 'laut', emoji: '🐠', ingredients: { lele: 2, coal: 1 }, result: { lelebakar: 1 } },
    nilabakar: { name: 'NilaBakar', displayName: 'Nila Bakar', group: 'laut', emoji: '🐟', ingredients: { nila: 2, coal: 1 }, result: { nilabakar: 1 } },
    bawalbakar: { name: 'BawalBakar', displayName: 'Bawal Bakar', group: 'laut', emoji: '🐡', ingredients: { bawal: 2, coal: 1 }, result: { bawalbakar: 1 } },
    udangbakar: { name: 'UdangBakar', displayName: 'Udang Bakar', group: 'laut', emoji: '🦐', ingredients: { udang: 2, coal: 1 }, result: { udangbakar: 1 } },
    pausbakar: { name: 'PausBakar', displayName: 'Paus Bakar', group: 'laut', emoji: '🐳', ingredients: { paus: 2, coal: 1 }, result: { pausbakar: 1 } },
    kepitingbakar: { name: 'KepitingBakar', displayName: 'Kepiting Bakar', group: 'laut', emoji: '🦀', ingredients: { kepiting: 2, coal: 1 }, result: { kepitingbakar: 1 } },
};

const recipeAliases = {
    gulai: 'gulaiayam',
};

const recipeGroups = [
    { key: 'ayam', title: '🐔 Olahan Ayam' },
    { key: 'daging', title: '🥩 Daging' },
    { key: 'laut', title: '🌊 Ikan & Hasil Laut' },
];

const itemEmojis = {
    ayam: '🐔',
    sapi: '🐄',
    babi: '🐖',
    ikan: '🐟',
    lele: '🐠',
    nila: '🐟',
    bawal: '🐡',
    udang: '🦐',
    paus: '🐳',
    kepiting: '🦀',
    kayu: '🪵',
    coal: '⚫',
};

// Biaya "bahan bakar" untuk setiap sesi memasak
const cookingCost = { kayu: 5, coal: 5 };

// Pengaturan alat masak (sesuai definisi craft & repair pisau)
const knifeConfig = {
    itemKey: 'pisau',
    durabilityKey: 'pisaudurability',
    maxDurability: 40,
    durabilityPerCook: 1, // 1 durability per porsi
    repairCostPerPoint: 4000,
};

const sessionTimeoutMs = 120_000; // 2 menit idle sebelum tombol nonaktif
// =================================================================

function formatNumber(value) {
    return Number(value || 0).toLocaleString('id-ID');
}

function buildProgressBar(current, max, length = 10) {
    if (max <= 0) return '▱'.repeat(length);
    const ratio = Math.max(0, Math.min(1, current / max));
    const filled = Math.round(ratio * length);
    return '▰'.repeat(filled) + '▱'.repeat(length - filled);
}

function normalizeKey(input) {
    return String(input || '').toLowerCase().replace(/[\s_-]+/g, '');
}

function formatIngredientLabel(key) {
    const emoji = itemEmojis[key] || '📦';
    const label = key.charAt(0).toUpperCase() + key.slice(1);
    return `${emoji} ${label}`;
}

function findExactRecipeKey(input) {
    const normalized = normalizeKey(input);
    if (!normalized) return null;
    if (recipes[normalized]) return normalized;
    if (recipeAliases[normalized]) return recipeAliases[normalized];
    return null;
}

function levenshteinDistance(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            dp[i][j] = Math.min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            );
        }
    }
    return dp[a.length][b.length];
}

function suggestRecipeKey(input) {
    const normalized = normalizeKey(input);
    if (!normalized) return null;

    let bestKey = null;
    let bestScore = Infinity;

    for (const key of Object.keys(recipes)) {
        if (key.includes(normalized) || normalized.includes(key)) {
            return key;
        }
        const dist = levenshteinDistance(normalized, key);
        if (dist <= 3 && dist < bestScore) {
            bestScore = dist;
            bestKey = key;
        }
    }
    return bestKey;
}

function parseCookArgs(args) {
    if (!args || args.length === 0) {
        return { recipeInput: null, rawAmount: undefined, isMax: false };
    }

    const lastArg = args[args.length - 1];
    if (/^(max|maks|all|semua)$/i.test(lastArg)) {
        return {
            recipeInput: args.slice(0, -1).join(' ').trim(),
            rawAmount: undefined,
            isMax: true,
        };
    }

    if (/^-?\d+(\.\d+)?$/.test(lastArg)) {
        return {
            recipeInput: args.slice(0, -1).join(' ').trim(),
            rawAmount: lastArg,
            isMax: false,
        };
    }

    // Tangani input seperti "!masak steak abc" agar pesan error mengarah ke jumlah yang salah
    const joinedKey = normalizeKey(args.join(''));
    const firstKey = normalizeKey(args[0]);
    if (args.length >= 2 && !findExactRecipeKey(joinedKey) && findExactRecipeKey(firstKey)) {
        return {
            recipeInput: args[0],
            rawAmount: args.slice(1).join(' '),
            isMax: false,
        };
    }

    return {
        recipeInput: args.join(' ').trim(),
        rawAmount: undefined,
        isMax: false,
    };
}

function getCookingSnapshot(userData, recipe, amount = 1) {
    const hasKnife = (userData[knifeConfig.itemKey] || 0) >= 1;
    const currentDurability = Number(userData[knifeConfig.durabilityKey] || 0);
    const durabilityCost = knifeConfig.durabilityPerCook * amount;
    const maxByKnife = hasKnife ? Math.floor(currentDurability / knifeConfig.durabilityPerCook) : 0;

    // Total kebutuhan untuk `amount` porsi (tungku + bahan resep)
    const totalRequired = {
        kayu: cookingCost.kayu || 0,
        coal: cookingCost.coal || 0,
    };
    for (const [mat, reqAmt] of Object.entries(recipe.ingredients)) {
        totalRequired[mat] = (totalRequired[mat] || 0) + (reqAmt * amount);
    }

    // Hitung batas maksimal porsi dari bahan utama & bahan bakar saat ini
    let maxByMain = Infinity;
    const missingMain = [];
    for (const [mat, reqAmt] of Object.entries(recipe.ingredients)) {
        if (mat === 'kayu' || mat === 'coal') continue;
        const owned = Number(userData[mat] || 0);
        maxByMain = Math.min(maxByMain, Math.floor(owned / reqAmt));
        if (owned < reqAmt * amount) {
            missingMain.push({ key: mat, owned, required: reqAmt * amount, missing: (reqAmt * amount) - owned });
        }
    }
    if (maxByMain === Infinity) maxByMain = 0;

    const availableKayuAfterCost = Number(userData.kayu || 0) - (cookingCost.kayu || 0);
    const availableCoalAfterCost = Number(userData.coal || 0) - (cookingCost.coal || 0);
    let maxByFuel = Infinity;
    if (availableKayuAfterCost < 0 || availableCoalAfterCost < 0) {
        maxByFuel = 0;
    } else {
        if ((recipe.ingredients.kayu || 0) > 0) {
            maxByFuel = Math.min(maxByFuel, Math.floor(availableKayuAfterCost / recipe.ingredients.kayu));
        }
        if ((recipe.ingredients.coal || 0) > 0) {
            maxByFuel = Math.min(maxByFuel, Math.floor(availableCoalAfterCost / recipe.ingredients.coal));
        }
    }
    if (maxByFuel === Infinity) maxByFuel = Math.max(maxByMain, maxByKnife);

    const maxIgnoringFuel = Math.min(maxByMain, maxByKnife);
    const maxCookable = Math.min(maxIgnoringFuel, maxByFuel);

    // Hitung kekurangan kayu & coal (tungku + resep)
    const kayuNeeded = Math.max(0, totalRequired.kayu - Number(userData.kayu || 0));
    const coalNeeded = Math.max(0, totalRequired.coal - Number(userData.coal || 0));
    const recipeCoal = (recipe.ingredients.coal || 0) * amount;

    const kayuPrice = Number(shopItems['kayu']?.buyPrice || 0);
    const coalPrice = Number(shopItems['coal']?.buyPrice || 0);

    const buyableItems = [];
    const unbuyableItems = [];

    if (kayuNeeded > 0) {
        if (kayuPrice > 0) buyableItems.push({ key: 'kayu', label: 'Kayu', emoji: '🪵', qty: kayuNeeded, price: kayuPrice });
        else unbuyableItems.push({ key: 'kayu', label: 'Kayu', emoji: '🪵', qty: kayuNeeded });
    }
    if (coalNeeded > 0) {
        if (coalPrice > 0) buyableItems.push({ key: 'coal', label: 'Coal', emoji: '⚫', qty: coalNeeded, price: coalPrice });
        else unbuyableItems.push({ key: 'coal', label: 'Coal', emoji: '⚫', qty: coalNeeded });
    }

    const totalBuyCost = buyableItems.reduce((sum, item) => sum + (item.qty * item.price), 0);

    return {
        hasKnife,
        currentDurability,
        durabilityCost,
        totalRequired,
        recipeCoal,
        missingMain,
        kayuNeeded,
        coalNeeded,
        buyableItems,
        unbuyableItems,
        totalBuyCost,
        maxByMain,
        maxByKnife,
        maxIgnoringFuel,
        maxByFuel,
        maxCookable,
    };
}

function getMainIngredientText(recipe, userData) {
    return Object.entries(recipe.ingredients)
        .filter(([mat]) => mat !== 'kayu' && mat !== 'coal')
        .map(([mat, amt]) => ({
            mat,
            amt,
            owned: Number(userData[mat] || 0),
        }));
}

function disableComponents(rows = []) {
    return rows.map(row => {
        const disabledRow = new ActionRowBuilder();
        for (const component of row.components) {
            const data = typeof component.toJSON === 'function' ? component.toJSON() : component;
            if (data.type === 2) {
                disabledRow.addComponents(ButtonBuilder.from(data).setDisabled(true));
            } else if (data.type === 3) {
                disabledRow.addComponents(StringSelectMenuBuilder.from(data).setDisabled(true));
            }
        }
        return disabledRow;
    }).filter(r => r.components.length > 0);
}

// ==================== BUILDERS (EMBED & KOMPONEN) ====================

function buildMainMenuPayload(userData) {
    const hasKnife = (userData[knifeConfig.itemKey] || 0) >= 1;
    const durability = Number(userData[knifeConfig.durabilityKey] || 0);
    const knifeStatus = hasKnife
        ? `\`${buildProgressBar(durability, knifeConfig.maxDurability)}\` **${durability}/${knifeConfig.maxDurability}**`
        : '❌ Belum punya *(craft: 15 Kayu, 5 Iron)*';

    const embed = new EmbedBuilder()
        .setColor(0xE67E22)
        .setTitle('🔥 Dapur — Pilih Resep')
        .setDescription(
            `**🔪 Pisau:** ${knifeStatus}\n` +
            `**🪵 Kayu:** ${formatNumber(userData.kayu)}  •  **⚫ Coal:** ${formatNumber(userData.coal)}  *(tungku: ${cookingCost.kayu} kayu, ${cookingCost.coal} coal/sesi)*\n\n` +
            `Pilih masakan dari dropdown di bawah, atau ketik \`!masak <nama> <jumlah|max>\`.\n` +
            `✅ Siap masak  •  🛒 Kurang bahan bakar  •  ▫️ Kurang bahan/pisau`
        );

    const selectOptions = [];

    for (const group of recipeGroups) {
        const groupRecipes = Object.entries(recipes).filter(([, r]) => r.group === group.key);
        const lines = [];

        for (const [key, recipe] of groupRecipes) {
            const snap = getCookingSnapshot(userData, recipe, 1);
            const mainIngs = getMainIngredientText(recipe, userData);
            const ingSummary = mainIngs.map(i => `${i.amt} ${i.mat}`).join(', ');
            const ownedSummary = mainIngs.map(i => formatNumber(i.owned)).join('/');

            let statusIcon = '▫️';
            let optionNote = 'Kurang bahan';
            if (snap.maxCookable >= 1) {
                statusIcon = '✅';
                optionNote = `Siap • maks ${snap.maxCookable}x`;
            } else if (snap.maxIgnoringFuel >= 1) {
                statusIcon = '🛒';
                optionNote = 'Bahan bakar kurang';
            } else if (!snap.hasKnife) {
                optionNote = 'Belum punya pisau';
            } else if (snap.currentDurability < knifeConfig.durabilityPerCook) {
                optionNote = 'Pisau perlu repair';
            }

            lines.push(`${statusIcon} ${recipe.emoji} **${recipe.displayName}** — ${ingSummary} *(stok: ${ownedSummary})*`);
            selectOptions.push({
                label: recipe.displayName,
                description: `${ingSummary} (punya ${ownedSummary}) • ${optionNote}`.slice(0, 100),
                value: key,
                emoji: recipe.emoji,
            });
        }

        embed.addFields({ name: group.title, value: lines.join('\n'), inline: false });
    }

    embed.setFooter({ text: 'Tip: Gunakan !masak <nama> max untuk memasak sebanyak mungkin sekaligus.' });

    const selectRow = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('cook_select_recipe')
            .setPlaceholder('Pilih resep yang ingin dimasak...')
            .addOptions(selectOptions)
    );

    const actionRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cook_menu').setLabel('🔄 Refresh Stok').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('cook_close').setLabel('Tutup').setStyle(ButtonStyle.Danger)
    );

    return { embeds: [embed], components: [selectRow, actionRow] };
}

function buildPreviewPayload(userData, recipeKey) {
    const recipe = recipes[recipeKey];
    const snap = getCookingSnapshot(userData, recipe, 1);
    const [resultItem] = Object.entries(recipe.result)[0];
    const currentDishStock = Number(userData[resultItem] || 0);

    const ingLines = Object.entries(recipe.ingredients).map(([mat, amt]) => {
        const owned = Number(userData[mat] || 0);
        const needForOne = mat === 'kayu' || mat === 'coal'
            ? amt + (cookingCost[mat] || 0)
            : amt;
        const ok = owned >= needForOne;
        const extra = mat === 'kayu' || mat === 'coal' ? ` *(+${cookingCost[mat]} tungku)*` : '';
        return `${ok ? '✅' : '❌'} ${formatIngredientLabel(mat)}: **${amt}**${extra} — punya **${formatNumber(owned)}**`;
    });

    if (!recipe.ingredients.kayu && cookingCost.kayu > 0) {
        const owned = Number(userData.kayu || 0);
        const ok = owned >= cookingCost.kayu;
        ingLines.push(`${ok ? '✅' : '❌'} ${formatIngredientLabel('kayu')} *(tungku)*: **${cookingCost.kayu}** — punya **${formatNumber(owned)}**`);
    }

    const knifeText = snap.hasKnife
        ? `\`${buildProgressBar(snap.currentDurability, knifeConfig.maxDurability)}\` **${snap.currentDurability}/${knifeConfig.maxDurability}** *(-${knifeConfig.durabilityPerCook}/porsi)*`
        : '❌ Belum punya Pisau *(craft: 15 Kayu, 5 Iron)*';

    let statusSummary = '';
    if (snap.maxCookable >= 1) {
        statusSummary = `✅ Kamu bisa langsung memasak hingga **${formatNumber(snap.maxCookable)} porsi** sekarang.`;
    } else if (snap.maxIgnoringFuel >= 1) {
        statusSummary = `🛒 Bahan utama & pisau siap (maks **${formatNumber(snap.maxIgnoringFuel)} porsi**), tinggal beli bahan bakar otomatis saat klik masak.`;
    } else if (!snap.hasKnife) {
        statusSummary = '❌ Kamu harus punya **🔪 Pisau** terlebih dahulu.';
    } else if (snap.currentDurability < knifeConfig.durabilityPerCook) {
        const repairCost = Math.max(0, knifeConfig.maxDurability - snap.currentDurability) * knifeConfig.repairCostPerPoint;
        statusSummary = `❌ Pisau kamu tumpul! Repair dulu (estimasi penuh: **💰 ${formatNumber(repairCost)}**).`;
    } else {
        statusSummary = '❌ Bahan utama belum cukup untuk memasak resep ini.';
    }

    const embed = new EmbedBuilder()
        .setColor(snap.maxCookable >= 1 ? 0x2ECC71 : (snap.maxIgnoringFuel >= 1 ? 0xF1C40F : 0xE74C3C))
        .setTitle(`${recipe.emoji} ${recipe.displayName}`)
        .setDescription(`Stok saat ini: **${formatNumber(currentDishStock)} ${recipe.displayName}**\n\n${statusSummary}`)
        .addFields(
            { name: 'Kebutuhan (per 1 porsi)', value: ingLines.join('\n'), inline: false },
            { name: '🔪 Durability Pisau', value: knifeText, inline: false }
        )
        .setFooter({ text: `Jumlah bebas? Ketik !masak ${recipeKey} <jumlah> atau !masak ${recipeKey} max` });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('cook_exec:1')
            .setLabel('🍳 Masak 1')
            .setStyle(ButtonStyle.Success)
            .setDisabled(snap.maxIgnoringFuel < 1),
        new ButtonBuilder()
            .setCustomId('cook_exec:5')
            .setLabel('🍳 Masak 5')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(snap.maxIgnoringFuel < 5)
    );

    if (snap.maxCookable > 1 && snap.maxCookable !== 5) {
        row.addComponents(
            new ButtonBuilder()
                .setCustomId('cook_exec:max')
                .setLabel(`🔥 Maks (${snap.maxCookable})`)
                .setStyle(ButtonStyle.Primary)
        );
    }

    row.addComponents(
        new ButtonBuilder()
            .setCustomId('cook_menu')
            .setLabel('↩️ Daftar Resep')
            .setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [row] };
}

function buildRequirementErrorPayload(recipe, snap) {
    const embed = new EmbedBuilder()
        .setColor(0xE74C3C)
        .setFooter({ text: 'Ketik !masak untuk melihat resep lain yang siap dimasak.' });

    if (!snap.hasKnife) {
        embed
            .setTitle('🔪 Pisau Belum Dimiliki')
            .setDescription('Kamu butuh **🔪 Pisau** untuk memasak.\n> Craft terlebih dahulu dengan **15 Kayu** dan **5 Iron**.');
    } else if (snap.currentDurability < snap.durabilityCost) {
        const missingPoints = Math.max(0, knifeConfig.maxDurability - snap.currentDurability);
        const fullRepairCost = missingPoints * knifeConfig.repairCostPerPoint;
        embed
            .setTitle('🔪 Durability Pisau Tidak Cukup')
            .setDescription(
                `\`${buildProgressBar(snap.currentDurability, knifeConfig.maxDurability)}\` **${snap.currentDurability}/${knifeConfig.maxDurability}**\n` +
                `Butuh **${snap.durabilityCost}** durability untuk masak porsi ini.\n\n` +
                `> Repair penuh estimasi: **💰 ${formatNumber(fullRepairCost)} Money**` +
                (snap.maxByKnife >= 1 ? `\n> Atau kamu masih bisa masak maks **${snap.maxByKnife} porsi** sekarang.` : '')
            );
    } else {
        const lines = snap.missingMain.map(
            item => `• Kurang **${formatNumber(item.missing)}** ${formatIngredientLabel(item.key)} *(punya ${formatNumber(item.owned)}/${formatNumber(item.required)})*`
        );
        embed
            .setTitle(`❌ Bahan ${recipe.displayName} Kurang`)
            .setDescription(`${lines.join('\n')}` + (snap.maxByMain >= 1 ? `\n\n> Saat ini bahan cukup untuk maks **${snap.maxByMain} porsi**.` : ''));
    }

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('cook_menu').setLabel('📋 Buka Menu Resep').setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [row] };
}

function buildMissingFuelPayload(userData, recipeKey, amount, snap, { isMaxFallback = false, fromMenu = false } = {}) {
    const recipe = recipes[recipeKey];
    const userMoney = Number(userData.money || 0);
    const fuelLines = [];

    if (snap.kayuNeeded > 0) {
        fuelLines.push(`• Kurang **${formatNumber(snap.kayuNeeded)}** 🪵 Kayu *(punya ${formatNumber(userData.kayu)}/${formatNumber(snap.totalRequired.kayu)})*`);
    }
    if (snap.coalNeeded > 0) {
        const detail = snap.recipeCoal > 0 ? ` — ${cookingCost.coal} tungku + ${snap.recipeCoal} resep` : '';
        fuelLines.push(`• Kurang **${formatNumber(snap.coalNeeded)}** ⚫ Coal *(punya ${formatNumber(userData.coal)}/${formatNumber(snap.totalRequired.coal)}${detail})*`);
    }

    const intro = isMaxFallback
        ? `Bahan bakar belum cukup untuk mode \`max\`, ini rincian untuk memasak **${amount} ${recipe.displayName}**:`
        : `Kamu kekurangan bahan bakar untuk memasak **${amount} ${recipe.displayName}**:`;

    const embed = new EmbedBuilder()
        .setColor(0xF39C12)
        .setTitle('🔥 Bahan Bakar Kurang')
        .setDescription(`${intro}\n${fuelLines.join('\n')}`);

    const row = new ActionRowBuilder();
    const canBuyAll = snap.unbuyableItems.length === 0 && snap.buyableItems.length > 0 && snap.totalBuyCost > 0;
    const hasEnoughMoney = userMoney >= snap.totalBuyCost;

    if (canBuyAll) {
        const buySummary = snap.buyableItems.map(item => `${formatNumber(item.qty)} ${item.emoji} ${item.label}`).join(' & ');
        embed.addFields({
            name: '🛒 Beli & Langsung Masak',
            value:
                `Beli ${buySummary} seharga **💰 ${formatNumber(snap.totalBuyCost)} Money**, lalu langsung masak.\n` +
                `> Saldo kamu: **💰 ${formatNumber(userMoney)} Money** ${hasEnoughMoney ? '✅' : '❌ *(kurang)*'}`,
        });

        row.addComponents(
            new ButtonBuilder()
                .setCustomId('cook_buy_and_cook')
                .setLabel(
                    hasEnoughMoney
                        ? `🛒 Beli & Masak (${formatNumber(snap.totalBuyCost)})`
                        : `Saldo Kurang (${formatNumber(snap.totalBuyCost)})`
                )
                .setStyle(hasEnoughMoney ? ButtonStyle.Success : ButtonStyle.Secondary)
                .setDisabled(!hasEnoughMoney)
        );
    }

    if (snap.unbuyableItems.length > 0) {
        const manualList = snap.unbuyableItems.map(i => `**${formatNumber(i.qty)}** ${i.emoji} ${i.label}`).join(', ');
        embed.addFields({
            name: 'Tidak Tersedia di Shop',
            value: `Cari manual terlebih dahulu: ${manualList}.`,
        });
    }

    row.addComponents(
        new ButtonBuilder()
            .setCustomId(fromMenu ? 'cook_again' : 'cook_menu')
            .setLabel(fromMenu ? '↩️ Kembali' : '📋 Menu Resep')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('cook_close')
            .setLabel('Batal')
            .setStyle(ButtonStyle.Danger)
    );

    return { embeds: [embed], components: [row] };
}

function buildSuccessPayload(userData, recipeKey, amount, snap, purchasedInfo = null) {
    const recipe = recipes[recipeKey];
    const [resultItem] = Object.entries(recipe.result)[0];
    const totalOwned = Number(userData[resultItem] || 0);
    const remainingDurability = Number(userData[knifeConfig.durabilityKey] || 0);

    const consumedParts = Object.entries(snap.totalRequired)
        .filter(([, amt]) => amt > 0)
        .map(([mat, amt]) => `**${formatNumber(amt)}** ${formatIngredientLabel(mat)}`);

    const lines = [
        `> 📦 Total stok: **${formatNumber(totalOwned)} ${recipe.emoji} ${recipe.displayName}**`,
        `> 🔥 Terpakai: ${consumedParts.join(', ')}`,
    ];

    if (purchasedInfo && purchasedInfo.cost > 0) {
        lines.push(`> 🛒 Beli otomatis: ${purchasedInfo.summary} *(**💰 ${formatNumber(purchasedInfo.cost)}** Money)*`);
    }

    let knifeLine = `\`${buildProgressBar(remainingDurability, knifeConfig.maxDurability)}\` **${remainingDurability}/${knifeConfig.maxDurability}** *(-${snap.durabilityCost})*`;
    if (remainingDurability === 0) {
        knifeLine += `\n⚠️ Pisau sudah tumpul (**0/${knifeConfig.maxDurability}**)! Segera repair sebelum memasak lagi.`;
    } else if (remainingDurability <= 5) {
        knifeLine += `\n⚠️ Durability pisau menipis, jangan lupa repair.`;
    }

    const embed = new EmbedBuilder()
        .setColor(0x2ECC71)
        .setTitle(`✅ Berhasil Memasak ${formatNumber(amount)} ${recipe.displayName} ${recipe.emoji}`)
        .setDescription(lines.join('\n'))
        .addFields({ name: '🔪 Durability Pisau', value: knifeLine, inline: false });

    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('cook_again')
            .setLabel('🍳 Masak Lagi')
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId('cook_menu')
            .setLabel('📋 Daftar Resep')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId('cook_close')
            .setLabel('Selesai')
            .setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [row] };
}

function buildErrorEmbed(title, description) {
    return new EmbedBuilder().setColor(0xE74C3C).setTitle(title).setDescription(description);
}

// ==================== EKSEKUSI & SESI INTERAKTIF ====================

function executeCookTransaction(userData, recipe, amount, snap, { buyMissingFuel = false } = {}) {
    let purchasedInfo = null;

    if (buyMissingFuel && snap.buyableItems.length > 0) {
        userData.money = Number(userData.money || 0) - snap.totalBuyCost;
        for (const item of snap.buyableItems) {
            userData[item.key] = Number(userData[item.key] || 0) + item.qty;
        }
        purchasedInfo = {
            cost: snap.totalBuyCost,
            summary: snap.buyableItems.map(i => `${formatNumber(i.qty)} ${i.emoji} ${i.label}`).join(' & '),
        };
    }

    for (const [mat, reqAmt] of Object.entries(snap.totalRequired)) {
        userData[mat] = Number(userData[mat] || 0) - reqAmt;
    }

    userData[knifeConfig.durabilityKey] = Math.max(0, snap.currentDurability - snap.durabilityCost);

    const [resultItem, resultAmount] = Object.entries(recipe.result)[0];
    userData[resultItem] = Number(userData[resultItem] || 0) + (resultAmount * amount);

    return purchasedInfo;
}

function attachSessionCollector(replyMsg, authorId, authorUsername, initialState) {
    const state = {
        ...initialState,
        isProcessing: false,
    };

    const collector = replyMsg.createMessageComponentCollector({
        time: sessionTimeoutMs,
    });

    collector.on('collect', async i => {
        if (i.user.id !== authorId) {
            return i.reply({
                content: 'Menu dapur ini bukan milikmu! Ketik `!masak` untuk membuka dapurmu sendiri.',
                ephemeral: true,
            });
        }

        if (state.isProcessing) {
            return i.reply({
                content: '⏳ Permintaan sebelumnya masih diproses, tunggu sebentar...',
                ephemeral: true,
            });
        }

        collector.resetTimer();
        state.isProcessing = true;

        try {
            await i.deferUpdate();

            if (i.customId === 'cook_close') {
                collector.stop('closed');
                const closedComponents = disableComponents(state.lastComponents);
                await i.editReply({ components: closedComponents });
                return;
            }

            const userData = await api.getUser(authorId, authorUsername);

            if (i.customId === 'cook_menu') {
                const payload = buildMainMenuPayload(userData);
                state.view = 'menu';
                state.lastComponents = payload.components;
                await i.editReply(payload);
                return;
            }

            if (i.isStringSelectMenu() && i.customId === 'cook_select_recipe') {
                const selectedKey = i.values[0];
                if (!recipes[selectedKey]) {
                    await i.editReply({ embeds: [buildErrorEmbed('❌ Resep Tidak Ditemukan', 'Resep yang dipilih sudah tidak tersedia.')], components: [] });
                    return;
                }
                state.recipeKey = selectedKey;
                state.view = 'preview';
                const payload = buildPreviewPayload(userData, selectedKey);
                state.lastComponents = payload.components;
                await i.editReply(payload);
                return;
            }

            if (i.customId === 'cook_again') {
                if (!state.recipeKey || !recipes[state.recipeKey]) {
                    const payload = buildMainMenuPayload(userData);
                    state.view = 'menu';
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }
                state.view = 'preview';
                const payload = buildPreviewPayload(userData, state.recipeKey);
                state.lastComponents = payload.components;
                await i.editReply(payload);
                return;
            }

            if (i.customId.startsWith('cook_exec:')) {
                const action = i.customId.split(':')[1];
                const recipe = recipes[state.recipeKey];
                if (!recipe) {
                    const payload = buildMainMenuPayload(userData);
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }

                const baseSnap = getCookingSnapshot(userData, recipe, 1);
                let targetAmount = action === 'max' ? baseSnap.maxCookable : Number(action);
                let isMaxFallback = false;

                if (action === 'max' && targetAmount < 1) {
                    if (baseSnap.maxIgnoringFuel >= 1) {
                        targetAmount = 1;
                        isMaxFallback = true;
                    } else {
                        const payload = buildRequirementErrorPayload(recipe, baseSnap);
                        state.lastComponents = payload.components;
                        await i.editReply(payload);
                        return;
                    }
                }

                const snap = getCookingSnapshot(userData, recipe, targetAmount);

                if (!snap.hasKnife || snap.currentDurability < snap.durabilityCost || snap.missingMain.length > 0) {
                    const payload = buildRequirementErrorPayload(recipe, snap);
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }

                if (snap.kayuNeeded > 0 || snap.coalNeeded > 0) {
                    state.view = 'buyFuel';
                    state.amount = targetAmount;
                    state.expectedBuyCost = snap.totalBuyCost;
                    const payload = buildMissingFuelPayload(userData, state.recipeKey, targetAmount, snap, {
                        isMaxFallback,
                        fromMenu: true,
                    });
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }

                executeCookTransaction(userData, recipe, targetAmount, snap);
                await api.updateUser(authorId, userData);

                const payload = buildSuccessPayload(userData, state.recipeKey, targetAmount, snap);
                state.view = 'success';
                state.lastComponents = payload.components;
                await i.editReply(payload);
                return;
            }

            if (i.customId === 'cook_buy_and_cook') {
                const recipe = recipes[state.recipeKey];
                const amount = state.amount || 1;
                if (!recipe) return;

                const freshSnap = getCookingSnapshot(userData, recipe, amount);

                if (!freshSnap.hasKnife || freshSnap.currentDurability < freshSnap.durabilityCost || freshSnap.missingMain.length > 0) {
                    const payload = buildRequirementErrorPayload(recipe, freshSnap);
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }

                if (freshSnap.unbuyableItems.length > 0) {
                    const payload = buildMissingFuelPayload(userData, state.recipeKey, amount, freshSnap, { fromMenu: true });
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }

                if (freshSnap.totalBuyCost > state.expectedBuyCost) {
                    state.expectedBuyCost = freshSnap.totalBuyCost;
                    const payload = buildMissingFuelPayload(userData, state.recipeKey, amount, freshSnap, { fromMenu: true });
                    payload.embeds[0].setFooter({ text: 'Harga berubah karena stok bahan bakarmu ikut berubah. Silakan konfirmasi ulang.' });
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }

                if (Number(userData.money || 0) < freshSnap.totalBuyCost) {
                    const payload = buildMissingFuelPayload(userData, state.recipeKey, amount, freshSnap, { fromMenu: true });
                    state.lastComponents = payload.components;
                    await i.editReply(payload);
                    return;
                }

                const purchasedInfo = executeCookTransaction(userData, recipe, amount, freshSnap, { buyMissingFuel: true });
                await api.updateUser(authorId, userData);

                const payload = buildSuccessPayload(userData, state.recipeKey, amount, freshSnap, purchasedInfo);
                state.view = 'success';
                state.lastComponents = payload.components;
                await i.editReply(payload);
            }
        } catch (error) {
            console.error('[MASAK INTERACTION ERROR]', error);
            await i.editReply({
                embeds: [buildErrorEmbed('❌ Terjadi Kesalahan', `Gagal memproses aksi: ${error.message}`)],
                components: [],
            }).catch(() => {});
        } finally {
            state.isProcessing = false;
        }
    });

    collector.on('end', async (_, reason) => {
        if (reason === 'time') {
            const disabled = disableComponents(state.lastComponents);
            if (disabled.length > 0) {
                await replyMsg.edit({ components: disabled }).catch(() => {});
            }
        }
    });
}

// ==================== COMMAND UTAMA ====================

export default {
    prefix: 'masak',
    category: 'rpg',
    aliases: ['cook'],

    async execute(message, args, client) {
        const authorId = message.author.id;
        const authorUsername = message.author.username;
        const { recipeInput, rawAmount, isMax } = parseCookArgs(args);

        // Jika args hanya berisi angka / "max" tanpa nama resep
        if (args.length > 0 && !recipeInput) {
            return message.reply({
                embeds: [buildErrorEmbed('❌ Nama Resep Kosong', 'Contoh: `!masak ayambakar 2` atau `!masak steak max`.\nKetik `!masak` untuk membuka menu resep.')],
            });
        }

        // Validasi resep lebih awal sebelum memanggil API
        let recipeKey = null;
        if (recipeInput) {
            recipeKey = findExactRecipeKey(recipeInput);
            if (!recipeKey) {
                const suggestionKey = suggestRecipeKey(recipeInput);
                const hint = suggestionKey
                    ? `\nMaksudmu **${recipes[suggestionKey].emoji} ${recipes[suggestionKey].displayName}**? Coba \`!masak ${suggestionKey}\`.`
                    : '\nKetik `!masak` untuk memilih resep dari menu interaktif.';
                return message.reply({
                    embeds: [buildErrorEmbed('❌ Resep Tidak Ditemukan', `Resep untuk **${recipeInput}** tidak ditemukan.${hint}`)],
                });
            }
        }

        // Validasi jumlah (jika tidak pakai max/all)
        let requestedAmount = 1;
        if (recipeKey && !isMax && rawAmount !== undefined) {
            const parsed = Number(rawAmount);
            if (!Number.isInteger(parsed) || parsed <= 0) {
                return message.reply({
                    embeds: [buildErrorEmbed('❌ Jumlah Tidak Valid', `Jumlah \`${rawAmount}\` tidak valid. Gunakan bilangan bulat lebih dari 0, atau \`max\`.`)],
                });
            }
            requestedAmount = parsed;
        }

        await message.channel.sendTyping().catch(() => {});

        try {
            const userData = await api.getUser(authorId, authorUsername);

            // 1. Tanpa argumen -> buka menu interaktif
            if (!recipeKey) {
                const payload = buildMainMenuPayload(userData);
                const replyMsg = await message.reply(payload);
                attachSessionCollector(replyMsg, authorId, authorUsername, {
                    view: 'menu',
                    recipeKey: null,
                    amount: 1,
                    expectedBuyCost: 0,
                    lastComponents: payload.components,
                });
                return;
            }

            // 2. Dengan argumen resep
            const recipe = recipes[recipeKey];
            let targetAmount = requestedAmount;
            let isMaxFallback = false;

            if (isMax) {
                const baseSnap = getCookingSnapshot(userData, recipe, 1);
                if (baseSnap.maxCookable >= 1) {
                    targetAmount = baseSnap.maxCookable;
                } else if (baseSnap.maxIgnoringFuel >= 1) {
                    targetAmount = 1;
                    isMaxFallback = true;
                } else {
                    const payload = buildRequirementErrorPayload(recipe, baseSnap);
                    const replyMsg = await message.reply(payload);
                    attachSessionCollector(replyMsg, authorId, authorUsername, {
                        view: 'error',
                        recipeKey,
                        amount: 1,
                        expectedBuyCost: 0,
                        lastComponents: payload.components,
                    });
                    return;
                }
            }

            const snap = getCookingSnapshot(userData, recipe, targetAmount);

            if (!snap.hasKnife || snap.currentDurability < snap.durabilityCost || snap.missingMain.length > 0) {
                const payload = buildRequirementErrorPayload(recipe, snap);
                const replyMsg = await message.reply(payload);
                attachSessionCollector(replyMsg, authorId, authorUsername, {
                    view: 'error',
                    recipeKey,
                    amount: targetAmount,
                    expectedBuyCost: 0,
                    lastComponents: payload.components,
                });
                return;
            }

            if (snap.kayuNeeded > 0 || snap.coalNeeded > 0) {
                const payload = buildMissingFuelPayload(userData, recipeKey, targetAmount, snap, {
                    isMaxFallback,
                    fromMenu: false,
                });
                const replyMsg = await message.reply(payload);
                attachSessionCollector(replyMsg, authorId, authorUsername, {
                    view: 'buyFuel',
                    recipeKey,
                    amount: targetAmount,
                    expectedBuyCost: snap.totalBuyCost,
                    lastComponents: payload.components,
                });
                return;
            }

            executeCookTransaction(userData, recipe, targetAmount, snap);
            await api.updateUser(authorId, userData);

            const payload = buildSuccessPayload(userData, recipeKey, targetAmount, snap);
            const replyMsg = await message.reply(payload);
            attachSessionCollector(replyMsg, authorId, authorUsername, {
                view: 'success',
                recipeKey,
                amount: targetAmount,
                expectedBuyCost: 0,
                lastComponents: payload.components,
            });
        } catch (error) {
            console.error('[MASAK CMD ERROR]', error);
            return message.reply({
                embeds: [buildErrorEmbed('❌ Terjadi Kesalahan', `Gagal memasak: ${error.message}`)],
            });
        }
    },
};