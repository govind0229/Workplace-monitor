const fs = require('fs');
const path = require('path');

const js = fs.readFileSync(path.join(__dirname, 'public', 'profile.js'), 'utf8');
new Function(js);
console.log('profile.js parses OK');

const html = fs.readFileSync(path.join(__dirname, 'public', 'profile.html'), 'utf8');
const ids = ['profilePageEmailInput', 'profilePageNameInput', 'profilePagePassword', 'profilePageAvatarUrl'];
for (const id of ids) {
  console.log(`html has #${id}:`, html.includes(`id="${id}"`));
}
console.log('js reads nameInput:', js.includes('profilePageNameInput'));
console.log('js sends payload.name:', js.includes('payload.name ='));
console.log('js populates email input:', js.includes("getElementById('profilePageEmailInput')"));
