import { EmbedBuilder } from 'discord.js';
import fetch from 'node-fetch';
import similarity from 'similarity';
import config from '../../config.js';
import api from '../../services/api-handler.js';

// --- Konfigurasi Game ---
const gameSessions = new Map();
const gameTimeout = 120000;
const rewardPoint = 10000;
const penaltyAmount = 500; 
const similarityThreshold = 0.72;



function generateHint(answer) {
    return answer
        .split(' ')
        .map((word) => {
            if (word.length <= 2) {
                return word[0] + '_'.repeat(word.length - 1);
            }

            return word
                .split('')
                .map((char, index) => {
                    if (index === 0 || index === word.length - 1) return char;
                    if (word.length >= 6 && index === Math.floor(word.length / 2)) return char;
                    return '_';
                })
                .join('');
        })
        .join('   ') 
        .split('')
        .join(' '); 
}

async function fetchQuestion() {
    try {
        const response = await fetch(`https://api.aniqu.site/api/proxy/games?q=tebakJomok&apikey=${config.api.apiKey}`);
        if (!response.ok) throw new Error(`API returned status ${response.status}`);
        const data = await response.json();
        return data;
    } catch (error) {
        console.error("[TEBAK JOMOK] Gagal mengambil data dari API:", error);
        return null;
    }
}

export default {
  prefix: "tebakjomok",
  category: "game",
  aliases: ["tebakjomok", "tjomok"],

  async execute(message, args, client) {
    const channelId = message.channel.id;
    const authorId = message.author.id;
    const authorUsername = message.author.username;

    try {
      const authorData = await api.getUser(authorId, authorUsername);
      if (authorData.money < penaltyAmount) {
        return message.reply(
          `💰 Uangmu tidak cukup untuk bermain. Kamu butuh setidaknya **${penaltyAmount.toLocaleString("id-ID")}** Money.`,
        );
      }

      if (gameSessions.has(channelId)) {
        return message.reply(
          "❗ Masih ada sesi Tebak Jomok yang sedang berlangsung di channel ini.",
        );
      }

      const question = await fetchQuestion();
      // if (!question || !question.imgFilter || !question.Jawaban) {
      //   return message.reply(
      //     "❌ Maaf, gagal memulai permainan. Tidak bisa mengambil soal dari server saat ini.",
      //   );
      // }

     const autoHint = question.Jawaban.trim().replace(/\B\w/g, "_");

      const gameEmbed = new EmbedBuilder()
        .setColor(0x9b59b6)
        .setTitle("🖼️ Tebak Jomok!")
        .setImage(question.imgFilter)
        .addFields(
          {
            name: "Waktu",
            value: `⏳ ${gameTimeout / 1000} detik`,
            inline: true,
          },
          {
            name: "Hadiah",
            value: `💰 ${rewardPoint.toLocaleString("id-ID")}`,
            inline: true,
          },
          {
            name: "Hint",
            value: `🔎 \`${autoHint}\``,
          },
        )
        .setFooter({
          text: "Ketik jawabanmu langsung di chat, atau !suren untuk menyerah.",
        });

      const soalMsg = await message.channel.send({ embeds: [gameEmbed] });

      const collector = message.channel.createMessageCollector({
        time: gameTimeout,
      });

      gameSessions.set(channelId, {
        answer: question.Jawaban,
        collector: collector,
        soalMsgId: soalMsg.id,
        img: question.Img,
      });

      collector.on("collect", async (msg) => {
        if (msg.author.bot) return;

        const session = gameSessions.get(channelId);
        if (!session) return;

        const userGuess = msg.content.toLowerCase().trim();
        const winnerId = msg.author.id;
        const winnerUsername = msg.author.username;

        if (userGuess === "!suren") {
          return collector.stop("surrender");
        }

        if (userGuess === session.answer.toLowerCase().trim()) {
          const winnerData = await api.getUser(winnerId, winnerUsername);
          winnerData.money += rewardPoint;
          await api.updateUser(winnerId, winnerData);

          const winEmbed = new EmbedBuilder()
            .setColor(0x3498db)
            .setTitle("Benar!")
            .setDescription(
              `✅ **Benar!** Jawabannya adalah **${session.answer}**.\nSelamat <@${winnerId}> dapat +**${rewardPoint.toLocaleString("id-ID")}** Money!`,
            );

          if (session.img?.trim()) {
            winEmbed.setImage(session.img.trim());
          }

          const winMsg = await msg.reply({ embeds: [winEmbed] });

          setTimeout(() => {
            winMsg.delete().catch(() => {});
          }, 5000);

          try {
            await soalMsg.delete();
          } catch {}
          collector.stop("correct");
        } else if (
          similarity(userGuess, session.answer.toLowerCase().trim()) >=
          similarityThreshold
        ) {
          msg.reply("❗ **Hampir benar!** Coba periksa lagi ejaannya.");
        } else {
          msg.react("❌").catch(() => {});
        }
      });

      collector.on("end", async (collected, reason) => {
        const session = gameSessions.get(channelId);
        if (!session) return;

        if (reason === "surrender" || reason === "time") {
          const authorDataOnEnd = await api.getUser(authorId, authorUsername);
          authorDataOnEnd.money = Math.max(
            0,
            authorDataOnEnd.money - penaltyAmount,
          );
          await api.updateUser(authorId, authorDataOnEnd);

          const loseEmbed = new EmbedBuilder()
            .setColor(0xe74c3c)
            .setTitle(reason === "time" ? "⏰ Waktu Habis!" : "Menyerah...")
            .setDescription(
              `Jawaban yang benar adalah **${session.answer}**.\nKamu kehilangan **${penaltyAmount.toLocaleString("id-ID")}** Money.`,
            );

          if (session.img?.trim()) {
            loseEmbed.setImage(session.img.trim());
          }

          const loseMsg = await message.channel.send({ embeds: [loseEmbed] });

          setTimeout(() => {
            loseMsg.delete().catch(() => {});
          }, 5000);

          try {
            await soalMsg.delete();
          } catch {}
        }
        gameSessions.delete(channelId);
      });
    } catch (error) {
      console.error("[TEBAKJOMOK CMD ERROR]", error);
      message.reply(`❌ Terjadi kesalahan: ${error.message}`);
    }
  },
};