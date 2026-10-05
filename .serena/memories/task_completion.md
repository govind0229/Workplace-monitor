# Task Completion

Before completing any task, run from `apps/agent/`:
1. Syntax validation:
   `node -c server.js`
   `node -c cloud/server.js`
2. Run custom integration tests:
   `node verify_fix.js`
   `node final_verify.js`
   `node verify_default_project.js`
   `node verify_profile_fields.js`