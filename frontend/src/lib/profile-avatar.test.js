import { describe, expect, it } from 'vitest'
import { cleanAvatar, avatarOf, AVATAR_MAX_CHARS } from './profile-avatar.js'

const jpeg = 'data:image/jpeg;base64,AAAA'

describe('profile avatar', () => {
  it('accepts our compressed image data URLs', () => {
    expect(cleanAvatar(jpeg)).toBe(jpeg)
    expect(cleanAvatar('  data:image/png;base64,AAAA  ')).toBe('data:image/png;base64,AAAA')
    expect(cleanAvatar('data:image/webp;base64,AAAA')).toBe('data:image/webp;base64,AAAA')
    expect(avatarOf({ avatar: jpeg })).toBe(jpeg)
  })

  it('rejects links, vectors, scripts and oversized payloads', () => {
    expect(cleanAvatar('https://example.com/a.jpg')).toBe('')
    expect(cleanAvatar('data:image/svg+xml;base64,AAAA')).toBe('')
    expect(cleanAvatar('data:image/jpeg;base64,AAA<script>')).toBe('')
    expect(cleanAvatar('data:image/jpeg;base64,' + 'A'.repeat(AVATAR_MAX_CHARS))).toBe('')
    expect(cleanAvatar({})).toBe('')
    expect(cleanAvatar(null)).toBe('')
  })

  it('reads a missing photo as empty', () => {
    expect(avatarOf(null)).toBe('')
    expect(avatarOf({})).toBe('')
  })
})
