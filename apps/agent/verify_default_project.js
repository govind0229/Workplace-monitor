const db = require('./db');
const assert = require('assert');

async function testDefaultProject() {
    console.log("--- Starting Minimal Default Project Verification ---");
    
    // 0. Clean up automatic sessions (to avoid FK conflicts)
    db.db.prepare("DELETE FROM lock_events WHERE session_id IN (SELECT id FROM sessions WHERE type = 'automatic')").run();
    db.db.prepare("DELETE FROM sessions WHERE type = 'automatic'").run();

    // 1. Get or create a test project
    let proj = db.db.prepare("SELECT id FROM projects WHERE name = 'Verify Default Test'").get();
    if (!proj) {
        const newId = db.createProject('Verify Default Test', '#3b82f6');
        proj = { id: newId };
    }
    const testProjectId = proj.id;

    // 2. Set default project to test project id
    db.setSetting('defaultProjectId', String(testProjectId));
    console.log(`✓ Set defaultProjectId to ${testProjectId}`);
    
    // 3. Check getTodayAutomaticSession logic
    const session = db.getTodayAutomaticSession();
    console.log("✓ Session lookup/creation performed");
    console.log("  Session Project ID:", session.project_id);
    
    assert.strictEqual(session.project_id, testProjectId, `Session should have project_id ${testProjectId}`);
    
    // 4. Verify settings persistence
    const setting = db.getSetting('defaultProjectId');
    assert.strictEqual(setting, String(testProjectId), "Setting should be persisted");
    console.log("✓ Settings persistence verified");

    // 5. Cleanup - remove test project
    db.deleteProject(testProjectId);

    console.log("\n--- Verification Successful! ---");
}

testDefaultProject().catch(e => {
    console.error("\n❌ Verification Failed!");
    console.error(e);
    process.exit(1);
});
