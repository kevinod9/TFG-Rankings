// ======== Constants ========
const MEMBERS = [
  'Lopes', 'Wade', 'Jon', 'Joe C', 'Max', 'Rick', 'Dan C', 'Donny',
  'Stein', 'Julian', 'Kevin', 'Doc', 'Ruka', 'Gay Gav', 'Lu', 'Unknown'
];

const SPORTS = ['bowling', 'tennis', 'golf'];
const SPORT_LABELS = { all: 'Overall', bowling: 'Bowling', tennis: 'Tennis', golf: 'Golf' };
const SPORT_EMOJI = { all: '\uD83C\uDFC6', bowling: '\uD83C\uDFB3', tennis: '\uD83C\uDFBE', golf: '\u26F3' };
const LEADERBOARD_SPORTS = ['all', 'bowling', 'tennis', 'golf'];

// ======== State ========
const state = {
  view: 'leaderboard',
  sport: 'all',
  activeWeek: null,
  selectedWeekId: null,
  submitter: localStorage.getItem('tfg-submitter') || null,
  weeks: [],
  isAdmin: new URLSearchParams(window.location.search).get('admin') === 'true',
};

let draftRankings = {
  bowling: [...MEMBERS],
  tennis: [...MEMBERS],
  golf: [...MEMBERS],
};

let touchedSports = new Set();
let hasSubmittedThisWeek = false;
let sortableInstance = null;
let unsubscribeSubmissions = null;
let currentSubmissions = [];
let previousWeekRankings = {};

// ======== Initialization ========
document.addEventListener('DOMContentLoaded', init);

async function init() {
  try {
    await loadWeeks();
  } catch (e) {
    showError('Failed to connect to Firebase. Make sure you have configured firebase-config.js with your project credentials.');
    console.error(e);
    return;
  }

  if (state.isAdmin) {
    document.getElementById('admin-nav-btn').style.display = '';
  }

  setupNavigation();
  showView('leaderboard');
}

// ======== Error / Toast ========
function showError(msg) {
  const el = document.getElementById('error-banner');
  el.textContent = msg;
  el.style.display = '';
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 3000);
}

// ======== Navigation ========
function setupNavigation() {
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => showView(btn.dataset.view));
  });

  document.getElementById('mobile-cta').addEventListener('click', () => {
    showView('submit');
  });
}

function showView(view) {
  state.view = view;

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });

  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(`${view}-view`).classList.add('active');

  // Show mobile CTA only on leaderboard when there's an active week
  const cta = document.getElementById('mobile-cta');
  cta.style.display = (view === 'leaderboard' && state.activeWeek) ? '' : 'none';

  if (view === 'leaderboard') renderLeaderboard();
  else if (view === 'submit') renderSubmitView();
  else if (view === 'admin') renderAdmin();
}

// ======== Firebase Operations ========
async function loadWeeks() {
  const snapshot = await db.collection('weeks').orderBy('startDate', 'desc').get();
  state.weeks = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
  state.activeWeek = state.weeks.find(w => w.active) || null;
  state.selectedWeekId = state.activeWeek ? state.activeWeek.id : null;
}

function listenToSubmissions(weekId) {
  if (unsubscribeSubmissions) {
    unsubscribeSubmissions();
    unsubscribeSubmissions = null;
  }
  if (!weekId) return;

  unsubscribeSubmissions = db.collection('submissions')
    .where('weekId', '==', weekId)
    .onSnapshot(snapshot => {
      currentSubmissions = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      renderRankingsTable();
    }, err => {
      console.error('Submissions listener error:', err);
    });
}

async function loadPreviousWeekRankings(currentWeekId) {
  previousWeekRankings = {};

  const currentIndex = state.weeks.findIndex(w => w.id === currentWeekId);
  if (currentIndex < 0 || currentIndex >= state.weeks.length - 1) return;

  const prevWeek = state.weeks[currentIndex + 1]; // weeks sorted desc

  try {
    const snapshot = await db.collection('submissions')
      .where('weekId', '==', prevWeek.id)
      .get();

    const prevSubmissions = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    for (const sport of LEADERBOARD_SPORTS) {
      previousWeekRankings[sport] = calculateRankings(prevSubmissions, sport);
    }
  } catch (e) {
    console.error('Failed to load previous week:', e);
  }
}

async function saveAllSubmissions() {
  if (!state.activeWeek || !state.submitter) return;

  const batch = db.batch();

  for (const sport of SPORTS) {
    const docId = `${state.activeWeek.id}_${state.submitter}_${sport}`;
    const ref = db.collection('submissions').doc(docId);
    batch.set(ref, {
      weekId: state.activeWeek.id,
      submitter: state.submitter,
      sport: sport,
      rankings: draftRankings[sport],
      submittedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  }

  await batch.commit();
}

async function createNewWeek() {
  const weekNum = state.weeks.length + 1;

  // Calculate next Monday
  const today = new Date();
  const day = today.getDay(); // 0=Sun, 1=Mon, ...
  const monday = new Date(today);
  if (day === 0) monday.setDate(today.getDate() + 1);
  else if (day === 1) { /* already Monday */ }
  else monday.setDate(today.getDate() + (8 - day));

  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const startDate = formatDate(monday);
  const endDate = formatDate(sunday);
  const weekId = `week-${startDate}`;

  if (state.weeks.some(w => w.id === weekId)) {
    showToast('A week starting ' + startDate + ' already exists.');
    return;
  }

  // Deactivate current active week
  if (state.activeWeek) {
    await db.collection('weeks').doc(state.activeWeek.id).update({ active: false });
  }

  // Create new week
  await db.collection('weeks').doc(weekId).set({
    startDate,
    endDate,
    label: 'Week ' + weekNum,
    active: true,
  });

  await loadWeeks();
  showToast('Week ' + weekNum + ' started!');
}

async function resetSubmission(submitter, weekId) {
  const batch = db.batch();
  for (const sport of SPORTS) {
    const docId = weekId + '_' + submitter + '_' + sport;
    batch.delete(db.collection('submissions').doc(docId));
  }
  await batch.commit();
}

// ======== Ranking Calculation ========
function calculateRankings(submissions, sport) {
  const sportSubs = sport === 'all' ? submissions : submissions.filter(s => s.sport === sport);
  if (sportSubs.length === 0) return [];

  const scores = {};
  MEMBERS.forEach(name => {
    scores[name] = { positions: [], firstPlaceVotes: 0 };
  });

  sportSubs.forEach(sub => {
    sub.rankings.forEach((name, idx) => {
      if (scores[name]) {
        scores[name].positions.push(idx + 1);
        if (idx === 0) scores[name].firstPlaceVotes++;
      }
    });
  });

  const rankings = MEMBERS.map(name => {
    const data = scores[name];
    const avg = data.positions.length > 0
      ? data.positions.reduce((a, b) => a + b, 0) / data.positions.length
      : null;
    return {
      name,
      avgRank: avg,
      firstPlaceVotes: data.firstPlaceVotes,
      timesRanked: data.positions.length,
    };
  }).filter(r => r.avgRank !== null);

  rankings.sort((a, b) => {
    if (a.avgRank !== b.avgRank) return a.avgRank - b.avgRank;
    return b.firstPlaceVotes - a.firstPlaceVotes;
  });

  return rankings;
}

// ======== Leaderboard View ========
function renderLeaderboard() {
  const container = document.getElementById('leaderboard-content');

  if (!state.selectedWeekId) {
    container.innerHTML = '<div class="empty-state">' +
      '<p>No active week yet.</p>' +
      (state.isAdmin ? '<p>Go to the Admin panel to start a new week.</p>' : '<p>Check back soon!</p>') +
      '</div>';
    return;
  }

  // Build controls
  let html = '<div class="controls-bar">';

  // Sport toggle (includes "Overall" for leaderboard)
  html += '<div class="sport-toggle">';
  LEADERBOARD_SPORTS.forEach(sport => {
    html += '<button class="sport-btn' + (state.sport === sport ? ' active' : '') +
      '" data-sport="' + sport + '">' + SPORT_EMOJI[sport] + ' ' + SPORT_LABELS[sport] + '</button>';
  });
  html += '</div>';

  // Week selector
  html += '<select class="week-selector" id="week-select">';
  state.weeks.forEach(w => {
    html += '<option value="' + w.id + '"' + (w.id === state.selectedWeekId ? ' selected' : '') + '>' +
      w.label + ' (' + w.startDate + ')' + '</option>';
  });
  html += '</select>';
  html += '</div>';

  // Submission count
  html += '<div class="submission-count" id="submission-count"></div>';

  // Rankings table
  html += '<div id="rankings-table"></div>';

  container.innerHTML = html;

  // Bind sport toggle
  container.querySelectorAll('.sport-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.sport = btn.dataset.sport;
      container.querySelectorAll('.sport-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.sport === state.sport);
      });
      renderRankingsTable();
    });
  });

  // Bind week selector
  document.getElementById('week-select').addEventListener('change', async (e) => {
    state.selectedWeekId = e.target.value;
    await loadPreviousWeekRankings(state.selectedWeekId);
    listenToSubmissions(state.selectedWeekId);
  });

  // Load previous week data and start listening
  loadPreviousWeekRankings(state.selectedWeekId);
  listenToSubmissions(state.selectedWeekId);
}

function renderRankingsTable() {
  const rankings = calculateRankings(currentSubmissions, state.sport);
  const relevantSubs = state.sport === 'all' ? currentSubmissions : currentSubmissions.filter(s => s.sport === state.sport);
  const submitterCount = new Set(relevantSubs.map(s => s.submitter)).size;

  const countEl = document.getElementById('submission-count');
  if (countEl) {
    countEl.textContent = submitterCount + ' of ' + MEMBERS.length + ' rankings submitted';
  }

  const table = document.getElementById('rankings-table');
  if (!table) return;

  if (rankings.length === 0) {
    table.innerHTML = '<div class="empty-state">' +
      '<p>No rankings submitted yet for ' + SPORT_EMOJI[state.sport] + ' ' + SPORT_LABELS[state.sport] + '.</p>' +
      '<p>Be the first to submit!</p>' +
      '</div>';
    return;
  }

  let html = '<div class="header-row">' +
    '<span>#</span>' +
    '<span>Name</span>' +
    '<span>Avg</span>' +
    '<span>+/-</span>' +
    '</div>';

  const prevRankings = previousWeekRankings[state.sport];

  rankings.forEach((r, i) => {
    const rank = i + 1;
    const rankClass = rank <= 3 ? ' rank-' + rank : '';

    // Movement arrow
    let changeHTML;
    if (prevRankings && prevRankings.length > 0) {
      const prevIdx = prevRankings.findIndex(p => p.name === r.name);
      if (prevIdx < 0) {
        changeHTML = '<span class="change-new">NEW</span>';
      } else {
        const diff = prevIdx - i; // positive = improved
        if (diff > 0) changeHTML = '<span class="change-up">\u25B2 ' + diff + '</span>';
        else if (diff < 0) changeHTML = '<span class="change-down">\u25BC ' + Math.abs(diff) + '</span>';
        else changeHTML = '<span class="change-same">\u2014</span>';
      }
    } else {
      changeHTML = '<span class="change-same">\u2014</span>';
    }

    const firstVotes = r.firstPlaceVotes > 0
      ? ' <span class="first-votes">(' + r.firstPlaceVotes + ' #1)</span>'
      : '';

    html += '<div class="rank-row' + rankClass + '">' +
      '<div class="rank-num">' + rank + '</div>' +
      '<div class="rank-name">' + escapeHTML(r.name) + firstVotes + '</div>' +
      '<div class="rank-avg">' + r.avgRank.toFixed(1) + '</div>' +
      '<div class="rank-change">' + changeHTML + '</div>' +
      '</div>';
  });

  table.innerHTML = html;
}

// ======== Submit View ========
function renderSubmitView() {
  const content = document.getElementById('submit-content');

  // Reset sport to bowling for submit view (no "all" option here)
  if (!SPORTS.includes(state.sport)) state.sport = 'bowling';

  if (!state.activeWeek) {
    content.innerHTML = '<div class="empty-state">' +
      '<p>No active week to submit rankings for.</p>' +
      '<p>Check back when a new week starts!</p>' +
      '</div>';
    return;
  }

  if (!state.submitter) {
    renderNamePicker(content);
  } else {
    loadExistingSubmission().then(() => renderRankingEditor(content));
  }
}

function renderNamePicker(container) {
  let html = '<h2 class="name-picker-title">Who are you?</h2>';
  html += '<div class="name-grid">';

  MEMBERS.forEach(name => {
    html += '<button class="name-btn" data-name="' + escapeHTML(name) + '">' + escapeHTML(name) + '</button>';
  });

  html += '</div>';
  container.innerHTML = html;

  container.querySelectorAll('.name-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.submitter = btn.dataset.name;
      localStorage.setItem('tfg-submitter', state.submitter);
      renderSubmitView();
    });
  });
}

async function loadExistingSubmission() {
  hasSubmittedThisWeek = false;
  try {
    let foundAny = false;
    for (const sport of SPORTS) {
      const docId = state.activeWeek.id + '_' + state.submitter + '_' + sport;
      const doc = await db.collection('submissions').doc(docId).get();
      if (doc.exists) {
        draftRankings[sport] = doc.data().rankings;
        touchedSports.add(sport);
        foundAny = true;
      } else {
        draftRankings[sport] = [...MEMBERS];
      }
    }
    hasSubmittedThisWeek = foundAny;
  } catch (e) {
    console.error('Failed to load existing submission:', e);
    SPORTS.forEach(s => { draftRankings[s] = [...MEMBERS]; });
  }
}

function renderRankingEditor(container) {
  // If already submitted, show locked state
  if (hasSubmittedThisWeek) {
    let html = '<div class="submitter-bar">' +
      '<span>Submitted as: <strong class="submitter-name">' + escapeHTML(state.submitter) + '</strong></span>' +
      '<button class="change-name-btn" id="change-name-btn">Change Name</button>' +
      '</div>';

    html += '<div class="empty-state">' +
      '<p style="font-size: 1.3rem; color: #fbbf24; margin-bottom: 12px;">\u2705 Rankings Submitted!</p>' +
      '<p>You\'ve already submitted your rankings for this week.</p>' +
      '<p style="color: #404040; margin-top: 8px;">Check the Leaderboard to see how things shake out.</p>' +
      '</div>';

    container.innerHTML = html;

    document.getElementById('change-name-btn').addEventListener('click', () => {
      state.submitter = null;
      localStorage.removeItem('tfg-submitter');
      hasSubmittedThisWeek = false;
      touchedSports.clear();
      SPORTS.forEach(s => { draftRankings[s] = [...MEMBERS]; });
      renderSubmitView();
    });
    return;
  }

  let html = '<div class="submitter-bar">' +
    '<span>Submitting as: <strong class="submitter-name">' + escapeHTML(state.submitter) + '</strong></span>' +
    '<button class="change-name-btn" id="change-name-btn">Change</button>' +
    '</div>';

  // Sport tabs
  html += '<div class="sport-tabs" id="sport-tabs">';
  SPORTS.forEach(sport => {
    const isActive = state.sport === sport;
    const isCompleted = touchedSports.has(sport);
    html += '<button class="sport-tab' + (isActive ? ' active' : '') + (isCompleted ? ' completed' : '') +
      '" data-sport="' + sport + '">' +
      SPORT_EMOJI[sport] + ' ' + SPORT_LABELS[sport] +
      ' <span class="checkmark">\u2713</span></button>';
  });
  html += '</div>';

  // Instructions
  html += '<div class="drag-instructions">Drag to reorder \u2014 #1 at top is best</div>';

  // Sortable list
  html += '<ul class="sortable-list" id="sortable-list">';
  draftRankings[state.sport].forEach((name, i) => {
    html += '<li class="sortable-item" data-name="' + escapeHTML(name) + '">' +
      '<span class="drag-handle">\u2630</span>' +
      '<span class="item-rank">' + (i + 1) + '</span>' +
      '<span class="item-name">' + escapeHTML(name) + '</span>' +
      '</li>';
  });
  html += '</ul>';

  // Submit button
  html += '<button class="submit-all-btn" id="submit-all-btn">Submit All Rankings</button>';

  container.innerHTML = html;

  // Init SortableJS
  initSortable();

  // Sport tab switching
  container.querySelectorAll('.sport-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      saveSortableOrder();
      state.sport = tab.dataset.sport;
      renderRankingEditor(container);
    });
  });

  // Change name
  document.getElementById('change-name-btn').addEventListener('click', () => {
    state.submitter = null;
    localStorage.removeItem('tfg-submitter');
    touchedSports.clear();
    SPORTS.forEach(s => { draftRankings[s] = [...MEMBERS]; });
    renderSubmitView();
  });

  // Submit
  document.getElementById('submit-all-btn').addEventListener('click', handleSubmit);
}

function initSortable() {
  const el = document.getElementById('sortable-list');
  if (!el) return;

  if (sortableInstance) {
    sortableInstance.destroy();
    sortableInstance = null;
  }

  sortableInstance = new Sortable(el, {
    animation: 200,
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    dragClass: 'sortable-drag',
    delay: 50,
    delayOnTouchOnly: true,
    touchStartThreshold: 3,
    onEnd: () => {
      touchedSports.add(state.sport);
      updateRankNumbers();
      saveSortableOrder();

      // Update tab checkmarks
      document.querySelectorAll('.sport-tab').forEach(tab => {
        tab.classList.toggle('completed', touchedSports.has(tab.dataset.sport));
      });
    },
  });
}

function saveSortableOrder() {
  const list = document.getElementById('sortable-list');
  if (!list) return;
  const items = list.querySelectorAll('.sortable-item');
  draftRankings[state.sport] = Array.from(items).map(item => item.dataset.name);
}

function updateRankNumbers() {
  const items = document.querySelectorAll('.sortable-item .item-rank');
  items.forEach((el, i) => { el.textContent = i + 1; });
}

async function handleSubmit() {
  const btn = document.getElementById('submit-all-btn');
  btn.disabled = true;
  btn.textContent = 'Submitting...';

  saveSortableOrder();

  try {
    await saveAllSubmissions();
    showToast('Rankings submitted!');
    showView('leaderboard');
  } catch (e) {
    console.error('Submit failed:', e);
    showToast('Failed to submit. Please try again.');
    btn.disabled = false;
    btn.textContent = 'Submit All Rankings';
  }
}

// ======== Admin View ========
function renderAdmin() {
  const content = document.getElementById('admin-content');

  let html = '<div class="admin-section"><h2>Current Week</h2>';

  if (state.activeWeek) {
    html += '<div class="admin-week-info">' +
      '<strong>' + escapeHTML(state.activeWeek.label) + '</strong> \u2014 ' +
      state.activeWeek.startDate + ' to ' + state.activeWeek.endDate +
      '<span class="admin-active-badge">\u25CF Active</span>' +
      '</div>';
  } else {
    html += '<p style="color: #525252; margin-bottom: 12px;">No active week.</p>';
  }

  html += '<button class="admin-btn" id="new-week-btn">Start New Week</button></div>';

  // Submissions section
  html += '<div class="admin-section"><h2>Submissions This Week</h2>' +
    '<div id="admin-submissions-list"><p style="color: #525252;">Loading...</p></div></div>';

  // All weeks
  html += '<div class="admin-section"><h2>All Weeks</h2>';
  if (state.weeks.length === 0) {
    html += '<p style="color: #525252;">No weeks created yet.</p>';
  } else {
    state.weeks.forEach(w => {
      html += '<div class="admin-week-info">' +
        '<strong>' + escapeHTML(w.label) + '</strong> \u2014 ' +
        w.startDate + ' to ' + w.endDate +
        (w.active ? '<span class="admin-active-badge">\u25CF Active</span>' : '') +
        '</div>';
    });
  }
  html += '</div>';

  content.innerHTML = html;

  // New week button
  document.getElementById('new-week-btn').addEventListener('click', async () => {
    if (!confirm('Start a new week? The current week will be archived.')) return;
    const btn = document.getElementById('new-week-btn');
    btn.disabled = true;
    btn.textContent = 'Creating...';
    try {
      await createNewWeek();
      renderAdmin();
    } catch (e) {
      console.error('Failed to create week:', e);
      showToast('Failed to create week.');
      btn.disabled = false;
      btn.textContent = 'Start New Week';
    }
  });

  // Load submissions
  if (state.activeWeek) {
    loadAdminSubmissions();
  } else {
    document.getElementById('admin-submissions-list').innerHTML =
      '<p style="color: #525252;">No active week.</p>';
  }
}

async function loadAdminSubmissions() {
  const container = document.getElementById('admin-submissions-list');

  try {
    const snapshot = await db.collection('submissions')
      .where('weekId', '==', state.activeWeek.id)
      .get();

    const submissions = snapshot.docs.map(doc => doc.data());

    // Group by submitter
    const bySubmitter = {};
    submissions.forEach(s => {
      if (!bySubmitter[s.submitter]) bySubmitter[s.submitter] = [];
      bySubmitter[s.submitter].push(s.sport);
    });

    if (Object.keys(bySubmitter).length === 0) {
      container.innerHTML = '<p style="color: #525252;">No submissions yet.</p>';
      return;
    }

    let html = '';
    Object.entries(bySubmitter).sort((a, b) => a[0].localeCompare(b[0])).forEach(([name, sports]) => {
      const sportLabels = sports.sort().map(s => SPORT_EMOJI[s] + ' ' + SPORT_LABELS[s]).join(', ');
      html += '<div class="admin-sub-item">' +
        '<span>' + escapeHTML(name) + '</span>' +
        '<span class="admin-sub-sports">' + sportLabels + '</span>' +
        '<button class="admin-reset-btn" data-name="' + escapeHTML(name) + '">Reset</button>' +
        '</div>';
    });

    container.innerHTML = html;

    // Bind reset buttons
    container.querySelectorAll('.admin-reset-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const name = btn.dataset.name;
        if (!confirm('Reset ' + name + '\'s submission? They will be able to resubmit.')) return;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          await resetSubmission(name, state.activeWeek.id);
          showToast(name + '\'s submission has been reset.');
          loadAdminSubmissions();
        } catch (e) {
          console.error('Reset failed:', e);
          showToast('Failed to reset.');
          btn.disabled = false;
          btn.textContent = 'Reset';
        }
      });
    });
  } catch (e) {
    console.error('Failed to load admin submissions:', e);
    container.innerHTML = '<p style="color: #ef4444;">Failed to load submissions.</p>';
  }
}

// ======== Utilities ========
function formatDate(date) {
  return date.toISOString().split('T')[0];
}

function escapeHTML(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}
