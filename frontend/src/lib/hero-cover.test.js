import { describe, expect, it } from 'vitest'
import { heroImageFor, heroStyleFor, FALLBACK_HERO_IMAGE } from './hero-cover.js'

describe('hero cover', () => {
  it('uses the routine custom photo first', () => {
    expect(heroImageFor('Push Day', 'data:image/jpeg;base64,AAAA')).toBe('url(data:image/jpeg;base64,AAAA)')
  })

  it('picks the local default illustration from the routine name', () => {
    expect(heroImageFor('Push Day')).toBe("url('/peito.png')")
    expect(heroImageFor('Pull Day')).toBe("url('/costas.png')")
    expect(heroImageFor('Leg Day')).toBe("url('/perna.png')")
    expect(heroImageFor('Ombro e trapézio')).toBe("url('/ombro.png')")
    expect(heroImageFor('Braço')).toBe("url('/braco.png')")
  })

  it('uses the rest image on a rest day or with no routine', () => {
    expect(heroImageFor('')).toBe("url('/descanso.png')")
    expect(heroImageFor('Descanso')).toBe("url('/descanso.png')")
  })

  it('falls back to the generic gym photo for an unknown routine name', () => {
    expect(heroImageFor('Full Body')).toBe(FALLBACK_HERO_IMAGE)
  })

  it('keeps the per-name crop positions', () => {
    expect(heroStyleFor('Push Day')).toEqual({ backgroundPosition: 'center 25%', minHeight: '380px' })
    expect(heroStyleFor('Leg Day')).toEqual({ backgroundPosition: 'center 15%', minHeight: '450px' })
  })
})
