'use strict';

// D-116: CEO cover. People and Culture (delegation.ceoCover) set a member of management to
// approve at the CEO stage on the CEO's behalf, for up to 30 days, without pay details.
// The seed's eligible people are made Management here: Salma (LFB0377, plain staff) and
// Juma (LFB0233, Credit Analyst); the System Administrator and the OPS officer too, to show
// that segregation of duties keeps them out.

const { api, seedAll, applyAndSign, decide, signIn, CRB, HR_OK } = require('../flows');
const { app: server, authed, request } = require('../helpers');
const Agreement = require('../../src/models/Agreement');
const Application = require('../../src/models/Application');
const AuditLog = require('../../src/models/AuditLog');
const Decision = require('../../src/models/Decision');
const Delegation = require('../../src/models/Delegation');
const Notification = require('../../src/models/Notification');
const Role = require('../../src/models/Role');
const Staff = require('../../src/models/Staff');
const User = require('../../src/models/User');
const { DEFAULT_ROLES } = require('../../src/constants/systemRoles');
const { localDay, localMidnight } = require('../../src/utils/dates');
const ceoCover = require('../../src/services/review/ceoCoverService');
const { run: upgrade } = require('../../scripts/upgrade-2026-12d');

jest.setTimeout(240000);

let products;
const DAY = 24 * 3600 * 1000;
const day = (n = 0) => localDay(new Date(localMidnight(localDay()).getTime() + n * DAY + 12 * 3600 * 1000));
const userId = async (staffNo) => String((await User.findOne({ staffNo }))._id);
const nameOf = async (staffNo) => {
  const s = await Staff.findOne({ staffNo }).lean();
  return [s.firstName, s.lastName].join(' ');
};
const notesFor = async (staffNo, type) => Notification.find({ userId: await userId(staffNo), type }).lean();
const TERMS = { amount: 4500000, tenor: 36, purpose: 'Home furniture and appliances' };
const REASON = 'Annual leave, 2 to 12 December';

beforeEach(async () => {
  ({ products } = await seedAll());
  await Staff.updateMany({ staffNo: { $in: ['LFB0377', 'LFB0233', 'LFB0274', 'LFB0318'] } }, { $set: { category: 'Management' } });
});

/** An application from Neema (LFB0412) that waits at the CEO stage: Credit by Juma, P&C by Grace. */
async function atCeoStage(staffNo = 'LFB0412') {
  const id = await applyAndSign(await signIn(staffNo), products.PL._id, TERMS);
  await decide(await signIn('LFB0233'), id, { action: 'approve', crb: CRB });
  await decide(await signIn('LFB0051'), id, { action: 'approve', hrChecks: HR_OK });
  expect((await Application.findById(id)).currentStage).toBe('ceo');
  return id;
}

/** The P&C Manager (Upendo, LFB0129) sets the cover. */
async function setCover(delegateStaffNo, { from = day(0), until = day(5), by = 'LFB0129' } = {}) {
  const hr = await signIn(by);
  return api(hr.token).post('/delegations/ceo-cover', { delegateUserId: await userId(delegateStaffNo), from, until, reason: REASON });
}

describe('CEO cover: who may set it (D-116)', () => {
  it('the permission is on the two People and Culture roles only', () => {
    const holders = DEFAULT_ROLES.filter((r) => r.permissions.includes('delegation.ceoCover')).map((r) => r.code).sort();
    expect(holders).toEqual(['head_pc', 'pc_manager']);
  });

  it('the Head of P&C and the P&C Manager can set it; others get 403; the CEO still delegates on his own page', async () => {
    expect((await setCover('LFB0377', { by: 'LFB0051' })).status).toBe(201); // the Head of P&C
    await Delegation.updateMany({}, { $set: { revokedAt: new Date() } });
    expect((await setCover('LFB0377', { by: 'LFB0129' })).status).toBe(201);
    await Delegation.updateMany({}, { $set: { revokedAt: new Date() } });
    for (const staffNo of ['LFB0002', 'LFB0233', 'LFB0412']) {
      // eslint-disable-next-line no-await-in-loop
      const who = await signIn(staffNo);
      // eslint-disable-next-line no-await-in-loop
      expect((await api(who.token).post('/delegations/ceo-cover', { delegateUserId: await userId('LFB0377'), from: day(0), until: day(1), reason: REASON })).status).toBe(403);
      // eslint-disable-next-line no-await-in-loop
      expect((await api(who.token).get('/delegations/ceo-cover')).status).toBe(403);
    }
    const ceo = await signIn('LFB0002');
    expect((await api(ceo.token).post('/delegations', { delegateUserId: await userId('LFB0377'), from: day(0), until: day(0), reason: 'Board meeting' })).status).toBe(201);
  });

  it('candidates: management only, not the CEO, not the person setting it, nobody SoD blocks with review.ceo', async () => {
    const hr = await signIn('LFB0129');
    const list = (await api(hr.token).get('/delegations/ceo-cover/candidates')).body.data;
    const nos = list.map((p) => p.staffNo).sort();
    expect(nos).toEqual(expect.arrayContaining(['LFB0233', 'LFB0377']));
    // The CEO, the P&C Manager herself, staff outside management, the System Administrator,
    // OPS and the Head of P&C (both mark loans as disbursed, D-112), and the Heads of Risk and
    // Credit (product approvals) are left out: SoD forbids them review.ceo.
    for (const no of ['LFB0002', 'LFB0129', 'LFB0412', 'LFB0274', 'LFB0318', 'LFB0051', 'LFB0067', 'LFB0010']) expect(nos).not.toContain(no);
    expect(list[0]).toEqual({ id: expect.any(String), staffNo: expect.any(String), name: expect.any(String), title: expect.any(String) });
    expect((await api(hr.token).get('/delegations/ceo-cover/candidates?q=salma')).body.data.map((p) => p.staffNo)).toEqual(['LFB0377']);

    // Re-checked on create.
    expect((await setCover('LFB0274')).body).toMatchObject({ code: 'SOD_CONFLICT' });
    expect((await setCover('LFB0318')).status).toBe(409);
    expect((await setCover('LFB0412')).body).toMatchObject({ code: 'NOT_ELIGIBLE', message: 'Only a member of management can cover for the CEO.' });
    expect((await setCover('LFB0002')).body.message).toBe('Choose someone other than the CEO.');
    expect((await setCover('LFB0129')).body.message).toBe('Choose someone other than yourself.');
  });

  it('dates: not in the past, up to 30 days inclusive, one cover at a time; a reason is required', async () => {
    expect((await setCover('LFB0377', { from: day(-1), until: day(2) })).status).toBe(400);
    expect((await setCover('LFB0377', { from: day(3), until: day(2) })).status).toBe(400);
    const long = await setCover('LFB0377', { from: day(0), until: day(30) });
    expect(long.status).toBe(400);
    expect(long.body).toMatchObject({ code: 'COVER_TOO_LONG', details: { until: ['Up to 30 days. Create a new cover to extend.'] } });
    const hr = await signIn('LFB0129');
    const noReason = await api(hr.token).post('/delegations/ceo-cover', { delegateUserId: await userId('LFB0377'), from: day(0), until: day(1), reason: 'abc' });
    expect(noReason.status).toBe(400);

    const first = await setCover('LFB0377', { from: day(0), until: day(29) });
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ kind: 'ceo_cover', status: 'active', payHidden: true, from: day(0), until: day(29), reason: REASON, setBy: { staffNo: 'LFB0129' }, delegate: { staffNo: 'LFB0377' }, ceo: { staffNo: 'LFB0002' } });
    expect((await setCover('LFB0233', { from: day(10), until: day(12) })).body.code).toBe('OVERLAP');
    // Renewal: a new cover starting the day after.
    expect((await setCover('LFB0233', { from: day(30), until: day(31) })).status).toBe(201);
    // The CEO's own delegation for those dates is refused too.
    const ceo = await signIn('LFB0002');
    expect((await api(ceo.token).post('/delegations', { delegateUserId: await userId('LFB0233'), from: day(2), until: day(2) })).body.code).toBe('OVERLAP');
    // ...and a cover over the CEO's own delegation.
    await Delegation.updateMany({}, { $set: { revokedAt: new Date() } });
    await api(ceo.token).post('/delegations', { delegateUserId: await userId('LFB0233'), from: day(0), until: day(1) });
    expect((await setCover('LFB0377', { from: day(1), until: day(3) })).body.code).toBe('OVERLAP');

    const log = await AuditLog.findOne({ action: 'delegation.ceo_cover_create' }).sort({ at: 1, _id: 1 }).lean();
    expect(log.description).toMatch(new RegExp(`CEO cover set by ${await nameOf('LFB0129')}: ${await nameOf('LFB0377')} approves on behalf of the CEO from ${day(0)} to ${day(29)} \\(${REASON}\\)`));
  });

  it('ends early by People and Culture or the CEO, not by others; audited and notified', async () => {
    const a = (await setCover('LFB0377')).body.data;
    expect((await notesFor('LFB0377', 'delegation.cover_set'))[0].text).toMatch(/has set you as CEO cover from .* Annual leave.*pay details are hidden/);
    expect((await notesFor('LFB0002', 'delegation.cover_set'))[0].text).toMatch(new RegExp(`has set ${await nameOf('LFB0377')} as your cover`));

    const neema = await signIn('LFB0412');
    expect((await api(neema.token).post(`/delegations/ceo-cover/${a.id}/end`)).status).toBe(403);
    const grace = await signIn('LFB0051');
    const ended = await api(grace.token).post(`/delegations/ceo-cover/${a.id}/end`);
    expect(ended.body.data).toMatchObject({ status: 'ended', endedBy: { staffNo: 'LFB0051' } });
    expect((await api(grace.token).post(`/delegations/ceo-cover/${a.id}/end`)).status).toBe(409);
    expect(await AuditLog.countDocuments({ action: 'delegation.ceo_cover_end' })).toBe(1);
    expect((await notesFor('LFB0377', 'delegation.cover_ended'))[0].text).toMatch(/Your CEO cover has ended/);

    // The CEO ends one from his own Delegations page, where he sees it read-only.
    const b = (await setCover('LFB0233')).body.data;
    const ceo = await signIn('LFB0002');
    const mine = (await api(ceo.token).get('/delegations')).body.data.given.find((d) => d.id === b.id);
    expect(mine).toMatchObject({ kind: 'ceo_cover', payHidden: true, status: 'active', setBy: { staffNo: 'LFB0129' } });
    expect((await api(ceo.token).post(`/delegations/${b.id}/end`)).body.data).toMatchObject({ status: 'ended', endedBy: { staffNo: 'LFB0002' } });

    const history = (await api((await signIn('LFB0129')).token).get('/delegations/ceo-cover')).body.data;
    expect(history.current).toBeNull();
    expect(history.items).toHaveLength(2);
  });
});

describe('CEO cover: what the delegate sees and decides (D-116)', () => {
  it('pay hidden, CEO-stage applications only while the cover runs, then only what they decided', async () => {
    const id = await atCeoStage();
    const other = await atCeoStage('LFB0067');
    const atPc = await applyAndSign(await signIn('LFB0188'), products.PL._id, TERMS);
    await decide(await signIn('LFB0233'), atPc, { action: 'approve', crb: CRB });
    await setCover('LFB0377');
    const salma = await signIn('LFB0377');

    // Queue: the CEO-stage applications, on behalf of the CEO; the CEO keeps them too.
    const q = (await api(salma.token).get('/queue')).body.data.items;
    expect(q.map((r) => r.id).sort()).toEqual([id, other].sort());
    expect(q[0]).toMatchObject({ onBehalfOf: 'Joseph Mwakalinga', limited: false });
    expect((await api((await signIn('LFB0002')).token).get('/queue')).body.data.items.map((r) => r.id)).toContain(id);

    // The review screen: Auditor view (D-102), the banner, no pay anywhere.
    const res = await api(salma.token).get(`/review/${id}`);
    expect(res.status).toBe(200);
    const v = res.body.data;
    expect(v.cover).toEqual({ until: day(5), onBehalfOf: 'Joseph Mwakalinga', payHidden: true });
    expect(v.payslip).toBeNull();
    expect(v.calcAtSubmission).toBeNull();
    expect(v.deductions).toBeNull();
    expect(v.salaryMask).toEqual({ basic: expect.any(String), gross: expect.any(String), net: expect.any(String), deductions: expect.any(String) });
    expect(JSON.stringify(v)).not.toMatch(/"basic":\d|"net":\d|"gross":\d|lfbLines|lfbDeductions/);
    expect(v.applicant.existingLfbLoans).toEqual([]);
    expect(v.panel).toBeTruthy();

    // The payslip file is refused by the API.
    const app = await Application.findById(id);
    const slip = await request(server()).get(`/api/v1/files/${app.payslip.fileId}`).set(authed(salma.token));
    expect(slip.status).toBe(403);
    expect(slip.body.code).toBe('PAY_HIDDEN');

    // Not every application: one at the P&C stage stays out of reach.
    expect((await api(salma.token).get(`/review/${atPc}`)).status).toBe(404);

    // She approves: final approval as the CEO, recorded on his behalf with the cover.
    const out = await decide(salma, id, { action: 'approve', comment: 'Approved on behalf of the CEO.' });
    expect(out.status).toBe(200);
    expect(out.body.data.outcome).toBe('approved');
    const dec = await Decision.findOne({ applicationId: id, stage: 'ceo' }).lean();
    expect(String(dec.actorId)).toBe(await userId('LFB0377'));
    expect(String(dec.onBehalfOfId)).toBe(await userId('LFB0002'));
    expect(dec.details.cover).toMatchObject({ setBy: expect.anything(), delegationId: expect.anything() });
    expect(String(dec.details.cover.setBy)).toBe(await userId('LFB0129'));
    const salmaName = await nameOf('LFB0377');
    const upendoName = await nameOf('LFB0129');
    const coverText = `${salmaName}, on behalf of the CEO (cover set by ${upendoName})`;
    const audit = await AuditLog.findOne({ action: 'review.approve', appRef: app.ref }).lean();
    expect(audit.description).toContain(coverText);
    const ag = await Agreement.findOne({ applicationId: id, status: 'in_force' }).lean();
    expect(ag.approvals.find((a) => a.stage && a.cover)).toMatchObject({ name: salmaName, cover: upendoName });
    expect((await notesFor('LFB0002', 'delegation.cover_decision'))[0].text).toBe(`${app.ref} was approved on your behalf by ${salmaName} (CEO cover).`);
    const grace = await signIn('LFB0051');
    const h = (await api(grace.token).get(`/review/${id}`)).body.data.history.find((x) => x.stage === 'ceo');
    expect(h).toMatchObject({ by: salmaName, onBehalfOf: 'Joseph Mwakalinga', cover: { setBy: upendoName } });

    // Once the cover has ended: what she decided stays readable; the rest is gone.
    await Delegation.updateMany({ kind: 'ceo_cover' }, { $set: { revokedAt: new Date() } });
    expect((await api(salma.token).get(`/review/${id}`)).status).toBe(200);
    expect((await api(salma.token).get(`/review/${other}`)).status).toBe(404);
    expect((await api(salma.token).get('/queue')).body.data.items).toEqual([]);
  });

  it('a delegate who decided at Credit or at People and Culture cannot decide at the CEO stage; the CEO can', async () => {
    const id = await atCeoStage();
    await setCover('LFB0233'); // Juma recommended at Credit Underwriting
    const juma = await signIn('LFB0233');
    expect((await api(juma.token).get('/queue')).body.data.items.map((r) => r.id)).not.toContain(id);
    const r = await decide(juma, id, { action: 'approve' });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ code: 'COVER_DECIDED_EARLIER', message: 'You decided on this loan at Credit Underwriting. Another approver must decide at the CEO stage.' });
    // Read access stays (he decided on it).
    expect((await api(juma.token).get(`/review/${id}`)).status).toBe(200);

    await Delegation.updateMany({}, { $set: { revokedAt: new Date() } });
    // A Head of P&C role configured without disb.confirm, so SoD allows her as cover.
    await Role.collection.updateOne({ code: 'head_pc' }, { $pull: { permissions: 'disb.confirm' } });
    expect((await setCover('LFB0051')).status).toBe(201); // Grace decided at People and Culture
    const grace = await signIn('LFB0051');
    const g = await decide(grace, id, { action: 'approve' });
    expect(g.status).toBe(403);
    expect(g.body.message).toBe('You decided on this loan at People and Culture. Another approver must decide at the CEO stage.');

    const ceo = await signIn('LFB0002');
    expect((await api(ceo.token).get('/queue')).body.data.items.map((x) => x.id)).toContain(id);
    expect((await decide(ceo, id, { action: 'approve' })).status).toBe(200);
  });

  it('a standard CEO delegation keeps today\'s full view', async () => {
    const id = await atCeoStage();
    const ceo = await signIn('LFB0002');
    await api(ceo.token).post('/delegations', { delegateUserId: await userId('LFB0377'), from: day(0), until: day(0), reason: 'Board meeting' });
    const salma = await signIn('LFB0377');
    const v = (await api(salma.token).get(`/review/${id}`)).body.data;
    expect(v.payslip).not.toBeNull();
    expect(v.cover).toBeUndefined();
  });
});

describe('CEO cover: reminders and upgrade (D-116)', () => {
  it('People and Culture are told two days before it ends, once; the delegate and the CEO when it has run out', async () => {
    await setCover('LFB0377', { from: day(0), until: day(2) });
    expect(await ceoCover.notifyEnding()).toMatchObject({ ending: 1 });
    expect(await ceoCover.notifyEnding()).toMatchObject({ ending: 0 });
    for (const no of ['LFB0051', 'LFB0129']) {
      // eslint-disable-next-line no-await-in-loop
      expect((await notesFor(no, 'delegation.cover_ending'))[0].text).toBe(`The CEO cover by ${await nameOf('LFB0377')} ends on ${day(2)}. Create a new cover to extend it.`);
    }
    const later = new Date(localMidnight(day(3)).getTime() + 9 * 3600 * 1000);
    expect(await ceoCover.notifyEnding(later)).toMatchObject({ ended: 1 });
    expect(await ceoCover.notifyEnding(later)).toMatchObject({ ended: 0 });
    expect(await notesFor('LFB0377', 'delegation.cover_ended')).toHaveLength(1);
    expect(await notesFor('LFB0002', 'delegation.cover_ended')).toHaveLength(1);
  });

  it('upgrade-2026-12d: dry run lists; --apply adds delegation.ceoCover, audited; a second run changes nothing', async () => {
    await Role.collection.updateMany({ code: { $in: ['head_pc', 'pc_manager'] } }, { $pull: { permissions: 'delegation.ceoCover' } });
    const dry = await upgrade();
    expect(dry).toMatchObject({ apply: false });
    expect(dry.rolesGiven.sort()).toEqual(['head_pc', 'pc_manager']);
    expect((await Role.collection.findOne({ code: 'head_pc' })).permissions).not.toContain('delegation.ceoCover');
    await upgrade({ apply: true });
    for (const code of ['head_pc', 'pc_manager']) {
      // eslint-disable-next-line no-await-in-loop
      expect((await Role.collection.findOne({ code })).permissions).toContain('delegation.ceoCover');
    }
    expect(await AuditLog.countDocuments({ action: 'role.update', description: /D-116/ })).toBe(2);
    expect(await upgrade({ apply: true })).toMatchObject({ rolesGiven: [] });
    expect(await AuditLog.countDocuments({ action: 'role.update', description: /D-116/ })).toBe(2);
  });
});
