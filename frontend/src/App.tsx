import { Center, Loader } from '@mantine/core'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { RequireAdmin, RequireAuth } from './auth/RequireAuth.tsx'
import { AppLayout } from './components/AppLayout.tsx'
import { AdminPage } from './pages/AdminPage.tsx'
import { DocumentsPage } from './pages/DocumentsPage.tsx'
import { GroupPage } from './pages/GroupPage.tsx'
import { LoginPage } from './pages/LoginPage.tsx'
import { ModelsPage } from './pages/ModelsPage.tsx'
import { ModelUploadPage } from './pages/ModelUploadPage.tsx'
import { NotFoundPage } from './pages/NotFoundPage.tsx'
import { ProfilePage } from './pages/ProfilePage.tsx'
import { WishlistPage } from './pages/WishlistPage.tsx'

// three.js ist groß: die 3D-Seite wird erst geladen, wenn man sie öffnet
const ModelDetailPage = lazy(() => import('./pages/ModelDetailPage.tsx').then((m) => ({ default: m.ModelDetailPage })))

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
          <Route
            path="models/:id"
            element={
              <Suspense
                fallback={
                  <Center py="xl">
                    <Loader />
                  </Center>
                }
              >
                <ModelDetailPage />
              </Suspense>
            }
          />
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
