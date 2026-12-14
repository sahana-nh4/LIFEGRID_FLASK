/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { CitizenDashboard } from './pages/CitizenDashboard';
import { VolunteerDashboard } from './pages/VolunteerDashboard';
import { AdminCommandCentre } from './pages/AdminCommandCentre';
import { AiCommandCentrePage } from './pages/AiCommandCentrePage';
import { IncidentsPage } from './pages/IncidentsPage';
import { IncidentMapPage } from './pages/IncidentMapPage';
import { AiIntelligencePage } from './pages/AiIntelligencePage';
import { ReliefGapRadarPage } from './pages/ReliefGapRadarPage';
import { CoordinationPage } from './pages/CoordinationPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { CommunityStoriesPage } from './pages/CommunityStoriesPage';
import { RecognitionPage } from './pages/RecognitionPage';
import { ProfileSettingsPage } from './pages/ProfileSettingsPage';

const PageRouter: React.FC = () => {
  const { page, user, apiConfig, isHydratingAuth } = useApp();

  const renderRoleFallback = () => {
    if (user?.role === 'admin') return <AdminCommandCentre />;
    if (user?.role === 'volunteer') return <VolunteerDashboard />;
    return <CitizenDashboard />;
  };

  if (apiConfig.mode === 'live_flask' && isHydratingAuth && page !== 'landing') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-sm text-slate-600">
          Restoring your LIFEGRID session...
        </div>
      </div>
    );
  }

  if (apiConfig.mode === 'live_flask' && !user && page !== 'landing' && page !== 'auth') {
    return <AuthPage />;
  }

  switch (page) {
    case 'landing':
      return <LandingPage />;
    case 'auth':
      return <AuthPage />;
    case 'citizen':
      return <CitizenDashboard />;
    case 'volunteer':
      if (user && user.role === 'citizen') return renderRoleFallback();
      return <VolunteerDashboard />;
    case 'admin':
      if (user && user.role !== 'admin') return renderRoleFallback();
      return <AdminCommandCentre />;
    case 'ai-command':
      if (user && user.role !== 'admin') return renderRoleFallback();
      return <AiCommandCentrePage />;
    case 'incidents':
      return <IncidentsPage />;
    case 'map':
      return <IncidentMapPage />;
    case 'ai':
      return <AiIntelligencePage />;
    case 'radar':
      if (user && user.role !== 'admin') return renderRoleFallback();
      return <ReliefGapRadarPage />;
    case 'coordination':
      return <CoordinationPage />;
    case 'notifications':
      return <NotificationsPage />;
    case 'stories':
      return <CommunityStoriesPage />;
    case 'recognition':
      return <RecognitionPage />;
    case 'profile':
      return <ProfileSettingsPage />;
    default:
      return <LandingPage />;
  }
};

export default function App() {
  return (
    <AppProvider>
      <PageRouter />
    </AppProvider>
  );
}
