import api from '../../services/api-handler.js';


export default {
  prefix: "invest",
  category: "rpg",
  aliases: [],
  async execute(message, args, client) {
    const authorId = message.author.id;
    const authorUsername = message.author.username;
    const userData = await api.getUser(authorId, authorUsername);

    if (userData.job?.toLowerCase().replace(/ /g,'') !== 'trader') {
      return message.reply('Kamu harus bekerja sebagai Trader untuk menggunakan perintah ini.');
    }

    await message.reply("📈 Kamu melakukan investasi dan menambah aset!");
  }
};
