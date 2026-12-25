import type { ProjectStatus, TaskStatus } from '../types/domain';

/**
 * Explicit lifecycle transitions for Projects (Spec 3.13):
 * Draft -> Quoted -> Approved -> Planned -> In Progress -> Quality Check -> Completed -> Archived
 */
export const PROJECT_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  DRAFT: ['QUOTED', 'APPROVED', 'ARCHIVED'],
  QUOTED: ['DRAFT', 'APPROVED', 'ARCHIVED'],
  APPROVED: ['PLANNED', 'IN_PROGRESS', 'ARCHIVED'],
  PLANNED: ['IN_PROGRESS', 'APPROVED', 'ARCHIVED'],
  IN_PROGRESS: ['QUALITY_CHECK', 'PLANNED', 'COMPLETED'],
  QUALITY_CHECK: ['IN_PROGRESS', 'COMPLETED'],
  COMPLETED: ['ARCHIVED', 'QUALITY_CHECK'],
  ARCHIVED: ['COMPLETED'],
};

export function canTransitionProject(from: ProjectStatus, to: ProjectStatus): boolean {
  if (from === to) return true;
  return PROJECT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function getAllowedNextProjectStatuses(from: ProjectStatus): ProjectStatus[] {
  return PROJECT_TRANSITIONS[from] ?? [];
}

export const TASK_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  TODO: ['IN_PROGRESS', 'BLOCKED', 'DONE'],
  IN_PROGRESS: ['BLOCKED', 'DONE', 'TODO'],
  BLOCKED: ['IN_PROGRESS', 'TODO'],
  DONE: ['IN_PROGRESS'],
};

export function canTransitionTask(from: TaskStatus, to: TaskStatus): boolean {
  if (from === to) return true;
  return TASK_TRANSITIONS[from]?.includes(to) ?? false;
}

export function normalizeActivityKey(displayName: string): string {
  return displayName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
}

export function computeOverallProgress(phases: Array<{ progressPercent: number }>): number {
  if (phases.length === 0) return 0;
  const total = phases.reduce((sum, p) => sum + Math.max(0, Math.min(100, p.progressPercent)), 0);
  return Math.round(total / phases.length);
}
