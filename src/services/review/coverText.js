'use strict';

/**
 * D-116: how a decision made under a CEO cover is named in the review trail, the agreement
 * and Loan Summary PDFs and the audit log: "<name>, on behalf of the CEO (cover set by <officer>)".
 */
const coverText = (name, setBy, language = 'en') =>
  language === 'sw' ? `${name || '—'}, kwa niaba ya Mkurugenzi Mtendaji (ukaimu umewekwa na ${setBy || '—'})` : `${name || '—'}, on behalf of the CEO (cover set by ${setBy || '—'})`;

module.exports = { coverText };
