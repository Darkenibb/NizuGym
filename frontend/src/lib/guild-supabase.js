// Online guild backend: Supabase (PostgREST) over plain fetch, no new dependency.
//
// The publishable key is meant to ship inside the app (it is protected by the RLS
// policies in supabase/guilds.sql). Override the URL/key with VITE_SUPABASE_URL /
// VITE_SUPABASE_ANON_KEY if you point NizuGym at another Supabase project.

import { cleanAvatar } from './profile-avatar.js'

const DEFAULT_URL = 'https://jpihhoqwizjsiyjobvor.supabase.co'
const DEFAULT_KEY = 'sb_publishable_qYFnwsw8qwMSqLHqCDOMaw_Wq4lTLad'

const GUILD_COLS = 'id,name,code,admin_id,admin_name,created_at'
const MEMBER_COLS = 'guild_id,player_id,name,dias,vol_semana,vol_total,streak,meta_pct,avatar,updated_at'

export const guildSupabaseConfig = () => {
  const env = (typeof import.meta !== 'undefined' && import.meta.env) || {}
  const url = String(env.VITE_SUPABASE_URL || DEFAULT_URL).trim().replace(/\/+$/, '')
  const key = String(env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_KEY || DEFAULT_KEY).trim()
  return { url, key, enabled: !!(url && key) }
}

export const guildOnlineEnabled = () => guildSupabaseConfig().enabled

const request = async (path, { method = 'GET', body, prefer } = {}) => {
  const { url, key, enabled } = guildSupabaseConfig()
  if (!enabled) throw new Error('Servidor de guildas não configurado.')
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (prefer) headers.Prefer = prefer

  let res
  try {
    res = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (e) {
    const err = new Error('Sem conexão com o servidor da guilda.')
    err.cause = e
    throw err
  }

  const text = await res.text().catch(() => '')
  let data = null
  if (text) {
    try { data = JSON.parse(text) } catch (e) { data = text }
  }
  if (!res.ok) {
    const msg = (data && (data.message || data.error_description || data.hint)) || `Erro no servidor (${res.status}).`
    const err = new Error(msg)
    err.status = res.status
    err.code = data && data.code
    throw err
  }
  return data
}

const enc = (v) => encodeURIComponent(String(v ?? ''))

const clamp = (v, min, max) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return min
  return Math.min(max, Math.max(min, n))
}

const nonNeg = (v) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

export const memberToRow = (member) => ({
  player_id: String(member.id || '').slice(0, 64),
  name: (String(member.name || '').trim() || '?').slice(0, 30),
  dias: Math.round(clamp(member.dias, 0, 100000)),
  vol_semana: nonNeg(member.volSemana),
  vol_total: nonNeg(member.volTotal),
  streak: Math.round(clamp(member.streak, 0, 100000)),
  meta_pct: clamp(member.metaPct, 0, 100),
  avatar: cleanAvatar(member.avatar),
})

export const cleanMemberRow = (row) => {
  if (!row || typeof row !== 'object') return null
  const id = String(row.player_id || '').slice(0, 64)
  const name = String(row.name || '').trim().slice(0, 30)
  if (!id || !name) return null
  const ts = Date.parse(row.updated_at)
  return {
    id,
    name,
    dias: Number(row.dias) || 0,
    volSemana: Number(row.vol_semana) || 0,
    volTotal: Number(row.vol_total) || 0,
    streak: Number(row.streak) || 0,
    metaPct: Number(row.meta_pct) || 0,
    avatar: cleanAvatar(row.avatar),
    ts: Number.isFinite(ts) ? ts : Date.now(),
  }
}

export const cleanGuildRow = (row) => {
  if (!row || typeof row !== 'object' || !row.id) return null
  const name = String(row.name || '').trim().slice(0, 40)
  if (!name) return null
  return {
    id: String(row.id),
    name,
    code: String(row.code || '').toUpperCase(),
    adminId: String(row.admin_id || ''),
    adminName: String(row.admin_name || '').trim().slice(0, 30),
    online: true,
  }
}

export const makeGuildCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(6)
  try {
    crypto.getRandomValues(bytes)
  } catch (e) {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  return [...bytes].map(b => alphabet[b % alphabet.length]).join('')
}

export const normalizeGuildCode = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)

export async function listOnlineGuilds() {
  const rows = await request(`guilds?select=${GUILD_COLS}&order=created_at.desc&limit=100`)
  return (Array.isArray(rows) ? rows : []).map(cleanGuildRow).filter(Boolean)
}

export async function findOnlineGuildByCode(code) {
  const clean = normalizeGuildCode(code)
  if (!clean) return null
  const rows = await request(`guilds?select=${GUILD_COLS}&code=eq.${enc(clean)}&limit=1`)
  const guild = Array.isArray(rows) && rows[0] ? cleanGuildRow(rows[0]) : null
  return guild
}

export async function fetchOnlineGuild(guildId) {
  if (!guildId) return null
  const [guildRows, memberRows] = await Promise.all([
    request(`guilds?select=${GUILD_COLS}&id=eq.${enc(guildId)}&limit=1`),
    request(`guild_members?select=${MEMBER_COLS}&guild_id=eq.${enc(guildId)}&order=updated_at.desc&limit=200`),
  ])
  const guild = Array.isArray(guildRows) && guildRows[0] ? cleanGuildRow(guildRows[0]) : null
  if (!guild) return null
  guild.members = (Array.isArray(memberRows) ? memberRows : []).map(cleanMemberRow).filter(Boolean)
  return guild
}

export async function upsertOnlineMember(guildId, member) {
  if (!guildId || !member || !member.id) throw new Error('Membro inválido.')
  await request('guild_members?on_conflict=guild_id,player_id', {
    method: 'POST',
    body: [{ guild_id: guildId, ...memberToRow(member), updated_at: new Date().toISOString() }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  })
}

export async function syncOnlineMember(guildId, member) {
  await upsertOnlineMember(guildId, member)
}

export async function createOnlineGuild({ name, member }) {
  const cleanName = String(name || '').trim().slice(0, 40)
  if (!cleanName) throw new Error('Digite um nome para a guilda.')
  if (!member || !member.id) throw new Error('Perfil inválido.')

  let guild = null
  let lastError = null
  for (let attempt = 0; attempt < 6 && !guild; attempt++) {
    const code = makeGuildCode()
    try {
      const rows = await request(`guilds?select=${GUILD_COLS}`, {
        method: 'POST',
        body: [{ name: cleanName, code, admin_id: member.id, admin_name: member.name }],
        prefer: 'return=representation',
      })
      guild = Array.isArray(rows) && rows[0] ? cleanGuildRow(rows[0]) : null
    } catch (err) {
      lastError = err
      const duplicate = err.status === 409 || err.code === '23505'
      if (!duplicate) throw err
    }
  }
  if (!guild) throw lastError || new Error('Não foi possível gerar um código para a guilda.')

  try {
    await upsertOnlineMember(guild.id, member)
    await request(`guild_members?player_id=eq.${enc(member.id)}&guild_id=neq.${enc(guild.id)}`, { method: 'DELETE' })
  } catch (err) {
    try { await request(`guilds?id=eq.${enc(guild.id)}`, { method: 'DELETE' }) } catch (e) { /* limpeza */ }
    throw err
  }
  return { ...guild, members: [] }
}

export async function joinOnlineGuild(guild, member) {
  if (!guild || !guild.id) throw new Error('Guilda inválida.')
  if (!member || !member.id) throw new Error('Perfil inválido.')
  await upsertOnlineMember(guild.id, member)
  await request(`guild_members?player_id=eq.${enc(member.id)}&guild_id=neq.${enc(guild.id)}`, { method: 'DELETE' })
  const fresh = await fetchOnlineGuild(guild.id)
  return fresh || { ...guild, members: [member] }
}

export async function leaveOnlineGuild({ guild, memberId }) {
  if (!guild || !guild.id || !memberId) return
  if (guild.adminId === memberId) {
    await request(`guilds?id=eq.${enc(guild.id)}`, { method: 'DELETE' })
    return
  }
  await request(`guild_members?guild_id=eq.${enc(guild.id)}&player_id=eq.${enc(memberId)}`, { method: 'DELETE' })
}

export async function deleteOnlineGuild(guildId) {
  if (!guildId) return
  await request(`guilds?id=eq.${enc(guildId)}`, { method: 'DELETE' })
}

export async function importOnlineMembers(guildId, members) {
  if (!guildId || !Array.isArray(members) || !members.length) return
  await request('guild_members?on_conflict=guild_id,player_id', {
    method: 'POST',
    body: members.map(m => ({ guild_id: guildId, ...memberToRow(m), updated_at: new Date().toISOString() })),
    prefer: 'resolution=merge-duplicates,return=minimal',
  })
}
