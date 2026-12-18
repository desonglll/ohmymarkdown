import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  ArrowsClockwise,
  Check,
  CheckCircle,
  CircleNotch,
  CloudCheck,
  Eye,
  EyeSlash,
  FolderLock,
  GithubLogo,
  Key,
  Plus,
  ShieldCheck,
  SignOut,
  Sparkle,
  Trash,
  UserCheck,
  UserCircle,
  UserMinus,
  UsersThree,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { authApi, type AuthUser, type UserRole } from '@/store/authApi';
import { AdminAiPanel } from './AdminAiPanel';
import { AdminBackupPanel } from './AdminBackupPanel';
import { GitHubBindingPanel } from './GitHubBindingPanel';
import { McpTokensPanel } from './McpTokensPanel';

export type AccountModalTab = 'account' | 'github' | 'mcp' | 'users' | 'backups' | 'ai';

export interface UserManagementModalProps {
  open: boolean;
  currentUser: AuthUser;
  initialTab?: AccountModalTab;
  githubNotice?: { type: 'success' | 'error'; message: string } | null;
  onClearGitHubNotice?: () => void;
  onClose: () => void;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
}

type ModalTab = AccountModalTab;

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

function getInitials(displayName?: string, username?: string): string {
  const source = (displayName && displayName.trim()) || (username && username.trim()) || '?';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatFullTimestamp(ts?: number | null): string {
  if (!ts) return 'Never';
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

function formatRelativeTime(ts?: number | null): string {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatFullTimestamp(ts);
}

const FIELD_LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: '12px',
  fontWeight: 600,
  color: 'var(--heading-color, var(--text-color))',
  marginBottom: '5px',
};

const CARD_STYLE: React.CSSProperties = {
  padding: '16px',
  borderRadius: '10px',
  backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
  border: '1px solid var(--border-color)',
};

export const UserManagementModal: React.FC<UserManagementModalProps> = ({
  open,
  currentUser,
  initialTab = 'account',
  githubNotice,
  onClearGitHubNotice,
  onClose,
  onUserUpdated,
  onLogout,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const idPrefix = useId();

  const [activeTab, setActiveTab] = useState<ModalTab>(initialTab);

  // Account tab state
  const [displayNameInput, setDisplayNameInput] = useState(currentUser.displayName || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [loggingOut, setLoggingOut] = useState(false);

  // Admin tab state
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [allowRegistration, setAllowRegistration] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [updatingSettings, setUpdatingSettings] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminSuccess, setAdminSuccess] = useState<string | null>(null);

  // Add user collapsible form
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newUserDisplayName, setNewUserDisplayName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPw, setShowNewUserPw] = useState(false);
  const [newUserRole, setNewUserRole] = useState<UserRole>('user');
  const [creatingUser, setCreatingUser] = useState(false);

  // Per-row inline states
  const [busyUserIds, setBusyUserIds] = useState<Record<string, boolean>>({});
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    setAdminError(null);
    try {
      const res = await authApi.listUsers();
      setUsers(res.users);
      setAllowRegistration(res.allowRegistration);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setLoadingUsers(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!open) return;
    setDisplayNameInput(currentUser.displayName || '');
    setProfileSaved(false);
    setProfileError(null);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPasswordSuccess(null);
    setPasswordError(null);
    setAdminError(null);
    setAdminSuccess(null);
    setResettingUserId(null);
    setResetPasswordValue('');
    setConfirmDeleteUserId(null);
    const requestedTab: ModalTab =
      !isAdmin && (initialTab === 'users' || initialTab === 'backups' || initialTab === 'ai')
        ? 'account'
        : initialTab;
    setActiveTab(requestedTab);
    if (isAdmin) {
      void loadUsers();
    }
  }, [open, currentUser.displayName, isAdmin, initialTab, loadUsers]);

  const setRowBusy = (userId: string, busy: boolean) => {
    setBusyUserIds((prev) => {
      if (busy) return { ...prev, [userId]: true };
      const next = { ...prev };
      delete next[userId];
      return next;
    });
  };

  const flashAdminSuccess = (message: string) => {
    setAdminSuccess(message);
    window.setTimeout(() => {
      setAdminSuccess((curr) => (curr === message ? null : curr));
    }, 3000);
  };

  // --- Account Actions ---
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingProfile) return;
    const trimmed = displayNameInput.trim();
    if (!trimmed) {
      setProfileError('Display name cannot be empty.');
      return;
    }
    setSavingProfile(true);
    setProfileError(null);
    setProfileSaved(false);
    try {
      const updated = await authApi.updateProfile(trimmed);
      onUserUpdated(updated);
      setProfileSaved(true);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      window.setTimeout(() => setProfileSaved(false), 2400);
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Failed to update display name');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPassword) return;
    setPasswordError(null);
    setPasswordSuccess(null);

    if (!currentPassword) {
      setPasswordError('Please enter your current password.');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    setChangingPassword(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setShowCurrentPw(false);
      setShowNewPw(false);
      setPasswordSuccess('Password updated successfully.');
      window.setTimeout(() => setPasswordSuccess(null), 3500);
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to change password');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  // --- Admin Actions ---
  const handleToggleRegistration = async () => {
    if (updatingSettings) return;
    const nextValue = !allowRegistration;
    setUpdatingSettings(true);
    setAdminError(null);
    setAllowRegistration(nextValue);
    try {
      const res = await authApi.updateSettings({ allowRegistration: nextValue });
      setAllowRegistration(res.allowRegistration);
      flashAdminSuccess(
        res.allowRegistration
          ? 'Public registration enabled.'
          : 'Public registration disabled.'
      );
    } catch (err) {
      setAllowRegistration(!nextValue);
      setAdminError(err instanceof Error ? err.message : 'Failed to update registration setting');
    } finally {
      setUpdatingSettings(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingUser) return;
    setAdminError(null);

    const trimmedUsername = newUsername.trim();
    if (!trimmedUsername || trimmedUsername.length < 2 || trimmedUsername.length > 32) {
      setAdminError('Username must be between 2 and 32 characters.');
      return;
    }
    if (!USERNAME_PATTERN.test(trimmedUsername)) {
      setAdminError('Username may only contain a-z, 0-9, ., _, and -.');
      return;
    }
    if (newUserPassword.length < 6) {
      setAdminError('Password must be at least 6 characters.');
      return;
    }

    setCreatingUser(true);
    try {
      const created = await authApi.createUser({
        username: trimmedUsername,
        displayName: newUserDisplayName.trim() || undefined,
        password: newUserPassword,
        role: newUserRole,
      });
      setUsers((prev) => [...prev, created]);
      setNewUsername('');
      setNewUserDisplayName('');
      setNewUserPassword('');
      setShowNewUserPw(false);
      setNewUserRole('user');
      setShowAddUser(false);
      flashAdminSuccess(`Created user @${created.username}.`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to create user');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleChangeRole = async (user: AuthUser, role: UserRole) => {
    if (user.id === currentUser.id || user.role === role) return;
    setRowBusy(user.id, true);
    setAdminError(null);
    try {
      const updated = await authApi.updateUser(user.id, { role });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      flashAdminSuccess(`Updated @${updated.username} role to ${updated.role}.`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to update user role');
    } finally {
      setRowBusy(user.id, false);
    }
  };

  const handleToggleDisabled = async (user: AuthUser) => {
    if (user.id === currentUser.id) return;
    setRowBusy(user.id, true);
    setAdminError(null);
    try {
      const updated = await authApi.updateUser(user.id, { disabled: !user.disabled });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      flashAdminSuccess(
        updated.disabled
          ? `Disabled @${updated.username}.`
          : `Re-enabled @${updated.username}.`
      );
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to update user status');
    } finally {
      setRowBusy(user.id, false);
    }
  };

  const handleConfirmResetPassword = async (user: AuthUser) => {
    if (resetPasswordValue.length < 6) {
      setAdminError('Reset password must be at least 6 characters.');
      return;
    }
    setRowBusy(user.id, true);
    setAdminError(null);
    try {
      const updated = await authApi.updateUser(user.id, { password: resetPasswordValue });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setResettingUserId(null);
      setResetPasswordValue('');
      setShowResetPw(false);
      flashAdminSuccess(`Password reset for @${updated.username}.`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setRowBusy(user.id, false);
    }
  };

  const handleConfirmDeleteUser = async (user: AuthUser) => {
    if (user.id === currentUser.id) return;
    setRowBusy(user.id, true);
    setAdminError(null);
    try {
      await authApi.deleteUser(user.id);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setConfirmDeleteUserId(null);
      flashAdminSuccess(`Deleted user @${user.username}.`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Failed to delete user');
    } finally {
      setRowBusy(user.id, false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        aria-label="Account and User Management"
        className="max-w-3xl w-[calc(100vw-24px)] max-h-[88dvh] p-0"
        style={{ fontFamily: 'var(--font-body)' }}
        onEscapeKeyDown={(e) => {
          if (resettingUserId) {
            e.preventDefault();
            setResettingUserId(null);
            setResetPasswordValue('');
            return;
          }
          if (confirmDeleteUserId) {
            e.preventDefault();
            setConfirmDeleteUserId(null);
          }
        }}
      >
        {/* Header */}
        <DialogHeader
          className="shrink-0 px-[18px] py-3.5"
          style={{
            borderBottom: '1px solid var(--border-color)',
            backgroundColor: 'var(--side-bar-bg-color, var(--bg-color))',
          }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            {isAdmin ? (
              <ShieldCheck
                size={18}
                weight="duotone"
                style={{ color: 'var(--accent-color)', flexShrink: 0 }}
              />
            ) : (
              <UserCircle
                size={18}
                weight="duotone"
                style={{ color: 'var(--accent-color)', flexShrink: 0 }}
              />
            )}
            <div className="min-w-0">
              <DialogTitle className="truncate text-[15px]">
                {isAdmin ? 'Account & User Management' : 'Account & Security'}
              </DialogTitle>
              <DialogDescription className="truncate text-[12px]">
                Signed in as @{currentUser.username} · Isolated Cloud OSS Workspace
              </DialogDescription>
            </div>
          </div>

          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close modal"
              className="shrink-0 text-[var(--muted-text-color)]"
            >
              <X size={16} weight="bold" />
            </Button>
          </DialogClose>
        </DialogHeader>

        {/* Tabs Shell */}
        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            const next = value as ModalTab;
            setActiveTab(next);
            if (next === 'users' && users.length === 0 && !loadingUsers) {
              void loadUsers();
            }
          }}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          {/* Tab Bar */}
          <div
            className="flex shrink-0 items-center justify-between px-[18px] py-2"
            style={{
              borderBottom: '1px solid var(--border-color)',
              backgroundColor: 'var(--panel-bg-color, var(--bg-color))',
            }}
          >
            <TabsList className="max-w-full overflow-x-auto">
              <TabsTrigger value="account" className="text-[12.5px]">
                <UserCircle size={14} weight={activeTab === 'account' ? 'duotone' : 'regular'} />
                <span>Account &amp; Security</span>
              </TabsTrigger>

              <TabsTrigger value="github" className="text-[12.5px]">
                <GithubLogo size={14} weight={activeTab === 'github' ? 'fill' : 'regular'} />
                <span>GitHub</span>
              </TabsTrigger>

              <TabsTrigger value="mcp" className="text-[12.5px]">
                <Key size={14} weight={activeTab === 'mcp' ? 'duotone' : 'regular'} />
                <span>AI &amp; MCP API</span>
              </TabsTrigger>

              {isAdmin && (
                <TabsTrigger value="users" className="text-[12.5px]">
                  <UsersThree size={14} weight={activeTab === 'users' ? 'duotone' : 'regular'} />
                  <span>User Management</span>
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[11px] leading-none"
                    style={{
                      backgroundColor: 'var(--hover-bg)',
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    {users.length}
                  </span>
                </TabsTrigger>
              )}

              {isAdmin && (
                <TabsTrigger value="backups" className="text-[12.5px]">
                  <CloudCheck size={14} weight={activeTab === 'backups' ? 'duotone' : 'regular'} />
                  <span>定期备份</span>
                </TabsTrigger>
              )}

              {isAdmin && (
                <TabsTrigger value="ai" className="text-[12.5px]">
                  <Sparkle size={14} weight={activeTab === 'ai' ? 'duotone' : 'regular'} />
                  <span>AI 模型</span>
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          {/* Tab 1: Account & Security */}
          <TabsContent
            value="account"
            className="flex-1 min-h-0 overflow-y-auto p-[18px] data-[state=inactive]:hidden"
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Profile Overview Card */}
              <div
                style={{
                  ...CARD_STYLE,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '14px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '14px', minWidth: 0 }}>
                  <div
                    aria-hidden="true"
                    style={{
                      width: '48px',
                      height: '48px',
                      borderRadius: '999px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: 'var(--active-item-bg, rgba(65,131,196,0.14))',
                      border: '1px solid var(--accent-color)',
                      color: 'var(--accent-color)',
                      fontSize: '16px',
                      fontWeight: 700,
                      flexShrink: 0,
                      userSelect: 'none',
                    }}
                  >
                    {getInitials(currentUser.displayName, currentUser.username)}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        style={{
                          fontSize: '15.5px',
                          fontWeight: 600,
                          color: 'var(--heading-color, var(--text-color))',
                        }}
                      >
                        {currentUser.displayName || currentUser.username}
                      </span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '11px',
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          backgroundColor: isAdmin
                            ? 'var(--callout-important-bg, rgba(130,80,223,0.12))'
                            : 'var(--hover-bg)',
                          border: isAdmin
                            ? '1px solid var(--callout-important-border, #8250df)'
                            : '1px solid var(--border-color)',
                          color: isAdmin
                            ? 'var(--callout-important-border, #8250df)'
                            : 'var(--muted-text-color)',
                        }}
                      >
                        {isAdmin ? (
                          <ShieldCheck size={11} weight="duotone" />
                        ) : (
                          <UserCircle size={11} weight="duotone" />
                        )}
                        {isAdmin ? 'Admin' : 'User'}
                      </span>
                    </div>
                    <div
                      style={{
                        marginTop: '3px',
                        fontSize: '12.5px',
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--muted-text-color)',
                      }}
                    >
                      @{currentUser.username}
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: '4px',
                  }}
                >
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '11px',
                      fontWeight: 600,
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    <FolderLock size={12} weight="duotone" style={{ color: 'var(--accent-color)' }} />
                    OSS Isolated Workspace
                  </div>
                  <code
                    style={{
                      fontSize: '11.5px',
                      fontFamily: 'var(--font-mono)',
                      padding: '2px 8px',
                      borderRadius: '5px',
                      backgroundColor: 'var(--inline-code-bg, var(--hover-bg))',
                      color: 'var(--inline-code-color, var(--text-color))',
                      border: '1px solid var(--subtle-border-color, var(--border-color))',
                    }}
                  >
                    {currentUser.workspaceId}
                  </code>
                </div>
              </div>

              {/* Update Display Name Form */}
              <form onSubmit={handleSaveProfile} style={CARD_STYLE}>
                <div
                  style={{
                    fontSize: '13.5px',
                    fontWeight: 600,
                    color: 'var(--heading-color, var(--text-color))',
                    marginBottom: '12px',
                  }}
                >
                  Profile
                </div>

                {profileError && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '8px 10px',
                      marginBottom: '10px',
                      borderRadius: '7px',
                      fontSize: '12.5px',
                      backgroundColor: 'var(--callout-caution-bg, rgba(207, 34, 46, 0.1))',
                      border: '1px solid var(--callout-caution-border, #cf222e)',
                    }}
                  >
                    <WarningCircle
                      size={14}
                      weight="duotone"
                      style={{ color: 'var(--callout-caution-border, #cf222e)', flexShrink: 0 }}
                    />
                    <span>{profileError}</span>
                  </div>
                )}

                <label htmlFor={`${idPrefix}-profile-name`} style={FIELD_LABEL_STYLE}>
                  Display Name
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${idPrefix}-profile-name`}
                    type="text"
                    value={displayNameInput}
                    disabled={savingProfile}
                    onChange={(e) => {
                      setDisplayNameInput(e.target.value);
                      if (profileSaved) setProfileSaved(false);
                      if (profileError) setProfileError(null);
                    }}
                    placeholder="Your display name"
                    className="h-[34px] flex-1"
                  />
                  <Button
                    type="submit"
                    variant={profileSaved ? 'secondary' : 'primary'}
                    disabled={
                      savingProfile ||
                      displayNameInput.trim().length === 0 ||
                      displayNameInput.trim() === currentUser.displayName
                    }
                    className={cn(
                      'h-[34px] shrink-0 px-3.5 text-[12.5px] font-semibold',
                      profileSaved &&
                        'border-[var(--callout-tip-border,#1a7f37)] bg-[var(--callout-tip-bg,rgba(26,127,55,0.12))] text-[var(--callout-tip-border,#1a7f37)]'
                    )}
                  >
                    {savingProfile ? (
                      <CircleNotch size={13} weight="bold" className="animate-spin" />
                    ) : profileSaved ? (
                      <Check size={13} weight="bold" />
                    ) : null}
                    <span>{profileSaved ? 'Saved' : 'Save Name'}</span>
                  </Button>
                </div>
              </form>

              {/* Change Password Form */}
              <form onSubmit={handleChangePassword} style={CARD_STYLE}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '7px',
                    fontSize: '13.5px',
                    fontWeight: 600,
                    color: 'var(--heading-color, var(--text-color))',
                    marginBottom: '12px',
                  }}
                >
                  <Key size={14} weight="duotone" style={{ color: 'var(--accent-color)' }} />
                  Change Password
                </div>

                {passwordError && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '8px 10px',
                      marginBottom: '12px',
                      borderRadius: '7px',
                      fontSize: '12.5px',
                      backgroundColor: 'var(--callout-caution-bg, rgba(207, 34, 46, 0.1))',
                      border: '1px solid var(--callout-caution-border, #cf222e)',
                    }}
                  >
                    <WarningCircle
                      size={14}
                      weight="duotone"
                      style={{ color: 'var(--callout-caution-border, #cf222e)', flexShrink: 0 }}
                    />
                    <span>{passwordError}</span>
                  </div>
                )}

                {passwordSuccess && (
                  <div
                    role="status"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '8px 10px',
                      marginBottom: '12px',
                      borderRadius: '7px',
                      fontSize: '12.5px',
                      backgroundColor: 'var(--callout-tip-bg, rgba(26, 127, 55, 0.12))',
                      border: '1px solid var(--callout-tip-border, #1a7f37)',
                    }}
                  >
                    <CheckCircle
                      size={14}
                      weight="duotone"
                      style={{ color: 'var(--callout-tip-border, #1a7f37)', flexShrink: 0 }}
                    />
                    <span>{passwordSuccess}</span>
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div>
                    <label htmlFor={`${idPrefix}-cur-pw`} style={FIELD_LABEL_STYLE}>
                      Current Password
                    </label>
                    <div className="relative">
                      <Input
                        id={`${idPrefix}-cur-pw`}
                        type={showCurrentPw ? 'text' : 'password'}
                        autoComplete="current-password"
                        disabled={changingPassword}
                        value={currentPassword}
                        onChange={(e) => {
                          setCurrentPassword(e.target.value);
                          if (passwordError) setPasswordError(null);
                        }}
                        placeholder="Enter current password"
                        className="h-[34px] pr-9"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        tabIndex={-1}
                        aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                        onClick={() => setShowCurrentPw((v) => !v)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                      >
                        {showCurrentPw ? (
                          <EyeSlash size={14} weight="regular" />
                        ) : (
                          <Eye size={14} weight="regular" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                      gap: '10px',
                    }}
                  >
                    <div>
                      <label htmlFor={`${idPrefix}-new-pw`} style={FIELD_LABEL_STYLE}>
                        New Password (min 6 chars)
                      </label>
                      <div className="relative">
                        <Input
                          id={`${idPrefix}-new-pw`}
                          type={showNewPw ? 'text' : 'password'}
                          autoComplete="new-password"
                          disabled={changingPassword}
                          value={newPassword}
                          onChange={(e) => {
                            setNewPassword(e.target.value);
                            if (passwordError) setPasswordError(null);
                          }}
                          placeholder="New password"
                          className="h-[34px] pr-9"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          tabIndex={-1}
                          aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                          onClick={() => setShowNewPw((v) => !v)}
                          className="absolute right-1 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                        >
                          {showNewPw ? (
                            <EyeSlash size={14} weight="regular" />
                          ) : (
                            <Eye size={14} weight="regular" />
                          )}
                        </Button>
                      </div>
                    </div>

                    <div>
                      <label htmlFor={`${idPrefix}-confirm-pw`} style={FIELD_LABEL_STYLE}>
                        Confirm New Password
                      </label>
                      <Input
                        id={`${idPrefix}-confirm-pw`}
                        type={showNewPw ? 'text' : 'password'}
                        autoComplete="new-password"
                        disabled={changingPassword}
                        value={confirmNewPassword}
                        onChange={(e) => {
                          setConfirmNewPassword(e.target.value);
                          if (passwordError) setPasswordError(null);
                        }}
                        placeholder="Confirm new password"
                        className="h-[34px]"
                      />
                    </div>
                  </div>

                  <div className="mt-1 flex justify-end">
                    <Button
                      type="submit"
                      variant="default"
                      disabled={changingPassword || !currentPassword || !newPassword}
                      className="h-[34px] px-3.5 text-[12.5px] font-semibold"
                    >
                      {changingPassword && (
                        <CircleNotch size={13} weight="bold" className="animate-spin" />
                      )}
                      <span>Update Password</span>
                    </Button>
                  </div>
                </div>
              </form>

              {/* Sign Out Section */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  padding: '12px 16px',
                  borderRadius: '10px',
                  border: '1px solid var(--subtle-border-color, var(--border-color))',
                  backgroundColor: 'var(--panel-bg-color, var(--bg-color))',
                }}
              >
                <div style={{ fontSize: '12.5px', color: 'var(--muted-text-color)' }}>
                  Last login:{' '}
                  <span
                    title={formatFullTimestamp(currentUser.lastLoginAt)}
                    style={{ color: 'var(--text-color)', fontWeight: 500 }}
                  >
                    {formatRelativeTime(currentUser.lastLoginAt)}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="h-[34px] border-[var(--callout-caution-border,#cf222e)] bg-[var(--callout-caution-bg,rgba(207,34,46,0.1))] px-3.5 text-[12.5px] font-semibold text-[var(--callout-caution-border,#cf222e)] hover:bg-[var(--callout-caution-bg,rgba(207,34,46,0.18))]"
                >
                  {loggingOut ? (
                    <CircleNotch size={13} weight="bold" className="animate-spin" />
                  ) : (
                    <SignOut size={13} weight="regular" />
                  )}
                  <span>Sign Out</span>
                </Button>
              </div>
            </div>
          </TabsContent>

          {/* Tab 2: GitHub Binding & Repositories */}
          <TabsContent
            value="github"
            className="flex-1 min-h-0 overflow-y-auto p-[18px] data-[state=inactive]:hidden"
          >
            <GitHubBindingPanel
              isAdmin={isAdmin}
              oauthNotice={githubNotice}
              onClearNotice={onClearGitHubNotice}
            />
          </TabsContent>

          {/* Tab 3: AI & MCP API Tokens */}
          <TabsContent
            value="mcp"
            className="flex-1 min-h-0 overflow-y-auto p-[18px] data-[state=inactive]:hidden"
          >
            <McpTokensPanel />
          </TabsContent>

          {/* Tab 3: Admin User Management */}
          {isAdmin && (
            <TabsContent
              value="users"
              className="flex-1 min-h-0 overflow-y-auto p-[18px] data-[state=inactive]:hidden"
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {/* Top Controls Bar */}
                <div
                  style={{
                    ...CARD_STYLE,
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '12px',
                  }}
                >
                  {/* Public Registration Toggle */}
                  <div className="flex items-center gap-2.5">
                    <Switch
                      id={`${idPrefix}-allow-registration`}
                      checked={allowRegistration}
                      disabled={updatingSettings}
                      aria-label="Allow Public Registration"
                      onCheckedChange={() => void handleToggleRegistration()}
                    />
                    <label htmlFor={`${idPrefix}-allow-registration`} className="cursor-pointer">
                      <div
                        style={{
                          fontSize: '13px',
                          fontWeight: 600,
                          color: 'var(--heading-color, var(--text-color))',
                        }}
                      >
                        Allow Public Registration
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--muted-text-color)' }}>
                        {allowRegistration
                          ? 'Visitors can register their own isolated workspace.'
                          : 'Only administrators can create new user accounts.'}
                      </div>
                    </label>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        setShowAddUser((v) => !v);
                        setAdminError(null);
                      }}
                      className="h-8 px-3 text-[12.5px] font-semibold"
                    >
                      <Plus size={14} weight="bold" />
                      <span>Add User</span>
                    </Button>

                    <Button
                      type="button"
                      variant="default"
                      size="sm"
                      onClick={() => void loadUsers()}
                      disabled={loadingUsers}
                      aria-label="Refresh users"
                      className="h-8 px-2.5 text-[12px]"
                    >
                      <ArrowsClockwise
                        size={13}
                        weight="regular"
                        className={loadingUsers ? 'animate-spin' : ''}
                      />
                      <span>Refresh</span>
                    </Button>
                  </div>
                </div>

                {/* Admin Banners */}
                {adminError && (
                  <div
                    role="alert"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      fontSize: '12.5px',
                      backgroundColor: 'var(--callout-caution-bg, rgba(207, 34, 46, 0.1))',
                      border: '1px solid var(--callout-caution-border, #cf222e)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                      <WarningCircle
                        size={14}
                        weight="duotone"
                        style={{ color: 'var(--callout-caution-border, #cf222e)', flexShrink: 0 }}
                      />
                      <span>{adminError}</span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => setAdminError(null)}
                      aria-label="Dismiss error"
                      className="text-[var(--muted-text-color)]"
                    >
                      <X size={13} weight="bold" />
                    </Button>
                  </div>
                )}

                {adminSuccess && (
                  <div
                    role="status"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '9px 12px',
                      borderRadius: '8px',
                      fontSize: '12.5px',
                      backgroundColor: 'var(--callout-tip-bg, rgba(26, 127, 55, 0.12))',
                      border: '1px solid var(--callout-tip-border, #1a7f37)',
                    }}
                  >
                    <CheckCircle
                      size={14}
                      weight="duotone"
                      style={{ color: 'var(--callout-tip-border, #1a7f37)', flexShrink: 0 }}
                    />
                    <span>{adminSuccess}</span>
                  </div>
                )}

                {/* Collapsible Add User Form */}
                {showAddUser && (
                  <form
                    onSubmit={handleCreateUser}
                    style={{
                      ...CARD_STYLE,
                      borderColor: 'var(--accent-color)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        style={{
                          fontSize: '13px',
                          fontWeight: 600,
                          color: 'var(--heading-color, var(--text-color))',
                        }}
                      >
                        Create New User
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setShowAddUser(false)}
                        aria-label="Close add user form"
                        className="text-[var(--muted-text-color)]"
                      >
                        <X size={14} weight="bold" />
                      </Button>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                        gap: '10px',
                      }}
                    >
                      <div>
                        <label htmlFor={`${idPrefix}-add-username`} style={FIELD_LABEL_STYLE}>
                          Username
                        </label>
                        <Input
                          id={`${idPrefix}-add-username`}
                          type="text"
                          autoCapitalize="none"
                          spellCheck={false}
                          disabled={creatingUser}
                          value={newUsername}
                          onChange={(e) => setNewUsername(e.target.value)}
                          placeholder="alice.dev"
                          className="h-[34px]"
                        />
                      </div>

                      <div>
                        <label htmlFor={`${idPrefix}-add-display`} style={FIELD_LABEL_STYLE}>
                          Display Name (Optional)
                        </label>
                        <Input
                          id={`${idPrefix}-add-display`}
                          type="text"
                          disabled={creatingUser}
                          value={newUserDisplayName}
                          onChange={(e) => setNewUserDisplayName(e.target.value)}
                          placeholder="Alice Chen"
                          className="h-[34px]"
                        />
                      </div>

                      <div>
                        <label htmlFor={`${idPrefix}-add-pw`} style={FIELD_LABEL_STYLE}>
                          Password (min 6 chars)
                        </label>
                        <div className="relative">
                          <Input
                            id={`${idPrefix}-add-pw`}
                            type={showNewUserPw ? 'text' : 'password'}
                            autoComplete="new-password"
                            disabled={creatingUser}
                            value={newUserPassword}
                            onChange={(e) => setNewUserPassword(e.target.value)}
                            placeholder="••••••••"
                            className="h-[34px] pr-8"
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            tabIndex={-1}
                            onClick={() => setShowNewUserPw((v) => !v)}
                            aria-label={showNewUserPw ? 'Hide password' : 'Show password'}
                            className="absolute right-1 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                          >
                            {showNewUserPw ? (
                              <EyeSlash size={13} weight="regular" />
                            ) : (
                              <Eye size={13} weight="regular" />
                            )}
                          </Button>
                        </div>
                      </div>

                      <div>
                        <label htmlFor={`${idPrefix}-add-role`} style={FIELD_LABEL_STYLE}>
                          Role
                        </label>
                        <Select
                          value={newUserRole}
                          onValueChange={(value) => setNewUserRole(value as UserRole)}
                          disabled={creatingUser}
                        >
                          <SelectTrigger id={`${idPrefix}-add-role`} className="h-[34px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="user">User</SelectItem>
                            <SelectItem value="admin">Admin</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowAddUser(false)}
                        className="h-8 px-3 text-[12.5px] text-[var(--muted-text-color)]"
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={creatingUser}
                        className="h-8 px-3.5 text-[12.5px] font-semibold"
                      >
                        {creatingUser && (
                          <CircleNotch size={13} weight="bold" className="animate-spin" />
                        )}
                        <span>Create User</span>
                      </Button>
                    </div>
                  </form>
                )}

                {/* Users List / Table */}
                <div
                  style={{
                    border: '1px solid var(--border-color)',
                    borderRadius: '10px',
                    overflow: 'hidden',
                    backgroundColor: 'var(--panel-bg-color, var(--bg-color))',
                  }}
                >
                  {loadingUsers && users.length === 0 ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                        padding: '44px 16px',
                        fontSize: '13px',
                        color: 'var(--muted-text-color)',
                      }}
                    >
                      <CircleNotch size={15} weight="bold" className="animate-spin" />
                      Loading users...
                    </div>
                  ) : users.length === 0 ? (
                    <div
                      style={{
                        padding: '36px 16px',
                        textAlign: 'center',
                        fontSize: '13px',
                        color: 'var(--muted-text-color)',
                      }}
                    >
                      No users found.
                    </div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table
                        style={{
                          width: '100%',
                          borderCollapse: 'collapse',
                          fontSize: '12.5px',
                          minWidth: '640px',
                        }}
                      >
                        <thead>
                          <tr
                            style={{
                              backgroundColor: 'var(--table-header-bg, var(--side-bar-bg-color))',
                              borderBottom: '1px solid var(--border-color)',
                              textAlign: 'left',
                              color: 'var(--muted-text-color)',
                              fontSize: '11.5px',
                              fontWeight: 600,
                            }}
                          >
                            <th style={{ padding: '10px 14px' }}>User</th>
                            <th style={{ padding: '10px 10px', width: '115px' }}>Role</th>
                            <th style={{ padding: '10px 10px', width: '175px' }}>Status</th>
                            <th style={{ padding: '10px 10px', width: '115px' }}>Last Login</th>
                            <th style={{ padding: '10px 14px', width: '130px', textAlign: 'right' }}>
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {users.map((user) => {
                            const isSelf = user.id === currentUser.id;
                            const isBusy = Boolean(busyUserIds[user.id]);
                            const isResetting = resettingUserId === user.id;
                            const isConfirmingDelete = confirmDeleteUserId === user.id;

                            return (
                              <React.Fragment key={user.id}>
                                <tr
                                  style={{
                                    borderBottom:
                                      isResetting || isConfirmingDelete
                                        ? 'none'
                                        : '1px solid var(--subtle-border-color, var(--border-color))',
                                    opacity: isBusy ? 0.65 : 1,
                                  }}
                                >
                                  {/* User Identity */}
                                  <td style={{ padding: '10px 14px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                      <div
                                        aria-hidden="true"
                                        style={{
                                          width: '30px',
                                          height: '30px',
                                          borderRadius: '999px',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          backgroundColor: isSelf
                                            ? 'var(--active-item-bg)'
                                            : 'var(--hover-bg)',
                                          color: isSelf
                                            ? 'var(--accent-color)'
                                            : 'var(--heading-color, var(--text-color))',
                                          fontSize: '11px',
                                          fontWeight: 700,
                                          flexShrink: 0,
                                        }}
                                      >
                                        {getInitials(user.displayName, user.username)}
                                      </div>
                                      <div style={{ minWidth: 0 }}>
                                        <div
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '6px',
                                            fontWeight: 600,
                                            color: 'var(--heading-color, var(--text-color))',
                                          }}
                                        >
                                          <span
                                            style={{
                                              overflow: 'hidden',
                                              textOverflow: 'ellipsis',
                                              whiteSpace: 'nowrap',
                                            }}
                                          >
                                            {user.displayName || user.username}
                                          </span>
                                          {isSelf && (
                                            <span
                                              style={{
                                                fontSize: '10.5px',
                                                fontWeight: 600,
                                                padding: '1px 6px',
                                                borderRadius: '999px',
                                                backgroundColor: 'var(--active-item-bg)',
                                                color: 'var(--accent-color)',
                                                flexShrink: 0,
                                              }}
                                            >
                                              (You)
                                            </span>
                                          )}
                                        </div>
                                        <div
                                          style={{
                                            fontSize: '11.5px',
                                            fontFamily: 'var(--font-mono)',
                                            color: 'var(--muted-text-color)',
                                          }}
                                        >
                                          @{user.username}
                                        </div>
                                      </div>
                                    </div>
                                  </td>

                                  {/* Role Selector */}
                                  <td style={{ padding: '10px 10px' }}>
                                    <Select
                                      value={user.role}
                                      onValueChange={(value) =>
                                        void handleChangeRole(user, value as UserRole)
                                      }
                                      disabled={isSelf || isBusy}
                                    >
                                      <SelectTrigger
                                        aria-label={`Role for ${user.username}`}
                                        className="h-7 w-[94px] px-2 text-xs"
                                      >
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="user">User</SelectItem>
                                        <SelectItem value="admin">Admin</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </td>

                                  {/* Status Pill + Toggle */}
                                  <td style={{ padding: '10px 10px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                      <span
                                        style={{
                                          display: 'inline-flex',
                                          alignItems: 'center',
                                          gap: '4px',
                                          fontSize: '11px',
                                          fontWeight: 600,
                                          padding: '2px 8px',
                                          borderRadius: '999px',
                                          backgroundColor: user.disabled
                                            ? 'var(--callout-caution-bg, rgba(207,34,46,0.1))'
                                            : 'var(--callout-tip-bg, rgba(26,127,55,0.12))',
                                          border: user.disabled
                                            ? '1px solid var(--callout-caution-border, #cf222e)'
                                            : '1px solid var(--callout-tip-border, #1a7f37)',
                                          color: user.disabled
                                            ? 'var(--callout-caution-border, #cf222e)'
                                            : 'var(--callout-tip-border, #1a7f37)',
                                        }}
                                      >
                                        {user.disabled ? 'Disabled' : 'Active'}
                                      </span>

                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        disabled={isSelf || isBusy}
                                        onClick={() => void handleToggleDisabled(user)}
                                        title={
                                          isSelf
                                            ? 'Cannot disable your own account'
                                            : user.disabled
                                              ? 'Enable user'
                                              : 'Disable user'
                                        }
                                        className="text-[var(--muted-text-color)]"
                                      >
                                        {user.disabled ? (
                                          <>
                                            <UserCheck size={11} weight="regular" />
                                            <span>Enable</span>
                                          </>
                                        ) : (
                                          <>
                                            <UserMinus size={11} weight="regular" />
                                            <span>Disable</span>
                                          </>
                                        )}
                                      </Button>
                                    </div>
                                  </td>

                                  {/* Last Login */}
                                  <td
                                    style={{
                                      padding: '10px 10px',
                                      color: 'var(--muted-text-color)',
                                      fontSize: '12px',
                                      whiteSpace: 'nowrap',
                                    }}
                                    title={formatFullTimestamp(user.lastLoginAt)}
                                  >
                                    {formatRelativeTime(user.lastLoginAt)}
                                  </td>

                                  {/* Actions */}
                                  <td style={{ padding: '10px 14px', textAlign: 'right' }}>
                                    <div className="inline-flex items-center gap-1.5">
                                      <Button
                                        type="button"
                                        variant={isResetting ? 'secondary' : 'outline'}
                                        size="sm"
                                        disabled={isBusy}
                                        onClick={() => {
                                          setConfirmDeleteUserId(null);
                                          if (isResetting) {
                                            setResettingUserId(null);
                                            setResetPasswordValue('');
                                          } else {
                                            setResettingUserId(user.id);
                                            setResetPasswordValue('');
                                            setShowResetPw(false);
                                          }
                                        }}
                                        title="Reset password"
                                        aria-label={`Reset password for ${user.username}`}
                                        className={cn(
                                          'h-7 px-2 text-[11.5px]',
                                          isResetting &&
                                            'border-[var(--accent-color)] bg-[var(--active-item-bg)] text-[var(--accent-color)] hover:bg-[var(--active-item-bg)]'
                                        )}
                                      >
                                        <Key size={12} weight="regular" />
                                        <span>Reset</span>
                                      </Button>

                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="icon"
                                        disabled={isSelf || isBusy}
                                        onClick={() => {
                                          setResettingUserId(null);
                                          setResetPasswordValue('');
                                          setConfirmDeleteUserId(
                                            isConfirmingDelete ? null : user.id
                                          );
                                        }}
                                        title={
                                          isSelf
                                            ? 'Cannot delete your own account'
                                            : `Delete @${user.username}`
                                        }
                                        aria-label={`Delete ${user.username}`}
                                        className={cn(
                                          !isSelf && 'text-[var(--callout-caution-border,#cf222e)]',
                                          isConfirmingDelete &&
                                            'border-[var(--callout-caution-border,#cf222e)] bg-[var(--callout-caution-bg,rgba(207,34,46,0.1))]'
                                        )}
                                      >
                                        <Trash size={13} weight="regular" />
                                      </Button>
                                    </div>
                                  </td>
                                </tr>

                                {/* Inline Reset Password Bar */}
                                {isResetting && (
                                  <tr
                                    style={{
                                      borderBottom:
                                        '1px solid var(--subtle-border-color, var(--border-color))',
                                      backgroundColor: 'var(--side-bar-bg-color, var(--hover-bg))',
                                    }}
                                  >
                                    <td colSpan={5} style={{ padding: '10px 14px' }}>
                                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                                        <span className="text-xs font-medium text-[var(--text-color)]">
                                          Set new password for{' '}
                                          <strong style={{ fontFamily: 'var(--font-mono)' }}>
                                            @{user.username}
                                          </strong>
                                        </span>
                                        <div className="flex items-center gap-1.5">
                                          <div className="relative">
                                            <Input
                                              type={showResetPw ? 'text' : 'password'}
                                              autoFocus
                                              value={resetPasswordValue}
                                              onChange={(e) => setResetPasswordValue(e.target.value)}
                                              onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                  e.preventDefault();
                                                  void handleConfirmResetPassword(user);
                                                }
                                              }}
                                              placeholder="New password (min 6)"
                                              className="h-[29px] w-[200px] pr-7 text-xs"
                                            />
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              size="icon-sm"
                                              tabIndex={-1}
                                              onClick={() => setShowResetPw((v) => !v)}
                                              aria-label={
                                                showResetPw ? 'Hide password' : 'Show password'
                                              }
                                              className="absolute right-0.5 top-1/2 h-[22px] w-[22px] -translate-y-1/2 text-[var(--muted-text-color)]"
                                            >
                                              {showResetPw ? (
                                                <EyeSlash size={12} weight="regular" />
                                              ) : (
                                                <Eye size={12} weight="regular" />
                                              )}
                                            </Button>
                                          </div>
                                          <Button
                                            type="button"
                                            variant="primary"
                                            size="sm"
                                            disabled={isBusy || resetPasswordValue.length < 6}
                                            onClick={() => void handleConfirmResetPassword(user)}
                                            className="h-[29px] px-2.5 text-xs font-semibold"
                                          >
                                            Confirm
                                          </Button>
                                          <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            onClick={() => {
                                              setResettingUserId(null);
                                              setResetPasswordValue('');
                                            }}
                                            className="h-[29px] px-2.5 text-xs text-[var(--muted-text-color)]"
                                          >
                                            Cancel
                                          </Button>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}

                                {/* Inline Delete Confirmation Bar */}
                                {isConfirmingDelete && (
                                  <tr
                                    style={{
                                      borderBottom:
                                        '1px solid var(--subtle-border-color, var(--border-color))',
                                      backgroundColor:
                                        'var(--callout-caution-bg, rgba(207, 34, 46, 0.08))',
                                    }}
                                  >
                                    <td colSpan={5} style={{ padding: '10px 14px' }}>
                                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                                        <span className="text-xs text-[var(--text-color)]">
                                          Permanently delete account{' '}
                                          <strong style={{ fontFamily: 'var(--font-mono)' }}>
                                            @{user.username}
                                          </strong>
                                          ? Active sessions will be revoked immediately.
                                        </span>
                                        <div className="flex gap-1.5">
                                          <Button
                                            type="button"
                                            variant="destructive"
                                            size="sm"
                                            disabled={isBusy}
                                            onClick={() => void handleConfirmDeleteUser(user)}
                                            className="h-7 px-2.5 text-xs font-semibold"
                                          >
                                            Delete User
                                          </Button>
                                          <Button
                                            type="button"
                                            variant="default"
                                            size="sm"
                                            onClick={() => setConfirmDeleteUserId(null)}
                                            className="h-7 px-2.5 text-xs"
                                          >
                                            Cancel
                                          </Button>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </TabsContent>
          )}

          {/* Tab 4: Admin Scheduled Server Backups to OSS */}
          {isAdmin && (
            <TabsContent
              value="backups"
              className="flex-1 min-h-0 overflow-y-auto p-[18px] data-[state=inactive]:hidden"
            >
              <AdminBackupPanel />
            </TabsContent>
          )}

          {/* Tab 5: Admin AI Provider, Model & Slot Routing Configuration */}
          {isAdmin && (
            <TabsContent
              value="ai"
              className="flex-1 min-h-0 overflow-y-auto p-[18px] data-[state=inactive]:hidden"
            >
              <AdminAiPanel />
            </TabsContent>
          )}
        </Tabs>

        {/* Footer */}
        <DialogFooter className="shrink-0">
          <DialogClose asChild>
            <Button type="button" variant="default" size="sm">
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
