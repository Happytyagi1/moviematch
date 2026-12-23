import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';

vi.mock('../src/api.js', async (orig) => {
  const real = await orig();
  return {
    ...real,
    Auth: { ...real.Auth, config: vi.fn(), session: vi.fn(), me: vi.fn(), logout: vi.fn(), logoutAll: vi.fn(), deleteAccount: vi.fn() },
    // The film window includes the comments section; keep it quiet and offline here (tested in comments.test.js).
    Comments: { list: vi.fn(async () => ({ comments: [], nextCursor: null, total: 0 })), replies: vi.fn(), create: vi.fn(), edit: vi.fn(), remove: vi.fn(), like: vi.fn() },
    Movies: {
      options: vi.fn(), seeds: vi.fn(), savePreferences: vi.fn(), home: vi.fn(), recommendations: vi.fn(),
      search: vi.fn(), details: vi.fn(), trailer: vi.fn(), providers: vi.fn(), browse: vi.fn(), interact: vi.fn(), library: vi.fn(), libraryState: vi.fn(), favorites: vi.fn(), model: vi.fn(),
    },
  };
});

// Google Identity Platform (the Firebase JS SDK) is faked: tests check what we ask it to do
// and that its ID token is exchanged for our session.
vi.mock('../src/firebase.js', async (orig) => ({ ...(await orig()), firebaseAuth: vi.fn() }));
const fb = {
  signInWithPopup: vi.fn(), signOut: vi.fn(),
  GoogleAuthProvider: class { setCustomParameters() { return this; } },
};
const fbAuth = { name: 'fake-auth' };
const cfg = { providers: ['google.com'], firebase: {} };
const fbUser = { getIdToken: () => Promise.resolve('id-token') };
const authError = (code) => Object.assign(new Error(`Firebase: Error (${code}).`), { code });

const { Auth, Movies, ApiError, api, setUnauthorizedHandler } = await import('../src/api.js');
const { firebaseAuth } = await import('../src/firebase.js');
const { useAuth } = await import('../src/stores/auth.js');
const { useUi } = await import('../src/stores/ui.js');
const { createAppRouter } = await import('../src/router.js');
const { passwordStrength, posterGradient } = await import('../src/utils/movie.js');
const AuthView = (await import('../src/views/AuthView.vue')).default;
const MovieCard = (await import('../src/components/MovieCard.vue')).default;
const OnboardingView = (await import('../src/views/OnboardingView.vue')).default;

const movie = { id: 1, title: 'Toy Story', year: 1995, genres: ['Animation'], rating: 3.9, match: 92, reason: { text: 'Because you liked Up' } };
const stubs = { RouterLink: { template: '<a><slot /></a>' } };

let pinia;
beforeEach(() => {
  vi.resetAllMocks();
  Auth.me.mockRejectedValue(new ApiError(401, "signed out"));
  Auth.config.mockResolvedValue(cfg);
  firebaseAuth.mockResolvedValue({ auth: fbAuth, fb, cfg });
  fb.signOut.mockResolvedValue();
  pinia = createPinia();
  setActivePinia(pinia);
});

describe('utils', () => {
  it('rates password strength', () => {
    expect(passwordStrength('abc').level).toBe(0);
    expect(passwordStrength('abcdefg1').level).toBe(2);
    expect(passwordStrength('Abcdefgh12!x').label).toBe('Strong');
  });
  it('poster gradients are deterministic per movie', () => {
    expect(posterGradient(42)).toBe(posterGradient(42));
    expect(posterGradient(42)).not.toBe(posterGradient(43));
  });
});

describe('router guards', () => {
  async function go(path, user) {
    Auth.me.mockImplementation(() => (user ? Promise.resolve({ user }) : Promise.reject(new ApiError(401, 'no'))));
    const router = createAppRouter(createMemoryHistory());
    await router.push(path);
    return router.currentRoute.value;
  }
  it('sends guests to sign-in and remembers where they were going', async () => {
    const r = await go('/library');
    expect(r.name).toBe('signin');
    expect(r.query.next).toBe('/library');
  });
  it('forces the quiz before the app for new users', async () => {
    expect((await go('/home', { id: 'u', name: 'A', onboarded: false })).name).toBe('onboarding');
  });
  it('skips landing/sign-in for signed-in users', async () => {
    expect((await go('/signin', { id: 'u', name: 'A', onboarded: true })).name).toBe('home');
  });
  it('search results are open to guests and signed-in users', async () => {
    expect((await go('/search?q=matrix')).name).toBe('search');
    expect((await go('/search?q=matrix', { id: 'u', name: 'A', onboarded: true })).name).toBe('search');
  });
  it('the privacy policy is reachable by everyone (guests, new and existing users)', async () => {
    expect((await go('/privacy')).name).toBe('privacy');
    expect((await go('/privacy', { id: 'u', name: 'A', onboarded: false })).name).toBe('privacy');
    expect((await go('/privacy', { id: 'u', name: 'A', onboarded: true })).name).toBe('privacy');
  });
});

describe('AuthView (Google-only sign-in)', () => {
  // Wait for the router's initial navigation (and its 'who is signed in?' check) before mounting.
  const mountAuth = async (mode, query = {}) => {
    const router = createAppRouter(createMemoryHistory());
    await router.push({ path: mode === 'signup' ? '/signup' : '/signin', query });
    return { router, wrapper: mount(AuthView, { props: { mode }, global: { plugins: [pinia, router], stubs } }) };
  };
  const onboardedUser = { id: 'u', name: 'Ada', onboarded: true };

  it('shows only Google sign-in: no email or password fields', async () => {
    for (const mode of ['signin', 'signup']) {
      const { wrapper } = await mountAuth(mode);
      expect(wrapper.find('input[type=email]').exists()).toBe(false);
      expect(wrapper.find('input[type=password]').exists()).toBe(false);
      expect(wrapper.text()).not.toMatch(/Forgot password/i);
      expect(wrapper.find('.google-btn').text()).toBe(mode === 'signup' ? 'Sign up with Google' : 'Sign in with Google');
    }
  });

  it('signs in with the Google popup, swaps the ID token for a session, and forgets the SDK state', async () => {
    fb.signInWithPopup.mockResolvedValue({ user: fbUser });
    Auth.session.mockResolvedValue({ user: onboardedUser });
    const { wrapper, router } = await mountAuth('signin');
    const replace = vi.spyOn(router, 'replace').mockResolvedValue();
    await wrapper.find('.google-btn').trigger('click');
    await flushPromises();
    expect(fb.signInWithPopup).toHaveBeenCalledWith(fbAuth, expect.any(fb.GoogleAuthProvider));
    expect(Auth.session).toHaveBeenCalledWith('id-token', false);
    expect(fb.signOut).toHaveBeenCalled(); // the HttpOnly cookie is the only credential kept
    expect(replace).toHaveBeenCalledWith('/home');
  });

  it('sends "Remember me" with the session exchange', async () => {
    fb.signInWithPopup.mockResolvedValue({ user: fbUser });
    Auth.session.mockResolvedValue({ user: onboardedUser });
    const { wrapper, router } = await mountAuth('signin');
    vi.spyOn(router, 'replace').mockResolvedValue();
    await wrapper.find('input[type=checkbox]').setValue(true);
    await wrapper.find('.google-btn').trigger('click');
    await flushPromises();
    expect(Auth.session).toHaveBeenCalledWith('id-token', true);
  });

  it('sends brand-new accounts to the quiz', async () => {
    fb.signInWithPopup.mockResolvedValue({ user: fbUser });
    Auth.session.mockResolvedValue({ user: { ...onboardedUser, onboarded: false } });
    const { wrapper, router } = await mountAuth('signup');
    const replace = vi.spyOn(router, 'replace').mockResolvedValue();
    await wrapper.find('.google-btn').trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenCalledWith('/welcome');
  });

  it.each([
    ['auth/popup-closed-by-user', 'Google sign-in was cancelled.'],
    ['auth/popup-blocked', /blocked the Google sign-in window/],
    ['auth/unauthorized-domain', /isn’t authorised for sign-in/],
  ])('explains %s in plain English', async (code, message) => {
    fb.signInWithPopup.mockRejectedValue(authError(code));
    const { wrapper } = await mountAuth('signin');
    await wrapper.find('.google-btn').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').text()).toMatch(message);
    expect(Auth.session).not.toHaveBeenCalled();
  });

  it('disables the button while the Google window is open', async () => {
    let finish;
    fb.signInWithPopup.mockReturnValue(new Promise((r) => { finish = r; }));
    const { wrapper } = await mountAuth('signin');
    await wrapper.find('.google-btn').trigger('click');
    await flushPromises();
    expect(wrapper.find('.google-btn').attributes('disabled')).toBeDefined();
    expect(wrapper.find('.google-btn').text()).toBe('Waiting for Google…');
    finish({ user: fbUser });
  });
});

describe('MovieModal trailers', () => {
  const MovieModal = () => import('../src/components/MovieModal.vue').then((m) => m.default);
  async function openWith(details) {
    Movies.details.mockResolvedValue({ movie, similar: [], interaction: { reaction: null, watched: false, inWatchlist: false }, ...details });
    const w = mount(await MovieModal(), { global: { plugins: [pinia], stubs }, attachTo: document.body });
    useUi().openMovie(movie.id);
    await flushPromises();
    return w;
  }

  it('loads nothing from YouTube until Play is pressed, then plays in the privacy-enhanced player', async () => {
    const w = await openWith({ trailer: { key: 'abcdefghijk', name: 'Official Trailer' } });
    expect(w.find('iframe').exists()).toBe(false);
    await w.find('.play-badge').trigger('click');
    const iframe = w.find('iframe');
    expect(iframe.attributes('src')).toBe('https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1&rel=0&playsinline=1');
    expect(iframe.attributes('referrerpolicy')).toBe('strict-origin-when-cross-origin'); // YouTube refuses to play without a referrer
    expect(iframe.attributes('title')).toBe('Toy Story: Official Trailer');
    expect(w.find('.close').exists()).toBe(false); // the window's ✕ would cover YouTube's controls
    await w.find('.stop').trigger('click');
    expect(w.find('iframe').exists()).toBe(false);
    expect(w.find('.close').exists()).toBe(true);
    w.unmount();
  });

  it('"Play trailer" from another page opens the window with the trailer already playing', async () => {
    Movies.details.mockResolvedValue({ movie, similar: [], interaction: {}, trailer: { key: 'abcdefghijk', name: 'Trailer' } });
    const w = mount(await MovieModal(), { global: { plugins: [pinia], stubs }, attachTo: document.body });
    useUi().openMovie(movie.id, { playTrailer: true });
    await flushPromises();
    expect(w.find('iframe').attributes('src')).toContain('youtube-nocookie.com/embed/abcdefghijk');
    expect(useUi().modalAutoplay).toBe(false); // one-shot: the next film opens normally
    w.unmount();
  });

  it('watchlist and "Mark watched" buttons are white until selected, then red', async () => {
    const w = await openWith({ trailer: null });
    const btn = (re) => w.findAll('.actions .btn').find((b) => re.test(b.text()));
    expect(btn(/watchlist/i).classes()).not.toContain('btn-primary');
    expect(btn(/watched/i).classes()).not.toContain('btn-primary');
    useUi().remember(movie.id, { inWatchlist: true, watched: true });
    await flushPromises();
    expect(btn(/watchlist/i).classes()).toContain('btn-primary');
    expect(btn(/watched/i).classes()).toContain('btn-primary');
    w.unmount();
  });

  it('"Where to watch" lists streaming, rent and buy options with the JustWatch credit', async () => {
    Movies.providers.mockResolvedValue({
      providers: {
        region: 'CA', regions: ['CA', 'US'], link: 'https://www.themoviedb.org/movie/862/watch?locale=CA',
        stream: [{ id: 337, name: 'Disney Plus', logo: 'https://image.tmdb.org/t/p/w92/a.png' }], free: [], ads: [],
        rent: [{ id: 2, name: 'Apple TV Store', logo: null }], buy: [],
      },
    });
    const w = await openWith({ trailer: null });
    expect(Movies.providers).not.toHaveBeenCalled(); // nothing fetched until asked
    await w.findAll('.actions .btn').find((b) => /where to watch/i.test(b.text())).trigger('click');
    await flushPromises();
    const text = w.find('.where').text();
    expect(text).toContain('Disney Plus');
    expect(text).toContain('Apple TV Store');
    expect(text).not.toContain('Buy'); // empty groups are hidden
    expect(text).toContain('JustWatch'); // attribution required by TMDB
    // Logos are links: Apple TV → its search for the title; Disney+ → the TMDB page (no reliable search URL).
    const hrefs = w.findAll('a.provider').map((a) => a.attributes('href'));
    expect(hrefs).toContain('https://tv.apple.com/search?term=Toy%20Story');
    expect(hrefs).toContain('https://www.themoviedb.org/movie/862/watch?locale=CA');
    expect(w.findAll('a.provider').every((a) => a.attributes('rel') === 'noopener noreferrer' && a.attributes('target') === '_blank')).toBe(true);
    w.unmount();
  });

  it('watchLink: Amazon channels open Prime Video; unknown services fall back to TMDB', async () => {
    const { watchLink } = await import('../src/utils/watchLinks.js');
    expect(watchLink('Paramount+ Amazon Channel', 'Inception', null).href).toBe('https://www.primevideo.com/search?phrase=Inception');
    expect(watchLink('Netflix', 'Amélie & Co', null).href).toBe('https://www.netflix.com/search?q=Am%C3%A9lie%20%26%20Co');
    expect(watchLink('CosmoGo', 'Inception', 'https://www.themoviedb.org/x')).toEqual({ href: 'https://www.themoviedb.org/x', viaSearch: false });
    expect(watchLink('CosmoGo', 'Inception', null)).toBeNull();
  });

  it('shows no trailer controls when the film has no trailer', async () => {
    const w = await openWith({ trailer: null });
    expect(w.find('.play-badge').exists()).toBe(false);
    expect(w.text()).not.toContain('Play trailer');
    w.unmount();
  });
});

describe('MovieCard', () => {
  const mountCard = () => mount(MovieCard, { props: { movie }, global: { plugins: [pinia] } });
  const signIn = () => { useAuth().user = { id: 'u', name: 'Ada', onboarded: true }; };

  it('renders title, match and the reason', () => {
    const w = mountCard();
    expect(w.text()).toContain('Toy Story');
    expect(w.text()).toContain('92%');
    expect(w.text()).toContain('Because you liked Up');
  });

  it('adds to watchlist optimistically', async () => {
    signIn();
    let resolve;
    Movies.interact.mockReturnValue(new Promise((r) => (resolve = r)));
    const w = mountCard();
    await w.find('[aria-label="Add to watchlist"]').trigger('click');
    expect(useUi().stateOf(1).inWatchlist).toBe(true); // before the server answers
    resolve({ interaction: { inWatchlist: true, reaction: null, watched: false } });
    await flushPromises();
    expect(w.find('[aria-label="Remove from watchlist"]').exists()).toBe(true);
  });

  it('rolls back and shows a toast when the server fails', async () => {
    signIn();
    Movies.interact.mockRejectedValue(new ApiError(500, 'Something went wrong'));
    const w = mountCard();
    await w.find('[aria-label="I like this"]').trigger('click');
    await flushPromises();
    const ui = useUi();
    expect(ui.stateOf(1).reaction).toBe(null);
    expect(ui.toasts[0]).toMatchObject({ type: 'error', text: 'Something went wrong' });
  });

  it('opens the details modal', async () => {
    const w = mountCard();
    await w.find('.poster-btn').trigger('click');
    expect(useUi().modalMovieId).toBe(1);
  });
});

describe('guests (browsing the landing page without an account)', () => {
  const mountCard = () => mount(MovieCard, { props: { movie }, global: { plugins: [pinia] } });
  beforeEach(() => sessionStorage.clear());

  it.each([
    ['Add to watchlist', 'watchlist', { inWatchlist: true }],
    ['I like this', 'like', { reaction: 'like' }],
    ['Not for me', 'dislike', { reaction: 'dislike' }],
  ])('pressing "%s" asks them to sign up (with a reason) and remembers the action', async (label, intent, patch) => {
    const w = mountCard();
    await w.find(`[aria-label="${label}"]`).trigger('click');
    const ui = useUi();
    expect(Movies.interact).not.toHaveBeenCalled(); // nothing is sent without an account
    expect(ui.signInPrompt).toEqual({ title: 'Toy Story', intent });
    expect(JSON.parse(sessionStorage.getItem('mm_pending_action'))).toMatchObject({ movieId: 1, title: 'Toy Story', patch });
  });

  it('after signing in, the remembered action is applied once, with a confirmation', async () => {
    Movies.interact.mockResolvedValue({ interaction: { inWatchlist: true, reaction: null, watched: false } });
    const w = mountCard();
    await w.find('[aria-label="Add to watchlist"]').trigger('click');
    useAuth().user = { id: 'u', name: 'Ada', onboarded: false };
    const ui = useUi();
    await ui.applyPendingAction();
    expect(Movies.interact).toHaveBeenCalledWith(1, { inWatchlist: true });
    expect(ui.toasts.at(-1)).toMatchObject({ type: 'success', text: 'Added “Toy Story” to your watchlist' });
    await ui.applyPendingAction(); // second call: nothing left to apply
    expect(Movies.interact).toHaveBeenCalledTimes(1);
  });

  it('the search box suggests popular films to guests (no personal picks)', async () => {
    Movies.browse.mockResolvedValue({ sections: [{ id: 'popular', title: 'Popular right now', items: [{ ...movie, match: undefined, reason: undefined }] }] });
    const HeaderSearch = (await import('../src/components/HeaderSearch.vue')).default;
    const router = createAppRouter(createMemoryHistory());
    await router.push('/');
    const w = mount(HeaderSearch, { global: { plugins: [pinia, router] }, attachTo: document.body });
    await w.find('input').trigger('focus');
    await flushPromises();
    expect(w.find('.suggest-head').text()).toBe('Popular right now');
    expect(w.text()).toContain('Toy Story');
    expect(Movies.recommendations).not.toHaveBeenCalled(); // personal picks need an account
    w.unmount();
  });

  it('the sign-up page explains why it appeared', async () => {
    const router = createAppRouter(createMemoryHistory());
    await router.push({ name: 'signup', query: { film: 'Toy Story', intent: 'like' } });
    const w = mount(AuthView, { props: { mode: 'signup' }, global: { plugins: [pinia, router], stubs } });
    expect(w.find('.alert.info').text()).toContain('Create a free account to like “Toy Story”');
  });
});

describe('OnboardingView quiz', () => {
  it('requires a genre, then 3 favourite movies, then saves', async () => {
    Movies.options.mockResolvedValue({ genres: ['Comedy', 'Drama', 'Horror'], moods: ['funny'], eras: ['recent'], discovery: ['balanced'], audience: ['solo'] });
    Movies.seeds.mockResolvedValue({ movies: [1, 2, 3, 4].map((id) => ({ ...movie, id, title: `M${id}` })) });
    Movies.savePreferences.mockResolvedValue({ user: { id: 'u', name: 'Ada', onboarded: true } });
    Object.assign(useAuth(), { user: { id: 'u', name: 'Ada Lovelace', onboarded: false, preferences: {} }, ready: true });
    const router = createAppRouter(createMemoryHistory());
    vi.spyOn(router, 'replace').mockResolvedValue();
    const w = mount(OnboardingView, { global: { plugins: [pinia, router], stubs } });
    await flushPromises();

    const continueBtn = () => w.find('.nav-bar .btn-primary');
    expect(w.text()).toContain('Hi Ada');
    expect(continueBtn().attributes('disabled')).toBeDefined();

    await w.findAll('.chip').find((c) => c.text().includes('Comedy')).trigger('click');
    expect(continueBtn().attributes('disabled')).toBeUndefined();
    await continueBtn().trigger('click'); // → avoid step
    expect(continueBtn().text()).toContain('Skip');
    await continueBtn().trigger('click'); // → favourites
    await flushPromises();
    expect(Movies.seeds).toHaveBeenCalledWith(['Comedy'], { limit: 60, offset: 0 });

    const seeds = w.findAll('.seed');
    await seeds[0].trigger('click');
    await seeds[1].trigger('click');
    expect(continueBtn().attributes('disabled')).toBeDefined();
    expect(w.text()).toContain('Pick 1 more');
    await seeds[2].trigger('click');
    expect(continueBtn().attributes('disabled')).toBeUndefined();

    await continueBtn().trigger('click'); // moods
    await continueBtn().trigger('click'); // eras
    await continueBtn().trigger('click'); // style
    expect(continueBtn().text()).toContain('Show my movies');
    await continueBtn().trigger('click'); // building → save
    await flushPromises();
    expect(Movies.savePreferences).toHaveBeenCalledWith(expect.objectContaining({ genres: ['Comedy'], favoriteMovies: [1, 2, 3], discovery: 'balanced' }));
  });
});

describe('api() session handling', () => {
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('a 401 on a private call ends the session once, with no retries', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    const fetchMock = vi.fn().mockResolvedValue(json(401, { error: 'Your session expired', code: 'SESSION_EXPIRED' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api('/library')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    setUnauthorizedHandler(() => {});
  });

  it('expected 401s (checking who is signed in) don’t trigger the sign-out handler', async () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(401, { error: 'Please sign in' })));
    await expect(api('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(handler).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    setUnauthorizedHandler(() => {});
  });
});
