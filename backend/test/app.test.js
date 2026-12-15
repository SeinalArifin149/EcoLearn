const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const bcrypt = require("bcrypt");
const { createApp, initializeDatabase } = require("../app");

const jwtSecret = "test-secret-that-is-long-enough-to-pass-validation";
const password = "correct-horse-battery-staple";
let server;
let baseUrl;
let accounts;
let lastQuery;

before(async () => {
  const passwordHash = await bcrypt.hash(password, 4);
  accounts = [
    {
      id: 1,
      nama: "EcoLearn Admin",
      username: "admin",
      email: "admin@example.com",
      password: passwordHash,
      role: "admin",
    },
    {
      id: 2,
      nama: "EcoLearn User",
      username: "learner",
      email: "learner@example.com",
      password: passwordHash,
      role: "siswa",
    },
  ];

  const database = {
    async query(sql, params) {
      lastQuery = { sql, params };

      if (sql.includes("INSERT INTO users")) {
        const [name, username, email, passwordHash, role] = params;
        if (
          accounts.some(
            (row) =>
              row.email.toLowerCase() === email.toLowerCase() ||
              row.username.toLowerCase() === username.toLowerCase(),
          )
        ) {
          const error = new Error("Unique constraint violation");
          error.code = "23505";
          throw error;
        }

        const account = {
          id: 3,
          nama: name,
          username,
          email,
          password: passwordHash,
          role,
        };
        accounts.push(account);
        return { rows: [account] };
      }

      if (sql.includes("lower(email)")) {
        const account = accounts.find(
          (row) =>
            row.email.toLowerCase() === params[0] ||
            row.username.toLowerCase() === params[0],
        );
        return {
          rows: account
            ? [
                {
                  ...account,
                  name: account.nama,
                  password_hash: account.password,
                },
              ]
            : [],
        };
      }

      if (sql.includes("WHERE id = $1")) {
        const account = accounts.find((row) => String(row.id) === params[0]);
        return { rows: account ? [account] : [] };
      }

      throw new Error("Unexpected test query");
    },
  };

  server = createApp({ database, jwtSecret }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test("database initialization uses the existing users table column names", async () => {
  const hadDatabaseUrl = Object.hasOwn(process.env, "DATABASE_URL");
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const queries = [];
  process.env.DATABASE_URL ||= "postgres://localhost/ecolearn_test";

  try {
    await initializeDatabase({
      async query(sql) {
        queries.push(sql);
        return { rows: [] };
      },
    });
  } finally {
    if (hadDatabaseUrl) {
      process.env.DATABASE_URL = originalDatabaseUrl;
    } else {
      delete process.env.DATABASE_URL;
    }
  }

  assert.match(queries[0], /id BIGINT GENERATED ALWAYS AS IDENTITY/i);
  assert.match(queries[0], /nama TEXT NOT NULL/i);
  assert.match(queries[0], /password TEXT NOT NULL/i);
});

test("registration creates a user account and starts a session", async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "New Learner",
      username: "newlearner",
      email: "newlearner@example.com",
      password: "safe-password",
      role: "user",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(body.user.role, "user");
  assert.equal(body.user.password_hash, undefined);
  assert.match(lastQuery.sql, /INSERT INTO users \(nama, username, email, password, role\)/);
  assert.equal(lastQuery.params[4], "siswa");
  assert.match(response.headers.get("set-cookie"), /HttpOnly/i);
});

test("public registration cannot create admin accounts without a username", async () => {
  const accountCount = accounts.length;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Untrusted Admin",
      email: "newadmin@example.com",
      password: "safe-password",
      role: "admin",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 403);
  assert.match(body.message, /admin/i);
  assert.equal(accounts.length, accountCount);
});

test("user registration requires a username", async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Learner Without Username",
      email: "learner-without-username@example.com",
      password: "safe-password",
      role: "user",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.message, /nama pengguna/i);
});

test("login returns the database role and an HttpOnly session cookie", async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: "admin", password }),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.user.role, "admin");
  assert.equal(body.user.password_hash, undefined);
  const sessionCookie = response.headers.get("set-cookie");
  assert.match(sessionCookie, /HttpOnly/i);
  if (process.env.NODE_ENV === "production") {
    assert.match(sessionCookie, /Secure/i);
    assert.match(sessionCookie, /SameSite=None/i);
  } else {
    assert.match(sessionCookie, /SameSite=Strict/i);
  }
  assert.equal(response.headers.get("x-powered-by"), null);
});

test("login treats SQL-looking identifiers as data and rejects them", async () => {
  const identifier = "' OR '1'='1";
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });

  assert.equal(response.status, 401);
  assert.match(lastQuery.sql, /lower\(email\) = \$1 OR lower\(username\) = \$1/);
  assert.deepEqual(lastQuery.params, [identifier.toLowerCase()]);
});

test("session restoration returns the persisted user role", async () => {
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ identifier: "learner", password }),
  });
  const cookie = loginResponse.headers.get("set-cookie").split(";")[0];
  const response = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { cookie },
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.user.role, "user");
});

test("session restoration rejects requests without a valid cookie", async () => {
  const response = await fetch(`${baseUrl}/api/auth/me`);

  assert.equal(response.status, 401);
});
