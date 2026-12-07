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
