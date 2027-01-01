export const TEAMS = {
  WEREWOLF: 'Werewolf',
  VILLAGER: 'Villager',
  JESTER: 'Jester',
  LOVERS: 'Lovers'
};

export const AURA = {
  GOOD: 'Baik',
  EVIL: 'Jahat',
  UNKNOWN: 'Tidak Jelas'
};

export const TEAM_META = {
  [TEAMS.WEREWOLF]: {
    label: 'Tim Werewolf',
    emoji: '🐺',
    color: 0xe74c3c,
    goal: 'Samakan atau lebihi jumlah warga hidup dengan jumlah Werewolf pembunuh.'
  },
  [TEAMS.VILLAGER]: {
    label: 'Tim Villager',
    emoji: '🏡',
    color: 0x2ecc71,
    goal: 'Eliminasi seluruh Werewolf pembunuh (Werewolf & Alpha Wolf).'
  },
  [TEAMS.JESTER]: {
    label: 'Tim Netral (Jester)',
    emoji: '🃏',
    color: 0x9b59b6,
    goal: 'Buat warga menggantungmu saat voting siang untuk menang sendirian.'
  },
  [TEAMS.LOVERS]: {
    label: 'Pasangan Lovers',
    emoji: '💘',
    color: 0xff69b4,
    goal: 'Bertahan hidup berdua hingga menjadi 2 pemain terakhir dari tim berbeda.'
  }
};

/**
 * Definisi seluruh 13 role Werewolf.
 * Properti penting:
 * - countsAsWolf: dihitung sebagai Werewolf pembunuh untuk syarat menang (Sorcerer = false!).
 * - aura: hasil yang dilihat Seer (Seer hanya melihat aura, bukan nama role persis).
 * - seesWolfTeam: dapat melihat rekan sesama tim Werewolf di panel rahasia.
 * - nightStage: 1 = paralel malam, 2 = giliran khusus Witch setelah target Wolf ditentukan, 0 = tidak ada.
 * - mandatoryNight: jika tidak beraksi di malam hari, kena AFK strike.
 */
export const ROLES = {
  werewolf: {
    id: 'werewolf',
    name: 'Werewolf',
    emoji: '🐺',
    team: TEAMS.WEREWOLF,
    countsAsWolf: true,
    aura: AURA.EVIL,
    seesWolfTeam: true,
    nightStage: 1,
    mandatoryNight: true,
    shortDesc: 'Memangsa 1 warga setiap malam bersama kawanan.',
    description: 'Setiap malam, berkoordinasi dan pilih 1 pemain di luar tim Werewolf untuk dimangsa. Menang jika jumlah Werewolf pembunuh >= jumlah warga hidup.'
  },
  alpha_wolf: {
    id: 'alpha_wolf',
    name: 'Alpha Wolf',
    emoji: '🐾',
    team: TEAMS.WEREWOLF,
    countsAsWolf: true,
    aura: AURA.GOOD,
    seesWolfTeam: true,
    nightStage: 1,
    mandatoryNight: true,
    shortDesc: 'Werewolf pemimpin; terbaca Baik saat diterawang Seer.',
    description: 'Ikut memangsa setiap malam bersama tim Werewolf. Kekuatan khusus: saat diterawang Seer, auramu selalu terbaca **Baik**.'
  },
  sorcerer: {
    id: 'sorcerer',
    name: 'Sorcerer',
    emoji: '🔮',
    team: TEAMS.WEREWOLF,
    countsAsWolf: false,
    aura: AURA.EVIL,
    seesWolfTeam: true,
    nightStage: 1,
    mandatoryNight: true,
    shortDesc: 'Pendukung tim WW; bisa menerawang role asli pemain.',
    description: 'Sekutu tim Werewolf (tidak dihitung sebagai WW pembunuh dalam syarat menang). Setiap malam, terawang 1 pemain untuk melihat **role aslinya** agar timmu bisa memburu Seer atau power role.'
  },
  seer: {
    id: 'seer',
    name: 'Seer',
    emoji: '👳',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 1,
    mandatoryNight: true,
    shortDesc: 'Menerawang aura tim 1 pemain setiap malam.',
    description: 'Setiap malam, pilih 1 pemain untuk melihat **aura timnya** (`Baik`, `Jahat`, atau `Tidak Jelas`). Hati-hati: Alpha Wolf terbaca `Baik`!'
  },
  guardian: {
    id: 'guardian',
    name: 'Guardian',
    emoji: '👼',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 1,
    mandatoryNight: true,
    shortDesc: 'Melindungi 1 pemain per malam (diri sendiri maks 1x).',
    description: 'Setiap malam, lindungi 1 pemain dari serangan Werewolf & Shooter (racun Witch menembus perisai). Boleh melindungi pemain lain yang sama berulang kali, tetapi **diri sendiri maksimal 1x per game**.'
  },
  witch: {
    id: 'witch',
    name: 'Witch',
    emoji: '🧪',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 2,
    mandatoryNight: false,
    shortDesc: 'Punya 1x Heal (korban WW) dan 1x Poison (tembus perisai).',
    description: 'Memiliki 1 ramuan **Heal** (menyelamatkan target serangan Werewolf malam itu, termasuk diri sendiri) dan 1 ramuan **Poison** (membunuh siapa saja, menembus perisai Guardian). Maksimal 1 ramuan per malam.'
  },
  shooter: {
    id: 'shooter',
    name: 'Shooter',
    emoji: '🔫',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 1,
    mandatoryNight: false,
    shortDesc: 'Memiliki 1 peluru untuk menembak di malam hari.',
    description: 'Memiliki **1 peluru** selama permainan. Pada malam hari, kamu boleh menembak 1 pemain yang dicurigai atau menyimpan peluru untuk malam berikutnya.'
  },
  hunter: {
    id: 'hunter',
    name: 'Hunter',
    emoji: '🎯',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 0,
    mandatoryNight: false,
    shortDesc: 'Saat mati, bisa menembak 1 pemain lain untuk ikut tewas.',
    description: 'Tidak punya aksi malam rutin. Namun jika kamu tewas (malam atau digantung) dan tidak dihidupkan Angel, kamu punya 20 detik untuk melepaskan **tembakan terakhir** ke 1 pemain hidup.'
  },
  angel: {
    id: 'angel',
    name: 'Angel',
    emoji: '🕊️',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 0,
    mandatoryNight: false,
    shortDesc: 'Menghidupkan kembali korban tewas (2x kesempatan).',
    description: 'Kamu memiliki **2 kesempatan** untuk menghidupkan kembali pemain yang baru saja tewas (korban malam atau hasil voting, kecuali kemenangan Joker). Peran korban disembunyikan sampai kamu mengambil keputusan.'
  },
  cupid: {
    id: 'cupid',
    name: 'Cupid',
    emoji: '💘',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 1,
    mandatoryNight: false,
    shortDesc: 'Malam ke-1 menjodohkan 2 pemain jadi sepasang Lovers.',
    description: 'Khusus **Malam ke-1**, pilih 2 pemain (boleh termasuk dirimu sendiri) untuk menjadi sepasang **Lovers**. Jika salah satu mati permanen, pasangannya ikut mati patah hati. Jika keduanya berasal dari tim berbeda dan jadi 2 pemain terakhir, mereka menang berdua!'
  },
  mayor: {
    id: 'mayor',
    name: 'Mayor',
    emoji: '🎖️',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 0,
    mandatoryNight: false,
    shortDesc: 'Suara saat voting siang bernilai 2x lipat.',
    description: 'Pemimpin desa terhormat. Suaramu pada sesi voting siang hari dihitung **2 suara** secara otomatis (identitasmu tidak dibocorkan selama voting berlangsung).'
  },
  villager: {
    id: 'villager',
    name: 'Villager',
    emoji: '👱‍♂️',
    team: TEAMS.VILLAGER,
    countsAsWolf: false,
    aura: AURA.GOOD,
    seesWolfTeam: false,
    nightStage: 0,
    mandatoryNight: false,
    shortDesc: 'Warga biasa — andalkan diskusi dan voting siang.',
    description: 'Kamu tidak punya kemampuan malam khusus. Gunakan logika, analisis percakapan, dan suaramu saat voting siang untuk menemukan seluruh Werewolf.'
  },
  joker: {
    id: 'joker',
    name: 'Joker',
    emoji: '🃏',
    team: TEAMS.JESTER,
    countsAsWolf: false,
    aura: AURA.UNKNOWN,
    seesWolfTeam: false,
    nightStage: 0,
    mandatoryNight: false,
    shortDesc: 'Menang sendirian jika berhasil digantung warga.',
    description: 'Peran netral. Tugasmu adalah memancing kecurigaan agar warga menggantungmu saat voting siang. Jika berhasil digantung, **kamu langsung menang sendirian**!'
  }
};

export const ROLE_ORDER = [
  'werewolf',
  'alpha_wolf',
  'sorcerer',
  'seer',
  'guardian',
  'witch',
  'shooter',
  'hunter',
  'angel',
  'cupid',
  'mayor',
  'villager',
  'joker'
];

export function getRole(roleId) {
  return ROLES[roleId] || ROLES.villager;
}

export function getRolesByTeam(team) {
  return ROLE_ORDER.map((id) => ROLES[id]).filter((role) => role.team === team);
}

export function getTeamLabel(team) {
  return TEAM_META[team]?.label || `Tim ${team}`;
}

export function getAuraBadge(aura) {
  if (aura === AURA.EVIL) return '🐺 Jahat';
  if (aura === AURA.GOOD) return '🟢 Baik';
  return '🟡 Tidak Jelas';
}

export function initRoleExtras(role) {
  switch (role.id) {
    case 'shooter':
      return { bullets: 1 };
    case 'witch':
      return { heals: 1, poisons: 1 };
    case 'angel':
      return { revives: 2 };
    case 'guardian':
      return { selfProtectUsed: false };
    case 'hunter':
      return { shotFired: false };
    case 'cupid':
      return { cupidUsed: false };
    default:
      return {};
  }
}
