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

async function saveProfilePage() {
    const avatar_url = document.getElementById('profilePageAvatarUrl').value;
    const password = document.getElementById('profilePagePassword').value.trim();
    const successAlert = document.getElementById('profilePageSuccess');
    const errorAlert = document.getElementById('profilePageError');

    successAlert.style.display = 'none';
    errorAlert.style.display = 'none';

    const payload = { avatar_url };
    if (password) {
        payload.password = password;
    }

    try {
        const res = await fetch('/api/local/profile', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.ok) {
            successAlert.style.display = 'block';
            document.getElementById('profilePagePassword').value = '';
            const headerAvatar = document.getElementById('employeeHeaderAvatar');
            if (headerAvatar) {
                headerAvatar.src = data.avatar_url || '';
            }
        } else {
            errorAlert.textContent = data.error || 'Failed to update profile settings.';
            errorAlert.style.display = 'block';
        }
    } catch (err) {
        errorAlert.textContent = 'Connection error: ' + err.message;
        errorAlert.style.display = 'block';
    }
}

async function initProfile() {
    const nameEl = document.getElementById('profilePageName');
    if (!nameEl) return;

    try {
        const res = await fetch('/api/local/status');
        const data = await res.json();
        if (data.loggedIn) {
            const avatar_url = data.user.avatar_url || '';
            nameEl.textContent = data.user.name || data.user.email || 'User';
            const emailEl = document.getElementById('profilePageEmail');
            if (emailEl) emailEl.textContent = data.user.email || '';
            const roleEl = document.getElementById('profilePageRole');
            if (roleEl) roleEl.textContent = data.user.role ? `Role: ${data.user.role}` : '';

            const avatarPreview = document.getElementById('profilePageAvatar');
            const avatarUrlInput = document.getElementById('profilePageAvatarUrl');
            const fileNameLabel = document.getElementById('profilePageFileName');
            if (avatarPreview) avatarPreview.src = avatar_url;
            if (avatarUrlInput) avatarUrlInput.value = avatar_url;
            if (fileNameLabel) {
                fileNameLabel.textContent = avatar_url ? 'Avatar Photo Uploaded' : 'No profile photo uploaded';
            }
        } else {
            nameEl.textContent = 'Not logged in';
        }
    } catch (err) {
        console.error('Failed to load profile:', err);
    }
}

window.handleProfilePhotoUpload = handleProfilePhotoUpload;
window.saveProfilePage = saveProfilePage;
window.initProfile = initProfile;
