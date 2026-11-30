'use strict';

/* eslint-disable no-console */
// D-116: CEO cover. People and Culture assign a member of management who approves at the CEO
// stage on the CEO's behalf, without seeing salary details. Run once the API is deployed.
// Safe to run again.
//
// The Head of People and Culture and People and Culture Manager system roles get
// delegation.ceoCover ("Assign CEO cover"). Each change is audited (role.update). Nothing
// else changes.
//
// Dry run by default: it lists what would change and changes nothing. --apply changes it.
// Usage: npm run upgrade:2026-12d [-- --apply]

const mongoose = require('mongoose');
const { config } = require('../src/config/env');
const { connect } = require('../src/config/db');
const audit = require('../src/services/audit/auditService');

const NOTE = 'CEO cover, D-116';
const PERMISSION = 'delegation.ceoCover';
const ROLES = ['head_pc', 'pc_manager'];

async function run({ apply = false } = {}) {
  const roles = mongoose.connection.db.collection('roles');
  const out = { apply, rolesGiven: [] };
  for (const code of ROLES) {
    // eslint-disable-next-line no-await-in-loop
    const role = await roles.findOne({ code });
    if (!role || (role.permissions || []).includes(PERMISSION)) continue;
    out.rolesGiven.push(code);
    if (!apply) continue;
    const after = [...(role.permissions || []), PERMISSION];
    // eslint-disable-next-line no-await-in-loop
    await roles.updateOne({ _id: role._id }, { $set: { permissions: after, updatedAt: new Date() } });
    // eslint-disable-next-line no-await-in-loop
    await audit.record({ actor: null, action: 'role.update', description: `Role ${role.name}: ${PERMISSION} added (${NOTE})`, entity: 'Role', entityId: String(role._id), before: { permissions: role.permissions }, after: { permissions: after } });
  }
  return out;
}

if (require.main === module) {
  const apply = process.argv.includes('--apply');
  connect(config.mongoUri)
    .then(() => run({ apply }))
    .then((r) => {
      console.log(apply ? 'Upgrade applied.' : 'DRY RUN: nothing is changed. Run again with --apply to change it.');
      console.log(`Roles that ${apply ? 'were' : 'would be'} given ${PERMISSION}: ${r.rolesGiven.join(', ') || 'none (already there)'}.`);
      return mongoose.disconnect();
    })
    .catch(async (err) => {
      console.error(err.message);
      await mongoose.disconnect();
      process.exit(1);
    });
}

module.exports = { run };
