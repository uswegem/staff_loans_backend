'use strict';

// What a reviewer sees (FR-14) and the limited-details projection (FR-55).
//
// The Credit Analyst's limited view is built from an explicit allow-list to
// prevent salary and payslip data leaking through future full-view additions.
// Product, requested terms, affordability summary and authorised supporting
// documents are included; raw pay figures and payslip files are excluded.

const { CRB_OUTCOMES } = require('../../constants/crb');
const Decision = require('../../models/Decision');
const Agreement = require('../../models/Agreement');
const Staff = require('../../models/Staff');
const User = require('../../models/User');
const StoredFile = require('../../models/StoredFile');
const ProductVersion = require('../../models/ProductVersion');
const PricingVersion = require('../../models/PricingVersion');
const calendar = require('../calendar/calendarService');
const workingTime = require('../calendar/workingTime');
const rules = require('../applications/rules');
const appSvc = require('../applications/applicationService');
const { STAGES, ROUTES, PC_STAGES, PERMISSION_ROLE } = require('../workflow/routes');
const { returnTargets, supersededIds } = require('./approvals');
const { STATUS, APPROVED_LOAN } = require('../../constants/statuses');
const { formatNida } = require('../staff/profileService');
const { localDay } = require('../../utils/dates');
const { coverText } = require('./coverText');
const insuranceRefund = require('../applications/insuranceRefund');
const { retirementDateFor } = require('../staff/retirement');

const fullName = (s) => (s ? [s.firstName, s.middleName, s.lastName].filter(Boolean).join(' ') : '');
const MASKED = '********';
/** The bureau report files: crb.fileIds, or the single fileId kept before D-105. */
const crbIdsOf = (app) => (app.crb?.fileIds?.length ? app.crb.fileIds : app.crb?.fileId ? [app.crb.fileId] : []).map(String);
const stageName = (k) => (k ? STAGES[k].short || STAGES[k].label : null);
/** A decision's stage, naming who acted at a stage several roles share: "People and Culture (P&C Manager)". */
const decisionStage = (d) => (d.stage && STAGES[d.stage]?.permissions.length > 1 && PERMISSION_ROLE[d.details?.permission] ? `${stageName(d.stage)} (${PERMISSION_ROLE[d.details.permission]})` : stageName(d.stage));

async function namesOf(ids) {
  const users = await User.find({ _id: { $in: ids.filter(Boolean) } }).select('staffId staffNo').lean();
  const staff = await Staff.find({ _id: { $in: users.map((u) => u.staffId) } }).select('firstName middleName lastName title').lean();
  const byId = new Map(staff.map((s) => [String(s._id), s]));
  return new Map(users.map((u) => [String(u._id), { name: fullName(byId.get(String(u.staffId))), title: byId.get(String(u.staffId))?.title, staffNo: u.staffNo }]));
}

async function due(app) {
  if (!app.currentStage || !app.stageEnteredAt) return null;
  const cal = await calendar.load();
  const target = STAGES[app.currentStage].target === 'ceo' ? cal.ceoTargetHours : cal.stageTargetHours;
  const d = workingTime.dueInfo(cal, app.stageEnteredAt, target);
  return { dueAt: d.dueAt, overdue: d.overdue, hoursLeft: Math.round(d.hoursLeft * 10) / 10, hoursOverdue: Math.round(d.hoursOverdue * 10) / 10, targetHours: target };
}

function routeInfo(app) {
  const r = ROUTES[app.route];
  return { key: app.route, label: r?.label, stages: app.stages, stageLabels: app.stages.map(stageName), limitedCredit: r?.limitedCredit };
}

/** Options for the decision panel at the current stage. */
function panelFor(app, actor, decisions = []) {
  if (!actor) return null;
  const stage = app.currentStage;
  const i = app.stages.indexOf(stage);
  return {
    stage,
    stageLabel: stageName(stage),
    onBehalfOf: actor.onBehalfOfName || null,
    isFinal: i === app.stages.length - 1,
    nextStageLabel: stageName(app.stages[i + 1]) || null,
    needsCrb: stage === 'credit',
    canRecommend: false, // the Credit Analyst no longer recommends terms (D-86)
    // D-113: Credit Underwriting recommends; the other stages decide.
    actions: stage === 'credit' ? ['return', 'recommend_approval', 'recommend_rejection'] : ['approve', 'return', 'reject'],
    needsHrChecks: PC_STAGES.includes(stage),
    needsProbationCheck: PC_STAGES.includes(stage) && !!app.probation?.onProbation,
    crbOutcomes: CRB_OUTCOMES, // D-99
    // D-106: where a return may go: an earlier stage passed in this cycle (nearest first, the
    // default), or the applicant.
    returnTargets: [
      ...returnTargets(app, decisions).map((key) => ({ key, label: stageName(key) })),
      { key: 'applicant', label: 'Applicant (for correction)' },
    ],
  };
}

/**
 * Affordability without the pay behind it (D-102): the instalment, Room, what remains and
 * the largest loan, from the calculation the applicant signed. No Basic or Net Pay, no
 * payslip deduction lines. null for applications saved before Room (D-87).
 */
function affordabilitySummary(snap) {
  if (!snap?.combined) return null;
  return {
    instalment: snap.instalment,
    room: snap.combined.available,
    remaining: snap.combined.remaining,
    fits: snap.combined.remaining >= 0,
    maxAmount: snap.maxAmount,
    maxTenor: snap.maxTenor,
  };
}

/** Limited details (FR-55): identity, and since D-102 the requested terms and affordability. Allow-list only. */
async function limitedView(auth, app, actor) {
  const [staff, mine, docs, version] = await Promise.all([
    Staff.findById(app.applicantStaffId).select('firstName middleName lastName personal.mobile personal.nida').lean(),
    Decision.find({ applicationId: app._id, actorId: auth.user._id }).sort({ at: 1 }).lean(),
    StoredFile.find({ _id: { $in: [...app.documentIds, ...crbIdsOf(app)] }, applicationId: app._id, kind: { $in: ['document', 'crb_report'] }, removedAt: null }).lean(),
    ProductVersion.findById(app.productVersionId).select('name requiredDocuments').lean(),
  ]);
  const rec = app.creditRecommendation?.outcome && app.creditRecommendation.cycle === app.cycle ? app.creditRecommendation : null;
  const ownRec = rec && String(rec.by) === String(auth.user._id) ? rec : null;
  const uploaders = await namesOf([...docs.map((d) => d.uploadedBy), ownRec?.by].filter(Boolean));
  return {
    id: String(app._id),
    ref: app.ref,
    limited: true,
    status: app.status,
    statusLabel: STATUS[app.status],
    currentStage: app.currentStage,
    // The current stage's name, so the screen never needs the route (not in this allow-list).
    currentStageLabel: app.currentStage ? stageName(app.currentStage) : null,
    stageEnteredAt: app.stageEnteredAt,
    due: await due(app),
    submittedAt: app.submittedAt,
    // D-102 (replaces part of D-86): the Credit Analyst sees the product, the requested
    // terms and affordability, but still no payslip, pay or other personal details.
    product: { name: version?.name || null },
    amount: app.amount,
    tenor: app.tenor,
    purpose: app.purpose,
    affordability: affordabilitySummary(app.calcSnapshot),
    salaryMask: { basic: MASKED, gross: MASKED, net: MASKED, deductions: MASKED },
    // Credit-stage response is an explicit allow-list: no payslip, salary, or deduction fields.
    // The supporting-document exception is restricted to an authorised credit-stage review.
    applicant: { firstName: staff?.firstName || '', middleName: staff?.middleName || '', lastName: staff?.lastName || '', mobile: staff?.personal?.mobile || null, nida: formatNida(staff?.personal?.nida) || null },
    documents: docs.filter((d) => d.kind === 'document').map((d) => ({ ...appSvc.DOC_VIEW(d), uploadedBy: uploaders.get(String(d.uploadedBy))?.name || null })),
    documentChecklist: (version?.requiredDocuments || []).filter((d) => d.active !== false).map((d) => ({ code: d.code, name: d.name, mandatory: d.mandatory, minFiles: d.minFiles, uploaded: docs.filter((f) => f.kind === 'document' && String(f.documentCode || '').trim().toLowerCase() === String(d.code || '').trim().toLowerCase()).length })),
    // D-105: the bureau reports attached so far, which the Credit Analyst may open or remove.
    crbReports: crbIdsOf(app).map((id) => docs.find((d) => String(d._id) === id && d.kind === 'crb_report')).filter(Boolean).map((d) => ({ ...appSvc.DOC_VIEW(d), uploadedBy: uploaders.get(String(d.uploadedBy))?.name || null, uploadedById: String(d.uploadedBy) })),
    crb: app.crb?.outcome ? { outcome: app.crb.outcome, reportDate: app.crb.reportDate ? localDay(app.crb.reportDate) : null } : null,
    myDecisions: mine.map((d) => ({ action: d.action, stage: d.stage, comment: d.comment, at: d.at })),
    // D-113: the viewer's own Credit Underwriting recommendation (this cycle), for the read-only
    // state once the application has moved on. Nobody else's.
    creditRecommendation: ownRec ? { outcome: ownRec.outcome, reason: ownRec.reason || null, crbOutcome: ownRec.crbOutcome || null, by: uploaders.get(String(ownRec.by))?.name || null, onBehalfOf: null, at: ownRec.at } : null,
    panel: panelFor(app, actor),
  };
}

/** Full review view (FR-14). */
async function fullView(req, app, actor, { payHidden = false } = {}) {
  const [staff, decisions, agreements, docs, version, pricing] = await Promise.all([
    Staff.findById(app.applicantStaffId).lean(),
    Decision.find({ applicationId: app._id }).sort({ at: 1 }).lean(),
    Agreement.find({ applicationId: app._id }).sort({ createdAt: -1 }).select('-text -schedule').lean(),
    StoredFile.find({ _id: { $in: [...app.documentIds, ...crbIdsOf(app)].filter(Boolean) }, removedAt: null }).lean(),
    ProductVersion.findById(app.productVersionId).lean(),
    PricingVersion.findById(app.pricingVersionId).lean(),
  ]);
  const rec = app.creditRecommendation?.outcome ? app.creditRecommendation : null;
  const names = await namesOf([...decisions.flatMap((d) => [d.actorId, d.onBehalfOfId, d.details?.cover?.setBy]), ...docs.map((d) => d.uploadedBy), app.recommended?.by, rec?.by, rec?.onBehalfOf]);
  const cancelled = supersededIds(decisions, app.stages || []);

  // Fresh rule checks on the pinned versions, with the applicant's current record.
  const ctx = await appSvc.context(req, app.productId, {
    app,
    versions: { product: { _id: app.productId }, version, pricing },
    applicant: { userId: app.applicantUserId, staffId: app.applicantStaffId },
  });
  const result = rules.evaluate(ctx, appSvc.inputOf(app));
  const snapshot = app.calcSnapshot ? { ...app.calcSnapshot, schedule: undefined } : null;
  const running = ctx.apps.filter((a) => String(a._id) !== String(app._id) && APPROVED_LOAN.includes(a.status));

  return {
    id: String(app._id),
    ref: app.ref,
    limited: false,
    status: app.status,
    statusLabel: STATUS[app.status],
    currentStage: app.currentStage,
    currentStageLabel: app.currentStage ? stageName(app.currentStage) : null,
    stageEnteredAt: app.stageEnteredAt,
    due: await due(app),
    route: routeInfo(app),
    cycle: app.cycle,
    submittedAt: app.submittedAt,
    lastSubmittedAt: app.lastSubmittedAt,
    product: { id: String(app.productId), versionId: String(version._id), version: version.version, name: version.name, fields: version.fields, disbursementConditions: version.disbursementConditions },
    amount: app.amount,
    tenor: app.tenor,
    purpose: app.purpose,
    productFields: app.productFields || {},
    repayment: app.repayment,
    topUp: app.topUp,
    topUpSettlement: insuranceRefund.viewOf(app), // D-117: fixed at signing; pre-SLAS note
    probation: app.probation?.onProbation ? { onProbation: true, reason: app.probation.reason, verifiedAt: app.probation.verifiedAt } : { onProbation: false },
    ruleFlags: app.ruleFlags,
    calcAtSubmission: snapshot,
    // D-101: the payslip lines with their matched product, and SLAS loans not yet on the payslip, as now.
    deductions: { lines: result.deductions.lines, topUpLine: result.deductions.topUpLine, slas: result.deductions.slas.map((l) => ({ ref: l.ref, instalment: l.instalment, status: l.status, firstDue: l.firstDue, product: ctx.products.find((p) => p.productId === l.productId)?.name || null })) },
    checks: [...result.eligibility.filter((m) => !/open .* application/.test(m) && !/You applied for/.test(m)), ...result.checks],
    crb: app.crb?.outcome || crbIdsOf(app).length ? { outcome: app.crb.outcome || null, reportDate: app.crb.reportDate ? localDay(app.crb.reportDate) : null, fileIds: crbIdsOf(app) } : null,
    appraisalNote: app.appraisalNote || null,
    arrearsNote: app.arrearsNote || null,
    recommended: app.recommended?.amount ? { amount: app.recommended.amount, tenor: app.recommended.tenor, reason: app.recommended.reason, by: names.get(String(app.recommended.by))?.name } : null,
    hrChecks: app.hrChecks || null,
    approved: app.approved?.amount ? app.approved : null,
    affordability: affordabilitySummary(app.calcSnapshot),
    payHidden,
    applicant: {
      fullName: fullName(staff),
      staffNo: staff.staffNo,
      title: staff.title,
      department: staff.department,
      station: staff.station,
      category: staff.category,
      employmentType: staff.employmentType,
      dateJoined: localDay(staff.dateJoined),
      retirementDate: retirementDateFor(staff, ctx.settings), // from the verified date of birth (D-98)
      dateOfBirth: staff.dateOfBirth?.value || null, // verified only (D-82)
      dateOfBirthPending: staff.dateOfBirth?.pending?.proposed || null,
      cutoff: result.cutoff,
      contractEndDate: staff.contractEndDate ? localDay(staff.contractEndDate) : null,
      nida: formatNida(staff.personal?.nida),
      mobile: staff.personal?.mobile,
      nextOfKin: staff.nextOfKin?.[0] || null,
      existingLfbLoans: (staff.existingLfbLoans || []).map((l) => ({ description: l.description, instalment: l.instalment })),
      runningLoans: running.map((r) => ({ ref: r.ref, amount: r.approved?.amount, status: r.status })),
    },
    documents: docs.filter((d) => d.kind === 'document').map((d) => ({ ...appSvc.DOC_VIEW(d), uploadedBy: names.get(String(d.uploadedBy))?.name || null })),
    documentChecklist: (version.requiredDocuments || []).filter((d) => d.active !== false).map((d) => ({ code: d.code, name: d.name, mandatory: d.mandatory, minFiles: d.minFiles, uploaded: docs.filter((f) => f.kind === 'document' && String(f.documentCode || '').trim().toLowerCase() === String(d.code || '').trim().toLowerCase()).length })),
    // D-79: what affordability used, and the payslip it was read from.
    payslip: app.payslip?.fileId ? { fileId: String(app.payslip.fileId), originalName: app.payslip.originalName, payDate: app.payslip.payDate, basic: app.payslip.basic, lfbDeductions: app.payslip.lfbDeductions, lfbLines: app.payslip.lfbLines || [] } : null,
    // D-105: every bureau report attached, in order, with who attached it.
    crbReports: crbIdsOf(app).map((id) => docs.find((d) => String(d._id) === id && d.kind === 'crb_report')).filter(Boolean).map((d) => ({ ...appSvc.DOC_VIEW(d), uploadedBy: names.get(String(d.uploadedBy))?.name || null, uploadedById: String(d.uploadedBy) })),
    dataProtection: app.consents?.dataProtection?.accepted ? app.consents.dataProtection : null, // D-108
    agreements: agreements.map((a) => ({ id: String(a._id), number: a.number, kind: a.kind, status: a.status, templateVersion: a.templateVersion, terms: a.terms, signedAt: a.acceptance?.at, effectiveAt: a.effectiveAt, voidAt: a.voidAt, voidReason: a.voidReason })),
    // D-113: Credit Underwriting's latest recommendation, for the deciding stages. Empty for
    // applications recommended under the old rules (Credit approved).
    creditRecommendation: rec && rec.cycle === app.cycle ? { outcome: rec.outcome, reason: rec.reason || null, crbOutcome: rec.crbOutcome || null, by: names.get(String(rec.by))?.name || null, onBehalfOf: rec.onBehalfOf ? names.get(String(rec.onBehalfOf))?.name || null : null, at: rec.at } : null,
    history: decisions.map((d) => ({
      action: d.action,
      againstRecommendation: !!d.details?.againstRecommendation,
      stage: d.stage,
      stageLabel: decisionStage(d),
      // D-106: a return names where it went; an approval cancelled by a later return is marked.
      returnTo: d.action === 'return' ? d.details?.returnTo || 'applicant' : undefined,
      returnToLabel: d.action === 'return' ? (d.details?.returnTo && d.details.returnTo !== 'applicant' ? stageName(d.details.returnTo) : 'Applicant') : undefined,
      superseded: ['approve', 'recommend_approval', 'recommend_rejection'].includes(d.action) && cancelled.has(String(d._id)),
      comment: d.comment,
      at: d.at,
      cycle: d.cycle,
      by: names.get(String(d.actorId))?.name || null,
      byTitle: names.get(String(d.actorId))?.title || null,
      onBehalfOf: d.onBehalfOfId ? names.get(String(d.onBehalfOfId))?.name : null,
      // D-116: decided under a CEO cover: "<name>, on behalf of the CEO (cover set by <officer>)".
      cover: d.details?.cover ? { setBy: names.get(String(d.details.cover.setBy))?.name || null } : null,
      details: d.details || null,
    })),
    panel: panelFor(app, actor, decisions),
  };
}

async function reviewView(req, app, access) {
  const actor = access.actor;
  if (actor?.onBehalfOf) actor.onBehalfOfName = (await namesOf([actor.onBehalfOf])).get(actor.onBehalfOf)?.name;
  if (access.limited) return limitedView(req.auth, app, actor);
  const view = await fullView(req, app, actor, { payHidden: !!access.payHidden });
  // D-116: the delegate's banner: on behalf of the CEO until the cover's last day, pay hidden.
  if (actor?.cover) view.cover = { until: localDay(actor.cover.until), onBehalfOf: actor.onBehalfOfName || null, payHidden: true };
  return access.payHidden ? withoutPay(view) : view;
}

/**
 * D-102: an Auditor sees the application without the payslip and salary details: no
 * payslip or its figures, no calculation with Basic or Net Pay, no deduction lines or
 * amounts. Affordability stays as the summary.
 */
function withoutPay(view) {
  return {
    ...view,
    payslip: null,
    calcAtSubmission: null,
    deductions: null,
    // Explicit presentation mask; raw values are never included in the response.
    salaryMask: { basic: MASKED, gross: MASKED, net: MASKED, deductions: MASKED },
    applicant: { ...view.applicant, existingLfbLoans: [] },
  };
}

/** A queue row: the same allow-list for limited applications. */
async function queueRow(app, { limited, actor, names }) {
  const staff = await Staff.findById(app.applicantStaffId).select('firstName middleName lastName title category').lean();
  const base = {
    id: String(app._id),
    ref: app.ref,
    limited,
    status: app.status,
    statusLabel: STATUS[app.status],
    currentStage: app.currentStage,
    stageLabel: stageName(app.currentStage),
    due: await due(app),
    applicant: { firstName: staff?.firstName || '', middleName: staff?.middleName || '', lastName: staff?.lastName || '' },
    onBehalfOf: actor?.onBehalfOf ? names?.get(actor.onBehalfOf)?.name || null : null,
  };
  if (limited) {
    // D-102: name, product and requested terms; nothing else.
    const v = await ProductVersion.findById(app.productVersionId).select('name').lean();
    return { ...base, product: v?.name, amount: app.amount, tenor: app.tenor };
  }
  base.route = { key: app.route, label: ROUTES[app.route]?.label };
  base.applicant.fullName = fullName(staff);
  const version = await ProductVersion.findById(app.productVersionId).select('name').lean();
  return { ...base, applicant: { ...base.applicant, title: staff.title, category: staff.category }, product: version?.name, amount: app.recommended?.amount || app.amount, tenor: app.recommended?.tenor || app.tenor };
}

module.exports = { reviewView, queueRow, namesOf, due, stageName, decisionStage, fullName, coverText };
