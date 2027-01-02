import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { cleanAvatar, fileToAvatar } from '../lib/profile-avatar.js'
import Icon from './Icon.jsx'
import { Row } from './ui.jsx'

/** A round profile photo with the initial (or a person glyph) as the fallback. */
export function ProfileAvatar({ src, name, size = 48, className = '', style, ...rest }) {
  const url = cleanAvatar(src)
  const letter = String(name || '').trim().charAt(0).toUpperCase()
  const cls = 'pavatar' + (url ? ' has-img' : '') + (className ? ' ' + className : '')
  return (
    <span
      className={cls}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42), ...style }}
      {...rest}
    >
      {url
        ? <img src={url} alt={name || ''} draggable="false" />
        : letter
          ? letter
          : <Icon name="personCircle" style={{ fontSize: Math.round(size * 0.62) }} />}
    </span>
  )
}

/** Pick, compress and save the profile photo; shared by Settings and the Guild screen. */
export function useProfilePhoto() {
  const rawAvatar = useStore(s => s.S.avatar)
  const update = useStore(s => s.update)
  const toast = useUI(s => s.toast)
  const [busy, setBusy] = useState(false)
  const avatar = cleanAvatar(rawAvatar)

  const choose = async (file) => {
    if (!file || busy) return false
    setBusy(true)
    try {
      const url = await fileToAvatar(file)
      update(s => { s.avatar = url })
      toast(t('Profile photo updated'))
      return true
    } catch {
      toast(t('Could not use this image. Try another one.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  const remove = () => {
    update(s => { s.avatar = null })
    toast(t('Profile photo removed'))
  }

  return { avatar, busy, choose, remove }
}

/** Settings → Account: choose or remove the profile photo. */
export default function ProfilePhotoRow() {
  const { avatar, busy, choose, remove } = useProfilePhoto()
  const inputRef = useRef(null)

  const onPick = async (e) => {
    const file = e.target.files && e.target.files[0]
    if (!file) return
    await choose(file)
    if (e.target) e.target.value = ''
  }

  return <>
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      onChange={onPick}
      style={{ display: 'none' }}
      data-profile-photo-input
    />
    <Row
      icon="image"
      iconTint="var(--acc)"
      title={t('Profile photo')}
      subtitle={busy ? t('Loading…') : t('Shown in Settings and in the guild ranking.')}
      accessory="chevron"
      onClick={() => { if (!busy) inputRef.current?.click() }}
    />
    {avatar && (
      <Row
        icon="trash"
        iconTint="var(--red)"
        title={t('Remove profile photo')}
        danger
        onClick={remove}
      />
    )}
  </>
}
