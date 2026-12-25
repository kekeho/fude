import { expect, it } from 'vitest'
import { divLabel } from '../src/qmd/attrs'

it('題の付いた囲みは、その題で見せる', () => {
  expect(divLabel('{.callout-tip title="fudeで開いて試す"}')).toEqual({ kind: 'callout', name: 'fudeで開いて試す', id: null })
  expect(divLabel('{.callout-tip}').name).toBe('ヒント')
})
