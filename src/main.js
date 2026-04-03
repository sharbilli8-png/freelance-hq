import { supabase } from './supabase.js'

// ─── Constants ────────────────────────────────────────────────
const ACCT_COLORS   = ['#7c5cfc','#22e87a','#ffaa20','#ff5caa','#18e8d0','#4488ff','#ff7744','#aa44ff']
const INACTIVE_DAYS = 3
const MAX_PINS      = 3

const STATUSES = {
  unassigned: { label: 'Unassigned' },
  inprogress: { label: 'In progress' },
  submitted:  { label: 'Submitted'   },
}

const JOB_TYPES = {
  trial:    { label: 'Trial'    },
  revision: { label: 'Revision' },
  ongoing:  { label: 'Ongoing'  },
  inactive: { label: 'Inactive' },
}

// ─── State ────────────────────────────────────────────────────
let jobs = [], clients = [], comms = [], activityLog = []
let clientNotes = [], templates = []
let attendance = []  // { id, member, date, check_in }
let hiddenLogIds = new Set()
let scratchpads  = {}
let accts        = [{ name: 'Hamza', color: '#7c5cfc' }, { name: 'Faraz', color: '#22e87a' }, { name: 'Irfan', color: '#ffaa20' }]
let teamMembers  = []
let inactivityDays   = INACTIVE_DAYS
let selectedAcctColor = ACCT_COLORS[0]
let activeScratchTab  = ''
let teamEditMode      = false
let activeTab = -1, activeStatus = 'all'
let selectedMemberForHistory = null
let isLight = false
let teamSubView = 'list'  // 'list' | 'performance' | 'attendance'
let perfDateStart = '', perfDateEnd = ''
let attDateStart = '', attDateEnd = ''

// ─── Settings Sync ────────────────────────────────────────────
async function loadSettings() {
  const { data } = await supabase.from('settings').select('*')
  if (!data) return
  for (const row of data) {
    if (row.key === 'accounts'        && Array.isArray(row.value)) accts        = row.value
    if (row.key === 'team_members'    && Array.isArray(row.value)) teamMembers  = row.value
    if (row.key === 'scratchpads'     && row.value)                scratchpads  = row.value
    if (row.key === 'inactivity_days' && row.value)                inactivityDays = Number(row.value) || INACTIVE_DAYS
    if (row.key === 'theme')                                        isLight      = row.value === 'light'
  }
  applyTheme()
  activeScratchTab = accts[0]?.name || ''
}
async function saveSetting(key, value) {
  await supabase.from('settings').upsert({ key, value, updated_at: new Date().toISOString() })
}

// ─── Theme ────────────────────────────────────────────────────
function applyTheme() {
  document.body.classList.toggle('light', isLight)
  const track = document.getElementById('themeTrack')
  if (track) track.className = 'toggle-track' + (isLight ? ' on' : '')
}
window.toggleTheme = async function() {
  isLight = !isLight
  applyTheme()
  await saveSetting('theme', isLight ? 'light' : 'dark')
}

// ─── Helpers ──────────────────────────────────────────────────
const todayStr = () => new Date().toISOString().slice(0, 10)
const nowStr   = () => new Date().toISOString()
const initials = n => n.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}` }

function isInactiveType(j) { return j.job_type === 'inactive' }
function isOverdue(j) {
  if (!j.deadline || j.status === 'submitted' || isInactiveType(j)) return false
  return new Date(j.deadline) < new Date()
}
function isUnassigned(j)   { return j.status === 'unassigned' && !isInactiveType(j) }
function isFollowUp(j)     { return !!j.follow_up_needed && !isInactiveType(j) }
function isAutoInactive(j) {
  if (isInactiveType(j) || j.status === 'submitted' || j.pinned) return false
  const ref = j.last_updated_at || j.created_at
  if (!ref) return false
  return Math.floor((new Date() - new Date(ref)) / 86400000) >= inactivityDays
}
function hasFollowUpReminder(j) {
  if (!j.followup_date || isInactiveType(j)) return false
  return j.followup_date <= todayStr()
}

function jobPriority(j) {
  if (j.pinned && !isInactiveType(j)) return -1
  if (isInactiveType(j))              return 10
  if (j.status === 'submitted')       return 5
  if (isOverdue(j) && isUnassigned(j)) return 0
  if (isOverdue(j))                   return 1
  if (isUnassigned(j))                return 2
  if (isFollowUp(j))                  return 3
  if (isAutoInactive(j))              return 3.5
  return 4
}

function formatDeadline(d) {
  if (!d) return '—'
  const dt = new Date(d)
  const dateStr = dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
  const hasTime = d.includes('T') && !d.match(/T00:00(:00)?/)
  return hasTime ? `${dateStr} ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : dateStr
}

function daysLeft(d) {
  if (!d) return ''
  if (new Date(d) < new Date()) {
    const abs = Math.abs(Math.ceil((new Date(d) - new Date()) / 86400000))
    return `<span class="overdue">${abs === 0 ? 'Just passed' : abs + 'd overdue'}</span>`
  }
  const diff = Math.ceil((new Date(d) - new Date()) / 86400000)
  if (diff === 0) return `<span class="due-soon">Due today</span>`
  if (diff <= 2)  return `<span class="due-soon">${diff}d left</span>`
  return `<span class="due-ok">${diff}d left</span>`
}

function timeAgo(ts) {
  if (!ts) return '—'
  const diff = Math.floor((new Date() - new Date(ts)) / 60000)
  if (diff < 1)    return 'just now'
  if (diff < 60)   return `${diff}m ago`
  if (diff < 1440) return `${Math.floor(diff/60)}h ago`
  return `${Math.floor(diff/1440)}d ago`
}

function contactAge(d) {
  if (!d) return '<span class="age-none">—</span>'
  const diff = Math.floor((new Date() - new Date(d)) / 86400000)
  if (diff === 0) return `<span class="age-fresh">Today</span>`
  if (diff <= 3)  return `<span class="age-fresh">${diff}d ago</span>`
  if (diff <= 7)  return `<span class="age-mid">${diff}d ago</span>`
  return `<span class="age-stale">${diff}d ago</span>`
}

function contactStatus(d) {
  if (!d) return '<span style="font-size:11px;color:var(--text3);">—</span>'
  const diff = Math.floor((new Date() - new Date(d)) / 86400000)
  if (diff <= 3) return `<span class="cs-active">Active</span>`
  if (diff <= 7) return `<span class="cs-soon">Follow up soon</span>`
  return `<span class="cs-stale">Needs follow-up</span>`
}

function clientLastContact(name) {
  const matches = comms.filter(c => c.client.toLowerCase() === name.toLowerCase())
  const dates   = matches.map(c => c.last_date).filter(Boolean).sort().reverse()
  return dates[0] || null
}

function getStaleComms() {
  const seen = new Map()
  for (const c of comms) {
    const key = c.client.toLowerCase()
    if (!seen.has(key) || (c.last_date && c.last_date > (seen.get(key).last_date || ''))) seen.set(key, c)
  }
  return [...seen.values()].filter(c => c.last_date && Math.floor((new Date() - new Date(c.last_date)) / 86400000) > INACTIVE_DAYS)
}

function parsePlatforms(raw) {
  if (!raw) return []
  try { const p = JSON.parse(raw); return Array.isArray(p) ? p : [] }
  catch { return raw.split(',').map(s => s.trim()).filter(Boolean) }
}

function toast(msg, type = 'default') {
  const t = document.getElementById('toast')
  t.textContent       = msg
  t.style.borderColor = type === 'error' ? 'var(--red)' : 'var(--border2)'
  t.classList.add('show')
  setTimeout(() => t.classList.remove('show'), 2400)
}

function showLoading(id, cols) {
  const el = document.getElementById(id)
  if (el) el.innerHTML = `<tr><td colspan="${cols}"><div class="loading"><div class="spinner"></div> Loading...</div></td></tr>`
}

function statusOptions(cur) {
  return Object.entries(STATUSES).map(([v,s]) => `<option value="${v}" ${cur===v?'selected':''}>${s.label}</option>`).join('')
}
function jobTypeOptions(cur) {
  return `<option value="">— type —</option>` +
    Object.entries(JOB_TYPES).map(([v,s]) => `<option value="${v}" ${cur===v?'selected':''}>${s.label}</option>`).join('')
}
function acctOptions(cur) {
  return accts.map((a,i) => `<option value="${i}" ${cur===i?'selected':''}>${a.name}</option>`).join('')
}
function teamOptions(cur) {
  return `<option value="">— unassigned —</option>` +
    teamMembers.map(m => `<option value="${m}" ${cur===m?'selected':''}>${m}</option>`).join('')
}

// ─── Activity Log ─────────────────────────────────────────────
async function logActivity(jobId, action) {
  const { data } = await supabase.from('activity_log').insert({ job_id: jobId, actor: 'Team', action }).select().single()
  if (data) activityLog.unshift(data)
}

// ─── View Switching ───────────────────────────────────────────
window.showView = function(v) {
  document.querySelectorAll('.view').forEach(el => el.classList.remove('active'))
  document.getElementById('view-' + v)?.classList.add('active')
  document.querySelectorAll('.nav-item[data-view]').forEach(el => {
    el.classList.toggle('active', el.dataset.view === v)
  })
  closeSidebar()
  if (v === 'today')  renderToday()
  if (v === 'log')    renderLog()
  if (v === 'team')   renderTeam()
}

window.toggleSidebar = function() {
  document.getElementById('sidebar').classList.toggle('open')
  document.getElementById('sidebarOverlay').classList.toggle('open')
}
function closeSidebar() {
  document.getElementById('sidebar')?.classList.remove('open')
  document.getElementById('sidebarOverlay')?.classList.remove('open')
}

window.toggleMenu = function(e, id) {
  e.stopPropagation()
  document.querySelectorAll('.action-menu.open').forEach(m => { if (m.id !== id) m.classList.remove('open') })
  document.getElementById(id)?.classList.toggle('open')
}
document.addEventListener('click', () => {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
})

// ─── TODAY OVERVIEW ───────────────────────────────────────────
function renderToday() {
  for (const j of jobs) {
    if (isAutoInactive(j) && !j.follow_up_needed && !isInactiveType(j) && j.status !== 'submitted') {
      supabase.from('jobs').update({ follow_up_needed: true, last_updated_at: nowStr() }).eq('id', j.id)
      j.follow_up_needed = true
    }
  }

  const active     = jobs.filter(j => !isInactiveType(j) && j.status !== 'submitted')
  const overdue    = active.filter(isOverdue)
  const unassigned = active.filter(isUnassigned)
  const followUp   = active.filter(isFollowUp)
  const reminders  = active.filter(hasFollowUpReminder)
  const staleComms = getStaleComms()
  const onTrack    = active.filter(j => !isOverdue(j) && !isUnassigned(j) && !isFollowUp(j) && !hasFollowUpReminder(j))
  const dueToday   = active.filter(j => j.deadline && j.deadline.startsWith(todayStr()))
  const totalFU    = followUp.length + staleComms.length

  document.getElementById('today-stats').innerHTML = `
    <div class="today-stat stat-red">
      <div class="today-stat-label">Overdue</div>
      <div class="today-stat-value">${overdue.length}</div>
      <div class="today-stat-sub">past deadline</div>
    </div>
    <div class="today-stat stat-yellow">
      <div class="today-stat-label">Unassigned</div>
      <div class="today-stat-value">${unassigned.length}</div>
      <div class="today-stat-sub">need assignment</div>
    </div>
    <div class="today-stat stat-orange">
      <div class="today-stat-label">Follow-up needed</div>
      <div class="today-stat-value">${totalFU}</div>
      <div class="today-stat-sub">${staleComms.length} contact${staleComms.length!==1?'s':''} overdue</div>
    </div>
    <div class="today-stat stat-green">
      <div class="today-stat-label">On track</div>
      <div class="today-stat-value">${onTrack.length}</div>
      <div class="today-stat-sub">${dueToday.length} due today</div>
    </div>
  `

  let html = ''

  if (overdue.length) html += buildAlertSection('🔴 Overdue', 'red', overdue,
    j => `${STATUSES[j.status]?.label||j.status} · ${accts[j.acct]?.name||''}${j.assigned?' · '+j.assigned:''}`,
    j => j.deadline ? formatDeadline(j.deadline) : ''
  )

  const unassOnly = unassigned.filter(j => !isOverdue(j))
  if (unassOnly.length) html += buildAlertSection('🟡 Unassigned', 'yellow', unassOnly,
    j => `${JOB_TYPES[j.job_type]?.label||'No type'} · ${accts[j.acct]?.name||''}`,
    j => j.deadline ? formatDeadline(j.deadline) : ''
  )

  const fuOnly = followUp.filter(j => !isOverdue(j) && !isUnassigned(j))
  if (fuOnly.length) html += buildAlertSection('🟠 Follow-up needed — jobs', 'orange', fuOnly,
    j => `${STATUSES[j.status]?.label||j.status} · ${accts[j.acct]?.name||''}${j.assigned?' · '+j.assigned:''}`,
    () => ''
  )

  const remindersOnly = reminders.filter(j => !isFollowUp(j) && !isOverdue(j) && !isUnassigned(j))
  if (remindersOnly.length) html += buildAlertSection('🔵 Follow-up reminders due', 'blue', remindersOnly,
    j => `${STATUSES[j.status]?.label||j.status} · ${accts[j.acct]?.name||''}${j.assigned?' · '+j.assigned:''}`,
    j => `Reminder: ${j.followup_date}`
  )

  if (staleComms.length) {
    html += `<div class="attention-section">
      <div class="section-header"><span class="section-heading">🟠 Follow-up needed — contacts</span><span class="section-count">${staleComms.length}</span></div>`
    for (const c of staleComms) {
      html += `<div class="alert-row alert-orange" onclick="showView('comms')">
        <div style="flex:1;min-width:0;">
          <div class="alert-client">${c.client}</div>
          <div class="alert-detail">${c.platform} · last contact ${timeAgo(c.last_date)}</div>
        </div>
      </div>`
    }
    html += `</div>`
  }

  if (!html) html = `<div class="empty" style="padding:40px 16px;">
    <div style="font-size:28px;margin-bottom:10px;">✅</div>
    <div style="font-size:14px;font-weight:600;color:var(--text2);">All clear — nothing needs attention right now.</div>
  </div>`

  document.getElementById('today-alerts').innerHTML = html
  renderTodayActivity()
}

function buildAlertSection(label, level, list, detailFn, metaFn) {
  if (!list.length) return ''
  let html = `<div class="attention-section">
    <div class="section-header"><span class="section-heading">${label}</span><span class="section-count">${list.length}</span></div>`
  for (const j of list) {
    html += `<div class="alert-row alert-${level}" onclick="showView('jobs')">
      <div style="flex:1;min-width:0;">
        <div class="alert-client">${j.client}${j.product?` <span style="font-weight:400;color:var(--text3);font-size:11px;">· ${j.product}</span>`:''}</div>
        <div class="alert-detail">${detailFn(j)}</div>
      </div>
      <span class="alert-meta">${metaFn(j)}</span>
    </div>`
  }
  return html + `</div>`
}

function renderTodayActivity() {
  const visible = activityLog.filter(e => !hiddenLogIds.has(e.id)).slice(0, 10)
  document.getElementById('today-activity').innerHTML = visible.length
    ? visible.map(e => {
        const j = jobs.find(x => x.id === e.job_id)
        return `<div class="activity-entry">
          <div class="activity-dot"></div>
          <div style="flex:1;min-width:0;">
            <span class="activity-actor">${e.actor}</span>
            <span class="activity-action"> ${e.action}</span>
            ${j?`<div class="activity-job">${j.client}${j.product?' · '+j.product:''}</div>`:''}
          </div>
          <div class="activity-time">${timeAgo(e.created_at)}</div>
          <button class="activity-remove" onclick="hideActivity('${e.id}')" title="Hide">×</button>
        </div>`
      }).join('')
    : '<div style="color:var(--text3);font-size:13px;padding:12px 0;">No recent activity.</div>'
}

window.hideActivity = function(id) { hiddenLogIds.add(id); renderTodayActivity(); renderLog() }

// ─── Sidebar ──────────────────────────────────────────────────
function renderSidebar() {
  const footer = document.getElementById('sidebar-footer')
  if (!footer) return
  footer.innerHTML = accts.map((a, i) => {
    const open = jobs.filter(j => j.acct === i && j.status !== 'submitted' && !isInactiveType(j)).length
    return `<div class="sb-acct">
      <span class="sb-dot" style="background:${a.color};box-shadow:0 0 6px ${a.color}"></span>
      <span>${a.name} · ${open} open</span>
    </div>`
  }).join('')
  const overdueCount = jobs.filter(j => !isInactiveType(j) && isOverdue(j)).length
  const unassCount   = jobs.filter(j => isUnassigned(j)).length
  const alertCount   = overdueCount + unassCount
  const badge        = document.getElementById('today-badge')
  if (badge) {
    badge.textContent   = alertCount
    badge.style.display = alertCount ? 'inline-block' : 'none'
    badge.className     = 'nav-badge ' + (overdueCount ? 'nav-badge-red' : 'nav-badge-yellow')
  }
}

function renderMetrics() {
  const total  = jobs.length
  const active = jobs.filter(j => j.status !== 'submitted' && !isInactiveType(j)).length
  const done   = jobs.filter(j => j.status === 'submitted').length
  document.getElementById('metrics').innerHTML = `
    <div class="metric-card"><div class="metric-label">Total jobs</div><div class="metric-value">${total}</div></div>
    <div class="metric-card"><div class="metric-label">Active</div><div class="metric-value">${active}</div></div>
    <div class="metric-card"><div class="metric-label">Submitted</div><div class="metric-value">${done}</div></div>
  `
}

function renderAccounts() {
  document.getElementById('acctGrid').innerHTML = accts.map((a, i) => {
    const aj   = jobs.filter(j => j.acct === i)
    const open = aj.filter(j => j.status !== 'submitted' && !isInactiveType(j)).length
    return `<div class="acct-card">
      <div class="acct-bar" style="background:${a.color}"></div>
      <div class="acct-glow" style="background:${a.color}"></div>
      <div class="acct-name"><span class="acct-dot" style="background:${a.color};box-shadow:0 0 6px ${a.color}"></span>${a.name}</div>
      <div class="acct-stat">${aj.length} total</div>
      <div class="acct-open" style="color:${a.color}">${open}</div>
      <div class="acct-stat">active</div>
    </div>`
  }).join('')
}

// ─── TEAM VIEW ────────────────────────────────────────────────
function memberHasJob(name) {
  return jobs.some(j => j.assigned === name && j.status !== 'submitted' && !isInactiveType(j))
}

function renderTeam() {
  if (!teamMembers.length) {
    document.getElementById('teamContent').innerHTML = `<div class="empty">No team members yet. Add them in Settings.</div>`
    return
  }
  renderTeamSubNav()
  if (teamSubView === 'list') renderTeamList()
  else if (teamSubView === 'performance') renderTeamPerformance()
  else if (teamSubView === 'attendance') renderTeamAttendance()
}

function renderTeamSubNav() {
  const nav = document.getElementById('teamSubNav')
  if (!nav) return
  nav.innerHTML = `
    <button class="team-subnav-btn ${teamSubView==='list'?'active':''}" onclick="setTeamSubView('list')">👥 Members</button>
    <button class="team-subnav-btn ${teamSubView==='performance'?'active':''}" onclick="setTeamSubView('performance')">📊 Performance</button>
    <button class="team-subnav-btn ${teamSubView==='attendance'?'active':''}" onclick="setTeamSubView('attendance')">🗓 Attendance</button>
  `
}

window.setTeamSubView = function(v) {
  teamSubView = v
  renderTeam()
}

function renderTeamList() {
  const container = document.getElementById('teamContent')
  container.innerHTML = `<div class="team-list">` +
    teamMembers.map(m => {
      const hasJob = memberHasJob(m)
      const allJobs = jobs.filter(j => j.assigned === m)
      const activeCount = allJobs.filter(j => j.status !== 'submitted' && !isInactiveType(j)).length
      return `<div class="team-list-item ${hasJob?'has-job':'no-job'}" onclick="toggleMemberExpand('${m}')">
        <div class="tli-left">
          <div class="tli-avatar">${initials(m)}</div>
          <div>
            <div class="tli-name">${m}</div>
            <div class="tli-status">${hasJob?`<span class="tli-badge tli-active">${activeCount} active job${activeCount!==1?'s':''}</span>`:'<span class="tli-badge tli-free">Available</span>'}</div>
          </div>
        </div>
        <div class="tli-right">
          <span class="tli-total">${allJobs.length} total jobs</span>
          <span class="tli-chevron" id="chev-${m}">▶</span>
        </div>
      </div>
      <div class="tli-expand" id="expand-${m}" style="display:none;">
        <div class="tli-expand-inner">
          <div style="font-size:12px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:0.07em;margin-bottom:10px;">Job History</div>
          ${renderMemberJobHistory(m)}
        </div>
      </div>`
    }).join('') +
  `</div>`
}

function renderMemberJobHistory(name) {
  const memberJobs = jobs.filter(j => j.assigned === name).sort((a,b) => new Date(b.created_at)-new Date(a.created_at))
  if (!memberJobs.length) return `<div style="color:var(--text3);font-size:13px;">No jobs assigned yet.</div>`
  return `<table style="width:100%;border-collapse:collapse;">
    <thead><tr>
      <th style="text-align:left;font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;padding:5px 10px;border-bottom:1px solid var(--border);">Client</th>
      <th style="text-align:left;font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;padding:5px 10px;border-bottom:1px solid var(--border);">Account</th>
      <th style="text-align:left;font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;padding:5px 10px;border-bottom:1px solid var(--border);">Status</th>
      <th style="text-align:left;font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;padding:5px 10px;border-bottom:1px solid var(--border);">Created</th>
    </tr></thead>
    <tbody>
    ${memberJobs.map(j => {
      const a = accts[j.acct] || accts[0]
      return `<tr>
        <td style="padding:7px 10px;font-size:12px;border-bottom:1px solid var(--border);"><span style="font-weight:600;">${j.client}</span>${j.product?`<div style="font-size:11px;color:var(--text3);">${j.product}</div>`:''}</td>
        <td style="padding:7px 10px;font-size:12px;border-bottom:1px solid var(--border);"><span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:6px;height:6px;border-radius:50%;background:${a.color};"></span>${a.name}</span></td>
        <td style="padding:7px 10px;font-size:12px;border-bottom:1px solid var(--border);">${STATUSES[j.status]?.label||j.status}</td>
        <td style="padding:7px 10px;font-size:12px;border-bottom:1px solid var(--border);color:var(--text3);">${j.created_at?timeAgo(j.created_at):'—'}</td>
      </tr>`
    }).join('')}
    </tbody>
  </table>`
}

window.toggleMemberExpand = function(name) {
  const expand = document.getElementById('expand-'+name)
  const chev   = document.getElementById('chev-'+name)
  if (!expand) return
  const open = expand.style.display === 'block'
  document.querySelectorAll('.tli-expand').forEach(el => { el.style.display='none' })
  document.querySelectorAll('.tli-chevron').forEach(el => { el.textContent='▶' })
  if (!open) { expand.style.display='block'; if(chev) chev.textContent='▼' }
}

function getFilteredRange(start, end) {
  const s = start ? new Date(start) : null
  const e = end   ? new Date(end + 'T23:59:59') : null
  return { s, e }
}

function renderTeamPerformance() {
  const { s, e } = getFilteredRange(perfDateStart, perfDateEnd)
  const container = document.getElementById('teamContent')

  const rows = teamMembers.map(m => {
    let mJobs = jobs.filter(j => j.assigned === m)
    if (s || e) {
      mJobs = mJobs.filter(j => {
        const d = new Date(j.created_at)
        return (!s || d >= s) && (!e || d <= e)
      })
    }
    const activeJobs   = mJobs.filter(j => j.status !== 'submitted' && !isInactiveType(j))
    const submitted    = mJobs.filter(j => j.status === 'submitted')
    const overdue      = activeJobs.filter(isOverdue)
    const hasJob       = memberHasJob(m)
    return { m, mJobs, activeJobs, submitted, overdue, hasJob }
  })

  container.innerHTML = `
    <div class="perf-header">
      <div>
        <div style="font-size:13px;font-weight:700;color:var(--text2);">Performance Overview</div>
        <div style="font-size:12px;color:var(--text3);">Filter by date range to see stats for a specific period</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <label style="font-size:12px;color:var(--text2);">From</label>
        <input type="date" style="max-width:150px;" value="${perfDateStart}" onchange="setPerfStart(this.value)" />
        <label style="font-size:12px;color:var(--text2);">To</label>
        <input type="date" style="max-width:150px;" value="${perfDateEnd}" onchange="setPerfEnd(this.value)" />
        <button class="btn btn-ghost" style="font-size:12px;padding:5px 10px;" onclick="clearPerfDates()">Clear</button>
        <button class="btn btn-primary" style="font-size:12px;padding:5px 10px;" onclick="downloadPerfCSV()">⬇ CSV</button>
      </div>
    </div>
    <div class="perf-table-wrap">
    <table style="width:100%;border-collapse:collapse;">
      <thead><tr>
        <th style="text-align:left;font-size:11px;color:var(--text3);text-transform:uppercase;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--bg3);">Member</th>
        <th style="text-align:center;font-size:11px;color:var(--text3);text-transform:uppercase;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--bg3);">Total Jobs</th>
        <th style="text-align:center;font-size:11px;color:var(--text3);text-transform:uppercase;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--bg3);">Active</th>
        <th style="text-align:center;font-size:11px;color:var(--text3);text-transform:uppercase;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--bg3);">Submitted</th>
        <th style="text-align:center;font-size:11px;color:var(--text3);text-transform:uppercase;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--bg3);">Overdue</th>
        <th style="text-align:left;font-size:11px;color:var(--text3);text-transform:uppercase;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--bg3);">Status</th>
      </tr></thead>
      <tbody>
      ${rows.map(r => `
        <tr>
          <td style="padding:10px 14px;border-bottom:1px solid var(--border);">
            <div style="display:flex;align-items:center;gap:10px;">
              <div style="width:30px;height:30px;border-radius:50%;background:var(--purple-bg);color:#a090f8;border:1px solid var(--purple-border);display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${initials(r.m)}</div>
              <span style="font-weight:600;font-size:13px;">${r.m}</span>
            </div>
          </td>
          <td style="padding:10px 14px;border-bottom:1px solid var(--border);text-align:center;font-weight:700;">${r.mJobs.length}</td>
          <td style="padding:10px 14px;border-bottom:1px solid var(--border);text-align:center;color:var(--blue);">${r.activeJobs.length}</td>
          <td style="padding:10px 14px;border-bottom:1px solid var(--border);text-align:center;color:var(--green);">${r.submitted.length}</td>
          <td style="padding:10px 14px;border-bottom:1px solid var(--border);text-align:center;${r.overdue.length?'color:var(--red);font-weight:700;':''}">${r.overdue.length||'—'}</td>
          <td style="padding:10px 14px;border-bottom:1px solid var(--border);">${r.hasJob?'<span class="tli-badge tli-active">Has active job</span>':'<span class="tli-badge tli-free">Available</span>'}</td>
        </tr>`).join('')}
      </tbody>
    </table>
    </div>
  `
}

window.setPerfStart = v => { perfDateStart = v; renderTeam() }
window.setPerfEnd   = v => { perfDateEnd   = v; renderTeam() }
window.clearPerfDates = () => { perfDateStart = ''; perfDateEnd = ''; renderTeam() }

window.downloadPerfCSV = function() {
  const { s, e } = getFilteredRange(perfDateStart, perfDateEnd)
  const rows = teamMembers.map(m => {
    let mJobs = jobs.filter(j => j.assigned === m)
    if (s || e) mJobs = mJobs.filter(j => { const d=new Date(j.created_at); return (!s||d>=s)&&(!e||d<=e) })
    const activeJobs  = mJobs.filter(j => j.status !== 'submitted' && !isInactiveType(j))
    const submitted   = mJobs.filter(j => j.status === 'submitted')
    const overdue     = activeJobs.filter(isOverdue)
    return [m, mJobs.length, activeJobs.length, submitted.length, overdue.length]
  })
  const header = ['Member','Total Jobs','Active','Submitted','Overdue']
  const csv = [header, ...rows].map(r => r.join(',')).join('\n')
  downloadCSV(csv, `performance${perfDateStart?'_'+perfDateStart:''}${perfDateEnd?'_to_'+perfDateEnd:''}.csv`)
}

// ─── ATTENDANCE ───────────────────────────────────────────────
async function loadAttendance() {
  try {
    const { data } = await supabase.from('attendance').select('*').order('date', { ascending: false })
    attendance = data || []
  } catch(e) { attendance = [] }
}

function renderTeamAttendance() {
  const { s, e } = getFilteredRange(attDateStart, attDateEnd)
  const container = document.getElementById('teamContent')

  let filtered = [...attendance]
  if (s || e) filtered = filtered.filter(a => { const d=new Date(a.date); return (!s||d>=s)&&(!e||d<=e) })
  filtered.sort((a,b) => b.date.localeCompare(a.date) || a.member.localeCompare(b.member))

  // Group by date
  const byDate = {}
  for (const rec of filtered) {
    if (!byDate[rec.date]) byDate[rec.date] = []
    byDate[rec.date].push(rec)
  }
  const sortedDates = Object.keys(byDate).sort().reverse()

  // Stats by member
  const memberStats = {}
  for (const m of teamMembers) {
    const recs = filtered.filter(r => r.member === m)
    memberStats[m] = { days: recs.length }
  }

  container.innerHTML = `
    <div class="perf-header">
      <div>
        <div style="font-size:13px;font-weight:700;color:var(--text2);">Attendance Log</div>
        <div style="font-size:12px;color:var(--text3);">Mark check-ins per member per day</div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <label style="font-size:12px;color:var(--text2);">From</label>
        <input type="date" style="max-width:150px;" value="${attDateStart}" onchange="setAttStart(this.value)" />
        <label style="font-size:12px;color:var(--text2);">To</label>
        <input type="date" style="max-width:150px;" value="${attDateEnd}" onchange="setAttEnd(this.value)" />
        <button class="btn btn-ghost" style="font-size:12px;padding:5px 10px;" onclick="clearAttDates()">Clear</button>
        <button class="btn btn-primary" style="font-size:12px;padding:5px 10px;" onclick="downloadAttCSV()">⬇ CSV</button>
      </div>
    </div>

    <div class="card" style="padding:18px;margin-bottom:16px;">
      <div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:0.07em;margin-bottom:12px;">Mark Attendance</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <select id="att-member" style="max-width:200px;">
          <option value="">— select member —</option>
          ${teamMembers.map(m=>`<option value="${m}">${m}</option>`).join('')}
        </select>
        <input type="date" id="att-date" value="${todayStr()}" style="max-width:170px;" />
        <input type="time" id="att-time" value="${new Date().toTimeString().slice(0,5)}" style="max-width:130px;" />
        <button class="btn btn-primary" onclick="markAttendance()">Mark Check-in</button>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;margin-bottom:16px;">
      ${teamMembers.map(m => {
        const stat = memberStats[m]
        return `<div style="background:var(--bg2);border:1px solid var(--border);border-radius:var(--radius);padding:12px 14px;">
          <div style="font-size:12px;font-weight:700;margin-bottom:4px;">${m}</div>
          <div style="font-size:22px;font-weight:700;color:var(--accent);">${stat.days}</div>
          <div style="font-size:11px;color:var(--text3);">days present${attDateStart||attDateEnd?' (filtered)':''}</div>
        </div>`
      }).join('')}
    </div>

    ${sortedDates.length ? sortedDates.map(date => {
      const recs = byDate[date]
      return `<div class="card" style="margin-bottom:10px;overflow:hidden;">
        <div style="padding:10px 16px;background:var(--bg3);border-bottom:1px solid var(--border);font-size:12px;font-weight:700;color:var(--text2);">
          ${new Date(date+'T12:00').toLocaleDateString('en-GB',{weekday:'long',day:'2-digit',month:'short',year:'numeric'})}
        </div>
        ${recs.map(r => `<div style="display:flex;align-items:center;gap:12px;padding:9px 16px;border-bottom:1px solid var(--border);">
          <div style="width:28px;height:28px;border-radius:50%;background:var(--purple-bg);color:#a090f8;border:1px solid var(--purple-border);display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;">${initials(r.member)}</div>
          <span style="flex:1;font-size:13px;font-weight:600;">${r.member}</span>
          <span style="font-size:12px;color:var(--green);font-weight:600;">✓ ${r.check_in||'—'}</span>
          <button onclick="deleteAttendance('${r.id}')" style="background:none;border:none;color:var(--text3);cursor:pointer;font-size:14px;opacity:0.5;padding:0 4px;" title="Remove">×</button>
        </div>`).join('')}
      </div>`
    }).join('') : '<div class="empty">No attendance records for this range.</div>'}
  `
}

window.setAttStart = v => { attDateStart = v; renderTeam() }
window.setAttEnd   = v => { attDateEnd   = v; renderTeam() }
window.clearAttDates = () => { attDateStart=''; attDateEnd=''; renderTeam() }

window.markAttendance = async function() {
  const member   = document.getElementById('att-member')?.value
  const date     = document.getElementById('att-date')?.value
  const checkIn  = document.getElementById('att-time')?.value
  if (!member || !date) { toast('Select member and date', 'error'); return }
  const existing = attendance.find(a => a.member === member && a.date === date)
  if (existing) { toast('Already marked for this date', 'error'); return }
  try {
    const { data, error } = await supabase.from('attendance').insert({ member, date, check_in: checkIn }).select().single()
    if (error) throw error
    attendance.unshift(data)
    toast(`${member} marked present ✓`)
    renderTeam()
  } catch(e) {
    // Fallback: store in local state if table doesn't exist yet
    attendance.unshift({ id: Date.now().toString(), member, date, check_in: checkIn })
    toast(`${member} marked present ✓ (local)`)
    renderTeam()
  }
}

window.deleteAttendance = async function(id) {
  if (!confirm('Remove this attendance record?')) return
  try {
    await supabase.from('attendance').delete().eq('id', id)
  } catch(e) {}
  attendance = attendance.filter(a => a.id !== id)
  renderTeam()
  toast('Record removed')
}

window.downloadAttCSV = function() {
  const { s, e } = getFilteredRange(attDateStart, attDateEnd)
  let filtered = [...attendance]
  if (s || e) filtered = filtered.filter(a => { const d=new Date(a.date); return (!s||d>=s)&&(!e||d<=e) })
  filtered.sort((a,b) => a.date.localeCompare(b.date)||a.member.localeCompare(b.member))
  const header = ['Member','Date','Check-in Time']
  const rows = filtered.map(r => [r.member, r.date, r.check_in||''])
  const csv = [header, ...rows].map(r => r.join(',')).join('\n')
  downloadCSV(csv, `attendance${attDateStart?'_'+attDateStart:''}${attDateEnd?'_to_'+attDateEnd:''}.csv`)
}

function downloadCSV(csv, filename) {
  const blob = new Blob([csv], { type: 'text/csv' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}

// ─── Render Jobs ──────────────────────────────────────────────
function renderTabs() {
  const tabs = [{ label: 'All', val: -1 }, ...accts.map((a,i) => ({ label: a.name, val: i }))]
  document.getElementById('tabBar').innerHTML = tabs.map(t =>
    `<button class="tab ${activeTab===t.val?'active':''}" onclick="setTab(${t.val})">${t.label}</button>`
  ).join('')
}

function renderFilterBar() {
  const used  = [...new Set(jobs.map(j => j.status))]
  const pills = [{ val: 'all', label: 'All' }, ...used.map(s => ({ val: s, label: STATUSES[s]?.label||s }))]
  document.getElementById('filterBar').innerHTML =
    `<span class="filter-label">Filter:</span>` +
    pills.map(p => `<button class="fpill ${activeStatus===p.val?'active':''}" onclick="setFilter('${p.val}')">${p.label}</button>`).join('')
}

function commBadgesForJob(j) {
  if (isInactiveType(j)) return ''
  let b = ''
  if (isFollowUp(j))        b += `<span class="comm-badge cb-followup" onclick="toggleFollowUp('${j.id}')">🟠 Follow-up</span>`
  if (j.waiting_for_reply)  b += `<span class="comm-badge cb-waiting" onclick="toggleWaiting('${j.id}')">🟡 Waiting reply</span>`
  if (isAutoInactive(j))    b += `<span class="comm-badge cb-followup">⚫ Auto-flagged inactive</span>`
  if (hasFollowUpReminder(j)) b += `<span class="comm-badge" style="background:var(--blue-bg);color:var(--blue);border-color:var(--blue-border);">🔵 Reminder due</span>`
  const lc = clientLastContact(j.client)
  if (lc) {
    const diff = Math.floor((new Date() - new Date(lc)) / 86400000)
    if (diff > INACTIVE_DAYS) b += `<span class="comm-badge cb-followup">📞 ${diff}d no contact</span>`
  }
  return b
}

function rowClass(j) {
  if (j.pinned && !isInactiveType(j)) return 'row-pinned'
  if (isInactiveType(j)) return 'row-inactive'
  const p = jobPriority(j)
  if (p <= 1) return 'row-p0'
  if (p === 2) return 'row-p1'
  if (p === 3 || p === 3.5) return 'row-followup'
  return ''
}

function renderJobs() {
  let filtered = activeTab === -1 ? jobs : jobs.filter(j => j.acct === activeTab)
  if (activeStatus !== 'all') filtered = filtered.filter(j => j.status === activeStatus)
  filtered = [...filtered].sort((a, b) => jobPriority(a) - jobPriority(b))

  document.getElementById('resultCount').textContent = filtered.length ? `${filtered.length} job${filtered.length!==1?'s':''}` : ''

  const pinnedCount = jobs.filter(j => j.pinned && !isInactiveType(j)).length

  document.getElementById('jobBody').innerHTML = filtered.length
    ? filtered.map(j => {
        const a = accts[j.acct] || accts[0]
        const typeBadge  = j.job_type ? `<span class="jtype-${j.job_type}">${JOB_TYPES[j.job_type]?.label||j.job_type}</span>` : '<span style="color:var(--text3);font-size:11px;">—</span>'
        const assignCell = isInactiveType(j) ? '<span style="color:var(--text3);font-size:11px;">—</span>'
          : (j.assigned ? `<span class="assignee-tag">${j.assigned}</span>` : `<span class="unassigned-tag">⚠ Unassigned</span>`)
        const isPinnable = !isInactiveType(j) && j.status !== 'submitted'
        return `<tr class="${rowClass(j)}">
          <td>
            <div>
              <div class="client-name">${j.client}</div>
              ${j.product?`<div class="product-sub">${j.product}</div>`:''}
              <div class="job-comms-row">${commBadgesForJob(j)}</div>
            </div>
          </td>
          <td>${typeBadge}</td>
          <td>${assignCell}</td>
          <td><span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;">
            <span style="width:7px;height:7px;border-radius:50%;background:${a.color};box-shadow:0 0 5px ${a.color};flex-shrink:0;"></span>${a.name}</span>
          </td>
          <td>${j.deadline?`<span style="font-size:12px;">${formatDeadline(j.deadline)}</span><br>${isInactiveType(j)?'':daysLeft(j.deadline)}`:'<span style="color:var(--text3)">—</span>'}</td>
          <td><select class="status-select" onchange="updateStatus('${j.id}',this.value)">${statusOptions(j.status)}</select></td>
          <td><span class="note-cell">${j.notes||'<span style="color:var(--text3)">—</span>'}</span></td>
          <td>
            <div class="action-menu-wrap">
              <button class="btn-action" onclick="toggleMenu(event,'jmenu-${j.id}')">•••</button>
              <div class="action-menu" id="jmenu-${j.id}">
                <div class="action-item" onclick="openEditJob('${j.id}')">✏ Edit</div>
                ${isPinnable ? `<div class="action-item" onclick="togglePin('${j.id}')">${j.pinned?'📍 Unpin':'📌 Pin to top'}</div>` : ''}
                <div class="action-item" onclick="openCommTracking('${j.id}')">💬 Comm tracking</div>
                <div class="action-item" onclick="openJobLog('${j.id}')">📋 Activity log</div>
                <div class="action-item action-item-danger" onclick="removeJob('${j.id}')">🗑 Delete</div>
              </div>
            </div>
          </td>
        </tr>`
      }).join('')
    : `<tr><td colspan="8"><div class="empty">No jobs match this filter.</div></td></tr>`
}

window.setTab    = v => { activeTab    = v; renderTabs();      renderJobs() }
window.setFilter = v => { activeStatus = v; renderFilterBar(); renderJobs() }

// ─── Pin (now only via action menu) ──────────────────────────
window.togglePin = async function(id) {
  const j = jobs.find(x => x.id === id); if (!j) return
  const newPinned = !j.pinned
  const pinCount  = jobs.filter(x => x.pinned && !isInactiveType(x)).length
  if (newPinned && pinCount >= MAX_PINS) { toast(`Max ${MAX_PINS} pinned jobs allowed`, 'error'); return }
  await supabase.from('jobs').update({ pinned: newPinned }).eq('id', id)
  jobs = jobs.map(x => x.id === id ? { ...x, pinned: newPinned } : x)
  renderJobs(); toast(newPinned ? '📌 Pinned to top' : 'Unpinned')
}

// ─── Render Clients ───────────────────────────────────────────
function renderClients() {
  document.getElementById('clientBody').innerHTML = clients.length
    ? clients.map(c => {
        const a  = accts[c.acct] || accts[0]
        const lc = clientLastContact(c.name)
        return `<tr>
          <td><div style="display:flex;align-items:center;gap:10px;">
            <div class="avatar">${initials(c.name)}</div><span class="client-name">${c.name}</span>
          </div></td>
          <td><span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;">
            <span style="width:7px;height:7px;border-radius:50%;background:${a.color};flex-shrink:0;"></span>${a.name}</span></td>
          <td style="color:var(--text2);font-size:12px;max-width:180px;">${c.prefs||'—'}</td>
          <td><div style="font-size:12px;color:var(--text2);">${c.last_job||'—'}</div></td>
          <td>
            <div class="action-menu-wrap">
              <button class="btn-action" onclick="toggleMenu(event,'cmenu-${c.id}')">•••</button>
              <div class="action-menu" id="cmenu-${c.id}">
                <div class="action-item" onclick="openEditClient('${c.id}')">✏ Edit</div>
              </div>
            </div>
          </td>
        </tr>`
      }).join('')
    : `<tr><td colspan="5"><div class="empty">Clients are added automatically when you add a job.</div></td></tr>`
}

// ─── Render Comms ─────────────────────────────────────────────
function renderComms() {
  const sorted = [...comms].sort((a,b) => { if(!a.last_date) return 1; if(!b.last_date) return -1; return new Date(a.last_date)-new Date(b.last_date) })
  document.getElementById('commsBody').innerHTML = sorted.length
    ? sorted.map(c => {
        let platforms = parsePlatforms(c.platforms)
        if (!platforms.length && c.platform) platforms = [c.platform]
        const pills = platforms.map(p => `<span class="platform-pill p-${p.replace(/\s/g,'')}">${p}</span>`).join(' ')
        return `<tr>
          <td><div style="display:flex;align-items:center;gap:10px;"><div class="avatar">${initials(c.client)}</div><span class="client-name">${c.client}</span></div></td>
          <td>${pills||'—'}</td>
          <td style="color:var(--text2);font-size:12px;">${c.handle||'—'}</td>
          <td>${contactAge(c.last_date)}</td>
          <td>${contactStatus(c.last_date)}</td>
          <td>
            <div class="action-menu-wrap">
              <button class="btn-action" onclick="toggleMenu(event,'mmenu-${c.id}')">•••</button>
              <div class="action-menu" id="mmenu-${c.id}">
                <div class="action-item" onclick="openEditComm('${c.id}')">✏ Edit</div>
                <div class="action-item" onclick="markToday('${c.id}')">✅ Mark today</div>
              </div>
            </div>
          </td>
        </tr>`
      }).join('')
    : `<tr><td colspan="6"><div class="empty">Contacts are added automatically when you add a job.</div></td></tr>`
}

// ─── Render Log ───────────────────────────────────────────────
function renderLog() {
  const container = document.getElementById('logFeed')
  if (!container) return
  const visible = activityLog.filter(e => !hiddenLogIds.has(e.id))
  if (!visible.length) { container.innerHTML = '<div class="empty">No activity recorded yet.</div>'; return }
  container.innerHTML = visible.map(e => {
    const j = jobs.find(x => x.id === e.job_id)
    return `<div class="activity-entry">
      <div class="activity-dot"></div>
      <div style="flex:1;min-width:0;"><span class="activity-actor">${e.actor}</span><span class="activity-action"> ${e.action}</span>${j?`<div class="activity-job">${j.client}${j.product?' · '+j.product:''}</div>`:''}</div>
      <div class="activity-time">${timeAgo(e.created_at)}</div>
      <button class="activity-remove" onclick="hideActivity('${e.id}')" title="Hide">×</button>
    </div>`
  }).join('')
}

// ─── Render Settings ──────────────────────────────────────────
function renderSettings() {
  const tmContainer = document.getElementById('teamMembersContainer')
  if (tmContainer) {
    if (!teamEditMode) {
      tmContainer.innerHTML = teamMembers.length
        ? `<div class="settings-member-grid">${teamMembers.map(m => `<div class="settings-member-chip">
            <div class="smc-avatar">${initials(m)}</div>
            <span>${m}</span>
          </div>`).join('')}</div>`
        : '<span style="color:var(--text3);font-size:13px;">No team members yet.</span>'
    } else {
      tmContainer.innerHTML = (teamMembers.length
        ? `<div style="margin-bottom:10px;">${teamMembers.map((m, i) =>
            `<div class="member-row">
              <span class="mr-name">${m}</span>
              <button class="btn-icon-round active-btn" onclick="confirmRemoveMember(${i},'${m.replace(/'/g,"\\'")}')">−</button>
            </div>`
          ).join('')}</div>`
        : '<span style="color:var(--text3);font-size:13px;">No team members.</span>') +
        `<div style="display:flex;gap:8px;margin-top:10px;">
          <input type="text" id="newMemberInput" placeholder="Add member name" style="max-width:220px;" onkeydown="if(event.key==='Enter')addMember()" />
          <button class="btn-icon-round" style="width:auto;padding:0 12px;border-radius:var(--radius-sm);font-size:20px;" onclick="addMember()">+</button>
        </div>`
    }
    const editBtn = document.getElementById('teamEditBtn')
    if (editBtn) { editBtn.textContent = teamEditMode ? 'Done' : '✏ Edit team'; editBtn.className = teamEditMode ? 'btn btn-primary' : 'btn btn-ghost' }
  }

  document.getElementById('acctList').innerHTML = accts.map((a, i) =>
    `<div class="acct-manage-row">
      <span style="width:12px;height:12px;border-radius:50%;background:${a.color};box-shadow:0 0 6px ${a.color};flex-shrink:0;display:inline-block;"></span>
      <span style="flex:1;font-weight:600;">${a.name}</span>
      <span style="font-size:12px;color:var(--text3);">${jobs.filter(j=>j.acct===i).length} jobs</span>
      ${accts.length > 1 ? `
        <div class="action-menu-wrap">
          <button class="btn-action" onclick="toggleMenu(event,'amenu-${i}')">•••</button>
          <div class="action-menu" id="amenu-${i}">
            <div class="action-item action-item-danger" onclick="confirmRemoveAcct(${i},'${a.name.replace(/'/g,"\\'")}')">🗑 Remove account</div>
          </div>
        </div>` : ''}
    </div>`
  ).join('')

  const inp = document.getElementById('inactivityDaysInput')
  if (inp) inp.value = inactivityDays
}

window.toggleTeamEdit = function() {
  teamEditMode = !teamEditMode
  renderSettings()
}

// ─── Confirm dialogs ──────────────────────────────────────────
window.confirmRemoveMember = function(i, name) {
  if (!confirm(`Remove team member "${name}"?`)) return
  teamMembers.splice(i, 1)
  saveSetting('team_members', teamMembers)
  renderSettings(); renderJobs(); toast('Team member removed')
}
window.confirmRemoveAcct = function(i, name) {
  const cnt = jobs.filter(j => j.acct === i).length
  if (cnt > 0) {
    const typed = prompt(`Account "${name}" has ${cnt} jobs.\nType the account name to confirm removal:`)
    if (typed !== name) { toast('Name did not match', 'error'); return }
  } else { if (!confirm(`Remove account "${name}"?`)) return }
  accts.splice(i, 1); saveSetting('accounts', accts); renderAll(); toast('Account removed')
}

// ─── Add Job Modal ────────────────────────────────────────────
window.openAddJob = function() {
  document.getElementById('aj-assigned').innerHTML = teamOptions('')
  document.getElementById('aj-acct').innerHTML     = acctOptions(0)
  document.getElementById('aj-status').innerHTML   = statusOptions('unassigned')
  document.getElementById('aj-jobtype').innerHTML  = jobTypeOptions('')
  ;['aj-client','aj-product','aj-notes'].forEach(id => { document.getElementById(id).value = '' })
  document.getElementById('aj-deadline').value     = ''
  document.getElementById('aj-followupdate').value = ''
  renderTemplateChips('aj-templates')
  document.getElementById('addJobModal').style.display = 'flex'
}
window.closeAddJob = function() { document.getElementById('addJobModal').style.display = 'none' }
window.saveAddJob  = async function() {
  const client   = document.getElementById('aj-client').value.trim()
  if (!client) { toast('Please enter a client name', 'error'); return }
  const acctIdx  = parseInt(document.getElementById('aj-acct').value)
  const dlRaw    = document.getElementById('aj-deadline').value
  const assigned = document.getElementById('aj-assigned').value || null
  let   status   = document.getElementById('aj-status').value
  if (assigned && status === 'unassigned') status = 'inprogress'
  if (!assigned && status === 'inprogress') status = 'unassigned'
  const row = {
    client,
    product:         document.getElementById('aj-product').value.trim() || null,
    assigned,
    acct:            acctIdx,
    deadline:        dlRaw ? new Date(dlRaw).toISOString() : null,
    status,
    job_type:        document.getElementById('aj-jobtype').value || null,
    notes:           document.getElementById('aj-notes').value.trim() || null,
    followup_date:   document.getElementById('aj-followupdate').value || null,
    last_updated_at: nowStr(),
  }
  const { data, error } = await supabase.from('jobs').insert(row).select().single()
  if (error) { toast('Error adding job', 'error'); return }
  jobs.push(data)
  await logActivity(data.id, 'job created')

  const existsC = clients.some(c => c.name.toLowerCase() === client.toLowerCase())
  if (!existsC) {
    const { data: cd } = await supabase.from('clients').insert({ name: client, acct: acctIdx, platform: '[]', prefs: null, last_job: row.product||null }).select().single()
    if (cd) clients.push(cd)
  }
  const existsM = comms.some(c => c.client.toLowerCase() === client.toLowerCase())
  if (!existsM) {
    const { data: md } = await supabase.from('comms').insert({ client, platform: 'Upwork', platforms: JSON.stringify(['Upwork']), handle: null, last_date: null }).select().single()
    if (md) comms.push(md)
  }
  closeAddJob(); renderAll(); toast('Job added ✓')
}

// ─── Status + Assigned sync ───────────────────────────────────
window.updateStatus = async function(id, status) {
  const updates = { status, last_updated_at: nowStr() }
  if (status === 'unassigned') updates.assigned = null
  await supabase.from('jobs').update(updates).eq('id', id)
  jobs = jobs.map(j => j.id === id ? { ...j, ...updates } : j)
  renderMetrics(); renderAccounts(); renderFilterBar(); renderJobs(); renderSidebar(); renderToday()
  toast('Status updated ✓')
}

// ─── Comm Tracking ────────────────────────────────────────────
window.toggleWaiting = async function(id) {
  const j = jobs.find(x => x.id === id); if (!j) return
  const val = !j.waiting_for_reply
  await supabase.from('jobs').update({ waiting_for_reply: val, last_updated_at: nowStr() }).eq('id', id)
  jobs = jobs.map(x => x.id === id ? { ...x, waiting_for_reply: val } : x)
  renderJobs(); renderSidebar(); toast(val ? 'Marked: waiting for reply' : 'Cleared')
}
window.toggleFollowUp = async function(id) {
  const j = jobs.find(x => x.id === id); if (!j) return
  const val = !j.follow_up_needed
  await supabase.from('jobs').update({ follow_up_needed: val, last_updated_at: nowStr() }).eq('id', id)
  jobs = jobs.map(x => x.id === id ? { ...x, follow_up_needed: val } : x)
  if (!val) await logActivity(id, 'follow-up completed')
  renderJobs(); renderSidebar(); renderToday(); toast(val ? 'Follow-up flagged' : 'Follow-up cleared')
}
window.openCommTracking = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const j = jobs.find(x => x.id === id); if (!j) return
  document.getElementById('ct-id').value          = id
  document.getElementById('ct-waiting').checked   = !!j.waiting_for_reply
  document.getElementById('ct-followup').checked  = !!j.follow_up_needed
  document.getElementById('ct-lastmsg').value     = j.last_message_at ? j.last_message_at.slice(0,16) : ''
  document.getElementById('ct-followupdate').value = j.followup_date || ''
  document.getElementById('ct-title').textContent = `${j.client}${j.product?' · '+j.product:''}`
  document.getElementById('commTrackModal').style.display = 'flex'
}
window.closeCommTracking = function() { document.getElementById('commTrackModal').style.display = 'none' }
window.saveCommTracking  = async function() {
  const id          = document.getElementById('ct-id').value
  const wasFollowUp = jobs.find(j => j.id === id)?.follow_up_needed
  const updates     = {
    waiting_for_reply: document.getElementById('ct-waiting').checked,
    follow_up_needed:  document.getElementById('ct-followup').checked,
    last_message_at:   document.getElementById('ct-lastmsg').value ? new Date(document.getElementById('ct-lastmsg').value).toISOString() : null,
    followup_date:     document.getElementById('ct-followupdate').value || null,
    last_updated_at:   nowStr(),
  }
  await supabase.from('jobs').update(updates).eq('id', id)
  jobs = jobs.map(j => j.id === id ? { ...j, ...updates } : j)
  if (wasFollowUp && !updates.follow_up_needed) await logActivity(id, 'follow-up completed')
  const j = jobs.find(x => x.id === id)
  if (j && updates.last_message_at) {
    const mc = comms.find(c => c.client.toLowerCase() === j.client.toLowerCase())
    if (mc) {
      const nd = updates.last_message_at.slice(0,10)
      await supabase.from('comms').update({ last_date: nd }).eq('id', mc.id)
      comms = comms.map(c => c.id === mc.id ? { ...c, last_date: nd } : c)
    }
  }
  closeCommTracking(); renderAll(); toast('Communication tracking updated ✓')
}

// ─── Job Log ──────────────────────────────────────────────────
window.openJobLog = async function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const j = jobs.find(x => x.id === id)
  document.getElementById('jlog-title').textContent = j ? `${j.client}${j.product?' · '+j.product:''}` : ''
  const { data } = await supabase.from('activity_log').select('*').eq('job_id', id).order('created_at', { ascending: false })
  document.getElementById('jlog-feed').innerHTML = (data||[]).length
    ? (data||[]).map(e => `<div class="activity-entry"><div class="activity-dot"></div><div style="flex:1;"><span class="activity-actor">${e.actor}</span> <span class="activity-action">${e.action}</span></div><div class="activity-time">${timeAgo(e.created_at)}</div></div>`).join('')
    : '<div style="color:var(--text3);font-size:13px;padding:8px 0;">No activity yet.</div>'
  document.getElementById('jlog-note-id').value = id
  document.getElementById('jobLogModal').style.display = 'flex'
}
window.closeJobLog = function() { document.getElementById('jobLogModal').style.display = 'none' }
window.addJobNote  = async function() {
  const id = document.getElementById('jlog-note-id').value
  const note = document.getElementById('jlog-note-text').value.trim()
  if (!note) return
  await logActivity(id, `note: "${note}"`)
  await supabase.from('jobs').update({ last_updated_at: nowStr() }).eq('id', id)
  jobs = jobs.map(j => j.id === id ? { ...j, last_updated_at: nowStr() } : j)
  document.getElementById('jlog-note-text').value = ''
  openJobLog(id); toast('Note added ✓')
}

// ─── Edit Job ─────────────────────────────────────────────────
window.openEditJob = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const j = jobs.find(x => x.id === id); if (!j) return
  document.getElementById('ej-id').value             = j.id
  document.getElementById('ej-client').value         = j.client || ''
  document.getElementById('ej-product').value        = j.product || ''
  document.getElementById('ej-assigned').innerHTML   = teamOptions(j.assigned || '')
  document.getElementById('ej-acct').innerHTML       = acctOptions(j.acct)
  document.getElementById('ej-deadline').value       = j.deadline ? j.deadline.slice(0,16) : ''
  document.getElementById('ej-status').innerHTML     = statusOptions(j.status)
  document.getElementById('ej-jobtype').innerHTML    = jobTypeOptions(j.job_type || '')
  document.getElementById('ej-notes').value          = j.notes || ''
  document.getElementById('ej-followupdate').value   = j.followup_date || ''
  renderTemplateChips('ej-templates')
  document.getElementById('editJobModal').style.display = 'flex'
}
window.closeEditJob = function() { document.getElementById('editJobModal').style.display = 'none' }
window.saveEditJob  = async function() {
  const id            = document.getElementById('ej-id').value
  const dlRaw         = document.getElementById('ej-deadline').value
  const wasUnassigned = jobs.find(j => j.id === id)?.status === 'unassigned'
  const assigned      = document.getElementById('ej-assigned').value || null
  let   status        = document.getElementById('ej-status').value
  if (assigned && status === 'unassigned') status = 'inprogress'
  if (!assigned && status === 'inprogress') status = 'unassigned'
  const updates = {
    client:          document.getElementById('ej-client').value.trim(),
    product:         document.getElementById('ej-product').value.trim() || null,
    assigned,
    acct:            parseInt(document.getElementById('ej-acct').value),
    deadline:        dlRaw ? new Date(dlRaw).toISOString() : null,
    status,
    job_type:        document.getElementById('ej-jobtype').value || null,
    notes:           document.getElementById('ej-notes').value.trim() || null,
    followup_date:   document.getElementById('ej-followupdate').value || null,
    last_updated_at: nowStr(),
  }
  if (!updates.client) { toast('Client name required', 'error'); return }
  await supabase.from('jobs').update(updates).eq('id', id)
  if (wasUnassigned && assigned) await logActivity(id, `assigned to ${assigned}`)
  jobs = jobs.map(j => j.id === id ? { ...j, ...updates } : j)
  closeEditJob(); renderAll(); toast('Job updated ✓')
}

// ─── Edit Client ──────────────────────────────────────────────
window.openEditClient = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const c = clients.find(x => x.id === id); if (!c) return
  document.getElementById('ec-id').value    = c.id
  document.getElementById('ec-name').value  = c.name || ''
  document.getElementById('ec-acct').innerHTML = acctOptions(c.acct)
  document.getElementById('ec-prefs').value = c.prefs || ''
  document.getElementById('ec-lastjob').value = c.last_job || ''
  document.getElementById('editClientModal').style.display = 'flex'
}
window.closeEditClient = function() { document.getElementById('editClientModal').style.display = 'none' }
window.saveEditClient  = async function() {
  const id = document.getElementById('ec-id').value
  const updates = {
    name:     document.getElementById('ec-name').value.trim(),
    acct:     parseInt(document.getElementById('ec-acct').value),
    prefs:    document.getElementById('ec-prefs').value.trim() || null,
    last_job: document.getElementById('ec-lastjob').value.trim() || null,
  }
  if (!updates.name) { toast('Client name required', 'error'); return }
  await supabase.from('clients').update(updates).eq('id', id)
  clients = clients.map(c => c.id === id ? { ...c, ...updates } : c)
  closeEditClient(); renderClients(); renderJobs(); toast('Client updated ✓')
}

// ─── Edit Comm ────────────────────────────────────────────────
window.openEditComm = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const c = comms.find(x => x.id === id); if (!c) return
  document.getElementById('em-id').value     = c.id
  document.getElementById('em-client').value = c.client || ''
  document.getElementById('em-handle').value = c.handle || ''
  document.getElementById('em-date').value   = c.last_date || ''
  let plats = parsePlatforms(c.platforms)
  if (!plats.length && c.platform) plats = [c.platform]
  renderPlatformMulti('em-platforms', plats)
  document.getElementById('editCommModal').style.display = 'flex'
}
window.closeEditComm = function() { document.getElementById('editCommModal').style.display = 'none' }
window.saveEditComm  = async function() {
  const id        = document.getElementById('em-id').value
  const platforms = getPlatformMultiValues('em-platforms')
  const updates   = {
    client:    document.getElementById('em-client').value.trim(),
    platform:  platforms[0] || 'Upwork',
    platforms: JSON.stringify(platforms),
    handle:    document.getElementById('em-handle').value.trim() || null,
    last_date: document.getElementById('em-date').value || null,
  }
  if (!updates.client) { toast('Client name required', 'error'); return }
  await supabase.from('comms').update(updates).eq('id', id)
  comms = comms.map(c => c.id === id ? { ...c, ...updates } : c)
  closeEditComm(); renderComms(); renderClients(); renderJobs(); renderToday(); toast('Contact updated ✓')
}

// ─── Multi-platform Widget ────────────────────────────────────
function renderPlatformMulti(containerId, values) {
  const el = document.getElementById(containerId); if (!el) return
  el._values = [...values]
  el.innerHTML = values.map((v, i) =>
    `<span class="pm-chip">${v}<button onclick="removePlatformChip('${containerId}',${i})">×</button></span>`
  ).join('') + `<input class="pm-add-input" placeholder="Add platform + Enter" onkeydown="onPlatformInputKey(event,'${containerId}')" />`
}
function getPlatformMultiValues(c) { return document.getElementById(c)?._values || [] }
window.removePlatformChip = function(c, i) { const el = document.getElementById(c); if(!el) return; el._values.splice(i,1); renderPlatformMulti(c, el._values) }
window.onPlatformInputKey = function(e, c) {
  if(e.key!=='Enter'&&e.key!==',') return; e.preventDefault()
  const val = e.target.value.trim(); if(!val) return
  const el = document.getElementById(c)
  if(!el._values.includes(val)){el._values.push(val);renderPlatformMulti(c,el._values)}else e.target.value=''
}

// ─── Templates ────────────────────────────────────────────────
async function loadTemplates() {
  const { data } = await supabase.from('job_templates').select('*').order('created_at')
  templates = data || []
}

function renderTemplateChips(containerId) {
  const el = document.getElementById(containerId)
  if (!el) return
  if (!templates.length) { el.innerHTML = '<span style="color:var(--text3);font-size:12px;">No templates saved yet.</span>'; return }
  el.innerHTML = templates.map(t =>
    `<span class="template-chip" onclick="applyTemplate('${t.id}')">
      ⚡ ${t.name}
      <button class="tc-del" onclick="event.stopPropagation();deleteTemplate('${t.id}')">×</button>
    </span>`
  ).join('')
}

window.applyTemplate = function(id) {
  const t = templates.find(x => x.id === id)
  if (!t) return
  const prefix = document.getElementById('ej-id') ? 'ej' : 'aj'
  if (document.getElementById(`${prefix}-jobtype`)) document.getElementById(`${prefix}-jobtype`).value = t.job_type || ''
  if (document.getElementById(`${prefix}-status`))  document.getElementById(`${prefix}-status`).value  = t.status  || 'unassigned'
  if (document.getElementById(`${prefix}-notes`))   document.getElementById(`${prefix}-notes`).value   = t.notes   || ''
  toast(`Template "${t.name}" applied ✓`)
}

window.saveAsTemplate = async function(prefix) {
  const name = prompt('Template name (e.g. "Instagram Ad"):')
  if (!name?.trim()) return
  const row = {
    name:     name.trim(),
    job_type: document.getElementById(`${prefix}-jobtype`)?.value || null,
    status:   document.getElementById(`${prefix}-status`)?.value  || 'unassigned',
    notes:    document.getElementById(`${prefix}-notes`)?.value   || null,
  }
  const { data } = await supabase.from('job_templates').insert(row).select().single()
  if (data) { templates.push(data); renderTemplateChips('aj-templates'); renderTemplateChips('ej-templates') }
  toast(`Template "${name.trim()}" saved ✓`)
}

window.deleteTemplate = async function(id) {
  if (!confirm('Delete this template?')) return
  await supabase.from('job_templates').delete().eq('id', id)
  templates = templates.filter(t => t.id !== id)
  renderTemplateChips('aj-templates'); renderTemplateChips('ej-templates')
  toast('Template deleted')
}

// ─── Settings ─────────────────────────────────────────────────
window.addMember = async function() {
  const input = document.getElementById('newMemberInput')
  const name  = input?.value?.trim()
  if (!name) return
  if (teamMembers.includes(name)) { toast('Already exists', 'error'); return }
  teamMembers.push(name); input.value = ''
  await saveSetting('team_members', teamMembers)
  renderSettings(); renderJobs(); toast(`${name} added ✓`)
}
window.openAddAcct    = function() { document.getElementById('acctModal').style.display = 'flex'; selectedAcctColor = ACCT_COLORS[accts.length % ACCT_COLORS.length]; renderSwatches() }
window.closeAcctModal = function() { document.getElementById('acctModal').style.display = 'none' }
function renderSwatches() {
  document.getElementById('colorSwatches').innerHTML = ACCT_COLORS.map(c =>
    `<div class="swatch ${c===selectedAcctColor?'selected':''}" style="background:${c};box-shadow:0 0 6px ${c}" onclick="selectColor('${c}')"></div>`
  ).join('')
}
window.selectColor = function(c) { selectedAcctColor = c; renderSwatches() }
window.saveNewAcct = async function() {
  const name = document.getElementById('newAcctName').value.trim()
  if (!name) { toast('Enter a name', 'error'); return }
  accts.push({ name, color: selectedAcctColor })
  document.getElementById('newAcctName').value = ''
  await saveSetting('accounts', accts)
  closeAcctModal(); renderAll(); toast(`"${name}" added ✓`)
}
window.saveInactivityDays = async function() {
  const val = parseInt(document.getElementById('inactivityDaysInput')?.value) || INACTIVE_DAYS
  inactivityDays = Math.max(1, val)
  await saveSetting('inactivity_days', inactivityDays)
  toast(`Inactivity threshold set to ${inactivityDays} days ✓`)
}

// ─── Job Actions ──────────────────────────────────────────────
window.removeJob = async function(id) {
  if (!confirm('Delete this job?\n\nIf this client has no other jobs they will also be removed from Clients and Communications.\n\nCannot be undone.')) return
  const j = jobs.find(x => x.id === id)
  await supabase.from('jobs').delete().eq('id', id)
  jobs = jobs.filter(x => x.id !== id)
  if (j) {
    const still = jobs.some(x => x.client.toLowerCase() === j.client.toLowerCase())
    if (!still) {
      const cm = clients.find(c => c.name.toLowerCase() === j.client.toLowerCase())
      if (cm) { await supabase.from('clients').delete().eq('id', cm.id); clients = clients.filter(c => c.id !== cm.id) }
      const mc = comms.filter(c => c.client.toLowerCase() === j.client.toLowerCase())
      for (const x of mc) await supabase.from('comms').delete().eq('id', x.id)
      comms = comms.filter(c => c.client.toLowerCase() !== j.client.toLowerCase())
    }
  }
  renderAll(); toast('Job deleted')
}

window.markToday = async function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  await supabase.from('comms').update({ last_date: todayStr() }).eq('id', id)
  comms = comms.map(c => c.id === id ? { ...c, last_date: todayStr() } : c)
  renderComms(); renderClients(); renderJobs(); renderToday(); toast('Last contact updated ✓')
}

// ─── Render All ───────────────────────────────────────────────
function renderAll() {
  renderMetrics(); renderAccounts(); renderTabs(); renderFilterBar()
  renderJobs(); renderClients(); renderComms(); renderSidebar(); renderSettings(); renderToday()
}

// ─── Mount ────────────────────────────────────────────────────
function mount() {
  document.getElementById('app').innerHTML = `
<div class="hamburger" onclick="toggleSidebar()">☰</div>
<div class="sidebar-overlay" id="sidebarOverlay" onclick="toggleSidebar()"></div>
<div class="app">
  <aside class="sidebar" id="sidebar">
    <div class="logo">
      <div class="logo-icon">🚀</div>
      <div class="logo-title">Freelance HQ</div>
      <div class="logo-sub">your workspace</div>
    </div>
    <div class="nav-section">Workspace</div>
    <div class="nav-item active" data-view="today" onclick="showView('today')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M8 5v3l2 2"/></svg>
      Today <span class="nav-badge nav-badge-red" id="today-badge" style="display:none;">0</span>
    </div>
    <div class="nav-item" data-view="jobs" onclick="showView('jobs')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 7h6M5 10h4"/></svg>Jobs
    </div>
    <div class="nav-item" data-view="clients" onclick="showView('clients')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="5" r="2.5"/><path d="M2.5 13c0-2.5 2.5-4 5.5-4s5.5 1.5 5.5 4"/></svg>Clients
    </div>
    <div class="nav-item" data-view="comms" onclick="showView('comms')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 3.5A1.5 1.5 0 013.5 2h9A1.5 1.5 0 0114 3.5v6A1.5 1.5 0 0112.5 11H9l-3 3v-3H3.5A1.5 1.5 0 012 9.5v-6z"/></svg>Communications
    </div>
    <div class="nav-item" data-view="team" onclick="showView('team')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="5" cy="5" r="2"/><circle cx="11" cy="5" r="2"/><path d="M1 13c0-2 2-3 4-3s4 1 4 3"/><path d="M11 10c1.5 0 3 .8 3 3"/></svg>Team
    </div>
    <div class="nav-item" data-view="log" onclick="showView('log')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4h10M3 8h10M3 12h6"/></svg>Activity log
    </div>
    <div class="nav-item" data-view="settings" onclick="showView('settings')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="2"/><path d="M8 2v1M8 13v1M2 8h1M13 8h1M3.5 3.5l.7.7M11.8 11.8l.7.7M3.5 12.5l.7-.7M11.8 4.2l.7-.7"/></svg>Settings
    </div>
    <div class="theme-toggle" onclick="toggleTheme()">
      <div class="toggle-track" id="themeTrack"><div class="toggle-thumb"></div></div>
      <span>Light mode</span>
    </div>
    <div class="nav-section">Accounts</div>
    <div class="sidebar-footer" id="sidebar-footer"></div>
  </aside>

  <main class="main">

    <!-- TODAY -->
    <div class="view active" id="view-today">
      <div class="page-header"><div><div class="page-title">Today overview</div><div class="page-sub">What needs attention right now</div></div></div>
      <div class="today-grid" id="today-stats"></div>
      <div id="today-alerts"></div>
      <div class="card" style="margin-top:20px;">
        <div class="card-header"><span class="card-title">Recent activity</span></div>
        <div style="padding:6px 14px;" id="today-activity"></div>
      </div>
    </div>

    <!-- JOBS -->
    <div class="view" id="view-jobs">
      <div class="page-header">
        <div><div class="page-title">Jobs</div><div class="page-sub">📌 Pinned (via ••• menu) · unassigned · overdue · follow-up · normal · inactive</div></div>
        <button class="btn btn-primary" onclick="openAddJob()">+ Add job</button>
      </div>
      <div class="metrics" id="metrics"></div>
      <div class="acct-grid" id="acctGrid"></div>
      <div class="card">
        <div class="card-header">
          <div class="tab-bar" id="tabBar"></div>
          <div class="filter-bar" id="filterBar"></div>
          <span class="result-count" id="resultCount"></span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Client / Product</th><th>Type</th><th>Assigned to</th><th>Account</th><th>Deadline</th><th>Status</th><th>Notes</th><th></th></tr></thead>
            <tbody id="jobBody"></tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- CLIENTS -->
    <div class="view" id="view-clients">
      <div class="page-header"><div><div class="page-title">Client directory</div><div class="page-sub">Auto-managed via Jobs · removal only from Jobs tab</div></div></div>
      <div class="card">
        <div class="table-wrap"><table>
          <thead><tr><th>Client</th><th>Account</th><th>Preferences</th><th>Last job</th><th></th></tr></thead>
          <tbody id="clientBody"></tbody>
        </table></div>
      </div>
    </div>

    <!-- COMMS -->
    <div class="view" id="view-comms">
      <div class="page-header"><div><div class="page-title">Communications</div><div class="page-sub">Auto-managed via Jobs · use ••• to mark today or edit</div></div></div>
      <div class="card">
        <div class="table-wrap"><table>
          <thead><tr><th>Client</th><th>Platforms</th><th>Handle</th><th>Last contact</th><th>Status</th><th></th></tr></thead>
          <tbody id="commsBody"></tbody>
        </table></div>
      </div>
    </div>

    <!-- TEAM -->
    <div class="view" id="view-team">
      <div class="page-header"><div><div class="page-title">Team</div><div class="page-sub">Members, performance and attendance</div></div></div>
      <div id="teamSubNav" style="display:flex;gap:6px;margin-bottom:20px;flex-wrap:wrap;"></div>
      <div id="teamContent"></div>
    </div>

    <!-- ACTIVITY LOG -->
    <div class="view" id="view-log">
      <div class="page-header"><div><div class="page-title">Activity log</div><div class="page-sub">Job created, assigned, follow-up done</div></div></div>
      <div class="card"><div style="padding:6px 14px;" class="activity-feed" id="logFeed"></div></div>
    </div>

    <!-- SETTINGS -->
    <div class="view" id="view-settings">
      <div class="page-header"><div><div class="page-title">Settings</div><div class="page-sub">Synced across all devices</div></div></div>
      <div class="card" style="padding:22px;">

        <div style="margin-bottom:26px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
            <div><div class="card-title">Team members</div><div style="font-size:13px;color:var(--text2);margin-top:3px;">Click Edit team to add or remove members.</div></div>
            <button class="btn btn-ghost" id="teamEditBtn" onclick="toggleTeamEdit()">✏ Edit team</button>
          </div>
          <div id="teamMembersContainer"></div>
        </div>

        <div style="border-top:1px solid var(--border);padding-top:22px;margin-bottom:26px;">
          <div class="card-title" style="margin-bottom:6px;">Upwork accounts</div>
          <div style="font-size:13px;color:var(--text2);margin-bottom:10px;">Click ••• to remove. Accounts with jobs require typing the name.</div>
          <div id="acctList"></div>
          <button class="btn btn-primary" style="margin-top:10px;" onclick="openAddAcct()">+ Add account</button>
        </div>

        <div style="border-top:1px solid var(--border);padding-top:22px;">
          <div class="card-title" style="margin-bottom:6px;">Inactivity auto-flag</div>
          <div style="font-size:13px;color:var(--text2);margin-bottom:10px;">Jobs with no update after this many days are auto-flagged for follow-up.</div>
          <div style="display:flex;gap:8px;align-items:center;">
            <input type="number" id="inactivityDaysInput" min="1" max="30" style="max-width:80px;" value="${INACTIVE_DAYS}" />
            <span style="font-size:13px;color:var(--text2);">days</span>
            <button class="btn btn-primary" onclick="saveInactivityDays()">Save</button>
          </div>
        </div>

      </div>
    </div>

  </main>
</div>

<!-- ADD JOB MODAL -->
<div class="modal-overlay" id="addJobModal" style="display:none;">
  <div class="modal" style="max-width:520px;">
    <div class="modal-title">Add new job</div>
    <div style="margin-bottom:12px;">
      <div class="field-label" style="margin-bottom:6px;">Templates</div>
      <div class="template-list" id="aj-templates"></div>
      <button class="btn btn-ghost" style="font-size:12px;padding:4px 10px;" onclick="saveAsTemplate('aj')">💾 Save current as template</button>
    </div>
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="aj-client" /></div>
      <div class="field-group"><div class="field-label">Product / project</div><input type="text" id="aj-product" /></div>
      <div class="field-group"><div class="field-label">Job type</div><select id="aj-jobtype"></select></div>
      <div class="field-group"><div class="field-label">Assigned to</div><select id="aj-assigned"></select></div>
      <div class="field-group"><div class="field-label">Account</div><select id="aj-acct"></select></div>
      <div class="field-group"><div class="field-label">Deadline (with time)</div><input type="datetime-local" id="aj-deadline" /></div>
      <div class="field-group"><div class="field-label">Status</div><select id="aj-status"></select></div>
      <div class="field-group"><div class="field-label">Follow-up reminder date</div><input type="date" id="aj-followupdate" /></div>
      <div class="field-group full"><div class="field-label">Notes</div><input type="text" id="aj-notes" placeholder="Optional" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeAddJob()">Cancel</button>
      <button class="btn btn-primary" onclick="saveAddJob()">Add job</button>
    </div>
  </div>
</div>

<!-- ADD ACCOUNT MODAL -->
<div class="modal-overlay" id="acctModal" style="display:none;">
  <div class="modal">
    <div class="modal-title">Add new account</div>
    <div class="field-group"><div class="field-label">Account name</div><input type="text" id="newAcctName" placeholder="e.g. Ahmed" onkeydown="if(event.key==='Enter')saveNewAcct()" /></div>
    <div class="field-label" style="margin-top:10px;">Pick a color</div>
    <div class="color-swatches" id="colorSwatches"></div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeAcctModal()">Cancel</button>
      <button class="btn btn-primary" onclick="saveNewAcct()">Add account</button>
    </div>
  </div>
</div>

<!-- COMM TRACKING MODAL -->
<div class="modal-overlay" id="commTrackModal" style="display:none;">
  <div class="modal">
    <div class="modal-title">Communication tracking</div>
    <div style="font-size:13px;color:var(--text2);margin-bottom:14px;" id="ct-title"></div>
    <input type="hidden" id="ct-id" />
    <div style="display:flex;flex-direction:column;gap:12px;">
      <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
        <input type="checkbox" id="ct-waiting" style="width:16px;height:16px;flex:none;" />
        <div><div style="font-weight:600;font-size:13px;">Waiting for client reply</div><div style="font-size:12px;color:var(--text2);">Yellow badge on job row</div></div>
      </label>
      <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
        <input type="checkbox" id="ct-followup" style="width:16px;height:16px;flex:none;" />
        <div><div style="font-weight:600;font-size:13px;">Follow-up needed</div><div style="font-size:12px;color:var(--text2);">Orange badge + counted in Today + listed as alert</div></div>
      </label>
      <div class="field-group"><div class="field-label">Last message time (syncs to Communications)</div><input type="datetime-local" id="ct-lastmsg" /></div>
      <div class="field-group"><div class="field-label">Follow-up reminder date (flags in Today overview)</div><input type="date" id="ct-followupdate" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeCommTracking()">Cancel</button>
      <button class="btn btn-primary" onclick="saveCommTracking()">Save</button>
    </div>
  </div>
</div>

<!-- JOB LOG MODAL -->
<div class="modal-overlay" id="jobLogModal" style="display:none;">
  <div class="modal" style="max-width:460px;">
    <div class="modal-title">Activity log</div>
    <div style="font-size:13px;color:var(--text2);margin-bottom:12px;" id="jlog-title"></div>
    <input type="hidden" id="jlog-note-id" />
    <div class="activity-feed" id="jlog-feed" style="max-height:260px;overflow-y:auto;margin-bottom:14px;"></div>
    <div style="border-top:1px solid var(--border);padding-top:12px;">
      <div class="field-label">Add a note</div>
      <div style="display:flex;gap:8px;margin-top:5px;">
        <input type="text" id="jlog-note-text" placeholder="e.g. Client requested changes" onkeydown="if(event.key==='Enter')addJobNote()" />
        <button class="btn btn-primary" style="flex:none;" onclick="addJobNote()">Add</button>
      </div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeJobLog()">Close</button></div>
  </div>
</div>

<!-- EDIT JOB MODAL -->
<div class="modal-overlay" id="editJobModal" style="display:none;">
  <div class="modal" style="max-width:520px;">
    <div class="modal-title">Edit job</div>
    <div style="margin-bottom:12px;">
      <div class="field-label" style="margin-bottom:6px;">Templates</div>
      <div class="template-list" id="ej-templates"></div>
      <button class="btn btn-ghost" style="font-size:12px;padding:4px 10px;" onclick="saveAsTemplate('ej')">💾 Save current as template</button>
    </div>
    <input type="hidden" id="ej-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="ej-client" /></div>
      <div class="field-group"><div class="field-label">Product / project</div><input type="text" id="ej-product" /></div>
      <div class="field-group"><div class="field-label">Job type</div><select id="ej-jobtype"></select></div>
      <div class="field-group"><div class="field-label">Assigned to</div><select id="ej-assigned"></select></div>
      <div class="field-group"><div class="field-label">Account</div><select id="ej-acct"></select></div>
      <div class="field-group"><div class="field-label">Deadline (with time)</div><input type="datetime-local" id="ej-deadline" /></div>
      <div class="field-group"><div class="field-label">Status</div><select id="ej-status"></select></div>
      <div class="field-group"><div class="field-label">Follow-up reminder date</div><input type="date" id="ej-followupdate" /></div>
      <div class="field-group full"><div class="field-label">Notes</div><input type="text" id="ej-notes" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeEditJob()">Cancel</button>
      <button class="btn btn-primary" onclick="saveEditJob()">Save changes</button>
    </div>
  </div>
</div>

<!-- EDIT CLIENT MODAL -->
<div class="modal-overlay" id="editClientModal" style="display:none;">
  <div class="modal" style="max-width:420px;">
    <div class="modal-title">Edit client</div>
    <input type="hidden" id="ec-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="ec-name" /></div>
      <div class="field-group"><div class="field-label">Account</div><select id="ec-acct"></select></div>
      <div class="field-group full"><div class="field-label">Preferences / notes</div><input type="text" id="ec-prefs" /></div>
      <div class="field-group full"><div class="field-label">Last job</div><input type="text" id="ec-lastjob" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeEditClient()">Cancel</button>
      <button class="btn btn-primary" onclick="saveEditClient()">Save changes</button>
    </div>
  </div>
</div>

<!-- EDIT COMM MODAL -->
<div class="modal-overlay" id="editCommModal" style="display:none;">
  <div class="modal" style="max-width:440px;">
    <div class="modal-title">Edit contact</div>
    <input type="hidden" id="em-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="em-client" /></div>
      <div class="field-group"><div class="field-label">Handle / contact</div><input type="text" id="em-handle" /></div>
      <div class="field-group full"><div class="field-label">Platforms (type + Enter)</div><div id="em-platforms" class="platform-multi"></div></div>
      <div class="field-group full"><div class="field-label">Last contact date</div><input type="date" id="em-date" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeEditComm()">Cancel</button>
      <button class="btn btn-primary" onclick="saveEditComm()">Save changes</button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>
`
}

// ─── Init ─────────────────────────────────────────────────────
async function init() {
  mount()
  showLoading('jobBody', 8)
  showLoading('clientBody', 5)
  showLoading('commsBody', 6)

  await loadSettings()

  const [jr, cr, mr, lr, tr] = await Promise.all([
    supabase.from('jobs').select('*').order('created_at', { ascending: false }),
    supabase.from('clients').select('*').order('created_at', { ascending: false }),
    supabase.from('comms').select('*').order('created_at', { ascending: false }),
    supabase.from('activity_log').select('*').order('created_at', { ascending: false }).limit(100),
    supabase.from('job_templates').select('*').order('created_at'),
  ])

  if (jr.error) { toast('Could not connect to database.', 'error'); return }

  jobs        = jr.data || []
  clients     = cr.data || []
  comms       = mr.data || []
  activityLog = lr.data || []
  templates   = tr.data || []

  await loadAttendance()

  renderAll()
  applyTheme()
}

init()
