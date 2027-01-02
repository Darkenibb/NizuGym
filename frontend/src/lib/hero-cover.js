// Default cover art for the Home workout card. A routine's own cover photo wins; without one,
// the routine name picks one of the local illustrations so the card always has a picture.
export const FALLBACK_HERO_IMAGE = "url('https://images.unsplash.com/photo-1534438327276-14e5300c3a48?q=80&w=1000&auto=format&fit=crop')"

const plain = value => String(value || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')

export function heroImageFor(name, customImage) {
  if (customImage) return `url(${customImage})`
  if (!name) return "url('/descanso.png')"

  const lower = plain(name)
  if (lower.includes('descanso') || lower.includes('rest') || lower.includes('off')) {
    return "url('/descanso.png')"
  }
  if (lower.includes('push') || lower.includes('peito') || lower.includes('chest') || lower.includes('supino')) {
    return "url('/peito.png')"
  }
  if (lower.includes('pull') || lower.includes('costa') || lower.includes('back') || lower.includes('remada') || lower.includes('puxada')) {
    return "url('/costas.png')"
  }
  if (lower.includes('leg') || lower.includes('perna') || lower.includes('lower') || lower.includes('agachamento') || lower.includes(' c')) {
    return "url('/perna.png')"
  }
  if (lower.includes('ombro') || lower.includes('shoulder')) {
    return "url('/ombro.png')"
  }
  if (lower.includes('braco') || lower.includes('arm') || lower.includes('biceps') || lower.includes('triceps')) {
    return "url('/braco.png')"
  }
  return FALLBACK_HERO_IMAGE
}

export function heroStyleFor(name) {
  if (!name) return { backgroundPosition: 'center', minHeight: '380px' }
  const lower = plain(name)

  if (lower.includes('descanso') || lower.includes('rest')) {
    return { backgroundPosition: 'center', minHeight: '380px' }
  }
  if (lower.includes('push') || lower.includes('peito') || lower.includes('chest')) {
    return { backgroundPosition: 'center 25%', minHeight: '380px' }
  }
  if (lower.includes('pull') || lower.includes('costa') || lower.includes('back')) {
    return { backgroundPosition: 'center 30%', minHeight: '380px' }
  }
  if (lower.includes('leg') || lower.includes('perna') || lower.includes('lower')) {
    return { backgroundPosition: 'center 15%', minHeight: '450px' }
  }
  if (lower.includes('ombro') || lower.includes('shoulder')) {
    return { backgroundPosition: 'center 20%', minHeight: '380px' }
  }
  if (lower.includes('braco') || lower.includes('arm')) {
    return { backgroundPosition: 'center 25%', minHeight: '380px' }
  }
  return { backgroundPosition: 'center', minHeight: '380px' }
}
