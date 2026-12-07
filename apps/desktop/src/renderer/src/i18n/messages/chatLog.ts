import { defineMessages } from '../define';

/** Chat lines in the control panel (overview and chat log). */
export default defineMessages({
  'zh-TW': {
    roles: { broadcaster: '實況主', moderator: '管理員', vip: 'VIP', subscriber: '訂閱' },
    deleted: '已刪除',
    filtered: (reason: string) => `已過濾・${reason}`,
    filteredBy: { user: '隱藏的使用者', prefix: '開頭字元', keyword: '關鍵字', link: '連結' },
    hideUser: (name: string) => `隱藏 ${name} 的訊息`,
    pin: '釘選到直播畫面',
    unpin: '取消釘選',
    pinned: '已釘選',
    separator: '：',
    recipients: (count: number) => `收到的人（${count}）`,
  },
  en: {
    roles: { broadcaster: 'Streamer', moderator: 'Mod', vip: 'VIP', subscriber: 'Sub' },
    deleted: 'Deleted',
    filtered: (reason: string) => `Filtered · ${reason}`,
    filteredBy: { user: 'Hidden user', prefix: 'First character', keyword: 'Keyword', link: 'Link' },
    hideUser: (name: string) => `Hide messages from ${name}`,
    pin: 'Pin to stream',
    unpin: 'Unpin',
    pinned: 'Pinned',
    separator: ': ',
    recipients: (count: number) => `Recipients (${count})`,
  },
  ja: {
    roles: { broadcaster: '配信者', moderator: 'モデレーター', vip: 'VIP', subscriber: 'サブスク' },
    deleted: '削除済み',
    filtered: (reason: string) => `フィルター済み・${reason}`,
    filteredBy: { user: '非表示のユーザー', prefix: '先頭の文字', keyword: 'キーワード', link: 'リンク' },
    hideUser: (name: string) => `${name} のメッセージを非表示`,
    pin: '配信画面に固定',
    unpin: '固定を解除',
    pinned: '固定中',
    separator: '：',
    recipients: (count: number) => `受け取った人（${count}）`,
  },
});
