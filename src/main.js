import { supabase } from './supabase.js'

// ─── Constants ────────────────────────────────────────────────
const ACCT_COLORS = ['#7c5cfc','#22e87a','#ffaa20','#ff5caa','#18e8d0','#4488ff','#ff7744','#aa44ff']

const STATUSES = {
  unassigned: { label: 'Unassigned' },
  inprogress: { label: 'In progress' },
  submitted:  { label: 'Submitted'   },
  approved:   { label: 'Approved by client' },
  revision:   { label: 'Revision requested' },
}

const JOB_TYPES = {
  trial:    { label: 'Trial'    },
  revision: { label: 'Revision' },
  ongoing:  { label: 'Ongoing'  },
  inactive: { label: 'Inactive' },
}

// ─── State ────────────────────────────────────────────────────
let jobs = [], clients = [], comms = [], activityLog = [], taskHistory = []
let hiddenLogIds = new Set()
let accts       = [{ name:'Hamza', color:'#7c5cfc' },{ name:'Faraz', color:'#22e87a' },{ name:'Irfan', color:'#ffaa20' }]
let teamMembers = []
let inactivityDays   = 3
let selectedAcctColor = ACCT_COLORS[0]
let teamEditMode      = false
let activeTab = -1, activeStatus = 'all'
let isLight = false

// ─── Settings Sync ────────────────────────────────────────────
async function loadSettings() {
  const { data } = await supabase.from('settings').select('*')
  if (!data) return
  for (const row of data) {
    if (row.key === 'accounts'        && Array.isArray(row.value)) accts          = row.value
    if (row.key === 'team_members'    && Array.isArray(row.value)) teamMembers    = row.value
    if (row.key === 'inactivity_days' && row.value)                inactivityDays = Number(row.value) || 3
    if (row.key === 'theme')                                        isLight        = row.value === 'light'
  }
  applyTheme()
}
async function saveSetting(key, value) {
  await supabase.from('settings').upsert({ key, value, updated_at: new Date().toISOString() })
}

// ─── Theme ────────────────────────────────────────────────────
function applyTheme() { document.body.classList.toggle('light', isLight) }
window.toggleTheme = async function() {
  isLight = !isLight; applyTheme(); await saveSetting('theme', isLight ? 'light' : 'dark')
}

// ─── Helpers ──────────────────────────────────────────────────
const todayStr  = () => new Date().toISOString().slice(0,10)
const nowStr    = () => new Date().toISOString()
const initials  = n => n.trim().split(' ').map(w=>w[0]).join('').toUpperCase().slice(0,2)
const thisMonth = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}` }

function isInactiveType(j) { return j.job_type === 'inactive' }
function isOverdue(j) {
  if (!j.deadline || j.status === 'submitted' || j.status === 'approved' || isInactiveType(j)) return false
  return new Date(j.deadline) < new Date()
}
function isUnassigned(j) { return j.status === 'unassigned' && !isInactiveType(j) }
function isFollowUp(j)   { return !!j.follow_up_needed && !isInactiveType(j) }

// ── Heat calculation ──────────────────────────────────────────
// Returns 0-100 (% of time used), or null if no time tracking
function getHeat(j) {
  if (!j.assigned_at || (!j.time_required_h && !j.time_required_m)) return null
  const totalMins = (j.time_required_h||0)*60 + (j.time_required_m||0)
  if (totalMins === 0) return null
  const elapsedMs = new Date() - new Date(j.assigned_at)
  const elapsedMins = elapsedMs / 60000
  return Math.min(Math.round((elapsedMins / totalMins) * 100), 100)
}

// Is reminder threshold crossed?
function isReminderDue(j) {
  if (!j.reminder_hours || !j.assigned_at || (!j.time_required_h && !j.time_required_m)) return false
  const totalMins  = (j.time_required_h||0)*60 + (j.time_required_m||0)
  const reminderAt = new Date(j.assigned_at).getTime() + (totalMins - j.reminder_hours*60) * 60000
  return Date.now() >= reminderAt && j.status !== 'submitted' && j.status !== 'approved'
}

function heatClass(heat) {
  if (heat === null) return ''
  if (heat >= 100) return 'row-heat-crit'
  if (heat >= 80)  return 'row-heat-high'
  if (heat >= 60)  return 'row-heat-mid'
  return ''
}

function heatBar(heat) {
  if (heat === null) return ''
  const color = heat>=100?'var(--red)':heat>=80?'var(--orange)':heat>=60?'var(--amber)':'var(--green)'
  const cls   = heat>=100?'heat-crit':heat>=80?'heat-high':heat>=60?'heat-mid':'heat-ok'
  return `<div class="heat-bar-wrap">
    <div class="heat-bar-track"><div class="heat-bar-fill" style="width:${heat}%;background:${color}"></div></div>
    <span class="${cls}">${heat}%</span>
  </div>`
}

function fmtTime(h, m) {
  h = Number(h)||0; m = Number(m)||0
  if (!h && !m) return ''
  if (!h) return `${m}m`
  if (!m) return `${h}h`
  return `${h}h ${m}m`
}

function jobPriority(j) {
  if (j.pinned && !isInactiveType(j)) return -1
  if (isInactiveType(j))              return 10
  if (j.status==='submitted'||j.status==='approved') return 5
  if (isOverdue(j) && isUnassigned(j)) return 0
  if (isOverdue(j))   return 1
  if (isUnassigned(j)) return 2
  if (isFollowUp(j) || isReminderDue(j)) return 3
  return 4
}

function formatDeadline(d) {
  if (!d) return '—'
  const dt = new Date(d)
  const dateStr = dt.toLocaleDateString('en-GB',{day:'2-digit',month:'short'})
  const hasTime = d.includes('T') && !d.match(/T00:00(:00)?/)
  return hasTime ? `${dateStr} ${dt.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}` : dateStr
}

function daysLeft(d) {
  if (!d) return ''
  if (new Date(d) < new Date()) {
    const abs = Math.abs(Math.ceil((new Date(d)-new Date())/86400000))
    return `<span class="heat-crit">${abs===0?'Just passed':abs+'d over'}</span>`
  }
  const diff = Math.ceil((new Date(d)-new Date())/86400000)
  if (diff===0) return `<span style="color:var(--amber);font-size:11px;">Due today</span>`
  if (diff<=2)  return `<span style="color:var(--amber);font-size:11px;">${diff}d left</span>`
  return `<span class="heat-ok">${diff}d left</span>`
}

function timeAgo(ts) {
  if (!ts) return '—'
  const diff = Math.floor((new Date()-new Date(ts))/60000)
  if (diff<1) return 'just now'; if (diff<60) return `${diff}m ago`
  if (diff<1440) return `${Math.floor(diff/60)}h ago`; return `${Math.floor(diff/1440)}d ago`
}

function contactAge(d) {
  if (!d) return '<span class="age-none">—</span>'
  const diff = Math.floor((new Date()-new Date(d))/86400000)
  if (diff===0) return `<span class="age-fresh">Today</span>`
  if (diff<=3)  return `<span class="age-fresh">${diff}d ago</span>`
  if (diff<=7)  return `<span class="age-mid">${diff}d ago</span>`
  return `<span class="age-stale">${diff}d ago</span>`
}

function contactStatus(d) {
  if (!d) return '<span style="font-size:11px;color:var(--text3);">—</span>'
  const diff = Math.floor((new Date()-new Date(d))/86400000)
  if (diff<=3) return `<span class="cs-active">Active</span>`
  if (diff<=7) return `<span class="cs-soon">Follow up soon</span>`
  return `<span class="cs-stale">Needs follow-up</span>`
}

function clientLastContact(name) {
  const matches = comms.filter(c=>c.client.toLowerCase()===name.toLowerCase())
  const dates   = matches.map(c=>c.last_date).filter(Boolean).sort().reverse()
  return dates[0] || null
}

function getStaleComms() {
  const seen = new Map()
  for (const c of comms) {
    const key = c.client.toLowerCase()
    if (!seen.has(key)||(c.last_date&&c.last_date>(seen.get(key).last_date||''))) seen.set(key,c)
  }
  return [...seen.values()].filter(c=>c.last_date&&Math.floor((new Date()-new Date(c.last_date))/86400000)>inactivityDays)
}

function parsePlatforms(raw) {
  if (!raw) return []
  try { const p=JSON.parse(raw); return Array.isArray(p)?p:[] }
  catch { return raw.split(',').map(s=>s.trim()).filter(Boolean) }
}

function parseLinks(raw) {
  if (!raw) return []
  try { const p=JSON.parse(raw); return Array.isArray(p)?p:[] }
  catch { return [] }
}

function toast(msg, type='default') {
  const t = document.getElementById('toast')
  t.textContent=msg; t.style.borderColor=type==='error'?'var(--red)':'var(--border2)'
  t.classList.add('show'); setTimeout(()=>t.classList.remove('show'),2400)
}

function showLoading(id,cols) {
  const el=document.getElementById(id)
  if(el) el.innerHTML=`<tr><td colspan="${cols}"><div class="loading"><div class="spinner"></div> Loading...</div></td></tr>`
}

function statusOptions(cur) {
  return Object.entries(STATUSES).map(([v,s])=>`<option value="${v}" ${cur===v?'selected':''}>${s.label}</option>`).join('')
}
function jobTypeOptions(cur) {
  return `<option value="">— type —</option>`+Object.entries(JOB_TYPES).map(([v,s])=>`<option value="${v}" ${cur===v?'selected':''}>${s.label}</option>`).join('')
}
function acctOptions(cur) {
  return accts.map((a,i)=>`<option value="${i}" ${cur===i?'selected':''}>${a.name}</option>`).join('')
}
function teamOptions(cur) {
  return `<option value="">— unassigned —</option>`+teamMembers.map(m=>`<option value="${m}" ${cur===m?'selected':''}>${m}</option>`).join('')
}
function clientOptions(cur) {
  return `<option value="">— select client —</option>`+clients.map(c=>`<option value="${c.name}" ${cur===c.name?'selected':''}>${c.name}</option>`).join('')
}

// ─── Activity Log ─────────────────────────────────────────────
async function logActivity(jobId, action) {
  const { data } = await supabase.from('activity_log').insert({ job_id:jobId, actor:'Team', action }).select().single()
  if (data) activityLog.unshift(data)
}

// ─── View Switching ───────────────────────────────────────────
window.showView = function(v) {
  document.querySelectorAll('.view').forEach(el=>el.classList.remove('active'))
  document.getElementById('view-'+v)?.classList.add('active')
  document.querySelectorAll('.nav-item[data-view]').forEach(el=>el.classList.toggle('active',el.dataset.view===v))
  closeSidebar()
  if (v==='today')   renderToday()
  if (v==='log')     renderLog()
  if (v==='team')    renderTeam()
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
  document.querySelectorAll('.action-menu.open,.links-popover.open').forEach(m=>{if(m.id!==id)m.classList.remove('open')})
  document.getElementById(id)?.classList.toggle('open')
}
document.addEventListener('click', ()=>{
  document.querySelectorAll('.action-menu.open,.links-popover.open').forEach(m=>m.classList.remove('open'))
})

// ─── TODAY OVERVIEW ───────────────────────────────────────────
function renderToday() {
  const active     = jobs.filter(j=>!isInactiveType(j)&&j.status!=='submitted'&&j.status!=='approved')
  const overdue    = active.filter(isOverdue)
  const unassigned = active.filter(isUnassigned)
  const followUp   = active.filter(j=>isFollowUp(j)||isReminderDue(j))
  const staleComms = getStaleComms()
  const onTrack    = active.filter(j=>!isOverdue(j)&&!isUnassigned(j)&&!isFollowUp(j)&&!isReminderDue(j))
  const dueToday   = active.filter(j=>j.deadline&&j.deadline.startsWith(todayStr()))

  document.getElementById('today-stats').innerHTML = `
    <div class="today-stat stat-red"><div class="today-stat-label">Overdue</div><div class="today-stat-value">${overdue.length}</div><div class="today-stat-sub">past deadline</div></div>
    <div class="today-stat stat-yellow"><div class="today-stat-label">Unassigned</div><div class="today-stat-value">${unassigned.length}</div><div class="today-stat-sub">need assignment</div></div>
    <div class="today-stat stat-orange"><div class="today-stat-label">Follow-up / Reminder</div><div class="today-stat-value">${followUp.length+staleComms.length}</div><div class="today-stat-sub">${staleComms.length} contacts overdue</div></div>
    <div class="today-stat stat-green"><div class="today-stat-label">On track</div><div class="today-stat-value">${onTrack.length}</div><div class="today-stat-sub">${dueToday.length} due today</div></div>
  `

  let html=''
  if (overdue.length) html+=buildAlertSection('🔴 Overdue','red',overdue,
    j=>`${STATUSES[j.status]?.label||j.status} · ${accts[j.acct]?.name||''}${j.assigned?' · '+j.assigned:''}`,
    j=>j.deadline?formatDeadline(j.deadline):''
  )
  const unassOnly=unassigned.filter(j=>!isOverdue(j))
  if (unassOnly.length) html+=buildAlertSection('🟡 Unassigned','yellow',unassOnly,
    j=>`${JOB_TYPES[j.job_type]?.label||'No type'} · ${accts[j.acct]?.name||''}`,
    j=>j.deadline?formatDeadline(j.deadline):''
  )
  // Reminders
  const reminders=active.filter(j=>isReminderDue(j)&&!isOverdue(j)&&!isUnassigned(j)&&!isFollowUp(j))
  if (reminders.length) html+=buildAlertSection('⏰ Time reminder due','orange',reminders,
    j=>`${fmtTime(j.time_required_h,j.time_required_m)} task · ${accts[j.acct]?.name||''}${j.assigned?' · '+j.assigned:''}`,
    ()=>''
  )
  const fuOnly=followUp.filter(j=>!isReminderDue(j)&&!isOverdue(j)&&!isUnassigned(j))
  if (fuOnly.length) html+=buildAlertSection('🟠 Follow-up needed','orange',fuOnly,
    j=>`${STATUSES[j.status]?.label||j.status} · ${accts[j.acct]?.name||''}${j.assigned?' · '+j.assigned:''}`,
    ()=>''
  )
  if (staleComms.length) {
    html+=`<div class="attention-section"><div class="section-header"><span class="section-heading">🟠 Follow-up needed — contacts</span><span class="section-count">${staleComms.length}</span></div>`
    for (const c of staleComms) {
      html+=`<div class="alert-row alert-orange" onclick="showView('comms')"><div style="flex:1;min-width:0;"><div class="alert-client">${c.client}</div><div class="alert-detail">${c.platform} · last contact ${timeAgo(c.last_date)}</div></div></div>`
    }
    html+=`</div>`
  }
  if (!html) html=`<div class="empty" style="padding:40px 16px;"><div style="font-size:28px;margin-bottom:10px;">✅</div><div style="font-size:14px;font-weight:600;color:var(--text2);">All clear — nothing needs attention right now.</div></div>`
  document.getElementById('today-alerts').innerHTML=html
  renderTodayActivity()
}

function buildAlertSection(label,level,list,detailFn,metaFn) {
  if (!list.length) return ''
  let html=`<div class="attention-section"><div class="section-header"><span class="section-heading">${label}</span><span class="section-count">${list.length}</span></div>`
  for (const j of list) {
    html+=`<div class="alert-row alert-${level}" onclick="showView('tasks')"><div style="flex:1;min-width:0;"><div class="alert-client">${j.client}${j.product?` <span style="font-weight:400;color:var(--text3);font-size:11px;">· ${j.product}</span>`:''}</div><div class="alert-detail">${detailFn(j)}</div></div><span class="alert-meta">${metaFn(j)}</span></div>`
  }
  return html+`</div>`
}

function renderTodayActivity() {
  const visible = activityLog.filter(e=>!hiddenLogIds.has(e.id)).slice(0,10)
  document.getElementById('today-activity').innerHTML = visible.length
    ? visible.map(e=>{
        const j=jobs.find(x=>x.id===e.job_id)
        return `<div class="activity-entry"><div class="activity-dot"></div><div style="flex:1;min-width:0;"><span class="activity-actor">${e.actor}</span><span class="activity-action"> ${e.action}</span>${j?`<div class="activity-job">${j.client}${j.product?' · '+j.product:''}</div>`:''}</div><div class="activity-time">${timeAgo(e.created_at)}</div><button class="activity-remove" onclick="hideActivity('${e.id}')">×</button></div>`
      }).join('')
    : '<div style="color:var(--text3);font-size:13px;padding:12px 0;">No recent activity.</div>'
}
window.hideActivity = function(id) { hiddenLogIds.add(id); renderTodayActivity(); renderLog() }

// ─── Sidebar ──────────────────────────────────────────────────
function renderSidebar() {
  const footer=document.getElementById('sidebar-footer')
  if (!footer) return
  footer.innerHTML=accts.map((a,i)=>{
    const open=jobs.filter(j=>j.acct===i&&j.status!=='submitted'&&j.status!=='approved'&&!isInactiveType(j)).length
    return `<div class="sb-acct"><span class="sb-dot" style="background:${a.color};box-shadow:0 0 6px ${a.color}"></span><span>${a.name} · ${open} open</span></div>`
  }).join('')
  const overdueCount=jobs.filter(j=>!isInactiveType(j)&&isOverdue(j)).length
  const unassCount  =jobs.filter(j=>isUnassigned(j)).length
  const alertCount  =overdueCount+unassCount
  const badge=document.getElementById('today-badge')
  if (badge) {
    badge.textContent=alertCount; badge.style.display=alertCount?'inline-block':'none'
    badge.className='nav-badge '+(overdueCount?'nav-badge-red':'nav-badge-yellow')
  }
}

function renderMetrics() {
  const total =jobs.length
  const active=jobs.filter(j=>j.status!=='submitted'&&j.status!=='approved'&&!isInactiveType(j)).length
  const done  =jobs.filter(j=>j.status==='submitted'||j.status==='approved').length
  document.getElementById('metrics').innerHTML=`
    <div class="metric-card"><div class="metric-label">Total tasks</div><div class="metric-value">${total}</div></div>
    <div class="metric-card"><div class="metric-label">Active</div><div class="metric-value">${active}</div></div>
    <div class="metric-card"><div class="metric-label">Done</div><div class="metric-value">${done}</div></div>
  `
}

function renderAccounts() {
  document.getElementById('acctGrid').innerHTML=accts.map((a,i)=>{
    const aj  =jobs.filter(j=>j.acct===i)
    const open=aj.filter(j=>j.status!=='submitted'&&j.status!=='approved'&&!isInactiveType(j)).length
    return `<div class="acct-card"><div class="acct-bar" style="background:${a.color}"></div><div class="acct-glow" style="background:${a.color}"></div><div class="acct-name"><span class="acct-dot" style="background:${a.color};box-shadow:0 0 6px ${a.color}"></span>${a.name}</div><div class="acct-stat">${aj.length} total</div><div class="acct-open" style="color:${a.color}">${open}</div><div class="acct-stat">active</div></div>`
  }).join('')
}

// ─── RENDER TASKS ─────────────────────────────────────────────
function renderTabs() {
  const tabs=[{label:'All',val:-1},...accts.map((a,i)=>({label:a.name,val:i}))]
  document.getElementById('tabBar').innerHTML=tabs.map(t=>`<button class="tab ${activeTab===t.val?'active':''}" onclick="setTab(${t.val})">${t.label}</button>`).join('')
}

function renderFilterBar() {
  const used=[...new Set(jobs.map(j=>j.status))]
  const pills=[{val:'all',label:'All'},...used.map(s=>({val:s,label:STATUSES[s]?.label||s}))]
  document.getElementById('filterBar').innerHTML=`<span class="filter-label">Filter:</span>`+pills.map(p=>`<button class="fpill ${activeStatus===p.val?'active':''}" onclick="setFilter('${p.val}')">${p.label}</button>`).join('')
}

function commBadgesForJob(j) {
  if (isInactiveType(j)) return ''
  let b=''
  if (isFollowUp(j))     b+=`<span class="comm-badge cb-followup" onclick="toggleFollowUp('${j.id}')">🟠 Follow-up</span>`
  if (j.waiting_for_reply) b+=`<span class="comm-badge cb-waiting" onclick="toggleWaiting('${j.id}')">🟡 Waiting reply</span>`
  if (isReminderDue(j))  b+=`<span class="comm-badge" style="background:var(--orange-bg);color:var(--orange);border-color:var(--orange-border);">⏰ Reminder due</span>`
  const lc=clientLastContact(j.client)
  if (lc){const diff=Math.floor((new Date()-new Date(lc))/86400000);if(diff>inactivityDays)b+=`<span class="comm-badge cb-followup">📞 ${diff}d no contact</span>`}
  return b
}

function rowClass(j) {
  if (j.pinned&&!isInactiveType(j)) return 'row-pinned'
  if (isInactiveType(j)) return 'row-inactive'
  const heat=getHeat(j)
  if (heat!==null&&j.status!=='submitted'&&j.status!=='approved') {
    if (heat>=100) return 'row-heat-crit'
    if (heat>=80)  return 'row-heat-high'
    if (heat>=60)  return 'row-heat-mid'
  }
  const p=jobPriority(j)
  if (p<=1) return 'row-p0'
  if (p===2) return 'row-p1'
  if (p===3) return 'row-followup'
  return ''
}

function renderJobs() {
  let filtered=activeTab===-1?jobs:jobs.filter(j=>j.acct===activeTab)
  if (activeStatus!=='all') filtered=filtered.filter(j=>j.status===activeStatus)
  filtered=[...filtered].sort((a,b)=>jobPriority(a)-jobPriority(b))
  document.getElementById('resultCount').textContent=filtered.length?`${filtered.length} task${filtered.length!==1?'s':''}`:''

  document.getElementById('jobBody').innerHTML=filtered.length
    ? filtered.map(j=>{
        const a=accts[j.acct]||accts[0]
        const typeBadge=j.job_type?`<span class="jtype-${j.job_type}">${JOB_TYPES[j.job_type]?.label||j.job_type}</span>`:'<span style="color:var(--text3);font-size:11px;">—</span>'
        const assignCell=isInactiveType(j)?'<span style="color:var(--text3);font-size:11px;">—</span>'
          :(j.assigned?`<span class="assignee-tag">${j.assigned}</span>`:`<span class="unassigned-tag">⚠ Unassigned</span>`)
        const heat=getHeat(j)
        const timeCell=fmtTime(j.time_required_h,j.time_required_m)
          ?`<span class="time-badge">⏱ ${fmtTime(j.time_required_h,j.time_required_m)}</span>${heatBar(heat)}`
          :'<span style="color:var(--text3)">—</span>'
        const links=parseLinks(j.links)
        const linksBtnCls=links.length?'links-btn has-links':'links-btn'
        const isPinned=j.pinned&&!isInactiveType(j)
        return `<tr class="${rowClass(j)}">
          <td>
            <div class="client-name">${isPinned?'📌 ':''}${j.client}</div>
            ${j.product?`<div class="product-sub">${j.product}</div>`:''}
            <div class="job-comms-row">${commBadgesForJob(j)}</div>
          </td>
          <td>${typeBadge}</td>
          <td>${assignCell}</td>
          <td><span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;"><span style="width:7px;height:7px;border-radius:50%;background:${a.color};box-shadow:0 0 5px ${a.color};flex-shrink:0;"></span>${a.name}</span></td>
          <td>${j.deadline?`<span style="font-size:12px;">${formatDeadline(j.deadline)}</span><br>${isInactiveType(j)?'':daysLeft(j.deadline)}`:'<span style="color:var(--text3)">—</span>'}</td>
          <td><select class="status-select" onchange="updateStatus('${j.id}',this.value)">${statusOptions(j.status)}</select></td>
          <td>${timeCell}</td>
          <td>
            <div class="lp-wrap">
              <button class="${linksBtnCls}" onclick="toggleMenu(event,'lp-${j.id}')">🔗${links.length?` ${links.length}`:''}</button>
              <div class="links-popover" id="lp-${j.id}">
                <div class="lp-header">Links${links.length?` (${links.length})`:''}</div>
                <div class="lp-list" id="lplist-${j.id}">${renderLinkItems(j.id,links)}</div>
                <div class="lp-add-row">
                  <input type="text" id="lp-label-${j.id}" placeholder="Label (e.g. Drive folder)" />
                  <input type="text" id="lp-url-${j.id}" placeholder="https://..." />
                  <button class="lp-add-btn" onclick="addLink('${j.id}')">+ Add link</button>
                </div>
              </div>
            </div>
          </td>
          <td>
            <div class="action-menu-wrap">
              <button class="btn-action" onclick="toggleMenu(event,'jmenu-${j.id}')">•••</button>
              <div class="action-menu" id="jmenu-${j.id}">
                <div class="action-item" onclick="togglePin('${j.id}')">${isPinned?'📍 Unpin':'📌 Pin to top'}</div>
                <div class="action-item" onclick="openEditJob('${j.id}')">✏ Edit</div>
                <div class="action-item" onclick="openCommTracking('${j.id}')">💬 Comm tracking</div>
                <div class="action-item" onclick="openJobLog('${j.id}')">📋 Activity log</div>
                <div class="action-item action-item-danger" onclick="removeJob('${j.id}')">🗑 Delete</div>
              </div>
            </div>
          </td>
        </tr>`
      }).join('')
    : `<tr><td colspan="9"><div class="empty">No tasks match this filter.</div></td></tr>`
}

function renderLinkItems(jobId, links) {
  if (!links.length) return '<div class="lp-empty">No links yet</div>'
  return links.map((lk,i)=>`<div class="lp-item">
    <span class="lp-label" title="${lk.url}">${lk.label||lk.url}</span>
    <a class="lp-open" href="${lk.url}" target="_blank" rel="noopener">Open ↗</a>
    <button class="lp-del" onclick="removeLink('${jobId}',${i})">×</button>
  </div>`).join('')
}

window.addLink = async function(jobId) {
  const label = document.getElementById(`lp-label-${jobId}`)?.value.trim()
  const url   = document.getElementById(`lp-url-${jobId}`)?.value.trim()
  if (!url) { toast('Enter a URL','error'); return }
  const j     = jobs.find(x=>x.id===jobId); if (!j) return
  const links = parseLinks(j.links)
  links.push({ label: label||url, url })
  const newLinks = JSON.stringify(links)
  await supabase.from('jobs').update({ links: newLinks }).eq('id', jobId)
  jobs = jobs.map(x=>x.id===jobId?{...x,links:newLinks}:x)
  const listEl = document.getElementById(`lplist-${jobId}`)
  if (listEl) listEl.innerHTML = renderLinkItems(jobId, links)
  document.getElementById(`lp-label-${jobId}`).value=''
  document.getElementById(`lp-url-${jobId}`).value=''
  toast('Link added ✓')
}

window.removeLink = async function(jobId, idx) {
  const j=jobs.find(x=>x.id===jobId); if (!j) return
  const links=parseLinks(j.links)
  links.splice(idx,1)
  const newLinks=JSON.stringify(links)
  await supabase.from('jobs').update({ links: newLinks }).eq('id', jobId)
  jobs=jobs.map(x=>x.id===jobId?{...x,links:newLinks}:x)
  const listEl=document.getElementById(`lplist-${jobId}`)
  if (listEl) listEl.innerHTML=renderLinkItems(jobId,links)
  toast('Link removed')
}

window.setTab    = v=>{ activeTab=v;    renderTabs();      renderJobs() }
window.setFilter = v=>{ activeStatus=v; renderFilterBar(); renderJobs() }

// ─── Pin ──────────────────────────────────────────────────────
window.togglePin = async function(id) {
  document.querySelectorAll('.action-menu.open').forEach(m=>m.classList.remove('open'))
  const j=jobs.find(x=>x.id===id); if (!j) return
  const newPinned=!j.pinned
  await supabase.from('jobs').update({ pinned: newPinned }).eq('id', id)
  jobs=jobs.map(x=>x.id===id?{...x,pinned:newPinned}:x)
  renderJobs(); toast(newPinned?'📌 Pinned to top':'Unpinned')
}

// ─── Status update (with approved → task history) ─────────────
window.updateStatus = async function(id, status) {
  const j=jobs.find(x=>x.id===id); if (!j) return
  const updates={status, last_updated_at:nowStr()}
  if (status==='unassigned') updates.assigned=null
  // When approved, archive to task_history
  if (status==='approved'&&j.status!=='approved') {
    updates.approved_at=nowStr()
    await supabase.from('task_history').insert({
      client_name:   j.client,
      task_name:     j.client,
      product:       j.product,
      job_type:      j.job_type,
      assigned:      j.assigned,
      acct:          j.acct,
      time_required_h: j.time_required_h,
      time_required_m: j.time_required_m,
      approved_at:   nowStr(),
    })
    // Reload task history
    const { data: th } = await supabase.from('task_history').select('*').order('approved_at',{ascending:false})
    taskHistory = th || []
    toast('✅ Approved — moved to client history')
  }
  await supabase.from('jobs').update(updates).eq('id', id)
  jobs=jobs.map(x=>x.id===id?{...x,...updates}:x)
  renderMetrics(); renderAccounts(); renderFilterBar(); renderJobs(); renderSidebar(); renderToday()
  if (status!=='approved') toast('Status updated ✓')
}

// ─── Render Clients ───────────────────────────────────────────
function renderClients() {
  // Add client form selects
  const cAcctEl=document.getElementById('cAcct')
  if (cAcctEl) cAcctEl.innerHTML=acctOptions(0)

  document.getElementById('clientBody').innerHTML=clients.length
    ? clients.map(c=>{
        const a  =accts[c.acct]||accts[0]
        const lc =clientLastContact(c.name)
        // Task history for this client
        const hist=taskHistory.filter(h=>h.client_name.toLowerCase()===c.name.toLowerCase()).slice(0,4)
        const histHtml=hist.length
          ? `<div class="history-list">${hist.map(h=>`<div class="history-item"><div class="hi-dot"></div><div><div class="hi-name">${h.product||h.task_name}</div><div class="hi-meta">${h.job_type||''} ${h.assigned?' · '+h.assigned:''}</div></div><div class="hi-date">${h.approved_at?timeAgo(h.approved_at):''}</div></div>`).join('')}</div>`
          : '<div style="font-size:12px;color:var(--text3);padding:6px 14px;">No completed tasks yet.</div>'
        return `<tr>
          <td><div style="display:flex;align-items:center;gap:10px;"><div class="avatar">${initials(c.name)}</div><span class="client-name">${c.name}</span></div></td>
          <td><span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;"><span style="width:7px;height:7px;border-radius:50%;background:${a.color};flex-shrink:0;"></span>${a.name}</span></td>
          <td style="color:var(--text2);font-size:12px;max-width:160px;">${c.prefs||'—'}</td>
          <td>${lc?contactStatus(lc):'<span style="color:var(--text3);font-size:12px;">—</span>'}</td>
          <td>
            <div class="action-menu-wrap">
              <button class="btn-action" onclick="toggleMenu(event,'cmenu-${c.id}')">•••</button>
              <div class="action-menu" id="cmenu-${c.id}">
                <div class="action-item" onclick="openEditClient('${c.id}')">✏ Edit</div>
                <div class="action-item action-item-danger" onclick="confirmRemoveClient('${c.id}','${c.name.replace(/'/g,"\\'")}')">🗑 Delete</div>
              </div>
            </div>
          </td>
        </tr>
        <tr>
          <td colspan="5" style="padding:0;background:var(--bg3);">
            <div style="font-size:10px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:0.08em;padding:6px 14px 2px;">Task history</div>
            ${histHtml}
          </td>
        </tr>`
      }).join('')
    : `<tr><td colspan="5"><div class="empty">No clients yet. Add one below or create a task.</div></td></tr>`
}

// ─── Render Comms ─────────────────────────────────────────────
function renderComms() {
  const sorted=[...comms].sort((a,b)=>{if(!a.last_date)return 1;if(!b.last_date)return -1;return new Date(a.last_date)-new Date(b.last_date)})
  document.getElementById('commsBody').innerHTML=sorted.length
    ? sorted.map(c=>{
        let platforms=parsePlatforms(c.platforms)
        if (!platforms.length&&c.platform) platforms=[c.platform]
        const pills=platforms.map(p=>`<span class="platform-pill">${p}</span>`).join(' ')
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
                <div class="action-item" onclick="markToday('${c.id}')">✅ Mark today</div>
                <div class="action-item" onclick="openEditComm('${c.id}')">✏ Edit</div>
              </div>
            </div>
          </td>
        </tr>`
      }).join('')
    : `<tr><td colspan="6"><div class="empty">Contacts are added automatically when you add a task.</div></td></tr>`
}

// ─── Render Log ───────────────────────────────────────────────
function renderLog() {
  const el=document.getElementById('logFeed'); if (!el) return
  const visible=activityLog.filter(e=>!hiddenLogIds.has(e.id))
  if (!visible.length){el.innerHTML='<div class="empty">No activity yet.</div>';return}
  el.innerHTML=visible.map(e=>{
    const j=jobs.find(x=>x.id===e.job_id)
    return `<div class="activity-entry"><div class="activity-dot"></div><div style="flex:1;min-width:0;"><span class="activity-actor">${e.actor}</span><span class="activity-action"> ${e.action}</span>${j?`<div class="activity-job">${j.client}${j.product?' · '+j.product:''}</div>`:''}</div><div class="activity-time">${timeAgo(e.created_at)}</div><button class="activity-remove" onclick="hideActivity('${e.id}')" title="Hide">×</button></div>`
  }).join('')
}

// ─── Render Team ──────────────────────────────────────────────
function renderTeam() {
  const el=document.getElementById('teamList'); if (!el) return
  if (!teamMembers.length){el.innerHTML='<div class="empty">No team members yet. Add them in Settings.</div>';return}
  const month=thisMonth()
  const maxActive=Math.max(1,...teamMembers.map(m=>jobs.filter(j=>j.assigned===m&&j.status!=='submitted'&&j.status!=='approved'&&!isInactiveType(j)).length))
  el.innerHTML=teamMembers.map(m=>{
    const activeJobs=jobs.filter(j=>j.assigned===m&&j.status!=='submitted'&&j.status!=='approved'&&!isInactiveType(j))
    const submittedMo=jobs.filter(j=>j.assigned===m&&(j.status==='submitted'||j.status==='approved')&&(j.last_updated_at||'').startsWith(month)).length
    const overdueCount=activeJobs.filter(isOverdue).length
    const workload=Math.round((activeJobs.length/maxActive)*100)
    const hasJobs=activeJobs.length>0
    return `<div class="team-row ${hasJobs?'active-member':'inactive-member'}" onclick="showMemberHistory('${m}')">
      <div class="team-avatar ${hasJobs?'has-jobs':'no-jobs'}">${initials(m)}</div>
      <div style="flex:1;min-width:0;">
        <div class="team-name">${m}</div>
        <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:3px;">
          <span style="font-size:12px;color:var(--text2);"><span style="font-weight:600;color:var(--text);">${activeJobs.length}</span> active</span>
          <span style="font-size:12px;color:var(--text2);"><span style="font-weight:600;color:var(--text);">${submittedMo}</span> done this month</span>
          ${overdueCount?`<span style="font-size:12px;color:var(--red);"><span style="font-weight:700;">${overdueCount}</span> overdue</span>`:''}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <div style="width:60px;height:4px;background:var(--bg4);border-radius:99px;overflow:hidden;"><div style="height:100%;width:${workload}%;background:var(--accent);border-radius:99px;"></div></div>
        <span style="font-size:11px;color:var(--text3);font-family:var(--mono);">${activeJobs.length}</span>
      </div>
    </div>`
  }).join('')
}

window.showMemberHistory=function(name){
  const section=document.getElementById('teamMemberHistory'); if (!section) return
  section.style.display='block'
  document.getElementById('historyMemberName').textContent=name+' — task history'
  const memberJobs=jobs.filter(j=>j.assigned===name).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))
  document.getElementById('historyJobBody').innerHTML=memberJobs.length
    ? memberJobs.map(j=>{
        const a=accts[j.acct]||accts[0]
        return `<tr>
          <td class="client-name">${j.client}${j.product?`<div class="product-sub">${j.product}</div>`:''}</td>
          <td>${JOB_TYPES[j.job_type]?.label||'—'}</td>
          <td><span style="display:inline-flex;align-items:center;gap:5px;font-size:12px;"><span style="width:6px;height:6px;border-radius:50%;background:${a.color};"></span>${a.name}</span></td>
          <td><select class="status-select" disabled>${statusOptions(j.status)}</select></td>
          <td style="font-size:12px;color:var(--text3);">${j.created_at?timeAgo(j.created_at):'—'}</td>
        </tr>`
      }).join('')
    : `<tr><td colspan="5"><div class="empty">No tasks assigned to ${name}.</div></td></tr>`
}

// ─── Render Settings ──────────────────────────────────────────
function renderSettings() {
  const container=document.getElementById('teamMembersContainer')
  if (container) {
    if (!teamEditMode) {
      container.innerHTML=teamMembers.length
        ? `<div class="member-chips">${teamMembers.map(m=>`<span class="member-chip">${m}</span>`).join('')}</div>`
        : '<span style="color:var(--text3);font-size:13px;">No team members yet.</span>'
    } else {
      container.innerHTML=`<div class="member-chips">${
        teamMembers.map((m,i)=>`<span class="member-chip edit-mode">${m}<button class="member-chip-del" onclick="confirmRemoveMember(${i},'${m.replace(/'/g,"\\'")}')">×</button></span>`).join('')
      }</div>
      <div style="display:flex;gap:8px;margin-top:12px;align-items:center;">
        <input type="text" id="newMemberInput" placeholder="New member name" style="max-width:220px;" onkeydown="if(event.key==='Enter')addMember()" />
        <button class="btn btn-primary" onclick="addMember()">+ Add</button>
      </div>`
    }
    const editBtn=document.getElementById('teamEditBtn')
    if (editBtn){editBtn.textContent=teamEditMode?'Done':'✏ Edit team';editBtn.className=teamEditMode?'btn btn-primary':'btn btn-ghost'}
  }
  document.getElementById('acctList').innerHTML=accts.map((a,i)=>
    `<div class="acct-manage-row">
      <span style="width:12px;height:12px;border-radius:50%;background:${a.color};box-shadow:0 0 6px ${a.color};flex-shrink:0;display:inline-block;"></span>
      <span style="flex:1;font-weight:600;">${a.name}</span>
      <span style="font-size:12px;color:var(--text3);">${jobs.filter(j=>j.acct===i).length} tasks</span>
      ${accts.length>1?`<div class="action-menu-wrap"><button class="btn-action" onclick="toggleMenu(event,'amenu-${i}')">•••</button><div class="action-menu" id="amenu-${i}"><div class="action-item action-item-danger" onclick="confirmRemoveAcct(${i},'${a.name.replace(/'/g,"\\'")}')">🗑 Remove account</div></div></div>`:''}
    </div>`
  ).join('')
  const inp=document.getElementById('inactivityDaysInput'); if(inp) inp.value=inactivityDays
}

window.toggleTeamEdit=function(){teamEditMode=!teamEditMode;renderSettings()}

// ─── Confirm dialogs ──────────────────────────────────────────
window.confirmRemoveMember=function(i,name){
  if (!confirm(`Remove "${name}"?`)) return
  teamMembers.splice(i,1); saveSetting('team_members',teamMembers); renderSettings(); renderJobs(); toast('Removed')
}
window.confirmRemoveAcct=function(i,name){
  const cnt=jobs.filter(j=>j.acct===i).length
  if (cnt>0){const t=prompt(`"${name}" has ${cnt} tasks. Type the name to confirm:`);if(t!==name){toast('Name did not match','error');return}}
  else{if(!confirm(`Remove "${name}"?`))return}
  accts.splice(i,1); saveSetting('accounts',accts); renderAll(); toast('Account removed')
}
window.confirmRemoveClient=function(id,name){
  if(!confirm(`Delete client "${name}"?\n\nAlso removes their Communications entries.`))return
  removeClientById(id,name)
}

// ─── Comm Tracking ────────────────────────────────────────────
window.toggleWaiting=async function(id){
  const j=jobs.find(x=>x.id===id);if(!j)return
  const val=!j.waiting_for_reply
  await supabase.from('jobs').update({waiting_for_reply:val,last_updated_at:nowStr()}).eq('id',id)
  jobs=jobs.map(x=>x.id===id?{...x,waiting_for_reply:val}:x)
  renderJobs();renderSidebar();toast(val?'Marked: waiting for reply':'Cleared')
}
window.toggleFollowUp=async function(id){
  const j=jobs.find(x=>x.id===id);if(!j)return
  const val=!j.follow_up_needed
  await supabase.from('jobs').update({follow_up_needed:val,last_updated_at:nowStr()}).eq('id',id)
  jobs=jobs.map(x=>x.id===id?{...x,follow_up_needed:val}:x)
  if(!val)await logActivity(id,'follow-up completed')
  renderJobs();renderSidebar();renderToday();toast(val?'Follow-up flagged':'Follow-up cleared')
}
window.openCommTracking=function(id){
  document.querySelectorAll('.action-menu.open').forEach(m=>m.classList.remove('open'))
  const j=jobs.find(x=>x.id===id);if(!j)return
  document.getElementById('ct-id').value=id
  document.getElementById('ct-waiting').checked=!!j.waiting_for_reply
  document.getElementById('ct-followup').checked=!!j.follow_up_needed
  document.getElementById('ct-lastmsg').value=j.last_message_at?j.last_message_at.slice(0,16):''
  document.getElementById('ct-followupdate').value=j.followup_date||''
  document.getElementById('ct-title').textContent=`${j.client}${j.product?' · '+j.product:''}`
  document.getElementById('commTrackModal').style.display='flex'
}
window.closeCommTracking=function(){document.getElementById('commTrackModal').style.display='none'}
window.saveCommTracking=async function(){
  const id=document.getElementById('ct-id').value
  const wasFollowUp=jobs.find(j=>j.id===id)?.follow_up_needed
  const updates={
    waiting_for_reply:document.getElementById('ct-waiting').checked,
    follow_up_needed:document.getElementById('ct-followup').checked,
    last_message_at:document.getElementById('ct-lastmsg').value?new Date(document.getElementById('ct-lastmsg').value).toISOString():null,
    followup_date:document.getElementById('ct-followupdate').value||null,
    last_updated_at:nowStr(),
  }
  await supabase.from('jobs').update(updates).eq('id',id)
  jobs=jobs.map(j=>j.id===id?{...j,...updates}:j)
  if(wasFollowUp&&!updates.follow_up_needed)await logActivity(id,'follow-up completed')
  const j=jobs.find(x=>x.id===id)
  if(j&&updates.last_message_at){
    const mc=comms.find(c=>c.client.toLowerCase()===j.client.toLowerCase())
    if(mc){const nd=updates.last_message_at.slice(0,10);await supabase.from('comms').update({last_date:nd}).eq('id',mc.id);comms=comms.map(c=>c.id===mc.id?{...c,last_date:nd}:c)}
  }
  closeCommTracking();renderAll();toast('Communication tracking updated ✓')
}

// ─── Job Log ──────────────────────────────────────────────────
window.openJobLog=async function(id){
  document.querySelectorAll('.action-menu.open').forEach(m=>m.classList.remove('open'))
  const j=jobs.find(x=>x.id===id)
  document.getElementById('jlog-title').textContent=j?`${j.client}${j.product?' · '+j.product:''}`:''
  const {data}=await supabase.from('activity_log').select('*').eq('job_id',id).order('created_at',{ascending:false})
  document.getElementById('jlog-feed').innerHTML=(data||[]).length
    ?(data||[]).map(e=>`<div class="activity-entry"><div class="activity-dot"></div><div style="flex:1;"><span class="activity-actor">${e.actor}</span> <span class="activity-action">${e.action}</span></div><div class="activity-time">${timeAgo(e.created_at)}</div></div>`).join('')
    :'<div style="color:var(--text3);font-size:13px;padding:8px 0;">No activity yet.</div>'
  document.getElementById('jlog-note-id').value=id
  document.getElementById('jobLogModal').style.display='flex'
}
window.closeJobLog=function(){document.getElementById('jobLogModal').style.display='none'}
window.addJobNote=async function(){
  const id=document.getElementById('jlog-note-id').value
  const note=document.getElementById('jlog-note-text').value.trim();if(!note)return
  await logActivity(id,`note: "${note}"`)
  await supabase.from('jobs').update({last_updated_at:nowStr()}).eq('id',id)
  jobs=jobs.map(j=>j.id===id?{...j,last_updated_at:nowStr()}:j)
  document.getElementById('jlog-note-text').value='';openJobLog(id);toast('Note added ✓')
}

// ─── Add Task Modal ───────────────────────────────────────────
window.openAddJob=function(){
  document.getElementById('aj-client').innerHTML=clientOptions('')
  document.getElementById('aj-assigned').innerHTML=teamOptions('')
  document.getElementById('aj-acct').innerHTML=acctOptions(0)
  document.getElementById('aj-status').innerHTML=statusOptions('unassigned')
  document.getElementById('aj-jobtype').innerHTML=jobTypeOptions('')
  ;['aj-product','aj-notes','aj-trh','aj-trm','aj-reminder'].forEach(id=>{const el=document.getElementById(id);if(el)el.value=''})
  document.getElementById('aj-deadline').value=''
  document.getElementById('aj-assignedat').value=new Date().toISOString().slice(0,16)
  document.getElementById('addJobModal').style.display='flex'
}
window.closeAddJob=function(){document.getElementById('addJobModal').style.display='none'}
window.saveAddJob=async function(){
  const clientName=document.getElementById('aj-client').value
  if (!clientName){toast('Please select a client','error');return}
  const acctIdx=parseInt(document.getElementById('aj-acct').value)
  const dlRaw=document.getElementById('aj-deadline').value
  const aaRaw=document.getElementById('aj-assignedat').value
  const assigned=document.getElementById('aj-assigned').value||null
  let status=document.getElementById('aj-status').value
  if (assigned&&status==='unassigned') status='inprogress'
  if (!assigned&&status==='inprogress') status='unassigned'
  const row={
    client:clientName,
    product:document.getElementById('aj-product').value.trim()||null,
    assigned,acct:acctIdx,
    deadline:dlRaw?new Date(dlRaw).toISOString():null,
    status,
    job_type:document.getElementById('aj-jobtype').value||null,
    notes:document.getElementById('aj-notes').value.trim()||null,
    time_required_h:parseInt(document.getElementById('aj-trh').value)||0,
    time_required_m:parseInt(document.getElementById('aj-trm').value)||0,
    assigned_at:aaRaw?new Date(aaRaw).toISOString():nowStr(),
    reminder_hours:parseFloat(document.getElementById('aj-reminder').value)||null,
    links:'[]',
    last_updated_at:nowStr(),
  }
  const {data,error}=await supabase.from('jobs').insert(row).select().single()
  if (error){toast('Error adding task','error');return}
  jobs.push(data)
  await logActivity(data.id,'task created')
  // Auto-add to comms if not exists
  const existsM=comms.some(c=>c.client.toLowerCase()===clientName.toLowerCase())
  if (!existsM){
    const {data:md}=await supabase.from('comms').insert({client:clientName,platform:'Upwork',platforms:JSON.stringify(['Upwork']),handle:null,last_date:null}).select().single()
    if (md) comms.push(md)
  }
  closeAddJob();renderAll();toast('Task added ✓')
}

// ─── Add Client ───────────────────────────────────────────────
window.addClient=async function(){
  const name=document.getElementById('cName').value.trim()
  if (!name){toast('Please enter a client name','error');return}
  const acctIdx=parseInt(document.getElementById('cAcct').value)
  if (clients.some(c=>c.name.toLowerCase()===name.toLowerCase())){toast('Client already exists','error');return}
  const {data,error}=await supabase.from('clients').insert({name,acct:acctIdx,platform:'[]',prefs:null,last_job:null}).select().single()
  if (error){toast('Error adding client','error');return}
  clients.push(data)
  const existsM=comms.some(c=>c.client.toLowerCase()===name.toLowerCase())
  if (!existsM){
    const {data:md}=await supabase.from('comms').insert({client:name,platform:'Upwork',platforms:JSON.stringify(['Upwork']),handle:null,last_date:null}).select().single()
    if (md) comms.push(md)
  }
  ;['cName'].forEach(id=>document.getElementById(id).value='')
  renderClients();renderComms();toast('Client added ✓')
}

// ─── Edit Task ────────────────────────────────────────────────
window.openEditJob=function(id){
  document.querySelectorAll('.action-menu.open').forEach(m=>m.classList.remove('open'))
  const j=jobs.find(x=>x.id===id);if(!j)return
  document.getElementById('ej-id').value=j.id
  document.getElementById('ej-client').value=j.client||''
  document.getElementById('ej-product').value=j.product||''
  document.getElementById('ej-assigned').innerHTML=teamOptions(j.assigned||'')
  document.getElementById('ej-acct').innerHTML=acctOptions(j.acct)
  document.getElementById('ej-deadline').value=j.deadline?j.deadline.slice(0,16):''
  document.getElementById('ej-status').innerHTML=statusOptions(j.status)
  document.getElementById('ej-jobtype').innerHTML=jobTypeOptions(j.job_type||'')
  document.getElementById('ej-notes').value=j.notes||''
  document.getElementById('ej-trh').value=j.time_required_h||''
  document.getElementById('ej-trm').value=j.time_required_m||''
  document.getElementById('ej-assignedat').value=j.assigned_at?j.assigned_at.slice(0,16):''
  document.getElementById('ej-reminder').value=j.reminder_hours||''
  document.getElementById('editJobModal').style.display='flex'
}
window.closeEditJob=function(){document.getElementById('editJobModal').style.display='none'}
window.saveEditJob=async function(){
  const id=document.getElementById('ej-id').value
  const dlRaw=document.getElementById('ej-deadline').value
  const aaRaw=document.getElementById('ej-assignedat').value
  const wasUnassigned=jobs.find(j=>j.id===id)?.status==='unassigned'
  const assigned=document.getElementById('ej-assigned').value||null
  let status=document.getElementById('ej-status').value
  if (assigned&&status==='unassigned') status='inprogress'
  if (!assigned&&status==='inprogress') status='unassigned'
  const updates={
    client:document.getElementById('ej-client').value.trim(),
    product:document.getElementById('ej-product').value.trim()||null,
    assigned,acct:parseInt(document.getElementById('ej-acct').value),
    deadline:dlRaw?new Date(dlRaw).toISOString():null,
    status,
    job_type:document.getElementById('ej-jobtype').value||null,
    notes:document.getElementById('ej-notes').value.trim()||null,
    time_required_h:parseInt(document.getElementById('ej-trh').value)||0,
    time_required_m:parseInt(document.getElementById('ej-trm').value)||0,
    assigned_at:aaRaw?new Date(aaRaw).toISOString():null,
    reminder_hours:parseFloat(document.getElementById('ej-reminder').value)||null,
    last_updated_at:nowStr(),
  }
  if (!updates.client){toast('Client name required','error');return}
  await supabase.from('jobs').update(updates).eq('id',id)
  if (wasUnassigned&&assigned) await logActivity(id,`assigned to ${assigned}`)
  jobs=jobs.map(j=>j.id===id?{...j,...updates}:j)
  closeEditJob();renderAll();toast('Task updated ✓')
}

// ─── Edit Client ──────────────────────────────────────────────
window.openEditClient=function(id){
  document.querySelectorAll('.action-menu.open').forEach(m=>m.classList.remove('open'))
  const c=clients.find(x=>x.id===id);if(!c)return
  document.getElementById('ec-id').value=c.id
  document.getElementById('ec-name').value=c.name||''
  document.getElementById('ec-acct').innerHTML=acctOptions(c.acct)
  document.getElementById('ec-prefs').value=c.prefs||''
  document.getElementById('editClientModal').style.display='flex'
}
window.closeEditClient=function(){document.getElementById('editClientModal').style.display='none'}
window.saveEditClient=async function(){
  const id=document.getElementById('ec-id').value
  const updates={name:document.getElementById('ec-name').value.trim(),acct:parseInt(document.getElementById('ec-acct').value),prefs:document.getElementById('ec-prefs').value.trim()||null}
  if (!updates.name){toast('Client name required','error');return}
  await supabase.from('clients').update(updates).eq('id',id)
  clients=clients.map(c=>c.id===id?{...c,...updates}:c)
  closeEditClient();renderClients();renderJobs();toast('Client updated ✓')
}

// ─── Edit Comm ────────────────────────────────────────────────
window.openEditComm=function(id){
  document.querySelectorAll('.action-menu.open').forEach(m=>m.classList.remove('open'))
  const c=comms.find(x=>x.id===id);if(!c)return
  document.getElementById('em-id').value=c.id
  document.getElementById('em-client').value=c.client||''
  document.getElementById('em-handle').value=c.handle||''
  document.getElementById('em-date').value=c.last_date||''
  let plats=parsePlatforms(c.platforms);if(!plats.length&&c.platform)plats=[c.platform]
  renderPlatformMulti('em-platforms',plats)
  document.getElementById('editCommModal').style.display='flex'
}
window.closeEditComm=function(){document.getElementById('editCommModal').style.display='none'}
window.saveEditComm=async function(){
  const id=document.getElementById('em-id').value
  const platforms=getPlatformMultiValues('em-platforms')
  const updates={client:document.getElementById('em-client').value.trim(),platform:platforms[0]||'Upwork',platforms:JSON.stringify(platforms),handle:document.getElementById('em-handle').value.trim()||null,last_date:document.getElementById('em-date').value||null}
  if (!updates.client){toast('Client name required','error');return}
  await supabase.from('comms').update(updates).eq('id',id)
  comms=comms.map(c=>c.id===id?{...c,...updates}:c)
  closeEditComm();renderComms();renderClients();renderJobs();renderToday();toast('Contact updated ✓')
}

// ─── Multi-platform ───────────────────────────────────────────
function renderPlatformMulti(c,values){
  const el=document.getElementById(c);if(!el)return
  el._values=[...values]
  el.innerHTML=values.map((v,i)=>`<span class="pm-chip">${v}<button onclick="removePlatformChip('${c}',${i})">×</button></span>`).join('')+`<input class="pm-add-input" placeholder="Add platform + Enter" onkeydown="onPlatformInputKey(event,'${c}')" />`
}
function getPlatformMultiValues(c){return document.getElementById(c)?._values||[]}
window.removePlatformChip=function(c,i){const el=document.getElementById(c);if(!el)return;el._values.splice(i,1);renderPlatformMulti(c,el._values)}
window.onPlatformInputKey=function(e,c){
  if(e.key!=='Enter'&&e.key!==',')return;e.preventDefault()
  const val=e.target.value.trim();if(!val)return
  const el=document.getElementById(c)
  if(!el._values.includes(val)){el._values.push(val);renderPlatformMulti(c,el._values)}else e.target.value=''
}

// ─── Settings actions ─────────────────────────────────────────
window.addMember=async function(){
  const input=document.getElementById('newMemberInput');const name=input?.value?.trim();if(!name)return
  if(teamMembers.includes(name)){toast('Already exists','error');return}
  teamMembers.push(name);input.value='';await saveSetting('team_members',teamMembers);renderSettings();renderJobs();toast(`${name} added ✓`)
}
window.openAddAcct=function(){document.getElementById('acctModal').style.display='flex';selectedAcctColor=ACCT_COLORS[accts.length%ACCT_COLORS.length];renderSwatches()}
window.closeAcctModal=function(){document.getElementById('acctModal').style.display='none'}
function renderSwatches(){document.getElementById('colorSwatches').innerHTML=ACCT_COLORS.map(c=>`<div class="swatch ${c===selectedAcctColor?'selected':''}" style="background:${c};box-shadow:0 0 6px ${c}" onclick="selectColor('${c}')"></div>`).join('')}
window.selectColor=function(c){selectedAcctColor=c;renderSwatches()}
window.saveNewAcct=async function(){
  const name=document.getElementById('newAcctName').value.trim();if(!name){toast('Enter a name','error');return}
  accts.push({name,color:selectedAcctColor});document.getElementById('newAcctName').value=''
  await saveSetting('accounts',accts);closeAcctModal();renderAll();toast(`"${name}" added ✓`)
}
window.saveInactivityDays=async function(){
  const val=parseInt(document.getElementById('inactivityDaysInput')?.value)||3
  inactivityDays=Math.max(1,val);await saveSetting('inactivity_days',inactivityDays);toast(`Inactivity threshold: ${inactivityDays} days ✓`)
}

// ─── Task/Client/Comm actions ─────────────────────────────────
window.removeJob=async function(id){
  if(!confirm('Delete this task?\n\nCannot be undone.'))return
  await supabase.from('jobs').delete().eq('id',id)
  jobs=jobs.filter(x=>x.id!==id)
  renderAll();toast('Task deleted')
}

async function removeClientById(id,name){
  await supabase.from('clients').delete().eq('id',id)
  clients=clients.filter(c=>c.id!==id)
  const mc=comms.filter(c=>c.client.toLowerCase()===(name||'').toLowerCase())
  for(const x of mc)await supabase.from('comms').delete().eq('id',x.id)
  comms=comms.filter(c=>c.client.toLowerCase()!==(name||'').toLowerCase())
  renderClients();renderComms();renderJobs();toast('Client deleted')
}

window.markToday=async function(id){
  document.querySelectorAll('.action-menu.open').forEach(m=>m.classList.remove('open'))
  await supabase.from('comms').update({last_date:todayStr()}).eq('id',id)
  comms=comms.map(c=>c.id===id?{...c,last_date:todayStr()}:c)
  renderComms();renderClients();renderJobs();renderToday();toast('Last contact updated ✓')
}

// ─── Render All ───────────────────────────────────────────────
function renderAll(){
  renderMetrics();renderAccounts();renderTabs();renderFilterBar()
  renderJobs();renderClients();renderComms();renderSidebar();renderSettings();renderToday()
}

// ─── Mount ────────────────────────────────────────────────────
function mount(){
  document.getElementById('app').innerHTML=`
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
    <div class="nav-item" data-view="tasks" onclick="showView('tasks')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 7h6M5 10h4"/></svg>Tasks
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

    <!-- TASKS -->
    <div class="view" id="view-tasks">
      <div class="page-header">
        <div><div class="page-title">Tasks</div><div class="page-sub">Pin · Unassigned · Overdue · Reminder · Follow-up · Normal · Inactive</div></div>
        <button class="btn btn-primary" onclick="openAddJob()">+ Add task</button>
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
            <thead><tr><th>Task / Product</th><th>Type</th><th>Assigned to</th><th>Account</th><th>Deadline</th><th>Status</th><th>Time</th><th>Links</th><th></th></tr></thead>
            <tbody id="jobBody"></tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- CLIENTS -->
    <div class="view" id="view-clients">
      <div class="page-header">
        <div><div class="page-title">Clients</div><div class="page-sub">Client directory with task history</div></div>
      </div>
      <div class="card">
        <div class="table-wrap"><table>
          <thead><tr><th>Client</th><th>Account</th><th>Preferences</th><th>Contact status</th><th></th></tr></thead>
          <tbody id="clientBody"></tbody>
        </table></div>
        <div style="padding:12px 14px;background:var(--bg3);border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input type="text" id="cName" placeholder="New client name" style="max-width:180px;" onkeydown="if(event.key==='Enter')addClient()" />
          <select id="cAcct" style="max-width:130px;"></select>
          <button class="btn btn-primary" onclick="addClient()">+ Add client</button>
        </div>
      </div>
    </div>

    <!-- COMMS -->
    <div class="view" id="view-comms">
      <div class="page-header"><div><div class="page-title">Communications</div><div class="page-sub">Auto-managed via Tasks — mark today or edit via •••</div></div></div>
      <div class="card">
        <div class="table-wrap"><table>
          <thead><tr><th>Client</th><th>Platforms</th><th>Handle</th><th>Last contact</th><th>Status</th><th></th></tr></thead>
          <tbody id="commsBody"></tbody>
        </table></div>
      </div>
    </div>

    <!-- TEAM -->
    <div class="view" id="view-team">
      <div class="page-header"><div><div class="page-title">Team</div><div class="page-sub">Click a member to see their task history</div></div></div>
      <div style="background:var(--bg2);border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;margin-bottom:20px;" id="teamList"></div>
      <div id="teamMemberHistory" style="display:none;">
        <div class="card">
          <div class="card-header"><span class="card-title" id="historyMemberName">Task history</span></div>
          <div class="table-wrap"><table>
            <thead><tr><th>Client / Product</th><th>Type</th><th>Account</th><th>Status</th><th>Created</th></tr></thead>
            <tbody id="historyJobBody"></tbody>
          </table></div>
        </div>
      </div>
    </div>

    <!-- LOG -->
    <div class="view" id="view-log">
      <div class="page-header"><div><div class="page-title">Activity log</div></div></div>
      <div class="card"><div style="padding:6px 14px;" class="activity-feed" id="logFeed"></div></div>
    </div>

    <!-- SETTINGS -->
    <div class="view" id="view-settings">
      <div class="page-header"><div><div class="page-title">Settings</div><div class="page-sub">Synced across all devices</div></div></div>
      <div class="card" style="padding:22px;">
        <div style="margin-bottom:26px;">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
            <div><div class="card-title">Team members</div><div style="font-size:13px;color:var(--text2);margin-top:2px;">Click "Edit team" to add or remove.</div></div>
            <button class="btn btn-ghost" id="teamEditBtn" onclick="toggleTeamEdit()">✏ Edit team</button>
          </div>
          <div id="teamMembersContainer"></div>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:22px;margin-bottom:26px;">
          <div class="card-title" style="margin-bottom:6px;">Upwork accounts</div>
          <div id="acctList"></div>
          <button class="btn btn-primary" style="margin-top:10px;" onclick="openAddAcct()">+ Add account</button>
        </div>
        <div style="border-top:1px solid var(--border);padding-top:22px;">
          <div class="card-title" style="margin-bottom:6px;">Inactivity auto-flag</div>
          <div style="display:flex;gap:8px;align-items:center;margin-top:10px;">
            <input type="number" id="inactivityDaysInput" min="1" max="30" style="max-width:80px;" />
            <span style="font-size:13px;color:var(--text2);">days</span>
            <button class="btn btn-primary" onclick="saveInactivityDays()">Save</button>
          </div>
        </div>
      </div>
    </div>

  </main>
</div>

<!-- ADD TASK MODAL -->
<div class="modal-overlay" id="addJobModal" style="display:none;">
  <div class="modal" style="max-width:540px;">
    <div class="modal-title">Add new task</div>
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client</div><select id="aj-client"></select></div>
      <div class="field-group"><div class="field-label">Product / project</div><input type="text" id="aj-product" placeholder="e.g. Instagram Ad" /></div>
      <div class="field-group"><div class="field-label">Task type</div><select id="aj-jobtype"></select></div>
      <div class="field-group"><div class="field-label">Assigned to</div><select id="aj-assigned"></select></div>
      <div class="field-group"><div class="field-label">Account</div><select id="aj-acct"></select></div>
      <div class="field-group"><div class="field-label">Status</div><select id="aj-status"></select></div>
      <div class="field-group"><div class="field-label">Deadline (with time)</div><input type="datetime-local" id="aj-deadline" /></div>
      <div class="field-group"><div class="field-label">Assigned at</div><input type="datetime-local" id="aj-assignedat" /></div>
      <div class="field-group"><div class="field-label">Time required — Hours</div><input type="number" id="aj-trh" min="0" max="99" placeholder="0" /></div>
      <div class="field-group"><div class="field-label">Time required — Minutes</div><input type="number" id="aj-trm" min="0" max="59" placeholder="0" /></div>
      <div class="field-group"><div class="field-label">Reminder (hours before end)</div><input type="number" id="aj-reminder" min="0" step="0.5" placeholder="e.g. 1" /></div>
      <div class="field-group"><div class="field-label">Notes</div><input type="text" id="aj-notes" placeholder="Optional" /></div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-ghost" onclick="closeAddJob()">Cancel</button>
      <button class="btn btn-primary" onclick="saveAddJob()">Add task</button>
    </div>
  </div>
</div>

<!-- ADD ACCOUNT MODAL -->
<div class="modal-overlay" id="acctModal" style="display:none;">
  <div class="modal"><div class="modal-title">Add new account</div>
    <div class="field-group"><div class="field-label">Account name</div><input type="text" id="newAcctName" placeholder="e.g. Ahmed" onkeydown="if(event.key==='Enter')saveNewAcct()" /></div>
    <div class="field-label" style="margin-top:10px;">Pick a color</div><div class="color-swatches" id="colorSwatches"></div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeAcctModal()">Cancel</button><button class="btn btn-primary" onclick="saveNewAcct()">Add account</button></div>
  </div>
</div>

<!-- COMM TRACKING MODAL -->
<div class="modal-overlay" id="commTrackModal" style="display:none;">
  <div class="modal"><div class="modal-title">Communication tracking</div>
    <div style="font-size:13px;color:var(--text2);margin-bottom:14px;" id="ct-title"></div>
    <input type="hidden" id="ct-id" />
    <div style="display:flex;flex-direction:column;gap:12px;">
      <label style="display:flex;align-items:center;gap:10px;cursor:pointer;"><input type="checkbox" id="ct-waiting" style="width:16px;height:16px;flex:none;" /><div><div style="font-weight:600;font-size:13px;">Waiting for client reply</div><div style="font-size:12px;color:var(--text2);">Yellow badge on task row</div></div></label>
      <label style="display:flex;align-items:center;gap:10px;cursor:pointer;"><input type="checkbox" id="ct-followup" style="width:16px;height:16px;flex:none;" /><div><div style="font-weight:600;font-size:13px;">Follow-up needed</div><div style="font-size:12px;color:var(--text2);">Orange badge + alert in Today overview</div></div></label>
      <div class="field-group"><div class="field-label">Last message time (syncs to Communications)</div><input type="datetime-local" id="ct-lastmsg" /></div>
      <div class="field-group"><div class="field-label">Follow-up reminder date</div><input type="date" id="ct-followupdate" /></div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeCommTracking()">Cancel</button><button class="btn btn-primary" onclick="saveCommTracking()">Save</button></div>
  </div>
</div>

<!-- JOB LOG MODAL -->
<div class="modal-overlay" id="jobLogModal" style="display:none;">
  <div class="modal" style="max-width:460px;"><div class="modal-title">Activity log</div>
    <div style="font-size:13px;color:var(--text2);margin-bottom:12px;" id="jlog-title"></div>
    <input type="hidden" id="jlog-note-id" />
    <div class="activity-feed" id="jlog-feed" style="max-height:260px;overflow-y:auto;margin-bottom:14px;"></div>
    <div style="border-top:1px solid var(--border);padding-top:12px;"><div class="field-label">Add a note</div>
      <div style="display:flex;gap:8px;margin-top:5px;"><input type="text" id="jlog-note-text" placeholder="e.g. Client requested changes" onkeydown="if(event.key==='Enter')addJobNote()" /><button class="btn btn-primary" style="flex:none;" onclick="addJobNote()">Add</button></div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeJobLog()">Close</button></div>
  </div>
</div>

<!-- EDIT TASK MODAL -->
<div class="modal-overlay" id="editJobModal" style="display:none;">
  <div class="modal" style="max-width:540px;"><div class="modal-title">Edit task</div>
    <input type="hidden" id="ej-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="ej-client" /></div>
      <div class="field-group"><div class="field-label">Product / project</div><input type="text" id="ej-product" /></div>
      <div class="field-group"><div class="field-label">Task type</div><select id="ej-jobtype"></select></div>
      <div class="field-group"><div class="field-label">Assigned to</div><select id="ej-assigned"></select></div>
      <div class="field-group"><div class="field-label">Account</div><select id="ej-acct"></select></div>
      <div class="field-group"><div class="field-label">Status</div><select id="ej-status"></select></div>
      <div class="field-group"><div class="field-label">Deadline (with time)</div><input type="datetime-local" id="ej-deadline" /></div>
      <div class="field-group"><div class="field-label">Assigned at</div><input type="datetime-local" id="ej-assignedat" /></div>
      <div class="field-group"><div class="field-label">Time required — Hours</div><input type="number" id="ej-trh" min="0" max="99" /></div>
      <div class="field-group"><div class="field-label">Time required — Minutes</div><input type="number" id="ej-trm" min="0" max="59" /></div>
      <div class="field-group"><div class="field-label">Reminder (hours before end)</div><input type="number" id="ej-reminder" min="0" step="0.5" /></div>
      <div class="field-group full"><div class="field-label">Notes</div><input type="text" id="ej-notes" /></div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeEditJob()">Cancel</button><button class="btn btn-primary" onclick="saveEditJob()">Save changes</button></div>
  </div>
</div>

<!-- EDIT CLIENT MODAL -->
<div class="modal-overlay" id="editClientModal" style="display:none;">
  <div class="modal" style="max-width:420px;"><div class="modal-title">Edit client</div>
    <input type="hidden" id="ec-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="ec-name" /></div>
      <div class="field-group"><div class="field-label">Account</div><select id="ec-acct"></select></div>
      <div class="field-group full"><div class="field-label">Preferences / notes</div><input type="text" id="ec-prefs" /></div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeEditClient()">Cancel</button><button class="btn btn-primary" onclick="saveEditClient()">Save changes</button></div>
  </div>
</div>

<!-- EDIT COMM MODAL -->
<div class="modal-overlay" id="editCommModal" style="display:none;">
  <div class="modal" style="max-width:440px;"><div class="modal-title">Edit contact</div>
    <input type="hidden" id="em-id" />
    <div class="two-col">
      <div class="field-group"><div class="field-label">Client name</div><input type="text" id="em-client" /></div>
      <div class="field-group"><div class="field-label">Handle / contact</div><input type="text" id="em-handle" /></div>
      <div class="field-group full"><div class="field-label">Platforms (type + Enter)</div><div id="em-platforms" class="platform-multi"></div></div>
      <div class="field-group full"><div class="field-label">Last contact date</div><input type="date" id="em-date" /></div>
    </div>
    <div class="modal-actions"><button class="btn btn-ghost" onclick="closeEditComm()">Cancel</button><button class="btn btn-primary" onclick="saveEditComm()">Save changes</button></div>
  </div>
</div>

<div class="toast" id="toast"></div>
`

  // Add client form — populate acct select
  const cAcctEl=document.getElementById('cAcct')
  if (cAcctEl) cAcctEl.innerHTML=acctOptions(0)
}

// ─── Init ─────────────────────────────────────────────────────
async function init() {
  mount()
  showLoading('jobBody',9); showLoading('clientBody',5); showLoading('commsBody',6)
  await loadSettings()

  const [jr,cr,mr,lr,thr] = await Promise.all([
    supabase.from('jobs').select('*').order('created_at',{ascending:false}),
    supabase.from('clients').select('*').order('name'),
    supabase.from('comms').select('*').order('created_at',{ascending:false}),
    supabase.from('activity_log').select('*').order('created_at',{ascending:false}).limit(100),
    supabase.from('task_history').select('*').order('approved_at',{ascending:false}),
  ])

  if (jr.error){toast('Could not connect to database.','error');return}
  jobs        = jr.data  || []
  clients     = cr.data  || []
  comms       = mr.data  || []
  activityLog = lr.data  || []
  taskHistory = thr.data || []

  renderAll()
}

init()
