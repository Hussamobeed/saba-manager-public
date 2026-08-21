/* SABA Manager cloud adapter. The original UI remains framework-free. */
(() => {
  const config = window.SABA_SUPABASE_CONFIG || {};
  const cloud = {
    configured: false,
    configurationError: '',
    client: null,
    ready: null,
    functionUrl(path) {
      const suffix = String(path || '').replace(/^\/api\/?/, '').replace(/^\/+/, '');
      return `${String(config.url || '').replace(/\/$/, '')}/functions/v1/api${suffix ? `/${suffix}` : ''}`;
    },
    routerSessionToken() { return window.localStorage.getItem('saba.routerSessionToken') || ''; },
    setRouterSessionToken(token) {
      if (token) window.localStorage.setItem('saba.routerSessionToken', token);
      else window.localStorage.removeItem('saba.routerSessionToken');
    },
    async headers(base = {}) {
      const { data } = await cloud.client.auth.getSession();
      const token = data.session?.access_token || '';
      const routerSession = cloud.routerSessionToken();
      return {
        apikey: config.publishableKey,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(routerSession ? { 'X-Saba-Router-Session': routerSession } : {}),
        ...base,
      };
    },
    async currentUser() {
      const { data } = await cloud.client.auth.getUser();
      return data.user || null;
    },
    async signIn(email, password) {
      const { data, error } = await cloud.client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data.user;
    },
    async signUp(email, password) {
      const { data, error } = await cloud.client.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: `${window.location.origin}/` },
      });
      if (error) throw error;
      // Supabase intentionally returns an obfuscated user for a confirmed existing email.
      // Treat it as a generic failure in the UI so account existence is never disclosed.
      const existingOrObfuscated = Array.isArray(data.user?.identities) && data.user.identities.length === 0;
      return { user: data.user, requiresEmailConfirmation: !data.session, existingOrObfuscated };
    },
    async signOut() {
      cloud.setRouterSessionToken('');
      const { error } = await cloud.client.auth.signOut();
      if (error) throw error;
    },
  };
  window.sabaCloud = cloud;

  cloud.ready = (async () => {
    if (!config.url || config.url.includes('YOUR_PROJECT_REF') || !config.publishableKey || config.publishableKey.includes('YOUR_SUPABASE')) {
      cloud.configurationError = 'Supabase cloud configuration is not set yet.';
      return;
    }
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    cloud.client = createClient(config.url, config.publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    cloud.configured = true;
  })();
})();
