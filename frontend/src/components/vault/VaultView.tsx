import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FigmaIcon } from '../common/FigmaIcon';
import { apiClient } from '../../api/client';
import { AuthUser, VaultEncryptResult, VaultItem } from '../../api/types';

interface VaultViewProps {
  token: string | null;
  user: AuthUser;
  onNotice: (message: string) => void;
}

type VaultTab = 'encrypt' | 'decrypt' | 'vault';

const formatBytes = (bytes?: number) => {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i] || 'B'}`;
};

const formatDate = (val?: string | null) => {
  if (!val) return '—';
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
};

const passwordScore = (value: string): { score: number; label: string; color: string } => {
  let score = 0;
  if (value.length >= 6) score += 1;
  if (value.length >= 10) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value)) score += 1;
  if (/[^A-Za-z0-9]/.test(value)) score += 1;
  const capped = Math.min(score, 4);
  if (capped <= 1) return { score: capped, label: 'Weak', color: '#f43f5e' };
  if (capped === 2) return { score: capped, label: 'Fair', color: '#f59e0b' };
  if (capped === 3) return { score: capped, label: 'Strong', color: '#38bdf8' };
  return { score: capped, label: 'Excellent', color: '#34d399' };
};

const triggerBlobDownload = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
};

const copyToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
};

const formatKeyInput = (raw: string) => {
  let clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.startsWith('FXK')) clean = clean.slice(3);
  clean = clean.slice(0, 16);
  const groups = clean.match(/.{1,4}/g) || [];
  return clean.length > 0 ? `FXK-${groups.join('-')}` : '';
};

export const VaultView: React.FC<VaultViewProps> = ({ token, user, onNotice }) => {
  const [tab, setTab] = useState<VaultTab>('encrypt');
  const [items, setItems] = useState<VaultItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  // ── Encrypt state ──────────────────────────────────────────────────────────
  const [encFile, setEncFile] = useState<File | null>(null);
  const [encDragOver, setEncDragOver] = useState(false);
  const [encPassword, setEncPassword] = useState('');
  const [encConfirm, setEncConfirm] = useState('');
  const [showEncPassword, setShowEncPassword] = useState(false);
  const [encNote, setEncNote] = useState('');
  const [encrypting, setEncrypting] = useState(false);
  const [encError, setEncError] = useState('');
  const [encResult, setEncResult] = useState<VaultEncryptResult | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedBundle, setCopiedBundle] = useState(false);
  const [downloadingEnc, setDownloadingEnc] = useState(false);
  const encInputRef = useRef<HTMLInputElement>(null);

  // ── Decrypt state ──────────────────────────────────────────────────────────
  const [decSource, setDecSource] = useState<'vault' | 'upload'>('upload');
  const [decVaultUid, setDecVaultUid] = useState('');
  const [decFile, setDecFile] = useState<File | null>(null);
  const [decDragOver, setDecDragOver] = useState(false);
  const [decKey, setDecKey] = useState('');
  const [verifyingKey, setVerifyingKey] = useState(false);
  const [verifiedInfo, setVerifiedInfo] = useState<{ vault_uid: string; filename: string } | null>(null);
  const [decPassword, setDecPassword] = useState('');
  const [showDecPassword, setShowDecPassword] = useState(false);
  const [decrypting, setDecrypting] = useState(false);
  const [decError, setDecError] = useState('');
  const [decSuccess, setDecSuccess] = useState<{ filename: string; size: number } | null>(null);
  const decFileInputRef = useRef<HTMLInputElement>(null);

  const strength = useMemo(() => passwordScore(encPassword), [encPassword]);
  const decKeyComplete = formatKeyInput(decKey).replace(/-/g, '').length === 19; // FXK + 16 chars

  const loadItems = useCallback(async () => {
    setLoadingItems(true);
    try {
      const list = await apiClient.getVaultItems(token);
      setItems(list);
    } catch (err: any) {
      if (String(err?.message || '').toLowerCase().includes('authentication')) {
        onNotice('Session expired. Please sign in again.');
      }
    } finally {
      setLoadingItems(false);
    }
  }, [token, onNotice]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  // ── Encrypt handlers ───────────────────────────────────────────────────────

  const pickEncFile = (file: File | null | undefined) => {
    if (!file) return;
    setEncFile(file);
    setEncError('');
    setEncResult(null);
  };

  const handleEncrypt = async (e: React.FormEvent) => {
    e.preventDefault();
    setEncError('');
    if (!encFile) {
      setEncError('Choose a file to encrypt first.');
      return;
    }
    if (encPassword.length < 6) {
      setEncError('Share password must be at least 6 characters long.');
      return;
    }
    if (encPassword !== encConfirm) {
      setEncError('Passwords do not match.');
      return;
    }
    setEncrypting(true);
    try {
      const result = await apiClient.encryptToVault(encFile, encPassword, encNote.trim() || undefined, token);
      setEncResult(result);
      setEncPassword('');
      setEncConfirm('');
      setEncNote('');
      onNotice(`Encrypted "${result.item.filename}" successfully`);
      loadItems();
    } catch (err: any) {
      setEncError(err?.message || 'Encryption failed. Please try again.');
    } finally {
      setEncrypting(false);
    }
  };

  const resetEncrypt = () => {
    setEncFile(null);
    setEncPassword('');
    setEncConfirm('');
    setEncNote('');
    setEncError('');
    setEncResult(null);
    setCopiedKey(false);
    setCopiedBundle(false);
  };

  const handleDownloadEncrypted = async (vaultUid: string) => {
    setDownloadingEnc(true);
    try {
      const { blob, filename } = await apiClient.downloadVaultBlob(vaultUid, token);
      triggerBlobDownload(blob, filename);
      onNotice('Encrypted .html file downloaded — recipient opens it in any browser');
    } catch (err: any) {
      onNotice(err?.message || 'Could not download encrypted file');
    } finally {
      setDownloadingEnc(false);
    }
  };

  const handleCopyKey = async () => {
    if (!encResult) return;
    const ok = await copyToClipboard(encResult.decryption_key);
    if (ok) {
      setCopiedKey(true);
      onNotice('Decryption key copied to clipboard');
      setTimeout(() => setCopiedKey(false), 2000);
    } else {
      onNotice('Could not access clipboard — select and copy manually');
    }
  };

  const handleCopyBundle = async () => {
    if (!encResult) return;
    const bundle = [
      `FILE XTRACTOR — Secure Share Package`,
      `File: ${encResult.item.filename} (${formatBytes(encResult.item.size_bytes)})`,
      `Encrypted share file: ${encResult.item.filename}.html`,
      `Vault ID: ${encResult.item.vault_uid}`,
      `Decryption Key (in-app only): ${encResult.decryption_key}`,
      `Password: (shared separately)`,
      ``,
      `Recipient instructions:`,
      `1. Open the .html file in any browser.`,
      `2. Enter the password you received separately (2 attempts).`,
      `3. The original file decrypts and downloads automatically.`,
    ].join('\n');
    const ok = await copyToClipboard(bundle);
    if (ok) {
      setCopiedBundle(true);
      onNotice('Share package copied (password intentionally excluded)');
      setTimeout(() => setCopiedBundle(false), 2000);
    }
  };

  // ── Decrypt handlers ───────────────────────────────────────────────────────

  const startDecryptFromVault = (item: VaultItem) => {
    setDecSource('vault');
    setDecVaultUid(item.vault_uid);
    setVerifiedInfo(null);
    setDecKey('');
    setDecPassword('');
    setDecError('');
    setDecSuccess(null);
    setTab('decrypt');
  };

  const handleVerifyKey = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setDecError('');
    setDecSuccess(null);
    setVerifiedInfo(null);

    if (!decKeyComplete) {
      setDecError('Enter the full 16-character decryption key (FXK-XXXX-XXXX-XXXX-XXXX).');
      return;
    }
    if (decSource === 'vault' && !decVaultUid) {
      setDecError('Select an encrypted item from your vault.');
      return;
    }
    if (decSource === 'upload' && !decFile) {
      setDecError('Upload the encrypted .html or .fxvault file you received.');
      return;
    }

    setVerifyingKey(true);
    try {
      const info = await apiClient.verifyVaultKey(
        decKey,
        { vaultUid: decSource === 'vault' ? decVaultUid : undefined, file: decSource === 'upload' ? decFile : null },
        token
      );
      setVerifiedInfo({ vault_uid: info.vault_uid, filename: info.filename });
      onNotice('Step 1 verified — decryption key accepted');
    } catch (err: any) {
      setDecError(err?.message || 'Key verification failed.');
    } finally {
      setVerifyingKey(false);
    }
  };

  const handleDecrypt = async (e: React.FormEvent) => {
    e.preventDefault();
    setDecError('');
    if (!verifiedInfo) {
      setDecError('Verify the decryption key first.');
      return;
    }
    if (!decPassword) {
      setDecError('Enter the share password to complete verification.');
      return;
    }
    setDecrypting(true);
    try {
      const { blob, filename } = await apiClient.decryptVault(
        decKey,
        decPassword,
        { vaultUid: decSource === 'vault' ? decVaultUid : undefined, file: decSource === 'upload' ? decFile : null },
        token
      );
      triggerBlobDownload(blob, filename);
      setDecSuccess({ filename, size: blob.size });
      setDecPassword('');
      onNotice(`Decrypted "${filename}" and started download`);
      loadItems();
    } catch (err: any) {
      setDecError(err?.message || 'Decryption failed.');
    } finally {
      setDecrypting(false);
    }
  };

  const resetDecrypt = () => {
    setDecVaultUid('');
    setDecFile(null);
    setDecKey('');
    setDecPassword('');
    setDecError('');
    setVerifiedInfo(null);
    setDecSuccess(null);
  };

  const handleDeleteItem = async (item: VaultItem) => {
    try {
      await apiClient.deleteVaultItem(item.vault_uid, token);
      setItems((prev) => prev.filter((it) => it.vault_uid !== item.vault_uid));
      if (decVaultUid === item.vault_uid) resetDecrypt();
      onNotice(`Removed "${item.filename}" from vault`);
    } catch (err: any) {
      onNotice(err?.message || 'Could not delete vault item');
    }
  };

  return (
    <section className="vault-panel">
      {/* Header */}
      <div className="vault-head">
        <div>
          <span className="eyebrow">Encrypted Sharing Vault</span>
          <h2>Secure File Exchange</h2>
          <p>
            Encrypt any file with AES-256-GCM, share the encrypted container, and release the
            decryption key + password as a two-step handshake.
          </p>
        </div>
        <div className="vault-user-pill" title="Signed in user">
          <span className="vault-avatar">{(user.display_name || user.username).slice(0, 1).toUpperCase()}</span>
          <div>
            <strong>{user.display_name || user.username}</strong>
            <small>@{user.username} · {user.role}</small>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="vault-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'encrypt'}
          className={tab === 'encrypt' ? 'active' : ''}
          onClick={() => setTab('encrypt')}
        >
          <FigmaIcon name="fileLock" size={15} />
          Encrypt &amp; Share
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'decrypt'}
          className={tab === 'decrypt' ? 'active' : ''}
          onClick={() => setTab('decrypt')}
        >
          <FigmaIcon name="unlock" size={15} />
          Decrypt
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'vault'}
          className={tab === 'vault' ? 'active' : ''}
          onClick={() => {
            setTab('vault');
            loadItems();
          }}
        >
          <FigmaIcon name="shield" size={15} />
          My Vault
          <small>{items.length}</small>
        </button>
      </div>

      {/* ── ENCRYPT TAB ─────────────────────────────────────────────────────── */}
      {tab === 'encrypt' && (
        <div className="vault-body">
          {encResult ? (
            <div className="vault-result">
              <div className="vault-result-head">
                <span className="vault-success-icon"><FigmaIcon name="shieldCheck" size={22} /></span>
                <div>
                  <h3>File encrypted successfully</h3>
                  <p>
                    {encResult.item.filename} · {formatBytes(encResult.item.size_bytes)} →{' '}
                    {formatBytes(encResult.item.encrypted_size)} encrypted container
                  </p>
                </div>
              </div>

              <div className="vault-key-box">
                <div className="vault-key-label">
                  <span><FigmaIcon name="key" size={14} /> Step 1 · Decryption Key</span>
                  <em>Shown only once — save it now</em>
                </div>
                <div className="vault-key-value">
                  <code>{encResult.decryption_key}</code>
                  <button type="button" onClick={handleCopyKey} title="Copy decryption key">
                    <FigmaIcon name={copiedKey ? 'check' : 'copy'} size={15} />
                    {copiedKey ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              <div className="vault-handshake">
                {encResult.instructions.map((line, idx) => (
                  <div key={idx}>
                    <span>{idx + 1}</span>
                    <p>{line}</p>
                  </div>
                ))}
              </div>

              <div className="vault-result-actions">
                <button
                  type="button"
                  className="vault-btn primary"
                  onClick={() => handleDownloadEncrypted(encResult.item.vault_uid)}
                  disabled={downloadingEnc}
                >
                  <FigmaIcon name="download" size={15} />
                  {downloadingEnc ? 'Preparing...' : 'Download encrypted .html'}
                </button>
                <button type="button" className="vault-btn" onClick={handleCopyBundle}>
                  <FigmaIcon name={copiedBundle ? 'check' : 'copy'} size={15} />
                  {copiedBundle ? 'Copied share package' : 'Copy share package'}
                </button>
                <button type="button" className="vault-btn ghost" onClick={resetEncrypt}>
                  <FigmaIcon name="plus" size={15} />
                  Encrypt another file
                </button>
              </div>

              <p className="vault-fineprint">
                <FigmaIcon name="alert" size={13} />
                Anyone with the .html file and the password can open this file. The recipient
                enters the password in their browser (2 attempts). Share the password over a
                separate channel.
              </p>
            </div>
          ) : (
            <form onSubmit={handleEncrypt} className="vault-grid">
              <div className="vault-col">
                <div
                  className={`vault-dropzone ${encDragOver ? 'dragover' : ''} ${encFile ? 'has-file' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setEncDragOver(true);
                  }}
                  onDragLeave={() => setEncDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setEncDragOver(false);
                    pickEncFile(e.dataTransfer.files?.[0]);
                  }}
                  onClick={() => encInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') encInputRef.current?.click();
                  }}
                >
                  <input
                    ref={encInputRef}
                    type="file"
                    className="visually-hidden"
                    onChange={(e) => pickEncFile(e.target.files?.[0])}
                  />
                  {encFile ? (
                    <>
                      <span className="vault-drop-icon"><FigmaIcon name="file" size={26} /></span>
                      <strong>{encFile.name}</strong>
                      <small>
                        {formatBytes(encFile.size)} · any file type supported
                      </small>
                      <button
                        type="button"
                        className="vault-drop-replace"
                        onClick={(e) => {
                          e.stopPropagation();
                          encInputRef.current?.click();
                        }}
                      >
                        Choose a different file
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="vault-drop-icon"><FigmaIcon name="upload" size={26} /></span>
                      <strong>Drop any file here, or click to browse</strong>
                      <small>PDF · DOCX · XLSX · images · video · audio · archives · any extension</small>
                    </>
                  )}
                </div>

                <div className="vault-info-cards">
                  <div>
                    <span><FigmaIcon name="lock" size={14} /></span>
                    <div>
                      <strong>AES-256-GCM</strong>
                      <small>Authenticated encryption with random 256-bit key per file.</small>
                    </div>
                  </div>
                  <div>
                    <span><FigmaIcon name="key" size={14} /></span>
                    <div>
                      <strong>scrypt key wrapping</strong>
                      <small>Password derives a memory-hard key that wraps the file key.</small>
                    </div>
                  </div>
                </div>
              </div>

              <div className="vault-col">
                <div className="vault-card">
                  <h4>Set share protection</h4>

                  {encError && (
                    <div className="auth-error" role="alert">
                      <FigmaIcon name="alert" size={15} />
                      <span>{encError}</span>
                    </div>
                  )}

                  <label className="auth-field">
                    <span>Step 2 · Share password</span>
                    <div className="auth-input-wrap">
                      <FigmaIcon name="lock" size={15} />
                      <input
                        type={showEncPassword ? 'text' : 'password'}
                        value={encPassword}
                        onChange={(e) => setEncPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        autoComplete="new-password"
                      />
                      <button
                        type="button"
                        className="auth-eye"
                        onClick={() => setShowEncPassword((v) => !v)}
                        title={showEncPassword ? 'Hide password' : 'Show password'}
                      >
                        <FigmaIcon name={showEncPassword ? 'eyeOff' : 'eye'} size={15} />
                      </button>
                    </div>
                  </label>

                  <div className="auth-strength">
                    <div className="auth-strength-bars">
                      {[0, 1, 2, 3].map((idx) => (
                        <i
                          key={idx}
                          style={{
                            backgroundColor: idx < strength.score ? strength.color : 'rgba(255,255,255,0.08)',
                          }}
                        />
                      ))}
                    </div>
                    <span style={{ color: strength.color }}>{strength.label}</span>
                  </div>

                  <label className="auth-field">
                    <span>Confirm share password</span>
                    <div className="auth-input-wrap">
                      <FigmaIcon name="shieldCheck" size={15} />
                      <input
                        type={showEncPassword ? 'text' : 'password'}
                        value={encConfirm}
                        onChange={(e) => setEncConfirm(e.target.value)}
                        placeholder="Repeat the password"
                        autoComplete="new-password"
                      />
                    </div>
                  </label>

                  <label className="auth-field">
                    <span>Note for yourself <em>optional</em></span>
                    <div className="auth-input-wrap">
                      <FigmaIcon name="file" size={15} />
                      <input
                        type="text"
                        value={encNote}
                        onChange={(e) => setEncNote(e.target.value)}
                        placeholder="e.g. Share with accounts team"
                        maxLength={200}
                      />
                    </div>
                  </label>

                  <button type="submit" className="auth-submit" disabled={encrypting || !encFile}>
                    {encrypting ? (
                      <>
                        <span className="auth-spinner" />
                        Encrypting with AES-256-GCM...
                      </>
                    ) : (
                      <>
                        <FigmaIcon name="lock" size={15} />
                        Encrypt &amp; generate decryption key
                      </>
                    )}
                  </button>

                  <p className="vault-fineprint">
                    <FigmaIcon name="shield" size={13} />
                    Encryption happens locally on this machine. Nothing is uploaded to any server.
                  </p>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ── DECRYPT TAB ─────────────────────────────────────────────────────── */}
      {tab === 'decrypt' && (
        <div className="vault-body">
          <div className="vault-decrypt-layout">
            <div className="vault-stepper">
              <div className={`vault-step ${verifiedInfo ? 'done' : 'active'}`}>
                <span>{verifiedInfo ? <FigmaIcon name="check" size={14} /> : '1'}</span>
                <div>
                  <strong>Decryption key</strong>
                  <small>Prove you hold the key issued by the sender</small>
                </div>
              </div>
              <i />
              <div className={`vault-step ${verifiedInfo ? 'active' : ''}`}>
                <span>2</span>
                <div>
                  <strong>Share password</strong>
                  <small>Unwraps the file key and releases the file</small>
                </div>
              </div>
            </div>

            <div className="vault-card">
              {decSuccess && (
                <div className="vault-result-head compact">
                  <span className="vault-success-icon"><FigmaIcon name="shieldCheck" size={20} /></span>
                  <div>
                    <h3>Decrypted successfully</h3>
                    <p>{decSuccess.filename} · {formatBytes(decSuccess.size)} downloaded</p>
                  </div>
                </div>
              )}

              {decError && (
                <div className="auth-error" role="alert">
                  <FigmaIcon name="alert" size={15} />
                  <span>{decError}</span>
                </div>
              )}

              {!verifiedInfo ? (
                <form onSubmit={handleVerifyKey} className="vault-form-stack">
                  <div className="vault-source-toggle">
                    <button
                      type="button"
                      className={decSource === 'upload' ? 'active' : ''}
                      onClick={() => {
                        setDecSource('upload');
                        setDecError('');
                        setVerifiedInfo(null);
                      }}
                    >
                      <FigmaIcon name="upload" size={14} />
                      Upload encrypted file
                    </button>
                    <button
                      type="button"
                      className={decSource === 'vault' ? 'active' : ''}
                      onClick={() => {
                        setDecSource('vault');
                        setDecError('');
                        setVerifiedInfo(null);
                      }}
                    >
                      <FigmaIcon name="shield" size={14} />
                      From My Vault
                    </button>
                  </div>

                  {decSource === 'upload' ? (
                    <div
                      className={`vault-dropzone compact ${decDragOver ? 'dragover' : ''} ${decFile ? 'has-file' : ''}`}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDecDragOver(true);
                      }}
                      onDragLeave={() => setDecDragOver(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDecDragOver(false);
                        setDecFile(e.dataTransfer.files?.[0] || null);
                        setVerifiedInfo(null);
                      }}
                      onClick={() => decFileInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') decFileInputRef.current?.click();
                      }}
                    >
                      <input
                        ref={decFileInputRef}
                        type="file"
                        accept=".html,.htm,.fxvault"
                        className="visually-hidden"
                        onChange={(e) => {
                          setDecFile(e.target.files?.[0] || null);
                          setVerifiedInfo(null);
                        }}
                      />
                      {decFile ? (
                        <>
                          <span className="vault-drop-icon small"><FigmaIcon name="fileLock" size={20} /></span>
                          <strong>{decFile.name}</strong>
                          <small>{formatBytes(decFile.size)} · encrypted container ready</small>
                        </>
                      ) : (
                        <>
                          <span className="vault-drop-icon small"><FigmaIcon name="fileLock" size={20} /></span>
                          <strong>Drop the encrypted .html file here, or click to browse</strong>
                          <small>Received from the sender</small>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="vault-pick-list">
                      {loadingItems ? (
                        <div className="vault-empty">Loading your encrypted items...</div>
                      ) : items.length === 0 ? (
                        <div className="vault-empty">
                          No encrypted files yet. Create one in the Encrypt &amp; Share tab.
                        </div>
                      ) : (
                        items.map((item) => (
                          <button
                            key={item.vault_uid}
                            type="button"
                            className={`vault-pick-item ${decVaultUid === item.vault_uid ? 'active' : ''}`}
                            onClick={() => {
                              setDecVaultUid(item.vault_uid);
                              setVerifiedInfo(null);
                              setDecError('');
                            }}
                          >
                            <span><FigmaIcon name="fileLock" size={16} /></span>
                            <div>
                              <strong>{item.filename}</strong>
                              <small>{formatBytes(item.size_bytes)} · {formatDate(item.created_at)}</small>
                            </div>
                            {decVaultUid === item.vault_uid && (
                              <FigmaIcon name="check" size={15} className="ml-auto text-emerald-400" />
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  )}

                  <label className="auth-field">
                    <span>Step 1 · Decryption key</span>
                    <div className="auth-input-wrap">
                      <FigmaIcon name="key" size={15} />
                      <input
                        type="text"
                        value={decKey}
                        onChange={(e) => setDecKey(formatKeyInput(e.target.value))}
                        placeholder="FXK-XXXX-XXXX-XXXX-XXXX"
                        className="font-mono tracking-wider"
                        spellCheck={false}
                        autoComplete="off"
                      />
                    </div>
                  </label>

                  <button type="submit" className="auth-submit" disabled={verifyingKey}>
                    {verifyingKey ? (
                      <>
                        <span className="auth-spinner" />
                        Verifying key...
                      </>
                    ) : (
                      <>
                        Verify key &amp; continue
                        <FigmaIcon name="arrowRight" size={15} />
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleDecrypt} className="vault-form-stack">
                  <div className="vault-verified">
                    <span><FigmaIcon name="shieldCheck" size={18} /></span>
                    <div>
                      <strong>Step 1 complete — key accepted</strong>
                      <small>{verifiedInfo.filename} · Vault ID {verifiedInfo.vault_uid.slice(0, 8)}…</small>
                    </div>
                  </div>

                  <label className="auth-field">
                    <span>Step 2 · Share password</span>
                    <div className="auth-input-wrap">
                      <FigmaIcon name="lock" size={15} />
                      <input
                        type={showDecPassword ? 'text' : 'password'}
                        value={decPassword}
                        onChange={(e) => setDecPassword(e.target.value)}
                        placeholder="Enter the password shared separately"
                        autoComplete="off"
                        autoFocus
                      />
                      <button
                        type="button"
                        className="auth-eye"
                        onClick={() => setShowDecPassword((v) => !v)}
                        title={showDecPassword ? 'Hide password' : 'Show password'}
                      >
                        <FigmaIcon name={showDecPassword ? 'eyeOff' : 'eye'} size={15} />
                      </button>
                    </div>
                  </label>

                  <div className="vault-result-actions">
                    <button type="submit" className="auth-submit vault-submit-inline" disabled={decrypting}>
                      {decrypting ? (
                        <>
                          <span className="auth-spinner" />
                          Decrypting &amp; verifying integrity...
                        </>
                      ) : (
                        <>
                          <FigmaIcon name="unlock" size={15} />
                          Decrypt &amp; download
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="vault-btn ghost"
                      onClick={() => {
                        setVerifiedInfo(null);
                        setDecPassword('');
                        setDecError('');
                      }}
                    >
                      Back
                    </button>
                  </div>

                  <p className="vault-fineprint">
                    <FigmaIcon name="shield" size={13} />
                    The file is decrypted locally and its SHA-256 hash is checked before download.
                  </p>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── MY VAULT TAB ────────────────────────────────────────────────────── */}
      {tab === 'vault' && (
        <div className="vault-body">
          <div className="vault-list-head">
            <div>
              <strong>{items.length} encrypted {items.length === 1 ? 'item' : 'items'}</strong>
              <small>Only encrypted containers are stored here — keys are never persisted in plaintext.</small>
            </div>
            <button type="button" className="vault-btn" onClick={loadItems} disabled={loadingItems}>
              <FigmaIcon name="refresh" size={14} />
              {loadingItems ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          {loadingItems && items.length === 0 ? (
            <div className="vault-empty">Loading vault...</div>
          ) : items.length === 0 ? (
            <div className="vault-empty large">
              <span><FigmaIcon name="shield" size={26} /></span>
              <strong>Your vault is empty</strong>
              <p>Encrypt a file in the Encrypt &amp; Share tab to see it listed here.</p>
              <button type="button" className="vault-btn primary" onClick={() => setTab('encrypt')}>
                <FigmaIcon name="plus" size={14} />
                Encrypt a file
              </button>
            </div>
          ) : (
            <div className="vault-items">
              {items.map((item) => (
                <div key={item.vault_uid} className="vault-item">
                  <span className="vault-item-icon"><FigmaIcon name="fileLock" size={20} /></span>
                  <div className="vault-item-main">
                    <strong>{item.filename}</strong>
                    <small>
                      {(item.extension || 'file').replace('.', '').toUpperCase()} · {formatBytes(item.size_bytes)} →{' '}
                      {formatBytes(item.encrypted_size)} encrypted
                    </small>
                    {item.note && <em>{item.note}</em>}
                  </div>
                  <div className="vault-item-meta">
                    <span>{formatDate(item.created_at)}</span>
                    <small>
                      {item.owner_username ? `by @${item.owner_username}` : 'local'} · {item.download_count} decrypt{item.download_count === 1 ? '' : 's'}
                    </small>
                  </div>
                  <div className="vault-item-actions">
                    <button
                      type="button"
                      title="Download encrypted .html"
                      onClick={() => handleDownloadEncrypted(item.vault_uid)}
                    >
                      <FigmaIcon name="download" size={15} />
                    </button>
                    <button
                      type="button"
                      title="Decrypt this item"
                      onClick={() => startDecryptFromVault(item)}
                    >
                      <FigmaIcon name="unlock" size={15} />
                    </button>
                    <button
                      type="button"
                      className="danger"
                      title="Delete from vault"
                      onClick={() => handleDeleteItem(item)}
                    >
                      <FigmaIcon name="trash" size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
