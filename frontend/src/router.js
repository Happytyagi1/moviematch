import { createRouter, createWebHistory } from 'vue-router';
import { useAuth } from './stores/auth.js';

// Lazy-loaded routes: each view is split into its own JS chunk.
// meta.auth = requires login; meta.guest = guest-only; meta.browse = guest-browsable.
const routes = [
  { path: '/', name: 'landing', component: () => import('./views/LandingView.vue'), meta: { guest: true, browse: true } },
  { path: '/signin', name: 'signin', component: () => import('./views/AuthView.vue'), meta: { guest: true }, props: { mode: 'signin' } },
  { path: '/signup', name: 'signup', component: () => import('./views/AuthView.vue'), meta: { guest: true }, props: { mode: 'signup' } },
  { path: '/privacy', name: 'privacy', component: () => import('./views/PrivacyView.vue') },
  { path: '/welcome', name: 'onboarding', component: () => import('./views/OnboardingView.vue'), meta: { auth: true, onboarding: true } },
  { path: '/home', name: 'home', component: () => import('./views/HomeView.vue'), meta: { auth: true } },
  { path: '/search', name: 'search', component: () => import('./views/SearchView.vue'), meta: { browse: true } },
  { path: '/library', name: 'library', component: () => import('./views/LibraryView.vue'), meta: { auth: true } },
  { path: '/profile', name: 'profile', component: () => import('./views/ProfileView.vue'), meta: { auth: true } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export function createAppRouter(history = createWebHistory()) {
  const router = createRouter({
    history,
    routes,
    scrollBehavior: (_to, _from, saved) => saved || { top: 0 },
  });

  // Navigation guard: enforces login on protected pages and routes new users through onboarding.
  router.beforeEach(async (to) => {
    const auth = useAuth();
    await auth.init();
    if (to.meta.auth && !auth.isAuthed) return { name: 'signin', query: { next: to.fullPath } };
    if (to.meta.guest && auth.isAuthed) return { name: auth.user.onboarded ? 'home' : 'onboarding' };
    if (to.meta.auth && !to.meta.onboarding && !auth.user.onboarded) return { name: 'onboarding' };
    return true;
  });

  return router;
}
