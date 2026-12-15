import type { Locale } from '../i18n';

export interface InspirationalQuoteItem {
  text: string;
  author?: string;
}

export const INSPIRATIONAL_QUOTES: Record<Locale, InspirationalQuoteItem[]> = {
  'zh-CN': [
    { text: '道阻且长，行则将至；行而不辍，未来可期。', author: '荀子' },
    { text: '怕什么真理无穷，进一寸有一寸的欢喜。', author: '胡适' },
    { text: '流水不争先，争的是滔滔不绝。', author: '道德经' },
    { text: '博观而约取，厚积而薄发。', author: '苏轼' },
    { text: '日拱一卒，功不唐捐。', author: '胡适' },
    { text: '种一棵树最好的时间是十年前，其次是现在。' },
    { text: '追风赶月莫停留，平芜尽处是春山。' },
    { text: '知不足而奋进，望远山而力行。' },
    { text: '写作，是让思考变得清晰可见的最好方式。' },
    { text: '星光不问赶路人，时光不负有心人。' },
    { text: '不驰于空想，不骛于虚声。', author: '李大钊' },
    { text: '凡是过往，皆为序章。', author: '莎士比亚' },
    { text: '越是喧嚣的时代，越需要安静写下深度的思考。' },
    { text: '把复杂留给自己，把清晰留给文字。' },
    { text: '行动，是治愈焦虑的最好良药。' },
    { text: '每一次落笔，都是在雕刻未来的自己。' },
    { text: '慢下来，但别停下来。' },
    { text: '长期主义者，终将与时间为友。' },
    { text: '宁静致远，澹泊明志。', author: '诸葛亮' },
    { text: '保持热爱，奔赴下一场山海。' },
    { text: '专注当下这一行字，世界自会为你让路。' },
    { text: '精进不在一日之功，而在日日不断之滴水穿石。' },
    { text: '用输入丰盈灵魂，用输出照亮世界。' },
    { text: '与其仰望星空，不如先点亮手边的一盏灯。' },
    { text: '知行合一，于细微处见真章。', author: '王阳明' },
    { text: '简单，是终极的复杂。', author: '达·芬奇' },
    { text: 'Stay hungry, stay foolish.', author: 'Steve Jobs' },
    { text: '真正的高手，都是把最基础的事做到极致。' },
  ],
  en: [
    { text: 'Writing is nature’s way of letting you see how sloppy your thinking is.', author: 'Leslie Lamport' },
    { text: 'The best time to plant a tree was 20 years ago. The second best time is now.' },
    { text: 'Simplicity is the ultimate sophistication.', author: 'Leonardo da Vinci' },
    { text: 'Small daily improvements over time lead to stunning results.' },
    { text: 'Stay hungry, stay foolish.', author: 'Steve Jobs' },
    { text: 'Clarity of writing usually follows clarity of thought.' },
    { text: 'Action is the foundational key to all success.', author: 'Pablo Picasso' },
    { text: 'What is past is prologue.', author: 'William Shakespeare' },
    { text: 'Focus on the next sentence; the chapter will take care of itself.' },
    { text: 'Discipline is choosing between what you want now and what you want most.' },
    { text: 'Make it work, make it right, make it fast.', author: 'Kent Beck' },
    { text: 'Long-term consistency beats short-term intensity.' },
    { text: 'Quiet minds produce the sharpest ideas.' },
    { text: 'Every word written is a small vote for the thinker you want to become.' },
  ],
  ja: [
    { text: '千里の道も一歩から。', author: '老子' },
    { text: '継続は力なり。' },
    { text: '書くことは、思考を澄ませる最も確かな方法だ。' },
    { text: '木を植えるのに最良の時は20年前、次に良い時は今だ。' },
    { text: '静けさの中にこそ、深い知恵は宿る。' },
    { text: '今日の一行が、未来の自分を形づくる。' },
    { text: 'シンプルさは究極の洗練である。', author: 'レオナルド・ダ・ヴィンチ' },
    { text: '焦らず、しかし休まず。', author: 'ゲーテ' },
    { text: '小さな積み重ねが、やがて大きな山を動かす。' },
    { text: 'Stay hungry, stay foolish.', author: 'Steve Jobs' },
  ],
};

/**
 * Computes a stable starting quote index for today's local date so the quote
 * refreshes naturally every morning while staying consistent across reloads.
 */
export function getDailyQuoteIndex(length: number, date = new Date()): number {
  if (length <= 0) return 0;
  const dayKey =
    date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
  return Math.abs(dayKey * 2654435761) % length;
}
