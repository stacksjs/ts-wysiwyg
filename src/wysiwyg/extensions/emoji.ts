import type { TriggerConfig, TriggerItem } from '../types'

const EMOJI_DATA = 'smile 😄 grin 😁 joy 😂 rofl 🤣 wink 😉 blush 😊 heart_eyes 😍 kissing 😘 thinking 🤔 sunglasses 😎 party 🥳 cry 😢 sob 😭 angry 😠 mind_blown 🤯 wave 👋 clap 👏 thumbsup 👍 +1 👍 thumbsdown 👎 -1 👎 pray 🙏 muscle 💪 ok 👌 point_right 👉 point_down 👇 raised_hands 🙌 handshake 🤝 fire 🔥 sparkles ✨ star ⭐ zap ⚡ boom 💥 heart ❤️ blue_heart 💙 green_heart 💚 purple_heart 💜 100 💯 rocket 🚀 tada 🎉 trophy 🏆 medal 🏅 crown 👑 gem 💎 bulb 💡 memo 📝 book 📖 bookmark 🔖 link 🔗 paperclip 📎 pushpin 📌 calendar 📅 clock 🕒 hourglass ⏳ lock 🔒 key 🔑 shield 🛡️ wrench 🔧 hammer 🔨 gear ⚙️ mag 🔍 chart 📈 package 📦 bug 🐛 robot 🤖 laptop 💻 phone 📱 camera 📷 video 🎥 music 🎵 megaphone 📣 bell 🔔 mail ✉️ globe 🌍 sun ☀️ moon 🌙 cloud ☁️ rainbow 🌈 coffee ☕ pizza 🍕 beer 🍺 cake 🎂 check ✅ white_check_mark ✅ x ❌ warning ⚠️ info ℹ️ question ❓ exclamation ❗ eyes 👀 ship 🚢 seedling 🌱'

const EMOJI_LIST: Array<[string, string]> = (() => {
  const parts = EMOJI_DATA.split(' ')
  const out: Array<[string, string]> = []
  for (let i = 0; i < parts.length; i += 2) out.push([parts[i]!, parts[i + 1]!])
  return out
})()

export interface EmojiTriggerOptions {
  /** Extra custom emoji entries (`[shortcode, glyph]`). */
  custom?: Array<[string, string]>
  /** Maximum results shown in the picker. Default `8`. */
  maxResults?: number
}

/**
 * Curated `:emoji:` autocomplete trigger compatible with `options.triggers`.
 */
export function createEmojiTrigger(options: EmojiTriggerOptions = {}): TriggerConfig {
  const catalog = options.custom ? [...options.custom, ...EMOJI_LIST] : EMOJI_LIST
  const maxResults = options.maxResults ?? 8

  return {
    char: ':',
    minChars: 1,
    maxResults,
    onSearch(query: string): TriggerItem[] {
      const q = query.toLowerCase()
      return catalog
        .filter(([name]) => name.includes(q))
        .slice(0, maxResults)
        .map(([name, glyph]) => ({
          id: name,
          label: `${glyph} :${name}:`,
          value: glyph,
        }))
    },
  }
}
