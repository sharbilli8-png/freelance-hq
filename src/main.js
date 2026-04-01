import { supabase } from './supabase.js'

// ─── Constants ────────────────────────────────────────────────
const ACCT_COLORS = ['#7c5cfc','#22e87a','#ffaa20','#ff5caa','#18e8d0','#4488ff','#ff7744','#aa44ff']
const INACTIVE_DAYS = 3

const STATUSES = {
  unassigned: { label: 'Unassigned' },
  inprogress: { label: 'In progress' },
  submitted:  { label: 'Submitted'   },
}

const JOB_TYPES = {
  trial:    { label: 'Trial'    },
  revision: { label: 'Revision' },
  ongoing:  { label: 'Ongoing'  },
}

// ─── State ────────────────────────────────────────────────────
let jobs = [], clients = [], comms = [], activityLog = []
let hiddenLogIds = new Set()
let accts       = [{ name: 'Hamza', color: '#7c5cfc' }, { name: 'Faraz', color: '#22e87a' }, { name: 'Irfan', color: '#ffaa20' }]
let teamMembers = []
let commPlatforms = ['WhatsApp', 'Discord', 'Email', 'Slack']
let activeTab = -1, activeStatus = 'all'
let selectedAcctColor = ACCT_COLORS[0]

// ─── Settings Sync (Supabase) ─────────────────────────────────
async function loadSettings() {
  const { data } = await supabase.from('settings').select('*')
  if (!data) return
  for (const row of data) {
    if (row.key === 'accounts'       && Array.isArray(row.value)) accts         = row.value
    if (row.key === 'team_members'   && Array.isArray(row.value)) teamMembers   = row.value
    if (row.key === 'comm_platforms' && Array.isArray(row.value)) commPlatforms = row.value
  }
}
async function saveSetting(key, value) {
  await supabase.from('settings').upsert({ key, value, updated_at: new Date().toISOString() })
}

// ─── Helpers ──────────────────────────────────────────────────
const todayStr = () => new Date().toISOString().slice(0, 10)
const nowStr   = () => new Date().toISOString()
const initials = n => n.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)

function isOverdue(j) {
  if (!j.deadline || j.status === 'submitted') return false
  return new Date(j.deadline) < new Date()   // uses full datetime
}

function isUnassigned(j) {
  return j.status === 'unassigned'
}

function isInactive(j) {
  if (j.status === 'submitted') return false
  const ref = j.last_updated_at || j.created_at
  if (!ref) return false
  return Math.floor((new Date() - new Date(ref)) / 86400000) >= INACTIVE_DAYS
}

function jobPriority(j) {
  if (j.status === 'submitted') return 5
  if (isOverdue(j) && isUnassigned(j)) return 0
  if (isOverdue(j))   return 1
  if (isUnassigned(j)) return 2
  if (j.follow_up_needed) return 3
  return 4
}

function formatDeadline(d) {
  if (!d) return '—'
  const dt = new Date(d)
  const dateStr = dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
  const hasTime = d.includes('T') && !d.match(/T00:00(:00)?/)
  if (hasTime) {
    return `${dateStr} ${dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
  }
  return dateStr
}

function daysLeft(d) {
  if (!d) return ''
  const diff = Math.ceil((new Date(d) - new Date()) / 86400000)
  if (new Date(d) < new Date()) return `<span class="overdue">${Math.abs(diff) === 0 ? 'Just passed' : Math.abs(diff) + 'd overdue'}</span>`
  if (diff === 0) return `<span class="due-soon">Due today</span>`
  if (diff <= 2)  return `<span class="due-soon">${diff}d left</span>`
  return `<span class="due-ok">${diff}d left</span>`
}

function timeAgo(ts) {
  if (!ts) return '—'
  const diff = Math.floor((new Date() - new Date(ts)) / 60000)
  if (diff < 1)    return 'just now'
  if (diff < 60)   return `${diff}m ago`
  if (diff < 1440) return `${Math.floor(diff / 60)}h ago`
  return `${Math.floor(diff / 1440)}d ago`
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

function clientLastContact(clientName) {
  const matches = comms.filter(c => c.client.toLowerCase() === clientName.toLowerCase())
  const dates   = matches.map(c => c.last_date).filter(Boolean).sort().reverse()
  return dates[0] || null
}

// Count clients whose last contact is >3 days ago (needs follow-up in comms)
function commsNeedingFollowUp() {
  const seen = new Set()
  let count = 0
  for (const c of comms) {
    if (seen.has(c.client.toLowerCase())) continue
    seen.add(c.client.toLowerCase())
    if (!c.last_date) continue
    const diff = Math.floor((new Date() - new Date(c.last_date)) / 86400000)
    if (diff > INACTIVE_DAYS) count++
  }
  return count
}

function toast(msg, type = 'default') {
  const t = document.getElementById('toast')
  t.textContent      = msg
  t.style.borderColor = type === 'error' ? 'var(--red)' : 'var(--border2)'
  t.classList.add('show')
  setTimeout(() => t.classList.remove('show'), 2400)
}

function showLoading(id, cols) {
  const el = document.getElementById(id)
  if (el) el.innerHTML = `<tr><td colspan="${cols}"><div class="loading"><div class="spinner"></div> Loading...</div></td></tr>`
}

function statusOptions(cur) {
  return Object.entries(STATUSES).map(([v, s]) =>
    `<option value="${v}" ${cur === v ? 'selected' : ''}>${s.label}</option>`
  ).join('')
}
function jobTypeOptions(cur) {
  return `<option value="">— type —</option>` +
    Object.entries(JOB_TYPES).map(([v, s]) =>
      `<option value="${v}" ${cur === v ? 'selected' : ''}>${s.label}</option>`
    ).join('')
}
function acctOptions(cur) {
  return accts.map((a, i) =>
    `<option value="${i}" ${cur === i ? 'selected' : ''}>${a.name}</option>`
  ).join('')
}
function teamOptions(cur) {
  return `<option value="">— unassigned —</option>` +
    teamMembers.map(m =>
      `<option value="${m}" ${cur === m ? 'selected' : ''}>${m}</option>`
    ).join('')
}
function platformOptions(cur) {
  return commPlatforms.map(p =>
    `<option value="${p}" ${cur === p ? 'selected' : ''}>${p}</option>`
  ).join('')
}

// ─── Activity Log ─────────────────────────────────────────────
async function logActivity(jobId, action, important = false) {
  if (!important) return   // only log important events
  const { data } = await supabase.from('activity_log')
    .insert({ job_id: jobId, actor: 'Team', action }).select().single()
  if (data) activityLog.unshift(data)
}

// ─── View Switching ───────────────────────────────────────────
window.showView = function(v) {
  document.querySelectorAll('.view').forEach(el => el.classList.remove('active'))
  document.getElementById('view-' + v)?.classList.add('active')
  document.querySelectorAll('.nav-item').forEach((el, i) => {
    el.classList.toggle('active', ['today', 'jobs', 'clients', 'comms', 'log', 'settings'][i] === v)
  })
  closeSidebar()
  if (v === 'today') renderToday()
  if (v === 'log')   renderLog()
}

// ─── Mobile Sidebar ───────────────────────────────────────────
window.toggleSidebar = function() {
  document.getElementById('sidebar').classList.toggle('open')
  document.getElementById('sidebarOverlay').classList.toggle('open')
}
function closeSidebar() {
  document.getElementById('sidebar')?.classList.remove('open')
  document.getElementById('sidebarOverlay')?.classList.remove('open')
}

// ─── Action Menu ──────────────────────────────────────────────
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
  const active     = jobs.filter(j => j.status !== 'submitted')
  const overdue    = active.filter(isOverdue)
  const unassigned = active.filter(isUnassigned)
  const followUp   = active.filter(j => j.follow_up_needed)
  const commsFollowUp = commsNeedingFollowUp()
  const onTrack    = active.filter(j => !isOverdue(j) && !isUnassigned(j) && !j.follow_up_needed)
  const dueToday   = active.filter(j => j.deadline && j.deadline.startsWith(todayStr()))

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
      <div class="today-stat-value">${followUp.length + commsFollowUp}</div>
      <div class="today-stat-sub">${followUp.length} jobs · ${commsFollowUp} contacts</div>
    </div>
    <div class="today-stat stat-green">
      <div class="today-stat-label">On track</div>
      <div class="today-stat-value">${onTrack.length}</div>
      <div class="today-stat-sub">${dueToday.length} due today</div>
    </div>
  `

  let html = ''

  // OVERDUE alerts
  if (overdue.length) {
    html += buildAlertSection('🔴 Overdue', 'red', overdue, j =>
      `${STATUSES[j.status]?.label || j.status} · ${accts[j.acct]?.name || ''}${j.assigned ? ' · ' + j.assigned : ''}`,
      j => j.deadline ? formatDeadline(j.deadline) : ''
    )
  }

  // UNASSIGNED alerts
  if (unassigned.length) {
    html += buildAlertSection('🟡 Unassigned', 'yellow', unassigned.filter(j => !isOverdue(j)), j =>
      `${JOB_TYPES[j.job_type]?.label || ''} · ${accts[j.acct]?.name || ''}`,
      j => j.deadline ? formatDeadline(j.deadline) : ''
    )
  }

  // FOLLOW-UP needed (job flags)
  const jobFollowUp = followUp.filter(j => !isOverdue(j) && !isUnassigned(j))
  if (jobFollowUp.length) {
    html += buildAlertSection('🟠 Follow-up needed (jobs)', 'orange', jobFollowUp, j =>
      `${STATUSES[j.status]?.label || j.status} · ${accts[j.acct]?.name || ''}${j.assigned ? ' · ' + j.assigned : ''}`,
      () => ''
    )
  }

  // FOLLOW-UP needed (comms)
  const staleComms = getStaleComms()
  if (staleComms.length) {
    html += `<div class="attention-section">
      <div class="section-header">
        <span class="section-heading">🟠 Follow-up needed (contacts)</span>
        <span class="section-count">${staleComms.length}</span>
      </div>`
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
    <div class="section-header">
      <span class="section-heading">${label}</span>
      <span class="section-count">${list.length}</span>
    </div>`
  for (const j of list) {
    html += `<div class="alert-row alert-${level}" onclick="showView('jobs')">
      <div style="flex:1;min-width:0;">
        <div class="alert-client">${j.client}${j.product ? ` <span style="font-weight:400;color:var(--text3);font-size:11px;">· ${j.product}</span>` : ''}</div>
        <div class="alert-detail">${detailFn(j)}</div>
      </div>
      <span class="alert-meta">${metaFn(j)}</span>
    </div>`
  }
  return html + `</div>`
}

function getStaleComms() {
  const seen = new Map()
  for (const c of comms) {
    const key = c.client.toLowerCase()
    if (!seen.has(key) || (c.last_date && (!seen.get(key).last_date || c.last_date > seen.get(key).last_date))) {
      seen.set(key, c)
    }
  }
  return [...seen.values()].filter(c => {
    if (!c.last_date) return false
    return Math.floor((new Date() - new Date(c.last_date)) / 86400000) > INACTIVE_DAYS
  })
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
            ${j ? `<div class="activity-job">${j.client}${j.product ? ' · ' + j.product : ''}</div>` : ''}
          </div>
          <div class="activity-time">${timeAgo(e.created_at)}</div>
          <button class="activity-remove" onclick="hideActivity('${e.id}')" title="Hide this activity">×</button>
        </div>`
      }).join('')
    : '<div style="color:var(--text3);font-size:13px;padding:12px 0;">No recent activity.</div>'
}

window.hideActivity = function(id) {
  hiddenLogIds.add(id)
  renderTodayActivity()
}

// ─── Render Sidebar ───────────────────────────────────────────
function renderSidebar() {
  const footer = document.getElementById('sidebar-footer')
  if (!footer) return
  footer.innerHTML = accts.map((a, i) => {
    const open = jobs.filter(j => j.acct === i && j.status !== 'submitted').length
    return `<div class="sb-acct">
      <span class="sb-dot" style="background:${a.color};box-shadow:0 0 6px ${a.color}"></span>
      <span>${a.name} · ${open} open</span>
    </div>`
  }).join('')

  const overdueCount    = jobs.filter(j => j.status !== 'submitted' && isOverdue(j)).length
  const unassignedCount = jobs.filter(j => isUnassigned(j)).length
  const alertCount      = overdueCount + unassignedCount
  const badge           = document.getElementById('today-badge')
  if (badge) {
    badge.textContent   = alertCount
    badge.style.display = alertCount ? 'inline-block' : 'none'
    badge.className     = 'nav-badge ' + (overdueCount ? 'nav-badge-red' : 'nav-badge-yellow')
  }
}

// ─── Render Metrics ───────────────────────────────────────────
function renderMetrics() {
  const total  = jobs.length
  const active = jobs.filter(j => j.status !== 'submitted').length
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
    const open = aj.filter(j => j.status !== 'submitted').length
    return `<div class="acct-card">
      <div class="acct-bar" style="background:${a.color}"></div>
      <div class="acct-glow" style="background:${a.color}"></div>
      <div class="acct-name"><span class="acct-dot" style="background:${a.color};box-shadow:0 0 6px ${a.color}"></span>${a.name}</div>
      <div class="acct-stat">${aj.length} total</div>
      <div class="acct-open" style="color:${a.color}">${open}</div>
      <div class="acct-stat">open</div>
    </div>`
  }).join('')
}

// ─── Render Jobs ──────────────────────────────────────────────
function renderTabs() {
  const tabs = [{ label: 'All', val: -1 }, ...accts.map((a, i) => ({ label: a.name, val: i }))]
  document.getElementById('tabBar').innerHTML = tabs.map(t =>
    `<button class="tab ${activeTab === t.val ? 'active' : ''}" onclick="setTab(${t.val})">${t.label}</button>`
  ).join('')
}

function renderFilterBar() {
  const used  = [...new Set(jobs.map(j => j.status))]
  const pills = [{ val: 'all', label: 'All' }, ...used.map(s => ({ val: s, label: STATUSES[s]?.label || s }))]
  document.getElementById('filterBar').innerHTML =
    `<span class="filter-label">Filter:</span>` +
    pills.map(p =>
      `<button class="fpill ${activeStatus === p.val ? 'active' : ''}" onclick="setFilter('${p.val}')">${p.label}</button>`
    ).join('')
}

function commBadgesForJob(j) {
  let b = ''
  if (j.follow_up_needed) b += `<span class="comm-badge cb-followup" onclick="toggleFollowUp('${j.id}')">🟠 Follow-up</span>`
  if (j.waiting_for_reply) b += `<span class="comm-badge cb-waiting" onclick="toggleWaiting('${j.id}')">🟡 Waiting reply</span>`
  const lc = clientLastContact(j.client)
  if (lc) {
    const diff = Math.floor((new Date() - new Date(lc)) / 86400000)
    if (diff > INACTIVE_DAYS) b += `<span class="comm-badge cb-followup">📞 ${diff}d no contact</span>`
  }
  return b
}

function rowClass(j) {
  const p = jobPriority(j)
  if (p <= 1) return 'row-p0'
  if (p === 2) return 'row-p1'
  if (p === 5) return 'row-p5'
  return ''
}

function renderJobs() {
  let filtered = activeTab === -1 ? jobs : jobs.filter(j => j.acct === activeTab)
  if (activeStatus !== 'all') filtered = filtered.filter(j => j.status === activeStatus)
  filtered = [...filtered].sort((a, b) => jobPriority(a) - jobPriority(b))

  const count = filtered.length
  document.getElementById('resultCount').textContent = count ? `${count} job${count !== 1 ? 's' : ''}` : ''

  const assignedEl = document.getElementById('iAssigned')
  if (assignedEl) assignedEl.innerHTML = teamOptions('')
  const acctEl = document.getElementById('iAcct')
  if (acctEl) acctEl.innerHTML = acctOptions(0)

  document.getElementById('jobBody').innerHTML = filtered.length
    ? filtered.map(j => {
        const a         = accts[j.acct] || accts[0]
        const typeBadge = j.job_type ? `<span class="platform-pill jtype-${j.job_type}" style="margin:0;">${JOB_TYPES[j.job_type]?.label || j.job_type}</span>` : ''
        const assignTag = j.assigned
          ? `<span class="assignee-tag">${j.assigned}</span>`
          : `<span class="unassigned-tag">⚠ Unassigned</span>`
        return `<tr class="${rowClass(j)}">
          <td>
            <div class="client-name">${j.client}</div>
            ${j.product ? `<div class="product-sub">${j.product}</div>` : ''}
            <div class="job-comms-row">${commBadgesForJob(j)}</div>
          </td>
          <td>${typeBadge}</td>
          <td>
            <div style="margin-bottom:4px;">${assignTag}</div>
            <select class="status-select" style="min-width:110px;" onchange="updateAssigned('${j.id}',this.value)">
              ${teamOptions(j.assigned || '')}
            </select>
          </td>
          <td><span style="display:inline-flex;align-items:center;gap:5px;font-size:12.5px;">
            <span style="width:7px;height:7px;border-radius:50%;background:${a.color};box-shadow:0 0 5px ${a.color};flex-shrink:0;"></span>${a.name}</span>
          </td>
          <td>
            ${j.deadline
              ? `<span style="font-size:12.5px;">${formatDeadline(j.deadline)}</span><br>${daysLeft(j.deadline)}`
              : '<span style="color:var(--text3)">—</span>'}
          </td>
          <td>
            <select class="status-select" onchange="updateStatus('${j.id}',this.value)">${statusOptions(j.status)}</select>
          </td>
          <td><span class="note-cell">${j.notes || '<span style="color:var(--text3)">—</span>'}</span></td>
          <td>
            <div class="action-menu-wrap">
              <button class="btn-action" onclick="toggleMenu(event,'jmenu-${j.id}')">•••</button>
              <div class="action-menu" id="jmenu-${j.id}">
                <div class="action-item" onclick="openEditJob('${j.id}')">✏ Edit</div>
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

// ─── Render Clients ───────────────────────────────────────────
function renderClients() {
  const cAcctEl = document.getElementById('cAcct')
  if (cAcctEl) cAcctEl.innerHTML = acctOptions(0)

  document.getElementById('clientBody').innerHTML = clients.length
    ? clients.map(c => {
        const a  = accts[c.acct] || accts[0]
        const lc = clientLastContact(c.name)
        // Parse multi-platform (stored as comma-separated or JSON array)
        let platforms = []
        try { platforms = JSON.parse(c.platform || '[]') } catch { platforms = (c.platform || '').split(',').map(s => s.trim()).filter(Boolean) }
        return `<tr>
          <td><div style="display:flex;align-items:center;gap:10px;">
            <div class="avatar">${initials(c.name)}</div>
            <span class="client-name">${c.name}</span>
          </div></td>
          <td>${platforms.length ? platforms.map(p => `<span class="platform-pill">${p}</span>`).join('') : '—'}</td>
          <td><span style="display:inline-flex;align-items:center;gap:5px;font-size:12.5px;">
            <span style="width:7px;height:7px;border-radius:50%;background:${a.color};flex-shrink:0;"></span>${a.name}</span>
          </td>
          <td style="color:var(--text2);font-size:12px;max-width:180px;">${c.prefs || '—'}</td>
          <td>
            <div style="font-size:12px;color:var(--text2);">${c.last_job || '—'}</div>
            ${lc ? `<div style="margin-top:3px;">${contactStatus(lc)}</div>` : ''}
          </td>
          <td>
            <div class="action-menu-wrap">
              <button class="btn-action" onclick="toggleMenu(event,'cmenu-${c.id}')">•••</button>
              <div class="action-menu" id="cmenu-${c.id}">
                <div class="action-item" onclick="openEditClient('${c.id}')">✏ Edit</div>
                <div class="action-item action-item-danger" onclick="confirmRemoveClient('${c.id}','${c.name.replace(/'/g,"\\'")}')">🗑 Delete</div>
              </div>
            </div>
          </td>
        </tr>`
      }).join('')
    : `<tr><td colspan="6"><div class="empty">No clients yet.</div></td></tr>`
}

// ─── Render Comms ─────────────────────────────────────────────
function renderComms() {
  const mmPlatEl = document.getElementById('mmPlatform')
  if (mmPlatEl) mmPlatEl.innerHTML = platformOptions(commPlatforms[0])

  const sorted = [...comms].sort((a, b) => {
    if (!a.last_date) return 1; if (!b.last_date) return -1
    return new Date(a.last_date) - new Date(b.last_date)
  })
  document.getElementById('commsBody').innerHTML = sorted.length
    ? sorted.map(c => `<tr>
        <td><div style="display:flex;align-items:center;gap:10px;">
          <div class="avatar">${initials(c.client)}</div>
          <span class="client-name">${c.client}</span>
        </div></td>
        <td><span class="platform-pill p-${c.platform.replace(/\s/g, '')}">${c.platform}</span></td>
        <td style="color:var(--text2);font-size:12px;">${c.handle || '—'}</td>
        <td><div style="display:flex;align-items:center;gap:8px;">${contactAge(c.last_date)}
          <button class="btn-today" onclick="markToday('${c.id}')">mark today</button>
        </div></td>
        <td>${contactStatus(c.last_date)}</td>
        <td>
          <div class="action-menu-wrap">
            <button class="btn-action" onclick="toggleMenu(event,'mmenu-${c.id}')">•••</button>
            <div class="action-menu" id="mmenu-${c.id}">
              <div class="action-item" onclick="openEditComm('${c.id}')">✏ Edit</div>
              <div class="action-item action-item-danger" onclick="confirmRemoveComm('${c.id}')">🗑 Delete</div>
            </div>
          </div>
        </td>
      </tr>`).join('')
    : `<tr><td colspan="6"><div class="empty">No contacts yet.</div></td></tr>`
}

// ─── Render Activity Log ──────────────────────────────────────
function renderLog() {
  const container = document.getElementById('logFeed')
  if (!container) return
  const visible = activityLog.filter(e => !hiddenLogIds.has(e.id))
  if (!visible.length) { container.innerHTML = '<div class="empty">No activity recorded yet.</div>'; return }
  container.innerHTML = visible.map(e => {
    const j = jobs.find(x => x.id === e.job_id)
    return `<div class="activity-entry">
      <div class="activity-dot"></div>
      <div style="flex:1;min-width:0;">
        <span class="activity-actor">${e.actor}</span>
        <span class="activity-action"> ${e.action}</span>
        ${j ? `<div class="activity-job">${j.client}${j.product ? ' · ' + j.product : ''}</div>` : ''}
      </div>
      <div class="activity-time">${timeAgo(e.created_at)}</div>
      <button class="activity-remove" onclick="hideActivity('${e.id}')" title="Hide">×</button>
    </div>`
  }).join('')
}

// ─── Render Settings ──────────────────────────────────────────
function renderSettings() {
  document.getElementById('teamChips').innerHTML = teamMembers.length
    ? teamMembers.map((m, i) =>
        `<span class="chip chip-purple">${m}
          <button class="chip-remove" onclick="confirmRemoveMember(${i},'${m.replace(/'/g,"\\'")}')">×</button>
        </span>`).join('')
    : '<span style="color:var(--text3);font-size:13px;">No team members yet.</span>'

  document.getElementById('acctList').innerHTML = accts.map((a, i) =>
    `<div class="acct-manage-row">
      <span style="width:12px;height:12px;border-radius:50%;background:${a.color};box-shadow:0 0 6px ${a.color};flex-shrink:0;display:inline-block;"></span>
      <span style="flex:1;font-weight:600;">${a.name}</span>
      <span style="font-size:12px;color:var(--text3);">${jobs.filter(j => j.acct === i).length} jobs</span>
      ${accts.length > 1 ? `<button class="btn-danger-confirm" onclick="confirmRemoveAcct(${i},'${a.name.replace(/'/g,"\\'")}')">Remove</button>` : ''}
    </div>`
  ).join('')

  document.getElementById('platformChips').innerHTML = commPlatforms.map((p, i) =>
    `<span class="chip chip-purple">${p}<button class="chip-remove" onclick="removePlatform(${i})">×</button></span>`
  ).join('')
}

// ─── Confirm dialogs (safer delete) ──────────────────────────
window.confirmRemoveMember = function(i, name) {
  if (!confirm(`Remove team member "${name}"?\n\nThis will remove them from all assigned jobs.`)) return
  teamMembers.splice(i, 1)
  saveSetting('team_members', teamMembers)
  renderSettings(); renderJobs(); toast('Team member removed')
}

window.confirmRemoveAcct = function(i, name) {
  const jobCount = jobs.filter(j => j.acct === i).length
  const msg = jobCount > 0
    ? `Remove account "${name}"?\n\n⚠ This account has ${jobCount} jobs. They will remain but show incorrectly.\n\nType the account name to confirm:`
    : `Remove account "${name}"? This cannot be undone.`
  if (jobCount > 0) {
    const typed = prompt(msg)
    if (typed !== name) { toast('Account name did not match — not removed', 'error'); return }
  } else {
    if (!confirm(msg)) return
  }
  accts.splice(i, 1)
  saveSetting('accounts', accts)
  renderAll(); toast('Account removed')
}

window.confirmRemoveClient = function(id, name) {
  if (!confirm(`Delete client "${name}"?\n\nThis will also remove their entries from Communications.\n\nThis cannot be undone.`)) return
  removeClientById(id, name)
}

window.confirmRemoveComm = function(id) {
  if (!confirm('Delete this contact entry? This cannot be undone.')) return
  removeCommById(id)
}

// ─── Communication Tracking ───────────────────────────────────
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
  if (val) await logActivity(id, 'follow-up completed', true)
  renderJobs(); renderSidebar(); renderToday(); toast(val ? 'Follow-up flagged' : 'Follow-up cleared')
}

window.openCommTracking = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const j = jobs.find(x => x.id === id); if (!j) return
  document.getElementById('ct-id').value          = id
  document.getElementById('ct-waiting').checked   = !!j.waiting_for_reply
  document.getElementById('ct-followup').checked  = !!j.follow_up_needed
  document.getElementById('ct-lastmsg').value     = j.last_message_at ? j.last_message_at.slice(0, 16) : ''
  document.getElementById('ct-title').textContent = `${j.client}${j.product ? ' · ' + j.product : ''}`
  document.getElementById('commTrackModal').style.display = 'flex'
}
window.closeCommTracking = function() { document.getElementById('commTrackModal').style.display = 'none' }
window.saveCommTracking  = async function() {
  const id      = document.getElementById('ct-id').value
  const wasFollowUp = jobs.find(j => j.id === id)?.follow_up_needed
  const updates = {
    waiting_for_reply: document.getElementById('ct-waiting').checked,
    follow_up_needed:  document.getElementById('ct-followup').checked,
    last_message_at:   document.getElementById('ct-lastmsg').value ? new Date(document.getElementById('ct-lastmsg').value).toISOString() : null,
    last_updated_at:   nowStr(),
  }
  await supabase.from('jobs').update(updates).eq('id', id)
  jobs = jobs.map(j => j.id === id ? { ...j, ...updates } : j)

  // Log if follow-up was completed
  if (wasFollowUp && !updates.follow_up_needed) await logActivity(id, 'follow-up completed', true)

  // Sync last_message_at back to comms table for this client
  const j = jobs.find(x => x.id === id)
  if (j && updates.last_message_at) {
    const matchComm = comms.find(c => c.client.toLowerCase() === j.client.toLowerCase())
    if (matchComm) {
      const newDate = updates.last_message_at.slice(0, 10)
      await supabase.from('comms').update({ last_date: newDate }).eq('id', matchComm.id)
      comms = comms.map(c => c.id === matchComm.id ? { ...c, last_date: newDate } : c)
    }
  }

  closeCommTracking(); renderAll(); toast('Communication tracking updated ✓')
}

// ─── Job Log Modal ────────────────────────────────────────────
window.openJobLog = async function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const j = jobs.find(x => x.id === id)
  document.getElementById('jlog-title').textContent = j ? `${j.client}${j.product ? ' · ' + j.product : ''}` : 'Activity'
  const { data } = await supabase.from('activity_log').select('*').eq('job_id', id).order('created_at', { ascending: false })
  document.getElementById('jlog-feed').innerHTML = (data || []).length
    ? (data || []).map(e => `<div class="activity-entry">
        <div class="activity-dot"></div>
        <div style="flex:1;"><span class="activity-actor">${e.actor}</span> <span class="activity-action">${e.action}</span></div>
        <div class="activity-time">${timeAgo(e.created_at)}</div>
      </div>`).join('')
    : '<div style="color:var(--text3);font-size:13px;padding:8px 0;">No activity yet.</div>'
  document.getElementById('jlog-note-id').value = id
  document.getElementById('jobLogModal').style.display = 'flex'
}
window.closeJobLog = function() { document.getElementById('jobLogModal').style.display = 'none' }
window.addJobNote  = async function() {
  const id   = document.getElementById('jlog-note-id').value
  const note = document.getElementById('jlog-note-text').value.trim()
  if (!note) return
  await logActivity(id, `note: "${note}"`, true)
  await supabase.from('jobs').update({ last_updated_at: nowStr() }).eq('id', id)
  jobs = jobs.map(j => j.id === id ? { ...j, last_updated_at: nowStr() } : j)
  document.getElementById('jlog-note-text').value = ''
  openJobLog(id); toast('Note added ✓')
}

// ─── Edit Job ─────────────────────────────────────────────────
window.openEditJob = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const j = jobs.find(x => x.id === id); if (!j) return
  document.getElementById('ej-id').value               = j.id
  document.getElementById('ej-client').value           = j.client || ''
  document.getElementById('ej-product').value          = j.product || ''
  document.getElementById('ej-assigned').innerHTML     = teamOptions(j.assigned || '')
  document.getElementById('ej-acct').innerHTML         = acctOptions(j.acct)
  document.getElementById('ej-deadline').value         = j.deadline ? j.deadline.slice(0, 16) : ''
  document.getElementById('ej-status').innerHTML       = statusOptions(j.status)
  document.getElementById('ej-jobtype').innerHTML      = jobTypeOptions(j.job_type || '')
  document.getElementById('ej-notes').value            = j.notes || ''
  document.getElementById('editJobModal').style.display = 'flex'
}
window.closeEditJob = function() { document.getElementById('editJobModal').style.display = 'none' }
window.saveEditJob  = async function() {
  const id       = document.getElementById('ej-id').value
  const dlRaw    = document.getElementById('ej-deadline').value
  const wasUnassigned = jobs.find(j => j.id === id)?.status === 'unassigned'
  const newAssigned   = document.getElementById('ej-assigned').value
  const updates  = {
    client:          document.getElementById('ej-client').value.trim(),
    product:         document.getElementById('ej-product').value.trim() || null,
    assigned:        newAssigned || null,
    acct:            parseInt(document.getElementById('ej-acct').value),
    deadline:        dlRaw ? new Date(dlRaw).toISOString() : null,
    status:          document.getElementById('ej-status').value,
    job_type:        document.getElementById('ej-jobtype').value || null,
    notes:           document.getElementById('ej-notes').value.trim() || null,
    last_updated_at: nowStr(),
  }
  if (!updates.client) { toast('Client name required', 'error'); return }
  await supabase.from('jobs').update(updates).eq('id', id)
  // Log important changes only
  if (wasUnassigned && newAssigned) await logActivity(id, `assigned to ${newAssigned}`, true)
  jobs = jobs.map(j => j.id === id ? { ...j, ...updates } : j)
  closeEditJob(); renderAll(); toast('Job updated ✓')
}

// ─── Edit Client (multi-platform) ────────────────────────────
window.openEditClient = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const c = clients.find(x => x.id === id); if (!c) return
  document.getElementById('ec-id').value               = c.id
  document.getElementById('ec-name').value             = c.name || ''
  document.getElementById('ec-acct').innerHTML         = acctOptions(c.acct)
  document.getElementById('ec-prefs').value            = c.prefs || ''
  document.getElementById('ec-lastjob').value          = c.last_job || ''

  // Parse platforms
  let platforms = []
  try { platforms = JSON.parse(c.platform || '[]') } catch { platforms = (c.platform || '').split(',').map(s => s.trim()).filter(Boolean) }
  renderPlatformMulti('ec-platforms', platforms)

  document.getElementById('editClientModal').style.display = 'flex'
}
window.closeEditClient = function() { document.getElementById('editClientModal').style.display = 'none' }
window.saveEditClient  = async function() {
  const id        = document.getElementById('ec-id').value
  const platforms = getPlatformMultiValues('ec-platforms')
  const updates   = {
    name:     document.getElementById('ec-name').value.trim(),
    platform: JSON.stringify(platforms),
    acct:     parseInt(document.getElementById('ec-acct').value),
    prefs:    document.getElementById('ec-prefs').value.trim() || null,
    last_job: document.getElementById('ec-lastjob').value.trim() || null,
  }
  if (!updates.name) { toast('Client name required', 'error'); return }
  await supabase.from('clients').update(updates).eq('id', id)
  clients = clients.map(c => c.id === id ? { ...c, ...updates } : c)
  closeEditClient(); renderClients(); renderJobs(); toast('Client updated ✓')
}

// ─── Multi-platform widget ────────────────────────────────────
function renderPlatformMulti(containerId, values) {
  const el = document.getElementById(containerId)
  if (!el) return
  el._values = [...values]
  el.innerHTML = values.map((v, i) =>
    `<span class="pm-chip">${v}<button onclick="removePlatformChip('${containerId}',${i})">×</button></span>`
  ).join('') +
  `<input class="pm-add-input" placeholder="Add platform…" onkeydown="onPlatformInputKey(event,'${containerId}')" />`
}

function getPlatformMultiValues(containerId) {
  return document.getElementById(containerId)?._values || []
}

window.removePlatformChip = function(containerId, i) {
  const el = document.getElementById(containerId)
  if (!el) return
  el._values.splice(i, 1)
  renderPlatformMulti(containerId, el._values)
}

window.onPlatformInputKey = function(e, containerId) {
  if (e.key !== 'Enter' && e.key !== ',') return
  e.preventDefault()
  const val = e.target.value.trim()
  if (!val) return
  const el = document.getElementById(containerId)
  if (!el._values.includes(val)) {
    el._values.push(val)
    renderPlatformMulti(containerId, el._values)
  } else {
    e.target.value = ''
  }
}

// ─── Edit Comm ────────────────────────────────────────────────
window.openEditComm = function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m => m.classList.remove('open'))
  const c = comms.find(x => x.id === id); if (!c) return
  document.getElementById('em-id').value               = c.id
  document.getElementById('em-client').value           = c.client || ''
  document.getElementById('em-platform').innerHTML     = platformOptions(c.platform)
  document.getElementById('em-handle').value           = c.handle || ''
  document.getElementById('em-date').value             = c.last_date || ''
  document.getElementById('editCommModal').style.display = 'flex'
}
window.closeEditComm = function() { document.getElementById('editCommModal').style.display = 'none' }
window.saveEditComm  = async function() {
  const id      = document.getElementById('em-id').value
  const updates = {
    client:    document.getElementById('em-client').value.trim(),
    platform:  document.getElementById('em-platform').value,
    handle:    document.getElementById('em-handle').value.trim() || null,
    last_date: document.getElementById('em-date').value || null,
  }
  if (!updates.client) { toast('Client name required', 'error'); return }
  await supabase.from('comms').update(updates).eq('id', id)
  comms = comms.map(c => c.id === id ? { ...c, ...updates } : c)
  // Sync to client directory & jobs
  closeEditComm(); renderComms(); renderClients(); renderJobs(); renderToday(); toast('Contact updated ✓')
}

// ─── Settings ─────────────────────────────────────────────────
window.addMember = async function() {
  const input = document.getElementById('newMemberInput')
  const name  = input.value.trim()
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
    `<div class="swatch ${c === selectedAcctColor ? 'selected' : ''}" style="background:${c};box-shadow:0 0 6px ${c}" onclick="selectColor('${c}')"></div>`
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
window.addPlatform = async function() {
  const input = document.getElementById('newPlatformInput')
  const name  = input.value.trim()
  if (!name) return
  if (commPlatforms.includes(name)) { toast('Already exists', 'error'); return }
  commPlatforms.push(name); input.value = ''
  await saveSetting('comm_platforms', commPlatforms)
  renderSettings(); renderComms(); toast(`${name} added ✓`)
}
window.removePlatform = async function(i) {
  if (commPlatforms.length <= 1) { toast('Need at least one platform', 'error'); return }
  commPlatforms.splice(i, 1)
  await saveSetting('comm_platforms', commPlatforms)
  renderSettings(); renderComms(); toast('Removed')
}

// ─── Job Actions ──────────────────────────────────────────────
window.updateStatus = async function(id, status) {
  const old = jobs.find(j => j.id === id)?.status
  await supabase.from('jobs').update({ status, last_updated_at: nowStr() }).eq('id', id)
  jobs = jobs.map(j => j.id === id ? { ...j, status, last_updated_at: nowStr() } : j)
  renderMetrics(); renderAccounts(); renderFilterBar(); renderJobs(); renderSidebar(); renderToday()
  toast('Status updated ✓')
}
window.updateAssigned = async function(id, assigned) {
  const wasUnassigned = jobs.find(j => j.id === id)?.status === 'unassigned'
  const updates = { assigned: assigned || null, last_updated_at: nowStr() }
  // Auto-change status from unassigned to inprogress when someone is assigned
  if (assigned && wasUnassigned) updates.status = 'inprogress'
  await supabase.from('jobs').update(updates).eq('id', id)
  if (assigned && wasUnassigned) await logActivity(id, `assigned to ${assigned}`, true)
  jobs = jobs.map(j => j.id === id ? { ...j, ...updates } : j)
  renderJobs(); renderSidebar(); renderToday(); toast('Assigned updated ✓')
}
window.removeJob = async function(id) {
  if (!confirm('Delete this job?\n\nThis will also remove the client from the Client directory and Communications if they have no other jobs.\n\nThis cannot be undone.')) return
  const j = jobs.find(x => x.id === id)
  await supabase.from('jobs').delete().eq('id', id)
  jobs = jobs.filter(x => x.id !== id)

  if (j) {
    const stillHasJobs = jobs.some(x => x.client.toLowerCase() === j.client.toLowerCase())
    if (!stillHasJobs) {
      // Remove from clients
      const clientMatch = clients.find(c => c.name.toLowerCase() === j.client.toLowerCase())
      if (clientMatch) {
        await supabase.from('clients').delete().eq('id', clientMatch.id)
        clients = clients.filter(c => c.id !== clientMatch.id)
      }
      // Remove from comms
      const matchingComms = comms.filter(c => c.client.toLowerCase() === j.client.toLowerCase())
      for (const mc of matchingComms) await supabase.from('comms').delete().eq('id', mc.id)
      comms = comms.filter(c => c.client.toLowerCase() !== j.client.toLowerCase())
    }
  }

  renderAll(); toast('Job deleted')
}
window.addJob = async function() {
  const client  = document.getElementById('iClient').value.trim()
  if (!client) { toast('Please enter a client name', 'error'); return }
  const acctIdx = parseInt(document.getElementById('iAcct').value)
  const dlRaw   = document.getElementById('iDeadline').value
  const row = {
    client,
    product:         document.getElementById('iProduct').value.trim() || null,
    assigned:        document.getElementById('iAssigned').value || null,
    acct:            acctIdx,
    deadline:        dlRaw ? new Date(dlRaw).toISOString() : null,
    status:          document.getElementById('iStatus').value,
    job_type:        document.getElementById('iJobType').value || null,
    notes:           document.getElementById('iNotes').value.trim() || null,
    last_updated_at: nowStr(),
  }
  const { data, error } = await supabase.from('jobs').insert(row).select().single()
  if (error) { toast('Error adding job', 'error'); return }
  jobs.push(data)
  await logActivity(data.id, 'job created', true)

  const existsC = clients.some(c => c.name.toLowerCase() === client.toLowerCase())
  if (!existsC) {
    const { data: cd } = await supabase.from('clients').insert({ name: client, acct: acctIdx, platform: '[]', prefs: null, last_job: row.product || null }).select().single()
    if (cd) clients.push(cd)
  }
  const existsM = comms.some(c => c.client.toLowerCase() === client.toLowerCase())
  if (!existsM) {
    const { data: md } = await supabase.from('comms').insert({ client, platform: commPlatforms[0], handle: null, last_date: null }).select().single()
    if (md) comms.push(md)
  }

  ;['iClient','iProduct','iNotes'].forEach(id => document.getElementById(id).value = '')
  document.getElementById('iDeadline').value = ''
  renderAll(); toast('Job added ✓')
}

// ─── Client Actions ───────────────────────────────────────────
async function removeClientById(id, name) {
  await supabase.from('clients').delete().eq('id', id)
  clients = clients.filter(c => c.id !== id)
  // Remove from comms too
  const matching = comms.filter(c => c.client.toLowerCase() === (name || '').toLowerCase())
  for (const mc of matching) await supabase.from('comms').delete().eq('id', mc.id)
  comms = comms.filter(c => c.client.toLowerCase() !== (name || '').toLowerCase())
  renderClients(); renderComms(); renderJobs(); toast('Client deleted')
}

window.addClient = async function() {
  const name    = document.getElementById('cName').value.trim()
  if (!name) { toast('Please enter a client name', 'error'); return }
  const acctIdx = parseInt(document.getElementById('cAcct').value)
  const platforms = getPlatformMultiValues('cPlatforms')
  const row = {
    name,
    platform: JSON.stringify(platforms),
    acct:     acctIdx,
    prefs:    document.getElementById('cPrefs').value.trim() || null,
    last_job: document.getElementById('cLastJob').value.trim() || null,
  }
  const { data, error } = await supabase.from('clients').insert(row).select().single()
  if (error) { toast('Error adding client', 'error'); return }
  clients.push(data)
  const existsM = comms.some(c => c.client.toLowerCase() === name.toLowerCase())
  if (!existsM) {
    const { data: md } = await supabase.from('comms').insert({ client: name, platform: platforms[0] || commPlatforms[0], handle: null, last_date: null }).select().single()
    if (md) comms.push(md)
  }
  ;['cName','cPrefs','cLastJob'].forEach(id => document.getElementById(id).value = '')
  renderPlatformMulti('cPlatforms', [])
  renderClients(); renderComms(); toast('Client added ✓')
}

// ─── Comm Actions ─────────────────────────────────────────────
window.markToday = async function(id) {
  await supabase.from('comms').update({ last_date: todayStr() }).eq('id', id)
  comms = comms.map(c => c.id === id ? { ...c, last_date: todayStr() } : c)
  renderComms(); renderClients(); renderJobs(); renderToday(); toast('Last contact updated ✓')
}

async function removeCommById(id) {
  await supabase.from('comms').delete().eq('id', id)
  comms = comms.filter(c => c.id !== id)
  renderComms(); renderJobs(); renderToday(); toast('Contact deleted')
}

window.addComm = async function() {
  const client = document.getElementById('mmClient').value.trim()
  if (!client) { toast('Please enter a client name', 'error'); return }
  const row = {
    client,
    platform:  document.getElementById('mmPlatform').value,
    handle:    document.getElementById('mmHandle').value.trim() || null,
    last_date: document.getElementById('mmDate').value || null,
  }
  const { data, error } = await supabase.from('comms').insert(row).select().single()
  if (error) { toast('Error adding', 'error'); return }
  comms.push(data)
  const existsC = clients.some(c => c.name?.toLowerCase() === client.toLowerCase())
  if (!existsC) {
    const { data: cd } = await supabase.from('clients').insert({ name: client, acct: 0, platform: JSON.stringify([row.platform]), prefs: null, last_job: null }).select().single()
    if (cd) clients.push(cd)
  }
  ;['mmClient','mmHandle','mmDate'].forEach(id => document.getElementById(id).value = '')
  renderComms(); renderClients(); renderJobs(); renderToday(); toast('Contact added ✓')
}

// ─── Render All ───────────────────────────────────────────────
function renderAll() {
  renderMetrics(); renderAccounts(); renderTabs(); renderFilterBar()
  renderJobs(); renderClients(); renderComms(); renderSidebar(); renderSettings()
  renderToday()
}

// ─── Mount HTML ───────────────────────────────────────────────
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
    <div class="nav-item active" onclick="showView('today')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="6"/><path d="M8 5v3l2 2"/></svg>
      Today
      <span class="nav-badge nav-badge-red" id="today-badge" style="display:none;">0</span>
    </div>
    <div class="nav-item" onclick="showView('jobs')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 7h6M5 10h4"/></svg>Jobs
    </div>
    <div class="nav-item" onclick="showView('clients')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="5" r="2.5"/><path d="M2.5 13c0-2.5 2.5-4 5.5-4s5.5 1.5 5.5 4"/></svg>Clients
    </div>
    <div class="nav-item" onclick="showView('comms')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 3.5A1.5 1.5 0 013.5 2h9A1.5 1.5 0 0114 3.5v6A1.5 1.5 0 0112.5 11H9l-3 3v-3H3.5A1.5 1.5 0 012 9.5v-6z"/></svg>Communications
    </div>
    <div class="nav-item" onclick="showView('log')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4h10M3 8h10M3 12h6"/></svg>Activity log
    </div>
    <div class="nav-item" onclick="showView('settings')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="2"/><path d="M8 2v1M8 13v1M2 8h1M13 8h1M3.5 3.5l.7.7M11.8 11.8l.7.7M3.5 12.5l.7-.7M11.8 4.2l.7-.7"/></svg>Settings
    </div>
    <div class="nav-section" style="margin-top:auto;">Accounts</div>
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
      <div class="page-header"><div><div class="page-title">Jobs</div><div class="page-sub">Unassigned and overdue jobs float to the top</div></div></div>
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
        <div class="form-row">
          <input type="text" id="iClient" placeholder="Client" style="max-width:110px;" />
          <input type="text" id="iProduct" placeholder="Project" style="max-width:110px;" />
          <select id="iJobType" style="min-width:90px;">${jobTypeOptions('')}</select>
          <select id="iAssigned" style="min-width:100px;"></select>
          <select id="iAcct"></select>
          <input type="datetime-local" id="iDeadline" />
          <select id="iStatus">${statusOptions('unassigned')}</select>
          <input type="text" id="iNotes" placeholder="Notes" style="max-width:100px;" />
          <button class="btn btn-primary" onclick="addJob()">+ Add</button>
        </div>
      </div>
    </div>

    <!-- CLIENTS -->
    <div class="view" id="view-clients">
      <div class="page-header"><div><div class="page-title">Client directory</div><div class="page-sub">Contact status pulled live from Communications</div></div></div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Client</th><th>Platforms</th><th>Account</th><th>Preferences</th><th>Last job / Contact status</th><th></th></tr></thead>
            <tbody id="clientBody"></tbody>
          </table>
        </div>
        <div class="form-row">
          <input type="text" id="cName" placeholder="Client name" style="max-width:130px;" />
          <div id="cPlatforms" class="platform-multi" style="min-width:180px;flex:1;"></div>
          <select id="cAcct"></select>
          <input type="text" id="cPrefs" placeholder="Preferences" style="max-width:130px;" />
          <input type="text" id="cLastJob" placeholder="Last job" style="max-width:110px;flex:none;" />
          <button class="btn btn-primary" onclick="addClient()">+ Add</button>
        </div>
      </div>
    </div>

    <!-- COMMS -->
    <div class="view" id="view-comms">
      <div class="page-header"><div><div class="page-title">Communications</div><div class="page-sub">Updates here reflect in Jobs and Today overview</div></div></div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Client</th><th>Platform</th><th>Handle</th><th>Last contact</th><th>Status</th><th></th></tr></thead>
            <tbody id="commsBody"></tbody>
          </table>
        </div>
        <div class="form-row">
          <input type="text" id="mmClient" placeholder="Client name" style="max-width:130px;" />
          <select id="mmPlatform" style="min-width:120px;"></select>
          <input type="text" id="mmHandle" placeholder="Handle / email" />
          <input type="date" id="mmDate" />
          <button class="btn btn-primary" onclick="addComm()">+ Add</button>
        </div>
      </div>
    </div>

    <!-- ACTIVITY LOG -->
    <div class="view" id="view-log">
      <div class="page-header"><div><div class="page-title">Activity log</div><div class="page-sub">Key events — job created, assigned, follow-up done</div></div></div>
      <div class="card"><div style="padding:6px 14px;" class="activity-feed" id="logFeed"></div></div>
    </div>

    <!-- SETTINGS -->
    <div class="view" id="view-settings">
      <div class="page-header"><div><div class="page-title">Settings</div><div class="page-sub">Synced across all devices</div></div></div>
      <div class="card" style="padding:22px;">
        <div style="margin-bottom:26px;">
          <div class="card-title" style="margin-bottom:6px;">Team members</div>
          <div style="font-size:13px;color:var(--text2);margin-bottom:10px;">Appear in "Assigned to". Removing asks for confirmation.</div>
          <div class="chip-list" id="teamChips"></div>
          <div style="display:flex;gap:8px;margin-top:10px;">
            <input type="text" id="newMemberInput" placeholder="Add name" style="max-width:220px;" onkeydown="if(event.key==='Enter')addMember()" />
            <button class="btn btn-primary" onclick="addMember()">+ Add</button>
          </div>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:22px;margin-bottom:26px;">
          <div class="card-title" style="margin-bottom:6px;">Upwork accounts</div>
          <div style="font-size:13px;color:var(--text2);margin-bottom:10px;">Removing an account with jobs requires typing its name to confirm.</div>
          <div id="acctList"></div>
          <button class="btn btn-primary" style="margin-top:10px;" onclick="openAddAcct()">+ Add account</button>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:22px;">
          <div class="card-title" style="margin-bottom:6px;">Communication platforms</div>
          <div class="chip-list" id="platformChips"></div>
          <div style="display:flex;gap:8px;margin-top:10px;">
            <input type="text" id="newPlatformInput" placeholder="e.g. Telegram" style="max-width:220px;" onkeydown="if(event.key==='Enter')addPlatform()" />
            <button class="btn btn-primary" onclick="addPlatform()">+ Add</button>
          </div>
        </div>
      </div>
    </div>

  </main>
</div>

<!-- ADD ACCOUNT MODAL -->
<div class="modal-overlay" id="acctModal" style="display:none;">
  <div class="modal">
    <div class="modal-title">Add new account</div>
    <div class="field-label">Account name</div>
    <div style="margin-bottom:12px;"><input type="text" id="newAcctName" placeholder="e.g. Ahmed" style="width:100%;" onkeydown="if(event.key==='Enter')saveNewAcct()" /></div>
    <div class="field-label">Pick a color</div>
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
        <div><div style="font-weight:600;font-size:13px;">Waiting for client reply</div><div style="font-size:12px;color:var(--text2);">Shows yellow badge on job</div></div>
      </label>
      <label style="display:flex;align-items:center;gap:10px;cursor:pointer;">
        <input type="checkbox" id="ct-followup" style="width:16px;height:16px;flex:none;" />
        <div><div style="font-weight:600;font-size:13px;">Follow-up needed</div><div style="font-size:12px;color:var(--text2);">Appears in Today overview follow-up count</div></div>
      </label>
      <div>
        <div class="field-label">Last message time (syncs to Communications)</div>
        <input type="datetime-local" id="ct-lastmsg" style="width:100%;" />
      </div>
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
        <input type="text" id="jlog-note-text" placeholder="e.g. Client requested changes" style="flex:1;" onkeydown="if(event.key==='Enter')addJobNote()" />
        <button class="btn btn-primary" onclick="addJobNote()">Add</button>
      </div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeJobLog()">Close</button></div>
  </div>
</div>

<!-- EDIT JOB MODAL -->
<div class="modal-overlay" id="editJobModal" style="display:none;">
  <div class="modal" style="max-width:480px;">
    <div class="modal-title">Edit job</div>
    <input type="hidden" id="ej-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="ej-client" style="width:100%;" /></div>
      <div class="field-group"><div class="field-label">Product / project</div><input type="text" id="ej-product" style="width:100%;" /></div>
      <div class="field-group"><div class="field-label">Job type</div><select id="ej-jobtype" style="width:100%;"></select></div>
      <div class="field-group"><div class="field-label">Assigned to</div><select id="ej-assigned" style="width:100%;"></select></div>
      <div class="field-group"><div class="field-label">Account</div><select id="ej-acct" style="width:100%;"></select></div>
      <div class="field-group"><div class="field-label">Deadline (with time)</div><input type="datetime-local" id="ej-deadline" style="width:100%;" /></div>
      <div class="field-group"><div class="field-label">Status</div><select id="ej-status" style="width:100%;"></select></div>
      <div class="field-group full"><div class="field-label">Notes</div><input type="text" id="ej-notes" style="width:100%;" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeEditJob()">Cancel</button>
      <button class="btn btn-primary" onclick="saveEditJob()">Save changes</button>
    </div>
  </div>
</div>

<!-- EDIT CLIENT MODAL -->
<div class="modal-overlay" id="editClientModal" style="display:none;">
  <div class="modal" style="max-width:480px;">
    <div class="modal-title">Edit client</div>
    <input type="hidden" id="ec-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="ec-name" style="width:100%;" /></div>
      <div class="field-group"><div class="field-label">Account</div><select id="ec-acct" style="width:100%;"></select></div>
      <div class="field-group full">
        <div class="field-label">Platforms (type + Enter to add)</div>
        <div id="ec-platforms" class="platform-multi"></div>
      </div>
      <div class="field-group"><div class="field-label">Last job</div><input type="text" id="ec-lastjob" style="width:100%;" /></div>
      <div class="field-group full"><div class="field-label">Preferences / notes</div><input type="text" id="ec-prefs" style="width:100%;" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeEditClient()">Cancel</button>
      <button class="btn btn-primary" onclick="saveEditClient()">Save changes</button>
    </div>
  </div>
</div>

<!-- EDIT COMM MODAL -->
<div class="modal-overlay" id="editCommModal" style="display:none;">
  <div class="modal" style="max-width:420px;">
    <div class="modal-title">Edit contact</div>
    <input type="hidden" id="em-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="em-client" style="width:100%;" /></div>
      <div class="field-group"><div class="field-label">Platform</div><select id="em-platform" style="width:100%;"></select></div>
      <div class="field-group"><div class="field-label">Handle / contact</div><input type="text" id="em-handle" style="width:100%;" /></div>
      <div class="field-group"><div class="field-label">Last contact date</div><input type="date" id="em-date" style="width:100%;" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeEditComm()">Cancel</button>
      <button class="btn btn-primary" onclick="saveEditComm()">Save changes</button>
    </div>
  </div>
</div>

<div class="toast" id="toast"></div>
`
  // Init platform multi-widget in add client form
  renderPlatformMulti('cPlatforms', [])
}

// ─── Init ─────────────────────────────────────────────────────
async function init() {
  mount()
  showLoading('jobBody', 8)
  showLoading('clientBody', 6)
  showLoading('commsBody', 6)

  await loadSettings()

  const [jr, cr, mr, lr] = await Promise.all([
    supabase.from('jobs').select('*').order('created_at', { ascending: false }),
    supabase.from('clients').select('*').order('created_at', { ascending: false }),
    supabase.from('comms').select('*').order('created_at', { ascending: false }),
    supabase.from('activity_log').select('*').order('created_at', { ascending: false }).limit(100),
  ])

  if (jr.error) { toast('Could not connect to database.', 'error'); return }

  jobs        = jr.data || []
  clients     = cr.data || []
  comms       = mr.data || []
  activityLog = lr.data || []

  renderAll()
}

init()
