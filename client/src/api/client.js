import axios from 'axios';
import { ref } from 'vue';

const api = axios.create({ baseURL: '/api' });

export const sessionExpired = ref(false);

// Requests that failed with 401 wait here until the user signs in again
// (via SessionExpiredModal) and are then replayed, so in-flight work is not lost.
let reauthWaiters = [];

export function resolveSessionRenewed() {
  sessionExpired.value = false;
  const waiters = reauthWaiters;
  reauthWaiters = [];
  waiters.forEach(({ resolve }) => resolve());
}

export function rejectSessionRenewal(reason = new Error('Session ended')) {
  sessionExpired.value = false;
  const waiters = reauthWaiters;
  reauthWaiters = [];
  waiters.forEach(({ reject }) => reject(reason));
}

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  // Remember which token this attempt used, to tell a stale-token 401 apart
  // from the current session having expired.
  config._sentToken = token;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const config = error.config;
    if (
      error.response?.status === 401 &&
      config &&
      !config.url?.startsWith('/auth/')
    ) {
      const currentToken = localStorage.getItem('token');

      // Logged out: nothing to renew.
      if (!currentToken) return Promise.reject(error);

      // Sent with an older token and the session has been renewed since
      // (e.g. the response arrived after re-login): retry right away.
      if (currentToken !== config._sentToken) return api.request(config);

      // The current token was rejected: ask the user to sign in, then replay.
      // This also covers a replayed request failing again, since each cycle
      // needs a fresh sign-in there is no automatic retry loop.
      sessionExpired.value = true;
      return new Promise((resolve, reject) => {
        reauthWaiters.push({ resolve, reject: () => reject(error) });
      }).then(() => api.request(config));
    }
    return Promise.reject(error);
  }
);

export default api;
