import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ENTERPRISE_NAV_GROUPS,
  ERP_DIRECTORY_MODULES,
  ERP_MODULE_GROUPS,
  canViewDirectoryModule,
  parseModuleDeepLink,
} from './navigation';

test('ERP directory exposes the exact 3 groups and 12 unique modules', () => {
  assert.deepEqual(
    ERP_MODULE_GROUPS.map((g) => g.label),
    ['OPÉRATIONS & TERRAIN', 'GESTION & RESSOURCES', 'PILOTAGE & SYSTÈME']
  );
  assert.equal(ERP_DIRECTORY_MODULES.length, 12);
  const ids = new Set(ERP_DIRECTORY_MODULES.map((m) => m.id));
  assert.equal(ids.size, 12);
  assert.equal(
    ERP_DIRECTORY_MODULES.filter((m) => m.group === 'operations').length,
    5
  );
  assert.equal(
    ERP_DIRECTORY_MODULES.filter((m) => m.group === 'resources').length,
    5
  );
  assert.equal(
    ERP_DIRECTORY_MODULES.filter((m) => m.group === 'system').length,
    2
  );
});

test('parseModuleDeepLink maps core modules, aliases, and android embed mode', () => {
  assert.deepEqual(parseModuleDeepLink('?module=finance&embed=android'), {
    module: 'finance',
    adminTab: undefined,
    recordId: null,
    embedAndroid: true,
  });

  assert.deepEqual(parseModuleDeepLink('?module=approvals&embed=android'), {
    module: 'admin',
    adminTab: 'approvals',
    recordId: null,
    embedAndroid: true,
  });

  assert.deepEqual(parseModuleDeepLink('?module=admin&tab=backups'), {
    module: 'admin',
    adminTab: 'backups',
    recordId: null,
    embedAndroid: false,
  });

  assert.deepEqual(parseModuleDeepLink('?module=projects&id=prj-123'), {
    module: 'projects',
    adminTab: undefined,
    recordId: 'prj-123',
    embedAndroid: false,
  });

  assert.deepEqual(parseModuleDeepLink('?module=notes'), {
    module: 'planning',
    recordId: null,
    embedAndroid: false,
  });

  assert.deepEqual(parseModuleDeepLink('?module=alerts'), {
    module: 'notifications',
    recordId: null,
    embedAndroid: false,
  });

  assert.deepEqual(parseModuleDeepLink('?module=unknown-xyz'), {
    module: null,
    recordId: null,
    embedAndroid: false,
  });
});

test('canViewDirectoryModule enforces RBAC expectations for employees vs owners', () => {
  const ownerVisible = ERP_DIRECTORY_MODULES.filter((m) =>
    canViewDirectoryModule('OWNER', m)
  );
  assert.equal(ownerVisible.length, 12);

  const finance = ERP_DIRECTORY_MODULES.find((m) => m.id === 'finance')!;
  const projects = ERP_DIRECTORY_MODULES.find((m) => m.id === 'projects')!;
  const notes = ERP_DIRECTORY_MODULES.find((m) => m.id === 'notes')!;

  assert.equal(canViewDirectoryModule('EMPLOYEE', finance), false);
  assert.equal(canViewDirectoryModule('EMPLOYEE', projects), true);
  assert.equal(canViewDirectoryModule('EMPLOYEE', notes), true);
});

test('ENTERPRISE_NAV_GROUPS defines the exact 8 requested groups with valid targets', () => {
  assert.deepEqual(
    ENTERPRISE_NAV_GROUPS.map((g) => g.label),
    [
      'Tableau de bord',
      'Finance & Comptabilité',
      'Gestion commerciale',
      'Opérations',
      'Ressources humaines',
      'Pilotage & Analyse',
      'Documents & Administration',
      'Administration & Sécurité',
    ]
  );

  const validTargets = new Set([
    'dashboard',
    'notifications',
    'projects',
    'planning',
    'crm',
    'contracts',
    'finance',
    'stock',
    'hr',
    'assets',
    'documents',
    'reports',
    'admin',
  ]);
  const ids = new Set<string>();
  for (const group of ENTERPRISE_NAV_GROUPS) {
    assert.ok(group.items.length >= 1);
    for (const item of group.items) {
      assert.ok(validTargets.has(item.target), `Invalid target: ${item.target}`);
      assert.ok(!ids.has(item.id), `Duplicate nav id: ${item.id}`);
      ids.add(item.id);
    }
  }
  assert.ok(ids.has('accounting'));
  assert.ok(ids.has('tax'));
  assert.ok(ids.has('approvals'));
});

