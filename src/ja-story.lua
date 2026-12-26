-- fude が作ったファイルです。段落の頭をそろえます。 (Made by fude. Evens out paragraph indents.)
-- 区切り線（---）は、場面の変わり目の「＊」にする。
-- 縦書きでは、「12月」「8.6秒」「!?」のような短い数字と記号、「x軸」や数式の「ρ」のような1字の欧字を、横に倒さず立てて組む（縦中横）。
-- 地の文は1字下げ、かぎ括弧などで始まる段落は行の頭から。原稿に全角空白を打っていても、いなくても同じになる。
local SPACE = '\u{3000}'
local OPEN = { ['「'] = true, ['『'] = true, ['（'] = true, ['〈'] = true, ['《'] = true, ['【'] = true, ['〔'] = true, ['“'] = true, ['―'] = true, ['—'] = true }
local function head(inlines)
  local first = inlines[1]
  while first and first.content and #first.content > 0 do first = first.content[1] end
  return first
end
local function vertical(meta)
  for _, option in ipairs(quarto.doc.is_format('latex') and meta.classoption or {}) do
    if pandoc.utils.stringify(option) == 'tate' then return true end
  end
  return quarto.doc.is_format('epub') and meta['page-progression-direction'] ~= nil and pandoc.utils.stringify(meta['page-progression-direction']) == 'rtl'
end
-- 和文に接しているものだけを立てる。「2026」や欧文の単語や英文の中の数字は、そのままにする。
-- %w はロケールによって日本語のバイトにも一致するので、文字の番号で見る。
local function latin(c)
  return (c >= 0xC0 and c <= 0x24F and c ~= 0xD7 and c ~= 0xF7) or (c >= 0x370 and c <= 0x3FF) or (c >= 0x400 and c <= 0x4FF)
end
local function inrun(c) return c < 128 and utf8.char(c):match("[0-9A-Za-z_.,/:%%+%-!?']") ~= nil or latin(c) end
local function blank(c) return c == 0x20 or c == 0x09 or c == 0x0A or c == 0xA0 or c == 0x3000 end
local function wa(c) return c ~= nil and c > 127 and not latin(c) end
-- 英文の中の「I」や「a」を立てないように、1字の欧字は、両側とも見る。
local function open(c) return c == nil or (wa(c) and c ~= 0x2018 and c ~= 0x2019) end
local GREEK = { [0x3D1] = true, [0x3D5] = true, [0x3D6] = true, [0x3F0] = true, [0x3F1] = true, [0x3F5] = true }
local function letter(run)
  if run:match('^[A-Za-z]$') then return true end
  if utf8.len(run) ~= 1 then return false end
  local c = utf8.codepoint(run)
  return (c >= 0x391 and c <= 0x3A9) or (c >= 0x3B1 and c <= 0x3C9) or GREEK[c] == true
end
-- 添え字の付いた字は、離れて見えるので立てない。
local SCRIPT = 0x5E
local function stands(run, before, after)
  if before == SCRIPT or after == SCRIPT or not (wa(before) or wa(after)) then return false end
  if run:match('^[0-9][0-9]?$') or run:match('^[0-9]%.[0-9]$') or run:match('^[!?][!?]?$') then return true end
  return letter(run) and open(before) and open(after)
end
local function near(codes, at, step)
  while codes[at] and blank(codes[at]) do at = at + step end
  return codes[at]
end
local function codesOf(text)
  local out = {}
  for _, c in utf8.codes(text) do out[#out + 1] = c end
  return out
end
-- 隣の要素との境目の、空白でない字。
local function edge(inlines, at, step)
  local el = inlines[at]
  while el do
    if el.t == 'Str' then
      local codes = codesOf(el.text)
      local c = near(codes, step > 0 and 1 or #codes, step)
      if c then return c end
    elseif el.t == 'Subscript' or el.t == 'Superscript' then
      return SCRIPT
    elseif el.t ~= 'Space' and el.t ~= 'SoftBreak' then
      return nil
    end
    at = at + step
    el = inlines[at]
  end
end
-- 小数は3字並ぶので、PDF では漢字の幅からはみ出す。1字の幅まで狭める。
local narrowed = false
local function ensureNarrow()
  if not narrowed then
    quarto.doc.include_text('in-header', '\\usepackage{graphicx}\n\\DeclareRobustCommand{\\fudenarrow}[1]{\\resizebox{1\\zw}{\\height}{#1}}')
    narrowed = true
  end
end
-- LaTeX の見出しでは、Pandoc が RawInline の中身を \texorpdfstring のしおり用文字列から落とす。
-- 開きと閉じの命令だけを RawInline にして中身の要素を残すと、しおりにも元の字がそのまま残る。
local function tcy(out, el, isNarrow, html)
  if quarto.doc.is_format('latex') then
    if isNarrow then ensureNarrow() end
    out:insert(pandoc.RawInline('latex', isNarrow and '\\tatechuyoko{\\fudenarrow{' or '\\tatechuyoko{'))
    out:insert(el)
    out:insert(pandoc.RawInline('latex', isNarrow and '}}' or '}'))
  else
    out:insert(pandoc.RawInline('html', html))
  end
end
local function split(el, before, after, out)
  local codes, at, i = codesOf(el.text), 1, 1
  while i <= #codes do
    if inrun(codes[i]) then
      local to = i
      while codes[to + 1] and inrun(codes[to + 1]) do to = to + 1 end
      local run = utf8.char(table.unpack(codes, i, to))
      if stands(run, near(codes, i - 1, -1) or before, near(codes, to + 1, 1) or after) then
        if i > at then out:insert(pandoc.Str(utf8.char(table.unpack(codes, at, i - 1)))) end
        tcy(out, pandoc.Str(run), run:find('.', 1, true) ~= nil, '<span class="tcy">' .. run .. '</span>')
        at = to + 1
      end
      i = to
    end
    i = i + 1
  end
  if at == 1 then out:insert(el) elseif at <= #codes then out:insert(pandoc.Str(utf8.char(table.unpack(codes, at)))) end
end
-- 本文の中の数式は、1字だけなら立てる。長い式は、横に倒したままにする。
local function formula(el, before, after, out)
  if #el.text > 24 then return out:insert(el) end
  local function write(format) return (pandoc.write(pandoc.Pandoc({ pandoc.Plain({ el }) }), format):gsub('%s+$', '')) end
  local said = write('plain')
  -- 表のます目のように、数式だけが置いてあるところでも立てる。
  if not before and not after then before = 0x3001 end
  if not stands(said, before, after) then return out:insert(el) end
  local html = write('html')
  local tag = html:find('<strong>', 1, true) and 'b' or html:find('<em>', 1, true) and 'i' or 'span'
  tcy(out, el, said:find('.', 1, true) ~= nil, '<' .. tag .. ' class="tcy">' .. said .. '</' .. tag .. '>')
end
local function upright(inlines)
  local out = pandoc.Inlines({})
  for i, el in ipairs(inlines) do
    if el.t == 'Str' then
      split(el, edge(inlines, i - 1, -1), edge(inlines, i + 1, 1), out)
    elseif el.t == 'Math' and el.mathtype == 'InlineMath' then
      formula(el, edge(inlines, i - 1, -1), edge(inlines, i + 1, 1), out)
    else
      out:insert(el)
    end
  end
  return out
end
function Pandoc(doc)
  local latex = quarto.doc.is_format('latex')
  doc.blocks = doc.blocks:map(function(block)
    -- 区切り線は、場面の変わり目の印にする。
    if block.t == 'HorizontalRule' then
      if latex then return pandoc.RawBlock('latex', '\\begin{center}＊\\end{center}') end
      if quarto.doc.is_format('html') or quarto.doc.is_format('epub') then return pandoc.RawBlock('html', '<p style="text-align: center">＊</p>') end
      return pandoc.Para({ pandoc.Str(SPACE:rep(8) .. '＊') })
    end
    if block.t ~= 'Para' then return block end
    local first = block.content[1]
    if first and first.t == 'Str' and first.text:sub(1, #SPACE) == SPACE then
      local rest = first.text:sub(#SPACE + 1)
      -- 2字以上空けてあるのは、わざと下げた行。
      if rest:sub(1, #SPACE) == SPACE then return block end
      if rest == '' then block.content:remove(1) else first.text = rest; block.content[1] = first end
    end
    local start = head(block.content)
    if not start or (start.t ~= 'Str' and start.t ~= 'Quoted' and start.t ~= 'Math') then return block end
    local open = start.t == 'Quoted' or (start.t == 'Str' and OPEN[pandoc.text.sub(start.text, 1, 1)])
    if latex then
      if open then block.content:insert(1, pandoc.RawInline('latex', '\\noindent ')) end
    elseif not open then
      block.content:insert(1, pandoc.Str(SPACE))
    end
    return block
  end)
  if vertical(doc.meta) then doc.blocks = pandoc.Blocks(doc.blocks):walk({ Inlines = upright }) end
  return doc
end
