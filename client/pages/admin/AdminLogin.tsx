import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { LockKeyhole, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminRequest } from "@/lib/admin-api";

export default function AdminLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await adminRequest("/api/admin/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      navigate("/admin/dashboard", { replace: true });
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Unable to sign in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-12 text-slate-100">
      <div className="mx-auto flex min-h-[80vh] max-w-md flex-col justify-center">
        <a href="/" className="mb-8 inline-flex items-center gap-3 text-sm text-slate-300 hover:text-white">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-blue-600 text-white"><Zap className="h-5 w-5" /></span>
          <span><strong className="block text-base text-white">IndexNow Ping Console</strong><span>Administrator access</span></span>
        </a>
        <section className="rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl sm:p-9">
          <div className="mb-6 grid h-12 w-12 place-items-center rounded-2xl bg-slate-800 text-blue-300"><LockKeyhole className="h-5 w-5" /></div>
          <h1 className="text-2xl font-semibold">Admin sign in</h1>
          <p className="mt-2 text-sm text-slate-400">Manage automatic sitemap monitoring and submission history.</p>
          <form className="mt-7 space-y-5" onSubmit={handleSubmit}>
            <label className="block space-y-2 text-sm font-medium" htmlFor="admin-email">Email
              <Input id="admin-email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className="border-slate-700 bg-slate-950 text-white" />
            </label>
            <label className="block space-y-2 text-sm font-medium" htmlFor="admin-password">Password
              <Input id="admin-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="border-slate-700 bg-slate-950 text-white" />
            </label>
            {error && <p role="alert" className="rounded-xl border border-red-900 bg-red-950/60 px-4 py-3 text-sm text-red-200">{error}</p>}
            <Button type="submit" className="h-11 w-full bg-blue-600 hover:bg-blue-500" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
          </form>
          <p className="mt-6 text-xs leading-5 text-slate-500">Submission responses mean accepted or processed by a provider. They do not confirm that a URL is indexed.</p>
        </section>
      </div>
    </main>
  );
}
