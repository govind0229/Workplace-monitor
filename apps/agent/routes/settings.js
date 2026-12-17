const express = require('express');
const router = express.Router();
const { getSetting, setSetting } = require('../db');

function asyncHandler(fn) {
    return (req, res, next) => {
        Promise.resolve(fn(req, res, next)).catch(next);
    };
}

const getSecret = async (key) => {
    try {
        const keytar = require('keytar');
        const v = await keytar.getPassword('WorkplaceMonitor', key);
        if (v) return v;
    } catch { }
    return getSetting(key, '');
};

const maskSecret = (v) => v ? '••••••••' : '';

router.get('/settings', async (req, res) => {
    const goalHours = getSetting('goalHours', '4');
    const goalMinutes = getSetting('goalMinutes', '10');
    const breakInterval = getSetting('breakInterval', '60');
    const wfhBreakInterval = getSetting('wfhBreakInterval', '60');
    const goalLinePercent = getSetting('goalLinePercent', '44');
    const customAppCategories = getSetting('customAppCategories', '{}');
    const officeLat = getSetting('officeLat', '');
    const officeLng = getSetting('officeLng', '');
    const officeRadius = getSetting('officeRadius', '300');
    const defaultProjectId = getSetting('defaultProjectId', null);

    const strictBreakMode = getSetting('strictBreakMode', 'false');
    const maxSkipsBeforeLock = getSetting('maxSkipsBeforeLock', '5');

    const slackSyncEnabled = getSetting('slackSyncEnabled', 'false');
    const slackUserToken = maskSecret(await getSecret('slackUserToken'));
    const slackStatusTextActive = getSetting('slackStatusTextActive', 'Focusing on Desk');
    const slackStatusEmojiActive = getSetting('slackStatusEmojiActive', ':laptop_computer:');
    const slackStatusTextBreak = getSetting('slackStatusTextBreak', 'Quick Break');
    const slackStatusEmojiBreak = getSetting('slackStatusEmojiBreak', ':coffee:');
    const teamsSyncEnabled = getSetting('teamsSyncEnabled', 'false');
    const teamsWebhookUrl = maskSecret(await getSecret('teamsWebhookUrl'));
    const wellbeingGoals = getSetting('wellbeingGoals', '8');

    res.json({
        goalHours: parseInt(goalHours),
        goalMinutes: parseInt(goalMinutes),
        breakInterval: parseInt(breakInterval),
        wfhBreakInterval: parseInt(wfhBreakInterval),
        goalLinePercent: parseInt(goalLinePercent),
        customAppCategories: customAppCategories,
        officeLat: officeLat,
        officeLng: officeLng,
        officeRadius: parseInt(officeRadius),
        defaultProjectId: defaultProjectId ? parseInt(defaultProjectId) : null,
        strictBreakMode: strictBreakMode === 'true',
        maxSkipsBeforeLock: parseInt(maxSkipsBeforeLock),
        slackSyncEnabled: slackSyncEnabled === 'true',
        slackUserToken: slackUserToken,
        slackStatusTextActive: slackStatusTextActive,
        slackStatusEmojiActive: slackStatusEmojiActive,
        slackStatusTextBreak: slackStatusTextBreak,
        slackStatusEmojiBreak: slackStatusEmojiBreak,
        teamsSyncEnabled: teamsSyncEnabled === 'true',
        teamsWebhookUrl: teamsWebhookUrl,
        wellbeingGoals: parseInt(wellbeingGoals) || 8
    });
});

router.post('/settings', asyncHandler(async (req, res) => {
    const { 
        goalHours, goalMinutes, breakInterval, useAiDynamicBreak, wfhBreakInterval,
        goalLinePercent, customAppCategories, officeRadius, defaultProjectId,
        strictBreakMode, maxSkipsBeforeLock, wellbeingGoals,
        slackSyncEnabled, slackUserToken, slackStatusTextActive, slackStatusEmojiActive,
        slackStatusTextBreak, slackStatusEmojiBreak, teamsSyncEnabled, teamsWebhookUrl
    } = req.body;

    const clamp = (v, min, max) => Math.min(max, Math.max(min, parseInt(v) || 0));
    if (goalHours !== undefined) setSetting('goalHours', clamp(goalHours, 0, 23));
    if (goalMinutes !== undefined) setSetting('goalMinutes', clamp(goalMinutes, 0, 59));
    if (useAiDynamicBreak !== undefined) setSetting('useAiDynamicBreak', useAiDynamicBreak.toString());
    if (breakInterval !== undefined) {
        const bi = clamp(breakInterval, 1, 480);
        setSetting('breakInterval', bi);
        setSetting('dynamicBreakInterval', bi);
    }
    if (wfhBreakInterval !== undefined) setSetting('wfhBreakInterval', clamp(wfhBreakInterval, 1, 480));
    if (goalLinePercent !== undefined) setSetting('goalLinePercent', clamp(goalLinePercent, 1, 100));
    if (customAppCategories !== undefined) setSetting('customAppCategories', customAppCategories);
    if (officeRadius !== undefined) setSetting('officeRadius', clamp(officeRadius, 50, 10000));
    if (defaultProjectId !== undefined) setSetting('defaultProjectId', defaultProjectId);
    if (strictBreakMode !== undefined) setSetting('strictBreakMode', strictBreakMode.toString());
    if (maxSkipsBeforeLock !== undefined) setSetting('maxSkipsBeforeLock', clamp(maxSkipsBeforeLock, 1, 20));
    if (wellbeingGoals !== undefined) setSetting('wellbeingGoals', clamp(wellbeingGoals, 1, 50));

    // Secrets go to the OS keychain, not the settings table
    const setSecret = async (account, value) => {
        try {
            const keytar = require('keytar');
            await keytar.setPassword('WorkplaceMonitor', account, String(value).slice(0, 512));
            setSetting(account === 'slackUserToken' ? 'slackUserToken' : 'teamsWebhookUrl', '');
        } catch {
            setSetting(account === 'slackUserToken' ? 'slackUserToken' : 'teamsWebhookUrl', String(value).slice(0, 512));
        }
    };
    if (slackSyncEnabled !== undefined) setSetting('slackSyncEnabled', slackSyncEnabled.toString());
    if (slackUserToken !== undefined && slackUserToken !== '••••••••') await setSecret('slackUserToken', slackUserToken);
    if (slackStatusTextActive !== undefined) setSetting('slackStatusTextActive', String(slackStatusTextActive).slice(0, 100));
    if (slackStatusEmojiActive !== undefined) setSetting('slackStatusEmojiActive', String(slackStatusEmojiActive).slice(0, 50));
    if (slackStatusTextBreak !== undefined) setSetting('slackStatusTextBreak', String(slackStatusTextBreak).slice(0, 100));
    if (slackStatusEmojiBreak !== undefined) setSetting('slackStatusEmojiBreak', String(slackStatusEmojiBreak).slice(0, 50));
    if (teamsSyncEnabled !== undefined) setSetting('teamsSyncEnabled', teamsSyncEnabled.toString());
    if (teamsWebhookUrl !== undefined && teamsWebhookUrl !== '••••••••') await setSecret('teamsWebhookUrl', teamsWebhookUrl);

    // Call global invalidate if it exists
    if (global.invalidateSettingsCache) {
        global.invalidateSettingsCache();
    }
    res.json({ success: true });
}));

const { testSlackConnection, testTeamsConnection } = require('../services/statusSyncService');

router.post('/settings/test-slack', asyncHandler(async (req, res) => {
    const { token } = req.body;
    try {
        const info = await testSlackConnection(token);
        res.json({ success: true, user: info.user, team: info.team });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
}));

router.post('/settings/test-teams', asyncHandler(async (req, res) => {
    const { webhookUrl } = req.body;
    try {
        await testTeamsConnection(webhookUrl);
        res.json({ success: true });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
}));

module.exports = router;
