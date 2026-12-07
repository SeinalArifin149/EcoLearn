node <<'NODE'
require("dotenv").config({ quiet: true });

const { Pool } = require("pg");

const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 20000,
  max: 1
});

async function test() {
  try {
    const result = await db.query(
      "SELECT NOW() AS waktu, current_database() AS database"
    );

    console.log("Koneksi PostgreSQL BERHASIL!");
    console.table(result.rows);
  } catch (error) {
    console.error("Koneksi PostgreSQL GAGAL:");
    console.dir(error, { depth: 5 });

    if (error.errors) {
      console.error("Detail setiap koneksi:");
      for (const e of error.errors) {
        console.error({
          code: e.code,
          address: e.address,
          port: e.port,
          message: e.message
        });
      }
    }
  } finally {
    await db.end();
  }
}

test();
NODE