import { Center, Loader } from '@mantine/core'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { RequireAdmin, RequireAuth } from './auth/RequireAuth.tsx'
import { AppLayout } from './components/AppLayout.tsx'
import { AdminPage } from './pages/AdminPage.tsx'
import { ArmyPage } from './pages/ArmyPage.tsx'
import { ComparePage } from './pages/ComparePage.tsx'
import { DocumentsPage } from './pages/DocumentsPage.tsx'
import { GroupPage } from './pages/GroupPage.tsx'
import { ListPage } from './pages/ListPage.tsx'
import { ListsPage } from './pages/ListsPage.tsx'
import { LoginPage } from './pages/LoginPage.tsx'
import { LogPage } from './pages/LogPage.tsx'
import { ModelDetailPage } from './pages/ModelDetailPage.tsx'
import { ModelsPage } from './pages/ModelsPage.tsx'
import { ModelUploadPage } from './pages/ModelUploadPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { PlannerPage } from './pages/PlannerPage.tsx'
import { ProfilePage } from './pages/ProfilePage.tsx'
import { RecipesPage } from './pages/RecipesPage.tsx'
import { RostersPage } from './pages/RostersPage.tsx'
import { SquadPage } from './pages/SquadPage.tsx'
import { WantedPage } from './pages/WantedPage.tsx'
import { WishlistPage } from './pages/WishlistPage.tsx'

// three.js ist groß: die 3D-Seiten werden erst geladen, wenn man sie öffnet
const PartPage = lazy(() => import('./pages/PartPage.tsx').then((m) => ({ default: m.PartPage })))
const AssemblyPage = lazy(() => import('./pages/AssemblyPage.tsx').then((m) => ({ default: m.AssemblyPage })))
const KitbashPage = lazy(() => import('./pages/KitbashPage.tsx').then((m) => ({ default: m.KitbashPage })))

const loading = (
  <Center py="xl">
    <Loader />
  </Center>
)
const lazyPage = (el: React.ReactNode) => <Suspense fallback={loading}>{el}</Suspense>

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          <Route index element={<Navigate to="/models" replace />} />
          <Route path="models" element={<ModelsPage />} />
          <Route path="models/new" element={<ModelUploadPage />} />
          <Route path="models/:id" element={<ModelDetailPage />} />
          <Route path="models/:id/3d" element={lazyPage(<AssemblyPage />)} />
          <Route path="parts/:id" element={lazyPage(<PartPage />)} />
          <Route path="lists" element={<ListsPage />} />
          <Route path="lists/:id" element={<ListPage />} />
          <Route path="army" element={<ArmyPage />} />
          <Route path="rosters" element={<RostersPage />} />
          <Route path="recipes" element={<RecipesPage />} />
          <Route path="log" element={<LogPage />} />
          <Route path="wanted" element={<WantedPage />} />
          <Route path="planner" element={<PlannerPage />} />
          <Route path="compare" element={<ComparePage />} />
          <Route path="kitbash" element={lazyPage(<KitbashPage />)} />
          <Route path="squad" element={<SquadPage />} />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="wishlist" element={<WishlistPage />} />
          <Route path="wishlist/:userId" element={<WishlistPage />} />
          <Route path="group" element={<GroupPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route
            path="admin"
            element={
              <RequireAdmin>
                <AdminPage />
              </RequireAdmin>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
