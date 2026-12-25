import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_SCF_ACCOUNTS,
  buildReversalLines,
  computeFinancialStatements,
  computeTrialBalance,
  formatEntryNumber,
  validateJournalEntry,
  type PostedJournalLine,
  type ScfAccount,
} from './accounting';

describe('Algerian SCF double-entry accounting engine', () => {
  const knownCodes = new Set(DEFAULT_SCF_ACCOUNTS.map((a) => a.code));

  it('includes essential neutral SCF accounts across classes 1 to 7', () => {
    for (const cls of [1, 2, 3, 4, 5, 6, 7]) {
      assert.ok(
        DEFAULT_SCF_ACCOUNTS.some((a) => a.accountClass === cls),
        `Missing SCF class ${cls}`
      );
    }
    for (const code of ['101', '401', '411', '431', '4456', '4457', '512', '530', '601', '704']) {
      assert.ok(knownCodes.has(code), `Missing SCF account ${code}`);
    }
  });

  it('accepts a balanced multi-line sales entry with TVA in integer centimes', () => {
    const res = validateJournalEntry(
      [
        { accountCode: '411', label: 'Client TTC', debitMinor: 1190000, creditMinor: 0 },
        { accountCode: '704', label: 'Travaux HT', debitMinor: 0, creditMinor: 1000000 },
        { accountCode: '4457', label: 'TVA collectée 19%', debitMinor: 0, creditMinor: 190000 },
      ],
      knownCodes
    );
    assert.equal(res.valid, true);
    assert.equal(res.totalDebitMinor, 1190000);
    assert.equal(res.totalCreditMinor, 1190000);
    assert.equal(res.errors.length, 0);
  });

  it('rejects unbalanced entries, dual debit/credit lines, floats, and unknown accounts', () => {
    const unbalanced = validateJournalEntry(
      [
        { accountCode: '512', label: 'Banque', debitMinor: 50000, creditMinor: 0 },
        { accountCode: '411', label: 'Client', debitMinor: 0, creditMinor: 49999 },
      ],
      knownCodes
    );
    assert.equal(unbalanced.valid, false);
    assert.ok(unbalanced.errors.some((e) => e.includes('déséquilibrée')));

    const dualSide = validateJournalEntry(
      [
        { accountCode: '512', label: 'Banque', debitMinor: 1000, creditMinor: 1000 },
        { accountCode: '411', label: 'Client', debitMinor: 0, creditMinor: 0 },
      ],
      knownCodes
    );
    assert.equal(dualSide.valid, false);

    const floatVal = validateJournalEntry(
      [
        { accountCode: '512', label: 'Banque', debitMinor: 100.5, creditMinor: 0 },
        { accountCode: '411', label: 'Client', debitMinor: 0, creditMinor: 100.5 },
      ],
      knownCodes
    );
    assert.equal(floatVal.valid, false);

    const unknownAcc = validateJournalEntry(
      [
        { accountCode: '999', label: 'Inconnu', debitMinor: 10000, creditMinor: 0 },
        { accountCode: '411', label: 'Client', debitMinor: 0, creditMinor: 10000 },
      ],
      knownCodes
    );
    assert.equal(unknownAcc.valid, false);
    assert.ok(unknownAcc.errors.some((e) => e.includes('999')));
  });

  it('builds balanced mirrored reversal lines (extourne) without losing metadata', () => {
    const reversed = buildReversalLines(
      [
        { accountCode: '411', label: 'Client A', debitMinor: 119000, creditMinor: 0, projectId: 'prj-1' },
        { accountCode: '704', label: 'Vente HT', debitMinor: 0, creditMinor: 100000, projectId: 'prj-1' },
        { accountCode: '4457', label: 'TVA', debitMinor: 0, creditMinor: 19000, projectId: 'prj-1' },
      ],
      'Extourne VE-2026-0001'
    );
    assert.equal(reversed[0].debitMinor, 0);
    assert.equal(reversed[0].creditMinor, 119000);
    assert.equal(reversed[0].projectId, 'prj-1');
    assert.ok(reversed[0].label.startsWith('Extourne VE-2026-0001'));
    assert.equal(validateJournalEntry(reversed, knownCodes).valid, true);
  });

  it('computes trial balance excluding DRAFT and balanced P&L + Balance Sheet', () => {
    const accounts: ScfAccount[] = [...DEFAULT_SCF_ACCOUNTS];
    const lines: PostedJournalLine[] = [
      // Capital injection: D 512 / C 101 (500 000 DA)
      {
        entryId: 'e1',
        entryNumber: 'BQ-2026-0001',
        entryDate: '2026-01-05',
        journalCode: 'BQ',
        entryDescription: 'Apport capital',
        entryStatus: 'POSTED',
        accountCode: '512',
        lineLabel: 'Banque',
        debitMinor: 50000000,
        creditMinor: 0,
      },
      {
        entryId: 'e1',
        entryNumber: 'BQ-2026-0001',
        entryDate: '2026-01-05',
        journalCode: 'BQ',
        entryDescription: 'Apport capital',
        entryStatus: 'POSTED',
        accountCode: '101',
        lineLabel: 'Capital',
        debitMinor: 0,
        creditMinor: 50000000,
      },
      // Revenue: D 411 (119 000 DA) / C 704 (100 000 DA) + C 4457 (19 000 DA)
      {
        entryId: 'e2',
        entryNumber: 'VE-2026-0001',
        entryDate: '2026-01-12',
        journalCode: 'VE',
        entryDescription: 'Facture peinture',
        entryStatus: 'POSTED',
        accountCode: '411',
        lineLabel: 'Client',
        debitMinor: 11900000,
        creditMinor: 0,
      },
      {
        entryId: 'e2',
        entryNumber: 'VE-2026-0001',
        entryDate: '2026-01-12',
        journalCode: 'VE',
        entryDescription: 'Facture peinture',
        entryStatus: 'POSTED',
        accountCode: '704',
        lineLabel: 'Travaux HT',
        debitMinor: 0,
        creditMinor: 10000000,
      },
      {
        entryId: 'e2',
        entryNumber: 'VE-2026-0001',
        entryDate: '2026-01-12',
        journalCode: 'VE',
        entryDescription: 'Facture peinture',
        entryStatus: 'POSTED',
        accountCode: '4457',
        lineLabel: 'TVA collectée',
        debitMinor: 0,
        creditMinor: 1900000,
      },
      // Expense: D 601 (40 000 DA) / C 401 (40 000 DA)
      {
        entryId: 'e3',
        entryNumber: 'AC-2026-0001',
        entryDate: '2026-01-15',
        journalCode: 'AC',
        entryDescription: 'Achat résine',
        entryStatus: 'POSTED',
        accountCode: '601',
        lineLabel: 'Matières premières',
        debitMinor: 4000000,
        creditMinor: 0,
      },
      {
        entryId: 'e3',
        entryNumber: 'AC-2026-0001',
        entryDate: '2026-01-15',
        journalCode: 'AC',
        entryDescription: 'Achat résine',
        entryStatus: 'POSTED',
        accountCode: '401',
        lineLabel: 'Fournisseur',
        debitMinor: 0,
        creditMinor: 4000000,
      },
      // DRAFT entry — must be ignored
      {
        entryId: 'e4',
        entryNumber: 'OD-2026-0001',
        entryDate: '2026-01-20',
        journalCode: 'OD',
        entryDescription: 'Brouillon ignoré',
        entryStatus: 'DRAFT',
        accountCode: '601',
        lineLabel: 'Brouillon',
        debitMinor: 9999999,
        creditMinor: 0,
      },
    ];

    const tb = computeTrialBalance(accounts, lines);
    assert.equal(tb.isBalanced, true);
    assert.equal(tb.totalDebitMinor, 65900000);
    assert.equal(tb.totalCreditMinor, 65900000);

    const fs = computeFinancialStatements(tb.rows);
    assert.equal(fs.totalRevenueMinor, 10000000);
    assert.equal(fs.totalExpenseMinor, 4000000);
    assert.equal(fs.netResultMinor, 6000000);
    assert.equal(fs.isBalanced, true);
    assert.equal(fs.balanceCheckMinor, 0);
  });

  it('formats entry numbers with zero-padded sequence', () => {
    assert.equal(formatEntryNumber('VE', 2026, 7), 'VE-2026-0007');
    assert.equal(formatEntryNumber('OD', 2026, 1234), 'OD-2026-1234');
  });
});
