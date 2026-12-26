-- fude が作ったファイルです。化学式（\ce, \pu）、単位（\qty, \SI, \unit）、微分（\dv, \pdv）、ブラケット（\bra, \ket, \braket）を書き出せるようにします。
-- (Made by fude. Supports chemistry, units, derivatives, and bra-ket notation across export formats.)

local added_mhchem = false
local added_siunitx = false

local MHCHEM_TEX = [[
\IfFileExists{mhchem.sty}{\usepackage[version=4]{mhchem}}{}
]]

local SIUNITX_TEX = [[
\IfFileExists{siunitx.sty}{\usepackage{siunitx}}{}
\AtBeginDocument{%
  \providecommand{\qty}[2]{\SI{#1}{#2}}%
  \providecommand{\unit}[1]{\si{#1}}%
}
]]

local function is(name) return quarto.doc.is_format(name) end

-- { ... } のグループを読む。開始位置は '{' のインデックス（1始まり）。
local function read_group(s, pos)
  while pos <= #s and s:sub(pos, pos):match('[ \t\r\n]') do pos = pos + 1 end
  if pos > #s or s:sub(pos, pos) ~= '{' then return nil, pos end
  local depth = 0
  local i = pos
  while i <= #s do
    local c = s:sub(i, i)
    if c == '\\' then
      i = i + 2
    elseif c == '{' then
      depth = depth + 1
      i = i + 1
    elseif c == '}' then
      depth = depth - 1
      if depth == 0 then
        return s:sub(pos + 1, i - 1), i + 1
      end
      i = i + 1
    else
      i = i + 1
    end
  end
  return nil, pos
end

-- [ ... ] の省略可能引数を読む。
local function read_opt(s, pos)
  while pos <= #s and s:sub(pos, pos):match('[ \t\r\n]') do pos = pos + 1 end
  if pos > #s or s:sub(pos, pos) ~= '[' then return nil, pos end
  local depth = 0
  local i = pos
  while i <= #s do
    local c = s:sub(i, i)
    if c == '\\' then
      i = i + 2
    elseif c == '[' then
      depth = depth + 1
      i = i + 1
    elseif c == ']' then
      depth = depth - 1
      if depth == 0 then
        return s:sub(pos + 1, i - 1), i + 1
      end
      i = i + 1
    else
      i = i + 1
    end
  end
  return nil, pos
end

-- 数値の指数表記（例: 6.02e23, 1.5E-3）を LaTeX にする。
local function format_num(s)
  local trimmed = s:gsub('^%s+', ''):gsub('%s+$', '')
  local mant, exp = trimmed:match('^([+-]?%d*%.?%d+)[eE]([+-]?%d+)$')
  if mant and exp then
    return mant .. ' \\times 10^{' .. exp .. '}'
  end
  local only_exp = trimmed:match('^[eE]([+-]?%d+)$')
  if only_exp then
    return '10^{' .. only_exp .. '}'
  end
  return trimmed
end

-- siunitx の単位コマンド表
local PREFIXES = {
  yocto = 'y', zepto = 'z', atto = 'a', femto = 'f', pico = 'p',
  nano = 'n', micro = '\\mu ', milli = 'm', centi = 'c', deci = 'd',
  deca = 'da', hecto = 'h', kilo = 'k', mega = 'M', giga = 'G',
  tera = 'T', peta = 'P', exa = 'E', zetta = 'Z', yotta = 'Y',
  k = 'k', m = 'm', u = '\\mu ', n = 'n', p = 'p', f = 'f',
  c = 'c', d = 'd', M = 'M', G = 'G', T = 'T',
}

local UNITS = {
  meter = 'm', metre = 'm', m = 'm',
  gram = 'g', g = 'g', kilogram = 'kg', kg = 'kg',
  second = 's', s = 's',
  ampere = 'A', A = 'A',
  kelvin = 'K', K = 'K',
  mole = 'mol', mol = 'mol',
  candela = 'cd', cd = 'cd',
  newton = 'N', N = 'N',
  joule = 'J', J = 'J',
  watt = 'W', W = 'W',
  pascal = 'Pa', Pa = 'Pa',
  hertz = 'Hz', Hz = 'Hz',
  volt = 'V', V = 'V',
  ohm = '\\Omega ',
  coulomb = 'C', C = 'C',
  farad = 'F', F = 'F',
  tesla = 'T', T = 'T',
  weber = 'Wb', Wb = 'Wb',
  henry = 'H', H = 'H',
  lumen = 'lm', lm = 'lm',
  lux = 'lx', lx = 'lx',
  becquerel = 'Bq', Bq = 'Bq',
  gray = 'Gy', Gy = 'Gy',
  sievert = 'Sv', Sv = 'Sv',
  radian = 'rad', rad = 'rad',
  steradian = 'sr', sr = 'sr',
  degree = '^{\\circ}',
  celsius = '^{\\circ}\\mathrm{C}', degC = '^{\\circ}\\mathrm{C}',
  liter = 'L', litre = 'L', L = 'L', l = 'L',
  electronvolt = 'eV', eV = 'eV',
  angstrom = '\\text{\\AA}',
  bar = 'bar', atm = 'atm',
  minute = 'min', min = 'min',
  hour = 'h', h = 'h',
  day = 'd',
  percent = '\\%',
}

local function format_unit(u)
  local trimmed = u:gsub('^%s+', ''):gsub('%s+$', '')
  if not trimmed:find('\\') then
    -- プレーンな単位（例: m/s^2, kJ/mol）
    local out = trimmed:gsub('([A-Za-z]+)', '\\mathrm{%1}')
    return out
  end
  local parts = {}
  local i = 1
  local per_next = false
  local prefix_buf = ''
  local power_next = nil

  local function flush_unit(sym, is_raw)
    local token = is_raw and sym or ('\\mathrm{' .. prefix_buf .. sym .. '}')
    if is_raw and prefix_buf ~= '' then
      token = '\\mathrm{' .. prefix_buf .. '}' .. sym
    end
    prefix_buf = ''
    if power_next then
      token = token .. '^{' .. power_next .. '}'
      power_next = nil
    end
    if per_next then
      parts[#parts + 1] = '/' .. token
      per_next = false
    else
      if #parts > 0 then parts[#parts + 1] = '\\,' end
      parts[#parts + 1] = token
    end
  end

  while i <= #trimmed do
    local c = trimmed:sub(i, i)
    if c:match('[ \t\r\n]') then
      i = i + 1
    elseif c == '\\' then
      local name = trimmed:match('^\\([A-Za-z]+)', i)
      if name then
        i = i + 1 + #name
        if name == 'per' then
          per_next = true
        elseif name == 'squared' then
          if #parts > 0 then parts[#parts] = parts[#parts] .. '^{2}' end
        elseif name == 'cubed' then
          if #parts > 0 then parts[#parts] = parts[#parts] .. '^{3}' end
        elseif name == 'tothe' then
          local arg, next_i = read_group(trimmed, i)
          if arg then
            i = next_i
            if #parts > 0 then parts[#parts] = parts[#parts] .. '^{' .. arg .. '}' end
          end
        elseif name == 'raiseto' then
          local arg, next_i = read_group(trimmed, i)
          if arg then
            i = next_i
            power_next = arg
          end
        elseif name == 'kilogram' or name == 'kg' then
          flush_unit('kg', false)
        elseif name == 'micro' or name == 'u' then
          -- 次の文字が単位なら接頭辞 \mu として扱う
          prefix_buf = prefix_buf .. '\\mu '
        elseif PREFIXES[name] and trimmed:sub(i):match('^%s*\\[A-Za-z]+') and not (name == 'm' or name == 's' or name == 'g' or name == 'd' or name == 'T' or name == 'M' or name == 'G') then
          prefix_buf = prefix_buf .. PREFIXES[name]
        elseif UNITS[name] then
          local val = UNITS[name]
          local is_raw = val:find('\\') ~= nil or val:find('%^') ~= nil
          if prefix_buf:find('\\mu ') then
            local p = prefix_buf:gsub('\\mu ', '')
            prefix_buf = ''
            local base = is_raw and val or ('\\mathrm{' .. val .. '}')
            flush_unit((p ~= '' and ('\\mathrm{' .. p .. '}') or '') .. '\\mu ' .. base, true)
          else
            flush_unit(val, is_raw)
          end
        elseif PREFIXES[name] then
          prefix_buf = prefix_buf .. PREFIXES[name]
        else
          flush_unit('\\' .. name, true)
        end
      else
        parts[#parts + 1] = trimmed:sub(i, i + 1)
        i = i + 2
      end
    elseif c == '.' or c == '~' then
      parts[#parts + 1] = '\\cdot '
      i = i + 1
    elseif c == '/' then
      per_next = true
      i = i + 1
    elseif c == '^' then
      local arg, next_i = read_group(trimmed, i + 1)
      if arg then
        if #parts > 0 then parts[#parts] = parts[#parts] .. '^{' .. arg .. '}' end
        i = next_i
      else
        local ch = trimmed:sub(i + 1, i + 1)
        if #parts > 0 then parts[#parts] = parts[#parts] .. '^{' .. ch .. '}' end
        i = i + 2
      end
    else
      local word = trimmed:match('^([A-Za-z]+)', i)
      if word then
        flush_unit(word, false)
        i = i + #word
      else
        parts[#parts + 1] = c
        i = i + 1
      end
    end
  end
  return table.concat(parts, '')
end

-- mhchem の \ce{...} を標準 LaTeX 数式に変換する
local function convert_ce(src)
  local out = {}
  local i = 1
  local len = #src
  -- 直前が化学種（元素・括弧閉じ）か。数字を下付きにするかの判定に使う。
  local after_species = false

  local function push(s) out[#out + 1] = s end

  local function read_arrow_opt(pos)
    local above, p1 = read_opt(src, pos)
    if not above then return nil, nil, pos end
    local below, p2 = read_opt(src, p1)
    return above, below, p2
  end

  local function format_arrow(sym, pos)
    local above, below, next_pos = read_arrow_opt(pos)
    if above or below then
      local a = above and convert_ce(above) or ''
      local b = below and convert_ce(below) or ''
      if a ~= '' and b ~= '' then
        push(' \\overset{' .. a .. '}{\\underset{' .. b .. '}{' .. sym .. '}} ')
      elseif a ~= '' then
        push(' \\overset{' .. a .. '}{' .. sym .. '} ')
      else
        push(' \\underset{' .. b .. '}{' .. sym .. '} ')
      end
      return next_pos
    end
    push(' ' .. sym .. ' ')
    return pos
  end

  while i <= len do
    local rest = src:sub(i)
    local c = src:sub(i, i)

    if c:match('[ \t\r\n]') then
      -- 空白のあとの + や - は演算子・矢印として扱う
      i = i + 1
      after_species = false
    elseif rest:sub(1, 4) == '<=>>' or rest:sub(1, 4) == '<<=>' then
      i = format_arrow('\\rightleftharpoons', i + 4)
      after_species = false
    elseif rest:sub(1, 3) == '<=>' then
      i = format_arrow('\\rightleftharpoons', i + 3)
      after_species = false
    elseif rest:sub(1, 3) == '<->' then
      i = format_arrow('\\leftrightarrow', i + 3)
      after_species = false
    elseif rest:sub(1, 2) == '->' then
      i = format_arrow('\\rightarrow', i + 2)
      after_species = false
    elseif rest:sub(1, 2) == '<-' then
      i = format_arrow('\\leftarrow', i + 2)
      after_species = false
    elseif c == '+' then
      -- 化学種の直後で次が空白/終端/括弧閉じなら電荷 +
      local nxt = src:sub(i + 1, i + 1)
      if after_species and (nxt == '' or nxt:match('[ \t\r\n%),;]')) then
        push('^{+}')
      else
        push(' + ')
        after_species = false
      end
      i = i + 1
    elseif c == '-' then
      local nxt = src:sub(i + 1, i + 1)
      if after_species and (nxt == '' or nxt:match('[ \t\r\n%),;]')) then
        push('^{-}')
      elseif after_species and nxt:match('[A-Za-z]') then
        -- 単結合
        push('-')
        after_species = false
      else
        push(' - ')
        after_species = false
      end
      i = i + 1
    elseif c == '=' then
      push('=')
      after_species = false
      i = i + 1
    elseif c == '#' then
      push('\\equiv ')
      after_species = false
      i = i + 1
    elseif c == '*' or (c == '.' and not src:sub(i + 1, i + 1):match('%d')) then
      push('\\cdot ')
      after_species = false
      i = i + 1
    elseif c == '^' then
      local grp, next_i = read_group(src, i + 1)
      if grp then
        push('^{' .. grp .. '}')
        i = next_i
      else
        local chg = rest:match('^%^([0-9]*[+-])')
        if chg then
          push('^{' .. chg .. '}')
          i = i + 1 + #chg
        else
          local num = rest:match('^%^([0-9]+)')
          if num then
            push('^{' .. num .. '}')
            i = i + 1 + #num
          elseif not after_species and (src:sub(i + 1, i + 1) == '' or src:sub(i + 1, i + 1):match('[ \t\r\n]')) then
            push('\\uparrow ')
            i = i + 1
          else
            push('^')
            i = i + 1
          end
        end
      end
    elseif c == '_' then
      local grp, next_i = read_group(src, i + 1)
      if grp then
        push('_{' .. grp .. '}')
        i = next_i
      else
        local num = rest:match('^_([0-9]+)')
        if num then
          push('_{' .. num .. '}')
          i = i + 1 + #num
        else
          push('_')
          i = i + 1
        end
      end
    elseif c == 'v' and not after_species and (src:sub(i + 1, i + 1) == '' or src:sub(i + 1, i + 1):match('[ \t\r\n]')) then
      push('\\downarrow ')
      i = i + 1
    elseif c == '(' or c == '[' then
      local state = rest:match('^%((s|l|g|aq)%)')
      if state then
        push('\\mathrm{(' .. state .. ')}')
        i = i + #state + 2
        after_species = true
      else
        push(c)
        i = i + 1
        after_species = false
      end
    elseif c == ')' or c == ']' then
      push(c)
      i = i + 1
      after_species = true
    elseif c == '$' then
      -- 数式モード $...$ の中身はそのまま出す
      local close = src:find('%$', i + 1)
      if close then
        push(src:sub(i + 1, close - 1))
        i = close + 1
      else
        i = i + 1
      end
      after_species = true
    elseif c == '\\' then
      local cmd = rest:match('^\\([A-Za-z]+)')
      if cmd then
        local p = i + 1 + #cmd
        if cmd == 'text' or cmd == 'mathrm' or cmd == 'textit' or cmd == 'textbf' then
          local grp, next_i = read_group(src, p)
          if grp then
            push('\\' .. cmd .. '{' .. grp .. '}')
            i = next_i
          else
            push('\\' .. cmd)
            i = p
          end
        else
          push('\\' .. cmd)
          i = p
        end
      else
        push(src:sub(i, i + 1))
        i = i + 2
      end
      after_species = true
    elseif c:match('%d') then
      local num = rest:match('^([0-9]+%.?[0-9]*)')
      if after_species then
        -- 直後が + や - ならイオン電荷ではなく添字+電荷（例: SO4^2- は上で処理、Fe2+ は ^{2+} にしたいが mhchem では Fe^2+ が標準）
        push('_{' .. num .. '}')
      else
        -- 化学量論係数
        push(num .. '\\,')
      end
      i = i + #num
      after_species = false
    elseif c:match('[A-Za-z]') then
      local letters = rest:match('^([A-Za-z]+)')
      push('\\mathrm{' .. letters .. '}')
      i = i + #letters
      after_species = true
    else
      push(c)
      i = i + 1
    end
  end

  return table.concat(out, '')
end

-- mhchem の \pu{...} を標準 LaTeX に変換する
local function convert_pu(src)
  local trimmed = src:gsub('^%s+', ''):gsub('%s+$', '')
  -- 先頭の数値と後ろの単位に分ける
  local num, rest = trimmed:match('^([+-]?%d*%.?%d+[eE][+-]?%d+)%s+(.+)$')
  if not num then
    num, rest = trimmed:match('^([+-]?%d*%.?%d+)%s+(.+)$')
  end
  if num and rest then
    local u = rest:gsub('([A-Za-z]+)([+-]?%d+)', '\\mathrm{%1}^{%2}'):gsub('([A-Za-z]+)', function(w)
      if w == 'mathrm' then return w end
      return '\\mathrm{' .. w .. '}'
    end):gsub('%s+', '\\,')
    return format_num(num) .. '\\,' .. u
  end
  return format_num(trimmed)
end

-- コマンドを順に展開する
local function expand_commands(tex, expand_chem_and_si)
  local out = {}
  local i = 1
  local len = #tex

  while i <= len do
    local c = tex:sub(i, i)
    if c == '\\' then
      local name = tex:match('^\\([A-Za-z]+)', i)
      if not name then
        out[#out + 1] = tex:sub(i, i + 1)
        i = i + 2
      elseif expand_chem_and_si and name == 'ce' then
        local arg, next_i = read_group(tex, i + 3)
        if arg then
          out[#out + 1] = convert_ce(arg)
          i = next_i
        else
          out[#out + 1] = '\\ce'
          i = i + 3
        end
      elseif expand_chem_and_si and name == 'pu' then
        local arg, next_i = read_group(tex, i + 3)
        if arg then
          out[#out + 1] = convert_pu(arg)
          i = next_i
        else
          out[#out + 1] = '\\pu'
          i = i + 3
        end
      elseif expand_chem_and_si and (name == 'qty' or name == 'SI') then
        local p = i + 1 + #name
        local _, p0 = read_opt(tex, p)
        local val, p1 = read_group(tex, p0)
        local u, p2 = read_group(tex, p1)
        if val and u then
          out[#out + 1] = format_num(val) .. '\\,' .. format_unit(u)
          i = p2
        else
          out[#out + 1] = '\\' .. name
          i = p
        end
      elseif expand_chem_and_si and (name == 'unit' or name == 'si') then
        local p = i + 1 + #name
        local _, p0 = read_opt(tex, p)
        local u, p1 = read_group(tex, p0)
        if u then
          out[#out + 1] = format_unit(u)
          i = p1
        else
          out[#out + 1] = '\\' .. name
          i = p
        end
      elseif expand_chem_and_si and name == 'num' then
        local p = i + 4
        local _, p0 = read_opt(tex, p)
        local val, p1 = read_group(tex, p0)
        if val then
          out[#out + 1] = format_num(val)
          i = p1
        else
          out[#out + 1] = '\\num'
          i = p
        end
      elseif name == 'dv' or name == 'pdv' then
        local p = i + 1 + #name
        local star = false
        if tex:sub(p, p) == '*' then star = true; p = p + 1 end
        local order, p0 = read_opt(tex, p)
        local a1, p1 = read_group(tex, p0)
        if a1 then
          local a2, p2 = read_group(tex, p1)
          local d = name == 'dv' and '\\mathrm{d}' or '\\partial '
          if a2 then
            local a3, p3 = read_group(tex, p2)
            if name == 'pdv' and a3 then
              -- 混合偏微分 \pdv{f}{x}{y}
              out[#out + 1] = '\\frac{\\partial^{2}' .. expand_commands(a1, expand_chem_and_si) .. '}{\\partial ' .. expand_commands(a2, expand_chem_and_si) .. '\\partial ' .. expand_commands(a3, expand_chem_and_si) .. '}'
              i = p3
            else
              local f = expand_commands(a1, expand_chem_and_si)
              local x = expand_commands(a2, expand_chem_and_si)
              if star then
                out[#out + 1] = (order and (d .. '^{' .. order .. '}' .. f .. '/' .. d .. x .. '^{' .. order .. '}') or (d .. f .. '/' .. d .. x))
              else
                out[#out + 1] = order and ('\\frac{' .. d .. '^{' .. order .. '}' .. f .. '}{' .. d .. x .. '^{' .. order .. '}}') or ('\\frac{' .. d .. f .. '}{' .. d .. x .. '}')
              end
              i = p2
            end
          else
            local x = expand_commands(a1, expand_chem_and_si)
            if star then
              out[#out + 1] = order and (d .. '^{' .. order .. '}/' .. d .. x .. '^{' .. order .. '}') or (d .. '/' .. d .. x)
            else
              out[#out + 1] = order and ('\\frac{' .. d .. '^{' .. order .. '}}{' .. d .. x .. '^{' .. order .. '}}') or ('\\frac{' .. d .. '}{' .. d .. x .. '}')
            end
            i = p1
          end
        else
          out[#out + 1] = '\\' .. name
          i = i + 1 + #name
        end
      elseif name == 'bra' or name == 'Bra' then
        local arg, next_i = read_group(tex, i + 4)
        if arg then
          local inner = expand_commands(arg, expand_chem_and_si)
          out[#out + 1] = name == 'Bra' and ('\\left\\langle ' .. inner .. ' \\right\\rvert') or ('\\langle ' .. inner .. ' \\rvert')
          i = next_i
        else
          out[#out + 1] = '\\' .. name
          i = i + 4
        end
      elseif name == 'ket' or name == 'Ket' then
        local arg, next_i = read_group(tex, i + 4)
        if arg then
          local inner = expand_commands(arg, expand_chem_and_si)
          out[#out + 1] = name == 'Ket' and ('\\left\\lvert ' .. inner .. ' \\right\\rangle') or ('\\lvert ' .. inner .. ' \\rangle')
          i = next_i
        else
          out[#out + 1] = '\\' .. name
          i = i + 4
        end
      elseif name == 'braket' or name == 'Braket' then
        local arg, next_i = read_group(tex, i + 7)
        if arg then
          local inner = expand_commands(arg, expand_chem_and_si):gsub('|', ' \\mid ')
          out[#out + 1] = name == 'Braket' and ('\\left\\langle ' .. inner .. ' \\right\\rangle') or ('\\langle ' .. inner .. ' \\rangle')
          i = next_i
        else
          out[#out + 1] = '\\' .. name
          i = i + 7
        end
      elseif name == 'degree' then
        out[#out + 1] = '^{\\circ}'
        i = i + 7
      else
        out[#out + 1] = '\\' .. name
        i = i + 1 + #name
      end
    else
      out[#out + 1] = c
      i = i + 1
    end
  end

  return table.concat(out, '')
end

function Math(el)
  local tex = el.text
  local has_chem = tex:find('\\ce%s*{') or tex:find('\\pu%s*{')
  local has_si = tex:find('\\qty%s*[{%[]') or tex:find('\\SI%s*[{%[]') or tex:find('\\unit%s*[{%[]') or tex:find('\\si%s*[{%[]') or tex:find('\\num%s*[{%[]')
  local has_phys = tex:find('\\p?dv[%*%s{%[]') or tex:find('\\[Bb]ra%s*{') or tex:find('\\[Kk]et%s*{') or tex:find('\\[Bb]raket%s*{') or tex:find('\\degree%f[^A-Za-z]')

  if not has_chem and not has_si and not has_phys then return nil end

  if is('latex') then
    if has_chem and not added_mhchem then
      quarto.doc.include_text('in-header', MHCHEM_TEX)
      added_mhchem = true
    end
    if has_si and not added_siunitx then
      quarto.doc.include_text('in-header', SIUNITX_TEX)
      added_siunitx = true
    end
    if has_phys then
      el.text = expand_commands(tex, false)
      return el
    end
    return nil
  end

  el.text = expand_commands(tex, true)
  return el
end

-- PDF の図を、EPUB・Web・Word に書き出すときは同名の PNG または SVG に差し替える。
function Image(el)
  if is('latex') then return nil end
  if not el.src:lower():match('%.pdf$') then return nil end
  for _, ext in ipairs({ '.png', '.svg' }) do
    local alt = el.src:gsub('%.[Pp][Dd][Ff]$', ext)
    local f = io.open(alt, 'rb')
    if f then
      f:close()
      el.src = alt
      return el
    end
  end
  return nil
end

-- セル結合や表の注を持つ HTML の表を、PDF・EPUB・Web・Word のすべてで組める Pandoc の表に変換する。
function Blocks(blocks)
  local out = pandoc.List()
  local i = 1
  local changed = false
  while i <= #blocks do
    local b = blocks[i]
    if b.t == 'RawBlock' and b.format == 'html' and b.text:match('^%s*<table[%s>]') then
      local buf = { b.text }
      local j = i + 1
      local closed = b.text:match('</table>%s*$') ~= nil
      while not closed and j <= #blocks do
        local cur = blocks[j]
        if cur.t == 'RawBlock' and cur.format == 'html' then
          buf[#buf + 1] = cur.text
          if cur.text:match('</table>%s*$') then closed = true end
        else
          buf[#buf + 1] = pandoc.write(pandoc.Pandoc({ cur }), 'html')
        end
        j = j + 1
      end
      if closed then
        local doc = pandoc.read(table.concat(buf, '\n'), 'html')
        for _, nb in ipairs(doc.blocks) do out:insert(nb) end
        changed = true
        i = j
      else
        out:insert(b)
        i = i + 1
      end
    else
      out:insert(b)
      i = i + 1
    end
  end
  return changed and out or nil
end
