'use strict';

// D-117: insurance is one premium (insuranceBps of the amount, 12 months' cover from
// disbursement). A top-up of a SLAS loan credits that loan's unused premium against the
// settlement; the refund is fixed when the agreement is generated for signing, stored on the
// application and in the agreement's terms, and disbursement uses it as it is. A top-up of a
// loan from before SLAS has no refund here and carries a note.
//
// Neema Mushi, Personal Loan top-up: payslip line "Staff Loan - Personal" 150,000.

const { api, seedAll, attachPayslip, sign, decide, signIn, runningLoan, CRB, HR_OK } = require('../flows');
const { app: server, authed, request } = require('../helpers');
const { pages } = require('../pdfRaster');
const Agreement = require('../../src/models/Agreement');
const Application = require('../../src/models/Application');
const { localDay, localMidnight } = require('../../src/utils/dates');
const { addMonthsToDay } = require('../../src/services/calc/loanCalculator');
const { settlementOf, PRE_SLAS_NOTE } = require('../../src/services/applications/insuranceRefund');

jest.setTimeout(240000);

let products;
const TERMS = { amount: 1000000, tenor: 12, purpose: 'School fees' };
const PL_LINE = { label: 'Staff Loan - Personal', amount: 150000 };
const SW_NOTE = 'Bima ambayo haijatumika kwenye mkopo wa awali haijatolewa hapa; kiasi kitarekebishwa kujumuisha bima hiyo wakati mkopo unaposajiliwa kwenye mfumo mkuu wa benki (CBS).';
const daysAgo = (n) => localDay(new Date(Date.now() - n * 86400000));
const monthsAgo = (n) => addMonthsToDay(localDay(), -n);
const binary = (r) => r.buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});
const textOf = async (buf) => (await pages(buf)).map((p) => p.items.map((i) => i.str).join(' ')).join(' ').replace(/\s+/g, ' ');

beforeEach(async () => {
  ({ products } = await seedAll());
});

/** Neema's running SLAS Personal Loan, disbursed `months` ago with an in-force premium. */
async function oldLoan({ months = 7, premium = 60000 } = {}) {
  const old = await runningLoan('LFB0412', products.PL._id, 140000, 'disbursed', { firstDue: daysAgo(60) });
  await Application.updateOne({ _id: old._id }, { $set: { disbursement: { date: localMidnight(monthsAgo(months)), transactionRef: `FTOLD${months}` } } });
  await Agreement.collection.insertOne({ number: `MKT-OLD-${months}`, applicationId: old._id, kind: 'original', status: 'in_force', effectiveAt: new Date(), terms: { amount: 10000000, tenor: 24, insuranceFee: premium, processingFee: 100000 }, text: 'old', textSha256: 'x'.repeat(64) });
  return old;
}

/** A Personal Loan top-up draft for Neema; returns { neema, id, view }. */
async function topUpDraft() {
  const neema = await signIn('LFB0412');
  const a = api(neema.token);
  const id = (await a.post('/applications', { productId: String(products.PL._id) })).body.data.id;
  const slip = await attachPayslip(neema, id, { lfbLines: [PL_LINE], payDate: daysAgo(5) });
  if (slip.status !== 201) throw new Error(`payslip: ${JSON.stringify(slip.body)}`);
  const res = await a.patch(`/applications/${id}`, { ...TERMS, topUp: { on: true } });
  return { neema, id, view: res.body.data };
}

async function approve(id) {
  await decide(await signIn('LFB0233'), id, { action: 'approve', crb: CRB });
  await decide(await signIn('LFB0051'), id, { action: 'approve', hrChecks: HR_OK });
  const final = await decide(await signIn('LFB0002'), id, { action: 'approve' });
  expect(final.body.data.outcome).toBe('approved');
}

describe('one-off premium (D-117)', () => {
  it('the quote charges insuranceBps of the amount once, whatever the tenor', async () => {
    const { view } = await topUpDraft();
    expect(view.quote.insuranceFee).toBe(6000); // 0.60% of 1,000,000
    expect(view.quote.fees).toBe(view.quote.processingFee + 6000);
  });
});

describe('top-up of a SLAS loan (D-117)', () => {
  it('credits the unused premium: estimate until signing, then fixed on the application and the agreement; disbursement uses it', async () => {
    const old = await oldLoan({ months: 7, premium: 60000 });
    const { neema, id, view } = await topUpDraft();
    expect(view.topUpSettlement).toMatchObject({ insuranceRefund: 25000, estimate: true, premium: 60000, monthsLeft: 5, preSlas: false, insuranceNote: null });

    const preview = (await api(neema.token).get(`/applications/${id}/agreement/preview`)).body.data;
    expect(preview.topUp).toMatchObject({ insuranceRefund: 25000, premium: 60000, monthsLeft: 5, preSlas: false });

    await sign(neema, id);
    const signed = await Application.findById(id).lean();
    expect(String(signed.topUp.applicationId)).toBe(String(old._id));
    expect(signed.topUp.insuranceRefund).toMatchObject({ amount: 25000, premium: 60000, monthsLeft: 5, asOf: localDay(), disbursedOn: monthsAgo(7) });
    const ag = await Agreement.findById(signed.currentAgreementId).lean();
    expect(ag.terms).toMatchObject({ insuranceFee: 6000, insuranceRefund: 25000 });
    // The reviewers see the fixed figure, not an estimate.
    const grace = await signIn('LFB0051');
    expect((await api(grace.token).get(`/review/${id}`)).body.data.topUpSettlement).toMatchObject({ insuranceRefund: 25000, estimate: false });

    await approve(id);
    // A month later in effect: the old loan now looks older, and OPS confirmed the balance.
    await Application.updateOne({ _id: old._id }, { $set: { 'disbursement.date': localMidnight(monthsAgo(9)) } });
    await Application.updateOne({ _id: id }, { $set: { 'topUp.outstanding': 900000 } });

    const ops = api((await signIn('LFB0318')).token);
    const d = (await ops.get(`/disbursements/${id}`)).body.data;
    const fees = ag.terms.processingFee + ag.terms.insuranceFee;
    expect(d.topUp).toMatchObject({ outstanding: 900000, insuranceRefund: 25000, settlement: 875000, fees, net: 1000000 - fees - 875000, preSlas: false, insuranceNote: null });

    const pdf = await binary(ops.get(`/disbursements/${id}/summary.pdf`));
    const text = await textOf(pdf.body);
    expect(text).toMatch(/900,000/);
    expect(text).toMatch(/25,000/);
    expect(text).toMatch(/875,000/);

    expect((await ops.post(`/disbursements/${id}/confirm`, { date: localDay(), transactionRef: 'FTTOPUP01', comment: 'Disbursed.', topUpSettled: true })).status).toBe(200);
    expect((await Application.findById(id).lean()).topUp.insuranceRefund.amount).toBe(25000);

    // The disbursed loans register and its CSV carry the refund.
    const peter = await signIn('LFB0067');
    const reg = (await api(peter.token).get('/reports/disbursed')).body.data;
    const i = reg.columns.findIndex((c) => c.label === 'Unused insurance refunded');
    expect(i).toBeGreaterThan(-1);
    expect(reg.rows.find((r) => r[0] === signed.ref)[i]).toBe(25000);
    const csv = await binary(request(server()).get('/api/v1/reports/disbursed/export/csv').set(authed(peter.token)));
    expect(csv.body.toString()).toMatch(/Unused insurance refunded/);
  });

  it('a SLAS loan disbursed more than 12 months ago gives no refund', async () => {
    await oldLoan({ months: 13 });
    const { neema, id, view } = await topUpDraft();
    expect(view.topUpSettlement).toMatchObject({ insuranceRefund: 0, monthsLeft: 0, preSlas: false });
    await sign(neema, id);
    expect((await Application.findById(id).lean()).topUp.insuranceRefund).toMatchObject({ amount: 0, monthsLeft: 0 });
  });
});

describe('top-up of a loan from before SLAS (D-117)', () => {
  it('no refund, and the note in English and Swahili in the payloads and the Loan Summary', async () => {
    const { neema, id, view } = await topUpDraft();
    expect(view.topUpSettlement).toMatchObject({ insuranceRefund: 0, preSlas: true, insuranceNote: PRE_SLAS_NOTE });
    const sw = await request(server()).get(`/api/v1/applications/${id}`).set(authed(neema.token)).set('Accept-Language', 'sw');
    expect(sw.body.data.topUpSettlement.insuranceNote).toBe(SW_NOTE);

    await sign(neema, id);
    const signed = await Application.findById(id).lean();
    expect(signed.topUp.applicationId).toBeUndefined();
    expect(signed.topUp.insuranceRefund).toMatchObject({ amount: 0 });
    expect((await Agreement.findById(signed.currentAgreementId).lean()).terms.insuranceRefund).toBe(0);

    const grace = await signIn('LFB0051');
    expect((await api(grace.token).get(`/review/${id}`)).body.data.topUpSettlement).toMatchObject({ preSlas: true, insuranceNote: PRE_SLAS_NOTE });

    await approve(id);
    const ops = await signIn('LFB0318');
    const d = (await api(ops.token).get(`/disbursements/${id}`)).body.data;
    expect(d.topUp).toMatchObject({ insuranceRefund: 0, settlement: 150000, preSlas: true, insuranceNote: PRE_SLAS_NOTE });
    const dsw = await request(server()).get(`/api/v1/disbursements/${id}`).set(authed(ops.token)).set('Accept-Language', 'sw');
    expect(dsw.body.data.topUp.insuranceNote).toBe(SW_NOTE);

    // The Loan Summary is in the agreement's language (the seeded template is Swahili).
    const text = await textOf((await binary(api(ops.token).get(`/disbursements/${id}/summary.pdf`))).body);
    expect(text).toContain(SW_NOTE);
    expect(text).toMatch(/Ukiondoa bima ambayo haijatumika TZS 0/);
  });
});

describe('agreements signed before D-117 (D-117)', () => {
  it('keep their fees; no refund stored means none deducted', () => {
    const app = { topUp: { on: true, applicationId: 'x', outstanding: 900000 } }; // signed before: no insuranceRefund
    expect(settlementOf(app)).toMatchObject({ gross: 900000, refund: 0, net: 900000, refundFixed: false });
  });

  it('a signed agreement keeps the fees it was signed with', async () => {
    const { neema, id } = await topUpDraft();
    await sign(neema, id);
    const signed = await Application.findById(id).lean();
    // As if signed under the pro-rata rule: the stored terms are what disbursement uses.
    await Agreement.collection.updateOne({ _id: signed.currentAgreementId }, { $set: { 'terms.insuranceFee': 81000 }, $unset: { 'terms.insuranceRefund': '' } });
    await Application.collection.updateOne({ _id: signed._id }, { $unset: { 'topUp.insuranceRefund': '' } });
    await approve(id);
    const d = (await api((await signIn('LFB0318')).token).get(`/disbursements/${id}`)).body.data;
    expect(d.insuranceFee).toBe(81000);
    expect(d.topUp).toMatchObject({ insuranceRefund: 0, settlement: 150000 });
  });
});

describe('new agreement versions for Legal (D-117)', () => {
  const fs = require('fs');
  const path = require('path');
  const AgreementTemplate = require('../../src/models/AgreementTemplate');
  const agreementService = require('../../src/services/agreement/agreementService');
  const { run: drafts } = require('../../scripts/draft-agreement-templates');
  const Staff = require('../../src/models/Staff');
  const DIR = path.join(__dirname, '..', '..', 'seed', 'data', 'agreements');
  const plain = (blocks) => blocks.filter((b) => b.type === 'details').flatMap((b) => b.rows.map((r) => `${r.label.map((p) => p.text).join('')} | ${r.value.map((p) => p.text).join('')}`));

  async function rows(topUp) {
    const staff = await Staff.findOne({ staffNo: 'LFB0412' }).lean();
    const body = fs.readFileSync(path.join(DIR, 'staff-personal-loan.2026.12i.en.md'), 'utf8');
    const quote = { instalment: 86100, processingFee: 5000, insuranceFee: 6000, totalInterest: 32787, totalRepayable: 1032787, firstDueDate: '2026-12-25', rates: { interestBps: 600, processingFeeBps: 50, insuranceBps: 60 } };
    const doc = await agreementService.build({ ref: 'SL-2026-00099', kind: 'original', staff, product: { name: 'Personal Loan' }, quote, amount: 1000000, tenor: 12, topUp }, { template: { _id: 't', version: '2026.12i', body, language: 'en' } });
    return plain(doc.blocks);
  }

  it('the insurance row reads one-off; the top-up rows appear only for a top-up', async () => {
    const none = await rows({ on: false });
    expect(none).toContain('Insurance premium | TZS 6,000 (0.6% of the loan amount, paid once, covering 12 months from disbursement)');
    expect(none.join('\n')).not.toMatch(/Settlement|unused insurance|Previous loan insurance/);

    const slas = await rows({ on: true, applicationId: 'x', outstanding: 900000, insuranceRefund: { amount: 25000, slas: true } });
    expect(slas).toEqual(expect.arrayContaining(['Settlement of previous loan | TZS 900,000', 'Less unused insurance | TZS 25,000', 'Settlement payable | TZS 875,000']));
    expect(slas.join('\n')).not.toMatch(/Previous loan insurance/);

    const before = await rows({ on: true, insuranceRefund: { amount: 0, slas: false } });
    expect(before).toEqual(expect.arrayContaining(['Less unused insurance | TZS 0', `Previous loan insurance | ${PRE_SLAS_NOTE}`]));
    expect(before.find((r) => r.startsWith('Settlement of previous loan'))).toMatch(/as confirmed by the Bank/);
  });

  it('agreements:draft loads both versions as Pending Legal Approval, by the Legal Officer; in force untouched; idempotent', async () => {
    const approvedBefore = await AgreementTemplate.countDocuments({ status: 'approved' });
    const dry = await drafts({ dryRun: true, ownConnection: false });
    expect(dry.summary.map((x) => x.version)).toEqual(['2026.12i', '2026.12j']);
    await expect(drafts({ by: 'LFB0412', ownConnection: false })).rejects.toThrow(/cannot upload agreement templates/);
    const r = await drafts({ by: 'LFB0188', ownConnection: false });
    expect(r.loaded).toEqual(['2026.12i', '2026.12j']);
    const loaded = await AgreementTemplate.find({ version: { $in: ['2026.12i', '2026.12j'] } }).lean();
    expect(loaded.map((t) => t.status)).toEqual(['pending_legal_approval', 'pending_legal_approval']);
    expect(loaded.find((t) => t.version === '2026.12j').note).toMatch(/annual premium deducted on each pay date/);
    expect(await AgreementTemplate.countDocuments({ status: 'approved' })).toBe(approvedBefore);
    expect((await drafts({ by: 'LFB0188', ownConnection: false })).loaded).toEqual([]);
  });
});
