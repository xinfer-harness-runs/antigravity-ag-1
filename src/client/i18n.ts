import { parseCard, type CardCode, type Rank } from '../rules/cards.js';

export type Lang = 'en' | 'zh';

const STORAGE_KEY = 'guandan_lang';

export function getInitialLang(): Lang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

export function saveLang(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // ignore storage errors
  }
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
}

const EN_RANK_WORD: Record<Rank, string> = {
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  '6': '6',
  '7': '7',
  '8': '8',
  '9': '9',
  '10': '10',
  J: 'jack',
  Q: 'queen',
  K: 'king',
  A: 'ace',
};

const EN_SUIT_WORD: Record<string, string> = {
  S: 'spades',
  H: 'hearts',
  C: 'clubs',
  D: 'diamonds',
};

const ZH_SUIT_WORD: Record<string, string> = {
  S: '黑桃',
  H: '红桃',
  C: '梅花',
  D: '方块',
};

export function formatCardName(code: CardCode, lang: Lang): string {
  if (code === 'SJ') return lang === 'zh' ? '小王' : 'small joker';
  if (code === 'BJ') return lang === 'zh' ? '大王' : 'big joker';
  const { rank, suit } = parseCard(code);
  if (lang === 'zh') {
    return `${ZH_SUIT_WORD[suit!]}${rank}`;
  }
  return `${EN_RANK_WORD[rank as Rank]} of ${EN_SUIT_WORD[suit!]}`;
}

export function formatCardNameWithArticle(code: CardCode, lang: Lang): string {
  const name = formatCardName(code, lang);
  if (lang === 'zh') return name;
  return `the ${name}`;
}

export function formatSuitSymbol(suit: string | null): string {
  switch (suit) {
    case 'S':
      return '♠';
    case 'H':
      return '♥';
    case 'C':
      return '♣';
    case 'D':
      return '♦';
    default:
      return '';
  }
}

export function formatCardsLeft(count: number, lang: Lang): string {
  if (lang === 'zh') return `${count}张`;
  return count === 1 ? '1 card' : `${count} cards`;
}

export function formatPlace(placeIndex: number, lang: Lang): string {
  if (lang === 'zh') {
    return ['头游', '二游', '三游', '末游'][placeIndex] ?? '';
  }
  return ['1st', '2nd', '3rd', '4th'][placeIndex] ?? '';
}

export function seatRoleName(relSeat: number, lang: Lang): string {
  if (lang === 'zh') {
    return ['我', '下家', '对家', '上家'][relSeat] ?? '';
  }
  return ['you', 'next opponent', 'partner', 'previous opponent'][relSeat] ?? '';
}

export function seatRoleTitle(relSeat: number, lang: Lang): string {
  const name = seatRoleName(relSeat, lang);
  if (lang === 'zh') return name;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export const TEXT = {
  en: {
    brand: 'Guandan',
    brandSub: '掼 蛋',
    about: 'About',
    langSwitch: '中文',
    homeTagline: 'A partnership card game. Play from two to ace with three bots at your table.',
    displayName: 'Display name',
    startWithBots: 'Start a table with three bots',
    starting: 'Starting...',
    play: 'Play',
    pass: 'Pass',
    hint: 'Hint',
    yourHand: 'your hand',
    passAction: 'Pass',
    tributeStatusLabel: 'tribute',
    turnStatusLabel: 'turn',
    levelsStatusLabel: 'levels',
    timeLeftLabel: 'time left',
    yourTurn: 'Your turn',
    handOver: 'Hand over',
    matchOver: 'Match over',
    waiting: 'Waiting',
    tributePhase: 'Tribute',
    returnTributePhase: 'Return tribute',
    tributeRefused: 'Tribute refused: the givers hold both big jokers.',
    giveHighestCard: 'Give your highest card.',
    returnCardPrompt: 'Return a card from 2 to 10.',
    levelsText: (yours: string, other: string) => `Your team: ${yours}. Other team: ${other}.`,
    timeUpWaitYou: 'Time is up: the table is waiting for you to lead.',
    timeUpWaitOther: (who: string) => `Time is up: waiting for ${who} to lead.`,
    timeUpPass: (who: string) => `Time is up: ${who} passed.`,
    timeUpTribute: (who: string) => `Time is up: ${who} gave tribute.`,
    timeUpReturn: (who: string) => `Time is up: ${who} returned tribute.`,
    aboutTitle: 'About Guandan',
    whatIsGuandan: 'What is Guandan',
    howToPlay: 'How to play',
    theRules: 'The rules',
    receivedTag: 'Received',
    email: 'Email',
    password: 'Password',
    signUp: 'Sign up',
    signIn: 'Sign in',
    forgotPassword: 'Forgot password?',
    code: 'Code',
    confirm: 'Confirm',
    sendCode: 'Send code',
    newPassword: 'New password',
    resetPassword: 'Reset password',
    createPrivateTable: 'Create private table',
    privateTable: 'Private table',
    seats: 'seats',
    seatLabel: (n: number) => `Seat ${n}`,
    bot: 'bot',
    aiPlayer: 'AI player',
    empty: 'empty',
    inviteByEmail: 'Invite by email',
    invite: 'Invite',
    addBot: 'Add bot',
    addAiPlayer: 'Add AI player',
    startMatch: 'Start match',
    join: 'Join',
    invitations: 'Invitations',
    noInvitations: 'No invitations right now.',
    passwordResetUnavailable: 'Password reset is not available because no email provider is configured.',
    inviteSent: 'Invitation sent.',
    signInToViewTable: 'Please sign in to view or join this private table.',
    roomVoice: 'Room voice',
    mute: 'Mute',
    roomVolume: 'Room volume',
    micNeededAlert: 'Room voice needs the microphone. Please allow microphone access and try again.',
  },
  zh: {
    brand: '掼蛋',
    brandSub: 'Guandan',
    about: '关于',
    langSwitch: 'English',
    homeTagline: '四人两队的升级牌局。与三位机器人同桌，从2一路打到A。',
    displayName: '昵称',
    startWithBots: '和三个机器人开一桌',
    starting: '正在开桌...',
    play: '出牌',
    pass: '过',
    hint: '提示',
    yourHand: '我的手牌',
    passAction: '过',
    tributeStatusLabel: '进贡',
    turnStatusLabel: '回合',
    levelsStatusLabel: '级别',
    timeLeftLabel: '剩余时间',
    yourTurn: '轮到你出牌',
    handOver: '本局结束',
    matchOver: '比赛结束',
    waiting: '等待开始',
    tributePhase: '进贡',
    returnTributePhase: '还贡',
    tributeRefused: '抗贡：进贡方共持有两张大王。',
    giveHighestCard: '请进贡你最大的牌。',
    returnCardPrompt: '请还贡一张2到10的牌。',
    levelsText: (yours: string, other: string) => `我方：${yours}。对方：${other}。`,
    timeUpWaitYou: '时间到：牌桌正在等你领出。',
    timeUpWaitOther: (who: string) => `时间到：正在等待${who}领出。`,
    timeUpPass: (who: string) => `时间到：${who}已过。`,
    timeUpTribute: (who: string) => `时间到：${who}已进贡。`,
    timeUpReturn: (who: string) => `时间到：${who}已还贡。`,
    aboutTitle: '关于掼蛋',
    whatIsGuandan: '什么是掼蛋',
    howToPlay: '玩法',
    theRules: '规则',
    receivedTag: '收到',
    email: '邮箱',
    password: '密码',
    signUp: '注册',
    signIn: '登录',
    forgotPassword: '忘记密码？',
    code: '验证码',
    confirm: '确认',
    sendCode: '发送验证码',
    newPassword: '新密码',
    resetPassword: '重置密码',
    createPrivateTable: '创建私人牌桌',
    privateTable: '私人牌桌',
    seats: '座位',
    seatLabel: (n: number) => `座位 ${n}`,
    bot: '机器人',
    aiPlayer: 'AI玩家',
    empty: '空位',
    inviteByEmail: '邮箱邀请',
    invite: '邀请',
    addBot: '添加机器人',
    addAiPlayer: '添加AI玩家',
    startMatch: '开始比赛',
    join: '加入',
    invitations: '收到的邀请',
    noInvitations: '暂无收到的邀请。',
    passwordResetUnavailable: '未配置邮件服务，暂不支持重置密码。',
    inviteSent: '邀请已发送。',
    signInToViewTable: '请先登录以查看或加入此私人牌桌。',
    roomVoice: '房间语音',
    mute: '静音',
    roomVolume: '房间音量',
    micNeededAlert: '房间语音需要麦克风。请允许麦克风权限后重试。',
  },
} as const;
