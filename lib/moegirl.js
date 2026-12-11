/**
 * 萌娘百科查询（MediaWiki API）。
 * 页面 HTML 会被 Cloudflare 挡（403），但 api.php 可以正常访问。
 * 内容许可：CC BY-NC-SA 3.0 CN —— 使用时必须署名并链回原页面。
 */
const API = 'https://zh.moegirl.org.cn/api.php'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const LICENSE = 'CC BY-NC-SA 3.0 CN'

function pageUrl(title) {
  return `https://zh.moegirl.org.cn/${encodeURIComponent(String(title).replace(/ /g, '_'))}`
}

async function mw(params, { signal, timeoutMs = 6000 } = {}) {
  const url = `${API}?${new URLSearchParams({ format: 'json', ...params })}`
  const res = await fetch(url, {
    headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean)),
  })
  if (!res.ok) throw new Error(`萌娘百科 HTTP ${res.status}`)
  const json = await res.json()
  if (json.error) throw new Error(`萌娘百科：${json.error.info || json.error.code}`)
  return json
}

function firstPage(json) {
  const pages = json?.query?.pages
  return pages ? Object.values(pages)[0] : undefined
}

function isDisambiguation(page) {
  if (page?.pageprops && Object.prototype.hasOwnProperty.call(page.pageprops, 'disambiguation')) return true
  return /可以指|需要消歧义|消歧义页/.test(page?.extract || '')
}

function workTokens(work) {
  return [...String(work || '').matchAll(/[A-Za-z][A-Za-z0-9:!.\-]{1,}/g)]
    .map((m) => m[0].toLowerCase())
    .filter((t) => t.length >= 2)
}

function pickDisambiguationLink(links, name, work) {
  const base = String(name).replace(/[（(].*$/, '').trim()
  if (!base) return undefined
  const tokens = workTokens(work)
  const scored = links
    .filter((l) => l.title && l.title.includes(base) && l.title !== base)
    .map((l) => {
      const title = l.title.toLowerCase()
      const score = tokens.filter((t) => title.includes(t)).length
      return { title: l.title, score }
    })
    .sort((a, b) => b.score - a.score || a.title.length - b.title.length)
  return scored[0]?.score > 0 ? scored[0].title : undefined
}

async function fetchPage(title, { signal, maxChars }) {
  const json = await mw(
    {
      action: 'query',
      redirects: '1',
      prop: 'extracts|pageimages|pageprops|info',
      exintro: '1',
      explaintext: '1',
      exchars: String(maxChars),
      piprop: 'thumbnail',
      pithumbsize: '240',
      inprop: 'url',
      titles: title,
    },
    { signal },
  )
  return firstPage(json)
}

function summarizePage(page, maxChars) {
  const extract = String(page.extract || '').replace(/\s+/g, ' ').trim()
  return {
    source: '萌娘百科',
    title: page.title,
    url: page.fullurl || pageUrl(page.title),
    summary: extract.slice(0, maxChars),
    thumbnail: page.thumbnail?.source,
    license: LICENSE,
    disambiguation: false,
  }
}

/**
 * 查询一个角色/条目。
 * @param {string} name - 角色名（日文/中文都可以）
 * @param {{work?:string, signal?:AbortSignal, maxChars?:number, cache?:object}} options
 */
export async function lookupMoegirl(name, { work, signal, maxChars = 400, cache } = {}) {
  const query = String(name || '').trim()
  if (!query) return undefined
  const cacheKey = `moegirl|${query}|${work || ''}`
  const cached = await cache?.get(cacheKey)
  if (cached !== undefined) return cached

  let result
  try {
    let page = await fetchPage(query, { signal, maxChars })
    // 精确标题不存在 → 用 opensearch 找规范标题
    if (!page || page.missing !== undefined) {
      const os = await mw({ action: 'opensearch', search: query, limit: '5' }, { signal })
      const titles = Array.isArray(os?.[1]) ? os[1] : []
      for (const title of titles.slice(0, 3)) {
        const candidate = await fetchPage(title, { signal, maxChars })
        if (candidate && candidate.missing === undefined) {
          page = candidate
          break
        }
      }
    }
    if (!page || page.missing !== undefined) return undefined

    if (isDisambiguation(page)) {
      const linksJson = await mw(
        { action: 'query', prop: 'links', pllimit: 'max', plnamespace: '0', titles: page.title },
        { signal },
      )
      const links = firstPage(linksJson)?.links || []
      // 用重定向后的页面标题匹配（レム → 雷姆，链接里是中文）
      const target = pickDisambiguationLink(links, page.title, work)
      if (target) {
        const specific = await fetchPage(target, { signal, maxChars })
        if (specific && specific.missing === undefined) page = specific
      } else {
        result = {
          source: '萌娘百科',
          title: page.title,
          url: page.fullurl || pageUrl(page.title),
          summary: '',
          thumbnail: undefined,
          license: LICENSE,
          disambiguation: true,
          candidates: links
            .filter((l) => l.title && l.title.includes(String(query).replace(/[（(].*$/, '').trim()))
            .slice(0, 5)
            .map((l) => ({ title: l.title, url: pageUrl(l.title) })),
        }
        await cache?.set(cacheKey, result)
        return result
      }
    }

    result = summarizePage(page, maxChars)
    await cache?.set(cacheKey, result)
  } catch {
    return undefined
  }
  return result
}
