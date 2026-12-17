// Hydrogen - Multi-Club Organizer, Event Manager & Gate Scanner Portal

let currentAdmin = null; // { email, name, role, club_id, clubs }
let allClubs = [];
let managedEvents = [];
let activeEventId = null;
let eventRegistrations = [];
let adminRealtimeChannel = null;
let html5QrScanner = null;
let isScannerRunning = false;
let isProcessingScan = false;
let audioCtx = null;
let recentScans = [];
let editingEventId = null;
let modalQrTypes = [{ key: 'entry', label: 'Entry QR' }];
let payEditEventId = null;

function isValidCloudinaryUrl(url) {
  return /^https:\/\/res\.cloudinary\.com\/.+/i.test(String(url || '').trim());
}

function normalizeQrKey(label) {
  const clean = String(label || '').trim().toLowerCase();
  if (clean === 'entry' || clean === 'entry qr') return 'entry';
  return clean.replace(/[^a-z0-9]+/g, '_').replace(/(^_|_$)/g, '') || 'qr_' + Math.random().toString(36).slice(2, 6);
}

function getEventQrTypes(ev) {
  const raw = ev?.qr_types;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map(item => {
      if (typeof item === 'string') return { key: normalizeQrKey(item), label: item };
      return { key: item.key || normalizeQrKey(item.label), label: item.label || item.key || 'Entry QR' };
    });
  }
  return [{ key: 'entry', label: 'Entry QR' }];
}

function getActiveEvent() {
  return managedEvents.find(e => e.id === activeEventId) || null;
}

function getAttendanceList(reg) {
  if (!reg || !reg.attendance) return [];
  return Array.isArray(reg.attendance) ? reg.attendance : [reg.attendance];
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '') + '-' + Math.random().toString(36).substring(2, 6);
}

// DOM Elements
const adminLoginSection = document.getElementById('adminLoginSection');
const adminDashboardSection = document.getElementById('adminDashboardSection');
const adminGoogleSignInBtn = document.getElementById('adminGoogleSignInBtn');
const adminUnauthorizedBox = document.getElementById('adminUnauthorizedBox');
const adminUnauthorizedMsg = document.getElementById('adminUnauthorizedMsg');
const adminSwitchAccountBtn = document.getElementById('adminSwitchAccountBtn');
const adminAlert = document.getElementById('adminAlert');
const adminControls = document.getElementById('adminControls');
const adminLogoutBtn = document.getElementById('adminLogoutBtn');
const adminRoleBadge = document.getElementById('adminRoleBadge');
const activeEventSelect = document.getElementById('activeEventSelect');

function showAdminAlert(message, type = 'info') {
  adminAlert.className = 'max-w-2xl mx-auto mt-4 px-4 py-2.5 rounded-lg text-xs flex items-start space-x-2.5 border transition-all';
  let iconHtml = '<i class="ph ph-info text-sm mt-0.5 text-zinc-400"></i>';
  if (type === 'error') {
    adminAlert.classList.add('bg-rose-950/40', 'border-rose-900/60', 'text-rose-200');
    iconHtml = '<i class="ph ph-warning-circle text-sm text-rose-400 mt-0.5"></i>';
  } else if (type === 'success') {
    adminAlert.classList.add('bg-emerald-950/40', 'border-emerald-900/60', 'text-emerald-200');
    iconHtml = '<i class="ph ph-check-circle text-sm text-emerald-400 mt-0.5"></i>';
  } else {
    adminAlert.classList.add('bg-zinc-900', 'border-zinc-800', 'text-zinc-300');
  }
  adminAlert.innerHTML = `${iconHtml}<span>${escapeHtml(message)}</span>`;
  adminAlert.classList.remove('hidden');
  setTimeout(() => adminAlert.classList.add('hidden'), 5000);
}

function initAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
}

function playSuccessChime() {
  try {
    initAudio();
    const now = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(660, now);
    g.gain.setValueAtTime(0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    o.connect(g);
    g.connect(audioCtx.destination);
    o.start(now);
    o.stop(now + 0.3);
  } catch (e) {}
}

function playErrorBuzzer() {
  try {
    initAudio();
    const now = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(140, now);
    g.gain.setValueAtTime(0.25, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    o.connect(g);
    g.connect(audioCtx.destination);
    o.start(now);
    o.stop(now + 0.35);
  } catch (e) {}
}

function showLogin() {
  adminLoginSection.classList.remove('hidden');
  adminDashboardSection.classList.add('hidden');
  adminControls.classList.add('hidden');
  adminControls.classList.remove('flex');
}

function showDashboard() {
  adminLoginSection.classList.add('hidden');
  adminDashboardSection.classList.remove('hidden');
  adminControls.classList.remove('hidden');
  adminControls.classList.add('flex');
}

function resetAdminState() {
  currentAdmin = null;
  if (adminRealtimeChannel && supabase) {
    supabase.removeChannel(adminRealtimeChannel);
    adminRealtimeChannel = null;
  }
}

async function checkAdminSession() {
  localStorage.removeItem('admin_logged_in');
  if (!supabase) { showLogin(); return; }

  try {
    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get('code');
    if (code) {
      await supabase.auth.exchangeCodeForSession(code);
      history.replaceState(null, '', window.location.pathname);
    }

    const hash = window.location.hash || '';
    if (hash.includes('access_token=')) {
      const hp = new URLSearchParams(hash.substring(1));
      const accessToken = hp.get('access_token');
      const refreshToken = hp.get('refresh_token');
      if (accessToken) {
        await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken || '' });
      }
      history.replaceState(null, '', window.location.pathname);
    }

    supabase.auth.onAuthStateChange(async (event) => {
      if (event === 'SIGNED_OUT') {
        resetAdminState();
        showLogin();
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        await verifyAdminAndLoad();
      }
    });

    await verifyAdminAndLoad();
  } catch (err) {
    console.error('Admin auth error:', err);
    resetAdminState();
    showLogin();
  }
}

async function verifyAdminAndLoad() {
  const { data: { user }, error: userErr } = await supabase.auth.getUser();
  if (userErr || !user || !user.email) {
    resetAdminState();
    adminUnauthorizedBox?.classList.add('hidden');
    showLogin();
    return;
  }

  const email = user.email.toLowerCase().trim();
  const { data: adminRow, error: adminErr } = await supabase
    .from('admin_users')
    .select('*, clubs(id, name)')
    .ilike('email', email)
    .maybeSingle();

  if (adminErr || !adminRow) {
    resetAdminState();
    showLogin();
    if (adminUnauthorizedBox && adminUnauthorizedMsg) {
      adminUnauthorizedMsg.textContent = `Signed in as ${email}, which is not authorized as a Club President or Organizer.`;
      adminUnauthorizedBox.classList.remove('hidden');
    }
    return;
  }

  adminUnauthorizedBox?.classList.add('hidden');
  const alreadyLoaded = currentAdmin && currentAdmin.email === adminRow.email;
  currentAdmin = adminRow;

  const canManage = adminRow.role === 'super_admin' || adminRow.role === 'club_president';

  if (adminRoleBadge) {
    if (adminRow.role === 'super_admin') {
      adminRoleBadge.textContent = 'SUPER ADMIN';
    } else if (adminRow.role === 'club_president') {
      adminRoleBadge.textContent = `${adminRow.clubs?.name || 'CLUB'} PRESIDENT`;
    } else {
      adminRoleBadge.textContent = `${adminRow.clubs?.name || 'CLUB'} GATE STAFF`;
    }
  }

  document.getElementById('openCreateEventModalBtn')?.classList.toggle('hidden', !canManage);
  document.getElementById('tabEventsBtn')?.classList.toggle('hidden', !canManage);
  document.getElementById('tabPaymentsBtn')?.classList.toggle('hidden', !canManage);
  document.getElementById('tabPresidentsBtn')?.classList.toggle('hidden', adminRow.role !== 'super_admin');

  showDashboard();
  if (!alreadyLoaded) {
    await loadClubs();
    await loadManagedEvents();
    if (adminRow.role === 'super_admin') {
      await loadPresidentsList();
      await loadPortalSettings();
    }
    setupRealtimeSubscription();
  }
}

function signInAdminWithGoogle() {
  if (!supabase) return;
  const redirectUrl = window.location.origin + window.location.pathname;
  if (adminGoogleSignInBtn) {
    adminGoogleSignInBtn.disabled = true;
    adminGoogleSignInBtn.innerHTML = '<i class="ph-bold ph-spinner animate-spin text-lg text-indigo-600"></i><span class="text-slate-700">Redirecting to Google...</span>';
  }
  window.location.href = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectUrl)}`;
}

async function handleAdminLogout() {
  await stopCamera();
  if (supabase) await supabase.auth.signOut();
  resetAdminState();
  adminUnauthorizedBox?.classList.add('hidden');
  showLogin();
}

async function loadClubs() {
  const { data } = await supabase.from('clubs').select('*').order('id');
  allClubs = data || [];

  const evClubSelect = document.getElementById('evClubId');
  if (evClubSelect) {
    const clubsForUser = currentAdmin.role === 'super_admin'
      ? allClubs
      : allClubs.filter(c => c.id === currentAdmin.club_id);
    evClubSelect.innerHTML = clubsForUser.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  }

  const presClubSelect = document.getElementById('presClubId');
  if (presClubSelect) {
    presClubSelect.innerHTML = allClubs.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  }
}

async function loadManagedEvents() {
  let query = supabase.from('events').select('*, clubs(id, name)').order('start_time', { ascending: true });
  if (currentAdmin.role !== 'super_admin' && currentAdmin.club_id) {
    query = query.eq('club_id', currentAdmin.club_id);
  }
  const { data } = await query;
  managedEvents = data || [];

  if (activeEventSelect) {
    if (managedEvents.length === 0) {
      activeEventSelect.innerHTML = '<option value="">No events yet — click + Create Event</option>';
      activeEventId = null;
    } else {
      activeEventSelect.innerHTML = managedEvents.map(ev =>
        `<option value="${escapeHtml(ev.id)}">[${escapeHtml(ev.clubs?.name || 'Club')}] ${escapeHtml(ev.title)}</option>`
      ).join('');
      if (!activeEventId || !managedEvents.some(e => e.id === activeEventId)) {
        activeEventId = managedEvents[0].id;
      }
      activeEventSelect.value = activeEventId;
    }
  }

  populateScannerQrSelect();
  renderPaymentReceiverCard();
  renderAdminEventsGrid();
  await loadActiveEventRegistrations();
}

function populateScannerQrSelect() {
  const sel = document.getElementById('scannerQrTypeSelect');
  if (!sel) return;
  const ev = getActiveEvent();
  const qrTypes = getEventQrTypes(ev);
  const prev = sel.value;
  sel.innerHTML = qrTypes.map(q => `<option value="${escapeHtml(q.key)}">${escapeHtml(q.label)}</option>`).join('');
  if (prev && qrTypes.some(q => q.key === prev)) {
    sel.value = prev;
  }
}

function renderPaymentReceiverCard() {
  const ev = getActiveEvent();
  const nameEl = document.getElementById('payCardPayeeName');
  const upiEl = document.getElementById('payCardUpiId');
  const qrBox = document.getElementById('payCardQrBox');
  const editBtn = document.getElementById('openEditPaymentBtn');
  if (!nameEl || !upiEl || !qrBox) return;

  if (!ev) {
    nameEl.textContent = 'No Active Event';
    upiEl.textContent = '—';
    qrBox.innerHTML = '<i class="ph ph-qr-code text-xl text-zinc-500"></i>';
    if (editBtn) editBtn.disabled = true;
    return;
  }
  if (editBtn) editBtn.disabled = false;

  const fallbackName = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.upiPayeeName) || 'Default Receiver';
  const fallbackUpi = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.upiId) || 'Not configured';
  nameEl.textContent = ev.payment_payee_name || fallbackName;
  upiEl.textContent = ev.upi_id || fallbackUpi;

  if (ev.payment_qr_url) {
    qrBox.innerHTML = `<img src="${escapeHtml(ev.payment_qr_url)}" alt="Payment QR" class="w-full h-full object-cover bg-white">`;
  } else {
    qrBox.innerHTML = '<i class="ph ph-qr-code text-xl text-zinc-500"></i>';
  }
}

async function loadActiveEventRegistrations() {
  if (!activeEventId) {
    eventRegistrations = [];
    updateStatsAndTables();
    return;
  }

  const { data, error } = await supabase
    .from('registrations')
    .select('*, attendees(*), teams(team_name, join_code), attendance(*)')
    .eq('event_id', activeEventId)
    .order('registered_at', { ascending: false });

  if (error) {
    console.error('Load registrations error:', error);
    return;
  }
  eventRegistrations = data || [];
  updateStatsAndTables();
}

function updateStatsAndTables() {
  const total = eventRegistrations.length;
  const activeQrKey = document.getElementById('scannerQrTypeSelect')?.value || getEventQrTypes(getActiveEvent())[0]?.key || 'entry';
  const present = eventRegistrations.filter(r => getAttendanceList(r).some(a => (a.qr_type || 'entry') === activeQrKey)).length;
  const pending = Math.max(0, total - present);
  const rate = total > 0 ? Math.round((present / total) * 100) : 0;

  document.getElementById('statTotal').textContent = total;
  document.getElementById('statPresent').textContent = present;
  document.getElementById('statPending').textContent = pending;
  document.getElementById('statRate').textContent = `${rate}%`;

  const pendingPayCount = eventRegistrations.filter(r => r.payment_status === 'pending_verification').length;
  const payBadge = document.getElementById('pendingPaymentsCountBadge');
  if (payBadge) {
    if (pendingPayCount > 0) {
      payBadge.textContent = pendingPayCount;
      payBadge.classList.remove('hidden');
    } else {
      payBadge.classList.add('hidden');
    }
  }

  renderPaymentsTable();
  renderDatasheetTable();
}

function renderAdminEventsGrid() {
  const grid = document.getElementById('adminEventsGrid');
  if (!grid) return;
  if (managedEvents.length === 0) {
    grid.innerHTML = '<div class="col-span-full solid-card rounded-xl p-8 text-center text-xs text-zinc-500">No events created yet. Click "+ Create Event" to publish your first club event.</div>';
    return;
  }

  const isSuperAdmin = currentAdmin?.role === 'super_admin';
  grid.innerHTML = managedEvents.map(ev => {
    const dateStr = new Date(ev.start_time).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const isSelected = ev.id === activeEventId;
    const qrList = getEventQrTypes(ev);
    return `
      <div class="solid-card rounded-xl p-4 space-y-3 border ${isSelected ? 'border-indigo-500/60' : 'border-zinc-800'}">
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="text-[10px] font-semibold uppercase tracking-wider text-indigo-400">${escapeHtml(ev.clubs?.name || 'Club')}</span>
            <h4 class="text-sm font-semibold text-zinc-100 mt-0.5">${escapeHtml(ev.title)}</h4>
            <p class="text-[11px] text-zinc-500 mt-0.5">${escapeHtml(dateStr)} &bull; ${escapeHtml(ev.venue || 'Campus')}</p>
          </div>
          <span class="px-2 py-0.5 rounded text-[10px] font-medium ${ev.registration_open ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/50' : 'bg-rose-950/60 text-rose-400 border border-rose-800/50'}">
            ${ev.registration_open ? 'OPEN' : 'PAUSED'}
          </span>
        </div>
        <div class="text-[11px] text-zinc-400 flex items-center justify-between">
          <span>Format: ${escapeHtml(ev.participation_type)} (${ev.min_team_size}-${ev.max_team_size})</span>
          <span>PW: ₹${escapeHtml(ev.pw_fee)} / Guest: ₹${escapeHtml(ev.guest_fee)}</span>
        </div>
        <div class="flex flex-wrap gap-1">
          ${qrList.map(q => `<span class="px-1.5 py-0.5 rounded text-[10px] bg-zinc-800/80 text-zinc-300 border border-zinc-700/60">${escapeHtml(q.label)}</span>`).join('')}
        </div>
        <div class="flex flex-wrap gap-1.5 pt-2 border-t border-zinc-800">
          <button type="button" onclick="selectActiveEvent('${escapeHtml(ev.id)}')" class="btn-secondary flex-1 py-1.5 rounded-lg text-xs font-medium">${isSelected ? 'Selected' : 'Manage Gate'}</button>
          <button type="button" onclick="openEditEventModal('${escapeHtml(ev.id)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-600/20 text-indigo-300 border border-indigo-700/50 hover:bg-indigo-600/30" title="Edit event">Edit</button>
          <button type="button" onclick="openEditPaymentModal('${escapeHtml(ev.id)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-600/20 text-amber-300 border border-amber-700/50 hover:bg-amber-600/30" title="Edit payment details"><i class="ph ph-currency-inr"></i></button>
          <button type="button" onclick="toggleEventOpen('${escapeHtml(ev.id)}', ${ev.registration_open ? 'false' : 'true'})" class="px-2.5 py-1.5 rounded-lg text-xs font-medium ${ev.registration_open ? 'bg-rose-600/20 text-rose-400 border border-rose-800/50' : 'bg-emerald-600/20 text-emerald-400 border border-emerald-800/50'}">
            ${ev.registration_open ? 'Pause' : 'Resume'}
          </button>
          ${isSuperAdmin ? `<button type="button" onclick="deleteEvent('${escapeHtml(ev.id)}')" class="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-950/60 hover:bg-rose-900/60 text-rose-400 border border-rose-800/50 transition-colors" title="Delete event"><i class="ph-bold ph-trash"></i></button>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

window.selectActiveEvent = async function (eventId) {
  activeEventId = eventId;
  if (activeEventSelect) activeEventSelect.value = eventId;
  populateScannerQrSelect();
  renderPaymentReceiverCard();
  renderAdminEventsGrid();
  await loadActiveEventRegistrations();
  switchTab('scanner');
};

window.toggleEventOpen = async function (eventId, nextOpen) {
  const { error } = await supabase.from('events').update({ registration_open: nextOpen }).eq('id', eventId);
  if (error) { showAdminAlert(error.message, 'error'); return; }
  showAdminAlert(`Event registrations ${nextOpen ? 'resumed' : 'paused'}.`, 'success');
  await loadManagedEvents();
};

window.deleteEvent = async function (eventId) {
  if (currentAdmin?.role !== 'super_admin') {
    showAdminAlert('Only Super Admin can delete events.', 'error');
    return;
  }
  const ev = managedEvents.find(e => e.id === eventId);
  const title = ev?.title || 'this event';
  if (!confirm(`Delete "${title}"? This will permanently remove the event along with its teams, registrations, and attendance records.`)) return;

  const { error } = await supabase.from('events').delete().eq('id', eventId);
  if (error) { showAdminAlert(error.message, 'error'); return; }

  if (activeEventId === eventId) activeEventId = null;
  showAdminAlert(`Event "${title}" deleted.`, 'info');
  await loadManagedEvents();
};

function renderModalQrTypes() {
  const box = document.getElementById('evQrTypesList');
  if (!box) return;
  box.innerHTML = modalQrTypes.map((q, idx) => `
    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[11px] font-medium">
      <span>${escapeHtml(q.label)}</span>
      ${modalQrTypes.length > 1 ? `<button type="button" onclick="removeModalQrType(${idx})" class="text-indigo-300 hover:text-rose-400 ml-0.5">&times;</button>` : ''}
    </span>
  `).join('');
}

window.removeModalQrType = function (idx) {
  if (modalQrTypes.length <= 1) return;
  modalQrTypes.splice(idx, 1);
  renderModalQrTypes();
};

function addModalQrType(label) {
  const clean = String(label || '').trim();
  if (!clean) return;
  const key = normalizeQrKey(clean);
  if (modalQrTypes.some(q => q.key === key || q.label.toLowerCase() === clean.toLowerCase())) {
    showAdminAlert(`"${clean}" QR checkpoint already exists.`, 'info');
    return;
  }
  modalQrTypes.push({ key, label: clean });
  renderModalQrTypes();
}

function updateModalQrPreview(url) {
  const img = document.getElementById('evQrPreview');
  const clearBtn = document.getElementById('evClearQrBtn');
  const statusEl = document.getElementById('evQrUploadStatus');
  const clean = String(url || '').trim();
  if (!clean) {
    img.src = '';
    img.classList.add('hidden');
    clearBtn.classList.add('hidden');
    statusEl.textContent = 'Paste a Cloudinary image URL (https://res.cloudinary.com/...). Leave blank to auto-generate from UPI ID.';
    statusEl.className = 'text-[11px] text-zinc-500';
  } else if (isValidCloudinaryUrl(clean)) {
    img.src = clean;
    img.classList.remove('hidden');
    clearBtn.classList.remove('hidden');
    statusEl.textContent = 'Valid Cloudinary QR link.';
    statusEl.className = 'text-[11px] text-emerald-400';
  } else {
    img.src = '';
    img.classList.add('hidden');
    clearBtn.classList.remove('hidden');
    statusEl.textContent = 'Only Cloudinary links (https://res.cloudinary.com/...) are allowed.';
    statusEl.className = 'text-[11px] text-rose-400';
  }
}

function toLocalDatetimeInputValue(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60000);
  return local.toISOString().slice(0, 16);
}

function openCreateEventModal() {
  editingEventId = null;
  document.getElementById('createEventForm').reset();
  document.getElementById('eventModalTitle').textContent = 'Create New Club Event';
  document.getElementById('submitCreateEventBtn').textContent = 'Publish Event';

  document.getElementById('eventImmutableNotice').classList.add('hidden');
  document.getElementById('evPwFeeLock').classList.add('hidden');
  document.getElementById('evGuestFeeLock').classList.add('hidden');
  document.getElementById('evPwFee').disabled = false;
  document.getElementById('evGuestFee').disabled = false;
  document.getElementById('evAllowPw').disabled = false;
  document.getElementById('evAllowGuests').disabled = false;
  document.getElementById('evClubId').disabled = false;

  modalQrTypes = [{ key: 'entry', label: 'Entry QR' }];
  renderModalQrTypes();
  document.getElementById('evPaymentQrUrl').value = '';
  updateModalQrPreview('');
  document.getElementById('eventModalError')?.classList.add('hidden');
  document.getElementById('createEventModal').classList.remove('hidden');
}

window.openEditEventModal = function (eventId) {
  const ev = managedEvents.find(e => e.id === eventId);
  if (!ev) return;
  editingEventId = ev.id;

  document.getElementById('eventModalTitle').textContent = 'Edit Event';
  document.getElementById('submitCreateEventBtn').textContent = 'Save Changes';

  document.getElementById('evClubId').value = ev.club_id;
  document.getElementById('evClubId').disabled = currentAdmin?.role !== 'super_admin';
  document.getElementById('evVenue').value = ev.venue || '';
  document.getElementById('evTitle').value = ev.title || '';
  document.getElementById('evDesc').value = ev.description || '';
  document.getElementById('evStartTime').value = toLocalDatetimeInputValue(ev.start_time);
  document.getElementById('evMaxCapacity').value = ev.max_capacity ?? '';
  document.getElementById('evPartType').value = ev.participation_type || 'solo';
  document.getElementById('evMinTeam').value = ev.min_team_size || 1;
  document.getElementById('evMaxTeam').value = ev.max_team_size || 1;

  // Lock immutable fields once set
  document.getElementById('evPwFee').value = ev.pw_fee ?? 0;
  document.getElementById('evGuestFee').value = ev.guest_fee ?? 0;
  document.getElementById('evAllowPw').checked = !!ev.allow_pw_members;
  document.getElementById('evAllowGuests').checked = !!ev.allow_guests;

  document.getElementById('evPwFee').disabled = true;
  document.getElementById('evGuestFee').disabled = true;
  document.getElementById('evAllowPw').disabled = true;
  document.getElementById('evAllowGuests').disabled = true;
  document.getElementById('eventImmutableNotice').classList.remove('hidden');
  document.getElementById('evPwFeeLock').classList.remove('hidden');
  document.getElementById('evGuestFeeLock').classList.remove('hidden');

  modalQrTypes = getEventQrTypes(ev).map(q => ({ ...q }));
  renderModalQrTypes();

  document.getElementById('evPayeeName').value = ev.payment_payee_name || '';
  document.getElementById('evUpiId').value = ev.upi_id || '';
  document.getElementById('evPaymentQrUrl').value = ev.payment_qr_url || '';
  updateModalQrPreview(ev.payment_qr_url || '');
  document.getElementById('eventModalError')?.classList.add('hidden');

  document.getElementById('createEventModal').classList.remove('hidden');
};

function updatePayEditQrPreview(url) {
  const img = document.getElementById('payEditQrPreview');
  const clearBtn = document.getElementById('payEditClearQrBtn');
  const statusEl = document.getElementById('payEditQrStatus');
  const clean = String(url || '').trim();
  if (!clean) {
    img.src = '';
    img.classList.add('hidden');
    clearBtn.classList.add('hidden');
    statusEl.textContent = 'Paste a Cloudinary image link (https://res.cloudinary.com/...).';
    statusEl.className = 'text-[11px] text-zinc-500';
  } else if (isValidCloudinaryUrl(clean)) {
    img.src = clean;
    img.classList.remove('hidden');
    clearBtn.classList.remove('hidden');
    statusEl.textContent = 'Valid Cloudinary QR link.';
    statusEl.className = 'text-[11px] text-emerald-400';
  } else {
    img.src = '';
    img.classList.add('hidden');
    clearBtn.classList.remove('hidden');
    statusEl.textContent = 'Only Cloudinary links (https://res.cloudinary.com/...) are allowed.';
    statusEl.className = 'text-[11px] text-rose-400';
  }
}

window.openEditPaymentModal = function (eventId) {
  const targetId = eventId || activeEventId;
  const ev = managedEvents.find(e => e.id === targetId);
  if (!ev) {
    showAdminAlert('Select an active event first.', 'error');
    return;
  }
  payEditEventId = ev.id;
  document.getElementById('editPaymentEventTitle').textContent = ev.title;
  document.getElementById('payEditPayeeName').value = ev.payment_payee_name || '';
  document.getElementById('payEditUpiId').value = ev.upi_id || '';
  document.getElementById('payEditQrUrlInput').value = ev.payment_qr_url || '';
  updatePayEditQrPreview(ev.payment_qr_url || '');
  document.getElementById('editPaymentModalError')?.classList.add('hidden');
  document.getElementById('editPaymentModal').classList.remove('hidden');
};

function formatEventDbError(err) {
  const msg = String(err?.message || err || 'Unknown error');
  if (/qr_types|payment_payee_name|payment_qr_url|schema cache/i.test(msg)) {
    return `Database migration required: please run backend/multi_qr_and_payment_migration.sql in your Supabase SQL Editor first. (${msg})`;
  }
  return msg;
}

async function handleSavePaymentDetails(e) {
  e.preventDefault();
  if (!payEditEventId) return;
  const btn = document.getElementById('submitEditPaymentBtn');
  const errBox = document.getElementById('editPaymentModalError');
  errBox?.classList.add('hidden');
  btn.disabled = true;
  try {
    const payment_payee_name = document.getElementById('payEditPayeeName').value.trim();
    const upi_id = document.getElementById('payEditUpiId').value.trim();
    const payment_qr_url = document.getElementById('payEditQrUrlInput').value.trim();
    if (payment_qr_url && !isValidCloudinaryUrl(payment_qr_url)) {
      throw new Error('Payment QR link must be a Cloudinary URL (https://res.cloudinary.com/...).');
    }
    const { error } = await supabase
      .from('events')
      .update({
        payment_payee_name: payment_payee_name || null,
        upi_id: upi_id || null,
        payment_qr_url: payment_qr_url || null
      })
      .eq('id', payEditEventId);
    if (error) throw error;
    document.getElementById('editPaymentModal').classList.add('hidden');
    showAdminAlert('Payment details updated!', 'success');
    await loadManagedEvents();
  } catch (err) {
    const msg = formatEventDbError(err);
    if (errBox) {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    }
    showAdminAlert(msg, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function handleCreateEvent(e) {
  e.preventDefault();
  const btn = document.getElementById('submitCreateEventBtn');
  const errBox = document.getElementById('eventModalError');
  errBox?.classList.add('hidden');
  btn.disabled = true;
  try {
    const title = document.getElementById('evTitle').value.trim();
    const clubId = Number(document.getElementById('evClubId').value);
    const partType = document.getElementById('evPartType').value;
    const minTeam = Math.max(1, Number(document.getElementById('evMinTeam').value || 1));
    const maxTeam = Math.max(minTeam, Number(document.getElementById('evMaxTeam').value || minTeam));
    const maxCapVal = document.getElementById('evMaxCapacity').value;
    const payeeName = document.getElementById('evPayeeName').value.trim();
    const upiId = document.getElementById('evUpiId').value.trim();
    const paymentQrUrl = document.getElementById('evPaymentQrUrl').value.trim();

    if (paymentQrUrl && !isValidCloudinaryUrl(paymentQrUrl)) {
      throw new Error('Payment QR link must be a Cloudinary URL (https://res.cloudinary.com/...).');
    }

    if (modalQrTypes.length === 0) {
      modalQrTypes = [{ key: 'entry', label: 'Entry QR' }];
    }

    if (editingEventId) {
      // Edit mode: NEVER update pw_fee, guest_fee, allow_pw_members, allow_guests
      const updatePayload = {
        club_id: clubId,
        title,
        description: document.getElementById('evDesc').value.trim(),
        venue: document.getElementById('evVenue').value.trim(),
        start_time: new Date(document.getElementById('evStartTime').value).toISOString(),
        participation_type: partType,
        min_team_size: partType === 'solo' ? 1 : minTeam,
        max_team_size: partType === 'solo' ? 1 : maxTeam,
        max_capacity: maxCapVal ? Number(maxCapVal) : null,
        qr_types: modalQrTypes,
        payment_payee_name: payeeName || null,
        upi_id: upiId || null,
        payment_qr_url: paymentQrUrl || null
      };
      const { error } = await supabase.from('events').update(updatePayload).eq('id', editingEventId);
      if (error) throw error;
      document.getElementById('createEventModal').classList.add('hidden');
      document.getElementById('createEventForm').reset();
      editingEventId = null;
      showAdminAlert(`Event "${title}" updated!`, 'success');
      await loadManagedEvents();
    } else {
      const { data, error } = await supabase
        .from('events')
        .insert({
          club_id: clubId,
          title,
          slug: slugify(title),
          description: document.getElementById('evDesc').value.trim(),
          venue: document.getElementById('evVenue').value.trim(),
          start_time: new Date(document.getElementById('evStartTime').value).toISOString(),
          participation_type: partType,
          min_team_size: partType === 'solo' ? 1 : minTeam,
          max_team_size: partType === 'solo' ? 1 : maxTeam,
          pw_fee: Number(document.getElementById('evPwFee').value || 0),
          guest_fee: Number(document.getElementById('evGuestFee').value || 0),
          allow_pw_members: document.getElementById('evAllowPw').checked,
          allow_guests: document.getElementById('evAllowGuests').checked,
          max_capacity: maxCapVal ? Number(maxCapVal) : null,
          qr_types: modalQrTypes,
          payment_payee_name: payeeName || null,
          upi_id: upiId || null,
          payment_qr_url: paymentQrUrl || null,
          status: 'published',
          created_by: currentAdmin.email
        })
        .select()
        .single();

      if (error) throw error;
      document.getElementById('createEventModal').classList.add('hidden');
      document.getElementById('createEventForm').reset();
      activeEventId = data.id;
      showAdminAlert(`Event "${title}" published!`, 'success');
      await loadManagedEvents();
    }
  } catch (err) {
    const msg = formatEventDbError(err);
    if (errBox) {
      errBox.textContent = msg;
      errBox.classList.remove('hidden');
    }
    showAdminAlert(msg, 'error');
  } finally {
    btn.disabled = false;
  }
}

// Scanner
async function startCamera() {
  try {
    initAudio();
    if (!html5QrScanner) html5QrScanner = new Html5Qrcode('reader');
    await html5QrScanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 250, height: 250 } }, (txt) => {
      if (isProcessingScan) return;
      isProcessingScan = true;
      verifyAndMarkTicket(txt).finally(() => setTimeout(() => { isProcessingScan = false; }, 2200));
    }, () => {});
    isScannerRunning = true;
    document.getElementById('toggleCameraBtn').textContent = 'Stop Camera';
  } catch (err) {
    showAdminAlert('Camera error: ' + (err.message || err), 'error');
  }
}

async function stopCamera() {
  if (html5QrScanner && isScannerRunning) {
    try { await html5QrScanner.stop(); } catch (e) {}
    isScannerRunning = false;
    const btn = document.getElementById('toggleCameraBtn');
    if (btn) btn.textContent = 'Start Camera';
  }
}

async function verifyAndMarkTicket(qrData, forcedQrType = null) {
  if (!activeEventId) {
    showAdminAlert('Select or create an Active Event first.', 'error');
    return;
  }

  const ev = getActiveEvent();
  const qrTypes = getEventQrTypes(ev);
  const selectedQrType = forcedQrType || document.getElementById('scannerQrTypeSelect')?.value || qrTypes[0]?.key || 'entry';
  const selectedQrLabel = qrTypes.find(q => q.key === selectedQrType)?.label || selectedQrType;

  let ticketToken = null;
  let registrationId = null;
  let qrEventId = null;
  let scannedQrType = null;
  const clean = String(qrData || '').trim();

  try {
    const parsed = JSON.parse(clean);
    if (parsed && typeof parsed === 'object') {
      ticketToken = parsed.ticket_token || null;
      registrationId = parsed.registration_id || null;
      qrEventId = parsed.event_id || null;
      scannedQrType = parsed.qr_type || null;
    }
  } catch (e) {
    if (clean.toUpperCase().startsWith('TKT-')) ticketToken = clean.toUpperCase();
  }

  if (qrEventId && qrEventId !== activeEventId) {
    playErrorBuzzer();
    renderScanBox('error', { message: 'This ticket belongs to a DIFFERENT event!' });
    return;
  }

  if (scannedQrType && scannedQrType !== selectedQrType) {
    const scannedLabel = qrTypes.find(q => q.key === scannedQrType)?.label || scannedQrType;
    playErrorBuzzer();
    renderScanBox('error', { message: `Wrong QR type! Scanned "${scannedLabel}", but scanner is set to "${selectedQrLabel}".` });
    return;
  }

  let reg = null;
  if (registrationId) {
    reg = eventRegistrations.find(r => r.id === registrationId);
  }
  if (!reg && ticketToken) {
    reg = eventRegistrations.find(r => r.ticket_token === ticketToken.toUpperCase());
  }
  if (!reg && clean) {
    reg = eventRegistrations.find(r => r.attendees?.enrollment_id?.toUpperCase() === clean.toUpperCase());
  }

  if (!reg) {
    playErrorBuzzer();
    renderScanBox('error', { message: 'No matching registration found for this event.' });
    return;
  }

  if (reg.payment_status === 'pending_verification') {
    playErrorBuzzer();
    renderScanBox('payment_pending', { reg });
    return;
  }
  if (reg.payment_status === 'rejected') {
    playErrorBuzzer();
    renderScanBox('error', { message: 'Payment for this pass was rejected.' });
    return;
  }

  const attendanceList = getAttendanceList(reg);
  const alreadyAtt = attendanceList.find(a => (a.qr_type || 'entry') === selectedQrType);
  if (alreadyAtt) {
    playErrorBuzzer();
    renderScanBox('duplicate', { reg, scannedAt: alreadyAtt.scanned_at, qrLabel: selectedQrLabel });
    addRecentScan(reg, `DUPLICATE (${selectedQrLabel})`);
    return;
  }

  const scanTime = new Date().toISOString();
  const { error } = await supabase.from('attendance').insert({
    registration_id: reg.id,
    event_id: activeEventId,
    qr_type: selectedQrType,
    status: 'Present',
    scanned_at: scanTime,
    scanned_by: currentAdmin.email
  });

  if (error) {
    playErrorBuzzer();
    renderScanBox('duplicate', { reg, scannedAt: scanTime, qrLabel: selectedQrLabel });
    return;
  }

  playSuccessChime();
  renderScanBox('success', { reg, scannedAt: scanTime, qrLabel: selectedQrLabel });
  addRecentScan(reg, `VERIFIED (${selectedQrLabel})`);
  await loadActiveEventRegistrations();
}

function renderScanBox(type, data) {
  const box = document.getElementById('scanResultBox');
  if (!box) return;
  if (type === 'success') {
    const att = data.reg.attendees || {};
    box.className = 'solid-card rounded-xl p-6 text-center border border-emerald-600/50 bg-emerald-950/20';
    box.innerHTML = `
      <span class="px-2.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300">${escapeHtml((data.qrLabel || 'ENTRY').toUpperCase())} APPROVED</span>
      <h3 class="text-base font-semibold text-white mt-2">${escapeHtml(att.name)}</h3>
      <p class="text-xs font-mono text-zinc-400">${escapeHtml(att.enrollment_id)}</p>
      ${data.reg.teams ? `<p class="text-xs text-indigo-400 mt-1">Team: ${escapeHtml(data.reg.teams.team_name)}</p>` : ''}
      <p class="text-[11px] text-zinc-400 mt-2">Checked in at ${escapeHtml(new Date(data.scannedAt).toLocaleTimeString())}</p>
    `;
  } else if (type === 'duplicate') {
    const att = data.reg.attendees || {};
    box.className = 'solid-card rounded-xl p-6 text-center border border-rose-600/50 bg-rose-950/20';
    box.innerHTML = `
      <span class="px-2.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/20 text-rose-300">${escapeHtml((data.qrLabel || 'ENTRY').toUpperCase())} DUPLICATE REJECTED</span>
      <h3 class="text-base font-semibold text-white mt-2">${escapeHtml(att.name)}</h3>
      <p class="text-xs text-rose-300 mt-1">Already scanned at ${escapeHtml(new Date(data.scannedAt).toLocaleTimeString())}</p>
    `;
  } else if (type === 'payment_pending') {
    const att = data.reg.attendees || {};
    box.className = 'solid-card rounded-xl p-6 text-center border border-amber-600/50 bg-amber-950/20';
    box.innerHTML = `
      <span class="px-2.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-300">PAYMENT PENDING</span>
      <h3 class="text-base font-semibold text-white mt-2">${escapeHtml(att.name)}</h3>
      <p class="text-xs font-mono text-amber-300 mt-1">UTR: ${escapeHtml(data.reg.utr_number || 'N/A')} (₹${escapeHtml(data.reg.amount_paid)})</p>
    `;
  } else {
    box.className = 'solid-card rounded-xl p-6 text-center border border-amber-600/50 bg-amber-950/20';
    box.innerHTML = `<p class="text-xs text-amber-300 font-medium">${escapeHtml(data.message || 'Invalid ticket')}</p>`;
  }
}

function addRecentScan(reg, status) {
  const att = reg.attendees || {};
  recentScans.unshift({ name: att.name, id: att.enrollment_id, status, time: new Date().toLocaleTimeString() });
  if (recentScans.length > 8) recentScans.pop();
  document.getElementById('recentScansList').innerHTML = recentScans.map(i => `
    <div class="p-2 rounded-lg bg-zinc-900/60 border border-zinc-800 flex items-center justify-between">
      <div><p class="text-zinc-200 font-medium">${escapeHtml(i.name)}</p><p class="text-[10px] font-mono text-zinc-500">${escapeHtml(i.id)}</p></div>
      <div class="text-right"><span class="text-[10px] font-semibold ${i.status === 'VERIFIED' ? 'text-emerald-400' : 'text-rose-400'}">${escapeHtml(i.status)}</span><p class="text-[10px] text-zinc-500">${escapeHtml(i.time)}</p></div>
    </div>
  `).join('');
}

function renderPaymentsTable() {
  const body = document.getElementById('paymentsBody');
  if (!body) return;
  const q = (document.getElementById('paymentSearch')?.value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('filterPaymentStatus')?.value || 'ALL';

  const paid = eventRegistrations.filter(r => Number(r.amount_paid || 0) > 0 || r.utr_number);
  const filtered = paid.filter(r => {
    const att = r.attendees || {};
    const matchQ = !q
      || (att.name && att.name.toLowerCase().includes(q))
      || (r.utr_number && r.utr_number.toLowerCase().includes(q))
      || (r.attendee_email && r.attendee_email.toLowerCase().includes(q));
    const matchS = statusFilter === 'ALL' || r.payment_status === statusFilter;
    return matchQ && matchS;
  });

  if (filtered.length === 0) {
    body.innerHTML = '<tr><td colspan="7" class="py-8 text-center text-zinc-500">No paid registrations for this event.</td></tr>';
    return;
  }

  const ev = getActiveEvent();
  const evTitle = ev?.title || 'Event';

  body.innerHTML = filtered.map(r => {
    const att = r.attendees || {};
    const isPending = r.payment_status === 'pending_verification';
    const isApproved = r.payment_status === 'approved';
    const passUrl = `${window.location.origin}/?pass=${encodeURIComponent(r.id)}`;
    const mailSubject = encodeURIComponent(`Your QR Pass for ${evTitle} is Approved!`);
    const mailBody = encodeURIComponent(
      `Hi ${att.name || 'Attendee'},\n\nYour payment (UTR: ${r.utr_number || 'N/A'}) for ${evTitle} has been approved!\n\nTicket Token: ${r.ticket_token}\nView & Download Your QR Pass(es): ${passUrl}\n\nPlease sign in with this email (${r.attendee_email}) to view your QR pass.`
    );
    const mailtoHref = `mailto:${encodeURIComponent(r.attendee_email || '')}?subject=${mailSubject}&body=${mailBody}`;

    return `
      <tr>
        <td class="py-2.5 px-3"><div class="font-medium text-zinc-100">${escapeHtml(att.name)}</div><div class="text-[10px] text-zinc-500">${escapeHtml(r.attendee_email)}</div></td>
        <td class="py-2.5 px-3 font-mono text-zinc-300">${escapeHtml(att.enrollment_id)}</td>
        <td class="py-2.5 px-3 text-zinc-400">${r.teams ? escapeHtml(r.teams.team_name) : 'Solo'}</td>
        <td class="py-2.5 px-3 font-mono text-amber-400">${escapeHtml(r.utr_number || 'N/A')}</td>
        <td class="py-2.5 px-3 font-mono text-emerald-400">₹${escapeHtml(r.amount_paid)}</td>
        <td class="py-2.5 px-3">${escapeHtml(r.payment_status)}</td>
        <td class="py-2.5 px-3 text-center">
          ${isPending ? `
            <button onclick="setPaymentStatus('${escapeHtml(r.id)}', 'approved')" class="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold mr-1">Approve</button>
            <button onclick="setPaymentStatus('${escapeHtml(r.id)}', 'rejected')" class="px-2 py-1 rounded text-rose-400 border border-rose-900/50 text-[11px]">Reject</button>
          ` : isApproved ? `
            <div class="inline-flex items-center gap-1">
              <button type="button" onclick="sendApprovalEmail('${escapeHtml(r.id)}')" class="px-2 py-1 rounded bg-emerald-600/20 text-emerald-300 border border-emerald-700/50 hover:bg-emerald-600/30 text-[11px] font-medium" title="Send automatic email via Resend">Resend Email</button>
              <a href="${mailtoHref}" class="px-2 py-1 rounded bg-indigo-600/20 text-indigo-300 border border-indigo-700/50 hover:bg-indigo-600/30 text-[11px] font-medium" title="Open in mail app">Mail App</a>
              <button type="button" onclick="copyPassLink('${escapeHtml(r.id)}')" class="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px]" title="Copy direct pass link">Copy Link</button>
            </div>
          ` : '<span class="text-zinc-500 italic">Rejected</span>'}
        </td>
      </tr>
    `;
  }).join('');
}

window.copyPassLink = async function (regId) {
  const passUrl = `${window.location.origin}/?pass=${encodeURIComponent(regId)}`;
  try {
    await navigator.clipboard.writeText(passUrl);
    showAdminAlert('Pass link copied to clipboard!', 'success');
  } catch (e) {
    showAdminAlert(`Pass link: ${passUrl}`, 'info');
  }
};

async function invokePassEmail(regId) {
  try {
    const { data, error } = await supabase.functions.invoke('send-pass-email', {
      body: { registration_id: regId }
    });
    if (error) {
      let detail = error.message || 'Edge Function error';
      try {
        if (error.context && typeof error.context.text === 'function') {
          detail = await error.context.text();
        }
      } catch (e) {}
      return { ok: false, error: detail };
    }
    if (data && data.error) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : JSON.stringify(data.error) };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

window.sendApprovalEmail = async function (regId) {
  showAdminAlert('Sending pass email...', 'info');
  const res = await invokePassEmail(regId);
  if (res.ok) {
    showAdminAlert('Pass email sent to attendee!', 'success');
  } else {
    showAdminAlert(`Email failed: ${res.error}`, 'error');
  }
};

window.setPaymentStatus = async function (regId, statusVal) {
  const { error } = await supabase.from('registrations').update({ payment_status: statusVal }).eq('id', regId);
  if (error) { showAdminAlert(error.message, 'error'); return; }

  if (statusVal === 'approved') {
    const res = await invokePassEmail(regId);
    if (res.ok) {
      showAdminAlert('Payment approved & pass email sent to attendee!', 'success');
    } else {
      showAdminAlert(`Payment approved, but email failed: ${res.error}`, 'error');
    }
  } else {
    showAdminAlert(`Payment marked as ${statusVal}.`, 'success');
  }
  await loadActiveEventRegistrations();
};

function renderDatasheetTable() {
  const head = document.getElementById('datasheetHead');
  const body = document.getElementById('datasheetBody');
  if (!body) return;
  const ev = getActiveEvent();
  const qrTypes = getEventQrTypes(ev);

  if (head) {
    head.innerHTML = `
      <tr>
        <th class="py-2.5 px-3">ID</th>
        <th class="py-2.5 px-3">Name</th>
        <th class="py-2.5 px-3">Team</th>
        <th class="py-2.5 px-3">Phone</th>
        <th class="py-2.5 px-3">Email</th>
        <th class="py-2.5 px-3">Payment</th>
        ${qrTypes.map(q => `<th class="py-2.5 px-3">${escapeHtml(q.label)}</th>`).join('')}
        <th class="py-2.5 px-3 text-center">Actions</th>
      </tr>
    `;
  }

  const q = (document.getElementById('tableSearch')?.value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('filterStatus')?.value || 'ALL';

  const filtered = eventRegistrations.filter(r => {
    const att = r.attendees || {};
    const attendanceList = getAttendanceList(r);
    const isPresent = attendanceList.length > 0;
    const attStatus = isPresent ? 'Present' : 'Not Scanned';
    const matchQ = !q
      || (att.name && att.name.toLowerCase().includes(q))
      || (att.enrollment_id && att.enrollment_id.toLowerCase().includes(q))
      || (r.attendee_email && r.attendee_email.toLowerCase().includes(q))
      || (r.teams?.team_name && r.teams.team_name.toLowerCase().includes(q));
    const matchS = statusFilter === 'ALL' || attStatus === statusFilter;
    return matchQ && matchS;
  });

  document.getElementById('recordCount').textContent = filtered.length;
  const colCount = 7 + qrTypes.length;
  if (filtered.length === 0) {
    body.innerHTML = `<tr><td colspan="${colCount}" class="py-8 text-center text-zinc-500">No registrations match your filter.</td></tr>`;
    return;
  }

  body.innerHTML = filtered.map(r => {
    const att = r.attendees || {};
    const attendanceList = getAttendanceList(r);
    const qrCells = qrTypes.map(qt => {
      const scanRec = attendanceList.find(a => (a.qr_type || 'entry') === qt.key);
      if (scanRec) {
        const t = scanRec.scanned_at ? new Date(scanRec.scanned_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        return `<td class="py-2.5 px-3"><span class="text-emerald-400 font-medium">Present</span>${t ? `<span class="block text-[10px] text-zinc-500">${escapeHtml(t)}</span>` : ''}</td>`;
      }
      return `
        <td class="py-2.5 px-3">
          <div class="flex items-center gap-1.5">
            <span class="text-zinc-500">Not Scanned</span>
            ${r.payment_status === 'approved' ? `<button type="button" onclick="verifyAndMarkTicket('${escapeHtml(r.ticket_token)}', '${escapeHtml(qt.key)}')" class="px-1.5 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[10px]" title="Check in ${escapeHtml(qt.label)}">In</button>` : ''}
          </div>
        </td>
      `;
    }).join('');

    return `
      <tr>
        <td class="py-2.5 px-3 font-mono text-zinc-300">${escapeHtml(att.enrollment_id)}</td>
        <td class="py-2.5 px-3 font-medium text-zinc-100">${escapeHtml(att.name)}</td>
        <td class="py-2.5 px-3 text-indigo-400">${r.teams ? `${escapeHtml(r.teams.team_name)} (${escapeHtml(r.teams.join_code)})` : 'Solo'}</td>
        <td class="py-2.5 px-3 font-mono text-zinc-400">${escapeHtml(att.phone)}</td>
        <td class="py-2.5 px-3 text-zinc-400">${escapeHtml(r.attendee_email)}</td>
        <td class="py-2.5 px-3">${Number(r.amount_paid) > 0 ? `₹${escapeHtml(r.amount_paid)} (${escapeHtml(r.payment_status)})` : 'Free'}</td>
        ${qrCells}
        <td class="py-2.5 px-3 text-center space-x-1">
          ${(currentAdmin?.role === 'super_admin' || currentAdmin?.role === 'club_president')
            ? `<button onclick="deleteRegistration('${escapeHtml(r.id)}')" class="px-2 py-1 rounded text-rose-400 border border-rose-900/40 text-[11px]">Delete</button>`
            : '<span class="text-zinc-600">—</span>'}
        </td>
      </tr>
    `;
  }).join('');
}
window.verifyAndMarkTicket = verifyAndMarkTicket;

window.deleteRegistration = async function (regId) {
  if (!confirm('Delete this registration?')) return;
  const { error } = await supabase.from('registrations').delete().eq('id', regId);
  if (error) { showAdminAlert(error.message, 'error'); return; }
  showAdminAlert('Registration deleted.', 'info');
  await loadActiveEventRegistrations();
};

// Super Admin: Portal Access Settings (Outsider Login Toggle)
let allowOutsiderLogin = true;

function renderOutsiderToggle() {
  const badge = document.getElementById('outsiderLoginBadge');
  const btn = document.getElementById('toggleOutsiderLoginBtn');
  if (badge) {
    badge.textContent = allowOutsiderLogin ? 'ALLOWED' : 'PW ONLY';
    badge.className = allowOutsiderLogin
      ? 'px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-950/60 text-emerald-400 border border-emerald-800/50 whitespace-nowrap'
      : 'px-2 py-0.5 rounded text-[10px] font-medium bg-rose-950/60 text-rose-400 border border-rose-800/50 whitespace-nowrap';
  }
  if (btn) {
    btn.textContent = allowOutsiderLogin ? 'Disable Outsiders' : 'Allow Outsiders';
    btn.className = allowOutsiderLogin
      ? 'px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600/20 text-rose-400 border border-rose-800/50 hover:bg-rose-600/30 transition-colors'
      : 'px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600/20 text-emerald-400 border border-emerald-800/50 hover:bg-emerald-600/30 transition-colors';
  }
}

async function loadPortalSettings() {
  try {
    const { data, error } = await supabase
      .from('system_config')
      .select('value')
      .eq('key', 'allow_outsider_login')
      .maybeSingle();
    if (!error && data) {
      allowOutsiderLogin = data.value !== 'false';
    } else {
      allowOutsiderLogin = true;
    }
  } catch (e) {
    allowOutsiderLogin = true;
  }
  renderOutsiderToggle();
}

async function toggleOutsiderLogin() {
  if (currentAdmin?.role !== 'super_admin') return;
  const btn = document.getElementById('toggleOutsiderLoginBtn');
  if (btn) btn.disabled = true;
  const nextVal = !allowOutsiderLogin;
  try {
    const { error } = await supabase
      .from('system_config')
      .upsert(
        { key: 'allow_outsider_login', value: nextVal ? 'true' : 'false', updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      );
    if (error) throw error;
    allowOutsiderLogin = nextVal;
    renderOutsiderToggle();
    showAdminAlert(
      nextVal
        ? 'Outsider login enabled. External Google accounts can now sign in.'
        : 'Outsider login disabled. Only @pwioi.com and @pw.live accounts can sign in.',
      nextVal ? 'success' : 'info'
    );
  } catch (err) {
    showAdminAlert(err.message || 'Failed to update portal access setting', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Super Admin: Club Presidents Manager
async function loadPresidentsList() {
  const container = document.getElementById('presidentsList');
  if (!container) return;
  const { data } = await supabase.from('admin_users').select('*, clubs(name)').order('created_at', { ascending: false });
  container.innerHTML = (data || []).map(a => `
    <div class="p-2.5 rounded-lg bg-zinc-900/60 border border-zinc-800 flex items-center justify-between">
      <div>
        <p class="font-medium text-zinc-100">${escapeHtml(a.name || a.email)} <span class="text-[10px] font-mono text-indigo-400">(${escapeHtml(a.role)})</span></p>
        <p class="text-[11px] text-zinc-500">${escapeHtml(a.email)} &bull; ${escapeHtml(a.clubs?.name || 'All Clubs')}</p>
      </div>
      ${a.email.toLowerCase() !== currentAdmin.email.toLowerCase()
        ? `<button onclick="removePresident('${escapeHtml(a.email)}')" class="px-2 py-1 rounded text-rose-400 border border-rose-900/40 text-[11px]">Remove</button>`
        : '<span class="text-[10px] text-zinc-500">You</span>'}
    </div>
  `).join('');
}

async function handleAddPresident(e) {
  e.preventDefault();
  const email = document.getElementById('presEmail').value.trim().toLowerCase();
  const name = document.getElementById('presName').value.trim();
  const role = document.getElementById('presRole').value;
  const clubId = role === 'super_admin' ? null : Number(document.getElementById('presClubId').value);

  const { error } = await supabase.from('admin_users').upsert({ email, name, role, club_id: clubId });
  if (error) { showAdminAlert(error.message, 'error'); return; }
  document.getElementById('addPresidentForm').reset();
  showAdminAlert(`Saved organizer access for ${email}.`, 'success');
  await loadPresidentsList();
}

window.removePresident = async function (email) {
  if (!confirm(`Remove organizer access for ${email}?`)) return;
  const { error } = await supabase.from('admin_users').delete().eq('email', email);
  if (error) { showAdminAlert(error.message, 'error'); return; }
  await loadPresidentsList();
};

function switchTab(tab) {
  const views = { scanner: 'scannerView', events: 'eventsView', payments: 'paymentsView', datasheet: 'datasheetView', presidents: 'presidentsView' };
  const btns = { scanner: 'tabScannerBtn', events: 'tabEventsBtn', payments: 'tabPaymentsBtn', datasheet: 'tabDataSheetBtn', presidents: 'tabPresidentsBtn' };
  const activeCls = 'admin-tab-btn px-3.5 py-1.5 rounded-md text-xs font-medium transition flex items-center space-x-1.5 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm';
  const inactiveCls = 'admin-tab-btn px-3.5 py-1.5 rounded-md text-xs font-medium transition flex items-center space-x-1.5 text-zinc-500 hover:text-zinc-200';

  const canManage = currentAdmin?.role === 'super_admin' || currentAdmin?.role === 'club_president';
  Object.keys(views).forEach(k => {
    document.getElementById(views[k])?.classList.toggle('hidden', k !== tab);
    const b = document.getElementById(btns[k]);
    const hideBtn = (k === 'presidents' && currentAdmin?.role !== 'super_admin')
      || ((k === 'events' || k === 'payments') && !canManage);
    if (b) b.className = (k === tab ? activeCls : inactiveCls) + (hideBtn ? ' hidden' : '');
  });
}

function setupRealtimeSubscription() {
  if (!supabase) return;
  if (adminRealtimeChannel) supabase.removeChannel(adminRealtimeChannel);
  adminRealtimeChannel = supabase
    .channel('organizer-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'registrations' }, () => loadActiveEventRegistrations())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, () => loadActiveEventRegistrations())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'events' }, () => loadManagedEvents())
    .subscribe();
}

function exportCsv() {
  if (eventRegistrations.length === 0) { showAdminAlert('No registrations to export.', 'error'); return; }
  const ev = getActiveEvent();
  const qrTypes = getEventQrTypes(ev);
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = ['Enrollment ID', 'Name', 'Team', 'Join Code', 'Phone', 'Email', 'Amount Paid', 'Payment Status', 'Ticket Token', ...qrTypes.map(q => q.label)];
  let csv = headers.map(esc).join(',') + '\n';

  eventRegistrations.forEach(r => {
    const att = r.attendees || {};
    const attendanceList = getAttendanceList(r);
    const qrCols = qrTypes.map(qt => {
      const scanRec = attendanceList.find(a => (a.qr_type || 'entry') === qt.key);
      return scanRec ? `Present (${scanRec.scanned_at ? new Date(scanRec.scanned_at).toLocaleTimeString() : ''})` : 'Not Scanned';
    });
    csv += [
      esc(att.enrollment_id), esc(att.name), esc(r.teams?.team_name || 'Solo'), esc(r.teams?.join_code || ''),
      esc(att.phone), esc(r.attendee_email), esc(r.amount_paid), esc(r.payment_status),
      esc(r.ticket_token), ...qrCols.map(esc)
    ].join(',') + '\n';
  });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `event_registrations_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function setupEventListeners() {
  adminGoogleSignInBtn?.addEventListener('click', signInAdminWithGoogle);
  adminSwitchAccountBtn?.addEventListener('click', handleAdminLogout);
  adminLogoutBtn?.addEventListener('click', handleAdminLogout);

  activeEventSelect?.addEventListener('change', async () => {
    activeEventId = activeEventSelect.value || null;
    populateScannerQrSelect();
    renderPaymentReceiverCard();
    renderAdminEventsGrid();
    await loadActiveEventRegistrations();
  });

  document.getElementById('scannerQrTypeSelect')?.addEventListener('change', updateStatsAndTables);

  document.getElementById('tabScannerBtn')?.addEventListener('click', () => switchTab('scanner'));
  document.getElementById('tabEventsBtn')?.addEventListener('click', () => switchTab('events'));
  document.getElementById('tabPaymentsBtn')?.addEventListener('click', () => switchTab('payments'));
  document.getElementById('tabDataSheetBtn')?.addEventListener('click', () => switchTab('datasheet'));
  document.getElementById('tabPresidentsBtn')?.addEventListener('click', () => switchTab('presidents'));

  document.getElementById('openCreateEventModalBtn')?.addEventListener('click', openCreateEventModal);
  document.getElementById('closeCreateEventModalBtn')?.addEventListener('click', () => document.getElementById('createEventModal').classList.add('hidden'));
  document.getElementById('createEventForm')?.addEventListener('submit', handleCreateEvent);
  document.getElementById('addPresidentForm')?.addEventListener('submit', handleAddPresident);
  document.getElementById('toggleOutsiderLoginBtn')?.addEventListener('click', toggleOutsiderLogin);

  // QR Checkpoints Builder in Create/Edit Event Modal
  document.getElementById('addQrTypeBtn')?.addEventListener('click', () => {
    const inp = document.getElementById('newQrLabelInput');
    if (inp && inp.value.trim()) {
      addModalQrType(inp.value);
      inp.value = '';
    }
  });
  document.querySelectorAll('.quick-qr-btn').forEach(btn => {
    btn.addEventListener('click', () => addModalQrType(btn.dataset.quickQr));
  });

  // Cloudinary QR Link in Create/Edit Event Modal
  document.getElementById('evPaymentQrUrl')?.addEventListener('input', (e) => {
    updateModalQrPreview(e.target.value);
  });
  document.getElementById('evClearQrBtn')?.addEventListener('click', () => {
    document.getElementById('evPaymentQrUrl').value = '';
    updateModalQrPreview('');
  });

  // Edit Payment Details Modal
  document.getElementById('openEditPaymentBtn')?.addEventListener('click', () => openEditPaymentModal(activeEventId));
  document.getElementById('closeEditPaymentModalBtn')?.addEventListener('click', () => document.getElementById('editPaymentModal').classList.add('hidden'));
  document.getElementById('editPaymentForm')?.addEventListener('submit', handleSavePaymentDetails);
  document.getElementById('payEditQrUrlInput')?.addEventListener('input', (e) => {
    updatePayEditQrPreview(e.target.value);
  });
  document.getElementById('payEditClearQrBtn')?.addEventListener('click', () => {
    document.getElementById('payEditQrUrlInput').value = '';
    updatePayEditQrPreview('');
  });

  document.getElementById('toggleCameraBtn')?.addEventListener('click', () => isScannerRunning ? stopCamera() : startCamera());
  document.getElementById('manualScanForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = document.getElementById('manualInput').value.trim();
    if (!val) return;
    await verifyAndMarkTicket(val);
    document.getElementById('manualInput').value = '';
  });

  document.getElementById('paymentSearch')?.addEventListener('input', renderPaymentsTable);
  document.getElementById('filterPaymentStatus')?.addEventListener('change', renderPaymentsTable);
  document.getElementById('tableSearch')?.addEventListener('input', renderDatasheetTable);
  document.getElementById('filterStatus')?.addEventListener('change', renderDatasheetTable);
  document.getElementById('refreshDataBtn')?.addEventListener('click', loadActiveEventRegistrations);
  document.getElementById('exportCsvBtn')?.addEventListener('click', exportCsv);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { setupEventListeners(); checkAdminSession(); });
} else {
  setupEventListeners();
  checkAdminSession();
}
