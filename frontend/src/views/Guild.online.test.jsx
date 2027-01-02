// @vitest-environment happy-dom
// Guild online mode: entry screen, creating an online guild, joining one and leaving one.
// The REST layer has its own tests in lib/guild-supabase.test.js; here it is mocked.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import Guild from './Guild.jsx'
import {
  listOnlineGuilds, findOnlineGuildByCode, fetchOnlineGuild,
  createOnlineGuild, joinOnlineGuild, leaveOnlineGuild, deleteOnlineGuild, syncOnlineMember,
} from '../lib/guild-supabase.js'

vi.mock('../lib/guild-supabase.js', () => ({
  guildOnlineEnabled: () => true,
  listOnlineGuilds: vi.fn(),
  findOnlineGuildByCode: vi.fn(),
  fetchOnlineGuild: vi.fn(),
  createOnlineGuild: vi.fn(),
  joinOnlineGuild: vi.fn(),
  leaveOnlineGuild: vi.fn(),
  deleteOnlineGuild: vi.fn(),
  syncOnlineMember: vi.fn(),
  importOnlineMembers: vi.fn(),
  normalizeGuildCode: (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12),
}))

const otherGuild = {
  id: 'g-ferro', name: 'Guerreiros do Ferro', code: 'ABC234',
  adminId: 'admin-x', adminName: 'Bia', online: true,
}

const flush = async () => {
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
}

const setInput = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const clickText = (host, text) => {
  const btn = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
  if (!btn) throw new Error(`button not found: ${text}`)
  btn.click()
  return btn
}

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)

  vi.stubGlobal('alert', vi.fn())
  vi.stubGlobal('confirm', vi.fn(() => true))

  listOnlineGuilds.mockResolvedValue([otherGuild])
  findOnlineGuildByCode.mockResolvedValue(null)
  fetchOnlineGuild.mockResolvedValue(null)
  syncOnlineMember.mockResolvedValue(undefined)
  deleteOnlineGuild.mockResolvedValue(undefined)
  leaveOnlineGuild.mockResolvedValue(undefined)

  useStore.setState(s => ({ ...s, user: { name: 'Ana' } }))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Guild online', () => {
  it('opens on the online entry screen, lists guilds and falls back to offline codes', async () => {
    await act(async () => { root.render(<Guild />) })
    await flush()

    expect(host.textContent).toContain('Competição online com amigos')
    expect(host.textContent).toContain('Guerreiros do Ferro')
    expect(host.textContent).toContain('Código ABC234')
    expect(listOnlineGuilds).toHaveBeenCalled()

    await act(async () => { clickText(host, 'Prefiro usar códigos offline') })
    expect(host.textContent).toContain('Competição Offline com Amigos')
    expect(host.querySelector('input[placeholder="Cole o código aqui..."]')).toBeTruthy()

    await act(async () => { clickText(host, 'Voltar ao modo online') })
    expect(host.textContent).toContain('Competição online com amigos')
  })

  it('creates an online guild, shows the invite code and syncs the ranking', async () => {
    const created = {
      id: 'g-nova', name: 'Minha Guilda', code: 'NEW234',
      adminId: '?', adminName: 'Ana', online: true, members: [],
    }
    createOnlineGuild.mockImplementation(async ({ name, member }) => ({
      ...created, name, adminId: member.id, adminName: member.name,
    }))
    fetchOnlineGuild.mockImplementation(async () => ({
      ...created, adminId: createOnlineGuild.mock.calls[0][0].member.id,
      members: [
        { id: createOnlineGuild.mock.calls[0][0].member.id, name: 'Ana', dias: 0, volSemana: 0, volTotal: 0, streak: 0, metaPct: 0, ts: Date.now() },
        { id: 'p2', name: 'Bia', dias: 4, volSemana: 2500, volTotal: 9000, streak: 3, metaPct: 80, avatar: 'data:image/jpeg;base64,AAAA', ts: Date.now() },
      ],
    }))

    await act(async () => { root.render(<Guild />) })
    await flush()

    const input = host.querySelector('input[placeholder="Ex: Guerreiros do Ferro"]')
    await act(async () => { setInput(input, 'Minha Guilda') })
    await act(async () => { clickText(host, 'Criar Guilda') })
    await flush()
    await flush()

    expect(createOnlineGuild).toHaveBeenCalledTimes(1)
    const arg = createOnlineGuild.mock.calls[0][0]
    expect(arg.name).toBe('Minha Guilda')
    expect(arg.member.id).toBe(localStorage.getItem('nizugym_player_id'))
    expect(arg.member.name).toBe('Ana')

    const text = host.textContent
    expect(text).toContain('Minha Guilda')
    expect(text).toContain('ONLINE')
    expect(text).toContain('LÍDER')
    expect(text).not.toContain('NEW234')
    expect(text).not.toContain('Painel do Líder')

    const inviteBtn = host.querySelector('button[title="Convite da guilda"]')
    expect(inviteBtn).toBeTruthy()
    await act(async () => { inviteBtn.click() })
    expect(host.textContent).toContain('NEW234')
    expect(host.textContent).toContain('Painel do Líder')
    expect(host.textContent).toContain('Compartilhar Convite')
    expect(host.textContent).not.toContain('Compartilhar Código Mestre')
    expect(host.textContent).toContain('Bia')
    expect(host.querySelector('img[src="data:image/jpeg;base64,AAAA"]')).toBeTruthy()
    expect(host.querySelector('button[title="Alterar foto de perfil"]')).toBeTruthy()
    expect(syncOnlineMember).toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('nizugym_guild')).online).toBe(true)

    await act(async () => { inviteBtn.click() })
    expect(host.textContent).not.toContain('Painel do Líder')
  })

  it('joins an online guild from the list and can leave it', async () => {
    joinOnlineGuild.mockImplementation(async (target, member) => ({
      ...target,
      members: [
        member,
        { id: 'p3', name: 'Caio', dias: 1, volSemana: 300, volTotal: 600, streak: 1, metaPct: 40, ts: Date.now() },
      ],
    }))
    fetchOnlineGuild.mockResolvedValue({
      ...otherGuild,
      members: [
        { id: 'p3', name: 'Caio', dias: 1, volSemana: 300, volTotal: 600, streak: 1, metaPct: 40, ts: Date.now() },
      ],
    })

    await act(async () => { root.render(<Guild />) })
    await flush()

    await act(async () => { clickText(host, 'Entrar') })
    await flush()
    await flush()

    expect(joinOnlineGuild).toHaveBeenCalledTimes(1)
    expect(joinOnlineGuild.mock.calls[0][0].id).toBe('g-ferro')
    expect(host.textContent).toContain('Guerreiros do Ferro')
    expect(host.textContent).toContain('ONLINE')
    expect(host.textContent).toContain('2 membros')
    expect(host.textContent).not.toContain('LÍDER')
    expect(host.textContent).toContain('Caio')

    const leaveBtn = host.querySelector('button[title="Sair da Guilda"]')
    await act(async () => { leaveBtn.click() })
    await flush()

    expect(leaveOnlineGuild).toHaveBeenCalledWith(expect.objectContaining({
      guild: expect.objectContaining({ id: 'g-ferro' }),
      memberId: localStorage.getItem('nizugym_player_id'),
    }))
    expect(localStorage.getItem('nizugym_guild')).toBeNull()
    expect(host.textContent).toContain('Criar uma Guilda')
  })

  it('searches by invite code through the server', async () => {
    findOnlineGuildByCode.mockResolvedValue({
      id: 'g-code', name: 'Só por Código', code: 'XYZ789', adminId: 'a', adminName: 'Duda', online: true,
    })
    listOnlineGuilds.mockResolvedValue([])

    await act(async () => { root.render(<Guild />) })
    await flush()

    const input = host.querySelector('input[placeholder="Nome ou código..."]')
    await act(async () => { setInput(input, 'xyz-789') })
    await act(async () => { clickText(host, 'Buscar') })
    await flush()

    expect(findOnlineGuildByCode).toHaveBeenCalledWith('XYZ789')
    expect(host.textContent).toContain('Só por Código')
  })

  it('shows the offline guild UI with the cloud migration panel for offline guilds', async () => {
    localStorage.setItem('nizugym_player_id', 'me-1')
    localStorage.setItem('nizugym_local_name', 'Ana')
    localStorage.setItem('nizugym_guild', JSON.stringify({
      id: 'legacy', name: 'Antiga', adminId: 'me-1', adminName: 'Ana', members: [],
    }))

    await act(async () => { root.render(<Guild />) })
    await flush()

    expect(host.textContent).toContain('Antiga')
    expect(host.textContent).toContain('OFFLINE')
    expect(host.textContent).not.toContain('Compartilhar Código Mestre')
    const inviteBtn = host.querySelector('button[title="Convite da guilda"]')
    await act(async () => { inviteBtn.click() })
    expect(host.textContent).toContain('Compartilhar Código Mestre')
    expect(host.textContent).toContain('Conectar à Nuvem')
  })
})
