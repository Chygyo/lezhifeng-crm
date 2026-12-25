'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AppShell';
import { AdminDashboard } from '@/components/dashboard/AdminDashboard';
import { BossDashboard } from '@/components/dashboard/BossDashboard';
import { SalesDashboard } from '@/components/dashboard/SalesDashboard';
import type { DashboardData } from '@/lib/types';

export default function DashboardPage() {
  const { refreshKey, user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDashboard = useCallback(() => {
    setLoading(true);
    fetch('/api/dashboard', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json: DashboardData | null) => setData(json))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    loadDashboard();
  }, [user, refreshKey, loadDashboard]);

  if (loading || !data) {
    return (
      <div className="py-24 text-center text-sm text-slate-400">
        正在加载专属工作台...
      </div>
    );
  }

  if (data.panel === 'boss') {
    return <BossDashboard data={data} />;
  }
  if (data.panel === 'admin') {
    return <AdminDashboard data={data} onRefresh={loadDashboard} />;
  }
  return <SalesDashboard data={data} />;
}
