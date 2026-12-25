/** 原稿からの相対パスを、プロジェクトの根からのパスにする。外に出るものは null。 */
export function resolvePath(chapter: string, href: string): string | null {
  if (/^[a-z]+:/i.test(href)) return null
  const parts = href.startsWith('/') ? [] : chapter.split('/').slice(0, -1)
  for (const p of href.split('/')) {
    if (p === '..') {
      if (!parts.length) return null
      parts.pop()
    } else if (p && p !== '.') parts.push(p)
  }
  return parts.join('/')
}

/** 本のフォルダの中の `file` を、原稿 `chapter` から見た相対パスにする。 */
export function relativePath(chapter: string, file: string): string {
  const from = chapter.split('/').slice(0, -1)
  const to = file.split('/')
  while (from.length && to.length > 1 && from[0] === to[0]) (from.shift(), to.shift())
  return [...from.map(() => '..'), ...to].join('/')
}
