-- Made by fude. In PDFs, a horizontal rule (---) becomes a scene break: three centered asterisks, with the next paragraph set flush left.
function Pandoc(doc)
  if not quarto.doc.is_format('latex') then return nil end
  local after = false
  doc.blocks = doc.blocks:map(function(block)
    if block.t == 'HorizontalRule' then
      after = true
      return pandoc.RawBlock('latex', '\\begin{center}*\\quad *\\quad *\\end{center}\\nopagebreak')
    end
    if after and block.t == 'Para' then block.content:insert(1, pandoc.RawInline('latex', '\\noindent ')) end
    after = false
    return block
  end)
  return doc
end
