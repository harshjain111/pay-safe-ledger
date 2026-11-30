import { Link } from 'react-router-dom';
import { formatDistanceToNowStrict } from 'date-fns';
import { ChevronRight, Fingerprint } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useDeviceStatus } from '@/components/dashboards/OverviewWidgets';
import { cn } from '@/lib/utils';

/** Foot of the sidebar for owners/admins/HR: is the biometric terminal sending punches? */
export function SidebarDeviceCard() {
  const { isOwner, isAdmin, isHR } = useAuth();
  if (!(isOwner || isAdmin || isHR)) return null;
  return <DeviceCard />;
}

function DeviceCard() {
  const { device, online } = useDeviceStatus();
  if (!device) return null;
  return (
    <Link
      to="/biometric-enrolment"
      className="hero-card mb-1 flex items-center gap-3 rounded-2xl p-3 transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-data-[collapsible=icon]:hidden"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15">
        <Fingerprint className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold leading-tight">Biometric device</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] font-semibold">
          <span className={cn('h-1.5 w-1.5 rounded-full', online ? 'bg-lime' : 'bg-amber-300')} />
          <span className={online ? 'text-lime' : 'text-amber-200'}>{online ? 'Online' : 'Quiet'}</span>
        </span>
        {device.last_seen_at && (
          <span className="block truncate text-[11px] text-white/70">
            Last punch {formatDistanceToNowStrict(new Date(device.last_seen_at), { addSuffix: true })}
          </span>
        )}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-white/70" />
    </Link>
  );
}
