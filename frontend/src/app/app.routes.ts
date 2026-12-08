import { Routes } from '@angular/router';
import { MainLayout } from './pages/main/main.component';
import { authGuard } from './shared/auth.guard';

export const routes: Routes = [
  {
    path: '',
    component: MainLayout,
    children: [
      {
        path: '',
        loadComponent: () => import('./pages/home/home.component').then((m) => m.Home),
      },
      {
        path: 'login',
        loadComponent: () => import('./pages/login/login.component').then((m) => m.Login),
      },
      {
        path: 'gallery/:slug',
        loadComponent: () => import('./pages/gallery/gallery.component').then((m) => m.GalleryPage),
      },
      {
        path: 'gallery/:slug/photo/:photoId',
        loadComponent: () =>
          import('./pages/gallery/photo-page.component').then((m) => m.PhotoPage),
      },
      {
        path: 'admin/galleries',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./pages/admin/galleries.component').then((m) => m.AdminGalleries),
      },
      {
        path: 'admin/galleries/new',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./pages/admin/gallery-form.component').then((m) => m.GalleryForm),
      },
      {
        path: 'admin/galleries/:id',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./pages/admin/gallery-page.component').then((m) => m.GalleryPageAdmin),
      },
      {
        path: 'admin/galleries/:id/edit',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./pages/admin/gallery-form.component').then((m) => m.GalleryForm),
      },
    ],
  },
];
