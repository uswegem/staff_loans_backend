'use strict';

// Application statuses (BRD 7.4; "Pending P&C Manager Review" per DECISIONS D-02;
// "Pending People and Culture Review" per D-103: either the P&C Manager or the Head of P&C).

const STATUS = Object.freeze({
  draft: 'Draft',
  pending_credit: 'With Credit Underwriting', // D-113
  pending_pcm: 'With the People and Culture Manager',
  pending_hr: 'With the Head of People and Culture',
  pending_pc: 'With People and Culture',
  pending_ceo: 'With the CEO',
  returned: 'Sent back for changes',
  rejected: 'Rejected',
  pending_reaccept: 'Approved: accept the new terms',
  declined: 'Declined by the applicant',
  // D-107, retired by D-112: booking is done outside SLAS. Kept only so old audit entries and
  // any loan not yet moved by upgrade-2026-12b still show a name; nothing sets it now.
  pending_booking: 'Waiting for disbursement',
  pending_disbursement: 'Waiting for disbursement',
  disbursed: 'Disbursed',
  withdrawn: 'Withdrawn',
});

const STATUSES = Object.keys(STATUS);
const PENDING_STAGE = ['pending_credit', 'pending_pcm', 'pending_hr', 'pending_pc', 'pending_ceo'];
/** Open applications count for BR-08 (one open application per product). */
const OPEN = ['draft', ...PENDING_STAGE, 'returned', 'pending_reaccept', 'pending_booking', 'pending_disbursement'];
/** Finally approved and in force (D-112): waiting in Disbursement, or disbursed. */
const APPROVED_LOAN = ['pending_disbursement', 'disbursed'];
/** The applicant may change the request in these. */
const EDITABLE = ['draft', 'returned'];
/** The applicant may withdraw before final approval (FR-11). */
const WITHDRAWABLE = ['draft', ...PENDING_STAGE, 'returned'];

module.exports = { STATUS, STATUSES, PENDING_STAGE, OPEN, APPROVED_LOAN, EDITABLE, WITHDRAWABLE };
