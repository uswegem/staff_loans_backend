# SLAS user guide

Short guides to tasks in the Staff Loan Application System. Each section names the
permission it needs; the system shows a page only to people who hold it.

## CEO cover

**Who:** the Head of People and Culture and the People and Culture Manager (permission
"Assign CEO cover"). The CEO sees and can end the cover on his Delegations page.

When the CEO is away, People and Culture name a member of management to approve loans at the
CEO stage on his behalf. The cover approves as the CEO but never sees salary details.

### Set a cover

1. Open **People and Culture → CEO cover**.
2. Under **Set CEO cover**, search for the person. Only members of management who may approve as
   the CEO are listed: not the CEO, not you, and not anyone whose other roles rule it out (for
   example a System Administrator, OPS, or anyone who marks loans as disbursed).
3. Choose the first and last day. A cover lasts up to 30 days and cannot start in the past. To
   extend it, set a new cover starting the day after the current one ends.
4. Give the reason (for example "Annual leave, 2 to 12 December") and select **Set CEO cover**.

The person and the CEO are notified. There can be one CEO cover at a time, and none on days the
CEO has already delegated himself.

### What the cover sees and does

- Their review queue lists the applications waiting at the CEO stage, marked "On behalf of"
  the CEO. The CEO still sees them and can still decide.
- The review screen shows a banner: "You are approving on behalf of the CEO until <date>. Pay
  details are hidden." It shows the applicant, the loan, the affordability result (instalment,
  within the limit or not), the credit bureau result and reports, Credit's recommendation,
  earlier decisions, supporting documents and the agreement. It never shows the payslip, Basic,
  Gross or Net pay, or deduction lines.
- They approve, return or reject exactly as the CEO would. On a loan they decided at an earlier
  stage (for example a Credit recommendation), they cannot decide again: "You decided on this
  loan at <stage>. Another approver must decide at the CEO stage." The CEO decides those.
- Each decision reads "<name>, on behalf of the CEO (cover set by <officer>)" in the history,
  the agreement, the Loan Summary and the audit log. The CEO is told of each decision.

### End or follow up

- **End** on the current cover (People and Culture), or on the CEO's Delegations page (the CEO),
  stops it at once. The cover then sees only the applications they decided.
- People and Culture are reminded two days before a cover ends.
- The history table lists the last 50 covers: who, when, why, who set and who ended each one.
