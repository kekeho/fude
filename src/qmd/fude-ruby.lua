-- fude が作ったファイルです。原稿の [漢字]{ruby="かんじ"} をルビに、[文]{.kenten} を圏点にします。
-- (Made by fude. Turns [base]{ruby="reading"} into ruby text and [text]{.kenten} into emphasis dots.)
local needed = false
local TEX = [[
\usepackage{iftex}
\ifLuaTeX
  \IfFileExists{luatexja-ruby.sty}{\usepackage{luatexja-ruby}}{}
\else
  \ifXeTeX\else\IfFileExists{pxrubrica.sty}{\usepackage{pxrubrica}}{}\fi
\fi
\makeatletter
\AtBeginDocument{%
  \@ifundefined{ruby}{\newcommand\fuderuby[2]{#1（#2）}}{%
    \@ifpackageloaded{pxrubrica}{\newcommand\fuderuby[2]{\ruby[g]{#1}{#2}}}{\newcommand\fuderuby[2]{\ruby{#1}{#2}}}}%
  \@ifundefined{kenten}{\newcommand\fudekenten[1]{\textbf{#1}}}{\newcommand\fudekenten[1]{\kenten{#1}}}}
\makeatother
]]
local function xml(s) return (s:gsub('&', '&amp;'):gsub('<', '&lt;'):gsub('>', '&gt;'):gsub('"', '&quot;')) end
-- %s はロケールによって「だ」の末尾のバイトにも一致するので、空白は並べて書く。
local function tex(s) return pandoc.write(pandoc.Pandoc({ pandoc.Plain({ pandoc.Str(s) }) }), 'latex'):gsub('[ \t\r\n]+$', '') end
local function around(before, inlines, after)
  local out = pandoc.Inlines({ before })
  out:extend(inlines)
  out:insert(after)
  return out
end
local function is(name) return quarto.doc.is_format(name) end

function Span(el)
  local reading = el.attributes['ruby']
  local dots = el.classes:includes('kenten')
  if not reading and not dots then return nil end
  if is('latex') then
    if not needed then quarto.doc.include_text('in-header', TEX) end
    needed = true
    if dots then return around(pandoc.RawInline('latex', '\\fudekenten{'), el.content, pandoc.RawInline('latex', '}')) end
    return around(pandoc.RawInline('latex', '\\fuderuby{'), el.content, pandoc.RawInline('latex', '}{' .. tex(reading) .. '}'))
  elseif is('html') or is('epub') then
    if dots then return around(pandoc.RawInline('html', '<span class="kenten" style="-webkit-text-emphasis: filled sesame; text-emphasis: filled sesame">'), el.content, pandoc.RawInline('html', '</span>')) end
    return around(pandoc.RawInline('html', '<ruby>'), el.content, pandoc.RawInline('html', '<rp>（</rp><rt>' .. xml(reading) .. '</rt><rp>）</rp></ruby>'))
  elseif is('docx') then
    local base = xml(pandoc.utils.stringify(el.content))
    local run = '<w:t xml:space="preserve">' .. base .. '</w:t>'
    if dots then return pandoc.RawInline('openxml', '<w:r><w:rPr><w:em w:val="comma"/></w:rPr>' .. run .. '</w:r>') end
    return pandoc.RawInline('openxml', '<w:r><w:ruby><w:rubyPr><w:rubyAlign w:val="distributeSpace"/><w:hps w:val="10"/><w:hpsRaise w:val="18"/><w:hpsBaseText w:val="21"/><w:lid w:val="ja-JP"/></w:rubyPr><w:rt><w:r><w:rPr><w:sz w:val="10"/></w:rPr><w:t>' .. xml(reading) .. '</w:t></w:r></w:rt><w:rubyBase><w:r>' .. run .. '</w:r></w:rubyBase></w:ruby></w:r>')
  end
  if dots then return el.content end
  local out = pandoc.Inlines(el.content)
  out:insert(pandoc.Str('（' .. reading .. '）'))
  return out
end
