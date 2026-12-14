// ─── Wellbeing Feature ───

const wbState = {
    enabled: localStorage.getItem('wbEnabled') !== 'false',
    interval: parseInt(localStorage.getItem('wbInterval')) || 60,
    useAi: localStorage.getItem('wbUseAi') === 'true', // Default to OFF to respect manual interval
    goals: parseInt(localStorage.getItem('wbGoals')) || 8,
    selected: JSON.parse(localStorage.getItem('wbSelected') || '["lunch","water","stretch_walk","breathe"]'),
};

// wellbeingActivities is now loaded from shared-activities.js

let breakDurations = {};
let breakStartTimes = {};

function fmtDur(s) {
    const m = Math.floor(s / 60);
    return m >= 60 ? `${Math.floor(m/60)}h ${m%60}m` : `${m}m`;
}

async function initWellbeing() {
    const grid = document.getElementById('activitiesGrid');
    if (!grid) return;

    breakDurations = {};
    breakStartTimes = {};

    // Sync wellbeingGoals from server settings on load
    try {
        const sr = await fetch(`${API_BASE}/settings`);
        if (sr.ok) {
            const sd = await sr.json();
            if (sd.wellbeingGoals && sd.wellbeingGoals !== wbState.goals) {
                wbState.goals = sd.wellbeingGoals;
                localStorage.setItem('wbGoals', wbState.goals);
            }
        }
    } catch (_) { /* offline — use localStorage */ }

    try {
        const res = await fetch(`${API_BASE}/reports`);
        const data = await res.json();
        const d = new Date();
        const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const todayDayObj = data.timeline ? data.timeline.find(t => t.date === todayStr) : null;
        const todayBlocks = todayDayObj ? todayDayObj.blocks : [];
        const reasonMap = {
            lunch: ['lunch'], 
            dinner: ['lunch'],
            coffee: ['coffee'],
            driving: ['driving'],
            exercise: ['exercise'],
            personal: ['personal'],
            water: ['water'],
            stretch_walk: ['stretch_walk', 'walk'],
            walk: ['walk'],
            breathe: ['breathe'],
            take_break: ['breathe', 'mindful'],
            mindful: ['mindful'],
            focus: ['focus'],
            read: ['read']
        };
        const parseUtcDate = (str) => {
            if (!str) return null;
            let formatted = str;
            if (!formatted.includes('T') && formatted.includes(' ')) {
                formatted = formatted.replace(' ', 'T');
            }
            if (!formatted.endsWith('Z') && !formatted.includes('+')) {
                formatted = formatted + 'Z';
            }
            const d = new Date(formatted);
            return isNaN(d.getTime()) ? null : d.getTime();
        };
        const intervals = {};
        todayBlocks.forEach(b => {
            if (b.type === 'break' && b.reason) {
                const key = b.reason.replace('lock_', '');
                const ids = reasonMap[key] || [key];
                const t1 = parseUtcDate(b.start);
                const t2 = parseUtcDate(b.end) || Date.now();
                if (t1 && t2 > t1) {
                    ids.forEach(id => {
                        if (!intervals[id]) intervals[id] = [];
                        intervals[id].push({ start: t1, end: t2 });
                    });
                }
            }
        });

        Object.keys(intervals).forEach(id => {
            intervals[id].sort((a, b) => a.start - b.start);
            let merged = [];
            intervals[id].forEach(iv => {
                if (merged.length === 0) merged.push(iv);
                else {
                    let last = merged[merged.length - 1];
                    if (iv.start <= last.end) {
                        last.end = Math.max(last.end, iv.end);
                    } else {
                        merged.push(iv);
                    }
                }
            });
            let totalSecs = 0;
            merged.forEach(iv => totalSecs += Math.floor((iv.end - iv.start) / 1000));
            breakDurations[id] = totalSecs;
            breakStartTimes[id] = merged.map(iv => iv.start);
        });
    } catch (e) { /* offline */ }

    renderWellbeingCards();
    updateGoalProgress();

    const toggle = document.getElementById('wellbeingEnableToggle');
    const statusTxt = document.getElementById('wbToggleStatusText');
    if (toggle) {
        toggle.checked = wbState.enabled;
        if (statusTxt) {
            statusTxt.textContent = wbState.enabled ? 'ENABLED' : 'DISABLED';
            statusTxt.style.color = wbState.enabled ? 'var(--secondary, #10b981)' : 'var(--text-muted)';
        }
        toggle.onchange = e => {
            wbState.enabled = e.target.checked;
            localStorage.setItem('wbEnabled', wbState.enabled);
            if (statusTxt) {
                statusTxt.textContent = wbState.enabled ? 'ENABLED' : 'DISABLED';
                statusTxt.style.color = wbState.enabled ? 'var(--secondary, #10b981)' : 'var(--text-muted)';
            }
        };
    }
    // Setup Interval and AI toggle
    const intInp = document.getElementById('wbInterval');
    const aiToggle = document.getElementById('wbAiToggle');
    
    if (intInp) { 
        intInp.value = wbState.interval; 
        intInp.onchange = e => { 
            wbState.interval = parseInt(e.target.value) || 60; 
            localStorage.setItem('wbInterval', wbState.interval); 
        }; 
    }
    
    if (aiToggle) {
        aiToggle.checked = wbState.useAi;
        // Disable interval input if AI is taking over
        if (intInp) intInp.disabled = wbState.useAi;
        
        aiToggle.onchange = e => {
            wbState.useAi = e.target.checked;
            localStorage.setItem('wbUseAi', wbState.useAi);
            if (intInp) intInp.disabled = wbState.useAi;
        };
    }
    const goalsInp = document.getElementById('wbGoals');
    if (goalsInp) { goalsInp.value = wbState.goals; goalsInp.onchange = e => { wbState.goals = parseInt(e.target.value) || 8; localStorage.setItem('wbGoals', wbState.goals); }; }

    renderWellbeingSelected();
}

function toggleWellbeingActivity(id) {
    if (wbState.selected.includes(id)) {
        wbState.selected = wbState.selected.filter(x => x !== id);
    } else {
        wbState.selected.push(id);
    }
    localStorage.setItem('wbSelected', JSON.stringify(wbState.selected));
    renderWellbeingCards();
    renderWellbeingSelected();
}

function removeWellbeingActivity(id) {
    wbState.selected = wbState.selected.filter(x => x !== id);
    localStorage.setItem('wbSelected', JSON.stringify(wbState.selected));
    renderWellbeingCards();
    renderWellbeingSelected();
}

function updateStreak() {
    const today = new Date().toISOString().slice(0, 10);
    const lastDate = localStorage.getItem('wbStreakLastDate');
    let streak = parseInt(localStorage.getItem('wbStreak') || '0');
    const completed = wbState.selected.filter(id => (breakDurations[id] || 0) > 0).length;
    const goal = wbState.goals || 8;

    if (completed >= goal) {
        if (lastDate !== today) {
            const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
            streak = (lastDate === yesterday) ? streak + 1 : 1;
            localStorage.setItem('wbStreak', streak);
            localStorage.setItem('wbStreakLastDate', today);
        }
    }
    const el = document.getElementById('wbStreakDisplay');
    if (el) {
        el.textContent = streak > 0 ? `🔥 ${streak} day streak` : '';
        el.style.display = streak > 0 ? 'block' : 'none';
    }
}

function updateGoalProgress() {
    const bar = document.getElementById('wbGoalProgressBar');
    const label = document.getElementById('wbGoalProgressLabel');
    const fill = document.getElementById('wbGoalProgressFill');
    if (!bar || !label || !fill) return;

    const completed = wbState.selected.filter(id => (breakDurations[id] || 0) > 0).length;
    const goal = wbState.goals || 8;
    const pct = Math.min(100, Math.round((completed / goal) * 100));

    bar.style.display = 'block';
    label.textContent = `${completed} / ${goal}`;
    label.style.color = completed >= goal ? 'var(--secondary,#10b981)' : 'var(--text-dim)';
    fill.style.width = pct + '%';
    updateStreak();
}

function renderWellbeingCards() {
    const grid = document.getElementById('activitiesGrid');
    if (!grid) return;
    function fmt12h(ts) {
        const d = new Date(ts);
        let h = d.getHours();
        const m = String(d.getMinutes()).padStart(2, '0');
        const ap = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return `${h}:${m} ${ap}`;
    }
    const clockSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
    grid.innerHTML = wellbeingActivities.map(act => {
        const isSelected = wbState.selected.includes(act.id);
        const dur = breakDurations[act.id] || 0;
        const breaks = breakStartTimes[act.id] || [];
        let footerTime = '';
        if (breaks.length === 1) {
            footerTime = `<span class="wb-card-time">Started ${fmt12h(breaks[0])}</span><span class="wb-card-time-sep"></span>`;
        } else if (breaks.length > 1) {
            footerTime = `<span class="wb-card-time">${breaks.length} sessions (Last: ${fmt12h(breaks[breaks.length - 1])})</span><span class="wb-card-time-sep"></span>`;
        }
        const detailDur = dur > 0 ? `<span>Today: ${fmtDur(dur)}</span>` : `<span>0m today</span>`;
        const emojiOrIcon = act.emoji || act.svgIcon || '❓';
        return `
        <div class="wb-card ${isSelected ? 'wb-card-selected' : ''}" style="--act-color: ${act.color}" onclick="toggleWellbeingActivity('${act.id}')">
            <div class="wb-card-icon-wrap">${emojiOrIcon}</div>
            <div class="wb-card-content">
                <div class="wb-card-header">
                    <h4 class="wb-card-title">${act.title}</h4>
                    <div class="wb-check-circle"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg></div>
                </div>
                <div class="wb-card-footer">${clockSvg}${footerTime}${detailDur}</div>
            </div>
            <div class="wb-card-selection-overlay">
                <label class="wb-checkbox" onclick="event.stopPropagation()">
                    <input type="checkbox" ${isSelected ? 'checked' : ''} onchange="toggleWellbeingActivity('${act.id}')">
                    <span class="wb-check-box"></span>
                </label>
            </div>
        </div>`;
    }).join('');
}

function renderWellbeingSelected() {
    const list = document.getElementById('selectedActivitiesList');
    if (!list) return;
    if (wbState.selected.length === 0) {
        list.innerHTML = '<div class="wb-empty-selected">No activities selected.<br>Click cards to add.</div>';
        return;
    }
    const dragDots = `<svg width="12" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="8" cy="5" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="8" cy="19" r="2"/><circle cx="16" cy="5" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="16" cy="19" r="2"/></svg>`;
    const trashSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
    list.innerHTML = wbState.selected.map((id, i) => {
        const act = wellbeingActivities.find(a => a.id === id);
        if (!act) return '';
        const dur = breakDurations[id] || 0;
        const displayTime = dur > 0 ? `Today: ${fmtDur(dur)}` : `0m today`;
        return `<div class="wb-selected-item ${i === 0 ? 'wb-selected-item-first' : ''}" draggable="true" data-id="${id}">
            <div class="wb-drag-handle">${dragDots}</div>
            <div class="wb-selected-item-content">
                <div class="wb-selected-item-title">${i+1}. ${act.title}</div>
                <div class="wb-selected-item-desc">${displayTime}</div>
            </div>
            <button class="wb-remove-btn" onclick="removeWellbeingActivity('${id}')" title="Remove">${trashSvg}</button>
        </div>`;
    }).join('');
}

function saveWellbeingSettings() {
    wbState.interval = parseInt(document.getElementById('wbInterval')?.value) || 60;
    wbState.useAi = document.getElementById('wbAiToggle')?.checked || false;
    wbState.goals = parseInt(document.getElementById('wbGoals')?.value) || 8;
    
    localStorage.setItem('wbInterval', wbState.interval);
    localStorage.setItem('wbUseAi', wbState.useAi);
    localStorage.setItem('wbGoals', wbState.goals);
    
    // Updated to use the correct policies endpoint (PUT) and field names expected by the API
    fetch(`${API_BASE}/policies`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            breakIntervalMinutes: wbState.interval
            // The API currently does not expose an AI flag for breaks; placeholder for future
            // useAiDynamicBreak: wbState.useAi,
            // wellbeingGoals: wbState.goals
        })
    })
      .then(() => {
        // Invalidate the in‑memory settings cache so the running agent picks up the change
        if (window.invalidateSettingsCache) {
          window.invalidateSettingsCache();
        }
      })
      .catch(e => console.error('Failed to sync wellbeing settings'));

    const btn = document.getElementById('saveWellbeingBtn');
    if (btn) { btn.textContent = 'Saved!'; setTimeout(() => { btn.textContent = 'Save Settings'; }, 1500); }
}

window.toggleWellbeingActivity = toggleWellbeingActivity;
window.removeWellbeingActivity = removeWellbeingActivity;
window.saveWellbeingSettings = saveWellbeingSettings;
window.initWellbeing = initWellbeing;
window.updateStreak = updateStreak;
