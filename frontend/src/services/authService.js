import { storageService } from './storageService';

const AUTH_KEY = 'ecolearn_auth_user';
const API_URL = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? '' : 'http://localhost:5000')
).replace(/\/$/, '');

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      ...options,
    });
  } catch (cause) {
    const error = new Error(
      'Tidak dapat terhubung ke backend EcoLearn. Pastikan backend berjalan di port 5000 atau atur VITE_API_URL.',
    );
    error.cause = cause;
    throw error;
  }

  if (response.status === 204) {
    return null;
  }

  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.message || 'Permintaan autentikasi gagal.');
    error.status = response.status;
    throw error;
  }

  return body;
}

function saveUser(user) {
  storageService.set(AUTH_KEY, user);
  return user;
}

export const authService = {
  async register({ name, username, email, password, role }) {
    const response = await request('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, username, email, password, role }),
    });

    return saveUser(response.user);
  },

  async login(identifier, password) {
    const response = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    });

    return saveUser(response.user);
  },

  async getCurrentUser() {
    try {
      const response = await request('/api/auth/me');
      return saveUser(response.user);
    } catch (error) {
      if (error.status === 401) {
        storageService.remove(AUTH_KEY);
        return null;
      }

      throw error;
    }
  },

  async logout() {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } finally {
      storageService.remove(AUTH_KEY);
    }
  },
};
