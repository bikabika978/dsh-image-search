/**
 * 从 Lens 的标题里"投票"出主体名。
 * 60 条视觉匹配的标题往往反复出现同一个专有名词（角色名/地名/商品名），
 * 用文档频率统计就能在没有 knowledge_graph 时给出候选。
 */

const CJK_STOP = new Set([
  '图片', '高清', '壁纸', '素材', '大全', '免费', '下载', '头像', '动漫', '二次元', '分享',
  '最新', '热门', '合集', '专辑', '图片集', '摄影', '作品', '视频', '网站', '官网', '首页',
  '推荐', '原创', '插画', '绘画', '艺术', '设计', '创意', '搞笑', '可爱', '好看', '桌面',
  '手机', '电脑', '游戏', '漫画', '小说', '电影', '电视剧', '中心', '平台', '商城', '商店',
  '商品', '价格', '报价', '购买', '现货', '包邮', '淘宝', '京东', '天猫', '拼多多', '官方',
])

const LATIN_STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'you', 'your', 'are', 'was', 'have',
  'what', 'when', 'where', 'which', 'about', 'more', 'most', 'best', 'new', 'free', 'download',
])

/** 取一段文本里的候选名（拉丁：首字母大写的词/相邻词组；中文：n-gram）。 */
function rawCandidates(text) {
  const out = []
  const source = String(text || '')

  // 拉丁：首字母大写、长度 >= 4 的词
  const words = source.match(/[A-Za-z][A-Za-z0-9'’&.-]*/g) || []
  const candidateWords = words.filter((w) => /^[A-Z][A-Za-z0-9'’&.-]{3,}$/.test(w) && !LATIN_STOP.has(w.toLowerCase()))
  for (const w of candidateWords) out.push(w)

  // 相邻候选词组成词组（Hatsune miku → Hatsune Miku），后一个词允许小写
  for (let i = 0; i + 1 < words.length; i++) {
    const a = words[i]
    const b = words[i + 1]
    if (!candidateWords.includes(a)) continue
    if (!/^[A-Za-z][A-Za-z0-9'’&.-]{2,}$/.test(b)) continue
    out.push(`${a} ${b}`)
  }

  // 中文：连续汉字串的 2~6 字 n-gram
  for (const run of source.match(/[\u3400-\u9fff]{2,}/g) || []) {
    for (let len = 2; len <= Math.min(6, run.length); len++) {
      for (let i = 0; i + len <= run.length; i++) {
        const gram = run.slice(i, i + len)
        if (!CJK_STOP.has(gram)) out.push(gram)
      }
    }
  }
  return out
}

/**
 * 统计候选名在各条标题里的出现次数。
 * @param {Array<{title?:string, source?:string}>} items
 * @param {{minCount?:number, limit?:number}} options
 * @returns {Array<{name:string, count:number, sources:string[]}>}
 */
export function consensusFromTitles(items, { minCount = 3, limit = 3 } = {}) {
  const stats = new Map() // key -> { display, count, sources:Set }
  for (const item of items || []) {
    const title = item?.title
    if (!title) continue
    const seen = new Set()
    for (const cand of rawCandidates(title)) {
      const key = cand.toLowerCase()
      if (seen.has(key)) continue // 同一条标题内只记一次
      seen.add(key)
      const entry = stats.get(key) || { display: cand, count: 0, sources: new Set() }
      entry.count += 1
      entry.display = cand
      if (item.source) entry.sources.add(String(item.source).slice(0, 40))
      stats.set(key, entry)
    }
  }

  const list = [...stats.values()]
    .filter((e) => e.count >= minCount)
    .map((e) => ({ name: e.display, count: e.count, sources: [...e.sources].slice(0, 3) }))
    .sort((a, b) => b.count - a.count || b.name.length - a.name.length)

  // 去掉被更长的同名候选"包含且频次不过半"的短候选（Miku 之于 Hatsune Miku）
  const filtered = list.filter((cand, index) => {
    const lower = cand.name.toLowerCase()
    return !list.some((other, otherIndex) => {
      if (otherIndex === index) return false
      const ol = other.name.toLowerCase()
      return ol !== lower && ol.includes(lower) && other.count >= cand.count * 0.5
    })
  })

  return filtered.slice(0, limit)
}
