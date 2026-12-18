// User profile page logic

function handleProfilePhotoUpload(input) {
    const file = input.files[0];
    if (!file) return;

    const fileNameLabel = document.getElementById('profilePageFileName');
    if (fileNameLabel) fileNameLabel.textContent = file.name;

    const reader = new FileReader();
    reader.onload = function(e) {
        const base64Str = e.target.result;
        const avatarUrlInput = document.getElementById('profilePageAvatarUrl');
        const avatarPreview = document.getElementById('profilePageAvatar');
        if (avatarUrlInput) avatarUrlInput.value = base64Str;
        if (avatarPreview) avatarPreview.src = base64Str;
    };
    reader.readAsDataURL(file);
}

// Called by Swift after native image picker completes
window.__onImagePickerResult = function(dataUrl, fileName) {
    const avatarUrlInput = document.getElementById('profilePageAvatarUrl');
    const avatarPreview = document.getElementById('profilePageAvatar');
    const fileNameLabel = document.getElementById('profilePageFileName');
    if (avatarUrlInput) avatarUrlInput.value = dataUrl;
    if (avatarPreview) avatarPreview.src = dataUrl;
    if (fileNameLabel) fileNameLabel.textContent = fileName || 'Photo selected';
};

function openPhotoChooser() {
    // Use native Swift image picker if available (WKWebView)
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.openImagePicker) {
        window.webkit.messageHandlers.openImagePicker.postMessage('open');
        return;
    }
    var fileInput = document.getElementById('profilePagePhotoFileFallback');
    if (!fileInput) {
        fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*';
        fileInput.id = 'profilePagePhotoFileFallback';
        fileInput.style.display = 'none';
        fileInput.addEventListener('change', function() { handleProfilePhotoUpload(this); });
        document.body.appendChild(fileInput);
    }
    fileInput.click();
}

async function saveProfilePage() {
    const avatar_url = document.getElementById('profilePageAvatarUrl').value;
    const name = document.getElementById('profilePageName').value.trim();
    const phone = document.getElementById('profilePagePhone').value.trim();
    const department = document.getElementById('profilePageDepartment').value.trim();
    const job_title = document.getElementById('profilePageJobTitle').value.trim();
    const password = document.getElementById('profilePagePassword').value;
    const confirmPassword = document.getElementById('profilePageConfirmPassword').value;
    const successAlert = document.getElementById('profilePageSuccess');
    const errorAlert = document.getElementById('profilePageError');

    if (successAlert) successAlert.style.display = 'none';
    if (errorAlert) errorAlert.style.display = 'none';

    const showError = (msg) => { if (errorAlert) { errorAlert.textContent = msg; errorAlert.style.display = 'block'; } };

    if (password && password.length < 8) {
        showError('Password must be at least 8 characters.');
        return;
    }
    if (password && password !== confirmPassword) {
        showError('Passwords do not match.');
        return;
    }

    const payload = { avatar_url, name, phone, department, job_title };
    if (password) payload.password = password;

    try {
        const res = await fetch('/api/local/profile', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.ok) {
            if (successAlert) successAlert.style.display = 'block';
            document.getElementById('profilePagePassword').value = '';
            document.getElementById('profilePageConfirmPassword').value = '';
            const user = data.user || data;
            const savedAvatar = user.avatarUrl || user.avatar_url || avatar_url;
            const savedName = user.name || data.name;
            const headerAvatar = document.getElementById('employeeHeaderAvatar');
            if (headerAvatar && savedAvatar) headerAvatar.src = savedAvatar;
            const headerLabel = document.getElementById('enterpriseUserLabel');
            if (headerLabel && savedName) headerLabel.textContent = savedName;
        } else {
            showError(data.error || 'Failed to update profile settings.');
        }
    } catch (err) {
        showError('Connection error. Please try again.');
    }
}

async function initProfile() {
    const nameInput = document.getElementById('profilePageName');
    if (!nameInput) return;

    const photoBtn = document.getElementById('profilePagePhotoBtn');
    const saveBtn = document.getElementById('profilePageSaveBtn');

    if (photoBtn) {
        photoBtn.addEventListener('click', openPhotoChooser);
    }
    if (saveBtn) {
        saveBtn.onclick = saveProfilePage;
    }

    try {
        const res = await fetch('/api/local/status');
        const data = await res.json();
        if (data.loggedIn) {
            const u = data.user;
            nameInput.value = u.name || '';
            const emailEl = document.getElementById('profilePageEmail');
            if (emailEl) emailEl.value = u.email || '';
            const roleEl = document.getElementById('profilePageRole');
            if (roleEl) roleEl.value = u.role || '';
            const phoneEl = document.getElementById('profilePagePhone');
            if (phoneEl) phoneEl.value = u.phone || '';
            const deptEl = document.getElementById('profilePageDepartment');
            if (deptEl) deptEl.value = u.department || '';
            const titleEl = document.getElementById('profilePageJobTitle');
            if (titleEl) titleEl.value = u.job_title || '';

            const avatarPreview = document.getElementById('profilePageAvatar');
            const avatarUrlInput = document.getElementById('profilePageAvatarUrl');
            const fileNameLabel = document.getElementById('profilePageFileName');
            const avatar_url = u.avatar_url || '';
            if (avatarPreview) {
                const FALLBACK = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0iIzYzNjZmMSI+PHBhdGggZD0iTTEyIDJDNi40OCAyIDIgNi40OCAyIDEyczQuNDggMTAgMTAgMTAgMTAtNC40OCAxMC0xMFMxNy41MiAyIDEyIDJ6bTAgM2MxLjY2IDAgMyAxLjM0IDMgM3MtMS4zNCAzLTMgMy0zLTEuMzQtMy0zIDEuMzQtMyAzLTN6bTAgMTQuMmMtMi41IDAtNC43MS0xLjI4LTYtMy4yMi4wMy0xLjk5IDQtMy4wOCA2LTMuMDggMS45OSAwIDUuOTcgMS4wOSA2IDMuMDgtMS4yOSAxLjk0LTMuNSAzLjIyLTYgMy4yMnoiLz48L3N2Zz4=';
                avatarPreview.onerror = function() { this.onerror = null; this.src = FALLBACK; };
                avatarPreview.src = avatar_url || FALLBACK;
            }
            if (avatarUrlInput) avatarUrlInput.value = avatar_url;
            if (fileNameLabel) fileNameLabel.textContent = avatar_url ? 'Profile photo uploaded' : 'No profile photo uploaded';
        } else {
            nameInput.value = 'Not logged in';
        }
    } catch (err) {
        console.error('Failed to load profile:', err);
    }
}

window.handleProfilePhotoUpload = handleProfilePhotoUpload;
window.saveProfilePage = saveProfilePage;
window.initProfile = initProfile;
