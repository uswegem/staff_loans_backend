'use strict';

const express = require('express');
const Joi = require('joi');
const multer = require('multer');
const { STAGES } = require('../../services/workflow/routes');
const ReviewController = require('../../controllers/reviewController');
const { requireAll } = require('../../middleware/permission');
const { validate } = require('../../middleware/validate');
const { badRequest, asyncHandler } = require('../../utils/errors');
const { CRB_OUTCOMES } = require('../../constants/crb');

const router = express.Router();
const objectId = Joi.string().hex().length(24);
const idParams = { params: Joi.object({ id: objectId.required() }) };
const day = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);
const money = Joi.number().integer().min(1).max(10_000_000_000);

// Credit bureau reports (D-105): PDF, JPG or PNG, up to 10 MB each.
const crbUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (/\.(pdf|jpe?g|png)$/i.test(file.originalname) ? cb(null, true) : cb(badRequest('Only PDF, JPG and PNG files can be uploaded.', undefined, 'FILE_TYPE'))),
});

/**
 * @openapi
 * /queue:
 *   get: { tags: [Review], summary: "My review queue: waiting, overdue (working hours) and handled (FR-13); limited rows on management routes (FR-55)", security: [{ bearer: [] }], responses: { 200: { description: Queue } } }
 * /review/{id}:
 *   get: { tags: [Review], summary: "Review screen: full (FR-14) or limited to name, mobile and NIDA (FR-55); audited", security: [{ bearer: [] }], responses: { 200: { description: Review view }, 403: { description: Own application } } }
 * /review/{id}/decision:
 *   post: { tags: [Review], summary: "Decide at the current stage (FR-15 to FR-18, FR-42, FR-56). D-113: Credit Underwriting returns, recommend_approval (bureau outcome and report file; eligibility checks must pass) or recommend_rejection (bureau outcome and report file; reason of 10 to 1000 characters; eligibility not checked); both move the application to the next stage and are stored as creditRecommendation. The later stages approve, return or reject; going against the recommendation needs a reason of at least 10 characters (400 COMMENT_REQUIRED_AGAINST_RECOMMENDATION) and is marked againstRecommendation. Any other action at a stage is 403 NOT_ALLOWED_AT_STAGE. The applicant never sees the recommendation.", security: [{ bearer: [] }], responses: { 200: { description: Outcome }, 400: { description: Missing comment, reason or checks }, 403: { description: Action not allowed at this stage }, 409: { description: Eligibility no longer allows approval or a recommendation of approval } } }
 * /review/{id}/crb-report/{fileId}:
 *   delete: { tags: [Review], summary: "Remove a credit bureau report file the current Credit Analyst attached, before deciding (D-105); audited", security: [{ bearer: [] }], responses: { 204: { description: Removed }, 403: { description: Not your file or stage } } }
 * /review/{id}/crb-report:
 *   post: { tags: [Review], summary: "Attach the credit bureau report (FR-42)", security: [{ bearer: [] }], responses: { 201: { description: File } } }
 * /applications/{id}/revised:
 *   get: { tags: [Review], summary: "Signed vs approved terms with the revised agreement (FR-54)", security: [{ bearer: [] }], responses: { 200: { description: Revised terms } } }
 * /applications/{id}/accept-revised:
 *   post: { tags: [Review], summary: "Accept the revised agreement: tick, read to the end, password, fingerprint (FR-54)", security: [{ bearer: [] }], responses: { 200: { description: Pending disbursement } } }
 * /applications/{id}/decline-revised:
 *   post: { tags: [Review], summary: "Decline the revised terms with a reason (FR-38)", security: [{ bearer: [] }], responses: { 200: { description: Declined by applicant } } }
 * /delegations:
 *   get: { tags: [Review], summary: "My delegations, given and received (FR-19)", security: [{ bearer: [] }], responses: { 200: { description: Delegations } } }
 *   post: { tags: [Review], summary: "Set a time-bound delegate (SoD checked)", security: [{ bearer: [] }], responses: { 201: { description: Delegation } } }
 * /delegations/candidates:
 *   get: { tags: [Review], summary: "Colleagues who can be chosen as a delegate", security: [{ bearer: [] }], responses: { 200: { description: People } } }
 * /delegations/{id}/end:
 *   post: { tags: [Review], summary: "End a delegation early (the CEO also ends a CEO cover here, D-116)", security: [{ bearer: [] }], responses: { 200: { description: Ended } } }
 * /delegations/ceo-cover:
 *   get: { tags: [Review], summary: "CEO covers, current and past (last 50) (D-116; delegation.ceoCover)", security: [{ bearer: [] }], responses: { 200: { description: "{ current, scheduled, items }" } } }
 *   post: { tags: [Review], summary: "Set a CEO cover (D-116; delegation.ceoCover): { delegateUserId, from, until, reason (5-300) }. A member of management (not the CEO or yourself, nothing SoD forbids with review.ceo) approves at the CEO stage on the CEO's behalf, without pay details, for up to 30 days from today or later. One cover at a time; none over a delegation the CEO set himself. Audited delegation.ceo_cover_create; the delegate and the CEO are notified.", security: [{ bearer: [] }], responses: { 201: { description: Cover }, 400: { description: "Dates, more than 30 days (COVER_TOO_LONG), delegate not eligible (NOT_ELIGIBLE)" }, 403: { description: No delegation.ceoCover }, 409: { description: "OVERLAP, SOD_CONFLICT, NO_CEO, MANY_CEOS" } } }
 * /delegations/ceo-cover/candidates:
 *   get: { tags: [Review], summary: "Members of management who can be the CEO's cover: name, staff number, title (D-116)", security: [{ bearer: [] }], responses: { 200: { description: People } } }
 * /delegations/ceo-cover/{id}/end:
 *   post: { tags: [Review], summary: "End a CEO cover early: People and Culture (delegation.ceoCover) or the CEO (D-116); audited delegation.ceo_cover_end", security: [{ bearer: [] }], responses: { 200: { description: Ended }, 403: { description: Not allowed }, 409: { description: Already ended } } }
 */
router.get('/queue', validate({ query: Joi.object({ tab: Joi.string().valid('waiting', 'overdue', 'handled').default('waiting') }) }), asyncHandler(ReviewController.queue));
router.get('/review/:id', validate(idParams), asyncHandler(ReviewController.get));
router.post(
  '/review/:id/decision',
  validate({
    ...idParams,
    body: Joi.object({
      // D-113: Credit Underwriting returns or recommends; the other stages approve, return or reject.
      action: Joi.string().valid('approve', 'return', 'reject', 'recommend_approval', 'recommend_rejection').required(),
      // D-106: where a return goes: the applicant (default) or an earlier stage passed in this cycle.
      returnTo: Joi.string().valid('applicant', ...Object.keys(STAGES)),
      comment: Joi.string().trim().max(2000).allow(''),
      // D-99: the four outcomes; no appraisal or arrears note (earlier ones are kept and shown).
      crb: Joi.object({ outcome: Joi.string().valid(...CRB_OUTCOMES).required(), reportDate: day.required(), fileId: objectId }),
      recommended: Joi.object({ amount: money.required(), tenor: Joi.number().integer().min(1).max(600).required(), reason: Joi.string().trim().max(500).allow('') }),
      suggested: Joi.object({ amount: money.required(), tenor: Joi.number().integer().min(1).max(600).required() }),
      hrChecks: Joi.object({ employment: Joi.boolean(), category: Joi.boolean(), salary: Joi.boolean(), probationReasonVerified: Joi.boolean() }),
    }),
  }),
  asyncHandler(ReviewController.decide)
);
router.post('/review/:id/crb-report', validate(idParams), (req, res, next) => crbUpload.single('file')(req, res, (err) => next(err && err.code === 'LIMIT_FILE_SIZE' ? badRequest('The file is larger than 10 MB.', { file: ['The file is larger than 10 MB.'] }, 'FILE_TOO_LARGE') : err)), asyncHandler(ReviewController.crbReport));
router.delete('/review/:id/crb-report/:fileId', validate({ params: Joi.object({ id: objectId.required(), fileId: objectId.required() }) }), asyncHandler(ReviewController.removeCrbReport));

router.get('/applications/:id/revised', requireAll('loan.viewOwn'), validate(idParams), asyncHandler(ReviewController.revised));
router.post(
  '/applications/:id/accept-revised',
  requireAll('loan.viewOwn'),
  validate({ ...idParams, body: Joi.object({ accepted: Joi.boolean().required(), scrolledToEnd: Joi.boolean().required(), password: Joi.string().max(128).required(), textSha256: Joi.string().hex().length(64).required(), declarations: Joi.array().items(Joi.boolean()).max(50) }) }),
  asyncHandler(ReviewController.acceptRevised)
);
router.post(
  '/applications/:id/decline-revised',
  requireAll('loan.viewOwn'),
  validate({ ...idParams, body: Joi.object({ reason: Joi.string().trim().min(3).max(500).required().messages({ 'any.required': 'Say why you decline the revised terms.', 'string.empty': 'Say why you decline the revised terms.' }) }) }),
  asyncHandler(ReviewController.declineRevised)
);

// D-116: CEO cover. Registered before /delegations/:id routes.
const reasonMsg = 'Give the reason for the cover (5 to 300 characters).';
router.get('/delegations/ceo-cover', requireAll('delegation.ceoCover'), asyncHandler(ReviewController.ceoCovers));
router.get('/delegations/ceo-cover/candidates', requireAll('delegation.ceoCover'), validate({ query: Joi.object({ q: Joi.string().max(60).allow('') }) }), asyncHandler(ReviewController.ceoCoverCandidates));
router.post(
  '/delegations/ceo-cover',
  requireAll('delegation.ceoCover'),
  validate({
    body: Joi.object({
      delegateUserId: objectId.required(),
      from: day.required(),
      until: day.required(),
      reason: Joi.string().trim().min(5).max(300).required().messages({ 'any.required': reasonMsg, 'string.empty': reasonMsg, 'string.min': reasonMsg, 'string.max': reasonMsg }),
    }),
  }),
  asyncHandler(ReviewController.createCeoCover)
);
// The CEO may end his own cover as well; the service checks who asks.
router.post('/delegations/ceo-cover/:id/end', validate(idParams), asyncHandler(ReviewController.endCeoCover));

router.get('/delegations', asyncHandler(ReviewController.delegations));
router.get('/delegations/candidates', requireAll('review.delegate'), validate({ query: Joi.object({ q: Joi.string().max(60).allow('') }) }), asyncHandler(ReviewController.delegationCandidates));
router.post(
  '/delegations',
  requireAll('review.delegate'),
  validate({ body: Joi.object({ delegateUserId: objectId.required(), from: day.required(), until: day.required(), reason: Joi.string().trim().max(300).allow('') }) }),
  asyncHandler(ReviewController.createDelegation)
);
router.post('/delegations/:id/end', requireAll('review.delegate'), validate(idParams), asyncHandler(ReviewController.endDelegation));

module.exports = router;
