'use strict';

/* eslint-disable no-console */
// D-117: loads the new English Staff Personal Loan (2026.12i) and Staff Car Loan (2026.12j)
// agreement versions as drafts for Legal, as if the Legal Officer uploaded them in the app.
// They wait as "Pending Legal Approval"; nothing uses them until the Head of Legal approves
// them under Agreement templates and each product is changed to use its version (product
// maker, then the Heads of Credit and Risk). The versions in force are not changed, and
// agreements already signed keep their text.
//
// What changes in the text: the Loan Details insurance row reads "(<rate> of the loan amount,
// paid once, covering 12 months from disbursement)", and a top-up shows the settlement of the
// previous loan, less its unused insurance, and the settlement payable (or the note for a
// loan from before SLAS). Rows that do not apply are left out.
//
// For Legal: the car loan's salary deduction clause still speaks of deducting "the annual
// insurance premium from salary on each pay date", which conflicts with a one-off premium.
// This script does not change that clause; Legal decides the wording.
//
//   npm run agreements:draft -- --dry-run
//   npm run agreements:draft -- --by <legal officer username> [--effective-from YYYY-MM-DD]
//
// --by names a user holding admin.templates (Legal Officer), recorded as the uploader. Safe to
// run again: a version already loaded with the same text is left as it is.

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const DIR = path.join(__dirname, '..', 'seed', 'data', 'agreements');
const DRAFTS = [
  { label: 'Staff Personal Loan', file: 'staff-personal-loan.2026.12i.en.md', version: '2026.12i', replaces: '2026.12e' },
  { label: 'Staff Car Loan', file: 'staff-car-loan.2026.12j.en.md', version: '2026.12j', replaces: '2026.12f' },
];
const NOTE = 'D-117: insurance is a one-off premium covering 12 months from disbursement; a top-up shows the unused insurance of the SLAS loan it settles. Car loan: the salary deduction clause still mentions an annual premium deducted on each pay date; Legal to decide the wording.';

function argsOf(argv) {
  const value = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
  };
  return { dryRun: argv.includes('--dry-run'), by: value('--by'), effectiveFrom: value('--effective-from') };
}

/** opts: { dryRun, by, effectiveFrom, ownConnection } */
async function run(opts = {}) {
  /* eslint-disable global-require */
  const { config } = require('../src/config/env');
  const { connect } = require('../src/config/db');
  const AgreementTemplate = require('../src/models/AgreementTemplate');
  const User = require('../src/models/User');
  const audit = require('../src/services/audit/auditService');
  const rbac = require('../src/services/rbac/rbacService');
  const templates = require('../src/services/agreement/templateService');
  const { localDay, localMidnight } = require('../src/utils/dates');
  /* eslint-enable global-require */

  const { dryRun = false, ownConnection = true } = opts;
  const effectiveFrom = opts.effectiveFrom || localDay();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) throw new Error('--effective-from must be YYYY-MM-DD.');
  if (effectiveFrom < localDay()) throw new Error('--effective-from cannot be in the past.');
  if (!dryRun && !opts.by) throw new Error('Name the Legal Officer uploading the drafts: --by <username>.');

  if (ownConnection) await connect(config.mongoUri);
  try {
    let uploader = null;
    if (opts.by) {
      const who = String(opts.by).trim();
      uploader = await User.findOne({ $or: [{ userName: who.toLowerCase() }, { staffNo: who.toUpperCase() }] });
      if (!uploader) throw new Error(`No user ${who}. Nothing changed.`);
      if (!(await rbac.effectiveFor(uploader._id)).permissions.has('admin.templates')) throw new Error(`${who} cannot upload agreement templates (admin.templates). Name the Legal Officer. Nothing changed.`);
    }
    const plan = [];
    for (const d of DRAFTS) {
      /* eslint-disable no-await-in-loop */
      const body = fs.readFileSync(path.join(DIR, d.file), 'utf8');
      const checked = await templates.check(body, d.version, 'en');
      const existing = await AgreementTemplate.findOne({ version: d.version }).lean();
      if (existing && existing.body !== body) throw new Error(`Template version ${d.version} already exists with other text. Nothing changed.`);
      plan.push({ ...d, body, checked, existing });
      /* eslint-enable no-await-in-loop */
    }
    const summary = plan.map((x) => ({ loan: x.label, version: x.version, replaces: x.replaces, declarations: x.checked.declarations.length, state: x.existing ? `already loaded (${x.existing.status})` : 'to load as Pending Legal Approval' }));
    if (dryRun) return { dryRun: true, effectiveFrom, summary };

    const loaded = [];
    for (const x of plan) {
      if (x.existing) continue;
      // eslint-disable-next-line no-await-in-loop
      const t = await AgreementTemplate.create({ version: x.version, language: 'en', status: 'pending_legal_approval', body: x.body, effectiveFrom: localMidnight(effectiveFrom), loadedBy: uploader._id, editors: [uploader._id], note: NOTE });
      // eslint-disable-next-line no-await-in-loop
      await audit.record({ actor: uploader, action: 'template.upload', description: `Agreement template ${t.version} (${x.label}, English) uploaded by script; pending Legal approval (D-117)`, entity: 'AgreementTemplate', entityId: String(t._id), after: { version: t.version, language: 'en', status: t.status, effectiveFrom, sampleSha256: x.checked.textSha256 } });
      loaded.push(x.version);
    }
    return { dryRun: false, effectiveFrom, summary, loaded };
  } finally {
    if (ownConnection) await mongoose.disconnect();
  }
}

if (require.main === module) {
  run(argsOf(process.argv.slice(2)))
    .then((r) => {
      console.log(r.dryRun ? 'DRY RUN: nothing is loaded. Run again with --by <legal officer> to load.' : 'Drafts loaded.');
      r.summary.forEach((x) => console.log(`  ${x.loan}: ${x.version} (replaces ${x.replaces}, ${x.declarations} declarations), ${x.state}`));
      if (!r.dryRun) console.log('Next: the Head of Legal approves them under Agreement templates; then each product is changed to use its version.');
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}

module.exports = { run, argsOf, DRAFTS };
