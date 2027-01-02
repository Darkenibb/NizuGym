// Profile photo: a small square JPEG data URL kept in S.avatar. It is stored in the profile
// itself (local state, backup and sync) and copied to the guild member row so the ranking can
// show faces instead of initials. Only our own compressed data URLs are accepted; anything else
// (a link, an SVG, an oversized payload) reads as no photo.

export const AVATAR_MAX_CHARS = 200000
const MAX_INPUT_BYTES = 25 * 1024 * 1024
const DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/

/** The cleaned data URL, or '' when there is no usable photo. */
export const cleanAvatar = (value) => {
  if (typeof value !== 'string') return ''
  const s = value.trim()
  if (!s || s.length > AVATAR_MAX_CHARS || !DATA_URL.test(s)) return ''
  return s
}

export const avatarOf = (member) => cleanAvatar(member && member.avatar)

/**
 * Read a picked image, center-crop it square and encode a small JPEG data URL. The decode and
 * draw use the same helpers as workout media (lib/media-ingest.js), loaded only when someone
 * actually picks a photo so the Guild screen does not carry them.
 */
export async function fileToAvatar(file, { doc = globalThis.document, size = 256, quality = 0.85 } = {}) {
  if (!file || !/^image\//i.test(file.type || '')) throw new Error('not-image')
  if (file.size > MAX_INPUT_BYTES) throw new Error('too-large')
  if (!doc) throw new Error('no-canvas')
  const { decodeImage } = await import('./media-ingest.js')
  const pic = await decodeImage(file, file.type || 'image/jpeg', { doc })
  try {
    const canvas = doc.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('no-canvas')
    const side = Math.max(1, Math.min(pic.width, pic.height))
    const sx = Math.max(0, (pic.width - side) / 2)
    const sy = Math.max(0, (pic.height - side) / 2)
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#17181a'
    ctx.fillRect(0, 0, size, size)
    ctx.drawImage(pic.source, sx, sy, side, side, 0, 0, size, size)
    try {
      for (const q of [quality, 0.72, 0.6]) {
        const out = cleanAvatar(canvas.toDataURL('image/jpeg', q))
        if (out) return out
      }
      throw new Error('too-large')
    } finally {
      canvas.width = 0
      canvas.height = 0
    }
  } finally {
    try { pic.close?.() } catch { /* already gone */ }
  }
}
