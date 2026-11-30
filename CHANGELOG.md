# Changelog

## Unreleased – plainer wording

Text only: status codes, message codes and stored data are unchanged, so applications in progress are unaffected. The earlier English of every changed message stays in the catalogue (`*_V1`), so notifications and flags stored before this change still show in Swahili.

- The approval notice no longer mentions booking. It now says: "You will be told when the money is paid into your account."
- Status labels:
  - "With Credit Underwriting", "With the People and Culture Manager", "With the Head of People and Culture", "With People and Culture", "With the CEO".
  - "Sent back for changes", "Approved: accept the new terms", "Declined by the applicant".
  - "Waiting for disbursement", which also replaces the retired "Pending Booking".
- Decision trails name the role at shared stages ("People and Culture Manager") instead of "People and Culture (P&C Manager)".
- Affordability messages lead with what you can borrow. "Room" is now "available each month", and "Staff Loans loans" is now "loans in this system".
- "OPS" in messages is now "Operations"; the route line ends "then disbursement (People and Culture or Operations)".
- Credit Underwriting notifications: "You see the applicant's name, NIDA and phone number only" instead of "(limited details)".
- Smaller wording fixes:
  - "Ask another administrator to reset your sign-in code."
  - "<ref> marked as disbursed." (was "Journey complete").
  - Audit text names the reviewer a delegate acted for.
- Role description and permission labels no longer say "Credit Analyst stage", "HR review" or "Head of P&C".
- Swahili: "Mkurugenzi Mtendaji" for the CEO; "Uendeshaji" for Operations.

## Unreleased – one-off insurance; unused insurance on a top-up (D-117)

- Insurance is one premium of `insuranceBps` of the loan amount, covering 12 months from disbursement, whatever the tenor (was pro-rata over the tenor). New calculator helpers `insurancePremium`, `wholeMonthsBetween`, `unusedInsurance` (synced to the web app).
- A top-up of a disbursed SLAS loan credits its unused premium against the settlement. Fixed when the agreement is generated for signing (and for a revised agreement): `topUp.insuranceRefund` on the application and `terms.insuranceRefund` on the agreement. Disbursement uses the stored figure.
- `GET /applications/:id` and `GET /review/:id` give `topUpSettlement` (outstanding, insuranceRefund, settlement, estimate, preSlas, insuranceNote). The agreement preview gives `topUp`. The Disbursement detail's `topUp` adds outstanding, insuranceRefund, settlement, fees, net and insuranceNote. `insuranceNote` is translated for Swahili requests.
- A top-up of a loan from before SLAS: refund 0 and the note, also in the Loan Summary PDF, which now shows outstanding, less unused insurance, settlement, fees and net.
- RP-04 disbursed loans register and its exports: "Unused insurance refunded".
- New agreement versions 2026.12i and 2026.12j (insurance row and top-up rows) and `npm run agreements:draft` to load them as drafts for Legal. The versions in force are unchanged.
- Pricing label: "Insurance (one-off, % of loan amount, 12 months' cover)".

## Unreleased – CEO cover (D-116)

Run `npm run upgrade:2026-12d` (dry run) and then `npm run upgrade:2026-12d -- --apply`.

- New permission `delegation.ceoCover` ("Assign CEO cover") on the Head of People and Culture and People and Culture Manager roles.
- `GET/POST /delegations/ceo-cover`, `GET /delegations/ceo-cover/candidates`, `POST /delegations/ceo-cover/:id/end`. A cover is a delegation of `review.ceo` from the one active CEO (`kind: 'ceo_cover'`, `payHidden: true`), for up to 30 days, with a reason (5–300 characters). One at a time; none over a delegation the CEO set himself (409 `OVERLAP`). The delegate must be an active member of management, not the CEO or the person setting it, and nothing segregation of duties forbids with `review.ceo`. Audited `delegation.ceo_cover_create` / `delegation.ceo_cover_end`.
- The delegate sees applications at the CEO stage while the cover runs (and, after, those they decided), in the Auditor view without pay (D-102); the payslip file is 403 `PAY_HIDDEN`. Own and delegated permissions are kept apart: a CEO cover never opens every application or the pay details. Standard delegations are unchanged.
- The delegate decides as the CEO (approve, return, reject), except on a loan they decided at an earlier stage in this cycle (403 `COVER_DECIDED_EARLIER`); the CEO keeps his own authority throughout. Decisions record `onBehalfOfId` (the CEO) and `details.cover` and read "<name>, on behalf of the CEO (cover set by <officer>)" in the trail, the agreement and Loan Summary PDFs and the audit log.
- Notifications: the delegate and the CEO when a cover is set or ends; the CEO for each decision made on his behalf; People and Culture two days before a cover ends (job `ceo-cover-ending`).

## Unreleased – ten-year retention (D-115)

- Applications are kept for ten years after the loan ends (closed; last repayment due date; or top-up settlement), then their uploaded files are deleted and the record anonymised (statistics, department, station and category kept; names, staff link, bank, payslip, comments, agreement text and notifications removed). Audit log unchanged. Audited `retention.purge`.
- Nightly job `retention-purge` (off with `RETENTION_PURGE_ENABLED=false`); `RETENTION_YEARS` (minimum and default 10).
- `npm run retention`: dry run listing what is due; `--apply --by <user>` purges; `--hold <ref> --reason "<text>" --by <user>` and `--release <ref> --by <user>` for a legal hold (audited `retention.hold` / `retention.release`).
- Purged applications are not found in the app; reports show them as "Anonymised". Staff upload files older than ten years are deleted.

## Unreleased – export uploaded files

- `npm run files:export`: lists, then with `--out` copies, the uploaded files of an application or a date range (optionally one kind, optionally including files removed in the app) under their original names, checked against their SHA-256, with a `manifest.csv`. Audited as `file.export` with who ran it (`--by`). Exit code 2 when a file is missing or changed on disk.

## Unreleased – uploaded dates of birth need no verification (D-114)

- Staff upload: a date of birth in the file is stored as verified when the upload is applied (approved DobChange, audited `dob.upload`) and replaces one waiting for verification. Profile and single-record dates of birth are still verified by someone else. The template instructions say so.

## Unreleased – Credit Underwriting (D-113)

Run `npm run upgrade:2026-12c` (dry run) and then `npm run upgrade:2026-12c -- --apply`.

- The credit stage is "Credit Underwriting"; the status label is "Pending Credit Underwriting" (codes unchanged).
- New system role Credit Manager (`credit_manager`), with the Credit Analyst's permissions. The Head of Credit gets `review.credit` and `review.delegate`.
- sod1 allows exactly the Head of Credit's pair (`products.make`, `products.approveCredit` with `review.credit`); every wider combination still breaches.
- Messages that named the Credit Analyst as the stage now say Credit Underwriting.
- `scripts/upgrade-2026-12c.js` updates existing roles, audited and idempotent.
- Credit Underwriting recommends, People and Culture or the CEO decides: at the credit stage `return`, `recommend_approval` (eligibility checked) and `recommend_rejection` (reason 10–1000 characters); `approve`/`reject` there, or `recommend_*` elsewhere, are 403 `NOT_ALLOWED_AT_STAGE`. Stored as `creditRecommendation`, audited `application.recommended`. Deciding against it needs a reason (400 `COMMENT_REQUIRED_AGAINST_RECOMMENDATION`) and is marked `againstRecommendation`. The applicant never sees it. Register gains "Credit recommendation" and "Final decision against recommendation"; the Loan Summary trail names both.

## Unreleased – one Disbursement queue (D-112)

Run `npm run upgrade:2026-12b` (dry run) and then `npm run upgrade:2026-12b -- --apply` after `upgrade:2026-12`.

- Final approval and acceptance of revised terms go straight to Pending Disbursement. The in-system booking step of D-107 is removed: no Pending Booking, no `POST /disbursements/:id/book`, no `loan.book` permission. Bookings recorded earlier stay on the loans, read-only.
- The Disbursement queue (`disb.confirm`) is open to OPS, the Head of People and Culture and the P&C Manager; the two People and Culture roles get `disb.confirm`. The role rule sod2 no longer counts the People and Culture review permissions; on each loan nobody marks their own loan, or one they approved (also as a delegate or on whose behalf), as disbursed.
- `GET /disbursements/:id/summary.pdf`: a one-page Loan Summary in the agreement's language, audited `summary.download`; 403 `OWN_LOAN` for the applicant.
- `GET /agreements/:id/pdf` downloads as "<agreement number>.pdf"; its audit entry carries the application reference and language.
- Mark as disbursed: comment required (5 to 1000 characters), date not before final approval, unique transaction reference (409 `DUPLICATE_TRANSACTION_REF`); audited `loan.disbursed`; the register CSV has a Comment column.
- `scripts/upgrade-2026-12b.js` moves loans in Pending Booking to Pending Disbursement and fixes the roles, with audit entries; `upgrade-2026-12` no longer sends loans to booking.

## Unreleased – payslip at most 30 days old

- A payslip may be at most 30 days old (from its pay date), at upload and at submission. 30 days is the default and the ceiling: Settings accept a shorter limit only (`PUT /admin/settings` refuses more than 30). A longer value stored earlier (the default was 45) counts as 30, is saved back as 30, and is lowered by `npm run upgrade:2026-12` (D-111).
## Unreleased – sign-out fix

- `POST /auth/logout` and `POST /auth/refresh` no longer parse a request body, so any body (the JSON `null` the web app sent, an empty body, or malformed JSON) still ends the session and deletes the cookies. A 400 there had left the session running, and reloading the page signed the person back in.
## Unreleased – December 2026 release

Release the API first (with `npm run upgrade:2026-12 -- --dry-run`, then `npm run upgrade:2026-12`), then the web app.

- Credit bureau reports: several files per application, at least one needed to approve at the credit stage; the analyst removes their own files before deciding (D-105).
- Returns: to the applicant or to any earlier stage passed in this cycle; later approvals are cancelled (kept, marked superseded) and given again (D-106).
- Booking: after final approval People and Culture (`loan.book`) record the core banking loan account and booking date, then OPS disburse; booker and disburser are different people (D-107).
- Data protection notice DP-2026-1 with its own box before signing; acceptance stored, audited and printed in the agreement PDFs (D-108).
- One language at a time: message codes and params, coded notifications, Swahili coverage check in CI, agreements per language with the signed language saved (D-109).
- The agreement as a numbered contract on the LFB letterhead: automatic section and clause numbers, cross-references by label, Loan Details table, Source Sans 3, signature and acceptance page, footer in one language; the logo can be replaced under Settings (D-110).
- The repayment schedule is no longer part of the agreement; Operations and Credit download it on request (`GET /applications/:id/repayment-schedule.pdf`, audited). New templates 2026.12e (personal) and 2026.12f (car) for Legal approval (D-110).

## Unreleased – UAT readiness (7 Nov 2026)

- MFA regression tests for UAT: username sign-in still asks privileged users for a code, an MFA token is not an access token, a role granted mid-session stays blocked (`MFA_STEP_UP`) also after a refresh, and an administrator's password reset keeps MFA.
- `scripts/mfa-report.js` (read-only): who needs MFA, who has not enrolled, accounts without a username, and sign-ins without a code in the last days.
- A refresh or sign-out from a browser with no session is no longer logged as a CSRF attack (`security.csrf_rejected`); refresh answers 401 `NO_REFRESH`.
- UAT readiness review and test matrix in `docs/uat/`.

## 0.14.0 – Room from the payslip (4 Nov 2026)

- Room = combined limit (50% of Net Pay, unchanged) − staff loan deductions on the payslip − Staff Loans loans not yet on the payslip, never below 0. A top-up leaves out the payslip line topped up and its linked Staff Loans loan. The same calculation (`calc.roomInputs`, `calc.combinedCap`, `rules.deductions`) runs in the live calculator, at submission, at every approval and before disbursement; `capCheck` uses the application's payslip (D-101).
- A Staff Loans loan counts when the payslip cannot show it yet: pending disbursement, or first instalment after the pay date. A loan the payslip already shows is not counted twice, nor the line a Staff Loans top-up replaced since the pay date (D-101).
- Products have a `payslipLabel` (maker-checker, shown in the comparison; required when top-ups are allowed). The payslip reader reads each product's label as its own line, longest label first; lines match products whatever the case, spacing or punctuation. A line matching no product still counts and is flagged for reviewers (D-101).
- Top-ups: no Staff Loans loan is needed. The payslip must show a deduction for the product; with several, the applicant chooses one (`topUp.payslipLine`). A running Staff Loans loan of the product stays linked and is settled at disbursement; a different instalment is flagged for Payroll. The disbursement still requires confirming the old balance is settled (D-101).
- `GET /applications/:id` returns `deductions` (lines with matched products, the line topped up, Staff Loans loans not yet on the payslip) in place of `existingLoans`; the full review returns `deductions`. The Credit Analyst's limited view is unchanged (D-101).

## 0.13.0 – Credit bureau outcomes, no salary records, eight-column staff upload (4 Nov 2026)

- Credit bureau outcomes are Low Risk, Average Risk, High Risk and No Record Found (`src/constants/crb.js`). Applications decided earlier keep Clear, Adverse: minor, Adverse: serious or No record found as recorded; nothing is migrated (D-99).
- The decision no longer takes an appraisal note or an arrears note (any sent are dropped). Stored notes are kept and returned on the review; the later-approver comment rule (BR-10) applies only to applications that already have an arrears note (D-99).
- Salary records are no longer written or read: `POST /staff/:id/salaries` is gone, `POST /staff` takes no salary, and staff lists, staff details and My profile return none. The Salary collection and its data are kept as history. Affordability is unchanged and still comes from the payslip (D-100).
- Applying is no longer blocked by a missing salary or employment type; People and Culture must record the date joined. The payslip-versus-salary-record flag is gone; HR confirm Basic Pay from the payslip (D-100).
- Probation ends on date joined + `probationMonths` (default 6). The probation end date is no longer written by the API or the upload, and stored values no longer count; they are kept. Staff details return `probation` and `retirement` (verified date of birth + `retirementAge`, null without one) (D-100).
- Staff upload: First name, Surname, NIDA, Title, Staff Number/Code, Date of Birth, Date Joined and Category only. NIDA is normalised and must be unique; dates of birth go to the verification queue (`DobChange` source `staff_upload`) and the uploader cannot verify them; blank cells and fields outside the template are left as they are; titles never assign roles (D-100).
- Cancelling a draft that was never submitted no longer returns a server error, and the withdrawn application can be opened again: it falls back to the pricing in force because pricing is pinned only at signing.

## 0.12.0 – Profile formats, address, language and theme (2 Nov 2026)

- Phone numbers stored as +255 and nine digits; NIDA stored with hyphens; nationality from a country list (`GET /reference-data/countries`) (D-93).
- Region → District → Ward list copied from MMS (`LocationRegion`, `seed/referenceData.js`), served by `GET /reference-data/regions…` and checked on save; P.O. Box and free-text residence no longer asked for or counted; `{{residence}}` uses the structured address (D-93).
- Completeness returns the required keys; a stored value in the wrong format counts as missing. Branch and account number checks.
- `npm run upgrade` loads the location list and normalises existing values (`scripts/profile-formats.js`, `--fix-phone`).
- Swahili API messages for `Accept-Language: sw`; notifications shown in the reader's language; `PATCH /auth/preferences` saves language and theme (D-94).
- `npm run staff:load` adds staff without deleting anything (D-95). RP-05 is "Report Filter".
- A missing salary blocks applying; `GET /me/eligibility` returns `blockers` and `GET /me/profile` returns `applyBlockers` (unverified date of birth, employment record, salary) (D-97).
- The retirement date is worked out from the verified date of birth and is no longer taken by the staff form, the API or the Excel upload; the template example row lines up with its headings again (D-98).

## 0.11.0 – Salary deduction, combined cap, Legal and product approvals (2 Nov 2026)

- Every loan is repaid by salary deduction; account debit, required and optional documents and disbursement conditions are removed from products (dropped from the schema), applications, disbursement and reports (D-84).
- Payslip: "Staff Code in the Payslip doesn't match your staff number, upload correct Pay Slip"; PDF only; refused at upload when older than 45 days.
- First Name and Surname for staff and next of kin; `scripts/split-names.js` splits existing names and logs those it cannot (D-85).
- The Credit Analyst gets only first name, surname, NIDA number and mobile on every route, in every response and notification; recommendations are refused (D-86).
- One combined 50% cap on Net Pay across all Staff Loans loans, approved-not-disbursed included, with top-up add-back and a payslip mismatch flag; re-checked at every approval and before disbursement; a top-up draft can start at the product's concurrent limit (D-87).
- Agreement templates: Legal Officer uploads and edits, Head of Legal approves or rejects with a reason; no self-approval; only approved versions are used; editing an approved one makes a new version (D-88).
- Products and pricing: Draft → Head of Credit → Head of Risk and Compliance → Published; rejection returns to Draft with the reason (D-89). New system roles (D-90). Gender on staff records; employment type and date joined optional (D-91).
- Seeders hold system data only; demo products and applications moved to `tests/fixtures`; `npm run reset:staff` loads the staff table with roles and a forced password change; `npm run upgrade` (D-92).
- Tests use secure cookies whatever the local `.env` says.

## 0.10.0 – Date of birth verification and retirement cutoff (2 Nov 2026)

- Date of birth changes wait for People and Culture (`DobChange`, permission `staff.verifyDob`): queue, approve, reject with a reason, withdraw by the submitter; no self-verification; audited and notified (D-82).
- Retirement cutoff = verified date of birth + 60 years − 60 days (settings `retirementAge`, `retirementBufferDays`); the tenor is capped by the instalments that fit before it, affordability uses the capped tenor, and a longer tenor is refused with the cutoff and the maximum. Re-checked at every approval and when revised terms are accepted.
- No verified date of birth, or no room before the cutoff: not eligible, with the reason. Settings `dobMinAge` and `dobMaxAge` check entered dates.
- Deployment script `scripts/dob-verification-setup.js`. Loan rules no longer use the typed retirement date (D-83).

## 0.9.1 – Staff numbers are employee codes (1 Nov 2026)

- Staff numbers follow Payroll's employee codes (for example AT637), one rule for sign-in, users, staff records and the Excel upload (C-07, D-81).
- The payslip must show the applicant's staff number as a whole code; the name alone is not enough.
- C-06 confirmed: LFB deductions raise the limit.

## 0.9.0 – Affordability from the payslip (31 Oct 2026)

- New affordability method (DECISIONS A-01 to A-05, D-78): Pension 10% of Basic Pay; PAYE on Basic Pay less Pension; Net Pay = Basic Pay − Pension − PAYE; Adjusted Net Pay = Net Pay + LFB deductions; Maximum Instalment = 50%. Medical aid, other deductions, other-bank loans and commission no longer count.
- Maximum amount by reverse calculation over the longest allowed tenor, capped at the product maximum; the salary multiple is dropped from products and rules.
- Latest payslip required on every application (`POST /applications/{id}/payslip`, PDF only): Basic Pay, LFB deductions and the pay date are read with PDF.js 6.4.299; the payslip must name the applicant and be at most 45 days old (setting). Labels are settings, so a new payroll layout needs no code change (D-79).
- Reviewers see the payslip and its figures; a Basic Pay that differs from the staff record is flagged.
- Profile Pay tab keeps only existing staff loans (D-80). Seeds attach fictional payslips. `npm test` runs Jest with `--experimental-vm-modules` for PDF.js.

## 0.8.0 – Milestone 8: Hardening (30 Oct 2026)

- E2E API (`scripts/e2e-server.js`): in-memory replica set with the sample data, for the Playwright runs in the web app repo.
- Route guard test: every route must validate input and check a permission, or be on the reviewed self-service list.
- Security review with the go-live checklist (SECURITY.md); README troubleshooting and scheduled jobs.
- Jest test time limit raised to 60 s for slower machines.

## 0.7.0 – Milestone 7: Reports, admin screens and exports (30 Oct 2026)

- Reports RP-01 to RP-07 and RP-10 with filters (dates, product, department, branch, category, status, grouping) and an overview for the dashboard.
- Exports to CSV, Excel and PDF from the same builder as the screen; formula-safe; every export audited.
- FR-55 in every report and export: Credit-only viewers get name only for management-route applications, and filters on hidden fields leave them out; tested across screen, CSV and Excel.
- Agreement template versions: list, preview with a fictional applicant, load after Legal approval with a start date (FR-40).
- Workflow settings return the four routes; dates in report filters are checked as real dates.

## 0.6.0 – Milestone 6: Disbursement and notifications (30 Oct 2026)

- OPS disbursement API (FR-20 to FR-22): ready and disbursed queues, loan summary for recovery set-up, confirmation with date, optional reference, mandatory comment, product checklist and top-up settlement; regenerates the schedule from the disbursement date (FR-21, FR-24); a decision, an audit entry and an applicant notification.
- SoD: OPS cannot confirm their own loan or one they approved, directly or through a delegate (FR-48).
- Outside SLA flag for loans waiting longer than approvalSlaDays; nothing expires (Q3).
- Disbursed loans register as CSV, safe against formula injection and audited (FR-26).
- Remaining BRD 12 notifications: stage overdue (reviewer and delegate, once per stage), profile incomplete, disbursement confirmed; first-stage notices go to a delegate in place of an absent holder.
- Applicant view returns the schedule and disbursement details (FR-25); OPS can open agreements and documents, not the bureau report.
- Seeds the disbursed sample SL-2026-00015.

## 0.5.0 – Milestone 5: Review (30 Oct 2026)

- Workflow: each stage goes to every active holder of its review permission except the applicant (FR-47); delegates act on the holder's behalf (FR-19). Queue with waiting, overdue (working hours) and handled tabs (FR-13).
- FR-55 projector: on the management, CEO and Head of P&C routes a Credit-only viewer gets an allow-list of name, mobile and NIDA in the queue, review screen and decision response; documents, agreements and files are refused. Tested by scanning every response as the Credit Analyst.
- Decisions with the prototype's checks: comment to return or reject, bureau outcome and optional report (FR-42), recommendations that only lower terms and pass affordability (FR-16, BR-11), the three staff-record checks and probation verification (FR-17, NS-01), arrears comments (BR-10). Concurrent decisions are refused.
- Final approval per route (FR-56): agreement in force with a PDF listing the approvers (FR-36), schedule regenerated (FR-24), reapply wait started (NS-02), OPS notified; or Revised Terms to Accept with accept (new agreement), decline and expiry (FR-38, FR-39, FR-54).
- Delegation with SoD checks; decisions need an MFA-verified session, including a delegate's.
- Seeds the prototype's sample applications on an empty system.

## 0.4.0 – Milestone 4: Apply (29 Oct 2026)

- One pure loan calculator (BRD 10, BR-14, BR-15) in integer shillings and basis points, tested against the prototype worked example; the web app uses a generated copy (npm run calc:sync, calc:check).
- Application rules: BR-01 to BR-09 and BR-12 with the prototype's messages, product fields, probation applications with a reason (NS-01) and the reapply wait (NS-02).
- Application API: drafts, live checks and quote, documents (PDF, JPG, PNG checked by content; size limit setting; malware-scan hook), withdraw.
- Agreement: versioned Swahili template (2026.11 sample), renderer with filled values, amounts in Swahili words, Jedwali schedule, SHA-256 of the exact text.
- Sign and submit is the only way to submit: consents, acceptance, read to the end, password and the text fingerprint; stores the evidence, locks a PDF with an evidence page, pins versions, snapshots salary, fixes the route and enters the first stage with notifications (prompt 4.3).
- Append-only decision history per application.

## 0.3.0 – Milestone 3: Staff records (29 Oct 2026)

- Own profile API in the prototype's sections (personal, bank, next of kin, pay and deductions with the confirmation tick); employment, salary and approval route shown read-only. Every save is audited.
- Completeness gate with a field catalogue and configurable mandatory fields (decision 7, FR-05). NIDA accepted with or without dashes and checked for a real date.
- Eligibility view per product: profile gate, the reapply cooling period and the days until a top-up (NS-02, NS-03), counting declared paper loans with a product and payout date.
- Route resolver for the four approval routes (BRD 7.3) and probation calculation (NS-01).
- Staff records for People and Culture: list, detail (view audited), create, edit, effective-dated salary history, inactive and exited status that signs the person out (FR-01, FR-03, FR-04).
- Excel bulk upload with SheetJS 0.20.3 (official CDN build): template with Instructions and Lists sheets; .xlsx, .xls and .csv; per-row checks; preview of new, updated, unchanged and error rows; error rows as Excel in template columns; transactional commit that re-checks rows (FR-02).

## 0.2.0 – Milestone 2: Products and pricing (29 Oct 2026)

- Products are data: Product plus versioned, effective-dated ProductVersion holding every FR-57 parameter, including the months before reapplying (NS-02). Nothing in src/ branches on a product (tested).
- Global pricing (interest, fees, insurance, affordability, pension, rounding, PAYE bands) as versioned PricingVersion, in basis points.
- Maker-checker engine shared by both: draft with validation and a field-by-field comparison with the live version, submit, take back, discard, approve, and reject with a reason. The checker must be someone other than every editor. One open change per chain. Every action is audited with before and after values (FR-58 to FR-63).
- Exact go-live: liveFrom is the later of the effective date and the approval time; versions resolve by date; the old version stays live until then; a scheduler keeps display states current. Deactivation follows the same flow and hides the product from new applications (FR-62).
- In-app notification service with a channel interface; checkers are notified on submit and editors on decisions (FR-59). Inbox endpoints.
- Seed: the four launch products (TZS 500,000 to 300,000,000) and launch pricing (6%, 1% / 0.5%, 0.60%, 50%).

## 0.1.0 – Milestone 1: Foundation (29 Oct 2026)

- Express API under `/api/v1` with helmet, a JSON body limit, correlation ids, a uniform error format and an OpenAPI spec (`/api/v1/docs`, `npm run openapi`).
- Authentication ported from ESS (`authController`, `auth` routes, `RefreshToken`, `authMiddleware`, `User`) and adapted:
  - sign-in by staff number (LFB0000); remaining attempts shown; lockout after 5 failures (configurable); admin unlock
  - TOTP MFA (RFC 6238) for review, disbursement, administration and checker permissions, with QR enrolment and admin reset
  - refresh token in an httpOnly, Secure, SameSite=Strict cookie, rotated on every refresh, with reuse detection and CSRF double-submit
  - server-side sessions: logout, deactivation, MFA reset and the inactivity timeout end access at once
  - a credential-provider interface (local bcrypt now; LDAP or AD later)
  - password policy: minimum 8 characters, 3 character classes, no reuse of the last 5; temporary passwords must be changed
- User management ported from ESS: list, detail, create from a staff record, activate and deactivate, unlock, MFA reset, password reset.
- RBAC: permission catalogue, the seven system roles plus Product Checker and Risk and Audit Viewer, custom roles, the role-by-permission matrix, multiple roles per user with end dates, three segregation-of-duties rules checked on every save, and permissions resolved on every request.
- Append-only audit log with before and after values; security events are logged as audit entries.
- Working calendar: working hours between two instants, due times, overdue flags; settings and holidays screens' API.
- Staff and salary-history models; seed of the prototype's sample people.
