

        // Theme logic
        function loadAdminTheme() {
            const savedTheme = localStorage.getItem('admin_theme') || 'light';
            document.body.setAttribute('data-theme', savedTheme);
            const icon = document.getElementById('themeToggleIcon');
            if (icon) icon.textContent = savedTheme === 'dark' ? '🌙' : '☀️';
        }
        function toggleAdminTheme() {
            const currentTheme = document.body.getAttribute('data-theme') || 'dark';
            const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
            document.body.setAttribute('data-theme', newTheme);
            localStorage.setItem('admin_theme', newTheme);
            const icon = document.getElementById('themeToggleIcon');
            if (icon) icon.textContent = newTheme === 'dark' ? '🌙' : '☀️';
        }
        loadAdminTheme();

        // Navigation logic
        document.querySelectorAll('.nav-item').forEach(item => {
            item.addEventListener('click', () => {
                document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
                document.querySelectorAll('.view-pane').forEach(v => v.classList.remove('active'));

                item.classList.add('active');
                document.getElementById(item.getAttribute('data-target')).classList.add('active');
            });
        });

        // Tooltip logic
        const tooltip = document.getElementById('timelineTooltip');
        function showTooltip(e, text) {
            tooltip.textContent = text;
            tooltip.style.display = 'block';
            tooltip.style.left = (e.pageX + 15) + 'px';
            tooltip.style.top = (e.pageY + 15) + 'px';
        }
        function hideTooltip() {
            tooltip.style.display = 'none';
        }

        let currentTenantId = 1;
        let selectedTenantData = null;
        let isSamlEnabled = false;
        let samlSsoUrl = null;

        // Check authentication state
        function checkAdminAuth() {
            const token = sessionStorage.getItem('admin_token');
            const adminName = sessionStorage.getItem('admin_name');
            const adminRole = sessionStorage.getItem('admin_role');

            if (!token) {
                document.getElementById('adminLoginOverlay').style.display = 'flex';
                document.querySelector('.sidebar').style.display = 'none';
                document.querySelector('.main-container').style.display = 'none';
                return false;
            }

            document.getElementById('adminLoginOverlay').style.display = 'none';
            document.querySelector('.sidebar').style.display = 'flex';
            document.querySelector('.main-container').style.display = 'flex';
            document.getElementById('sidebarAdminName').textContent = adminName || 'Admin';
            document.getElementById('sidebarAdminRole').textContent = adminRole === 'superadmin' ? 'Super Admin' : 'Company Admin';
            
            return true;
        }

        async function handleAdminLogin() {
            const email = document.getElementById('adminEmail').value.trim();
            const loginError = document.getElementById('adminLoginError');
            const loginBtn = document.getElementById('adminLoginBtn');

            if (!email) {
                loginError.textContent = 'Please enter your email address';
                loginError.style.display = 'block';
                return;
            }

            if (isSamlEnabled && samlSsoUrl) {
                loginBtn.disabled = true;
                loginBtn.textContent = 'Redirecting to Corporate SSO...';
                loginError.style.display = 'none';

                const onSsoMessage = async function(event) {
                    if (event.data && event.data.samlToken) {
                        window.removeEventListener('message', onSsoMessage);
                        sessionStorage.setItem('admin_token', event.data.samlToken);
                        try {
                            const payload = JSON.parse(atob(event.data.samlToken));
                            sessionStorage.setItem('admin_name', payload.email ? payload.email.split('@')[0] : 'Admin');
                            sessionStorage.setItem('admin_role', payload.role || 'admin');
                        } catch (e) {
                            sessionStorage.setItem('admin_name', 'Admin');
                            sessionStorage.setItem('admin_role', 'admin');
                        }

                        loginBtn.disabled = false;
                        loginBtn.textContent = 'Sign In with Corporate SSO';

                        if (checkAdminAuth()) {
                            await fetchTenants();
                        }
                    }
                };
                window.addEventListener('message', onSsoMessage);
                window.open(samlSsoUrl, 'Corporate SSO Sign-in', 'width=500,height=600');
                
                setTimeout(() => {
                    if (loginBtn.disabled && loginBtn.textContent.includes('Redirecting')) {
                        loginBtn.disabled = false;
                        loginBtn.textContent = 'Sign In with Corporate SSO';
                    }
                }, 10000);
                return;
            }

            const password = document.getElementById('adminPassword').value.trim();
            if (!password) {
                loginError.textContent = 'Please enter your password';
                loginError.style.display = 'block';
                return;
            }

            loginBtn.disabled = true;
            loginBtn.textContent = 'Verifying credentials...';
            loginError.style.display = 'none';

            try {
                const res = await fetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email, password })
                });

                const data = await res.json();
                if (res.ok) {
                    if (data.user.role !== 'admin' && data.user.role !== 'superadmin') {
                        loginError.textContent = 'Access denied. Account is not an administrator.';
                        loginError.style.display = 'block';
                    } else {
                        sessionStorage.setItem('admin_token', data.token);
                        sessionStorage.setItem('admin_name', data.user.name);
                        sessionStorage.setItem('admin_role', data.user.role);
                        
                        document.getElementById('adminEmail').value = '';
                        document.getElementById('adminPassword').value = '';
                        
                        if (checkAdminAuth()) {
                            await fetchTenants();
                        }
                    }
                } else {
                    loginError.textContent = data.error || 'Invalid credentials';
                    loginError.style.display = 'block';
                }
            } catch (err) {
                loginError.textContent = 'Server connection failed: ' + err.message;
                loginError.style.display = 'block';
            } finally {
                loginBtn.disabled = false;
                loginBtn.textContent = 'Sign In as Admin';
            }
        }

        function handleAdminLogout() {
            sessionStorage.removeItem('admin_token');
            sessionStorage.removeItem('admin_name');
            sessionStorage.removeItem('admin_role');
            checkAdminAuth();
        }

        // Shared Admin Profile Population
        function populateAdminProfile(admin) {
            if (!admin) return;
            document.getElementById('sidebarAdminName').textContent = admin.name || 'Admin';
            document.getElementById('sidebarAdminAvatar').src = admin.avatar_url || '';
            
            document.getElementById('profilePreviewName').textContent = admin.name || 'Admin';
            document.getElementById('profilePreviewEmail').textContent = admin.email || '';
            
            if (document.activeElement !== document.getElementById('profileName')) {
                document.getElementById('profileName').value = admin.name || '';
            }
            if (document.activeElement !== document.getElementById('profileEmail')) {
                document.getElementById('profileEmail').value = admin.email || '';
            }
            document.getElementById('profileAvatarUrl').value = admin.avatar_url || '';
            document.getElementById('profileAvatarPreview').src = admin.avatar_url || '';
            if (admin.avatar_url) {
                document.getElementById('profileFileName').textContent = 'Avatar Image Uploaded';
            } else {
                document.getElementById('profileFileName').textContent = 'No file chosen';
            }
        }

        // Fetch Tenants list and load first
        async function fetchTenants() {
            if (!checkAdminAuth()) return;
            const token = sessionStorage.getItem('admin_token');
            try {
                const res = await fetch('/api/admin/metrics', {
                    headers: { 'Authorization': token }
                });
                if (res.status === 401) {
                    handleAdminLogout();
                    return;
                }
                const data = await res.json();
                
                // Populate Tenant Select
                const select = document.getElementById('tenantSelect');
                select.innerHTML = '';
                data.tenants.forEach(t => {
                    const opt = document.createElement('option');
                    opt.value = t.id;
                    opt.textContent = t.name;
                    select.appendChild(opt);
                });

                // Show/hide tenant selector group based on role
                const selectorGroup = document.querySelector('.tenant-selector-group');
                if (data.role === 'superadmin') {
                    selectorGroup.style.display = 'flex';
                } else {
                    selectorGroup.style.display = 'none';
                }

                currentTenantId = data.tenant.id;
                select.value = currentTenantId;
                
                // Populate Admin profile details on load!
                populateAdminProfile(data.admin);
                
                await renderMetrics(data);
            } catch (err) {
                console.error('Failed to load tenants list:', err);
            }
        }

        async function loadTenantMetrics() {
            if (!checkAdminAuth()) return;
            const token = sessionStorage.getItem('admin_token');
            const select = document.getElementById('tenantSelect');
            const queryParam = select && select.value ? '?tenant_id=' + select.value : '';

            try {
                const res = await fetch('/api/admin/metrics' + queryParam, {
                    headers: { 'Authorization': token }
                });
                if (res.status === 401) {
                    handleAdminLogout();
                    return;
                }
                const data = await res.json();
                currentTenantId = data.tenant.id;
                
                // Populate Admin Profile Settings & Sidebar Avatar
                populateAdminProfile(data.admin);
                
                await renderMetrics(data);
            } catch (err) {
                console.error('Failed to load metrics:', err);
            }
        }

        async function renderMetrics(data) {
            selectedTenantData = data;

            // 1. Update branding headers
            document.getElementById('headerTenantName').textContent = data.tenant.name;
            document.getElementById('headerTenantDomain').textContent = 'Official domain: @' + data.tenant.domain;
            
            const sidebarLogo = document.getElementById('sidebarLogoLetter');
            sidebarLogo.textContent = data.tenant.name.slice(0, 1).toUpperCase();
            
            if (data.tenant.logo_url) {
                sidebarLogo.style.backgroundImage = "url('" + data.tenant.logo_url + "')";
                sidebarLogo.style.backgroundSize = 'cover';
                sidebarLogo.textContent = '';
            } else {
                sidebarLogo.style.backgroundImage = 'none';
                sidebarLogo.style.background = 'linear-gradient(135deg, var(--primary), var(--secondary))';
            }

            // 2. Populate SAML settings
            document.getElementById('companyName').value = data.tenant.name;
            document.getElementById('companyDomain').value = data.tenant.domain;
            document.getElementById('logoUrl').value = data.tenant.logo_url || '';
            if (data.tenant.logo_url) {
                document.getElementById('logoFileName').textContent = 'Branding Logo Uploaded';
            } else {
                document.getElementById('logoFileName').textContent = 'No file chosen';
            }
            document.getElementById('samlEnabled').checked = data.tenant.saml_enabled === 1;
            document.getElementById('samlIssuer').value = data.tenant.saml_issuer || '';
            document.getElementById('samlEntryPoint').value = data.tenant.saml_entry_point || '';
            document.getElementById('samlCert').value = data.tenant.saml_cert || '';
            document.getElementById('officeWifiSsid').value = data.tenant.office_wifi_ssid || '';
            document.getElementById('officeLatitude').value = (data.tenant.office_latitude !== null && data.tenant.office_latitude !== undefined) ? data.tenant.office_latitude : '';
            document.getElementById('officeLongitude').value = (data.tenant.office_longitude !== null && data.tenant.office_longitude !== undefined) ? data.tenant.office_longitude : '';
            document.getElementById('officeGeofenceRadius').value = (data.tenant.office_geofence_radius !== null && data.tenant.office_geofence_radius !== undefined) ? data.tenant.office_geofence_radius : '';

            // 3. Populate Policies form
            if (data.policy) {
                document.getElementById('breakInterval').value = data.policy.break_interval_minutes;
                document.getElementById('enforceLock').checked = data.policy.enforce_screen_lock === 1;
                document.getElementById('activeHoursStart').value = data.policy.active_hours_start || '09:00';
                document.getElementById('activeHoursEnd').value = data.policy.active_hours_end || '18:00';
            }

            // 4. Update Telemetry Cards
            const empCount = data.employees.length;
            document.getElementById('telOnline').textContent = data.employees.filter(e => e.status === 'active').length;
            document.getElementById('telAttended').textContent = empCount;
            document.getElementById('telIdle').textContent = data.employees.filter(e => e.status === 'away').length;
            document.getElementById('telLeave').textContent = data.employees.filter(e => e.status === 'break').length;

            // 5. Update Wellness widget to Team statistics by default & Render Company App Analytics
            resetWellnessToTeam();
            renderCompanyAppAnalytics(data);

            // 6. Populate Timeline Rows
            const timelineList = document.getElementById('timelineContainerList');
            timelineList.innerHTML = '';
            if (empCount === 0) {
                timelineList.innerHTML = '<p style="color:var(--text-dim); text-align:center;">No employee tracking logs synced yet.</p>';
            } else {
                data.employees.forEach(emp => {
                    const tr = document.createElement('div');
                    tr.className = 'timeline-row-item';
                    tr.setAttribute('data-user-id', emp.id);
                    tr.style.cursor = 'pointer';
                    tr.onclick = () => selectEmployee(emp.id);
                    
                    const statusClass = emp.status === 'active' ? 'active' : (emp.status === 'idle' ? 'idle' : 'offline');
                    const statusLabel = emp.status.toUpperCase();
                    const initial = emp.name.slice(0,1).toUpperCase();
                    const userProfile = '<div class="timeline-user-profile">' +
                        '<div class="user-avatar" style="background:#e0f2fe; color:var(--accent); font-size:0.8rem; font-weight:700;">' + initial + '</div>' +
                        '<div>' +
                            '<strong style="font-size:0.85rem; display:block; max-width:80px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + emp.name + '</strong>' +
                            '<span class="status-pill ' + statusClass + '" style="font-size:0.65rem; padding: 2px 6px; margin-top: 4px; gap: 4px;"><span class="status-dot" style="width: 5px; height: 5px;"></span>' + statusLabel + '</span>' +
                        '</div>' +
                    '</div>';
                    
                    let timelineBar = '<div class="timeline-bar">';
                    if (emp.timelineSegments && emp.timelineSegments.length > 0) {
                        emp.timelineSegments.forEach(seg => {
                            timelineBar += '<div class="timeline-segment ' + seg.type + '" style="width: ' + seg.width + '%;"' +
                                ' data-title="' + seg.title.replace(/"/g, '&quot;') + '"' +
                                ' onmouseenter="showTooltip(event, this.dataset.title)"' +
                                ' onmouseleave="hideTooltip()"' +
                                '></div>';
                        });
                    } else {
                        timelineBar += '<div class="timeline-segment other" style="width: 100%;"' +
                            ' data-title="No activity logged today"' +
                            ' onmouseenter="showTooltip(event, this.dataset.title)"' +
                            ' onmouseleave="hideTooltip()"' +
                            '></div>';
                    }
                    timelineBar += '</div>';
                    
                    tr.innerHTML = userProfile + timelineBar;
                    timelineList.appendChild(tr);
                });
            }

            // 7. Update Employee List Table
            const tableBody = document.querySelector('#employeeAdminTable tbody');
            tableBody.innerHTML = '';
            window.currentEmployeesList = data.employees;
            if (empCount === 0) {
                tableBody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--text-dim);">No employee accounts registered.</td></tr>';
            } else {
                data.employees.forEach((emp, index) => {
                    const row = document.createElement('tr');
                    row.style.borderBottom = '1px solid var(--border)';
                    row.style.cursor = 'pointer';
                    row.onclick = (e) => {
                        if (e.target.tagName === 'BUTTON') return;
                        selectEmployee(emp.id);
                    };
                    
                    const statusClass = emp.status === 'active' ? 'active' : (emp.status === 'idle' ? 'idle' : 'offline');
                    const statusHtml = '<span class="status-pill ' + statusClass + '"><span class="status-dot"></span>' + emp.status.toUpperCase() + '</span>';
                    
                    const hasOverride = emp.break_interval_override !== null || emp.enforce_screen_lock_override !== null;
                    const overrideBadge = hasOverride ? ' <span style="font-size:0.65rem; font-weight:700; padding:2px 6px; border-radius:4px; background:var(--primary-dim); color:var(--primary); margin-left:6px; vertical-align:middle; text-transform:uppercase;">Override</span>' : '';
                    
                    const avatarHtml = '<div style="display:flex; align-items:center; gap:10px;">' +
                        '<img src="' + (emp.avatar_url || '') + '" onerror="handleAvatarError(this)" style="width:28px; height:28px; border-radius:50%; object-fit:cover; background:var(--border); border:1px solid var(--border);">' +
                        '<span style="font-weight:700; color:var(--text);">' + emp.name + overrideBadge + '</span>' +
                        '</div>';

                    row.innerHTML = '<td style="padding:12px;">' + avatarHtml + '</td>' +
                        '<td style="padding:12px; color:var(--text-dim); font-size:0.9rem;">' + emp.email + '</td>' +
                        '<td style="padding:12px;">' + statusHtml + '</td>' +
                        '<td style="padding:12px; font-weight:600;">' + (emp.clockIn || '09:00 AM') + '</td>' +
                        '<td style="padding:12px; font-weight:700;">' + emp.totalWorkHours + ' hrs</td>' +
                        '<td style="padding:12px; text-align:right; white-space:nowrap;">' +
                            '<button onclick="openEditUserModal(' + index + ')" style="background:var(--primary-dim); color:var(--primary); padding:6px 12px; font-size:0.75rem; border-radius:6px; cursor:pointer; margin-right:8px; border:1px solid transparent; font-weight:600; font-family:inherit;">Edit</button>' +
                            '<button onclick="handleDeleteUser(' + emp.id + ')" style="background:rgba(239,68,68,0.08); color:var(--danger); padding:6px 12px; font-size:0.75rem; border-radius:6px; cursor:pointer; border:1px solid transparent; font-weight:600; font-family:inherit;">Delete</button>' +
                        '</td>';
                    tableBody.appendChild(row);
                });
            }

            // 8. Update Overtime banner dynamically
            const scheduledHrs = data.scheduledHours || 8.0;
            const overtimeBanner = document.querySelector('.alert-banner');
            if (empCount > 0) {
                const empsSorted = [...data.employees].sort((a, b) => parseFloat(b.totalWorkHours) - parseFloat(a.totalWorkHours));
                const topEmp = empsSorted[0];
                const topHours = parseFloat(topEmp.totalWorkHours);
                if (topHours > scheduledHrs) {
                    const extraHrs = topHours - scheduledHrs;
                    const extraHrsInt = Math.floor(extraHrs);
                    const extraMins = Math.round((extraHrs - extraHrsInt) * 60);
                    const extraStr = (extraHrsInt > 0 ? extraHrsInt + 'h ' : '') + extraMins + 'm';
                    document.getElementById('overtimeAlertText').textContent = topEmp.name + ' recorded the highest overtime ' + extraStr + ' beyond scheduled working hours (' + scheduledHrs.toFixed(1) + 'h/day).';
                    overtimeBanner.style.display = 'flex';
                } else {
                    overtimeBanner.style.display = 'none';
                }
            } else {
                overtimeBanner.style.display = 'none';
            }
        }

        // Form Submit: Save SAML Settings
        document.getElementById('samlForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const payload = {
                tenant_id: currentTenantId,
                company_name: document.getElementById('companyName').value.trim(),
                company_domain: document.getElementById('companyDomain').value.trim(),
                logo_url: document.getElementById('logoUrl').value.trim(),
                saml_enabled: document.getElementById('samlEnabled').checked,
                saml_entry_point: document.getElementById('samlEntryPoint').value.trim(),
                saml_issuer: document.getElementById('samlIssuer').value.trim(),
                saml_cert: document.getElementById('samlCert').value.trim()
            };

            const brandingPayload = {
                tenant_id: currentTenantId,
                office_wifi_ssid: document.getElementById('officeWifiSsid').value.trim(),
                office_latitude: document.getElementById('officeLatitude').value ? parseFloat(document.getElementById('officeLatitude').value) : null,
                office_longitude: document.getElementById('officeLongitude').value ? parseFloat(document.getElementById('officeLongitude').value) : null,
                office_geofence_radius: document.getElementById('officeGeofenceRadius').value ? parseFloat(document.getElementById('officeGeofenceRadius').value) : null
            };

            try {
                const res = await fetch('/api/admin/tenant/settings', {
                    method: 'POST',
                    headers: { 
                        'Content-Type': 'application/json',
                        'Authorization': sessionStorage.getItem('admin_token')
                    },
                    body: JSON.stringify(payload)
                });
                
                const resBranding = await fetch('/api/admin/branding', {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': sessionStorage.getItem('admin_token')
                    },
                    body: JSON.stringify(brandingPayload)
                });

                if (res.ok && resBranding.ok) {
                    alert('SAML, branding, and geofencing configurations updated successfully!');
                    await fetchTenants();
                } else {
                    const errText = !res.ok ? await res.text() : await resBranding.text();
                    alert('Save settings failed: ' + errText);
                }
            } catch (err) {
                alert('Save settings failed: ' + err.message);
            }
        });

        // Form Submit: Save Policies
        document.getElementById('policyForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const break_interval_minutes = parseInt(document.getElementById('breakInterval').value);
            const enforce_screen_lock = document.getElementById('enforceLock').checked;
            const active_hours_start = document.getElementById('activeHoursStart').value || '09:00';
            const active_hours_end = document.getElementById('activeHoursEnd').value || '18:00';

            try {
                const res = await fetch('/api/admin/policies', {
                    method: 'POST',
                    headers: { 
                        'Content-Type': 'application/json',
                        'Authorization': sessionStorage.getItem('admin_token')
                    },
                    body: JSON.stringify({ tenant_id: currentTenantId, break_interval_minutes, enforce_screen_lock, active_hours_start, active_hours_end })
                });
                if (res.ok) {
                    alert('Tenant policy deployed successfully!');
                    await loadTenantMetrics();
                }
            } catch (err) {
                alert('Policy deployment failed: ' + err.message);
            }
        });

        function selectEmployee(empId) {
            const emp = selectedTenantData.employees.find(e => e.id === empId);
            if (!emp) return;

            document.querySelectorAll('.timeline-row-item').forEach(item => {
                item.classList.remove('selected-employee');
                if (item.getAttribute('data-user-id') == empId) {
                    item.classList.add('selected-employee');
                }
            });

            // ── Update Wellness Index Widget to Selected Employee ──
            document.getElementById('wellnessTitle').textContent = 'Employee Wellness Index';
            document.getElementById('wellnessSubtitle').textContent = 'Individual focus density index';
            document.getElementById('wellnessResetBtn').style.display = 'block';

            document.getElementById('wellName').textContent = emp.name;
            const statusClass = emp.status === 'active' ? 'active' : (emp.status === 'idle' ? 'idle' : 'offline');
            const statusLabel = emp.status === 'active' ? 'ACTIVE' : emp.status.toUpperCase();
            
            const wellStatus = document.getElementById('wellStatus');
            wellStatus.className = 'status-pill ' + statusClass;
            wellStatus.innerHTML = '<span class="status-dot"></span>' + statusLabel;
            
            document.getElementById('wellClockIn').textContent = emp.clockIn || '09:00 AM';
            document.getElementById('wellFocusPct').textContent = emp.focusPct + '%';
            document.getElementById('wellActivityPct').textContent = (emp.focusPct > 0 ? Math.round(emp.focusPct * 0.25) : 18.5) + '%';
            
            const avatar = document.getElementById('wellAvatar');
            avatar.textContent = emp.name.slice(0, 1).toUpperCase();
            avatar.style.background = 'linear-gradient(135deg, var(--primary), var(--secondary))';
            
            const circle = document.getElementById('wellRadialCircle');
            const circumference = 314.15;
            const offset = circumference - (emp.focusPct / 100) * circumference;
            circle.setAttribute('stroke-dashoffset', offset);

            // ── Update Focus & App Audit Card ──
            const auditCard = document.getElementById('employeeAuditCard');
            auditCard.style.display = 'flex';

            document.getElementById('auditName').textContent = emp.name;
            document.getElementById('auditEmail').textContent = emp.email;
            document.getElementById('auditAvatar').textContent = emp.name.slice(0, 1).toUpperCase();

            // Formatter helper
            function formatDuration(sec) {
                if (!sec || sec < 0) return '0m';
                const hrs = Math.floor(sec / 3600);
                const mins = Math.floor((sec % 3600) / 60);
                if (hrs > 0) {
                    return hrs + 'h ' + mins + 'm';
                }
                return mins + 'm';
            }

            const appList = document.getElementById('auditAppUsageList');
            appList.innerHTML = '';
            if (!emp.appUsage || emp.appUsage.length === 0) {
                appList.innerHTML = '<p style="color:var(--text-dim); font-size:0.85rem; margin:0;">No app usage telemetry synchronized yet.</p>';
            } else {
                const maxSeconds = Math.max(...emp.appUsage.map(a => a.total_seconds), 1);
                emp.appUsage.forEach(app => {
                    const pct = Math.round((app.total_seconds / maxSeconds) * 100);
                    const item = document.createElement('div');
                    item.style.display = 'flex';
                    item.style.flexDirection = 'column';
                    item.style.gap = '4px';
                    item.innerHTML = 
                        '<div style="display:flex; justify-content:space-between; font-size:0.8rem; font-weight:600;">' +
                            '<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:160px; color:var(--text);">' + app.app_name + '</span>' +
                            '<span style="color:var(--text-dim);">' + formatDuration(app.total_seconds) + '</span>' +
                        '</div>' +
                        '<div style="background:var(--border); height:6px; border-radius:99px; overflow:hidden;">' +
                            '<div style="background:linear-gradient(to right, var(--primary), var(--secondary)); width:' + pct + '%; height:100%; border-radius:99px;"></div>' +
                        '</div>';
                    appList.appendChild(item);
                });
            }

            const streakVal = emp.focusPct > 85 ? '<span style="color:var(--danger);">⚠️ High Strain Risk</span>' : '<span style="color:var(--secondary);">✓ Normal</span>';
            document.getElementById('diagStreak').innerHTML = streakVal;

            const _sched = (selectedTenantData && selectedTenantData.scheduledHours) ? selectedTenantData.scheduledHours : 8.0;
            const otVal = parseFloat(emp.totalWorkHours) > _sched ? '<span style="color:#f59e0b;">⚠️ Overtime (' + (parseFloat(emp.totalWorkHours) - _sched).toFixed(1) + 'h)</span>' : '<span style="color:var(--text-dim);">No Overtime</span>';
            document.getElementById('diagOvertime').innerHTML = otVal;

            let lockVal = '<span style="color:var(--text-dim);">Default (Enforced)</span>';
            if (emp.enforce_screen_lock_override !== null) {
                lockVal = emp.enforce_screen_lock_override === 1 ? '<span style="color:var(--secondary);">Custom (Enforced)</span>' : '<span style="color:var(--danger);">Custom (Disabled)</span>';
            } else if (selectedTenantData.policy && selectedTenantData.policy.enforce_screen_lock === 0) {
                lockVal = '<span style="color:var(--danger);">Default (Disabled)</span>';
            }
            document.getElementById('diagLockOverride').innerHTML = lockVal;
        }

        function resetWellnessToTeam() {
            if (!selectedTenantData || selectedTenantData.employees.length === 0) return;
            
            document.getElementById('wellnessTitle').textContent = 'Team Wellness Index';
            document.getElementById('wellnessSubtitle').textContent = 'Average focus density index';
            document.getElementById('wellnessResetBtn').style.display = 'none';
            
            const emps = selectedTenantData.employees;
            const avgFocus = Math.round(emps.reduce((sum, e) => sum + (e.focusPct || 0), 0) / emps.length);
            const onlineCount = emps.filter(e => e.status === 'active').length;
            
            document.getElementById('wellName').textContent = 'Entire Team';
            
            const wellStatus = document.getElementById('wellStatus');
            wellStatus.className = 'status-pill active';
            wellStatus.innerHTML = '<span class="status-dot"></span>' + onlineCount + ' ONLINE';
            
            let earliest = null;
            emps.forEach(e => {
                if (e.clockIn) {
                    if (!earliest || e.clockIn < earliest) earliest = e.clockIn;
                }
            });
            document.getElementById('wellClockIn').textContent = earliest || '09:00 AM';
            document.getElementById('wellFocusPct').textContent = avgFocus + '%';
            document.getElementById('wellActivityPct').textContent = Math.round(avgFocus * 0.25) + '%';
            
            const avatar = document.getElementById('wellAvatar');
            avatar.textContent = 'T';
            avatar.style.background = 'linear-gradient(135deg, var(--primary), var(--secondary))';
            
            const circle = document.getElementById('wellRadialCircle');
            const circumference = 314.15;
            const offset = circumference - (avgFocus / 100) * circumference;
            circle.setAttribute('stroke-dashoffset', offset);

            document.getElementById('employeeAuditCard').style.display = 'none';
            document.querySelectorAll('.timeline-row-item').forEach(item => {
                item.classList.remove('selected-employee');
            });
        }

        function renderCompanyAppAnalytics(data) {
            const companyApps = {};
            data.employees.forEach(emp => {
                if (emp.appUsage) {
                    emp.appUsage.forEach(app => {
                        companyApps[app.app_name] = (companyApps[app.app_name] || 0) + app.total_seconds;
                    });
                }
            });

            const sortedApps = Object.entries(companyApps)
                .map(entry => ({ name: entry[0], seconds: entry[1] }))
                .sort((a, b) => b.seconds - a.seconds)
                .slice(0, 5);

            const companyAppList = document.getElementById('companyAppUsageList');
            companyAppList.innerHTML = '';
            
            function formatDuration(sec) {
                if (!sec || sec < 0) return '0m';
                const hrs = Math.floor(sec / 3600);
                const mins = Math.floor((sec % 3600) / 60);
                if (hrs > 0) return hrs + 'h ' + mins + 'm';
                return mins + 'm';
            }

            if (sortedApps.length === 0) {
                companyAppList.innerHTML = '<p style="color:var(--text-dim); font-size:0.85rem; margin:0;">No app telemetry synchronized yet.</p>';
            } else {
                const maxSeconds = Math.max(...sortedApps.map(a => a.seconds), 1);
                sortedApps.forEach(app => {
                    const pct = Math.round((app.seconds / maxSeconds) * 100);
                    const item = document.createElement('div');
                    item.style.display = 'flex';
                    item.style.flexDirection = 'column';
                    item.style.gap = '4px';
                    item.innerHTML = 
                        '<div style="display:flex; justify-content:space-between; font-size:0.8rem; font-weight:600;">' +
                            '<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:160px; color:var(--text);">' + app.name + '</span>' +
                            '<span style="color:var(--text-dim);">' + formatDuration(app.seconds) + '</span>' +
                        '</div>' +
                        '<div style="background:var(--border); height:6px; border-radius:99px; overflow:hidden;">' +
                            '<div style="background:linear-gradient(to right, var(--secondary), var(--primary)); width:' + pct + '%; height:100%; border-radius:99px;"></div>' +
                        '</div>';
                    companyAppList.appendChild(item);
                });
            }
        }

        function filterTimelineList() {
            const query = document.getElementById('employeeSearchInput').value.toLowerCase().trim();
            const statusFilter = document.getElementById('employeeStatusFilter').value;
            
            document.querySelectorAll('.timeline-row-item').forEach(item => {
                const userId = item.getAttribute('data-user-id');
                const emp = selectedTenantData.employees.find(e => e.id == userId);
                if (!emp) return;
                
                const matchesQuery = emp.name.toLowerCase().includes(query) || emp.email.toLowerCase().includes(query);
                const matchesStatus = statusFilter === 'all' || emp.status === statusFilter;
                
                if (matchesQuery && matchesStatus) {
                    item.style.display = 'flex';
                } else {
                    item.style.display = 'none';
                }
            });
        }

        function filterDirectoryList() {
            const query = document.getElementById('directorySearchInput').value.toLowerCase().trim();
            const rows = document.querySelectorAll('#employeeAdminTable tbody tr');
            if (rows.length === 1 && rows[0].textContent.includes('No employee accounts')) return;
            
            rows.forEach((row, index) => {
                const emp = window.currentEmployeesList[index];
                if (!emp) return;
                
                const matchesQuery = emp.name.toLowerCase().includes(query) || emp.email.toLowerCase().includes(query);
                if (matchesQuery) {
                    row.style.display = '';
                } else {
                    row.style.display = 'none';
                }
            });
        }

        function exportEmployeeCSV() {
            if (!window.currentEmployeesList || window.currentEmployeesList.length === 0) {
                alert('No employee data available to export.');
                return;
            }
            
            function formatDuration(sec) {
                if (!sec || sec < 0) return '0m';
                const hrs = Math.floor(sec / 3600);
                const mins = Math.floor((sec % 3600) / 60);
                if (hrs > 0) {
                    return hrs + 'h ' + mins + 'm';
                }
                return mins + 'm';
            }

            let csv = 'Employee ID,Name,Email,Status,Clock-In,Total Worked Hours,Total Screen Hours,Focus Percentage,Top Applications\n';
            window.currentEmployeesList.forEach(emp => {
                const topApps = emp.appUsage ? emp.appUsage.map(a => a.app_name + ' (' + formatDuration(a.total_seconds) + ')').join('; ') : '';
                csv += '"' + emp.id + '","' + emp.name + '","' + emp.email + '","' + emp.status + '","' + (emp.clockIn || '09:00 AM') + '","' + emp.totalWorkHours + '","' + emp.totalScreenTime + '","' + emp.focusPct + '%","' + topApps.replace(/"/g, '""') + '"\n';
            });

            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.setAttribute('href', url);
            const filename = (selectedTenantData && selectedTenantData.tenant ? selectedTenantData.tenant.name.replace(/s+/g, '_') : 'Employee') + '_Telemetry_Report.csv';
            link.setAttribute('download', filename);
            link.style.visibility = 'hidden';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }

        // Dynamic admin logo lookup based on email domain input
        async function lookupAdminBranding() {
            const email = document.getElementById('adminEmail').value.trim();
            const logoContainer = document.getElementById('adminLogoContainer');
            const logoImg = document.getElementById('adminLogoImg');
            const loginHeader = document.getElementById('adminLoginHeader');
            const passwordField = document.getElementById('adminPassword');
            const passwordGroup = passwordField ? passwordField.closest('.form-group') : null;
            const loginBtn = document.getElementById('adminLoginBtn');

            if (!email || !email.includes('@')) {
                logoContainer.style.display = 'none';
                logoImg.src = '';
                loginHeader.textContent = 'Oozee Cloud Admin Console';
                isSamlEnabled = false;
                samlSsoUrl = null;
                if (passwordGroup) passwordGroup.style.display = 'block';
                if (loginBtn) loginBtn.textContent = 'Sign In as Admin';
                return;
            }

            try {
                const res = await fetch('/api/auth/saml/check', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email })
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data.companyLogo) {
                        logoImg.src = data.companyLogo;
                        logoContainer.style.display = 'flex';
                    } else {
                        logoContainer.style.display = 'none';
                        logoImg.src = '';
                    }
                    if (data.companyName) {
                        loginHeader.textContent = data.companyName + ' Admin Console';
                    } else {
                        loginHeader.textContent = 'Oozee Cloud Admin Console';
                    }

                    if (data.samlEnabled) {
                        isSamlEnabled = true;
                        samlSsoUrl = data.ssoUrl;
                        if (passwordGroup) passwordGroup.style.display = 'none';
                        if (loginBtn) loginBtn.textContent = 'Sign In with Corporate SSO';
                    } else {
                        isSamlEnabled = false;
                        samlSsoUrl = null;
                        if (passwordGroup) passwordGroup.style.display = 'block';
                        if (loginBtn) loginBtn.textContent = 'Sign In as Admin';
                    }
                }
            } catch (err) {
                console.error('Failed to lookup company logo:', err);
            }
        }

        document.getElementById('adminEmail').addEventListener('input', lookupAdminBranding);
        document.getElementById('adminEmail').addEventListener('blur', lookupAdminBranding);
        document.getElementById('adminEmail').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleAdminLogin(); });
        document.getElementById('adminPassword').addEventListener('keypress', (e) => { if (e.key === 'Enter') handleAdminLogin(); });
        
        document.getElementById('employeeSearchInput').addEventListener('input', filterTimelineList);
        document.getElementById('employeeStatusFilter').addEventListener('change', filterTimelineList);
        document.getElementById('directorySearchInput').addEventListener('input', filterDirectoryList);

        // User Overrides toggle controls
        function toggleUserBreakInput() {
            const checked = document.getElementById('userCustomBreak').checked;
            document.getElementById('modalUserBreak').disabled = !checked;
            if (!checked) {
                document.getElementById('modalUserBreak').value = '';
            }
        }

        function toggleUserLockInput() {
            const checked = document.getElementById('userCustomLock').checked;
            document.getElementById('modalUserLock').disabled = !checked;
        }

        // User Modal Helpers
        function openAddUserModal() {
            document.getElementById('userModalTitle').textContent = 'Add New Corporate Account';
            document.getElementById('userModalSubtitle').textContent = 'Create a credentialed employee account for this workspace.';
            document.getElementById('modalUserId').value = '';
            document.getElementById('modalUserName').value = '';
            document.getElementById('modalUserEmail').value = '';
            document.getElementById('modalUserEmail').readOnly = false;
            document.getElementById('modalUserPassword').value = '';
            document.getElementById('modalUserPassword').required = true;
            document.getElementById('passwordHelpText').textContent = 'Temporary password for initial client sign in.';
            document.getElementById('userModalError').style.display = 'none';
            
            // Reset avatar
            document.getElementById('modalUserAvatarUrl').value = '';
            document.getElementById('modalUserAvatarPreview').src = '';
            document.getElementById('modalUserPhotoFileName').textContent = 'No file chosen';
            
            // Reset policy overrides
            document.getElementById('userCustomBreak').checked = false;
            document.getElementById('modalUserBreak').value = '';
            document.getElementById('modalUserBreak').disabled = true;
            document.getElementById('userCustomLock').checked = false;
            document.getElementById('modalUserLock').value = '1';
            document.getElementById('modalUserLock').disabled = true;
            
            document.getElementById('userModal').style.display = 'flex';
        }

        function openEditUserModal(index) {
            const emp = window.currentEmployeesList[index];
            if (!emp) return;
            document.getElementById('userModalTitle').textContent = 'Edit Corporate Account';
            document.getElementById('userModalSubtitle').textContent = 'Update account details or reset credentials for this employee.';
            document.getElementById('modalUserId').value = emp.id;
            document.getElementById('modalUserName').value = emp.name;
            document.getElementById('modalUserEmail').value = emp.email;
            document.getElementById('modalUserEmail').readOnly = true; // Email is the unique key, typically locked for editing
            document.getElementById('modalUserPassword').value = '';
            document.getElementById('modalUserPassword').required = false;
            document.getElementById('passwordHelpText').textContent = 'Leave blank to retain current employee password.';
            document.getElementById('userModalError').style.display = 'none';
            
            // Populate avatar
            document.getElementById('modalUserAvatarUrl').value = emp.avatar_url || '';
            document.getElementById('modalUserAvatarPreview').src = emp.avatar_url || '';
            if (emp.avatar_url) {
                document.getElementById('modalUserPhotoFileName').textContent = 'Avatar Uploaded';
            } else {
                document.getElementById('modalUserPhotoFileName').textContent = 'No file chosen';
            }
            
            // Populate policy overrides
            if (emp.break_interval_override !== null && emp.break_interval_override !== undefined) {
                document.getElementById('userCustomBreak').checked = true;
                document.getElementById('modalUserBreak').value = emp.break_interval_override;
                document.getElementById('modalUserBreak').disabled = false;
            } else {
                document.getElementById('userCustomBreak').checked = false;
                document.getElementById('modalUserBreak').value = '';
                document.getElementById('modalUserBreak').disabled = true;
            }
            if (emp.enforce_screen_lock_override !== null && emp.enforce_screen_lock_override !== undefined) {
                document.getElementById('userCustomLock').checked = true;
                document.getElementById('modalUserLock').value = emp.enforce_screen_lock_override.toString();
                document.getElementById('modalUserLock').disabled = false;
            } else {
                document.getElementById('userCustomLock').checked = false;
                document.getElementById('modalUserLock').value = '1';
                document.getElementById('modalUserLock').disabled = true;
            }
            
            document.getElementById('userModal').style.display = 'flex';
        }

        function closeUserModal() {
            document.getElementById('userModal').style.display = 'none';
        }

        async function handleUserSubmit(e) {
            e.preventDefault();
            const token = sessionStorage.getItem('admin_token');
            const userId = document.getElementById('modalUserId').value;
            const name = document.getElementById('modalUserName').value.trim();
            const email = document.getElementById('modalUserEmail').value.trim();
            const password = document.getElementById('modalUserPassword').value.trim();
            const modalError = document.getElementById('userModalError');

            const customBreak = document.getElementById('userCustomBreak').checked;
            const customLock = document.getElementById('userCustomLock').checked;

            const payload = { 
                name, 
                email, 
                tenant_id: currentTenantId,
                avatar_url: document.getElementById('modalUserAvatarUrl').value,
                break_interval_override: customBreak ? parseInt(document.getElementById('modalUserBreak').value) : null,
                enforce_screen_lock_override: customLock ? parseInt(document.getElementById('modalUserLock').value) : null
            };
            if (password) {
                payload.password = password;
            }

            const url = userId ? '/api/admin/users/' + userId : '/api/admin/users';
            const method = userId ? 'PUT' : 'POST';

            try {
                const res = await fetch(url, {
                    method,
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': token
                    },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (res.ok) {
                    closeUserModal();
                    await loadTenantMetrics();
                } else {
                    modalError.textContent = data.error || 'Failed to save user account.';
                    modalError.style.display = 'block';
                }
            } catch (err) {
                modalError.textContent = 'Connection error: ' + err.message;
                modalError.style.display = 'block';
            }
        }

        async function handleDeleteUser(userId) {
            if (!confirm('Are you sure you want to permanently delete this employee account? All associated tracking history will be removed.')) {
                return;
            }
            const token = sessionStorage.getItem('admin_token');
            try {
                const res = await fetch('/api/admin/users/' + userId, {
                    method: 'DELETE',
                    headers: { 'Authorization': token }
                });
                const data = await res.json();
                if (res.ok) {
                    await loadTenantMetrics();
                } else {
                    alert(data.error || 'Failed to delete user.');
                }
            } catch (err) {
                alert('Connection error: ' + err.message);
            }
        }

        // Profile Settings Helpers
        function handleProfilePhotoUpload(input) {
            const file = input.files[0];
            if (!file) return;
            document.getElementById('profileFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function(e) {
                const base64Str = e.target.result;
                document.getElementById('profileAvatarUrl').value = base64Str;
                document.getElementById('profileAvatarPreview').src = base64Str;
            };
            reader.readAsDataURL(file);
        }

        function handleLogoUpload(input) {
            const file = input.files[0];
            if (!file) return;
            document.getElementById('logoFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function(e) {
                const base64Str = e.target.result;
                document.getElementById('logoUrl').value = base64Str;
                const sidebarLogo = document.getElementById('sidebarLogoLetter');
                sidebarLogo.textContent = '';
                sidebarLogo.style.backgroundImage = "url('" + base64Str + "')";
            };
            reader.readAsDataURL(file);
        }

        function handleModalUserPhotoUpload(input) {
            const file = input.files[0];
            if (!file) return;
            document.getElementById('modalUserPhotoFileName').textContent = file.name;
            const reader = new FileReader();
            reader.onload = function(e) {
                const base64Str = e.target.result;
                document.getElementById('modalUserAvatarUrl').value = base64Str;
                document.getElementById('modalUserAvatarPreview').src = base64Str;
            };
            reader.readAsDataURL(file);
        }

        async function handleProfileSubmit(e) {
            e.preventDefault();
            const token = sessionStorage.getItem('admin_token');
            const name = document.getElementById('profileName').value.trim();
            const email = document.getElementById('profileEmail').value.trim();
            const avatar_url = document.getElementById('profileAvatarUrl').value.trim();
            const password = document.getElementById('profilePassword').value.trim();
            const successAlert = document.getElementById('profileSuccess');
            const errorAlert = document.getElementById('profileError');

            successAlert.style.display = 'none';
            errorAlert.style.display = 'none';

            const payload = { name, email, avatar_url };
            if (password) {
                payload.password = password;
            }

            try {
                const res = await fetch('/api/admin/profile', {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': token
                    },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (res.ok) {
                    successAlert.style.display = 'block';
                    document.getElementById('profilePassword').value = '';
                    // Update session storage
                    sessionStorage.setItem('admin_name', data.name);
                    // Refresh metrics to update sidebar
                    await loadTenantMetrics();
                } else {
                    errorAlert.textContent = data.error || 'Failed to update profile settings.';
                    errorAlert.style.display = 'block';
                }
            } catch (err) {
                errorAlert.textContent = 'Connection error: ' + err.message;
                errorAlert.style.display = 'block';
            }
        }

        // Force Policy overrides bulk reset
        async function handleForceGlobalPolicy() {
            if (!confirm('Are you sure you want to clear all individual user policy overrides and force the global policy across all employee devices?')) {
                return;
            }
            const token = sessionStorage.getItem('admin_token');
            try {
                const res = await fetch('/api/admin/policies/clear-overrides', {
                    method: 'POST',
                    headers: { 
                        'Content-Type': 'application/json',
                        'Authorization': token 
                    },
                    body: JSON.stringify({ tenant_id: currentTenantId })
                });
                const data = await res.json();
                if (res.ok) {
                    alert('All individual employee policy overrides have been successfully cleared!');
                    await loadTenantMetrics();
                } else {
                    alert(data.error || 'Failed to clear policy overrides.');
                }
            } catch (err) {
                alert('Connection error: ' + err.message);
            }
        }

        // Initialize loading
        checkAdminAuth();
        fetchTenants();
    