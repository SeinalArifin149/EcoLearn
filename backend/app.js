require("dotenv").config();

const bcrypt = require("bcrypt");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const helmet = require("helmet");
const jwt = require("jsonwebtoken");
const { randomUUID } = require("node:crypto");
const db = require("./config/database");

const SESSION_COOKIE = "ecolearn_session";
const SESSION_DURATION_SECONDS = 60 * 60;
const BCRYPT_ROUNDS = 12;
const MATERI_SELECT = `
  SELECT
    m.*,
    COALESCE(
      json_agg(
        json_build_object(
          'id', s.id_subbab,
          'title', s.judul_subbab,
          'durationMinutes', s.estimasi_menit,
          'summary', s.ringkasan,
          'theory', s.isi_teori,
          'keyPoints', s.poin_penting,
          'example', s.contoh,
          'reflection', s.pertanyaan_refleksi
        ) ORDER BY s.urutan_subbab
      ) FILTER (WHERE s.id_subbab IS NOT NULL),
      '[]'::json
    ) AS subbab
  FROM materi m
  LEFT JOIN subbab_materi s ON s.id_materi = m.id_materi
`;

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function parseDuration(value, fieldName) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  const match = String(value).trim().match(/^(\d+)/);
  const minutes = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(minutes) || minutes <= 0) {
    throw createHttpError(400, `${fieldName} harus berupa estimasi menit yang valid.`);
  }

  return minutes;
}

function normalizeMateriInput(body) {
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const description =
    typeof body?.description === "string" ? body.description.trim() : "";
  const difficulty = body?.difficulty || "Sedang";
  const category = body?.category || "Ekonomi SMA Kelas X";
  const status = body?.status || "Aktif";
  const indicator =
    typeof body?.indicator === "string" ? body.indicator.trim() : "";

  if (!title || title.length < 3 || title.length > 120) {
    throw createHttpError(400, "Judul materi wajib diisi (3 sampai 120 karakter).");
  }
  if (description.length > 1000) {
    throw createHttpError(400, "Deskripsi materi maksimal 1000 karakter.");
  }
  if (!["Mudah", "Sedang", "Sulit"].includes(difficulty)) {
    throw createHttpError(400, "Tingkat kesulitan tidak valid.");
  }
  if (typeof category !== "string" || category.trim().length > 100) {
    throw createHttpError(400, "Kategori materi tidak valid.");
  }
  if (!["Aktif", "Draft"].includes(status)) {
    throw createHttpError(400, "Status materi tidak valid.");
  }
  if (indicator.length > 200) {
    throw createHttpError(400, "Indikator pembelajaran maksimal 200 karakter.");
  }
  if (!Array.isArray(body?.chapters) || body.chapters.length === 0) {
    throw createHttpError(400, "Materi harus memiliki minimal satu subbab.");
  }
  if (body.chapters.length > 100) {
    throw createHttpError(400, "Materi maksimal memiliki 100 subbab.");
  }

  const chapters = body.chapters.map((chapter, index) => {
    const chapterTitle =
      typeof chapter?.title === "string" ? chapter.title.trim() : "";
    const summary =
      typeof chapter?.summary === "string" ? chapter.summary.trim() : "";

    if (!chapterTitle || chapterTitle.length > 200) {
      throw createHttpError(
        400,
        `Judul subbab ke-${index + 1} wajib diisi (maksimal 200 karakter).`,
      );
    }
    if (summary.length > 1000) {
      throw createHttpError(400, `Ringkasan subbab ke-${index + 1} terlalu panjang.`);
    }

    return {
      id: typeof chapter.id === "string" ? chapter.id : "",
      title: chapterTitle,
      durationMinutes: parseDuration(
        chapter.duration,
        `Estimasi subbab ke-${index + 1}`,
      ),
      summary,
      theory: typeof chapter.theory === "string" ? chapter.theory : "",
      keyPoints: Array.isArray(chapter.keyPoints) ? chapter.keyPoints : [],
      example: typeof chapter.example === "string" ? chapter.example : "",
      reflection: typeof chapter.reflection === "string" ? chapter.reflection : "",
    };
  });

  return {
    title,
    description,
    durationMinutes: parseDuration(body.duration, "Estimasi materi"),
    difficulty,
    category: category.trim(),
    status,
    indicator,
    chapters,
  };
}

function mapMateriRow(row) {
  const chapters = (Array.isArray(row.subbab) ? row.subbab : []).map((chapter) => ({
    id: chapter.id,
    title: chapter.title,
    duration: chapter.durationMinutes ? `${chapter.durationMinutes} min` : "",
    summary: chapter.summary || "",
    theory: chapter.theory || "",
    keyPoints: Array.isArray(chapter.keyPoints) ? chapter.keyPoints : [],
    example: chapter.example || "",
    reflection: chapter.reflection || "",
  }));
  const duration = row.estimasi_menit ? `${row.estimasi_menit} Menit` : "";

  return {
    id: row.id_materi,
    number: row.nomor_bab,
    chapterNum: `Bab ${row.nomor_bab}`,
    title: row.judul_materi,
    description: row.deskripsi || "",
    summary: row.deskripsi || "",
    duration,
    difficulty: row.tingkat_kesulitan,
    category: row.kategori,
    status: row.status,
    indicator: row.indikator_pembelajaran || "",
    icon: "BookOpen",
    accentColor: "blue",
    chapters,
    createdAt: row.dibuat_pada,
    updatedAt: row.diperbarui_pada,
  };
}

async function withTransaction(database, callback) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function insertSubbab(client, materiId, chapters, keepProvidedIds = false) {
  for (const [index, chapter] of chapters.entries()) {
    const id =
      keepProvidedIds && chapter.id
        ? chapter.id
        : `subbab-${randomUUID()}`;
    await client.query(
      `INSERT INTO subbab_materi (
        id_subbab, id_materi, urutan_subbab, judul_subbab, estimasi_menit,
        ringkasan, isi_teori, poin_penting, contoh, pertanyaan_refleksi
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        materiId,
        index + 1,
        chapter.title,
        chapter.durationMinutes,
        chapter.summary,
        chapter.theory,
        JSON.stringify(chapter.keyPoints),
        chapter.example,
        chapter.reflection,
      ],
    );
  }
}

async function syncSubbab(client, materiId, chapters) {
  const existing = await client.query(
    "SELECT id_subbab FROM subbab_materi WHERE id_materi = $1",
    [materiId],
  );
  const existingIds = new Set(existing.rows.map((row) => row.id_subbab));
  const retainedIds = [];

  for (const [index, chapter] of chapters.entries()) {
    if (existingIds.has(chapter.id)) {
      retainedIds.push(chapter.id);
      await client.query(
        `UPDATE subbab_materi
         SET urutan_subbab = $3, judul_subbab = $4, diperbarui_pada = NOW()
         WHERE id_materi = $1 AND id_subbab = $2`,
        [materiId, chapter.id, index + 1, chapter.title],
      );
      continue;
    }

    const id = `subbab-${randomUUID()}`;
    retainedIds.push(id);
    await client.query(
      `INSERT INTO subbab_materi (
        id_subbab, id_materi, urutan_subbab, judul_subbab, estimasi_menit,
        ringkasan, isi_teori, poin_penting, contoh, pertanyaan_refleksi
      ) VALUES ($1, $2, $3, $4, $5, $6, '', '[]'::jsonb, '', '')`,
      [
        id,
        materiId,
        index + 1,
        chapter.title,
        chapter.durationMinutes,
        chapter.summary,
      ],
    );
  }

  await client.query(
    "DELETE FROM subbab_materi WHERE id_materi = $1 AND NOT (id_subbab = ANY($2::text[]))",
    [materiId, retainedIds],
  );
}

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
    sameSite: secureCookie ? "none" : "strict",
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
  app.use(
    express.json({
      limit: "10kb",
      type: (req) =>
        req.path !== "/api/admin/materi/reset" && req.is("application/json"),
    }),
  );
  app.use(cookieParser());

  app.get("/", (_req, res) => {
    res.json({ message: "EcoLearn API berjalan!" });
  });

  app.get("/api/health/database", async (_req, res) => {
    await database.query("SELECT NOW()");
    res.json({ status: "success", message: "Database terhubung." });
  });

  function authenticate(req, res, next) {
    if (!jwtSecret) {
      next(new Error("JWT_SECRET belum dikonfigurasi."));
      return;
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

    if (!claims.sub || !["admin", "user"].includes(claims.role)) {
      res.status(401).json({ message: "Sesi tidak valid atau sudah berakhir." });
      return;
    }

    req.authUser = { id: String(claims.sub), role: claims.role };
    next();
  }

  function authenticateAdmin(req, res, next) {
    authenticate(req, res, () => {
      if (req.authUser.role !== "admin") {
        res.status(403).json({ message: "Akses hanya tersedia untuk admin." });
        return;
      }

      next();
    });
  }

  app.get("/api/materi", authenticate, async (_req, res) => {
    const result = await database.query(
      `${MATERI_SELECT}
       WHERE m.status = 'Aktif'
       GROUP BY m.id_materi
       ORDER BY m.nomor_bab`,
    );
    res.json({ materi: result.rows.map(mapMateriRow) });
  });

  app.get("/api/materi/:id", authenticate, async (req, res) => {
    const result = await database.query(
      `${MATERI_SELECT}
       WHERE m.id_materi = $1 AND m.status = 'Aktif'
       GROUP BY m.id_materi`,
      [req.params.id],
    );
    const materi = result.rows[0];
    if (!materi) {
      res.status(404).json({ message: "Materi tidak ditemukan." });
      return;
    }

    res.json({ materi: mapMateriRow(materi) });
  });

  app.get("/api/admin/materi", authenticateAdmin, async (_req, res) => {
    const result = await database.query(
      `${MATERI_SELECT}
       GROUP BY m.id_materi
       ORDER BY m.nomor_bab`,
    );
    res.json({ materi: result.rows.map(mapMateriRow) });
  });

  app.put(
    "/api/admin/materi/reset",
    authenticateAdmin,
    express.json({ limit: "256kb" }),
    async (req, res) => {
      if (!Array.isArray(req.body?.materi) || req.body.materi.length === 0) {
        throw createHttpError(400, "Data materi bawaan tidak valid.");
      }

      const defaults = req.body.materi.map((item) =>
        normalizeMateriInput({
          ...item,
          description: item.description || item.summary || "",
        }),
      );
      const resetMateri = await withTransaction(database, async (client) => {
        await client.query("LOCK TABLE materi IN EXCLUSIVE MODE");
        await client.query("DELETE FROM materi");

        for (const [index, item] of defaults.entries()) {
          const number = index + 1;
          const id = `materi-${number}`;
          await client.query(
            `INSERT INTO materi (
              id_materi, nomor_bab, judul_materi, deskripsi, kategori, estimasi_menit,
              tingkat_kesulitan, indikator_pembelajaran, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              id,
              number,
              item.title,
              item.description,
              item.category,
              item.durationMinutes,
              item.difficulty,
              item.indicator,
              item.status,
            ],
          );
          await insertSubbab(client, id, item.chapters, true);
        }

        const result = await client.query(
          `${MATERI_SELECT}
           GROUP BY m.id_materi
           ORDER BY m.nomor_bab`,
        );
        return result.rows;
      });

      res.json({ materi: resetMateri.map(mapMateriRow) });
    },
  );

  app.post("/api/admin/materi", authenticateAdmin, async (req, res) => {
    const input = normalizeMateriInput(req.body);
    const savedMateri = await withTransaction(database, async (client) => {
      await client.query("LOCK TABLE materi IN EXCLUSIVE MODE");
      const numberResult = await client.query(
        "SELECT COALESCE(MAX(nomor_bab), 0) + 1 AS nomor_bab FROM materi",
      );
      const number = Number(numberResult.rows[0].nomor_bab);
      const id = `materi-${number}`;
      const result = await client.query(
        `INSERT INTO materi (
          id_materi, nomor_bab, judul_materi, deskripsi, kategori, estimasi_menit,
          tingkat_kesulitan, indikator_pembelajaran, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id_materi`,
        [
          id,
          number,
          input.title,
          input.description,
          input.category,
          input.durationMinutes,
          input.difficulty,
          input.indicator,
          input.status,
        ],
      );

      if (!result.rows[0]) {
        throw new Error("Materi tidak berhasil disimpan.");
      }

      await insertSubbab(client, id, input.chapters);
      const saved = await client.query(
        `${MATERI_SELECT}
         WHERE m.id_materi = $1
         GROUP BY m.id_materi`,
        [id],
      );
      return saved.rows[0];
    });

    res.status(201).json({ materi: mapMateriRow(savedMateri) });
  });

  app.put("/api/admin/materi/:id", authenticateAdmin, async (req, res) => {
    const input = normalizeMateriInput(req.body);
    const savedMateri = await withTransaction(database, async (client) => {
      const updated = await client.query(
        `UPDATE materi
         SET judul_materi = $2,
             deskripsi = $3,
             kategori = $4,
             estimasi_menit = $5,
             tingkat_kesulitan = $6,
             indikator_pembelajaran = $7,
             status = $8,
             diperbarui_pada = NOW()
         WHERE id_materi = $1
         RETURNING id_materi`,
        [
          req.params.id,
          input.title,
          input.description,
          input.category,
          input.durationMinutes,
          input.difficulty,
          input.indicator,
          input.status,
        ],
      );

      if (!updated.rows[0]) {
        throw createHttpError(404, "Materi tidak ditemukan.");
      }

      await syncSubbab(client, req.params.id, input.chapters);
      const saved = await client.query(
        `${MATERI_SELECT}
         WHERE m.id_materi = $1
         GROUP BY m.id_materi`,
        [req.params.id],
      );
      return saved.rows[0];
    });

    res.json({ materi: mapMateriRow(savedMateri) });
  });

  app.delete("/api/admin/materi/:id", authenticateAdmin, async (req, res) => {
    const result = await database.query(
      "DELETE FROM materi WHERE id_materi = $1 RETURNING id_materi",
      [req.params.id],
    );
    if (!result.rows[0]) {
      res.status(404).json({ message: "Materi tidak ditemukan." });
      return;
    }

    res.status(204).end();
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

    if (Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
      res.status(err.status).json({ message: err.message });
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
  await database.query(`
    CREATE TABLE IF NOT EXISTS materi (
      id_materi TEXT PRIMARY KEY,
      nomor_bab INTEGER NOT NULL UNIQUE CHECK (nomor_bab > 0),
      judul_materi VARCHAR(120) NOT NULL,
      deskripsi TEXT,
      kategori VARCHAR(100) NOT NULL DEFAULT 'Ekonomi SMA Kelas X',
      estimasi_menit INTEGER
        CHECK (estimasi_menit IS NULL OR estimasi_menit > 0),
      tingkat_kesulitan VARCHAR(20) NOT NULL DEFAULT 'Sedang'
        CHECK (tingkat_kesulitan IN ('Mudah', 'Sedang', 'Sulit')),
      indikator_pembelajaran TEXT,
      status VARCHAR(20) NOT NULL DEFAULT 'Aktif'
        CHECK (status IN ('Aktif', 'Draft')),
      dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await database.query(`
    CREATE TABLE IF NOT EXISTS subbab_materi (
      id_subbab TEXT PRIMARY KEY,
      id_materi TEXT NOT NULL
        REFERENCES materi(id_materi) ON DELETE CASCADE,
      urutan_subbab INTEGER NOT NULL CHECK (urutan_subbab > 0),
      judul_subbab VARCHAR(200) NOT NULL,
      estimasi_menit INTEGER
        CHECK (estimasi_menit IS NULL OR estimasi_menit > 0),
      ringkasan TEXT,
      isi_teori TEXT,
      poin_penting JSONB NOT NULL DEFAULT '[]'::JSONB,
      contoh TEXT,
      pertanyaan_refleksi TEXT,
      dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      diperbarui_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (id_materi, urutan_subbab)
    )
  `);
  await database.query(
    "CREATE INDEX IF NOT EXISTS subbab_materi_id_materi_idx ON subbab_materi (id_materi)",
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

let initialization = null;

async function initializeBackend() {
  if (!initialization) {
    initialization = (async () => {
      if (
        !process.env.JWT_SECRET ||
        Buffer.byteLength(process.env.JWT_SECRET, "utf8") < 32
      ) {
        throw new Error(
          "JWT_SECRET wajib diisi dengan minimal 32 byte acak."
        );
      }

      console.log("Memulai inisialisasi database...");
      await initializeDatabase();
      console.log("Inisialisasi database berhasil.");

      console.log("Memulai seed akun awal...");
      await seedInitialAccounts();
      console.log("Seed akun awal selesai.");
    })().catch((error) => {
      initialization = null;
      throw error;
    });
  }

  return initialization;
}

async function handler(req, res) {
  try {
    await initializeBackend();
    return app(req, res);
  } catch (error) {
    console.error("EcoLearn Backend Initialization Error:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      stack: error.stack
    });

    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Terjadi kesalahan saat menginisialisasi backend EcoLearn."
      });
    }
  }
}

module.exports = Object.assign(handler, {
  app,
  createApp,
  initializeDatabase,
  seedInitialAccounts
});