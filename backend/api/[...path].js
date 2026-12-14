
const {
  app,
  initializeDatabase,
  seedInitialAccounts
} = require("../app");

// Menyimpan status inisialisasi selama instance Function aktif.
let initialization = null;

/**
 * Inisialisasi backend satu kali per instance.
 * Jika gagal, izinkan percobaan ulang pada request berikutnya.
 */
async function initializeBackend() {
  if (!initialization) {
    initialization = (async () => {
      // Validasi JWT Secret
      if (
        !process.env.JWT_SECRET ||
        Buffer.byteLength(process.env.JWT_SECRET, "utf8") < 32
      ) {
        throw new Error(
          "JWT_SECRET wajib diisi dengan minimal 32 byte acak."
        );
      }

      // Inisialisasi tabel database
      console.log("Memulai inisialisasi database...");
      await initializeDatabase();

      console.log("Inisialisasi database berhasil.");

      // Membuat akun awal jika dikonfigurasi
      console.log("Memulai seed akun awal...");
      await seedInitialAccounts();

      console.log("Seed akun awal selesai.");
    })().catch((error) => {
      // Reset agar request berikutnya bisa mencoba kembali.
      initialization = null;
      throw error;
    });
  }

  return initialization;
}

/**
 * Vercel Serverless Function Handler
 */
module.exports = async function handler(req, res) {
  try {
    // Pastikan backend sudah siap.
    await initializeBackend();

    // Teruskan request ke Express.
    return app(req, res);
  } catch (error) {
    console.error("EcoLearn Backend Initialization Error:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      stack: error.stack
    });

    // Jangan mengirim detail internal database ke client.
    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Terjadi kesalahan saat menginisialisasi backend EcoLearn."
      });
    }
  }
};
