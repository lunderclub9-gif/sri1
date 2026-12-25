import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesSearch, normalizeQuery, sortItems } from './collectionTools';

test('normalizeQuery strips accents, casing, and outer whitespace', () => {
  assert.equal(normalizeQuery('  Époxy — Véhicule Dépôt  '), 'epoxy — vehicule depot');
  assert.equal(normalizeQuery(''), '');
});

test('matchesSearch matches accented French records with unaccented queries', () => {
  const fields = ['VEH-001', 'Renault Kangoo Express', 'Préparation Béton', null, 45200];
  assert.equal(matchesSearch(fields, ''), true);
  assert.equal(matchesSearch(fields, 'preparation beton'), true);
  assert.equal(matchesSearch(fields, 'veh-001'), true);
  assert.equal(matchesSearch(fields, '45200'), true);
  assert.equal(matchesSearch(fields, 'compresseur'), false);
});

test('sortItems sorts strings naturally and numbers cleanly without mutating source', () => {
  const source = [
    { name: 'Lot 10', cost: 2500 },
    { name: 'Lot 2', cost: 900 },
    { name: 'Lot 1', cost: 4100 },
  ];
  const byNameAsc = sortItems(source, (x) => x.name, 'asc').map((x) => x.name);
  const byCostDesc = sortItems(source, (x) => x.cost, 'desc').map((x) => x.cost);
  assert.deepEqual(byNameAsc, ['Lot 1', 'Lot 2', 'Lot 10']);
  assert.deepEqual(byCostDesc, [4100, 2500, 900]);
  assert.equal(source[0].name, 'Lot 10');
});
