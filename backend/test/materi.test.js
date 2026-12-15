const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("../app");

const jwtSecret = "materi-test-secret-that-is-long-enough";
const materiRows = [];
const subbabRows = [];
let server;
let baseUrl;
let adminCookie;
let userCookie;

function createTestDatabase() {
  async function query(sql, params = []) {
    const statement = sql.trim();

    if (/^(BEGIN|COMMIT|ROLLBACK|LOCK TABLE)/i.test(statement)) {
      return { rows: [] };
    }

    if (statement.includes("SELECT COALESCE(MAX(nomor_bab)")) {
      const nextNumber = Math.max(0, ...materiRows.map((row) => row.nomor_bab)) + 1;
      return { rows: [{ nomor_bab: nextNumber }] };
    }

    if (statement.includes("FROM materi m")) {
      const idFilter = statement.includes("WHERE m.id_materi = $1") ? params[0] : null;
      const activeOnly = statement.includes("m.status = 'Aktif'");
      const rows = materiRows
        .filter((row) => (!idFilter || row.id_materi === idFilter))
        .filter((row) => (!activeOnly || row.status === "Aktif"))
        .map((row) => ({
          ...row,
          subbab: subbabRows
            .filter((subbab) => subbab.id_materi === row.id_materi)
            .sort((left, right) => left.urutan_subbab - right.urutan_subbab)
            .map((subbab) => ({
              id: subbab.id_subbab,
              title: subbab.judul_subbab,
              durationMinutes: subbab.estimasi_menit,
              summary: subbab.ringkasan,
              theory: subbab.isi_teori,
              keyPoints: subbab.poin_penting,
              example: subbab.contoh,
              reflection: subbab.pertanyaan_refleksi,
            })),
        }));
      return { rows };
    }

    if (statement.includes("INSERT INTO materi")) {
      const [
        id_materi,
        nomor_bab,
        judul_materi,
        deskripsi,
        kategori,
        estimasi_menit,
        tingkat_kesulitan,
        indikator_pembelajaran,
        status,
      ] = params;
      const row = {
        id_materi,
        nomor_bab,
        judul_materi,
        deskripsi,
        kategori,
        estimasi_menit,
        tingkat_kesulitan,
        indikator_pembelajaran,
        status,
        dibuat_pada: new Date().toISOString(),
        diperbarui_pada: new Date().toISOString(),
      };
      materiRows.push(row);
      return { rows: [{ id_materi }] };
    }

    if (statement.includes("INSERT INTO subbab_materi")) {
      const [
        id_subbab,
        id_materi,
        urutan_subbab,
        judul_subbab,
        estimasi_menit,
        ringkasan,
        isi_teori,
        poin_penting,
        contoh,
        pertanyaan_refleksi,
      ] = params;
      subbabRows.push({
        id_subbab,
        id_materi,
        urutan_subbab,
        judul_subbab,
        estimasi_menit,
        ringkasan,
        isi_teori,
        poin_penting: JSON.parse(poin_penting),
        contoh,
        pertanyaan_refleksi,
      });
      return { rows: [] };
    }

    if (statement.includes("SELECT id_subbab FROM subbab_materi")) {
      return {
        rows: subbabRows
          .filter((row) => row.id_materi === params[0])
          .map((row) => ({ id_subbab: row.id_subbab })),
      };
    }

    if (statement.includes("UPDATE materi")) {
      const row = materiRows.find((item) => item.id_materi === params[0]);
      if (!row) return { rows: [] };
      [
        row.judul_materi,
        row.deskripsi,
        row.kategori,
        row.estimasi_menit,
        row.tingkat_kesulitan,
        row.indikator_pembelajaran,
        row.status,
      ] = params.slice(1);
      return { rows: [{ id_materi: row.id_materi }] };
    }

    if (statement.includes("UPDATE subbab_materi")) {
      const [id_materi, id_subbab, urutan_subbab, judul_subbab] = params;
      const row = subbabRows.find(
        (item) => item.id_materi === id_materi && item.id_subbab === id_subbab,
      );
      if (row) {
        row.urutan_subbab = urutan_subbab;
        row.judul_subbab = judul_subbab;
      }
      return { rows: [] };
    }

    if (statement.includes("DELETE FROM subbab_materi")) {
      const [id_materi, retainedIds] = params;
      for (let index = subbabRows.length - 1; index >= 0; index -= 1) {
        const row = subbabRows[index];
        if (row.id_materi === id_materi && !retainedIds.includes(row.id_subbab)) {
          subbabRows.splice(index, 1);
        }
      }
      return { rows: [] };
    }

    if (statement.includes("DELETE FROM materi")) {
      if (!statement.includes("WHERE id_materi")) {
        materiRows.splice(0, materiRows.length);
        subbabRows.splice(0, subbabRows.length);
        return { rows: [] };
      }

      const index = materiRows.findIndex((row) => row.id_materi === params[0]);
      if (index === -1) return { rows: [] };
      const [deleted] = materiRows.splice(index, 1);
      for (let subbabIndex = subbabRows.length - 1; subbabIndex >= 0; subbabIndex -= 1) {
        if (subbabRows[subbabIndex].id_materi === deleted.id_materi) {
          subbabRows.splice(subbabIndex, 1);
        }
      }
      return { rows: [{ id_materi: deleted.id_materi }] };
    }

    throw new Error(`Unexpected test query: ${statement}`);
  }

  return {
    query,
    async connect() {
      return { query, release() {} };
    },
  };
}

function cookieForRole(role, subject) {
  const token = jwt.sign({ role }, jwtSecret, {
    algorithm: "HS256",
    subject,
    expiresIn: "1h",
  });
  return `ecolearn_session=${token}`;
}

before(async () => {
  adminCookie = cookieForRole("admin", "1");
  userCookie = cookieForRole("user", "2");
  server = createApp({ database: createTestDatabase(), jwtSecret }).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

test("materi API requires a session and restricts management to admins", async () => {
  const noSession = await fetch(`${baseUrl}/api/materi`);
  assert.equal(noSession.status, 401);

  const userResponse = await fetch(`${baseUrl}/api/admin/materi`, {
    headers: { cookie: userCookie },
  });
  assert.equal(userResponse.status, 403);
});

test("admin can create, read, update, and delete materi with subbab", async () => {
  const createResponse = await fetch(`${baseUrl}/api/admin/materi`, {
    method: "POST",
    headers: {
      cookie: adminCookie,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      title: "Materi Uji",
      description: "Deskripsi singkat",
      duration: "45 Menit",
      difficulty: "Sedang",
      category: "Pengantar Ekonomi",
      status: "Aktif",
      indicator: "",
      chapters: [
        {
          id: "sementara",
          title: "Subbab Pertama",
          duration: "15 Menit",
          summary: "Ringkasan subbab",
        },
      ],
    }),
  });
  const createBody = await createResponse.json();

  assert.equal(createResponse.status, 201);
  assert.equal(createBody.materi.id, "materi-1");
  assert.equal(createBody.materi.number, 1);
  assert.equal(createBody.materi.chapters.length, 1);
  assert.equal(createBody.materi.chapters[0].theory, "");

  const materiId = createBody.materi.id;
  const subbabId = createBody.materi.chapters[0].id;
  const storedSubbab = subbabRows.find((row) => row.id_subbab === subbabId);
  storedSubbab.isi_teori = "Konten yang diisi belakangan";

  const userReadResponse = await fetch(`${baseUrl}/api/materi/${materiId}`, {
    headers: { cookie: userCookie },
  });
  const userReadBody = await userReadResponse.json();
  assert.equal(userReadResponse.status, 200);
  assert.equal(userReadBody.materi.chapters[0].theory, "Konten yang diisi belakangan");

  const updateResponse = await fetch(`${baseUrl}/api/admin/materi/${materiId}`, {
    method: "PUT",
    headers: {
      cookie: adminCookie,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      title: "Materi Uji Diperbarui",
      description: "Deskripsi baru",
      duration: "50 Menit",
      difficulty: "Sulit",
      category: "Pengantar Ekonomi",
      status: "Aktif",
      indicator: "",
      chapters: [
        {
          id: subbabId,
          title: "Judul Subbab Baru",
          duration: "15 min",
          summary: "Ringkasan subbab",
        },
      ],
    }),
  });
  const updateBody = await updateResponse.json();

  assert.equal(updateResponse.status, 200);
  assert.equal(updateBody.materi.title, "Materi Uji Diperbarui");
  assert.equal(updateBody.materi.chapters[0].title, "Judul Subbab Baru");
  assert.equal(updateBody.materi.chapters[0].theory, "Konten yang diisi belakangan");

  const deleteResponse = await fetch(`${baseUrl}/api/admin/materi/${materiId}`, {
    method: "DELETE",
    headers: { cookie: adminCookie },
  });
  assert.equal(deleteResponse.status, 204);
  assert.equal(materiRows.length, 0);
  assert.equal(subbabRows.length, 0);
});

test("admin can explicitly reset materials without the normal request body limit", async () => {
  const theory = "x".repeat(12 * 1024);
  const response = await fetch(`${baseUrl}/api/admin/materi/reset`, {
    method: "PUT",
    headers: {
      cookie: adminCookie,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      materi: [
        {
          title: "Materi Bawaan",
          summary: "Ringkasan materi",
          duration: "30 Menit",
          chapters: [
            {
              id: "bab-1-subbab-1",
              title: "Subbab Bawaan",
              theory,
              keyPoints: [],
            },
          ],
        },
      ],
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.materi.length, 1);
  assert.equal(body.materi[0].chapters[0].theory, theory);
});
