import React, { useEffect, useId, useState } from 'react';
import {
  ArrowRight,
  CircleNotch,
  Eye,
  EyeSlash,
  Globe,
  LockKey,
  ShieldCheck,
  UserCircle,
  UserPlus,
  WarningCircle,
} from '@phosphor-icons/react';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { authApi, type AuthUser } from '@/store/authApi';
import { LOCALE_OPTIONS, useI18n, type Locale } from '@/i18n';

export interface AuthScreenProps {
  needsSetup: boolean;
  allowRegistration: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

type AuthMode = 'login' | 'register';

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

const LABEL_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  fontSize: '12.5px',
  fontWeight: 600,
  color: 'var(--heading-color, var(--text-color))',
  marginBottom: '6px',
};

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsSetup,
  allowRegistration,
  onAuthenticated,
}) => {
  const { locale, setLocale, t } = useI18n();
  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idPrefix = useId();
  const isRegistering = needsSetup || (allowRegistration && mode === 'register');

  useEffect(() => {
    if (!allowRegistration && mode === 'register') {
      setMode('login');
    }
  }, [allowRegistration, mode]);

  const switchMode = (next: AuthMode) => {
    if (next === mode || submitting) return;
    setMode(next);
    setError(null);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setShowConfirmPassword(false);
  };

  const validate = (): string | null => {
    const trimmedUser = username.trim();
    if (!trimmedUser) {
      return 'Please enter your username.';
    }
    if (isRegistering) {
      if (trimmedUser.length < 2 || trimmedUser.length > 32) {
        return 'Username must be between 2 and 32 characters.';
      }
      if (!USERNAME_PATTERN.test(trimmedUser)) {
        return 'Username may only contain letters, numbers, dots (.), underscores (_), and hyphens (-).';
      }
    }
    if (!password) {
      return 'Please enter your password.';
    }
    if (isRegistering && password.length < 6) {
      return 'Password must be at least 6 characters long.';
    }
    if (isRegistering && password !== confirmPassword) {
      return 'Passwords do not match.';
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const normalizedUsername = username.trim();
      const user = isRegistering
        ? await authApi.register({
            username: normalizedUsername,
            password,
            displayName: displayName.trim() || undefined,
          })
        : await authApi.login(normalizedUsername, password);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const passwordMismatch =
    isRegistering && confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <div
      style={{
        minHeight: 'var(--app-height, 100dvh)',
        height: '100%',
        width: '100%',
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding:
          'calc(56px + env(safe-area-inset-top, 0px)) 16px calc(32px + env(safe-area-inset-bottom, 0px))',
        backgroundColor: 'var(--bg-color)',
        color: 'var(--text-color)',
        fontFamily: 'var(--font-body)',
        position: 'relative',
      }}
    >
      {/* Top-right Language Switcher */}
      <div
        style={{
          position: 'absolute',
          top: 'calc(14px + env(safe-area-inset-top, 0px))',
          right: '16px',
        }}
      >
        <Select
          value={locale}
          onValueChange={(value) => setLocale(value as Locale)}
        >
          <SelectTrigger
            aria-label="Language"
            className="h-8 w-auto min-w-[116px] gap-1.5 rounded-lg bg-[var(--panel-bg-color)] px-2.5 text-xs shadow-xs"
          >
            <Globe size={14} weight="duotone" className="shrink-0 text-[var(--muted-text-color)]" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {LOCALE_OPTIONS.map((opt) => (
              <SelectItem key={opt.code} value={opt.code}>
                {opt.nativeLabel}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div
        style={{
          width: 'min(420px, 100%)',
          display: 'flex',
          flexDirection: 'column',
          gap: '22px',
        }}
      >
        {/* Minimalist TypoMark Branding */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: '10px',
          }}
        >
          <div
            aria-hidden="true"
            style={{
              width: '46px',
              height: '46px',
              borderRadius: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'var(--panel-bg-color)',
              border: '1px solid var(--border-color)',
              boxShadow: 'var(--shadow-sm, 0 1px 2px rgba(0,0,0,0.06))',
              color: 'var(--accent-color)',
              fontFamily: 'var(--font-heading, var(--font-body))',
              fontSize: '20px',
              fontWeight: 700,
              letterSpacing: '-0.04em',
              userSelect: 'none',
            }}
          >
            T
            <span
              style={{
                fontSize: '12px',
                fontWeight: 600,
                opacity: 0.72,
                marginLeft: '1px',
                transform: 'translateY(2px)',
              }}
            >
              M
            </span>
          </div>
          <div>
            <h1
              style={{
                margin: 0,
                fontSize: '22px',
                fontWeight: 600,
                letterSpacing: '-0.02em',
                color: 'var(--heading-color, var(--text-color))',
                fontFamily: 'var(--font-heading, var(--font-body))',
              }}
            >
              OhMyMarkdown
            </h1>
            <p
              style={{
                margin: '4px 0 0',
                fontSize: '13px',
                color: 'var(--muted-text-color)',
                letterSpacing: '0.01em',
              }}
            >
              {t('auth.subtitle')}
            </p>
          </div>
        </div>

        {/* Auth Card */}
        <div
          style={{
            backgroundColor: 'var(--panel-bg-color)',
            border: '1px solid var(--border-color)',
            borderRadius: '14px',
            boxShadow: 'var(--shadow-md, 0 4px 16px rgba(0,0,0,0.1))',
            padding: '26px 26px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '18px',
          }}
        >
          {/* Mode Header or Tabs */}
          {needsSetup ? (
            <div
              role="status"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                padding: '12px 13px',
                borderRadius: '10px',
                backgroundColor: 'var(--callout-note-bg, var(--active-item-bg))',
                border: '1px solid var(--callout-note-border, var(--accent-color))',
              }}
            >
              <ShieldCheck
                size={18}
                weight="duotone"
                style={{
                  color: 'var(--callout-note-border, var(--accent-color))',
                  flexShrink: 0,
                  marginTop: '1px',
                }}
              />
              <div style={{ fontSize: '12.5px', lineHeight: 1.5 }}>
                <div
                  style={{
                    fontWeight: 600,
                    color: 'var(--heading-color, var(--text-color))',
                    marginBottom: '2px',
                  }}
                >
                  {t('auth.setupTitle')}
                </div>
                <div style={{ color: 'var(--muted-text-color)' }}>
                  {t('auth.setupBanner')}
                </div>
              </div>
            </div>
          ) : allowRegistration ? (
            <Tabs
              value={mode}
              onValueChange={(value) => switchMode(value as AuthMode)}
            >
              <TabsList
                aria-label="Authentication mode"
                className="grid w-full grid-cols-2"
              >
                <TabsTrigger value="login" disabled={submitting} className="h-8 text-[13px]">
                  {t('auth.signIn')}
                </TabsTrigger>
                <TabsTrigger value="register" disabled={submitting} className="h-8 text-[13px]">
                  {t('auth.createAccount')}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <LockKey size={16} weight="duotone" style={{ color: 'var(--accent-color)' }} />
              <span
                style={{
                  fontSize: '15px',
                  fontWeight: 600,
                  color: 'var(--heading-color, var(--text-color))',
                }}
              >
                {t('auth.signIn')}
              </span>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '8px',
                fontSize: '12.5px',
                lineHeight: 1.45,
                backgroundColor: 'var(--callout-caution-bg, rgba(207, 34, 46, 0.1))',
                border: '1px solid var(--callout-caution-border, #cf222e)',
                color: 'var(--text-color)',
              }}
            >
              <WarningCircle
                size={15}
                weight="duotone"
                style={{
                  color: 'var(--callout-caution-border, #cf222e)',
                  flexShrink: 0,
                  marginTop: '1px',
                }}
              />
              <span>{error}</span>
            </div>
          )}

          {/* Form */}
          <form
            onSubmit={handleSubmit}
            noValidate
            style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            {/* Username */}
            <div>
              <label htmlFor={`${idPrefix}-username`} style={LABEL_STYLE}>
                <span>Username</span>
                {isRegistering && (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 400,
                      fontFamily: 'var(--font-mono)',
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    a-z, 0-9, ., _, -
                  </span>
                )}
              </label>
              <div className="relative">
                <UserCircle
                  size={15}
                  weight="regular"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                />
                <Input
                  id={`${idPrefix}-username`}
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus
                  disabled={submitting}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={needsSetup ? 'admin' : 'your.username'}
                  className="h-[42px] rounded-lg pl-[34px] text-[16px] sm:text-[14px]"
                />
              </div>
            </div>

            {/* Display Name (Setup / Register only) */}
            {isRegistering && (
              <div>
                <label htmlFor={`${idPrefix}-display-name`} style={LABEL_STYLE}>
                  <span>Display Name</span>
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 400,
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    Optional
                  </span>
                </label>
                <Input
                  id={`${idPrefix}-display-name`}
                  type="text"
                  autoComplete="name"
                  disabled={submitting}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={needsSetup ? 'Workspace Admin' : 'Jane Doe'}
                  className="h-[42px] rounded-lg px-3 text-[16px] sm:text-[14px]"
                />
              </div>
            )}

            {/* Password */}
            <div>
              <label htmlFor={`${idPrefix}-password`} style={LABEL_STYLE}>
                <span>Password</span>
                {isRegistering && (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 400,
                      color: 'var(--muted-text-color)',
                    }}
                  >
                    Min 6 characters
                  </span>
                )}
              </label>
              <div className="relative">
                <LockKey
                  size={15}
                  weight="regular"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                />
                <Input
                  id={`${idPrefix}-password`}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isRegistering ? 'new-password' : 'current-password'}
                  disabled={submitting}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="••••••••"
                  className="h-[42px] rounded-lg pl-[34px] pr-[38px] text-[16px] sm:text-[14px]"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  tabIndex={-1}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                >
                  {showPassword ? (
                    <EyeSlash size={15} weight="regular" />
                  ) : (
                    <Eye size={15} weight="regular" />
                  )}
                </Button>
              </div>
            </div>

            {/* Confirm Password (Setup / Register only) */}
            {isRegistering && (
              <div>
                <label htmlFor={`${idPrefix}-confirm-password`} style={LABEL_STYLE}>
                  <span>Confirm Password</span>
                  {passwordMismatch && (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 500,
                        color: 'var(--callout-caution-border, #cf222e)',
                      }}
                    >
                      Does not match
                    </span>
                  )}
                </label>
                <div className="relative">
                  <LockKey
                    size={15}
                    weight="regular"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                  />
                  <Input
                    id={`${idPrefix}-confirm-password`}
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    disabled={submitting}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Re-enter password"
                    className={cn(
                      'h-[42px] rounded-lg pl-[34px] pr-[38px] text-[16px] sm:text-[14px]',
                      passwordMismatch &&
                        'border-[var(--callout-caution-border,#cf222e)] focus-visible:border-[var(--callout-caution-border,#cf222e)]'
                    )}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    tabIndex={-1}
                    aria-label={
                      showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                    }
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--muted-text-color)]"
                  >
                    {showConfirmPassword ? (
                      <EyeSlash size={15} weight="regular" />
                    ) : (
                      <Eye size={15} weight="regular" />
                    )}
                  </Button>
                </div>
              </div>
            )}

            {/* Submit Button */}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={submitting}
              className="mt-1 h-10 w-full rounded-lg text-[13.5px] font-semibold"
            >
              {submitting ? (
                <>
                  <CircleNotch size={15} weight="bold" className="animate-spin" />
                  <span>
                    {needsSetup
                      ? 'Initializing Workspace...'
                      : isRegistering
                        ? 'Creating Account...'
                        : 'Signing In...'}
                  </span>
                </>
              ) : needsSetup ? (
                <>
                  <ShieldCheck size={15} weight="duotone" />
                  <span>{t('auth.submitSetup')}</span>
                </>
              ) : isRegistering ? (
                <>
                  <UserPlus size={15} weight="duotone" />
                  <span>{t('auth.submitSignUp')}</span>
                </>
              ) : (
                <>
                  <span>{t('auth.submitSignIn')}</span>
                  <ArrowRight size={15} weight="bold" />
                </>
              )}
            </Button>
          </form>

          {/* Subtle Footer Note when Public Registration is Disabled */}
          {!needsSetup && !allowRegistration && (
            <div
              style={{
                paddingTop: '12px',
                borderTop: '1px solid var(--subtle-border-color, var(--border-color))',
                textAlign: 'center',
                fontSize: '12px',
                lineHeight: 1.5,
                color: 'var(--muted-text-color)',
              }}
            >
              {t('auth.registrationDisabled')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
