import { useState } from 'react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { StatCard } from '@/components/dashboard/StatCard';
import { InfoCard } from '@/components/dashboard/InfoCard';
import { DataTable } from '@/components/dashboard/DataTable';
import { Sparkline } from '@/components/dashboard/Sparkline';
import {
  useDashboardStats,
  useDashboardTrends,
  useTodaysAppointments,
  useUpcomingReceivables,
  useBalanceReceivables,
  useServiceRenewalReminders,
  useAtRiskClients,
  useDismissPendingClient,
  useRemovePendingOverride,
} from '@/hooks/useDashboardData';
import { useTodaysBirthdays } from '@/hooks/useClients';
import { Home, ChevronRight, Users, TrendingUp, CalendarClock, ClipboardList, X } from 'lucide-react';
import { AppointmentFormDialog } from '@/components/appointments/AppointmentFormDialog';
import { AddPendingClientDialog } from '@/components/dashboard/AddPendingClientDialog';
import { StatusDot } from '@/components/ui/StatusDot';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const PENDING_REASON_LABELS: Record<string, string> = {
  no_plan: 'No plan on file',
  due_today: 'Due today',
  overdue: 'Overdue',
  meeting_today: 'Meeting today',
  manual: 'Manually added',
};

const Dashboard = () => {
  const { data: stats, isLoading: statsLoading } = useDashboardStats();
  const { data: trends } = useDashboardTrends();
  const { data: appointments = [] } = useTodaysAppointments();
  const { data: birthdays = [] } = useTodaysBirthdays();
  const { data: balanceReceivables = [] } = useBalanceReceivables();
  const { data: serviceRenewals = [] } = useServiceRenewalReminders();
  const { data: atRiskClients = [] } = useAtRiskClients();
  const dismissPendingClient = useDismissPendingClient();
  const removePendingOverride = useRemovePendingOverride();
  const [pendingFilter, setPendingFilter] = useState<string>('all');
  const filteredAtRiskClients = atRiskClients.filter(
    (item: any) => pendingFilter === 'all' || item.reason === pendingFilter
  );
  const presentReasons = Array.from(new Set(atRiskClients.map((item: any) => item.reason).filter(Boolean)));

  const serviceRenewalColumns = [
    { 
      key: 'name', 
      header: 'Client Name',
      render: (item: any) => (
        <span className="text-primary font-medium cursor-pointer hover:underline">
          {item.name || '-'}
        </span>
      )
    },
    { 
      key: 'service_end_date', 
      header: 'End Date',
      render: (item: any) => new Date(item.service_end_date).toLocaleDateString()
    },
    { 
      key: 'days_left', 
      header: 'Status',
      render: (item: any) => (
        <span className={item.days_left <= 0 ? 'text-destructive font-semibold' : item.days_left <= 3 ? 'text-orange-600 font-medium' : 'text-muted-foreground'}>
          {item.days_left <= 0 ? `Expired ${Math.abs(item.days_left)}d ago` : `${item.days_left}d left`}
        </span>
      )
    },
  ];

  const balanceReceivableColumns = [
    { 
      key: 'name', 
      header: 'Client Name',
      render: (item: any) => (
        <span className="text-primary font-medium cursor-pointer hover:underline">
          {item.name || '-'}
        </span>
      )
    },
    { 
      key: 'total_receivables', 
      header: 'Unpaid Amount',
      render: (item: any) => `₹${Number(item.total_receivables || 0).toLocaleString()}`
    },
    { 
      key: 'phone', 
      header: 'Mobile',
      render: (item: any) => item.phone || '-'
    },
  ];

  const atRiskClientsColumns = [
    { 
      key: 'name', 
      header: 'Client Name',
      render: (item: any) => (
        <span className="text-primary font-medium cursor-pointer hover:underline">
          {item.name || '-'}
        </span>
      )
    },
    { 
      key: 'status', 
      header: 'Expiry Status',
      render: (item: any) => (
        <div className="flex items-center gap-2">
          <StatusDot color={item.color} size="sm" />
          <span className="text-sm">{item.display}</span>
        </div>
      )
    },
    { 
      key: 'phone', 
      header: 'Mobile',
      render: (item: any) => item.phone || '-'
    },
  ];

  return (
    <DashboardLayout>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-5">
        <Home className="h-3.5 w-3.5" />
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground font-medium">Dashboard</span>
      </div>

      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-xl font-bold text-foreground tracking-tight">Dashboard</h1>
          <p className="text-xs text-muted-foreground mt-0.5">Overview of your clinic activity</p>
        </div>
      </div>

      {/* Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
        <StatCard
          title="Total Active Clients"
          value={statsLoading ? '—' : String(stats?.totalActiveClients || 0)}
          tooltip="Number of currently active clients"
          icon={<Users className="h-5 w-5" />}
          iconColor="bg-primary/10 text-primary"
        />
        <StatCard
          title="Service Sales This Month"
          value={statsLoading ? '—' : String(stats?.serviceSalesThisMonth || 0)}
          tooltip="Number of clients onboarded this month with fees"
          icon={<TrendingUp className="h-5 w-5" />}
          iconColor="bg-emerald-50 text-emerald-600"
        />
        <StatCard
          title="Today's Session"
          value={trends ? String(trends.todaysSessionsCount) : String(appointments.length)}
          tooltip="Appointments today, with the daily count for every day over the last month"
          icon={<CalendarClock className="h-5 w-5" />}
          iconColor="bg-blue-50 text-blue-600"
        >
          {trends?.todaysSessionsTrend && (
            <Sparkline data={trends.todaysSessionsTrend} labels={trends.todaysSessionsLabels} color="#2563eb" />
          )}
        </StatCard>
        <StatCard
          title="Pending Plans"
          value={String(atRiskClients.length)}
          tooltip="Active clients with no plan on file, or whose current plan is due/overdue as of today, with how many end on each day over the next month"
          icon={<ClipboardList className="h-5 w-5" />}
          iconColor="bg-amber-50 text-amber-600"
        >
          {trends?.pendingPlansTrend && (
            <Sparkline data={trends.pendingPlansTrend} labels={trends.pendingPlansLabels} color="#d97706" />
          )}
        </StatCard>
      </div>

      {/* Info Cards Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <InfoCard
          title="Today's Birthday/Anniversary"
          tooltip="Clients with birthday or anniversary today"
        >
          {birthdays.length === 0 ? (
            <p className="text-muted-foreground text-sm text-center py-6">
              No birthdays/anniversaries today
            </p>
          ) : (
            <ul className="space-y-2">
              {birthdays.map((item: any) => (
                <li key={item.id} className="text-sm">{item.name}</li>
              ))}
            </ul>
          )}
        </InfoCard>

        <InfoCard
          title="Today's Appointments"
          tooltip="Scheduled appointments for today"
          customAction={<AppointmentFormDialog />}
        >
          {appointments.length === 0 ? (
            <p className="text-muted-foreground text-sm text-center py-6">
              No appointments today
            </p>
          ) : (
            <ul className="space-y-2">
              {appointments.map((item: any) => (
                <li key={item.id} className="text-sm">
                  {item.clients?.name} - {item.appointment_time?.slice(0, 5)}
                </li>
              ))}
            </ul>
          )}
        </InfoCard>

        <InfoCard
          title="Pending List"
          tooltip="Clients with no plan on file, or whose plan is due/overdue as of today, plus anyone with a meeting today whose plan isn't already handled. Manually add or remove entries with the controls here."
          customAction={<AddPendingClientDialog />}
        >
          {atRiskClients.length === 0 ? (
            <p className="text-muted-foreground text-sm text-center py-6">
              Nothing pending
            </p>
          ) : (
            <>
              {presentReasons.length > 1 && (
                <Select value={pendingFilter} onValueChange={setPendingFilter}>
                  <SelectTrigger className="h-7 text-xs w-44 mb-3">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All reasons</SelectItem>
                    {presentReasons.map((reason) => (
                      <SelectItem key={reason} value={reason}>
                        {PENDING_REASON_LABELS[reason] ?? reason}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {filteredAtRiskClients.length === 0 ? (
                <p className="text-muted-foreground text-sm text-center py-6">
                  No clients match this filter
                </p>
              ) : (
                <ul className="space-y-2">
                  {filteredAtRiskClients.map((item: any) => (
                    <li key={item.id} className="flex items-center gap-2 text-sm group">
                      <StatusDot color={item.color} size="sm" />
                      <span>{item.name}</span>
                      <span className="text-muted-foreground">({item.display})</span>
                      <button
                        type="button"
                        title={item.isManual ? 'Remove from Pending List' : 'Dismiss (hide until manually re-added)'}
                        className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          item.isManual
                            ? removePendingOverride.mutate(item.id)
                            : dismissPendingClient.mutate(item.id)
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </InfoCard>
      </div>

      {/* Tables Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <DataTable
          title="Service Renewal Reminders"
          tooltip="Clients whose service is ending within 7 days or already expired"
          columns={serviceRenewalColumns}
          data={serviceRenewals}
          emptyMessage="No upcoming renewals"
        />

        <DataTable
          title="Balance Receivable"
          tooltip="Outstanding payment balances"
          columns={balanceReceivableColumns}
          data={balanceReceivables}
          emptyMessage="No outstanding balances"
        />
      </div>
    </DashboardLayout>
  );
};

export default Dashboard;
