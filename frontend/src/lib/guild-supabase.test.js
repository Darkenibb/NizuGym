import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  guildOnlineEnabled, guildSupabaseConfig, makeGuildCode, normalizeGuildCode,
  memberToRow, cleanMemberRow, cleanGuildRow, listOnlineGuilds, findOnlineGuildByCode,
  fetchOnlineGuild, upsertOnlineMember, createOnlineGuild, joinOnlineGuild,
  leaveOnlineGuild, deleteOnlineGuild, importOnlineMembers,
} from './guild-supabase.js'

const jsonRes = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
})

const guildRow = {
  id: '11111111-1111-1111-1111-111111111111',
  name: 'Guerreiros do Ferro',
  code: 'ABC234',
  admin_id: 'player-1',
  admin_name: 'Ana',
  created_at: '2027-01-01T00:00:00Z',
}

const memberRow = {
  guild_id: guildRow.id,
  player_id: 'player-1',
  name: 'Ana',
  dias: 3,
  vol_semana: 1200,
  vol_total: 5600,
  streak: 4,
  meta_pct: 75,
  avatar: 'data:image/jpeg;base64,AAAA',
  updated_at: '2027-01-01T10:00:00Z',
}

const me = {
  id: 'player-1', name: 'Ana', dias: 3, volSemana: 1200,
  volTotal: 5600, streak: 4, metaPct: 75,
}

let fetchMock
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('config', () => {
  it('is enabled with the NizuGym project by default', () => {
    const cfg = guildSupabaseConfig()
    expect(cfg.enabled).toBe(true)
    expect(cfg.url).toMatch(/^https:\/\/[a-z0-9]+\.supabase\.co$/)
    expect(cfg.key.length).toBeGreaterThan(10)
    expect(guildOnlineEnabled()).toBe(true)
  })
})

describe('normalisation', () => {
  it('generates 6-char invite codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 30; i++) {
      const code = makeGuildCode()
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    }
  })

  it('normalises typed invite codes', () => {
    expect(normalizeGuildCode(' abc-234 ')).toBe('ABC234')
    expect(normalizeGuildCode(null)).toBe('')
  })

  it('maps a member to a row and clamps bad numbers', () => {
    expect(memberToRow(me)).toMatchObject({
      player_id: 'player-1', name: 'Ana', dias: 3,
      vol_semana: 1200, vol_total: 5600, streak: 4, meta_pct: 75,
    })
    const row = memberToRow({ id: 'x', name: '  ', dias: -2, volSemana: Infinity, volTotal: 'oops', streak: 1e9, metaPct: 400 })
    expect(row.name).toBe('?')
    expect(row.dias).toBe(0)
    expect(row.vol_semana).toBe(0)
    expect(row.vol_total).toBe(0)
    expect(row.streak).toBe(100000)
    expect(row.meta_pct).toBe(100)
    expect(row.avatar).toBe('')
    expect(memberToRow({ ...me, avatar: memberRow.avatar }).avatar).toBe(memberRow.avatar)
    expect(memberToRow({ ...me, avatar: 'https://example.com/a.jpg' }).avatar).toBe('')
  })

  it('reads server rows back into member shape', () => {
    expect(cleanMemberRow(memberRow)).toMatchObject({
      id: 'player-1', name: 'Ana', dias: 3, volSemana: 1200,
      volTotal: 5600, streak: 4, metaPct: 75, avatar: memberRow.avatar,
    })
    expect(cleanMemberRow({ ...memberRow, avatar: 'javascript:alert(1)' }).avatar).toBe('')
    expect(cleanMemberRow({ player_id: 'x' })).toBeNull()
    expect(cleanMemberRow(null)).toBeNull()
  })

  it('reads guild rows into the app shape', () => {
    expect(cleanGuildRow(guildRow)).toMatchObject({
      id: guildRow.id, name: 'Guerreiros do Ferro', code: 'ABC234',
      adminId: 'player-1', adminName: 'Ana', online: true,
    })
    expect(cleanGuildRow({ id: 'x', name: '' })).toBeNull()
  })
})

describe('REST calls', () => {
  it('lists online guilds with publishable-key headers', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(200, [guildRow]))
    const list = await listOnlineGuilds()
    expect(list).toHaveLength(1)
    expect(list[0].online).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    const cfg = guildSupabaseConfig()
    expect(url.startsWith(cfg.url + '/rest/v1/guilds?select=')).toBe(true)
    expect(init.headers.apikey).toBe(cfg.key)
    expect(init.headers.Authorization).toBe(`Bearer ${cfg.key}`)
  })

  it('finds a guild by invite code', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(200, [guildRow]))
    const g = await findOnlineGuildByCode('abc-234')
    expect(g.id).toBe(guildRow.id)
    expect(fetchMock.mock.calls[0][0]).toContain('code=eq.ABC234')
  })

  it('returns null for a code nobody uses', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(200, []))
    expect(await findOnlineGuildByCode('ZZZ999')).toBeNull()
    expect(await findOnlineGuildByCode('')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fetches the guild and its member ranking', async () => {
    fetchMock.mockImplementation((url) => {
      if (url.includes('/guild_members?')) return Promise.resolve(jsonRes(200, [memberRow]))
      return Promise.resolve(jsonRes(200, [guildRow]))
    })
    const g = await fetchOnlineGuild(guildRow.id)
    expect(g.name).toBe('Guerreiros do Ferro')
    expect(g.members).toHaveLength(1)
    expect(g.members[0].volSemana).toBe(1200)
  })

  it('returns null when the guild is gone', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(jsonRes(200, [])))
    expect(await fetchOnlineGuild(guildRow.id)).toBeNull()
    expect(await fetchOnlineGuild('')).toBeNull()
  })

  it('upserts a member keyed on guild and player', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(201))
    await upsertOnlineMember(guildRow.id, me)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toContain('/rest/v1/guild_members?on_conflict=guild_id,player_id')
    expect(init.method).toBe('POST')
    expect(init.headers.Prefer).toContain('resolution=merge-duplicates')
    const body = JSON.parse(init.body)
    expect(body[0]).toMatchObject({ guild_id: guildRow.id, player_id: 'player-1', dias: 3 })
    expect(typeof body[0].updated_at).toBe('string')
  })

  it('creates an online guild and retries when the code collides', async () => {
    let guildPosts = 0
    fetchMock.mockImplementation((url, init) => {
      if (url.includes('/guilds?select=') && init.method === 'POST') {
        guildPosts += 1
        if (guildPosts === 1) return Promise.resolve(jsonRes(409, { code: '23505', message: 'duplicate key' }))
        return Promise.resolve(jsonRes(201, [guildRow]))
      }
      return Promise.resolve(jsonRes(201))
    })
    const g = await createOnlineGuild({ name: ' Guerreiros do Ferro ', member: me })
    expect(g.id).toBe(guildRow.id)
    expect(g.members).toEqual([])
    expect(g.online).toBe(true)
    expect(guildPosts).toBe(2)
    const deleteCall = fetchMock.mock.calls.find(([, init]) => init.method === 'DELETE')
    expect(deleteCall[0]).toContain('player_id=eq.player-1')
    expect(deleteCall[0]).toContain('guild_id=neq.' + guildRow.id)
  })

  it('rejects creating a guild without a name', async () => {
    await expect(createOnlineGuild({ name: '   ', member: me })).rejects.toThrow(/nome/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('cleans up the new guild if adding the leader fails', async () => {
    fetchMock.mockImplementation((url, init) => {
      if (url.includes('/guilds?select=') && init.method === 'POST') return Promise.resolve(jsonRes(201, [guildRow]))
      if (url.includes('/guild_members') && init.method === 'POST') return Promise.resolve(jsonRes(400, { message: 'bad row' }))
      return Promise.resolve(jsonRes(204))
    })
    await expect(createOnlineGuild({ name: 'Teste', member: me })).rejects.toThrow(/bad row/)
    expect(fetchMock.mock.calls.some(([url, init]) => init.method === 'DELETE' &&
      url.includes('/guilds?id=eq.' + guildRow.id))).toBe(true)
  })

  it('joins a guild: upserts me, drops my old membership, returns fresh ranking', async () => {
    fetchMock.mockImplementation((url, init) => {
      if (init.method === 'POST') return Promise.resolve(jsonRes(201))
      if (init.method === 'DELETE') return Promise.resolve(jsonRes(204))
      if (url.includes('/guild_members?')) return Promise.resolve(jsonRes(200, [memberRow]))
      return Promise.resolve(jsonRes(200, [guildRow]))
    })
    const g = await joinOnlineGuild({ ...guildRow, online: true }, me)
    expect(g.members).toHaveLength(1)
    expect(fetchMock.mock.calls.some(([url, init]) => init.method === 'DELETE' &&
      url.includes('/guild_members?player_id=eq.player-1&guild_id=neq.' + guildRow.id))).toBe(true)
  })

  it('deletes the guild when the leader leaves, only my row otherwise', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(204))
    await leaveOnlineGuild({ guild: { id: guildRow.id, adminId: 'player-1' }, memberId: 'player-1' })
    expect(fetchMock.mock.calls[0][0]).toContain('/guilds?id=eq.' + guildRow.id)
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')

    fetchMock.mockResolvedValueOnce(jsonRes(204))
    await leaveOnlineGuild({ guild: { id: guildRow.id, adminId: 'other' }, memberId: 'player-1' })
    expect(fetchMock.mock.calls[1][0]).toContain('/guild_members?guild_id=eq.' + guildRow.id)
    expect(fetchMock.mock.calls[1][0]).toContain('player_id=eq.player-1')
  })

  it('batch-imports offline members into a migrated guild', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(201))
    await importOnlineMembers(guildRow.id, [me, { ...me, id: 'player-2', name: 'Bia' }])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toContain('on_conflict=guild_id,player_id')
    expect(JSON.parse(init.body)).toHaveLength(2)
    await importOnlineMembers(guildRow.id, [])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('maps server and network failures to readable errors', async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(404, { code: 'PGRST205', message: "Could not find the table 'public.guilds'" }))
    await expect(listOnlineGuilds()).rejects.toMatchObject({
      status: 404, code: 'PGRST205', message: expect.stringMatching(/Could not find/),
    })

    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    await expect(listOnlineGuilds()).rejects.toThrow('Sem conexão com o servidor da guilda.')
  })

  it('deleteOnlineGuild is a no-op without an id', async () => {
    await deleteOnlineGuild(null)
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockResolvedValueOnce(jsonRes(204))
    await deleteOnlineGuild(guildRow.id)
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
  })
})
