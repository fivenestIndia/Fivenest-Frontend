import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  User, LogOut, Trash2, ChevronDown, ShieldAlert, X, ShieldCheck, Wallet, MonitorSmartphone
} from 'lucide-react';
import { toast } from 'sonner';
import { logoutUser, deleteMyAccount } from '../../lib/accountService';

export interface AccountMenuUser {
  id?: string;
  name?: string;
  email?: string;
  balance?: number;
}

interface AccountMenuProps {
  user: AccountMenuUser | null;
  showBalance?: boolean;
  onOpenPlans?: () => void;
  onLoggedOut?: () => void;
  onAccountDeleted?: () => void;
  compact?: boolean;
}

export default function AccountMenu({
  user,
  showBalance = false,
  onOpenPlans,
  onLoggedOut,
  onAccountDeleted,
  compact = false,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  if (!user) return null;

  const firstName = (user.name || user.email?.split('@')[0] || 'Account').split(' ')[0];

  const handleLogout = async (scope: 'local' | 'global' = 'local') => {
    setLoggingOut(true);
    try {
      await logoutUser(scope);
      setOpen(false);
      toast.success(
        scope === 'global'
          ? 'Signed out from all devices.'
          : 'You have been logged out.'
      );
      onLoggedOut?.();
    } finally {
      setLoggingOut(false);
    }
  };

  const handleDeleteConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmText.trim().toUpperCase() !== 'DELETE') {
      setDeleteError('Please type DELETE in capitals to confirm.');
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    const res = await deleteMyAccount(user.email);
    setDeleting(false);

    if (!res.success) {
      setDeleteError(res.error || 'Could not delete account. Please try again.');
      return;
    }

    setShowDeleteModal(false);
    setOpen(false);
    setConfirmText('');
    toast.success('Your account and data have been permanently deleted.');
    onAccountDeleted?.();
  };

  return (
    <>
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className={`flex items-center gap-2 rounded-xl border border-[#D8D5CF] bg-white hover:bg-[#FAF8F5] text-[#171717] transition-all cursor-pointer shadow-2xs ${
            compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-xs sm:text-sm'
          }`}
          title={`Account options (${user.email || firstName})`}
        >
          <span className="w-6 h-6 rounded-lg bg-[#E4572E]/10 text-[#E4572E] flex items-center justify-center font-black shrink-0">
            <User size={13} />
          </span>
          <span className="font-bold max-w-[90px] truncate">{firstName}</span>
          {showBalance && typeof user.balance === 'number' && (
            <span className="font-extrabold text-[#2F7D5C] font-mono">
              ₹{user.balance.toFixed(2)}
            </span>
          )}
          <ChevronDown
            size={13}
            className={`text-[#71717A] transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          />
        </button>

        {open && (
          <div className="absolute right-0 top-full mt-2 w-64 bg-white border border-[#E8E4DE] rounded-2xl shadow-2xl z-[150] overflow-hidden text-left">
            <div className="px-4 py-3 bg-[#FAF8F5] border-b border-[#E8E4DE]">
              <p className="text-xs font-black text-[#171717] truncate">
                {user.name || firstName}
              </p>
              <p className="text-[11px] text-[#71717A] truncate">{user.email || 'Signed in'}</p>
              {typeof user.balance === 'number' && (
                <p className="text-[11px] font-bold text-[#2F7D5C] mt-1">
                  Wallet Balance: ₹{user.balance.toFixed(2)}
                </p>
              )}
            </div>

            <div className="p-1.5 space-y-0.5">
              {onOpenPlans && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenPlans();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold text-[#171717] hover:bg-[#FAF8F5] transition-colors cursor-pointer"
                >
                  <Wallet size={14} className="text-[#E4572E]" />
                  <span>Plans &amp; Wallet Recharge</span>
                </button>
              )}

              <Link
                to="/data-request"
                onClick={() => setOpen(false)}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold text-[#52525B] hover:text-[#171717] hover:bg-[#FAF8F5] transition-colors"
              >
                <ShieldCheck size={14} className="text-emerald-600" />
                <span>Data Export &amp; Privacy</span>
              </Link>

              <button
                type="button"
                disabled={loggingOut}
                onClick={() => handleLogout('local')}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold text-[#171717] hover:bg-[#FAF8F5] transition-colors cursor-pointer disabled:opacity-60"
              >
                <LogOut size={14} className="text-[#52525B]" />
                <span>{loggingOut ? 'Logging out...' : 'Log Out'}</span>
              </button>

              <button
                type="button"
                disabled={loggingOut}
                onClick={() => handleLogout('global')}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#52525B] hover:bg-[#FAF8F5] transition-colors cursor-pointer disabled:opacity-60"
              >
                <MonitorSmartphone size={14} className="text-[#71717A]" />
                <span>Log Out All Devices</span>
              </button>
            </div>

            <div className="p-1.5 border-t border-[#E8E4DE] bg-red-50/40">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setDeleteError(null);
                  setConfirmText('');
                  setShowDeleteModal(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
              >
                <Trash2 size={14} />
                <span>Delete Account Permanently</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Delete Account Confirmation Modal */}
      {showDeleteModal && (
        <div
          className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
          onClick={() => !deleting && setShowDeleteModal(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleDeleteConfirm}
            className="w-full max-w-md bg-white rounded-3xl border border-red-200 shadow-2xl overflow-hidden text-left"
          >
            <div className="px-6 py-4 bg-red-50 border-b border-red-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5 text-red-700">
                <ShieldAlert size={19} />
                <h3 className="font-black text-base">Delete FiveNest Account</h3>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setShowDeleteModal(false)}
                className="p-1.5 rounded-lg text-red-500 hover:bg-red-100"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs text-[#52525B]">
              <p className="text-sm font-bold text-[#171717]">
                Are you sure you want to permanently delete{' '}
                <span className="text-red-600">{user.email || user.name}</span>?
              </p>

              <div className="rounded-2xl bg-[#FAF8F5] border border-[#E8E4DE] p-3.5 space-y-1.5 leading-relaxed">
                <p className="font-bold text-[#171717]">This action cannot be undone and permanently deletes:</p>
                <p>• Your login account &amp; profile credentials</p>
                <p>• Wallet balance, recharge credits &amp; transaction history</p>
                <p>• Order Portal records, customers, ledgers &amp; company profile</p>
                <p>• Saved Production Studio presets &amp; size charts</p>
              </div>

              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-[#171717] mb-1.5">
                  Type <span className="font-mono text-red-600">DELETE</span> to confirm
                </label>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder="DELETE"
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl border border-red-200 focus:outline-none focus:border-red-500 font-mono text-sm font-bold text-[#171717]"
                />
              </div>

              {deleteError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-semibold">
                  {deleteError}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-[#FAF8F5] border-t border-[#E8E4DE] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setShowDeleteModal(false)}
                className="px-4 py-2 rounded-xl border border-[#E8E4DE] bg-white text-xs font-bold text-[#52525B] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={deleting || confirmText.trim().toUpperCase() !== 'DELETE'}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer transition-colors"
              >
                <Trash2 size={13} />
                <span>{deleting ? 'Deleting...' : 'Permanently Delete Account'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
