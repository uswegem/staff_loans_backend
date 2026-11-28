'use strict';
/* eslint-disable no-console, no-await-in-loop */
// Loads each staff member's last pre-SLAS loan date per product from the HR file
// (columns: Employee No, Name, Date of the Last STAFF LOAN, Date of the Last CAR LOAN) into
// Staff.loanHistory, so the existing reapply/top-up waiting rule (NS-02, the product
// version's reapplyCoolingMonths, 6 by default) applies from day one.
//
// loanHistory is system-owned: staff cannot edit or delete it in My profile, and it does
// not count as a running loan (the concurrency limit is unaffected). Re-running replaces
// earlier entries from this file (ref "PRE-SLAS"), so it is safe to run again.
//
// Dry run by default. Usage (as root):
//   cd /opt/slas/api && node /root/slas-tools/load-loan-dates.js /root/slas-prod/STAFF_LOAN.xlsx [--apply]

const API = process.env.SLAS_API_DIR || '/opt/slas/api';
process.chdir(API);
const path = require('path');

const req = (p) => require(path.join(API, p));
const mongoose = req('node_modules/mongoose');
const XLSX = req('node_modules/xlsx');
const { config } = req('src/config/env');
const { connect, withTransaction } = req('src/config/db');
const Staff = req('src/models/Staff');
const Product = req('src/models/Product');
const AuditLog = req('src/models/AuditLog');
const { liveProductVersion } = req('src/services/products/productService');
const { localMidnight, localDay, addMonths } = req('src/utils/dates');

const FILE = process.argv.slice(2).find((a) => !a.startsWith('--'));
const APPLY = process.argv.includes('--apply');
const REF = 'PRE-SLAS';
// Staff numbers in the HR loan file that differ from the staff master (same person).
const ALIAS = { AT699: 'ATT699' };
// File column → product (matched on the live version's payslip label, then product name).
const COLUMNS = [
  { header: /last\s*staff\s*loan/i, label: 'STAFF LOAN', name: /personal/i },
  { header: /last\s*car\s*loan/i, label: 'CAR LOAN', name: /car/i },
];

const t = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
function day(v) {
  if (v === null || v === undefined || t(v) === '') return null;
  if (typeof v === 'number') {
    const p = XLSX.SSF.parse_date_code(v);
    return p ? `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : 'bad';
  }
  const s = t(v);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return 'bad';
}

async function main() {
  if (!FILE) throw new Error('STOP: give the file path, e.g. /root/slas-prod/STAFF_LOAN.xlsx');
  const wb = XLSX.readFile(FILE, { raw: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
  const headers = Object.keys(rows[0] || {});
  const noKey = headers.find((h) => /employee\s*no/i.test(h));
  if (!noKey) throw new Error(`STOP: "Employee No" column not found (found: ${headers.join(' | ')})`);

  console.log(`Mode: ${APPLY ? 'APPLY' : 'DRY RUN (nothing is changed)'}`);
  await connect(config.mongoUri);
  const products = await Product.find().lean();
  const cols = [];
  for (const c of COLUMNS) {
    const key = headers.find((h) => c.header.test(h.replace(/\s+/g, ' ')));
    if (!key) throw new Error(`STOP: column for ${c.label} not found`);
    let product = null;
    let version = null;
    const live = [];
    for (const p of products) {
      const r = await liveProductVersion(p._id).catch(() => null);
      if (r && r.version) live.push({ product: p, version: r.version });
    }
    const hit = live.find((x) => t(x.version.payslipLabel).toUpperCase() === c.label) || live.find((x) => c.name.test(x.version.name || ''));
    if (hit) ({ product, version } = hit);
    if (!product || !version) throw new Error(`STOP: no live product found for ${c.label}`);
    cols.push({ key, label: c.label, product, version });
    console.log(`${c.label.padEnd(10)} -> ${version.name} (${product.code}); waiting period ${version.reapplyCoolingMonths} months; top-up allowed: ${version.topUpAllowed ? 'yes' : 'no'}`);
  }

  const today = localDay();
  const plan = [];
  const skipped = [];
  const blocked = [];
  for (const r of rows) {
    let no = t(r[noKey]).replace(/\s+/g, '').toUpperCase();
    if (!no) continue;
    no = ALIAS[no] || no;
    const staff = await Staff.findOne({ staffNo: no }).select('_id staffNo firstName lastName').lean();
    if (!staff) { skipped.push(`${no} ${t(r.Name)}: not in SLAS (not on the staff list)`); continue; }
    const entries = [];
    for (const c of cols) {
      const d = day(r[c.key]);
      if (!d) continue;
      if (d === 'bad') { skipped.push(`${no}: ${c.label} date "${t(r[c.key])}" not a date`); continue; }
      if (d > today) { skipped.push(`${no}: ${c.label} date ${d} is in the future`); continue; }
      const at = localMidnight(d);
      entries.push({ productId: c.product._id, ref: REF, appliedAt: at, approvedAt: at, disbursedAt: at });
      const next = localDay(addMonths(at, c.version.reapplyCoolingMonths));
      if (next > today) blocked.push(`${no} ${staff.firstName} ${staff.lastName}: ${c.label} on ${d}, can apply again from ${next}`);
    }
    if (entries.length) plan.push({ id: staff._id, staffNo: no, entries });
  }

  console.log(`\nRows in file: ${rows.length}; staff to update: ${plan.length}; loan dates: ${plan.reduce((n, p) => n + p.entries.length, 0)}`);
  console.log(`Skipped (${skipped.length}):${skipped.length ? `\n  ${skipped.join('\n  ')}` : ' none'}`);
  console.log(`\nWaiting today, cannot apply for that product until the date shown (${blocked.length}):`);
  blocked.forEach((b) => console.log(`  ${b}`));
  if (!APPLY) {
    console.log('\nDRY RUN: nothing changed. Run again with --apply.');
    await mongoose.disconnect();
    return;
  }

  const { db } = mongoose.connection;
  await withTransaction(async (session) => {
    for (const p of plan) {
      await db.collection('staffs').updateOne({ _id: p.id }, { $pull: { loanHistory: { ref: REF } } }, { session });
      await db.collection('staffs').updateOne({ _id: p.id }, { $push: { loanHistory: { $each: p.entries } }, $set: { updatedAt: new Date() } }, { session });
    }
    await AuditLog.create(
      [{
        action: 'staff.loan_dates_loaded',
        description: `Last pre-SLAS loan dates loaded from ${path.basename(FILE)} for ${plan.length} staff by the server administrator; the product waiting period (top-up after ${cols.map((c) => `${c.version.reapplyCoolingMonths} months for ${c.label}`).join(', ')}) now applies from these dates.`,
        entity: 'Staff',
        entityId: 'bulk',
        after: { staff: plan.length, dates: plan.reduce((n, p) => n + p.entries.length, 0), skipped: skipped.length },
      }],
      { session }
    );
  });
  console.log(`\nDone. Loan dates loaded for ${plan.length} staff.`);
  await mongoose.disconnect();
}

main().catch(async (e) => {
  console.log(`Stopped: ${e.message}`);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
