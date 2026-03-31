import { supabase } from './supabase.js'

// ─── Constants ────────────────────────────────────────────────
const ACCTS = [
  { name: 'Hamza', color: '#7c6af7' },
  { name: 'Faraz', color: '#34c97a' },
  { name: 'Irfan', color: '#f0a030' },
]

const STATUSES = {
  trial_ip:  { label: 'Trial in progress' },
  trial_sub: { label: 'Trial submitted'   },
  wip:       { label: 'Work in progress'  },
  review:    { label: 'In review'         },
  submitted: { label: 'Submitted'         },
  approved:  { label: 'Approved'          },
  waiting:   { label: 'Waiting for client'},
  completed: { label: 'Completed'         },
}

// ─── State ────────────────────────────────────────────────────
let jobs = [], clients = [], comms = []
let activeTab = -1, activeStatus = 'all', currentView = 'jobs'

// ─── Helpers ──────────────────────────────────────────────────
const today = () => new Date().toISOString().slice(0, 10)
const initials = n => n.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)

function daysLeft(d) {
  if (!d) return ''
  const diff = Math.ceil((new Date(d) - new Date()) / 86400000)
  if (diff < 0) return `<span class="overdue">${Math.abs(diff)}d overdue</span>`
  if (diff === 0) return `<span class="due-soon">Due today</span>`
  if (diff <= 2) return `<span class="due-soon">${diff}d left</span>`
  return `<span class="due-ok">${diff}d left</span>`
}

function contactAge(d) {
  if (!d) return '<span class="age-none">—</span>'
  const diff = Math.floor((new Date() - new Date(d)) / 86400000)
  if (diff === 0) return `<span class="age-fresh">Today</span>`
  if (diff <= 3) return `<span class="age-fresh">${diff}d ago</span>`
  if (diff <= 7) return `<span class="age-mid">${diff}d ago</span>`
  return `<span class="age-stale">${diff}d ago</span>`
}

function contactStatus(d) {
  if (!d) return '<span style="font-size:11px;color:var(--text3);">—</span>'
  const diff = Math.floor((new Date() - new Date(d)) / 86400000)
  if (diff <= 3) return `<span class="cs-active">Active</span>`
  if (diff <= 7) return `<span class="cs-soon">Follow up soon</span>`
  return `<span class="cs-stale">Needs follow-up</span>`
}

function toast(msg, type = 'default') {
  const t = document.getElementById('toast')
  t.textContent = msg
  t.style.borderColor = type === 'error' ? 'var(--red)' : 'var(--border2)'
  t.classList.add('show')
  setTimeout(() => t.classList.remove('show'), 2400)
}

function showLoading(tbodyId, cols) {
  document.getElementById(tbodyId).innerHTML =
    `<tr><td colspan="${cols}"><div class="loading"><div class="spinner"></div> Loading...</div></td></tr>`
}

// ─── View switching ───────────────────────────────────────────
window.showView = function(v) {
  currentView = v
  document.querySelectorAll('.view').forEach(el => el.classList.remove('active'))
  document.getElementById('view-' + v).classList.add('active')
  document.querySelectorAll('.nav-item').forEach((el, i) => {
    el.classList.toggle('active', ['jobs', 'clients', 'comms'][i] === v)
  })
}

// ─── Render: Metrics & Accounts ───────────────────────────────
function renderMetrics() {
  const total = jobs.length
  const active = jobs.filter(j => j.status !== 'completed').length
  const done = jobs.filter(j => j.status === 'completed').length
  document.getElementById('metrics').innerHTML = `
    <div class="metric-card"><div class="metric-label">Total jobs</div><div class="metric-value">${total}</div></div>
    <div class="metric-card"><div class="metric-label">Active</div><div class="metric-value">${active}</div></div>
    <div class="metric-card"><div class="metric-label">Completed</div><div class="metric-value">${done}</div></div>
  `
}

function renderAccounts() {
  document.getElementById('acctGrid').innerHTML = ACCTS.map((a, i) => {
    const aj = jobs.filter(j => j.acct === i)
    const open = aj.filter(j => j.status !== 'completed').length
    return `<div class="acct-card a${i}">
      <div class="acct-name"><span class="acct-dot" style="background:${a.color}"></span>${a.name}</div>
      <div class="acct-stat">${open} open job${open !== 1 ? 's' : ''}</div>
      <div class="acct-stat">${aj.length} total</div>
    </div>`
  }).join('')
  ACCTS.forEach((a, i) => {
    const open = jobs.filter(j => j.acct === i && j.status !== 'completed').length
    const el = document.getElementById(`sb-${a.name.toLowerCase()}`)
    if (el) el.textContent = `${a.name} · ${open} open`
  })
}

// ─── Render: Jobs ─────────────────────────────────────────────
function renderTabs() {
  const tabs = [{ label: 'All', val: -1 }, ...ACCTS.map((a, i) => ({ label: a.name, val: i }))]
  document.getElementById('tabBar').innerHTML = tabs.map(t =>
    `<button class="tab ${activeTab === t.val ? 'active' : ''}" onclick="setTab(${t.val})">${t.label}</button>`
  ).join('')
}

function renderFilterBar() {
  const used = [...new Set(jobs.map(j => j.status))]
  const pills = [{ val: 'all', label: 'All' }, ...used.map(s => ({ val: s, label: STATUSES[s]?.label || s }))]
  document.getElementById('filterBar').innerHTML =
    `<span class="filter-label">Filter:</span>` +
    pills.map(p => `<button class="fpill ${activeStatus === p.val ? 'active' : ''}" onclick="setFilter('${p.val}')">${p.label}</button>`).join('')
}

function renderJobs() {
  let filtered = activeTab === -1 ? jobs : jobs.filter(j => j.acct === activeTab)
  if (activeStatus !== 'all') filtered = filtered.filter(j => j.status === activeStatus)
  const count = filtered.length
  document.getElementById('resultCount').textContent = count ? `${count} job${count !== 1 ? 's' : ''}` : ''
  document.getElementById('jobBody').innerHTML = filtered.length
    ? filtered.map(j => `<tr>
        <td><div class="client-name">${j.client}</div>${j.product ? `<div class="product-sub">${j.product}</div>` : ''}</td>
        <td>${j.assigned ? `<span class="assignee-tag">${j.assigned}</span>` : '<span style="color:var(--text3)">—</span>'}</td>
        <td><span style="display:inline-flex;align-items:center;gap:6px;font-size:13px;">
          <span style="width:7px;height:7px;border-radius:50%;background:${ACCTS[j.acct].color};flex-shrink:0;"></span>
          ${ACCTS[j.acct].name}</span></td>
        <td>${j.deadline ? `<span style="font-size:13px;">${j.deadline.slice(5)}</span><br>${daysLeft(j.deadline)}` : '<span style="color:var(--text3)">—</span>'}</td>
        <td><select class="status-select" onchange="updateStatus('${j.id}', this.value)">
          ${Object.entries(STATUSES).map(([v, s]) => `<option value="${v}" ${j.status === v ? 'selected' : ''}>${s.label}</option>`).join('')}
        </select></td>
        <td><span class="note-cell">${j.notes || '<span style="color:var(--text3)">—</span>'}</span></td>
        <td><button class="btn-danger" onclick="removeJob('${j.id}')">remove</button></td>
      </tr>`).join('')
    : `<tr><td colspan="7"><div class="empty">No jobs match this filter.</div></td></tr>`
}

window.setTab = function(v) { activeTab = v; renderTabs(); renderJobs() }
window.setFilter = function(v) { activeStatus = v; renderFilterBar(); renderJobs() }

// ─── Render: Clients ──────────────────────────────────────────
function renderClients() {
  document.getElementById('clientBody').innerHTML = clients.length
    ? clients.map(c => `<tr>
        <td><div style="display:flex;align-items:center;gap:10px;">
          <div class="avatar">${initials(c.name)}</div>
          <span class="client-name">${c.name}</span></div></td>
        <td>${c.platform ? c.platform.split(',').map(p => `<span class="platform-pill">${p.trim()}</span>`).join('') : '—'}</td>
        <td><span style="display:inline-flex;align-items:center;gap:6px;font-size:13px;">
          <span style="width:7px;height:7px;border-radius:50%;background:${ACCTS[c.acct].color};flex-shrink:0;"></span>
          ${ACCTS[c.acct].name}</span></td>
        <td style="color:var(--text2);font-size:12.5px;max-width:200px;">${c.prefs || '—'}</td>
        <td style="color:var(--text2);font-size:12.5px;">${c.last_job || '—'}</td>
        <td><button class="btn-danger" onclick="removeClient('${c.id}')">remove</button></td>
      </tr>`).join('')
    : `<tr><td colspan="6"><div class="empty">No clients yet. Add one below.</div></td></tr>`
}

// ─── Render: Comms ────────────────────────────────────────────
function renderComms() {
  const sorted = [...comms].sort((a, b) => {
    if (!a.last_date) return 1
    if (!b.last_date) return -1
    return new Date(a.last_date) - new Date(b.last_date)
  })
  document.getElementById('commsBody').innerHTML = sorted.length
    ? sorted.map(c => `<tr>
        <td><div style="display:flex;align-items:center;gap:10px;">
          <div class="avatar">${initials(c.client)}</div>
          <span class="client-name">${c.client}</span></div></td>
        <td><span class="platform-pill p-${c.platform}">${c.platform}</span></td>
        <td style="color:var(--text2);font-size:12.5px;">${c.handle || '—'}</td>
        <td><div style="display:flex;align-items:center;gap:8px;">
          ${contactAge(c.last_date)}
          <button class="btn-today" onclick="markToday('${c.id}')">mark today</button>
        </div></td>
        <td>${contactStatus(c.last_date)}</td>
        <td><button class="btn-danger" onclick="removeComm('${c.id}')">remove</button></td>
      </tr>`).join('')
    : `<tr><td colspan="6"><div class="empty">No contacts yet. Add one below.</div></td></tr>`
}

// ─── Actions: Jobs ────────────────────────────────────────────
window.updateStatus = async function(id, status) {
  const { error } = await supabase.from('jobs').update({ status }).eq('id', id)
  if (error) { toast('Error updating status', 'error'); return }
  jobs = jobs.map(j => j.id === id ? { ...j, status } : j)
  renderMetrics(); renderAccounts(); renderFilterBar(); renderJobs()
  toast('Status updated')
}

window.removeJob = async function(id) {
  if (!confirm('Remove this job?')) return
  const { error } = await supabase.from('jobs').delete().eq('id', id)
  if (error) { toast('Error removing job', 'error'); return }
  jobs = jobs.filter(j => j.id !== id)
  renderAll(); toast('Job removed')
}

window.addJob = async function() {
  const client = document.getElementById('iClient').value.trim()
  if (!client) { toast('Please enter a client name', 'error'); return }
  const row = {
    client,
    product:  document.getElementById('iProduct').value.trim() || null,
    assigned: document.getElementById('iAssigned').value.trim() || null,
    acct:     parseInt(document.getElementById('iAcct').value),
    deadline: document.getElementById('iDeadline').value || null,
    status:   document.getElementById('iStatus').value,
    notes:    document.getElementById('iNotes').value.trim() || null,
  }
  const { data, error } = await supabase.from('jobs').insert(row).select().single()
  if (error) { toast('Error adding job', 'error'); return }
  jobs.push(data)
  ;['iClient','iProduct','iAssigned','iNotes'].forEach(id => document.getElementById(id).value = '')
  document.getElementById('iDeadline').value = ''
  renderAll(); toast('Job added ✓')
}

// ─── Actions: Clients ─────────────────────────────────────────
window.removeClient = async function(id) {
  if (!confirm('Remove this client?')) return
  const { error } = await supabase.from('clients').delete().eq('id', id)
  if (error) { toast('Error removing client', 'error'); return }
  clients = clients.filter(c => c.id !== id)
  renderClients(); toast('Client removed')
}

window.addClient = async function() {
  const name = document.getElementById('cName').value.trim()
  if (!name) { toast('Please enter a client name', 'error'); return }
  const row = {
    name,
    platform: document.getElementById('cPlatform').value.trim() || null,
    acct:     parseInt(document.getElementById('cAcct').value),
    prefs:    document.getElementById('cPrefs').value.trim() || null,
    last_job: document.getElementById('cLastJob').value.trim() || null,
  }
  const { data, error } = await supabase.from('clients').insert(row).select().single()
  if (error) { toast('Error adding client', 'error'); return }
  clients.push(data)
  ;['cName','cPlatform','cPrefs','cLastJob'].forEach(id => document.getElementById(id).value = '')
  renderClients(); toast('Client added ✓')
}

// ─── Actions: Comms ───────────────────────────────────────────
window.markToday = async function(id) {
  const { error } = await supabase.from('comms').update({ last_date: today() }).eq('id', id)
  if (error) { toast('Error updating', 'error'); return }
  comms = comms.map(c => c.id === id ? { ...c, last_date: today() } : c)
  renderComms(); toast('Last contact updated ✓')
}

window.removeComm = async function(id) {
  if (!confirm('Remove this contact?')) return
  const { error } = await supabase.from('comms').delete().eq('id', id)
  if (error) { toast('Error removing', 'error'); return }
  comms = comms.filter(c => c.id !== id)
  renderComms(); toast('Contact removed')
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
  if (error) { toast('Error adding contact', 'error'); return }
  comms.push(data)
  ;['mmClient','mmHandle','mmDate'].forEach(id => document.getElementById(id).value = '')
  renderComms(); toast('Contact added ✓')
}

// ─── Render All ───────────────────────────────────────────────
function renderAll() {
  renderMetrics()
  renderAccounts()
  renderTabs()
  renderFilterBar()
  renderJobs()
  renderClients()
  renderComms()
}

// ─── Initial Load ─────────────────────────────────────────────
async function loadAll() {
  showLoading('jobBody', 7)
  showLoading('clientBody', 6)
  showLoading('commsBody', 6)

  const [jobsRes, clientsRes, commsRes] = await Promise.all([
    supabase.from('jobs').select('*').order('created_at', { ascending: false }),
    supabase.from('clients').select('*').order('created_at', { ascending: false }),
    supabase.from('comms').select('*').order('created_at', { ascending: false }),
  ])

  if (jobsRes.error || clientsRes.error || commsRes.error) {
    toast('Could not connect to database. Check your env vars.', 'error')
    document.getElementById('jobBody').innerHTML =
      `<tr><td colspan="7"><div class="empty">⚠ Database not connected. See setup instructions.</div></td></tr>`
    return
  }

  jobs = jobsRes.data || []
  clients = clientsRes.data || []
  comms = commsRes.data || []
  renderAll()
}

// ─── Mount App ────────────────────────────────────────────────
document.getElementById('app').innerHTML = `
<div class="app">
  <aside class="sidebar">
    <div class="logo">
      <div class="logo-title">Freelance HQ</div>
      <div class="logo-sub">Hamza · Faraz · Irfan</div>
    </div>
    <div class="nav-section">Workspace</div>
    <div class="nav-item active" onclick="showView('jobs')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M5 7h6M5 10h4"/></svg>
      Jobs
    </div>
    <div class="nav-item" onclick="showView('clients')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="5" r="2.5"/><path d="M2.5 13c0-2.5 2.5-4 5.5-4s5.5 1.5 5.5 4"/></svg>
      Clients
    </div>
    <div class="nav-item" onclick="showView('comms')">
      <svg class="nav-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 3.5A1.5 1.5 0 013.5 2h9A1.5 1.5 0 0114 3.5v6A1.5 1.5 0 0112.5 11H9l-3 3v-3H3.5A1.5 1.5 0 012 9.5v-6z"/></svg>
      Communications
    </div>
    <div class="nav-section" style="margin-top:auto;">Accounts</div>
    <div class="sidebar-accounts">
      <div class="sb-acct"><span class="sb-dot" style="background:#7c6af7"></span><span id="sb-hamza">Hamza</span></div>
      <div class="sb-acct"><span class="sb-dot" style="background:#34c97a"></span><span id="sb-faraz">Faraz</span></div>
      <div class="sb-acct"><span class="sb-dot" style="background:#f0a030"></span><span id="sb-irfan">Irfan</span></div>
    </div>
  </aside>

  <main class="main">

    <div class="view active" id="view-jobs">
      <div class="page-header">
        <div><div class="page-title">Jobs</div><div class="page-sub">Track all active work across your accounts</div></div>
      </div>
      <div class="metrics" id="metrics"></div>
      <div class="acct-grid" id="acctGrid"></div>
      <div class="card">
        <div class="card-header">
          <div class="tab-bar" id="tabBar"></div>
          <div class="filter-bar" id="filterBar"></div>
          <span class="result-count" id="resultCount"></span>
        </div>
        <table>
          <thead><tr><th>Client / Product</th><th>Assigned to</th><th>Account</th><th>Deadline</th><th>Status</th><th>Notes</th><th></th></tr></thead>
          <tbody id="jobBody"></tbody>
        </table>
        <div class="form-row">
          <input type="text" id="iClient" placeholder="Client name" style="max-width:130px;" />
          <input type="text" id="iProduct" placeholder="Product / project" style="max-width:140px;" />
          <input type="text" id="iAssigned" placeholder="Assigned to" style="max-width:110px;flex:none;" />
          <select id="iAcct"><option value="0">Hamza</option><option value="1">Faraz</option><option value="2">Irfan</option></select>
          <input type="date" id="iDeadline" />
          <select id="iStatus">
            <option value="trial_ip">Trial in progress</option>
            <option value="trial_sub">Trial submitted</option>
            <option value="wip">Work in progress</option>
            <option value="review">In review</option>
            <option value="submitted">Submitted</option>
            <option value="approved">Approved</option>
            <option value="waiting">Waiting for client</option>
            <option value="completed">Completed</option>
          </select>
          <input type="text" id="iNotes" placeholder="Notes (optional)" style="max-width:150px;" />
          <button class="btn btn-primary" onclick="addJob()">+ Add job</button>
        </div>
      </div>
    </div>

    <div class="view" id="view-clients">
      <div class="page-header">
        <div><div class="page-title">Client directory</div><div class="page-sub">All your clients and their preferences</div></div>
      </div>
      <div class="card">
        <table>
          <thead><tr><th>Client</th><th>Platform</th><th>Account</th><th>Preferences</th><th>Last job</th><th></th></tr></thead>
          <tbody id="clientBody"></tbody>
        </table>
        <div class="form-row">
          <input type="text" id="cName" placeholder="Client name" style="max-width:140px;" />
          <input type="text" id="cPlatform" placeholder="Platform (e.g. Instagram)" style="max-width:170px;" />
          <select id="cAcct"><option value="0">Hamza</option><option value="1">Faraz</option><option value="2">Irfan</option></select>
          <input type="text" id="cPrefs" placeholder="Preferences / style notes" />
          <input type="text" id="cLastJob" placeholder="Last job" style="max-width:140px;flex:none;" />
          <button class="btn btn-primary" onclick="addClient()">+ Add client</button>
        </div>
      </div>
    </div>

    <div class="view" id="view-comms">
      <div class="page-header">
        <div><div class="page-title">Communications</div><div class="page-sub">Track client conversations across platforms</div></div>
      </div>
      <div class="card">
        <table>
          <thead><tr><th>Client</th><th>Platform</th><th>Handle / contact</th><th>Last contact</th><th>Status</th><th></th></tr></thead>
          <tbody id="commsBody"></tbody>
        </table>
        <div class="form-row">
          <input type="text" id="mmClient" placeholder="Client name" style="max-width:140px;" />
          <select id="mmPlatform">
            <option value="WhatsApp">WhatsApp</option>
            <option value="Discord">Discord</option>
            <option value="Email">Email</option>
            <option value="Slack">Slack</option>
          </select>
          <input type="text" id="mmHandle" placeholder="Handle / number / email" />
          <input type="date" id="mmDate" />
          <button class="btn btn-primary" onclick="addComm()">+ Add</button>
        </div>
      </div>
    </div>

  </main>
</div>
<div class="toast" id="toast"></div>
`

loadAll()
