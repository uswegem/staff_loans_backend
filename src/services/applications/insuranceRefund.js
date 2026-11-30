'use strict';

// D-117: insurance is one premium, charged once at disbursement and covering the 12 months
// from it. A top-up of a SLAS loan credits the unused part of that loan's premium by
// reducing the settlement balance. The refund is fixed when the agreement is generated for
// signing (and again for a revised agreement) and stored on the application and in the
// agreement's terms; disbursement uses the stored figure and never recomputes it. A top-up
// of a loan from before SLAS (payslip line only) has no refund here: it is adjusted when the
// loan is booked on the core banking system.

const Application = require('../../models/Application');
const Agreement = require('../../models/Agreement');
const { unusedInsurance } = require('../calc/loanCalculator');
const { localDay } = require('../../utils/dates');

const PRE_SLAS_NOTE = 'Unused insurance on the previous loan is not deducted here; the amount will be adjusted to include it when the loan is booked on the core banking system.';

/**
 * The refund for a top-up on a day. topUpLoanId: the SLAS loan settled, or null for a
 * loan from before SLAS. Returns { amount, premium, disbursedOn, monthsLeft, asOf, slas }.
 */
async function refundFor(topUpLoanId, asOf = localDay(), { session } = {}) {
  if (!topUpLoanId) return { amount: 0, premium: null, disbursedOn: null, monthsLeft: null, asOf, slas: false };
  const old = await Application.findById(topUpLoanId).select('status disbursement currentAgreementId').session(session || null).lean();
  const disbursedOn = old?.status === 'disbursed' && old.disbursement?.date ? localDay(old.disbursement.date) : null;
  // The premium the old loan's in-force agreement fixed (agreements signed before D-117 hold the pro-rata one).
  const ag = old && (await Agreement.findOne({ applicationId: old._id, status: 'in_force' }).sort({ effectiveAt: -1 }).select('terms.insuranceFee').session(session || null).lean());
  const premium = ag?.terms?.insuranceFee || 0;
  const r = unusedInsurance({ premium, disbursedOn, asOf });
  return { amount: r.amount, premium, disbursedOn, monthsLeft: disbursedOn ? r.monthsLeft : null, asOf, slas: true };
}

/**
 * What a top-up settles: { gross, refund, net, refundFixed, preSlas, note }. gross is the
 * balance of the loan settled (confirmed by OPS, or the payslip line until then), net never
 * below 0. Without a stored refund (signed before D-117, or not yet signed) it is 0.
 */
function settlementOf(app) {
  if (!app?.topUp?.on) return null;
  const gross = app.topUp.outstanding ?? app.topUp.payslipLine?.amount ?? null;
  const fixed = app.topUp.insuranceRefund?.amount != null;
  const refund = fixed ? app.topUp.insuranceRefund.amount : 0;
  const preSlas = !app.topUp.applicationId;
  // confirmed: OPS has entered the balance from core banking; until then gross is the payslip line.
  return { gross, confirmed: app.topUp.outstanding != null, refund, net: gross == null ? null : Math.max(0, gross - refund), refundFixed: fixed, preSlas, note: preSlas ? PRE_SLAS_NOTE : null };
}

/**
 * For the screens: the top-up's settlement with the refund. Once the agreement is generated
 * for signing the refund is fixed (estimate false); before that, an estimate from today
 * (pass `estimate`, from refundFor). Agreements signed before D-117 have none: 0, fixed.
 */
function viewOf(app, estimate = null) {
  const s = settlementOf(app);
  if (!s) return null;
  const stored = app.topUp.insuranceRefund;
  const r = s.refundFixed ? stored : estimate;
  const refund = r?.amount ?? 0;
  const preSlas = estimate ? !estimate.slas : s.preSlas;
  return {
    outstanding: s.confirmed ? s.gross : null,
    insuranceRefund: refund,
    settlement: s.gross == null ? null : Math.max(0, s.gross - refund),
    estimate: !s.refundFixed && !!estimate,
    premium: r?.premium ?? null,
    disbursedOn: r?.disbursedOn ?? null,
    monthsLeft: r?.monthsLeft ?? null,
    asOf: r?.asOf ?? null,
    preSlas,
    insuranceNote: preSlas ? PRE_SLAS_NOTE : null,
  };
}

module.exports = { refundFor, settlementOf, viewOf, PRE_SLAS_NOTE };
