import { describe, expect, it } from 'vitest'
import { cn, normalize } from '@/lib/utils'

describe('cn', () => {
  it('joins class names and skips falsy values', () => {
    expect(cn('a', false, null, undefined, { b: true, c: false }, ['d'])).toBe('a b d')
  })

  it('lets the last of two conflicting Tailwind classes win', () => {
    expect(cn('p-2 text-sm', 'p-4')).toBe('text-sm p-4')
  })
})

describe('normalize', () => {
  it('strips pt-BR diacritics and lowercases', () => {
    expect(normalize('Elevação Pélvica')).toBe('elevacao pelvica')
    expect(normalize('FLEXÃO À FRENTE')).toBe('flexao a frente')
  })

  it('treats composed and decomposed input the same', () => {
    expect(normalize('a\u0301')).toBe(normalize('\u00e1'))
  })
})
