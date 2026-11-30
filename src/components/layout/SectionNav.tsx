import { NavLink } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { permissionForPath } from '@/lib/route-permissions';
import { cn } from '@/lib/utils';

export interface SectionNavItem {
  label: string;
  href: string;
  /** Count shown in a small pill (hidden when 0 / undefined). */
  badge?: number;
}

/**
 * Pill tabs linking the screens of one area (Leave, Payroll, …). Items follow
 * the same permission rule as the sidebar, so nobody is offered a screen that
 * would refuse them.
 */
export function SectionNav({ items, className }: { items: SectionNavItem[]; className?: string }) {
  const { can } = useAuth();
  const visible = items.filter((i) => {
    const required = permissionForPath(i.href);
    return !required || can(required);
  });
  if (visible.length < 2) return null;
  return (
    <nav aria-label="Section" className={cn('max-w-full overflow-x-auto no-scrollbar', className)}>
      <div className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card p-1 shadow-card">
        {visible.map((i) => (
          <NavLink
            key={i.href}
            to={i.href}
            end
            className={({ isActive }) =>
              cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )
            }
          >
            {i.label}
            {!!i.badge && (
              <span className="rounded-full bg-lime px-1.5 text-[11px] font-bold tabular-nums text-lime-foreground">{i.badge}</span>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
