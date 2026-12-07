require("dotenv").config();

const bcrypt = require("bcrypt");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const db = require("./config/database");

const SESSION_COOKIE = "ecolearn_session";
const SESSION_DURATION_SECONDS = 60 * 60;
const BCRYPT_ROUNDS = 12;

function getPublicUser(row) {
  return {
    id: row.id,
    name: row.name ?? row.nama,
    username: row.username,
    email: row.email,
    role: row.role === "siswa" ? "user" : row.role,
  };
}
const net = require("node:net");

net.setDefaultAutoSelectFamily(false);

function createApp({
  database = db,
  jwtSecret = process.env.JWT_SECRET,
  frontendOrigins = (process.env.FRONTEND_URL || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
} = {}) {
  const app = express();
  const secureCookie =
    process.env.NODE_ENV === "production" || process.env.COOKIE_SECURE === "true";
  const cookieOptions = {
    httpOnly: true,
    secure: secureCookie,
    sameSite: "strict",
    maxAge: SESSION_DURATION_SECONDS * 1000,
    path: "/",
  };
  const clearCookieOptions = {
    httpOnly: cookieOptions.httpOnly,
    secure: cookieOptions.secure,
    sameSite: cookieOptions.sameSite,
    path: cookieOptions.path,
  };

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      credentials: true,
      origin(origin, callback) {
        if (!origin || frontendOrigins.includes(origin)) {
          callback(null, true);
          return;
        }

        callback(new Error("Origin not allowed"));
      },
    }),
  );
  app.use(express.json({ limit: "10kb" }));
  app.use(cookieParser());

  app.get("/", (_req, res) => {
    res.json({ message: "EcoLearn API berjalan!" });
  });

  app.get("/api/health/database", async (_req, res) => {
    await database.query("SELECT NOW()");
    res.json({ status: "success", message: "Database terhubung." });
  });

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Terlalu banyak percobaan login. Coba lagi nanti." },
  });

  const registerLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Terlalu banyak percobaan registrasi. Coba lagi nanti." },
  });

  app.post("/api/auth/register", registerLimiter, async (req, res) => {
    const { name, username, email, password, role } = req.body ?? {};

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !name.trim() ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      email.trim().length > 254 ||
      password.length < 6 ||
      Buffer.byteLength(password, "utf8") > 72 ||
      !["admin", "user"].includes(role)
    ) {
      res.status(400).json({ message: "Data registrasi tidak valid." });
      return;
    }

    if (role === "admin") {
      res.status(403).json({
        message: "Registrasi admin tidak tersedia. Akun admin harus dibuat melalui konfigurasi awal.",
      });
      return;
    }

    if (!jwtSecret) {
      throw new Error("JWT_SECRET belum dikonfigurasi.");
    }

    if (
      typeof username !== "string" ||
      !/^[a-zA-Z0-9._-]{3,32}$/.test(username.trim())
    ) {
      res.status(400).json({ message: "Nama pengguna tidak valid." });
      return;
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    let account;
    try {
      const result = await database.query(
        `INSERT INTO users (nama, username, email, password, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, nama AS name, username, email, role`,
        [
          name.trim(),
          username.trim(),
          email.trim().toLowerCase(),
          passwordHash,
          "siswa",
        ],
      );
      account = result.rows[0];
    } catch (error) {
      if (error.code === "23505") {
        res.status(409).json({ message: "Email atau nama pengguna sudah digunakan." });
        return;
      }

      throw error;
    }

    if (!account) {
      throw new Error("Registrasi tidak menghasilkan data akun.");
    }

    const user = getPublicUser(account);
    const token = jwt.sign(
      { role: user.role },
      jwtSecret,
      {
        algorithm: "HS256",
        subject: String(user.id),
        expiresIn: SESSION_DURATION_SECONDS,
      },
    );

    res.cookie(SESSION_COOKIE, token, cookieOptions);
    res.status(201).json({ user });
  });

  app.post("/api/auth/login", loginLimiter, async (req, res) => {
    const { identifier, password } = req.body ?? {};

    if (
      typeof identifier !== "string" ||
      typeof password !== "string" ||
      !identifier.trim() ||
      !password ||
      identifier.trim().length > 254 ||
      Buffer.byteLength(password, "utf8") > 72
    ) {
      res.status(400).json({ message: "Email/username atau kata sandi tidak valid." });
      return;
    }

    if (!jwtSecret) {
      throw new Error("JWT_SECRET belum dikonfigurasi.");
    }

    const normalizedIdentifier = identifier.trim().toLowerCase();
    const result = await database.query(
      `SELECT id, nama AS name, username, email, password AS password_hash, role
       FROM users
       WHERE lower(email) = $1 OR lower(username) = $1
       LIMIT 1`,
      [normalizedIdentifier],
    );
    const account = result.rows[0];
    const passwordMatches =
      account && (await bcrypt.compare(password, account.password_hash));

    if (!passwordMatches) {
      res.status(401).json({ message: "Email/username atau kata sandi salah." });
      return;
    }

    const user = getPublicUser(account);
    if (!["admin", "user"].includes(user.role)) {
      res.status(403).json({ message: "Role akun tidak diizinkan." });
      return;
    }

    const token = jwt.sign(
      { role: user.role },
      jwtSecret,
      {
        algorithm: "HS256",
        subject: String(user.id),
        expiresIn: SESSION_DURATION_SECONDS,
      },
    );

    res.cookie(SESSION_COOKIE, token, cookieOptions);
    res.json({ user });
  });

  app.get("/api/auth/me", async (req, res) => {
    if (!jwtSecret) {
      throw new Error("JWT_SECRET belum dikonfigurasi.");
    }

    let claims;
    try {
      claims = jwt.verify(req.cookies[SESSION_COOKIE], jwtSecret, {
        algorithms: ["HS256"],
      });
    } catch {
      res.clearCookie(SESSION_COOKIE, clearCookieOptions);
      res.status(401).json({ message: "Sesi tidak valid atau sudah berakhir." });
      return;
    }

    const result = await database.query(
      `SELECT id, nama AS name, username, email, role
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [claims.sub],
    );
    const account = result.rows[0];
    const user = account && getPublicUser(account);

    if (!user || !["admin", "user"].includes(user.role)) {
      res.clearCookie(SESSION_COOKIE, clearCookieOptions);
      res.status(401).json({ message: "Sesi tidak valid atau sudah berakhir." });
      return;
    }

    res.json({ user });
  });

  app.post("/api/auth/logout", (_req, res) => {
    res.clearCookie(SESSION_COOKIE, clearCookieOptions);
    res.status(204).end();
  });

  app.use((err, _req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    if (err.message === "Origin not allowed") {
      res.status(403).json({ message: "Origin tidak diizinkan." });
      return;
    }

    if (err.type === "entity.too.large") {
      res.status(413).json({ message: "Ukuran request terlalu besar." });
      return;
    }

    if (err instanceof SyntaxError && Object.hasOwn(err, "body")) {
      res.status(400).json({ message: "Format JSON tidak valid." });
      return;
    }

    console.error("Unhandled API error:", err.message);
    res.status(500).json({ message: "Terjadi kesalahan pada server." });
  });

  return app;
}

async function initializeDatabase(database = db) {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL belum dikonfigurasi.");
  }

  await database.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      nama TEXT NOT NULL,
      username TEXT NOT NULL,
      email TEXT NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'siswa' CHECK (role IN ('admin', 'siswa', 'user')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await database.query(
    "CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email))",
  );
  await database.query(
    "CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username))",
  );
}

async function seedInitialAccounts(database = db) {
  const accounts = [
    { role: "admin", prefix: "INITIAL_ADMIN" },
    { role: "user", prefix: "INITIAL_USER" },
  ];

  for (const { role, prefix } of accounts) {
    const name = process.env[`${prefix}_NAME`];
    const username = process.env[`${prefix}_USERNAME`];
    const email = process.env[`${prefix}_EMAIL`];
    const password = process.env[`${prefix}_PASSWORD`];
    const values = [name, username, email, password];

    if (values.every((value) => !value)) {
      continue;
    }

    if (values.some((value) => !value)) {
      throw new Error(`Semua variabel ${prefix}_* harus diisi bersama.`);
    }

    if (
      !/^[a-zA-Z0-9._-]{3,32}$/.test(username) ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      password.length < 12 ||
      Buffer.byteLength(password, "utf8") > 72
    ) {
      throw new Error(`Data akun ${role} awal tidak memenuhi validasi.`);
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await database.query(
      `INSERT INTO users (nama, username, email, password, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [
        name.trim(),
        username.trim(),
        email.trim().toLowerCase(),
        passwordHash,
        role === "user" ? "siswa" : role,
      ],
    );
  }
}

const app = createApp();

async function start() {
  if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32) {
    throw new Error("JWT_SECRET wajib diisi dengan minimal 32 byte acak.");
  }

  await initializeDatabase();
  await seedInitialAccounts();

  const port = Number(process.env.PORT) || 5000;
  app.listen(port, () => {
    console.log(`EcoLearn API berjalan di port ${port}.`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error("Backend gagal dijalankan:");
    console.error(error);
    console.error("Error code:", error.code);
    console.error("Error detail:", error.detail);
    console.error("Error stack:", error.stack);

    process.exitCode = 1;
  });
}

module.exports = { app, createApp, initializeDatabase, seedInitialAccounts };