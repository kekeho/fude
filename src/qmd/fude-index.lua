-- fude が作ったファイルです。原稿の \index{よみ@語} を集めて、索引のページを組みます。
-- (Made by fude. Collects \index{sort@term} and typesets the index page.)
-- PDF ではページ番号を、EPUB・Web・Word では章へのリンクを並べる。makeindex などの道具は使わない。

local function is(name) return quarto.doc.is_format(name) end
local stringify = pandoc.utils.stringify

-- ───── \index の中身を読む ─────

-- `"` の次の文字は、記号でも文字として扱う。
local function cut(s, sign)
  local out, now, i = {}, '', 1
  while i <= #s do
    local c = s:sub(i, i)
    if c == '"' and i < #s then
      now = now .. s:sub(i, i + 1)
      i = i + 1
    elseif c == sign then
      out[#out + 1] = now
      now = ''
    else
      now = now .. c
    end
    i = i + 1
  end
  out[#out + 1] = now
  return out
end
local function plain(s) return (s:gsub('"(.)', '%1')) end
local function read(raw)
  local body = raw:match('^\\index{(.*)}$')
  if not body then return nil end
  body = cut(body, '|')[1]
  local levels = {}
  for _, part in ipairs(cut(body, '!')) do
    local at = cut(part, '@')
    levels[#levels + 1] = { yomi = plain(at[1]), term = plain(at[2] or at[1]) }
  end
  return levels
end

-- ───── 並べる順 ─────

local function chars(s)
  local out = {}
  for _, c in utf8.codes(s, true) do out[#out + 1] = c end
  return out
end
-- 濁点、半濁点、小さい字を、もとの字に戻す。
local BASE = {}
for i, c in ipairs(chars('がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽぁぃぅぇぉっゃゅょゎゔ')) do BASE[c] = chars('かきくけこさしすせそたちつてとはひふへほはひふへほあいうえおつやゆよわう')[i] end
local ROWS = { { 'あ', 'お' }, { 'か', 'こ' }, { 'さ', 'そ' }, { 'た', 'と' }, { 'な', 'の' }, { 'は', 'ほ' }, { 'ま', 'も' }, { 'や', 'よ' }, { 'ら', 'ろ' }, { 'わ', 'ん' } }
local CONSONANTS = chars('ㄱㄱㄴㄷㄷㄹㅁㅂㅂㅅㅅㅇㅈㅈㅊㅋㅌㅍㅎ')
local function lower(s) return pandoc.text.lower(s) end
-- よく出る欧文の、記号の付いた字。
local FOLD = {}
for from, to in pairs({ ['àáâãäåāă'] = 'a', ['çćč'] = 'c', ['ďđ'] = 'd', ['èéêëēėęě'] = 'e', ['ìíîïī'] = 'i', ['ł'] = 'l', ['ñńň'] = 'n', ['òóôõöøō'] = 'o', ['řŕ'] = 'r', ['śšş'] = 's', ['ťţ'] = 't', ['ùúûüūů'] = 'u', ['ýÿ'] = 'y', ['źżž'] = 'z' }) do
  for _, c in ipairs(chars(from)) do FOLD[c] = to:byte() end
end
local function key(s)
  local near, exact = {}, {}
  for _, c in ipairs(chars(lower(s))) do
    if c >= 0x30A1 and c <= 0x30F6 then c = c - 0x60 end -- カタカナ
    exact[#exact + 1] = c
    c = BASE[c] or FOLD[c] or c
    if c ~= 0x30FC and c ~= 0x30FB and c ~= 0x20 and c ~= 0x2D then near[#near + 1] = c end -- ー・空白-
  end
  -- 記号、英字、仮名、ほかの字の順。
  local first = near[1] or 0
  local group = (first >= 0x61 and first <= 0x7A) and 1 or (first >= 0x3041 and first <= 0x3093) and 2 or first > 0x7F and 3 or 0
  return { group = group, near = near, exact = exact, first = first }
end
local function less(a, b)
  for i = 1, math.max(#a, #b) do
    if a[i] ~= b[i] then return (a[i] or -1) < (b[i] or -1) end
  end
  return nil
end
local function before(a, b)
  if a.key.group ~= b.key.group then return a.key.group < b.key.group end
  local x = less(a.key.near, b.key.near)
  if x == nil then x = less(a.key.exact, b.key.exact) end
  if x == nil then x = a.term < b.term end
  return x
end
-- 見出しの字。日本語は五十音の行、欧文は頭の字。
local function head(k)
  if k.group == 1 then return utf8.char(k.first):upper() end
  if k.group == 2 then
    for _, r in ipairs(ROWS) do if k.first <= utf8.codepoint(r[2]) then return r[1] end end
  end
  -- ハングルは、初めの子音ごとにまとめる。
  if k.first >= 0xAC00 and k.first <= 0xD7A3 then return utf8.char(CONSONANTS[(k.first - 0xAC00) // 588 + 1]) end
  if k.group == 3 then return pandoc.text.upper(utf8.char(k.first)) end
  return '#'
end

-- ───── 集める ─────

local entries = {}
local function add(list, levels, place)
  local at = list
  for i, l in ipairs(levels) do
    local id = l.yomi .. '\0' .. l.term
    at[id] = at[id] or { term = l.term, key = key(l.yomi), places = {}, sub = {} }
    if i == #levels then table.insert(at[id].places, place) end
    at = at[id].sub
  end
end

-- 章の番号と題。番号を付けない本では、題を出す。
local function chapters(blocks, state, visit)
  local function inside(b)
    if b.t == 'Header' and b.level == 1 then
      state.title = stringify(b.content)
      state.id = b.identifier
      if b.classes:includes('unnumbered') then state.number = nil
      else
        state.count = state.count + 1
        state.number = tostring(state.count)
      end
    end
  end
  blocks:walk({ traverse = 'topdown', Header = inside, RawInline = visit })
end

-- Web のページは章ごとに組まれるので、ほかの章は原稿から読む。
local function sources()
  local root = quarto.project.directory
  if not root then return {} end
  local file = io.open(pandoc.path.join({ root, '_quarto.yml' }))
  if not file then return {} end
  local meta = pandoc.read('---\n' .. file:read('a') .. '\n---\n', 'markdown').meta
  file:close()
  local out = {}
  local function walk(x, appendix)
    local kind = pandoc.utils.type(x)
    if kind == 'Inlines' or kind == 'Blocks' or kind == 'string' then
      local path = stringify(x)
      if path:match('%.qmd$') then out[#out + 1] = { path = path, appendix = appendix } end
    elseif kind == 'List' then
      for _, y in ipairs(x) do walk(y, appendix) end
    elseif type(x) == 'table' then
      if x.part then walk(x.part, appendix) end
      if x.file or x.href then walk(x.file or x.href, appendix) end
      if x.chapters then walk(x.chapters, appendix) end
    end
  end
  if meta.book then
    walk(meta.book.chapters or {}, false)
    walk(meta.book.appendices or {}, true)
  end
  local numbered = meta['number-sections'] ~= false
  return out, root, numbered
end

local count = 0
local wanted = false
local numbered = true

local function anchor(id)
  if is('latex') then return pandoc.RawInline('latex', '\\phantomsection\\label{' .. id .. '}') end
  return pandoc.Span({}, pandoc.Attr(id))
end

-- ───── 組む ─────

local TEX = [[
\usepackage{refcount}
\usepackage{multicol}
\ExplSyntaxOn
\seq_new:N \l_fude_pages_seq
\tl_new:N \l_fude_page_tl
\cs_new_protected:Npn \fudepages #1
  {
    \seq_clear:N \l_fude_pages_seq
    \clist_map_inline:nn {#1}
      {
        \tl_set:Nx \l_fude_page_tl { \getpagerefnumber{##1} }
        \seq_if_in:NVF \l_fude_pages_seq \l_fude_page_tl
          {
            \seq_if_empty:NF \l_fude_pages_seq { ,~ }
            \seq_put_right:NV \l_fude_pages_seq \l_fude_page_tl
            \hyperref[##1]{\tl_use:N \l_fude_page_tl}
          }
      }
  }
\ExplSyntaxOff
]]
local function sorted(list)
  local out = {}
  for _, e in pairs(list) do out[#out + 1] = e end
  table.sort(out, before)
  return out
end
-- %s はロケールによって「だ」の末尾のバイトにも一致するので、空白は並べて書く。
local function tex(s) return (pandoc.write(pandoc.Pandoc({ pandoc.Plain(pandoc.Inlines(s)) }), 'latex'):gsub('[ \t\r\n]+$', '')) end

local function places(e)
  if is('latex') then
    local ids = {}
    for _, p in ipairs(e.places) do ids[#ids + 1] = p.id end
    return #ids > 0 and pandoc.Inlines({ pandoc.RawInline('latex', '\\fudepages{' .. table.concat(ids, ',') .. '}') }) or pandoc.Inlines({})
  end
  local out, seen = pandoc.Inlines({}), {}
  for _, p in ipairs(e.places) do
    if not seen[p.name] then
      seen[p.name] = true
      if #out > 0 then out:extend({ pandoc.Str(','), pandoc.Space() }) end
      out:insert(pandoc.Link({ pandoc.Str(p.name) }, p.href))
    end
  end
  return out
end
local function lines(list, depth, put)
  for _, e in ipairs(sorted(list)) do
    put(e, depth)
    lines(e.sub, depth + 1, put)
  end
end

-- `tate` は縦書き。段を分けない。
local function page(tate)
  local out = pandoc.Blocks({})
  if next(entries) == nil then return out end
  local last = nil
  if is('latex') then
    local open, shut = '\\begin{multicols}{2}', '\\end{multicols}'
    if tate then open, shut = '\\begingroup', '\\endgroup' end
    out:insert(pandoc.RawBlock('latex', open .. '\\setlength{\\parindent}{0pt}\\setlength{\\parskip}{0pt}\\raggedright'))
    lines(entries, 0, function(e, depth)
      local h = head(e.key)
      if depth == 0 and h ~= last then
        out:insert(pandoc.RawBlock('latex', (last and '\\par\\addvspace{.8\\baselineskip}' or '') .. '\\textbf{' .. tex(h) .. '}\\par\\nobreak'))
        last = h
      end
      local para = pandoc.Inlines({ pandoc.RawInline('latex', '\\hangindent=2em\\hspace*{' .. depth .. 'em}') })
      para:extend(pandoc.Inlines(e.term))
      local at = places(e)
      if #at > 0 then
        para:insert(pandoc.RawInline('latex', tate and '\\hspace{1em}' or '\\nobreak\\dotfill\\nobreak{}'))
        para:extend(at)
      end
      para:insert(pandoc.RawInline('latex', '\\par'))
      out:insert(pandoc.Plain(para))
    end)
    out:insert(pandoc.RawBlock('latex', shut))
    return out
  end
  local group
  local function flush() if group then out:insert(pandoc.LineBlock(group)) end end
  lines(entries, 0, function(e, depth)
    local h = head(e.key)
    if depth == 0 and h ~= last then
      flush()
      out:insert(pandoc.Para({ pandoc.Strong(pandoc.Inlines(h)) }))
      group, last = {}, h
    end
    local line = pandoc.Inlines({})
    if depth > 0 then line:insert(pandoc.Str(('\u{3000}'):rep(depth))) end
    line:extend(pandoc.Inlines(e.term))
    line:insert(pandoc.Str('\u{2003}'))
    line:extend(places(e))
    group[#group + 1] = line
  end)
  flush()
  return out
end

function Pandoc(doc)
  doc.blocks:walk({ Div = function(d) if d.identifier == 'index-terms' then wanted = true end end })
  local separate = is('html') and not is('epub') and quarto.project.directory ~= nil
  local state = { count = 0 }
  if doc.meta['number-sections'] == false then numbered = false end
  -- 印を、飛び先に替える。
  local marks = {}
  chapters(doc.blocks, state, function(r)
    if r.format ~= 'tex' and r.format ~= 'latex' then return nil end
    local levels = read(r.text)
    if not levels then return nil end
    count = count + 1
    local id = 'idx-' .. count
    marks[#marks + 1] = { levels = levels, id = id, number = state.number, title = state.title, href = '#' .. id }
  end)
  local n = 0
  doc.blocks = doc.blocks:walk({
    RawInline = function(r)
      if (r.format ~= 'tex' and r.format ~= 'latex') or not read(r.text) then return nil end
      n = n + 1
      return anchor('idx-' .. n)
    end,
  })
  if not wanted then return doc end
  local function name(m) return numbered and m.number and m.number or (m.title or '?') end
  if separate then
    local list, root, on = sources()
    numbered = on ~= false
    local chapter, letter = 0, 0
    for _, s in ipairs(list) do
      local file = io.open(pandoc.path.join({ root, s.path }))
      if file then
        local text = file:read('a')
        file:close()
        local own = { count = 0 }
        local k = 0
        local parsed = pandoc.read(text, 'markdown')
        local found = {}
        chapters(parsed.blocks, own, function(r)
          local levels = read(r.text)
          if levels then
            k = k + 1
            found[#found + 1] = { levels = levels, id = 'idx-' .. k }
          end
        end)
        local number
        if own.count > 0 then
          if s.appendix then letter = letter + 1; number = string.char(64 + letter)
          else chapter = chapter + 1; number = tostring(chapter) end
        end
        for _, f in ipairs(found) do
          local up = ''
          local here = pandoc.path.directory(quarto.doc.input_file and pandoc.path.make_relative(quarto.doc.input_file, root) or '.')
          if here ~= '.' and here ~= '' then for _ in here:gmatch('[^/]+') do up = up .. '../' end end
          add(entries, f.levels, { id = f.id, name = numbered and number or own.title or s.path, href = up .. s.path:gsub('%.qmd$', '.html') .. '#' .. f.id })
        end
      end
    end
  else
    -- 1つにまとめて組む形式では、本文の章の数を超えた分が付録。
    local main = 0
    local list, root, on = sources()
    if on == false then numbered = false end
    for _, s in ipairs(list) do
      local file = not s.appendix and io.open(pandoc.path.join({ root, s.path }))
      if file then
        local own = { count = 0 }
        chapters(pandoc.read(file:read('a'), 'markdown').blocks, own, function() end)
        file:close()
        if own.count > 0 then main = main + 1 end
      end
    end
    for _, m in ipairs(marks) do
      local number = tonumber(m.number)
      if number and main > 0 and number > main then m.number = string.char(64 + number - main) end
      add(entries, m.levels, { id = m.id, name = name(m), href = m.href })
    end
  end
  if is('latex') and next(entries) ~= nil then quarto.doc.include_text('in-header', TEX) end
  local tate = false
  for _, o in ipairs(pandoc.utils.type(doc.meta.classoption) == 'List' and doc.meta.classoption or {}) do tate = tate or stringify(o) == 'tate' end
  local made = page(tate)
  doc.blocks = doc.blocks:walk({ Div = function(d) if d.identifier == 'index-terms' then return pandoc.Div(made, d.attr) end end })
  return doc
end
