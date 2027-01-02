import { useState, useMemo, useEffect, useRef } from 'react'
import { useStore } from '../store/useStore.js'
import { streakInfo } from '../lib/streak.js'
import { todayISO, weekStartOf, isoOf, weekDayOffset, fmtNum } from '../lib/format.js'
import { lastBW } from '../lib/history.js'
import {
  guildOnlineEnabled, listOnlineGuilds, findOnlineGuildByCode, fetchOnlineGuild,
  createOnlineGuild, joinOnlineGuild, leaveOnlineGuild, deleteOnlineGuild,
  syncOnlineMember, importOnlineMembers, normalizeGuildCode,
} from '../lib/guild-supabase.js'
import { Button } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import { ProfileAvatar, useProfilePhoto } from '../components/ProfilePhoto.jsx'
import { cleanAvatar } from '../lib/profile-avatar.js'

/* ───────────────────────── Armazenamento seguro ───────────────────────── */

const KEYS = {
  name: 'nizugym_local_name',
  id: 'nizugym_player_id',
  guild: 'nizugym_guild',
}

const store = {
  get(k) { try { return localStorage.getItem(k) } catch (e) { return null } },
  set(k, v) { try { localStorage.setItem(k, v); return true } catch (e) { return false } },
  remove(k) { try { localStorage.removeItem(k) } catch (e) { /* ignora */ } },
}

const makeId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10)

/* ───────────────────────── Códigos (base64 UTF-8) ───────────────────────── */
// Mesmo formato dos códigos antigos, mas sem escape()/unescape() (depreciados).

const encodeCode = (obj) => {
  const bytes = new TextEncoder().encode(JSON.stringify(obj))
  let bin = ''
  bytes.forEach(b => { bin += String.fromCharCode(b) })
  return btoa(bin)
}

const decodeCode = (code) => {
  const bin = atob(code)
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(bytes))
}

// Aceita o código puro OU a mensagem inteira que foi compartilhada
// (texto + código), mesmo com quebras de linha/espaços no meio.
const parseCode = (raw) => {
  const text = String(raw || '')
  const candidates = [text.replace(/\s+/g, '')]
  const tokens = text.match(/[A-Za-z0-9+/=]{16,}/g)
  if (tokens) candidates.push(tokens.reduce((a, b) => (b.length > a.length ? b : a)))

  for (const c of candidates) {
    try {
      const obj = decodeCode(c)
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
    } catch (e) { /* tenta o próximo */ }
  }
  return null
}

const copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch (e) { /* cai no fallback */ }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch (e) {
    return false
  }
}

const sendCode = async ({ title, text, code, copiedMsg }) => {
  try {
    if (navigator.share) {
      await navigator.share({ title, text })
      return
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return // usuário cancelou
  }
  const ok = await copyText(code)
  if (ok) alert(copiedMsg)
  else window.prompt('Copie o código abaixo:', code)
}

/* ───────────────────────── Validação e migração ───────────────────────── */

const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

// Garante que um membro vindo de um código/armazenamento não quebre a tela.
const cleanMember = (m) => {
  if (!m || typeof m !== 'object') return null
  const name = typeof m.name === 'string' ? m.name.trim().slice(0, 30) : ''
  if (!name) return null
  return {
    id: typeof m.id === 'string' && m.id ? m.id.slice(0, 64) : null,
    name,
    dias: num(m.dias),
    volSemana: num(m.volSemana),
    volTotal: num(m.volTotal),
    streak: num(m.streak),
    metaPct: Math.min(100, num(m.metaPct)),
    avatar: cleanAvatar(m.avatar),
    ts: num(m.ts),
  }
}

const isLegacyId = (id) => id.startsWith('legacy:')

// Mescla listas de membros por id. Vence o dado mais novo (ts); em empate, o que chega.
const mergeMembers = (current, incoming) => {
  const byId = new Map()
  for (const m of [...current, ...incoming]) {
    const prev = byId.get(m.id)
    if (!prev || m.ts >= prev.ts) byId.set(m.id, m)
  }
  const list = [...byId.values()]
  // Remove membros "legados" (sem id real) quando o mesmo nome já tem id verdadeiro
  const realNames = new Set(list.filter(m => !isLegacyId(m.id)).map(m => m.name.toLowerCase()))
  return list.filter(m => !(isLegacyId(m.id) && realNames.has(m.name.toLowerCase())))
}

// Normaliza uma guilda (nova, antiga ou importada). Eu (me) nunca fico na lista
// salva: meus dados são sempre calculados na hora.
const normalizeGuild = (raw, me) => {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.members)) return null
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : ''
  if (!name) return null

  const members = []
  for (const m of raw.members) {
    const c = cleanMember(m)
    if (!c) continue
    if (!c.id) {
      // Guildas antigas não tinham id: liga pelo nome
      c.id = c.name.toLowerCase() === me.name.toLowerCase() ? me.id : `legacy:${c.name.toLowerCase()}`
    }
    members.push(c)
  }

  let adminId = typeof raw.adminId === 'string' && raw.adminId ? raw.adminId : null
  if (!adminId) {
    const adminName = String(raw.adminName || raw.admin || '').trim().toLowerCase()
    const found = adminName && members.find(m => m.name.toLowerCase() === adminName)
    if (found) adminId = found.id
  }

  const merged = mergeMembers([], members).filter(m => m.id !== me.id)

  const clean = {
    id: String(raw.id || `legacy:${name.toLowerCase()}`).slice(0, 64),
    name,
    adminId,
    adminName: String(raw.adminName || raw.admin || '').trim().slice(0, 30),
    members: merged,
  }
  if (raw.online === true) {
    clean.online = true
    clean.code = String(raw.code || '').toUpperCase().slice(0, 12)
  }
  return clean
}

const friendlyGuildError = (err) => {
  const msg = String((err && err.message) || '')
  if ((err && (err.status === 401 || err.status === 403)) || /invalid api key|jwt|permission/i.test(msg)) {
    return 'Chave do Supabase inválida ou sem permissão para as guildas.'
  }
  if (/could not find the table|pgrst205|pgrst204|could not find the .* column|does not exist/i.test(msg)) {
    return 'As tabelas da guilda ainda não foram criadas no Supabase. Rode o arquivo supabase/guilds.sql no SQL Editor.'
  }
  if (/sem conexão|failed to fetch|network/i.test(msg)) {
    return 'Sem conexão com o servidor da guilda. Verifique sua internet e tente de novo.'
  }
  return msg || 'Não foi possível falar com o servidor da guilda.'
}

/* ───────────────────────── Componente ───────────────────────── */

const codeInputProps = {
  autoComplete: 'off',
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
}

export default function Guild() {
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const { busy: photoBusy, choose: choosePhoto } = useProfilePhoto()
  const photoInputRef = useRef(null)

  const [localName, setLocalName] = useState(() => store.get(KEYS.name) || '')

  const [playerId] = useState(() => {
    let id = store.get(KEYS.id)
    if (!id) {
      id = makeId()
      store.set(KEYS.id, id)
    }
    return id
  })

  const myName = (user?.name || localName || 'Visitante').trim().slice(0, 30) || 'Visitante'

  // Carrega a guilda já no primeiro render (evita piscar a tela "Criar Guilda")
  const [guildData, setGuildData] = useState(() => {
    const saved = store.get(KEYS.guild)
    if (!saved) return null
    try {
      const g = normalizeGuild(JSON.parse(saved), { id: playerId, name: myName })
      if (!g) { store.remove(KEYS.guild); return null }
      store.set(KEYS.guild, JSON.stringify(g)) // grava já migrada
      return g
    } catch (e) {
      store.remove(KEYS.guild)
      return null
    }
  })

  const [activeTab, setActiveTab] = useState('dias')
  const [showLeaderPanel, setShowLeaderPanel] = useState(false)
  const [importCode, setImportCode] = useState('')
  const [guildName, setGuildName] = useState('')
  const [nameInput, setNameInput] = useState(localName)
  const [showSync, setShowSync] = useState(false)

  const online = guildOnlineEnabled()
  const isOnlineGuild = !!(guildData && guildData.online && online)
  const [offlineMode, setOfflineMode] = useState(false)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [onlineError, setOnlineError] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [onlineGuilds, setOnlineGuilds] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')

  /* ── Meus números (sempre calculados na hora) ── */
  const myStats = useMemo(() => {
    const base = { id: playerId, name: myName, dias: 0, volSemana: 0, volTotal: 0, streak: 0, metaPct: 0, avatar: cleanAvatar(S?.avatar) }
    if (!S) return base

    const today = todayISO()
    const ws = weekStartOf(S)
    const todayDate = new Date()

    const wkStart = new Date(todayDate)
    wkStart.setDate(todayDate.getDate() - weekDayOffset(todayDate.getDay(), ws))
    const wsISO = isoOf(wkStart)

    const allWorkouts = [...(S.workouts || []), ...(S.active ? [S.active] : [])].filter(Boolean)
    const volOf = (w) => Number(w.vol || w.volume) || 0

    const thisWeek = allWorkouts.filter(w => w.d && w.d >= wsISO)
    const daysSet = new Set(thisWeek.map(w => w.d))
    const volSemana = thisWeek.reduce((acc, w) => acc + volOf(w), 0)
    const volTotal = allWorkouts.reduce((acc, w) => acc + volOf(w), 0)

    let streak = 0
    try { streak = streakInfo(S, today).current || 0 } catch (e) { /* mantém 0 */ }

    const currentWeight = lastBW(S)?.w || 0
    const targetWeight = S.targetW || 0
    let metaPct = 0
    if (targetWeight > 0 && currentWeight > 0) {
      const diff = Math.abs(targetWeight - currentWeight)
      metaPct = Math.max(0, 100 - (diff / targetWeight) * 100)
    }

    return { ...base, dias: daysSet.size, volSemana, volTotal, streak, metaPct }
  }, [S, myName, playerId])

  const myStatsRef = useRef(myStats)
  myStatsRef.current = myStats

  const onlineGuildId = isOnlineGuild ? guildData.id : null

  /* ── Persistência: só guarda os OUTROS membros ── */
  const persistGuild = (g) => {
    if (!g) {
      setGuildData(null)
      store.remove(KEYS.guild)
      return
    }
    const clean = { ...g, members: g.members.filter(m => m.id !== playerId) }
    setGuildData(clean)
    store.set(KEYS.guild, JSON.stringify(clean))
  }

  const isAdmin = !!guildData && !!guildData.adminId && guildData.adminId === playerId

  const runBusy = async (task) => {
    setBusy(true)
    try {
      return await task()
    } catch (err) {
      const msg = friendlyGuildError(err)
      setOnlineError(msg)
      alert(msg)
      return null
    } finally {
      setBusy(false)
    }
  }

  const refreshOnline = async (pushMine = true) => {
    if (!onlineGuildId) return null
    setSyncing(true)
    try {
      if (pushMine) await syncOnlineMember(onlineGuildId, myStatsRef.current)
      const fresh = await fetchOnlineGuild(onlineGuildId)
      if (!fresh) {
        setOnlineError('Esta guilda não existe mais no servidor.')
        persistGuild(null)
        return null
      }
      const members = fresh.members.filter(m => m.id !== playerId)
      persistGuild({ ...fresh, members })
      setOnlineError('')
      return fresh
    } catch (err) {
      setOnlineError(friendlyGuildError(err))
      return null
    } finally {
      setSyncing(false)
    }
  }

  // Sincroniza meu progresso e busca o ranking enquanto a guilda online está aberta.
  useEffect(() => {
    if (!onlineGuildId) return undefined
    let cancelled = false
    const tick = async () => {
      setSyncing(true)
      try {
        await syncOnlineMember(onlineGuildId, myStatsRef.current)
        const fresh = await fetchOnlineGuild(onlineGuildId)
        if (cancelled) return
        if (!fresh) {
          setOnlineError('Esta guilda não existe mais no servidor.')
          setGuildData(null)
          store.remove(KEYS.guild)
          return
        }
        const members = fresh.members.filter(m => m.id !== playerId)
        setGuildData({ ...fresh, members })
        store.set(KEYS.guild, JSON.stringify({ ...fresh, members }))
        setOnlineError('')
      } catch (err) {
        if (!cancelled) setOnlineError(friendlyGuildError(err))
      } finally {
        if (!cancelled) setSyncing(false)
      }
    }
    tick()
    const iv = setInterval(() => { if (document.visibilityState !== 'hidden') tick() }, 20000)
    const onVis = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      cancelled = true
      clearInterval(iv)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [onlineGuildId, playerId, myStats.avatar])

  // Carrega as guildas públicas quando a tela de entrada online aparece.
  useEffect(() => {
    if (!online || guildData || offlineMode) return undefined
    let cancelled = false
    setSearching(true)
    setSearchError('')
    listOnlineGuilds()
      .then(list => { if (!cancelled) setOnlineGuilds(list) })
      .catch(err => { if (!cancelled) setSearchError(friendlyGuildError(err)) })
      .finally(() => { if (!cancelled) setSearching(false) })
    return () => { cancelled = true }
  }, [online, guildData, offlineMode])

  /* ── Ações ── */
  const saveLocalName = () => {
    const cleanName = nameInput.trim().slice(0, 30)
    if (!cleanName) return alert('Digite um nome válido.')
    store.set(KEYS.name, cleanName)
    setLocalName(cleanName)
  }

  const createGuild = async () => {
    const name = guildName.trim().slice(0, 40)
    if (!name) return alert('Digite um nome para a guilda.')
    if (guildData && !window.confirm('Você já está em uma guilda. Deseja criar uma nova e apagar a atual?')) return

    if (online && !offlineMode) {
      const next = await runBusy(() => createOnlineGuild({ name, member: myStatsRef.current }))
      if (!next) return
      if (guildData && guildData.online && guildData.adminId === playerId && guildData.id !== next.id) {
        try { await deleteOnlineGuild(guildData.id) } catch (e) { /* já saiu */ }
      }
      persistGuild({ ...next, members: [] })
      setGuildName('')
      return
    }

    persistGuild({
      id: makeId(),
      name,
      adminId: playerId,
      adminName: myStats.name,
      members: [],
    })
    setGuildName('')
  }

  const searchOnline = async () => {
    const term = searchTerm.trim()
    setSearching(true)
    setSearchError('')
    try {
      const list = await listOnlineGuilds()
      let merged = list
      const code = normalizeGuildCode(term)
      if (code.length >= 4) {
        const byCode = await findOnlineGuildByCode(code)
        if (byCode && !merged.some(g => g.id === byCode.id)) merged = [byCode, ...merged]
      }
      setOnlineGuilds(merged)
    } catch (err) {
      setSearchError(friendlyGuildError(err))
    } finally {
      setSearching(false)
    }
  }

  const enterOnlineGuild = async (target) => {
    if (!target) return
    if (guildData && guildData.id === target.id) return alert('Você já está nessa guilda.')
    if (guildData && !window.confirm(`Entrar na guilda "${target.name}"? Você sairá de "${guildData.name}".`)) return
    const old = guildData
    const joined = await runBusy(() => joinOnlineGuild(target, myStatsRef.current))
    if (!joined) return
    if (old && old.online && old.adminId === playerId && old.id !== joined.id) {
      try { await deleteOnlineGuild(old.id) } catch (e) { /* já foi removida */ }
    }
    persistGuild(joined)
    setSearchTerm('')
    setOnlineGuilds([])
  }

  const shareProfile = () => {
    if (!S) return alert('Seus dados ainda estão carregando. Tente de novo em instantes.')
    // Photos stay out of the offline codes: a 20 KB avatar would bloat every shared message.
    const code = encodeCode({ ...myStats, avatar: undefined, ts: Date.now() })
    sendCode({
      title: 'NizuGym - Meu Código',
      text: `Meus dados atualizados no NizuGym (${myStats.name}). Envie para o líder da guilda:\n\n${code}`,
      code,
      copiedMsg: 'Seu código pessoal foi copiado!',
    })
  }

  const shareOnlineInvite = () => {
    if (!guildData) return
    sendCode({
      title: 'NizuGym - Convite de Guilda',
      text: `Entre na minha guilda "${guildData.name}" no NizuGym! Use o código de convite: ${guildData.code}`,
      code: guildData.code,
      copiedMsg: 'Código de convite copiado!',
    })
  }

  const shareMasterCode = () => {
    if (!guildData) return
    const now = Date.now()
    const members = [...guildData.members, { ...myStats, ts: now }].map(({ avatar, ...m }) => m)
    const code = encodeCode({
      isMaster: true,
      id: guildData.id,
      name: guildData.name,
      adminId: guildData.adminId,
      adminName: guildData.adminName,
      members,
    })
    sendCode({
      title: 'NizuGym - Guilda Atualizada',
      text: `A guilda ${guildData.name} foi atualizada! Cole este código no app:\n\n${code}`,
      code,
      copiedMsg: 'Código Mestre copiado! Envie no grupo da guilda.',
    })
  }

  const migrateToCloud = async () => {
    if (!guildData || isOnlineGuild || !online) return
    if (!isAdmin) return alert('Só o líder pode conectar esta guilda à nuvem.')
    if (!window.confirm('Conectar esta guilda ao servidor online? O código mestre offline deixa de ser necessário.')) return
    const old = guildData
    const next = await runBusy(async () => {
      const created = await createOnlineGuild({ name: old.name, member: myStatsRef.current })
      try {
        await importOnlineMembers(created.id, [...old.members, { ...myStatsRef.current }])
      } catch (err) {
        try { await deleteOnlineGuild(created.id) } catch (e) { /* limpeza */ }
        throw err
      }
      return created
    })
    if (!next) return
    persistGuild({ ...next, members: old.members })
    alert('Guilda conectada ao servidor online!')
  }

  const syncGuild = () => {
    const invalid = 'Código inválido. Verifique se copiou o código correto.'
    if (!importCode.trim()) return alert('Cole um código para sincronizar.')

    const decoded = parseCode(importCode)
    if (!decoded) return alert(invalid)

    const finish = (msg) => {
      setImportCode('')
      setShowSync(false)
      alert(msg)
    }
    const me = { id: playerId, name: myStats.name }

    // Código Mestre (guilda inteira)
    if (decoded.isMaster === true) {
      const incoming = normalizeGuild(decoded, me)
      if (!incoming) return alert(invalid)

      let next
      if (!guildData) {
        next = incoming
      } else if (guildData.id !== incoming.id) {
        if (!window.confirm(`Esse código é da guilda "${incoming.name}". Deseja sair de "${guildData.name}" e entrar nela?`)) return
        next = incoming
      } else {
        // Mesma guilda: junta os dados (vence o mais novo) e mantém o líder atual
        next = { ...guildData, members: mergeMembers(guildData.members, incoming.members) }
      }
      persistGuild(next)
      const total = next.members.filter(m => m.id !== playerId).length + 1
      return finish(`Ranking atualizado com sucesso! (${total} membros)`)
    }

    // Código pessoal de um amigo
    const friend = cleanMember(decoded)
    if (!friend || !friend.id) return alert(invalid)
    if (!guildData) {
      return alert('Esse é o código pessoal de um amigo. Para entrar em uma guilda, cole o Código Mestre enviado pelo líder.')
    }
    if (friend.id === playerId) return alert('Esse é o seu próprio código.')

    friend.ts = friend.ts || Date.now()
    persistGuild({ ...guildData, members: mergeMembers(guildData.members, [friend]) })
    finish(`Dados de ${friend.name} atualizados!`)
  }

  const onPhotoPick = async (e) => {
    const file = e.target.files && e.target.files[0]
    if (!file) return
    await choosePhoto(file)
    if (e.target) e.target.value = ''
  }

  const leaveGuild = async () => {
    const onlineGuild = !!(guildData && guildData.online)
    const msg = onlineGuild
      ? (isAdmin
        ? 'Você é o líder. Se sair, a guilda será apagada para todos os membros. Deseja sair mesmo assim?'
        : 'Tem certeza que deseja sair da guilda?')
      : (isAdmin
        ? 'Você é o líder. Se sair, ninguém mais poderá gerar o Código Mestre desta guilda. Deseja sair mesmo assim?'
        : 'Tem certeza que deseja sair da guilda?')
    if (!window.confirm(msg)) return
    if (onlineGuild) {
      const ok = await runBusy(async () => {
        await leaveOnlineGuild({ guild: guildData, memberId: playerId })
        return true
      })
      if (!ok) return
    }
    persistGuild(null)
  }

  const getInitial = (name) => (name ? name.charAt(0).toUpperCase() : '?')

  /* ── Telas ── */
  if (!user?.name && !localName) {
    return (
      <div className="narrow" style={{ paddingBottom: 120, paddingTop: 40 }}>
        <div className="hdr" style={{ marginBottom: 24 }}>
          <div><h1>Bem-vindo</h1><div className="sub">Como quer ser chamado?</div></div>
        </div>
        <div className="card">
          <p className="small muted" style={{ marginBottom: 16 }}>Para entrar na Guilda, precisamos de um apelido para o seu ranking.</p>
          <input className="field" placeholder="Ex: João, Jhow, etc..." maxLength={30} value={nameInput} onChange={e => setNameInput(e.target.value)} />
          <Button variant="primary" onClick={saveLocalName} style={{ marginTop: 16 }}>Salvar Nome</Button>
        </div>
      </div>
    )
  }

  if (!guildData) {
    const showOnline = online && !offlineMode
    const term = searchTerm.trim().toLowerCase()
    const termCode = normalizeGuildCode(searchTerm)
    const visibleGuilds = onlineGuilds.filter(g =>
      !term ||
      g.name.toLowerCase().includes(term) ||
      g.code.toLowerCase().includes(term) ||
      (termCode.length >= 4 && g.code.toLowerCase().includes(termCode.toLowerCase()))
    )

    return (
      <div className="narrow" style={{ paddingBottom: 120 }}>
        <div className="hdr" style={{ marginBottom: 24, marginTop: 20 }}>
          <div>
            <h1>Guildas</h1>
            <div className="sub">
              {showOnline ? 'Competição online com amigos' : 'Competição Offline com Amigos'}
            </div>
          </div>
          <ProfileAvatar src={myStats.avatar} name={myName} size={48} style={{ background: 'var(--acc-soft)', color: 'var(--acc)' }} />
        </div>

        {showOnline && onlineError && (
          <div className="card" style={{ border: '1px solid var(--red)', color: 'var(--red)', marginBottom: 16, padding: 14 }}>
            <p className="small" style={{ margin: 0 }}>{onlineError}</p>
          </div>
        )}

        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16, background: 'var(--surface)', padding: 20 }}>
          <div><h2 style={{ fontSize: 18, marginBottom: 4 }}>Criar uma Guilda</h2><p className="small muted" style={{ marginBottom: 12 }}>Seja o líder e convide seus amigos.</p></div>
          <input className="field" placeholder="Ex: Guerreiros do Ferro" maxLength={40} value={guildName} onChange={e => setGuildName(e.target.value)} />
          <Button variant="primary" icon="plus" onClick={createGuild} disabled={busy}>{busy ? 'Criando...' : 'Criar Guilda'}</Button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', margin: '24px 0', gap: 10 }}><div style={{ flex: 1, height: 1, background: 'var(--sep)' }}></div><span className="small muted">OU</span><div style={{ flex: 1, height: 1, background: 'var(--sep)' }}></div></div>

        {showOnline ? (
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14, background: 'var(--surface)', padding: 20 }}>
            <div>
              <h2 style={{ fontSize: 18, marginBottom: 4 }}>Entrar em uma Guilda</h2>
              <p className="small muted" style={{ marginBottom: 12 }}>Busque pelo nome ou digite o código de convite.</p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="field"
                placeholder="Nome ou código..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') searchOnline() }}
                style={{ flex: 1, minWidth: 0 }}
              />
              <Button variant="tinted" icon="magnifier" onClick={searchOnline} disabled={searching}>
                {searching ? '...' : 'Buscar'}
              </Button>
            </div>
            {searchError && <p className="small" style={{ color: 'var(--red)', margin: 0 }}>{searchError}</p>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {visibleGuilds.slice(0, 30).map(g => (
                <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 12, borderRadius: 'var(--r-card)', background: 'var(--surface-2)' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--label)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</div>
                    <div className="small muted">Código {g.code}{g.adminName ? ` · Líder: ${g.adminName}` : ''}</div>
                  </div>
                  <Button size="sm" variant="primary" onClick={() => enterOnlineGuild(g)} disabled={busy}>Entrar</Button>
                </div>
              ))}
              {!searching && visibleGuilds.length === 0 && (
                <p className="small muted" style={{ margin: 0, textAlign: 'center', padding: '8px 0' }}>
                  {term ? 'Nenhuma guilda encontrada.' : 'Nenhuma guilda online ainda. Crie a primeira!'}
                </p>
              )}
            </div>
            <button
              type="button"
              className="small muted"
              onClick={() => setOfflineMode(true)}
              style={{ background: 'none', border: 'none', color: 'var(--acc)', cursor: 'pointer', padding: 6 }}
            >
              Prefiro usar códigos offline
            </button>
          </div>
        ) : (
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 16, background: 'var(--surface)', padding: 20 }}>
            <div><h2 style={{ fontSize: 18, marginBottom: 4 }}>Entrar em uma Guilda</h2><p className="small muted" style={{ marginBottom: 12 }}>Cole o Código Mestre enviado pelo líder.</p></div>
            <input className="field" placeholder="Cole o código aqui..." value={importCode} onChange={e => setImportCode(e.target.value)} style={{ width: '100%' }} {...codeInputProps} />
            <Button variant="tinted" icon="arrowRight" onClick={syncGuild}>Entrar na Guilda</Button>
            {online && (
              <button
                type="button"
                className="small muted"
                onClick={() => setOfflineMode(false)}
                style={{ background: 'none', border: 'none', color: 'var(--acc)', cursor: 'pointer', padding: 6 }}
              >
                Voltar ao modo online
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  // Eu sempre entro com os dados frescos; os outros vêm do que foi salvo
  const displayMembers = [...guildData.members.filter(m => m.id !== playerId), myStats]
  const sortedMembers = [...displayMembers].sort((a, b) =>
    ((b[activeTab] || 0) - (a[activeTab] || 0)) || a.name.localeCompare(b.name)
  )

  const top3 = sortedMembers.slice(0, 3)
  const rest = sortedMembers.slice(3)

  let podiumOrder = []
  if (top3.length === 1) podiumOrder = [top3[0]]
  else if (top3.length === 2) podiumOrder = [top3[1], top3[0]]
  else podiumOrder = [top3[1], top3[0], top3[2]]

  const podiumHeights = { 1: 130, 2: 100, 3: 85 }
  const podiumColors = {
    1: { bg: 'rgba(255, 215, 0, 0.15)', border: '#ffd700', text: '#ffd700' },
    2: { bg: 'rgba(192, 192, 192, 0.15)', border: '#c0c0c0', text: '#c0c0c0' },
    3: { bg: 'rgba(205, 127, 50, 0.15)', border: '#cd7f32', text: '#cd7f32' },
  }

  const formatStat = (m) => {
    if (activeTab === 'dias') return `${m.dias || 0} dias`
    if (activeTab === 'volSemana') return `${fmtNum(m.volSemana || 0)} kg`
    if (activeTab === 'volTotal') return `${fmtNum(m.volTotal || 0)} kg`
    if (activeTab === 'streak') return `${m.streak || 0} sem.`
    if (activeTab === 'metaPct') return `${Math.round(m.metaPct || 0)}% da meta`
    return ''
  }

  return (
    <div className="narrow" style={{ paddingBottom: 140 }}>
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        onChange={onPhotoPick}
        style={{ display: 'none' }}
        data-guild-photo-input
      />
      <div className="hdr" style={{ marginBottom: 20, marginTop: 20 }}>
        <div>
          <h1 style={{ fontSize: 28 }}>{guildData.name}</h1>
          <div className="sub" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Icon name="person" style={{ fontSize: 14 }} /> {displayMembers.length} membros
            {isAdmin && <span style={{ background: 'var(--acc-soft)', color: 'var(--acc)', padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 'bold' }}>LÍDER</span>}
            {isOnlineGuild && <span style={{ background: 'rgba(52,199,89,0.15)', color: 'var(--green)', padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 'bold' }}>ONLINE</span>}
            {!isOnlineGuild && online && <span style={{ background: 'var(--surface-2)', color: 'var(--label-2)', padding: '2px 6px', borderRadius: 4, fontSize: 10, fontWeight: 'bold' }}>OFFLINE</span>}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {isAdmin && (
            <button
              className="iconbtn"
              onClick={() => setShowLeaderPanel(v => !v)}
              aria-expanded={showLeaderPanel}
              title={showLeaderPanel ? 'Fechar painel do líder' : 'Convite da guilda'}
              aria-label={showLeaderPanel ? 'Fechar painel do líder' : 'Convite da guilda'}
              style={{ background: showLeaderPanel ? 'rgba(255,215,0,0.18)' : 'var(--surface)', color: '#ffd700' }}
            >
              <Icon name="share" />
            </button>
          )}
          {isOnlineGuild && (
            <button
              className="iconbtn"
              onClick={() => refreshOnline(true)}
              disabled={syncing}
              title={syncing ? 'Atualizando...' : 'Atualizar ranking'}
              style={{ background: 'var(--surface)', color: 'var(--acc)', opacity: syncing ? 0.6 : 1 }}
            >
              <Icon name="reset" />
            </button>
          )}
          <button
            className="iconbtn"
            onClick={() => { if (!photoBusy) photoInputRef.current?.click() }}
            disabled={photoBusy}
            title={photoBusy ? 'Carregando...' : 'Alterar foto de perfil'}
            style={{ background: 'var(--surface)', color: 'var(--acc)', opacity: photoBusy ? 0.6 : 1 }}
          >
            <Icon name="camera" />
          </button>
          <button className="iconbtn" onClick={leaveGuild} title="Sair da Guilda" style={{ background: 'var(--surface)', color: 'var(--red)' }}><Icon name="signOut" /></button>
        </div>
      </div>

      {isOnlineGuild && onlineError && (
        <div className="card" style={{ border: '1px solid var(--red)', marginBottom: 16, padding: 14 }}>
          <p className="small" style={{ color: 'var(--red)', margin: '0 0 10px' }}>{onlineError}</p>
          <Button size="sm" variant="tinted" icon="reset" onClick={() => refreshOnline(true)}>Tentar novamente</Button>
        </div>
      )}

      {isAdmin && isOnlineGuild && showLeaderPanel && (
        <div className="card" style={{ background: 'rgba(255, 215, 0, 0.1)', border: '1px solid rgba(255, 215, 0, 0.3)', marginBottom: 24, padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <div style={{ background: 'rgba(255, 215, 0, 0.2)', padding: 10, borderRadius: '50%', color: '#ffd700' }}><Icon name="trophy" style={{ fontSize: 20 }} /></div>
            <div>
              <h2 style={{ fontSize: 16, marginBottom: 2, color: '#ffd700' }}>Painel do Líder</h2>
              <p className="small muted" style={{ margin: 0 }}>Compartilhe o código de convite para os amigos entrarem.</p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, background: 'rgba(0,0,0,0.25)', borderRadius: 10, padding: '10px 12px', marginBottom: 12 }}>
            <span className="small muted">Código</span>
            <span style={{ fontFamily: 'monospace', fontSize: 22, fontWeight: 800, letterSpacing: 2, color: '#ffd700' }}>{guildData.code || '------'}</span>
          </div>
          <Button variant="tinted" icon="share" onClick={shareOnlineInvite} style={{ width: '100%', color: '#ffd700', background: 'rgba(255, 215, 0, 0.15)' }}>Compartilhar Convite</Button>
        </div>
      )}

      {isAdmin && !isOnlineGuild && showLeaderPanel && (
        <div className="card" style={{ background: 'rgba(255, 215, 0, 0.1)', border: '1px solid rgba(255, 215, 0, 0.3)', marginBottom: 24, padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <div style={{ background: 'rgba(255, 215, 0, 0.2)', padding: 10, borderRadius: '50%', color: '#ffd700' }}><Icon name="trophy" style={{ fontSize: 20 }} /></div>
            <div>
              <h2 style={{ fontSize: 16, marginBottom: 2, color: '#ffd700' }}>Painel do Líder</h2>
              <p className="small muted" style={{ margin: 0 }}>Envie o código mestre para atualizar a guilda toda.</p>
            </div>
          </div>
          <Button variant="tinted" icon="share" onClick={shareMasterCode} style={{ width: '100%', color: '#ffd700', background: 'rgba(255, 215, 0, 0.15)' }}>Compartilhar Código Mestre</Button>
          {online && (
            <Button variant="primary" icon="cloud" onClick={migrateToCloud} disabled={busy} style={{ width: '100%', marginTop: 10 }}>
              {busy ? 'Conectando...' : 'Conectar à Nuvem'}
            </Button>
          )}
        </div>
      )}

      {!isAdmin && !isOnlineGuild && online && (
        <div className="card" style={{ marginBottom: 24, padding: 14 }}>
          <p className="small muted" style={{ margin: 0 }}>Esta guilda está no modo offline. Peça ao líder para conectar à nuvem ou entre em uma guilda online pela tela inicial.</p>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginBottom: 24 }}>
        <div className="card" style={{ flex: 1, padding: 16, margin: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', background: 'var(--surface-2)', border: '1px solid var(--acc)' }}>
          <span className="small muted" style={{ marginBottom: 4 }}>Levantado na Semana</span>
          <span style={{ fontSize: 20, fontWeight: 800, color: 'var(--acc)' }}>{fmtNum(myStats.volSemana)} kg</span>
        </div>
        <div className="card" style={{ flex: 1, padding: 16, margin: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', background: 'var(--surface)', border: '1px solid var(--sep)' }}>
          <span className="small muted" style={{ marginBottom: 4 }}>Levantado no Total</span>
          <span style={{ fontSize: 20, fontWeight: 800, color: 'var(--label)' }}>{fmtNum(myStats.volTotal)} kg</span>
        </div>
      </div>

      <div className="seg" style={{ marginBottom: 24, overflowX: 'auto', whiteSpace: 'nowrap' }}>
        <button className={activeTab === 'dias' ? 'on' : ''} onClick={() => setActiveTab('dias')}>Dias</button>
        <button className={activeTab === 'volSemana' ? 'on' : ''} onClick={() => setActiveTab('volSemana')}>Vol. Semana</button>
        <button className={activeTab === 'volTotal' ? 'on' : ''} onClick={() => setActiveTab('volTotal')}>Vol. Total</button>
        <button className={activeTab === 'streak' ? 'on' : ''} onClick={() => setActiveTab('streak')}>Streak</button>
        <button className={activeTab === 'metaPct' ? 'on' : ''} onClick={() => setActiveTab('metaPct')}>Meta de Peso</button>
      </div>

      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'flex-end', gap: 8, marginBottom: 40, marginTop: 20, minHeight: 200 }}>
        {podiumOrder.map((m) => {
          const pos = sortedMembers.indexOf(m) + 1
          const style = podiumColors[pos]
          const isMe = m.id === playerId
          return (
            <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '32%', maxWidth: '120px' }}>
              <ProfileAvatar
                src={m.avatar}
                name={getInitial(m.name)}
                size={48}
                style={{
                  background: isMe ? 'var(--acc)' : 'var(--surface-3)',
                  color: isMe ? '#000' : 'var(--label)',
                  fontWeight: 'bold',
                  fontSize: 20,
                  border: `2px solid ${style.border}`,
                  marginBottom: 8,
                  boxShadow: isMe ? '0 0 16px var(--acc)' : 'none',
                }}
              />
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--label)', textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', width: '100%' }}>{m.name.split(' ')[0]}</div>
              <div style={{ width: '100%', height: podiumHeights[pos], background: style.bg, borderTop: `3px solid ${style.border}`, borderTopLeftRadius: 10, borderTopRightRadius: 10, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <div style={{ fontSize: 26, fontWeight: 900, color: style.text, lineHeight: 1 }}>{pos}º</div>
                <div style={{ fontSize: 12, fontWeight: 700, background: 'rgba(0,0,0,0.5)', color: '#fff', padding: '4px 10px', borderRadius: 20, whiteSpace: 'nowrap' }}>{formatStat(m)}</div>
              </div>
            </div>
          )
        })}
      </div>

      {rest.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 30 }}>
          {rest.map((m) => {
            const pos = sortedMembers.indexOf(m) + 1
            const isMe = m.id === playerId
            return (
              <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14, borderRadius: 'var(--r-card)', background: 'var(--surface)', border: isMe ? '2px solid var(--acc)' : '1px solid var(--sep)' }}>
                <div style={{ fontSize: 16, fontWeight: 800, width: 25, color: 'var(--label-2)' }}>{pos}º</div>
                <ProfileAvatar
                  src={m.avatar}
                  name={getInitial(m.name)}
                  size={32}
                  style={{
                    background: isMe ? 'var(--acc)' : 'var(--surface-3)',
                    color: isMe ? '#000' : 'var(--label)',
                    fontWeight: 'bold',
                    fontSize: 14,
                  }}
                />
                <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontWeight: 600, fontSize: 15, color: 'var(--label)' }}>{m.name} {isMe && <span style={{ color: 'var(--acc)', fontSize: 11 }}>(Você)</span>}</div></div>
                <div style={{ fontWeight: 600, color: 'var(--label-2)', fontSize: 14 }}>{formatStat(m)}</div>
              </div>
            )
          })}
        </div>
      )}

      <div className="card" style={{ background: 'var(--surface)', border: '1px dashed var(--sep)', display: 'flex', flexDirection: 'column', padding: 24, gap: 20 }}>

        {!isOnlineGuild && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <div style={{ background: 'var(--acc-soft)', padding: 10, borderRadius: '50%', color: 'var(--acc)' }}><Icon name="share" style={{ fontSize: 20 }} /></div>
            <div>
              <h2 style={{ fontSize: 16, marginBottom: 2 }}>Meus Dados</h2>
              <p className="small muted" style={{ margin: 0 }}>Envie para o líder juntar com o resto da guilda.</p>
            </div>
          </div>
          <Button variant="primary" icon="share" onClick={shareProfile} style={{ width: '100%' }}>Compartilhar Meu Código</Button>
        </div>
        )}

        {!isOnlineGuild && <div style={{ height: 1, background: 'var(--sep)' }}></div>}

        {!isOnlineGuild && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <div style={{ background: 'var(--surface-2)', padding: 10, borderRadius: '50%', color: 'var(--label)' }}><Icon name="reset" style={{ fontSize: 20 }} /></div>
            <div>
              <h2 style={{ fontSize: 16, marginBottom: 2 }}>{isAdmin ? 'Coletar Códigos' : 'Receber Atualização'}</h2>
              <p className="small muted" style={{ margin: 0 }}>{isAdmin ? 'Cole os códigos dos amigos aqui.' : 'Cole o Código Mestre do líder.'}</p>
            </div>
          </div>

          {!showSync ? (
            <Button variant="tinted" icon="download" onClick={() => setShowSync(true)} style={{ width: '100%' }}>Colar Código</Button>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input className="field" placeholder="Cole o código aqui..." value={importCode} onChange={e => setImportCode(e.target.value)} style={{ width: '100%' }} {...codeInputProps} />
              <div style={{ display: 'flex', gap: 10 }}>
                <Button variant="ghost" onClick={() => setShowSync(false)} style={{ flex: 1 }}>Cancelar</Button>
                <Button variant="primary" onClick={syncGuild} style={{ flex: 2 }}>Sincronizar</Button>
              </div>
            </div>
          )}
        </div>
        )}

      </div>
    </div>
  )
}