'use strict';

// CEO cover (D-116). People and Culture (delegation.ceoCover: the Head of People and Culture
// and the People and Culture Manager) set a member of management to approve at the CEO stage
// on the CEO's behalf, for up to 30 days. The cover is a delegation of review.ceo only, from
// the CEO, with pay details hidden: the delegate sees the application as an Auditor does
// (D-102), only while it waits at the CEO stage or when they decided on it themselves, and
// cannot decide where they decided earlier in the cycle. The CEO keeps his own authority.

const Delegation = require('../../models/Delegation');
const Role = require('../../models/Role');
const RoleAssignment = require('../../models/RoleAssignment');
const User = require('../../models/User');
const Staff = require('../../models/Staff');
const rbac = require('../rbac/rbacService');
const audit = require('../audit/auditService');
const notify = require('../notify/notificationService');
const { activeUsers } = require('../workflow/workflowService');
const { sodConflicts } = require('../../constants/permissions');
const { localDay, localMidnight } = require('../../utils/dates');
const { badRequest, conflict, forbidden, notFound } = require('../../utils/errors');

const MAX_DAYS = 30;
const DAY = 24 * 3600 * 1000;
const ENDING_NOTICE_DAYS = 2;
const PERMISSION = 'review.ceo';
const fullName = (s) => (s ? [s.firstName, s.lastName].filter(Boolean).join(' ') : '');

async function people(ids) {
  const users = await User.find({ _id: { $in: ids.filter(Boolean) } }).select('staffId staffNo').lean();
  const staff = await Staff.find({ _id: { $in: users.map((u) => u.staffId) } }).select('firstName lastName title').lean();
  const s = new Map(staff.map((x) => [String(x._id), x]));
  return new Map(users.map((u) => [String(u._id), { id: String(u._id), staffNo: u.staffNo, name: fullName(s.get(String(u.staffId))), title: s.get(String(u.staffId))?.title }]));
}

function statusOf(d, now = new Date()) {
  if (d.revokedAt) return 'ended';
  if (d.from > now) return 'scheduled';
  return now < new Date(d.until.getTime() + DAY) ? 'active' : 'ended';
}

function view(d, names, now = new Date()) {
  const name = (id) => (id ? names.get(String(id)) || null : null);
  return {
    id: String(d._id),
    kind: d.kind,
    ceo: name(d.delegatorId),
    delegate: name(d.delegateId),
    from: localDay(d.from),
    until: localDay(d.until),
    reason: d.reason,
    setBy: name(d.createdBy),
    setAt: d.createdAt,
    endedBy: name(d.revokedBy),
    endedAt: d.revokedAt || null,
    payHidden: true,
    status: statusOf(d, now),
  };
}

/** The one active holder of the CEO role; refused when there is none or more than one. */
async function ceoHolder() {
  const role = await Role.findOne({ code: 'ceo', active: true }).select('_id').lean();
  const rows = role ? await RoleAssignment.find({ roleId: role._id, ...rbac.activeFilter() }).select('userId').lean() : [];
  const ids = [...(await activeUsers([...new Set(rows.map((r) => String(r.userId)))]))];
  if (!ids.length) throw conflict('No one holds the CEO role, so there is no one to cover. Check Users and roles.', 'NO_CEO');
  if (ids.length > 1) throw conflict('More than one person holds the CEO role. A cover can be set only when one person does. Check Users and roles.', 'MANY_CEOS');
  return ids[0];
}

/**
 * Why a user cannot be the CEO's cover, or null. Management category, active, not the CEO
 * and not the person setting the cover, and nothing segregation of duties forbids with
 * review.ceo (a System Administrator or OPS officer, for example).
 */
async function ineligibility(userId, { ceoId, creatorId }) {
  if (String(userId) === String(ceoId)) return 'Choose someone other than the CEO.';
  if (String(userId) === String(creatorId)) return 'Choose someone other than yourself.';
  const user = await User.findById(userId).select('staffId status').lean();
  const staff = user && (await Staff.findById(user.staffId).select('status category').lean());
  if (!user || user.status !== 'active' || staff?.status !== 'active') return 'That colleague cannot act as a delegate.';
  if (staff.category !== 'Management') return 'Only a member of management can cover for the CEO.';
  const conflicts = sodConflicts(new Set([...(await rbac.effectiveFor(userId)).permissions, PERMISSION]));
  if (conflicts.length) return `They cannot approve as the CEO: ${conflicts[0].name.toLowerCase()}.`;
  return null;
}

async function list() {
  const rows = await Delegation.find({ kind: 'ceo_cover' }).sort({ from: -1, createdAt: -1 }).limit(50).lean();
  const names = await people(rows.flatMap((d) => [d.delegatorId, d.delegateId, d.createdBy, d.revokedBy]));
  const items = rows.map((d) => view(d, names));
  return { current: items.find((d) => d.status === 'active') || null, scheduled: items.filter((d) => d.status === 'scheduled'), items };
}

/** Members of management who can be chosen: name, staff number and title only. */
async function candidates(req, q) {
  const ceoId = await ceoHolder().catch(() => null);
  const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
  const staff = await Staff.find({ status: 'active', category: 'Management', ...(re ? { $or: [{ firstName: re }, { lastName: re }, { staffNo: re }, { title: re }] } : {}) })
    .select('_id staffNo firstName lastName title')
    .sort({ firstName: 1, lastName: 1 })
    .limit(50)
    .lean();
  const users = await User.find({ staffId: { $in: staff.map((s) => s._id) }, status: 'active', _id: { $nin: [req.auth.user._id, ceoId].filter(Boolean) } }).select('staffId').lean();
  const byStaff = new Map(users.map((u) => [String(u.staffId), String(u._id)]));
  const out = [];
  for (const s of staff) {
    const id = byStaff.get(String(s._id));
    if (!id) continue;
    // eslint-disable-next-line no-await-in-loop
    const conflicts = sodConflicts(new Set([...(await rbac.effectiveFor(id)).permissions, PERMISSION]));
    if (!conflicts.length) out.push({ id, staffNo: s.staffNo, name: fullName(s), title: s.title });
    if (out.length >= 20) break;
  }
  return out;
}

async function create(req, { delegateUserId, from, until, reason }) {
  const me = req.auth.user;
  if (from < localDay()) throw badRequest('The start date cannot be in the past.', { from: ['The start date cannot be in the past.'] });
  if (until < from) throw badRequest('The end date must be after the start date.', { until: ['The end date must be after the start date.'] });
  if ((localMidnight(until) - localMidnight(from)) / DAY + 1 > MAX_DAYS) throw badRequest(`A CEO cover can last up to ${MAX_DAYS} days. Create a new cover to extend.`, { until: [`Up to ${MAX_DAYS} days. Create a new cover to extend.`] }, 'COVER_TOO_LONG');

  const ceoId = await ceoHolder();
  const why = await ineligibility(delegateUserId, { ceoId, creatorId: me._id });
  if (why) throw why.startsWith('They cannot') ? conflict(why, 'SOD_CONFLICT') : badRequest(why, { delegateUserId: [why] }, 'NOT_ELIGIBLE');

  // One CEO cover at a time, and none over a delegation the CEO set himself for his reviews.
  const overlap = await Delegation.exists({
    revokedAt: null,
    from: { $lte: localMidnight(until) },
    until: { $gte: localMidnight(from) },
    $or: [{ kind: 'ceo_cover' }, { delegatorId: ceoId, permissions: PERMISSION }],
  });
  if (overlap) throw conflict('There is already a CEO cover or a CEO delegation for those dates. End it first.', 'OVERLAP');

  const d = await Delegation.create({ kind: 'ceo_cover', payHidden: true, delegatorId: ceoId, delegateId: delegateUserId, permissions: [PERMISSION], from: localMidnight(from), until: localMidnight(until), reason, createdBy: me._id });
  const names = await people([ceoId, delegateUserId, me._id]);
  const n = (id) => names.get(String(id))?.name;
  await audit.record({
    req,
    action: 'delegation.ceo_cover_create',
    description: `CEO cover set by ${n(me._id)}: ${n(delegateUserId)} approves on behalf of the CEO from ${from} to ${until} (${reason})`,
    entity: 'Delegation',
    entityId: String(d._id),
    onBehalfOfId: ceoId,
    after: { delegate: names.get(String(delegateUserId))?.staffNo, from, until, reason, setBy: me.staffNo || String(me._id), payHidden: true },
  });
  await notify.notifyUsers([delegateUserId], { type: 'delegation.cover_set', text: `${n(me._id)} has set you as CEO cover from ${from} to ${until}: ${reason}. You approve on behalf of the CEO at the CEO stage; pay details are hidden.`, href: '/queue', entity: 'Delegation', entityId: String(d._id) });
  await notify.notifyUsers([ceoId], { type: 'delegation.cover_set', text: `${n(me._id)} has set ${n(delegateUserId)} as your cover from ${from} to ${until}: ${reason}.`, href: '/delegation', entity: 'Delegation', entityId: String(d._id) });
  return view(d.toObject(), names);
}

/** End early: People and Culture (delegation.ceoCover) or the CEO himself. */
async function end(req, id) {
  const d = await Delegation.findOne({ _id: id, kind: 'ceo_cover' });
  if (!d) throw notFound('CEO cover not found.');
  const mine = String(d.delegatorId) === String(req.auth.user._id);
  if (!mine && !req.auth.permissions.has('delegation.ceoCover')) throw forbidden('Only the CEO or People and Culture can end this cover.', 'NOT_ALLOWED');
  if (statusOf(d) === 'ended') throw conflict('This cover has already ended.', 'ALREADY_ENDED');
  d.revokedAt = new Date();
  d.revokedBy = req.auth.user._id;
  await d.save();
  const names = await people([d.delegatorId, d.delegateId, d.createdBy, req.auth.user._id]);
  const n = (x) => names.get(String(x))?.name;
  await audit.record({
    req,
    action: 'delegation.ceo_cover_end',
    description: `CEO cover by ${n(d.delegateId)} (${localDay(d.from)} to ${localDay(d.until)}, set by ${n(d.createdBy)}) ended early by ${n(req.auth.user._id)}`,
    entity: 'Delegation',
    entityId: String(d._id),
    onBehalfOfId: d.delegatorId,
    before: { revokedAt: null },
    after: { revokedAt: d.revokedAt, endedBy: names.get(String(req.auth.user._id))?.staffNo },
  });
  await notify.notifyUsers([d.delegateId], { type: 'delegation.cover_ended', text: `Your CEO cover has ended. ${n(req.auth.user._id)} ended it.`, href: '/queue', entity: 'Delegation', entityId: String(d._id) });
  if (!mine) await notify.notifyUsers([d.delegatorId], { type: 'delegation.cover_ended', text: `The CEO cover by ${n(d.delegateId)} has ended. ${n(req.auth.user._id)} ended it.`, href: '/delegation', entity: 'Delegation', entityId: String(d._id) });
  return view(d.toObject(), names);
}

/**
 * Daily job (D-116): People and Culture are told two days before a CEO cover ends, once;
 * the delegate and the CEO when it has ended on its own.
 */
async function notifyEnding(now = new Date()) {
  const today = localMidnight(localDay(now));
  const soon = new Date(today.getTime() + ENDING_NOTICE_DAYS * DAY);
  const ending = await Delegation.find({ kind: 'ceo_cover', revokedAt: null, endingNotifiedAt: null, from: { $lte: now }, until: { $gte: today, $lte: soon } }).lean();
  for (const d of ending) {
    // eslint-disable-next-line no-await-in-loop
    const names = await people([d.delegateId]);
    // eslint-disable-next-line no-await-in-loop
    await notify.notifyPermission('delegation.ceoCover', { type: 'delegation.cover_ending', text: `The CEO cover by ${names.get(String(d.delegateId))?.name} ends on ${localDay(d.until)}. Create a new cover to extend it.`, href: '/ceo-cover', entity: 'Delegation', entityId: String(d._id) });
    // eslint-disable-next-line no-await-in-loop
    await Delegation.updateOne({ _id: d._id }, { $set: { endingNotifiedAt: now } });
  }
  // Ended on their own (the day after until): tell the delegate and the CEO, once.
  const lapsed = await Delegation.find({ kind: 'ceo_cover', revokedAt: null, endedNotifiedAt: null, until: { $lt: today } }).lean();
  for (const d of lapsed) {
    // eslint-disable-next-line no-await-in-loop
    const names = await people([d.delegateId]);
    // eslint-disable-next-line no-await-in-loop
    await notify.notifyUsers([d.delegateId], { type: 'delegation.cover_ended', text: 'Your CEO cover has ended.', href: '/queue', entity: 'Delegation', entityId: String(d._id) });
    // eslint-disable-next-line no-await-in-loop
    await notify.notifyUsers([d.delegatorId], { type: 'delegation.cover_ended', text: `The CEO cover by ${names.get(String(d.delegateId))?.name} has ended.`, href: '/delegation', entity: 'Delegation', entityId: String(d._id) });
    // eslint-disable-next-line no-await-in-loop
    await Delegation.updateOne({ _id: d._id }, { $set: { endedNotifiedAt: now } });
  }
  return { ending: ending.length, ended: lapsed.length };
}

module.exports = { list, candidates, create, end, notifyEnding, ceoHolder, ineligibility, MAX_DAYS };
