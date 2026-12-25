import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTransitionProject,
  canTransitionTask,
  normalizeActivityKey,
  computeOverallProgress,
} from './workflow';

test('project transitions follow explicit lifecycle rules', () => {
  assert.equal(canTransitionProject('DRAFT', 'QUOTED'), true);
  assert.equal(canTransitionProject('DRAFT', 'COMPLETED'), false);
  assert.equal(canTransitionProject('IN_PROGRESS', 'QUALITY_CHECK'), true);
  assert.equal(canTransitionProject('QUALITY_CHECK', 'COMPLETED'), true);
  assert.equal(canTransitionProject('ARCHIVED', 'IN_PROGRESS'), false);
});

test('task transitions allow valid flow and reject invalid archived jumps', () => {
  assert.equal(canTransitionTask('TODO', 'IN_PROGRESS'), true);
  assert.equal(canTransitionTask('IN_PROGRESS', 'BLOCKED'), true);
  assert.equal(canTransitionTask('BLOCKED', 'DONE'), false);
  assert.equal(canTransitionTask('BLOCKED', 'IN_PROGRESS'), true);
});

test('normalizeActivityKey handles French accents and spacing', () => {
  assert.equal(normalizeActivityKey('Peinture industrielle'), 'PEINTURE_INDUSTRIELLE');
  assert.equal(normalizeActivityKey('Époxy'), 'EPOXY');
  assert.equal(normalizeActivityKey('Métallisation à chaud'), 'METALLISATION_A_CHAUD');
});

test('computeOverallProgress clamps and averages phase completion', () => {
  assert.equal(computeOverallProgress([]), 0);
  assert.equal(computeOverallProgress([{ progressPercent: 100 }, { progressPercent: 50 }, { progressPercent: 0 }]), 50);
  assert.equal(computeOverallProgress([{ progressPercent: 150 }, { progressPercent: -20 }]), 50);
});
