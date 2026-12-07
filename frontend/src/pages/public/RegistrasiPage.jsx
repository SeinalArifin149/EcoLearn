import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, AtSign, CheckCircle2, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import Button from '../../components/common/Button';
import CharacterIllustration from '../../components/common/CharacterIllustration';
import EcoLogo from '../../components/common/EcoLogo';
import Input from '../../components/common/Input';
import { useAuth } from '../../hooks/useAuth';

export default function RegistrasiPage() {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState('user');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { register } = useAuth();
  const navigate = useNavigate();

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setSuccess('');

    if (password !== confirmPassword) {
      setError('Konfirmasi kata sandi tidak sama.');
      return;
    }

    setIsSubmitting(true);
    try {
      const registeredUser = await register({
        name,
        username: role === 'user' ? username.trim() : undefined,
        email,
        password,
        role,
      });
      setSuccess(`Akun berhasil dibuat! Mengarahkan ke ${registeredUser.role === 'admin' ? 'portal admin' : 'dashboard'}...`);
      setTimeout(() => {
        navigate(registeredUser.role === 'admin' ? '/admin' : '/dashboard');
      }, 600);
    } catch (registrationError) {
      setError(registrationError.message || 'Terjadi kesalahan saat membuat akun.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-5rem)] flex items-center justify-center py-10 px-4 sm:px-6 lg:px-8 relative overflow-hidden bg-gradient-to-b from-sky-100/70 via-blue-50/50 to-slate-100">
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div className="absolute -bottom-24 left-0 right-0 h-72 bg-gradient-to-t from-blue-100/60 to-transparent rounded-[100%] scale-150" />
        <div className="absolute top-12 left-10 w-24 h-24 bg-blue-200/40 rounded-full blur-2xl" />
        <div className="absolute top-1/4 right-12 w-36 h-36 bg-amber-200/40 rounded-full blur-2xl" />
      </div>

      <div className="relative w-full max-w-lg">
        <div className="bg-white/95 backdrop-blur-md rounded-3xl p-7 sm:p-9 border-2 border-slate-100 shadow-2xl shadow-blue-950/10 space-y-6">
          <div className="text-center space-y-2">
            <div className="flex justify-center pb-1">
              <EcoLogo size="md" />
            </div>
            <div className="flex justify-center -my-1">
              <CharacterIllustration character="boy" expression="happy" size="sm" alt="Siswa menyambut pendaftaran" />
            </div>
            <div className="space-y-1">
              <h2 className="text-2xl sm:text-3xl font-black text-slate-800 tracking-tight">
                Buat Akun EcoLearn
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 font-medium">
                Daftar untuk memulai petualangan belajar ekonomi.
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-red-600 text-xs font-semibold animate-fadeIn" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-start gap-2.5 text-emerald-700 text-xs font-semibold animate-fadeIn" role="status">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Nama Lengkap"
              id="name"
              icon={User}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Masukkan nama lengkap"
              autoComplete="name"
              required
            />
            {role === 'user' && (
              <Input
                label="Nama Pengguna"
                id="username"
                icon={AtSign}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="Contoh: namapengguna"
                autoComplete="username"
                minLength={3}
                maxLength={32}
                required
              />
            )}
            <Input
              label="Email"
              id="email"
              type="email"
              icon={Mail}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="nama@email.com"
              autoComplete="email"
              required
            />
            <Input
              label="Kata Sandi"
              id="password"
              type="password"
              icon={Lock}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Minimal 6 karakter"
              autoComplete="new-password"
              minLength={6}
              required
            />
            <Input
              label="Konfirmasi Kata Sandi"
              id="confirmPassword"
              type="password"
              icon={Lock}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Ulangi kata sandi"
              autoComplete="new-password"
              minLength={6}
              required
            />

            <div className="flex flex-col gap-1.5 w-full">
              <label htmlFor="role" className="text-xs font-bold text-slate-700 flex items-center gap-1">
                Role <span className="text-red-500">*</span>
              </label>
              <div className="relative flex items-center">
                <ShieldCheck className="absolute left-4 w-4 h-4 text-slate-400 pointer-events-none" />
                <select
                  id="role"
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                  className="w-full py-3 pl-11 pr-4 text-sm font-medium text-slate-800 bg-white border-2 border-slate-200 rounded-2xl transition-all duration-200 outline-none hover:border-slate-300 focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
                  required
                >
                  <option value="user">User</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <p className="text-xs text-slate-400">
                {role === 'admin'
                  ? 'Admin tidak memerlukan nama pengguna. Pendaftaran admin publik dinonaktifkan; gunakan akun admin dari konfigurasi awal.'
                  : 'Nama pengguna digunakan untuk masuk ke akun.'}
              </p>
            </div>

            <div className="pt-2">
              <Button
                type="submit"
                variant="primary"
                fullWidth
                size="lg"
                disabled={isSubmitting}
                className="shadow-blue-500/25"
              >
                {isSubmitting ? 'Membuat Akun...' : 'Daftar'}
              </Button>
            </div>
          </form>

          <p className="text-center text-sm text-slate-500">
            Sudah punya akun?{' '}
            <Link to="/login" className="font-bold text-blue-600 hover:text-blue-700">
              Masuk
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}