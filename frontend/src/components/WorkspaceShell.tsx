import React, { useMemo, useState } from 'react';
import {
  Award,
  Bell,
  Bot,
  Compass,
  FileWarning,
  HeartHandshake,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Radar,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Truck,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { AppPage, UserRole } from '../types/lifegrid';
import { EmptyStatePanel, ErrorStatePanel, LoadingSkeletonRows } from './SharedUi';

interface NavItem {
  page: AppPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: UserRole[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const ALL_NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations Console',
    items: [
      { page: 'citizen', label: 'Citizen Portal', icon: Compass, roles: ['citizen', 'admin'] },
      { page: 'volunteer', label: 'Volunteer Ops', icon: Users, roles: ['volunteer', 'admin'] },
      { page: 'admin', label: 'Admin Command', icon: ShieldCheck, roles: ['admin'] },
      { page: 'ai-command', label: 'AI Command Centre', icon: Sparkles, roles: ['admin'] },
    ],
  },
  {
    label: 'Field & Spatial',
    items: [
      { page: 'incidents', label: 'Incidents & Tracking', icon: FileWarning },
      { page: 'map', label: 'Incident Map', icon: MapPin },
      { page: 'radar', label: 'Relief Gap Radar', icon: Radar, roles: ['admin'] },
      { page: 'coordination', label: 'Resources & Units', icon: Truck },
    ],
  },
  {
    label: 'Intelligence & Community',
    items: [
      { page: 'ai', label: 'AI Intelligence', icon: Bot },
      { page: 'stories', label: 'Community Stories', icon: HeartHandshake },
      { page: 'recognition', label: 'Recognition & Impact', icon: Award },
      { page: 'notifications', label: 'Notification Centre', icon: Bell },
      { page: 'profile', label: 'Profile & Settings', icon: Settings },
    ],
  },
];

const PAGE_TITLES: Record<AppPage, string> = {
  landing: 'Overview',
  auth: 'Sign In',
  citizen: 'Citizen Portal',
  volunteer: 'Volunteer Operations',
  admin: 'Admin Command Centre',
  'ai-command': 'AI Command Centre · Emergency Copilot',
  incidents: 'Incident Reporting & Tracking',
  map: 'Interactive Incident Map',
  ai: 'AI Intelligence Hub',
  radar: 'Relief Gap Radar',
  coordination: 'Volunteer & Resource Coordination',
  notifications: 'Notification Centre',
  stories: 'Community Success Stories',
  recognition: 'Recognition, Badges & Impact',
  profile: 'Profile & Account Settings',
};

export const WorkspaceShell: React.FC<{
  children: React.ReactNode;
  primaryAction?: { label: string; onClick: () => void };
}> = ({ children, primaryAction }) => {
  const {
    page,
    navigate,
    user,
    isHydratingAuth,
    logout,
    apiConfig,
    notifications,
    isOnline,
    pendingOfflineCount,
    viewStateOverride,
    setViewStateOverride,
    isLoadingData,
    dataError,
    refreshWorkspaceData,
    switchDataMode,
  } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const visibleNavGroups = useMemo(() => {
    const activeRole = user?.role;
    return ALL_NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (!item.roles || !activeRole) return true;
        return item.roles.includes(activeRole);
      }),
    })).filter((group) => group.items.length > 0);
  }, [user?.role]);

  const roleSubtitle = user?.role
    ? `${user.role.charAt(0).toUpperCase()}${user.role.slice(1)} Console · ${user.district}`
    : 'Karnataka Emergency Operations';

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-navy-950 text-slate-100">
      <div className="px-5 py-4 border-b border-navy-800 flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('landing')}
          className="inline-flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 rounded-lg py-0.5"
        >
          <span className="w-7 h-7 rounded-lg bg-teal-600/20 border border-teal-500/30 flex items-center justify-center text-teal-300 shrink-0">
            <ShieldAlert className="w-4 h-4" aria-hidden="true" />
          </span>
          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            LIFEGRID AI
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-navy-800"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {visibleNavGroups.map((group) => (
          <div key={group.label}>
            <p className="px-3 mb-2 text-[11px] uppercase tracking-wider font-semibold text-slate-400">
              {group.label}
            </p>
            <nav className="space-y-1" aria-label={group.label}>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = page === item.page;
                return (
                  <button
                    key={item.page}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      navigate(item.page);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 ${
                      active
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-300 hover:bg-navy-800/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.page === 'notifications' && unreadCount > 0 && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-mono tabular-nums ${
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-teal-500/20 text-teal-200'
                        }`}
                      >
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        ))}
      </div>

      <div className="p-4 border-t border-navy-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 text-xs text-slate-300 space-y-0.5">
            <p className="font-semibold text-white truncate">
              {user?.fullName || 'Guest User'}
            </p>
            <p className="text-slate-400 truncate">
              {user?.role ? `${user.role.charAt(0).toUpperCase()}${user.role.slice(1)}` : 'Portal'} ·{' '}
              {user?.district || 'Karnataka'}
            </p>
          </div>
          {user?.role && (
            <span className="px-2 py-0.5 rounded bg-navy-800 border border-navy-700 text-xs font-medium text-teal-300 capitalize shrink-0">
              {user.role}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => navigate('profile')}
            className="text-xs font-medium text-teal-300 hover:text-teal-200 whitespace-nowrap"
          >
            Account Settings
          </button>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );

  const devStateOverride = import.meta.env.DEV ? viewStateOverride : 'populated';

  const renderMainBody = () => {
    if (isHydratingAuth || isLoadingData || devStateOverride === 'loading') {
      return (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-600">Loading workspace records...</p>
            {import.meta.env.DEV && viewStateOverride === 'loading' && (
              <button
                type="button"
                onClick={() => setViewStateOverride('populated')}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                Restore Populated View
              </button>
            )}
          </div>
          <LoadingSkeletonRows rows={5} />
        </div>
      );
    }

    if (apiConfig.mode === 'live_flask' && !user) {
      return (
        <EmptyStatePanel
          title="Sign in required"
          description="Sign in with your LIFEGRID account to access incident reporting, field coordination, and emergency alerts."
          actionLabel="Go to Sign In"
          onAction={() => navigate('auth')}
        />
      );
    }

    if ((dataError && page !== 'incidents') || devStateOverride === 'error') {
      return (
        <ErrorStatePanel
          errorMessage={dataError || 'Unable to load workspace data. Please retry.'}
          onRetry={() => {
            setViewStateOverride('populated');
            void refreshWorkspaceData();
          }}
          onSwitchToDemo={
            import.meta.env.DEV
              ? () => {
                  setViewStateOverride('populated');
                  switchDataMode('demo');
                }
              : undefined
          }
        />
      );
    }

    if (devStateOverride === 'empty') {
      return (
        <EmptyStatePanel
          title="No active emergency records in this workspace view"
          description="Reported incidents, dispatched units, and relief depot balances will appear here once recorded."
          actionLabel="Restore View"
          onAction={() => setViewStateOverride('populated')}
        />
      );
    }

    if (dataError && page === 'incidents') {
      return (
        <div className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900">
            <span>
              Unable to reach live backend records ({dataError}). Offline reporting remains available below.
            </span>
            <button
              type="button"
              onClick={() => void refreshWorkspaceData()}
              className="px-3 py-1.5 font-semibold bg-white border border-amber-300 rounded-lg hover:bg-amber-100 shrink-0 self-start sm:self-auto"
            >
              Retry Sync
            </button>
          </div>
          {children}
        </div>
      );
    }

    return children;
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-navy-900">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-navy-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">
            {renderSidebarContent()}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-navy-900 hover:bg-slate-100 rounded-lg"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap">
                <LayoutDashboard className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-hidden="true" />
                <span>LIFEGRID AI</span>
                <span aria-hidden="true">/</span>
                <span className="text-navy-900 font-medium truncate">
                  {PAGE_TITLES[page]}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {import.meta.env.DEV && apiConfig.mode === 'demo'
                  ? `Development Preview · ${roleSubtitle}`
                  : roleSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('incidents')}
              title={
                isOnline
                  ? 'Connection online · Auto-sync ready'
                  : 'Device offline · Incident reports will queue locally'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                !isOnline
                  ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                  : pendingOfflineCount > 0
                  ? 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              {isOnline ? (
                <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isOnline ? 'Online' : 'Offline'}</span>
              {pendingOfflineCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-white/80 text-[11px] font-mono tabular-nums">
                  {pendingOfflineCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate('notifications')}
              aria-label="Open notifications"
              className="relative p-2 text-slate-600 hover:text-navy-950 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <Bell className="w-4 h-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-teal-600" />
              )}
            </button>

            {primaryAction ? (
              <button
                type="button"
                onClick={primaryAction.onClick}
                className="px-3.5 py-2 text-xs font-semibold bg-navy-900 text-white rounded-lg hover:bg-navy-800 transition-colors whitespace-nowrap shrink-0"
              >
                {primaryAction.label}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('incidents')}
                className="px-3.5 py-2 text-xs font-semibold bg-teal-700 text-white rounded-lg hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
              >
                Report Incident
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-7xl w-full mx-auto">
          {renderMainBody()}
        </main>
      </div>
    </div>
  );
};
