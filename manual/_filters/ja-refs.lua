-- fude が作ったファイルです。相互参照を「第3章」「5.1節」の形にし、PDF の「……」と「――」を和文の形にします。 (Made by fude. Puts references in Japanese word order, and sets Japanese dots and dashes in PDFs.)
-- Quarto は「章 3」「節 5.1」と、番号を後ろに置く。
local AFTER = { ['章'] = { '第', '章' }, ['節'] = { '', '節' } }
function Inlines(list)
  local out = pandoc.Inlines({})
  local i = 1
  while i <= #list do
    local word, gap, number = list[i], list[i + 1], list[i + 2]
    local form = word.t == 'Str' and AFTER[word.text]
    local mine = form and gap and number and gap.t == 'Str' and gap.text == '\u{a0}' and ((number.t == 'RawInline' and number.text:match('^\\ref{sec%-')) or (number.t == 'Str' and number.text:match('^[%d.]+$')))
    if mine then
      if form[1] ~= '' then out:insert(pandoc.Str(form[1])) end
      out:insert(number)
      out:insert(pandoc.Str(form[2]))
      i = i + 3
    else
      out:insert(word)
      i = i + 1
    end
  end
  return out
end

-- 英文の中の「…」と「—」には触らない。
local function japanese(text)
  return text:gsub('…', ''):gsub('‥', ''):gsub('―', ''):gsub('—', ''):match('[\128-\255]') ~= nil or not text:match('%w')
end
function Str(el)
  if not quarto.doc.is_format('latex') or not (el.text:find('…') or el.text:find('―') or el.text:find('——')) or not japanese(el.text) then return nil end
  local out, plain, bars = pandoc.Inlines({}), '', 0
  local function flush()
    if plain ~= '' then out:insert(pandoc.Str(plain)) end
    if bars > 0 then out:insert(pandoc.RawInline('latex', '\\mbox{' .. ('\\wabar'):rep(2 * bars - 1, '\\walap') .. '}')) end
    plain, bars = '', 0
  end
  for _, code in utf8.codes(el.text) do
    local c = utf8.char(code)
    if c == '―' or c == '—' then
      if plain ~= '' then flush() end
      bars = bars + 1
    else
      if bars > 0 then flush() end
      if c == '…' then
        flush()
        out:insert(pandoc.RawInline('latex', '\\wadots{}'))
      else
        plain = plain .. c
      end
    end
  end
  flush()
  return out
end
