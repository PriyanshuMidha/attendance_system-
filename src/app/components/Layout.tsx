import { useEffect, useState } from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router';
import { Users, UserPlus, FileText, BarChart3, LogOut, Fingerprint, Menu, X } from 'lucide-react';
import { useEmployees } from '../context/EmployeeContext';
import { useAuth } from '../context/AuthContext';

export const Layout = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { logout, authMode } = useAuth();
  const { error, refreshEmployees } = useEmployees();
  const [menuOpen, setMenuOpen] = useState(false);

  // Close the mobile menu after navigating.
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const navItems = [
    { path: '/', label: 'Dashboard', icon: Users },
    { path: '/add', label: 'Add Employee', icon: UserPlus },
    { path: '/reports', label: 'Reports', icon: FileText },
    { path: '/import', label: 'Upload Fingerprint', icon: Fingerprint },
  ];

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  const linkClass = (active: boolean) =>
    `flex items-center gap-2 px-3 py-2 rounded-lg transition-colors whitespace-nowrap ${
      active ? 'bg-blue-50 text-blue-600' : 'text-gray-600 hover:bg-gray-100'
    }`;

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center gap-3 min-h-16 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <BarChart3 className="w-7 h-7 sm:w-8 sm:h-8 text-blue-600 shrink-0" />
              <div className="min-w-0">
                <h1 className="text-base sm:text-xl text-gray-900 leading-tight truncate">
                  Attendance & Salary Management
                </h1>
                <p className="text-xs text-gray-500">
                  {authMode === 'enhanced' ? 'Enhanced payroll mode' : 'Legacy payroll mode'}
                </p>
              </div>
            </div>

            {/* Desktop links */}
            <div className="hidden lg:flex items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link key={item.path} to={item.path} className={linkClass(location.pathname === item.path)}>
                    <Icon className="w-5 h-5" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-gray-600 hover:bg-gray-100"
              >
                <LogOut className="w-5 h-5" />
                <span>Log out</span>
              </button>
            </div>

            {/* Mobile / tablet menu button */}
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              className="lg:hidden p-2 rounded-lg text-gray-700 hover:bg-gray-100 shrink-0"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>

          {/* Mobile / tablet menu */}
          {menuOpen && (
            <div className="lg:hidden border-t border-gray-100 py-2 flex flex-col gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link key={item.path} to={item.path} className={linkClass(location.pathname === item.path)}>
                    <Icon className="w-5 h-5" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-gray-600 hover:bg-gray-100 text-left"
              >
                <LogOut className="w-5 h-5" />
                <span>Log out</span>
              </button>
            </div>
          )}
        </div>
      </nav>
      {error && (
        <div className="bg-red-50 border-b border-red-200 text-red-800 px-4 py-3">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => refreshEmployees()}
              className="underline font-medium hover:text-red-950"
            >
              Retry
            </button>
          </div>
        </div>
      )}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <Outlet />
      </main>
    </div>
  );
};
