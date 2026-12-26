-- fude が作ったファイルです。日本語の PDF の組版を整えます。 (Made by fude. Adjusts Japanese typesetting in PDFs.)
-- Quarto が読み込む babel は、句読点や括弧の位置をずらすので使わない。
local TATE = [[
\AddToHook{cmd/maketitle/before}{\begingroup\renewenvironment{tabular}[2][]{}{}}
\AddToHook{cmd/maketitle/after}{\endgroup}
]]
-- jlreq は、リストの番号と文のあいだを空けない。
local LISTS = [[
\IfFileExists{enumitem.sty}{\usepackage{enumitem}\setlist[enumerate]{labelsep=.5em}}{}
]]
-- 「……」と「――」を、和文の文字として全角で組む。そのままでは欧文の書体になり、点は片側に寄り、線は途中で切れる。
-- 置き換えるのは ja-refs.lua。線は、半分ずつ重ねて1本に見せる。
local MARKS = [[
\ifdefined\ltjjachar
\DeclareRobustCommand{\wadots}{\ltjjachar"2026\relax}
\DeclareRobustCommand{\wabar}{\ltjjachar"2015\relax}
\DeclareRobustCommand{\walap}{\kern-.5\zw}
\else
\DeclareRobustCommand{\wadots}{\ldots}
\DeclareRobustCommand{\wabar}{\textemdash}
\DeclareRobustCommand{\walap}{\kern-.5em}
\fi
\AtBeginDocument{\ifdefined\pdfstringdefDisableCommands\pdfstringdefDisableCommands{\def\wadots{…}\def\wabar{―}\def\walap{}\def\tatechuyoko#1{#1}\def\fudenarrow#1{#1}}\fi}
]]
-- 短い表が、1行だけ次のページに送られないようにする。続きが入らなければ、表ごと次のページから始める。
local TABLES = [[
\IfFileExists{needspace.sty}{\usepackage{needspace}\AddToHook{env/longtable/before}{\Needspace{9\baselineskip}}}{}
]]
function Meta(meta)
  if not quarto.doc.is_format('latex') then return nil end
  quarto.doc.include_text('in-header', LISTS)
  quarto.doc.include_text('in-header', TABLES)
  quarto.doc.include_text('in-header', MARKS)
  for _, option in ipairs(meta.classoption or {}) do
    -- 縦書きでは、題のページの著者名だけが横に倒れる。
    if pandoc.utils.stringify(option) == 'tate' then quarto.doc.include_text('in-header', TATE) end
  end
  meta.lang = nil
  return meta
end
