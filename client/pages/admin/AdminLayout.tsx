import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { Activity, FileSearch, Globe2, LayoutDashboard, ListChecks, ScrollText, Settings, LogOut, ShieldCheck, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adminRequest } from "@/lib/admin-api";

type AdminIdentity = { email: string; role: string };

const links = [
  { to: "/admin/dashboard", label: "Overview", icon: LayoutDashboard },
  { to: "/admin/sitemaps", label: "Sitemaps", icon: Globe2 },
  { to: "/admin/urls", label: "Discovered URLs", icon: FileSearch },
  { to: "/admin/submissions", label: "Submissions", icon: ListChecks },
  { to: "/admin/logs", label: "Automation logs", icon: ScrollText },
  { to: "/admin/settings", label: "Settings", icon: Settings },
];

export default function AdminLayout() {
  const navigate = useNavigate();
  const [admin, setAdmin] = useState<AdminIdentity | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let live = true;
    adminRequest<{ admin: AdminIdentity }>("/api/admin/auth/me")
      .then((response) => { if (live) setAdmin(response.data.admin); })
      .catch(() => { if (live) navigate("/admin/login", { replace: true }); })
      .finally(() => { if (live) setChecking(false); });
    return () => { live = false; };
  }, [navigate]);

  async function logout() {
    try { await adminRequest("/api/admin/auth/logout", { method: "POST", body: "{}" }); } catch { /* redirect still clears access on the server's next check */ }
    navigate("/admin/login", { replace: true });
  }

  if (checking || !admin) {
    return <div className="grid min-h-screen place-items-center bg-slate-950 text-slate-300"><div className="flex items-center gap-3"><LoaderCircle className="h-5 w-5 animate-spin" />Checking administrator access…</div></div>;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 lg:flex">
      <aside className="border-b border-slate-800 bg-slate-950 text-slate-100 lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-3 px-5 py-5">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-blue-600"><Activity className="h-5 w-5" /></span>
          <div><div className="font-semibold">IndexNow</div><div className="text-xs text-slate-400">Automation Admin</div></div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:overflow-visible lg:py-4">
          {links.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} className={({ isActive }) => `flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition ${isActive ? "bg-blue-600 text-white" : "text-slate-300 hover:bg-slate-800 hover:text-white"}`}><Icon className="h-4 w-4" /><span>{label}</span></NavLink>)}
        </nav>
        <div className="hidden border-t border-slate-800 p-4 lg:block">
          <div className="mb-3 flex items-center gap-2 text-xs text-slate-400"><ShieldCheck className="h-4 w-4 text-emerald-400" />Authenticated session</div>
          <div className="mb-3 truncate text-sm text-slate-200">{admin.email}</div>
          <Button variant="outline" className="w-full border-slate-700 bg-transparent text-slate-200 hover:bg-slate-800" onClick={logout}><LogOut className="h-4 w-4" />Sign out</Button>
        </div>
      </aside>
      <div className="min-w-0 flex-1 lg:ml-64">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b bg-white/90 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90 sm:px-7">
          <div><p className="text-xs font-medium uppercase tracking-[0.18em] text-blue-600">Automation workspace</p><p className="mt-0.5 text-sm text-slate-500">{admin.email}</p></div>
          <Button variant="ghost" size="sm" className="lg:hidden" onClick={logout}><LogOut className="h-4 w-4" />Sign out</Button>
          <a href="/" className="hidden text-sm text-slate-500 hover:text-blue-600 sm:block">Return to manual console</a>
        </header>
        <main className="mx-auto w-full max-w-[1500px] p-4 sm:p-7"><Outlet /></main>
      </div>
    </div>
  );
}
