import test from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission, canSeeCompanyFinancials, canAccessRestrictedHrDocs } from './rbac';

test('OWNER has full access across modules', () => {
  assert.equal(hasPermission('OWNER', 'admin', 'manage'), true);
  assert.equal(hasPermission('OWNER', 'finance', 'approve'), true);
  assert.equal(canSeeCompanyFinancials('OWNER'), true);
  assert.equal(canAccessRestrictedHrDocs('OWNER'), true);
});

test('EMPLOYEE cannot access company financials, admin, or approvals', () => {
  assert.equal(hasPermission('EMPLOYEE', 'finance', 'view'), false);
  assert.equal(hasPermission('EMPLOYEE', 'admin', 'view'), false);
  assert.equal(hasPermission('EMPLOYEE', 'approvals', 'approve'), false);
  assert.equal(canSeeCompanyFinancials('EMPLOYEE'), false);
  assert.equal(canAccessRestrictedHrDocs('EMPLOYEE'), false);
  assert.equal(hasPermission('EMPLOYEE', 'planning', 'edit'), true);
  assert.equal(hasPermission('EMPLOYEE', 'notes', 'create'), true);
});

test('ACCOUNTANT can approve finance but cannot manage admin users or HR', () => {
  assert.equal(hasPermission('ACCOUNTANT', 'finance', 'approve'), true);
  assert.equal(hasPermission('ACCOUNTANT', 'admin', 'manage'), false);
  assert.equal(hasPermission('ACCOUNTANT', 'hr', 'view'), false);
});
