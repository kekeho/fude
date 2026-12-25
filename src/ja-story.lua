-- fude が作ったファイルです。段落の頭をそろえます。 (Made by fude. Evens out paragraph indents.)
-- 区切り線（---）は、場面の変わり目の「＊」にする。
-- 縦書きでは、「12月」や「!?」のような1、2字の数字と記号を、横に倒さず並べて組む（縦中横）。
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
-- %w はロケールによって日本語のバイトにも一致するので、英数字は範囲で書く。
local RUN = "[0-9A-Za-z%.,/:%%%+%-!%?']+"
-- 和文に接しているものだけ。「3.5」や「2026」や英文の中の数字は、そのままにする。
local function upright(el)
  local text, at, out = el.text, 1, pandoc.Inlines({})
  local from, to = text:find(RUN)
  while from do
    local run = text:sub(from, to)
    local beside = (text:byte(from - 1) or 0) > 127 or (text:byte(to + 1) or 0) > 127
    if beside and (run:match('^%d%d?$') or run:match('^[!?][!?]$')) then
      if from > at then out:insert(pandoc.Str(text:sub(at, from - 1))) end
      if quarto.doc.is_format('latex') then
        out:insert(pandoc.RawInline('latex', '\\tatechuyoko{' .. run .. '}'))
      else
        out:insert(pandoc.RawInline('html', '<span class="tcy">' .. run .. '</span>'))
      end
      at = to + 1
    end
    from, to = text:find(RUN, to + 1)
  end
  if at == 1 then return nil end
  if at <= #text then out:insert(pandoc.Str(text:sub(at))) end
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
  if vertical(doc.meta) then doc.blocks = pandoc.Blocks(doc.blocks):walk({ Str = upright }) end
  return doc
end
