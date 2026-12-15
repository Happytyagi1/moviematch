import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { createAppRouter } from './router.js';
import { setUnauthorizedHandler } from './api.js';
import { useAuth } from './stores/auth.js';
import './styles/main.css';

// App entry point: mounts Vue with Pinia (state) and Vue Router (navigation).
const app = createApp(App);
const pinia = createPinia();
const router = createAppRouter();
app.use(pinia).use(router);

// Global 401 handler: if a session expires mid-use, clear auth state and redirect to sign in.
setUnauthorizedHandler(() => {
  const auth = useAuth();
  if (auth.user) {
    auth.user = null;
    router.push({ name: 'signin', query: { next: router.currentRoute.value.fullPath, expired: '1' } });
  }
});

app.mount('#app');
