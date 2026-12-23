import {Loader2} from 'lucide-react';
import React, {Suspense, lazy, useEffect} from 'react';
import {BrowserRouter, Navigate, Route, Routes} from 'react-router-dom';
import {AppShell} from './components/AppShell';
import {AuthProvider, useAuth} from './context/AuthContext';
import {PlayerProvider} from './context/PlayerContext';
import {ThemeProvider} from './context/ThemeContext';
import {useOnlineStatus} from './hooks/useOnlineStatus';
import {resetRadioSaved} from './lib/radio';
import {PlaylistsLibraryPage} from './pages/PlaylistsLibraryPage';

const AuthPage = lazy(() => import('./pages/AuthPage').then((m) => ({default: m.AuthPage})));
const DiscoverPage = lazy(() =>
  import('./pages/DiscoverPage').then((m) => ({default: m.DiscoverPage}))
);
const NowPlayingPage = lazy(() =>
  import('./pages/NowPlayingPage').then((m) => ({default: m.NowPlayingPage}))
);
const RadioPage = lazy(() => import('./pages/RadioPage').then((m) => ({default: m.RadioPage})));
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({default: m.SettingsPage}))
);

const FullScreenLoader: React.FC = () => (
  <div className="flex h-screen w-screen items-center justify-center bg-[var(--bg-primary)] text-[var(--text-secondary)] gap-3">
    <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
    <span className="font-display text-sm font-medium">Loading xlabplayer...</span>
  </div>
);

const HomeRoute: React.FC = () => {
  const {isOfflineMode} = useAuth();
  const isOnline = useOnlineStatus();
  if (!isOnline || isOfflineMode) {
    return <Navigate to="/library" replace />;
  }
  return <DiscoverPage />;
};

const AuthenticatedRoutes: React.FC = () => {
  const {user, loading} = useAuth();

  // Favorite stations belong to the signed-in user
  useEffect(() => resetRadioSaved(), [user?.id]);

  if (loading) {
    return <FullScreenLoader />;
  }

  if (!user) {
    return (
      <Suspense fallback={<FullScreenLoader />}>
        <AuthPage />
      </Suspense>
    );
  }

  return (
    <PlayerProvider>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<HomeRoute />} />
          <Route path="/radio" element={<RadioPage />} />
          <Route path="/library" element={<PlaylistsLibraryPage />} />
          <Route path="/library/songs" element={<PlaylistsLibraryPage />} />
          <Route path="/library/liked" element={<PlaylistsLibraryPage />} />
          <Route path="/library/downloaded" element={<PlaylistsLibraryPage />} />
          <Route path="/library/cached" element={<PlaylistsLibraryPage />} />
          <Route path="/library/artists" element={<PlaylistsLibraryPage />} />
          <Route path="/library/albums" element={<PlaylistsLibraryPage />} />
          <Route path="/library/playlists" element={<PlaylistsLibraryPage />} />
          <Route path="/playlists" element={<Navigate to="/library/playlists" replace />} />
          <Route path="/playlists/:id" element={<PlaylistsLibraryPage />} />
          <Route path="/now-playing" element={<NowPlayingPage />} />
          <Route path="/discover" element={<Navigate to="/" replace />} />
          <Route path="/search" element={<Navigate to="/" replace />} />
          <Route path="/download" element={<Navigate to="/" replace />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </PlayerProvider>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <AuthenticatedRoutes />
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}
