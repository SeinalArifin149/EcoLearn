# EcoLearn backend

## Run

Create `backend/.env` from `.env.example`, set the PostgreSQL connection and a
random `JWT_SECRET` of at least 32 bytes, then run:

```sh
npm start
```

When the frontend is served over HTTPS during LAN development, set
`COOKIE_SECURE=true` in `backend/.env` and restart the API so session cookies
are marked `Secure`.

The `start` script runs `app.js`, which creates the users table if needed and
starts the API. It supports the existing `users` columns `nama` and `password`;
database role `siswa` is returned by the API as `user`. It can also be started
from the repository root with `node backend/app.js`. For development, use
`npm run dev`.

The optional `INITIAL_ADMIN_*` and `INITIAL_USER_*` variables create the first
accounts when they do not already exist. Use unique passwords of at least 12
characters. Account roles are assigned by the backend/database; the login
request cannot choose a role.

Set `VITE_API_URL=http://localhost:5000` in the frontend environment when the
API uses a different address. In development, Vite proxies `/api` requests to
`http://localhost:5000` by default. The API allows credentials only from
`FRONTEND_URL` (comma-separated origins are supported).

## Deploy to Vercel

Deploy this repository as two Vercel projects:

1. Create a project with **Root Directory** set to `backend` and **Framework
   Preset** set to Express. The exported Express app in `app.js` serves the
   API routes through one Vercel Function.
2. Add these backend environment variables in Vercel:
   - `DATABASE_URL`: the online PostgreSQL connection string.
   - `JWT_SECRET`: a random secret of at least 32 bytes.
   - `FRONTEND_URL`: the frontend's production origin, without a trailing slash.
     Multiple allowed origins can be comma-separated.
   - `DATABASE_SSL=true` if required by the database provider.
3. Deploy the backend and copy its public origin, for example
   `https://ecolearn-api.vercel.app`.
4. Create another Vercel project from the same repository with **Root
   Directory** set to `frontend` and the Vite preset. Add
   `VITE_API_URL` with the backend origin only (no `/api` suffix), then deploy.
5. Copy the frontend's production origin into the backend's `FRONTEND_URL` and
   redeploy the backend if needed.

Vercel sets `NODE_ENV=production`, so the session cookie is secure and supports
the frontend and API being on separate Vercel origins. The first API request
initializes missing tables and optionally creates accounts from
`INITIAL_ADMIN_*` / `INITIAL_USER_*`. Do not put database credentials or
`JWT_SECRET` in frontend variables; only `VITE_API_URL` belongs in the
frontend.

## Authentication

- `POST /api/auth/register` with `{ "name", "username", "email", "password", "role": "user" }`
- `POST /api/auth/login` with `{ "identifier": "email-or-username", "password": "..." }`
- `GET /api/auth/me` to restore the current session
- `POST /api/auth/logout` to clear the session cookie
- `GET /api/health/database` to check the database connection

Successful login returns `{ "user": { "id", "name", "username", "email", "role" } }`
and sets a one-hour, `HttpOnly`, `SameSite=Strict` session cookie. Passwords are
stored as bcrypt hashes. SQL values use PostgreSQL bind parameters; never build
SQL statements by concatenating user input. Do not expose `JWT_SECRET`, database
credentials, or initial passwords to the frontend.

Public registration only creates `user` accounts. The `admin` role is rejected
by the registration API and must be provisioned through the initial account
configuration.

## Materi

On startup, the API creates the `materi` and `subbab_materi` tables if they do
not already exist. It does not insert or seed lesson content automatically.

- `GET /api/materi` and `GET /api/materi/:id` return active materi to signed-in users.
- `GET /api/admin/materi` lists all materi and subbab for admins.
- `POST /api/admin/materi` creates materi and its subbab.
- `PUT /api/admin/materi/:id` updates materi and its subbab.
- `DELETE /api/admin/materi/:id` deletes materi and cascades to its subbab.
- `PUT /api/admin/materi/reset` replaces the database contents with the built-in
  curriculum when an admin explicitly chooses “Reset Default”.

Materi management routes require the admin session. Subbab content fields are
preserved when an admin edits the materi form; that form currently edits subbab
titles and ordering only.
