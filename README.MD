# BETABOTZ BOT DC - BETA TEST

Bot Discord multifungsi berbasis Node.js yang modern dan kaya fitur. Dibuat untuk menyediakan hiburan, utilitas, moderasi, dan sistem permainan yang canggih untuk komunitas Discord.

---
## ✨ Link Seputar Bot

| Ikon | Link                               | Deskripsi Singkat                                                                                                |
| :--: | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
|  ▶️  | **https://youtu.be/Eog1H1CiAHw** | **Video tutorial setup** |
|  🔗  | **https://bot.danafxc.my.id** | **Profile Bot** |
 

## ✨ Fitur Unggulan

| Ikon | Fitur                               | Deskripsi Singkat                                                                                                |
| :--: | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
|  ⚔️  | **RPG** | **Fiftur RPG di Bot Diccord Dengan sistem DB terpusat** |
|  💖  | **Waifu Gacha & Collection** | **(Fitur Utama)** Sistem gacha waifu dari API aniqu! Termasuk galeri gambar, klaim, nikah (permanen), peringkat, dan limit harian. |
|  🎵  | **Sistem Musik Hybrid** | Memutar musik dari YouTube, dan secara cerdas menggunakan API cadangan untuk link Spotify & SoundCloud yang bermasalah. |
|  🃏  | **Game Multiplayer Interaktif** | Mainkan game seperti **Qiu Qiu** dengan sistem taruhan, **Tic Tac Toe**, **Hompimpa**, dan **Coinflip** antar pemain.    |
|  ⬇️  | **Auto-Downloader Media** | Secara otomatis mengunduh video & gambar dari link TikTok, Instagram, Facebook, Twitter, dll. di channel tertentu. |
|  👑  | **Fitur Khusus Owner** | Akses aman ke terminal server (`$ exec`) dan eksekusi kode JavaScript (`!eval`) langsung dari Discord.        |
|  🛡️  | **Moderasi & Database Terpusat** | Sistem ban permanen, filter kata kasar per-server, dan sistem ekonomi (`money` & `limit`) yang tersimpan di `database.json`. |

---

## 📚 Daftar Perintah Lengkap

### 🎮 Game
- `!waifu`: Sistem Gacha Waifu.
- `!qiu <start/join/deal/end>`: Game kartu Qiu Qiu (2-10 pemain) dengan taruhan.
- `!tictactoe @user`: Main Tic Tac Toe dengan teman.
- `!hompimpa <start/join/play>`: Game Hompimpa untuk menentukan pemenang/pecundang.
- `!coinflip @user <taruhan?>`: Game lempar koin (taruhan opsional).
- `!math <level>`: Kuis matematika dengan berbagai tingkat kesulitan dan hadiah.
- `!tebak...`: Berbagai game tebak-tebakan (`tebakemoji`, `tebakkpop`, `tebaklirik`, `tebakmakanan`, dll.).
- `!suit @user`: Bermain Gunting Batu Kertas melawan teman.

### Fun
- `!pasangan <tembak/putus/cek>`: Fitur untuk menjalin hubungan di server.
- `/alay <teks>`: Mengubah teks menjadi format aL4y.
- `/cekjodoh <@user?>`: Ramalan jodoh.
- `!cecan <kategori>`: Mengirim gambar acak berdasarkan kategori.
- `!quotes`, `!motivasi`, dll.: Mengirim kutipan acak.

### 🛠️ Tools & Info
- `/menu`: Menu bantuan interaktif dengan dropdown.
- `/ping`: Mengecek latensi bot.
- `!get <url>`: Mengambil konten mentah dari sebuah URL.
- `!device <@user?>`: Mengecek status perangkat (Desktop/Mobile) pengguna.
- `!whois <domain>` & `!whois2 <domain>`: Informasi domain.
- `!ip <ip_address>`: Informasi alamat IP.
- `!speedtest`: Tes kecepatan internet server bot.
- `!subdomain <check/create>`: Mengelola subdomain melalui API Anda.
- `!igstalk`, `!ttstalk`, `!twstalk`, `!ytstalk`: Stalking profil media sosial.

### 👑 Owner
- `!eval <code>`: Menjalankan kode JavaScript.
- `$ <command>`: Menjalankan perintah terminal/shell.
- `!ban <add/remove/list>`: Mengelola daftar ban pengguna bot.
- `!eco <add/set><money/limit>`: Mengelola ekonomi pengguna.

---


## 🛠️ Cara Membuat Bot Discord dari Awal

### 1. Login ke Discord Developer Portal

- Buka [https://discord.com/developers/applications](https://discord.com/developers/applications)
- Login dengan akun Discord kamu.

### 2. Buat Aplikasi Baru

- Klik tombol **"New Application"**.
- Isi nama aplikasi (bebas, misal: `BetaBotz`) lalu klik **"Create"**.

### 3. Buat Bot

- Di sidebar kiri, klik menu **"Bot"**.
- Klik tombol **"Add Bot"** lalu **"Yes, do it!"**.
- (Opsional) Ganti nama dan avatar bot sesuai keinginan.

### 4. Ambil Token Bot

- Di halaman Bot, klik **"Reset Token"** lalu **"Yes, do it!"**.
- Klik **"Copy"** untuk menyalin token bot.
- **Jangan bagikan token ke siapapun!**
- Salin `.env.example` menjadi `.env`, lalu isi `DISCORD_BOT_TOKEN`.

### 5. Atur Permissions Bot

- Masih di halaman Bot, scroll ke bagian **Privileged Gateway Intents**.
- Aktifkan **MESSAGE CONTENT INTENT** (dan intents lain jika dibutuhkan).
- Klik **Save Changes**.

### 6. Invite Bot ke Server

- Di sidebar kiri, klik menu **"OAuth2"** > **"URL Generator"**.
- Centang **"bot"** di bagian scopes.
- Di bagian **Bot Permissions**, centang permission yang dibutuhkan, misal:
  - `Send Messages`
  - `Read Messages/View Channels`
  - `Attach Files`
  - `Embed Links`
  - `Manage Messages` (opsional)
- Copy URL yang muncul di bawah, lalu buka di browser.
- Pilih server yang kamu kelola, klik **"Authorize"**.

### 7. Jalankan Bot

- Salin `.env.example` menjadi `.env` dan isi pengaturan yang diperlukan. Pasang Bun, lalu jalankan:
  ```bash
  bun install
  bun run start
  ```
- Secara default, data RPG dan reminder menggunakan database API. Untuk memakai SQLite lokal:
  ```bash
  bun run start:local
  ```
  File SQLite otomatis dibuat di `data/betabotz-local.sqlite` jika belum ada. Database memakai WAL, durabilitas `synchronous=FULL`, dan tabel yang sudah ada tidak dihapus atau dibuat ulang.
- Untuk pengembangan dengan hot reload:
  ```bash
  bun run dev
  ```
- Untuk hot reload tau menjalakan dengan SQLite lokal:
  ```bash
  bun run dev:local
  ```
- Atau dengan PM2:
  ```bash
  pm2 start "bun run start" --name betabotzdc && pm2 save && pm2 logs
  ```
- Atau dengan Docker:
  ```bash
  docker compose up -d
  ```
- Jika berhasil, bot akan online di server Discord kamu.

### Konfigurasi

Semua credential dan pengaturan server disimpan di `.env`. Isi hanya ID yang dibutuhkan:

- `DISCORD_ERROR_REPORT_CHANNEL_ID`: channel privat untuk laporan error bot dan laporan pengguna melalui `!lapor`.
- `DISCORD_PREFIX`: prefix command, default `!`.
- `DISCORD_GUILD_ID`: opsional, untuk mendaftarkan slash command ke satu server saat pengembangan. Kosong berarti global.
- `API_KEY_LANN` dan `API_KEY_DANA`: API key untuk layanan yang digunakan bot.
- `LOCAL_DATABASE_PATH`: path opsional untuk file SQLite mode lokal; default `./data/betabotz-local.sqlite`.
- `FFMPEG_PATH`, `CWEBP_PATH`, `IMG2WEBP_PATH`: opsional, lokasi tool konversi media untuk mengubah gambar/video `!smeme` menjadi stiker WebP. Semua sudah dipasang pada Docker image.

Isi hanya variabel yang diperlukan oleh fitur yang digunakan. Jangan commit file `.env`.
Mode SQLite menggantikan database API hanya untuk data pengguna/RPG dan reminder yang disediakan oleh database handler; fitur lain yang memanggil API eksternal tetap menggunakan API tersebut.

---

## ⚠️ Catatan

- Pastikan bot punya permission yang cukup di semua channel yang digunakan.
- Untuk fitur AI, game, dan yang lain, pastikan API key yang diperlukan telah diisi di `.env`.
- Jika ingin menambah plugin, gunakan ESM (`import` dan `export default`) dan letakkan file di folder plugin yang terdaftar di `pluginFolders.config.js`.

---

## 👥 Kontributor

- [@Danaputra](https://github.com/DanaPutra133)
- [@udinxxyz](https://github.com/udinxxyz)
- [@BetaBotz](https://github.com/ERLANRAHMAT)
- [@ArteonStudio](https://arteonstudio.site)
- Dan semua yang berkontribusi!

---

## 📄 Lisensi

MIT License