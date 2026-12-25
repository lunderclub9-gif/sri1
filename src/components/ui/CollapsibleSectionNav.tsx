import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';

export interface SectionNavItem<K extends string = string> {
  key: K;
  label: string;
  description?: string;
  Icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

export interface SectionNavGroup<K extends string = string> {
  id: string;
  label: string;
  items: Array<SectionNavItem<K>>;
}

interface CollapsibleSectionNavProps<K extends string> {
  title?: string;
  groups: Array<SectionNavGroup<K>>;
  activeKey: K;
  onSelect: (key: K) => void;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  collapsedGroups: Record<string, boolean>;
  onToggleGroup: (groupId: string) => void;
}

/**
 * Reusable vertical scrollable & collapsible section navigation for enterprise modules.
 * Preserves REVÊTEMENT Futuristic Glass aesthetic with burgundy/charcoal/magenta accents.
 * Desktop: independent vertical scrolling sticky rail with collapsible sidebar & groups.
 * Mobile: one-handed vertical collapsible drawer menu (never horizontal tab overflow).
 */
export function CollapsibleSectionNav<K extends string>({
  title = 'Sections',
  groups,
  activeKey,
  onSelect,
  sidebarCollapsed,
  onToggleSidebar,
  collapsedGroups,
  onToggleGroup,
}: CollapsibleSectionNavProps<K>) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const activeItem = groups
    .flatMap((g) => g.items)
    .find((item) => item.key === activeKey);

  const handleChoose = (key: K) => {
    onSelect(key);
    setMobileOpen(false);
  };

  return (
    <>
      {/* Mobile vertical collapsible section trigger & drawer (no horizontal overflow) */}
      <div className="lg:hidden no-print space-y-2">
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label="Afficher les sections d’administration"
          className="surface-card flex w-full items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-4 py-3 text-left transition-colors hover:border-[var(--accent-hover)]/45 cursor-pointer"
        >
          <span className="flex items-center gap-3 min-w-0">
            {mobileOpen ? (
              <X className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
            ) : (
              <Menu className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
            )}
            <span className="min-w-0">
              <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
                {title}
              </span>
              <span className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)] truncate">
                {activeItem && <activeItem.Icon className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />}
                <span className="truncate">{activeItem?.label || 'Sélectionner'}</span>
              </span>
            </span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            {typeof activeItem?.badge === 'number' && activeItem.badge > 0 && (
              <span className="rounded-md bg-[var(--accent)] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[var(--accent-on)]">
                {activeItem.badge}
              </span>
            )}
            <ChevronDown
              className={`h-4 w-4 text-[var(--text-secondary)] transition-transform duration-150 ${
                mobileOpen ? 'rotate-180' : ''
              }`}
            />
          </span>
        </button>

        {mobileOpen && (
          <nav
            aria-label={`Navigation ${title}`}
            className="surface-card max-h-[60vh] overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-panel)] p-2.5 space-y-2.5"
          >
            {groups.map((group) => {
              const isGroupCollapsed = Boolean(collapsedGroups[group.id]);
              return (
                <div key={group.id} className="space-y-1">
                  <button
                    type="button"
                    onClick={() => onToggleGroup(group.id)}
                    aria-expanded={!isGroupCollapsed}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-secondary)] cursor-pointer transition-colors"
                  >
                    <span>{group.label}</span>
                    {isGroupCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    )}
                  </button>
                  {!isGroupCollapsed && (
                    <div className="space-y-0.5 pl-1">
                      {group.items.map(({ key, label, Icon, badge }) => {
                        const active = key === activeKey;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => handleChoose(key)}
                            aria-current={active ? 'page' : undefined}
                            className={`flex w-full min-h-[42px] items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <Icon className="h-4 w-4 shrink-0" />
                              <span className="truncate">{label}</span>
                            </span>
                            {typeof badge === 'number' && badge > 0 && (
                              <span className="rounded-md bg-[var(--accent)] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[var(--accent-on)] shrink-0">
                                {badge}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        )}
      </div>

      {/* Desktop sticky vertical scrollable & collapsible sidebar */}
      <aside
        aria-label={`Navigation ${title}`}
        className={`hidden lg:flex flex-col shrink-0 no-print sticky top-4 max-h-[calc(100vh-11.5rem)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-panel)] transition-[width] duration-200 overflow-hidden ${
          sidebarCollapsed ? 'w-[68px]' : 'w-[264px]'
        }`}
      >
        <div
          className={`flex items-center border-b border-[var(--border-subtle)] px-3 py-2.5 shrink-0 ${
            sidebarCollapsed ? 'justify-center' : 'justify-between gap-2'
          }`}
        >
          {!sidebarCollapsed && (
            <span className="px-1 text-[11px] font-semibold tracking-[0.08em] uppercase text-[var(--text-muted)] truncate">
              {title}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? 'Déplier la navigation' : 'Réduire la navigation'}
            title={sidebarCollapsed ? 'Déplier la navigation' : 'Réduire la navigation'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto overscroll-contain p-2 space-y-3">
          {groups.map((group, gIdx) => {
            const isGroupCollapsed = !sidebarCollapsed && Boolean(collapsedGroups[group.id]);
            return (
              <div
                key={group.id}
                className={gIdx > 0 ? 'border-t border-[var(--border-subtle)] pt-2.5 space-y-1' : 'space-y-1'}
              >
                {!sidebarCollapsed && (
                  <button
                    type="button"
                    onClick={() => onToggleGroup(group.id)}
                    aria-expanded={!isGroupCollapsed}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] font-semibold tracking-wide text-[var(--text-muted)] hover:bg-[var(--bg-panel-elevated)]/70 hover:text-[var(--text-secondary)] cursor-pointer transition-colors"
                  >
                    <span className="truncate">{group.label}</span>
                    {isGroupCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                    )}
                  </button>
                )}

                {!isGroupCollapsed && (
                  <div className="space-y-0.5">
                    {group.items.map(({ key, label, Icon, badge }) => {
                      const active = key === activeKey;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => onSelect(key)}
                          title={sidebarCollapsed ? label : undefined}
                          aria-label={sidebarCollapsed ? label : undefined}
                          aria-current={active ? 'page' : undefined}
                          className={`flex w-full items-center rounded-xl transition-colors cursor-pointer ${
                            sidebarCollapsed
                              ? 'justify-center px-0 py-2.5 relative'
                              : 'justify-between gap-2 px-3 py-2 text-left text-xs font-medium'
                          } ${
                            active
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-panel-elevated)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <span className={`flex items-center min-w-0 ${sidebarCollapsed ? '' : 'gap-2.5'}`}>
                            <Icon className="h-4 w-4 shrink-0" />
                            {!sidebarCollapsed && <span className="truncate">{label}</span>}
                          </span>
                          {!sidebarCollapsed && typeof badge === 'number' && badge > 0 && (
                            <span className="rounded-md bg-[var(--accent)] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[var(--accent-on)] shrink-0">
                              {badge}
                            </span>
                          )}
                          {sidebarCollapsed && typeof badge === 'number' && badge > 0 && (
                            <span
                              className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-[var(--accent-hover)]"
                              aria-label={`${badge} en attente`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </aside>
    </>
  );
}
